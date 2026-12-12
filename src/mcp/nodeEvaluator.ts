/**
 * Node-side evaluator pool for the MCP tools: the same parallel-Jacobian
 * design as the browser's EvaluatorPool, on `node:worker_threads`.
 *
 * Agent workflows call refine tools at high frequency, so the MCP surface gets
 * the pooled engine too. Each worker re-executes THIS bundle with
 * `workerData.__materiaEvaluator` set, builds a problem replica through
 * `buildProblemForSpec` (the same construction path as the driver — the
 * bit-identity invariant), and evaluates value-set batches.
 *
 * A single-phase PDF spec is split instead of replicated, as in the browser
 * (workers/pdfSplitPool, the one driver both pools share): worker w holds
 * shard w, the pairs its block of the model grid can see, and answers with
 * that block of every evaluation and analytic column; the termination's rows
 * are shared among the workers too. Every evaluation then runs on all the
 * workers, the single ones included, and the main thread only joins.
 *
 * Availability is probed once: spawning workers requires a plain-JS entry
 * (the esbuild bundle, `dist/mcp-server.mjs`). Under vitest/vite-node the
 * entry is TypeScript, the probe fails, and callers fall back to the serial
 * driver — behavior is identical either way, only wall-clock differs.
 */

import type { EvaluatorSpec } from "@/workers/protocol";
import type { BatchEvaluator } from "@/core/refinement/engine";
import { ModelDomainError, type RefinementParameter } from "@/core/refinement/types";
import type { PdfRefinementProblem, PdfShard } from "@/core/workflow/pdf";
import { buildProblemForSpec } from "@/workers/runPowder";
import { runBandLimitJob, splitEvaluator, splitsByBlock, type BandLimitJob } from "@/workers/pdfSplitPool";

export interface NodeWorkerLike {
  postMessage(msg: unknown): void;
  on(event: "message" | "error" | "exit", cb: (payload: never) => void): void;
  terminate(): Promise<number>;
}

/** What the pool asks of a worker: a new replica, evaluations, a shard's analytic columns, or a termination's rows. */
export type EvaluatorMessage =
  | { readonly spec: EvaluatorSpec; readonly shard?: PdfShard }
  | { readonly sets: Record<string, number>[] }
  | { readonly analytic: { readonly freeIds: string[]; readonly freeValues: number[] } }
  | { readonly bandLimit: BandLimitJob };

/** A worker's answer (`id` is added by the transport). `domain`: the error was a ModelDomainError. */
export interface EvaluatorReply {
  readonly ok: boolean;
  readonly results?: (Float64Array | null)[];
  readonly error?: string;
  readonly domain?: boolean;
}

type Reply = EvaluatorReply & { id: number };

/**
 * The requests in flight to a set of workers, each answered by its reply, or
 * rejected when its worker dies (an error, or an exit before replying): a dead
 * worker's requests would otherwise wait forever, and so would the solve. A
 * reply that carries a ModelDomainError is rejected as one: the engine treats
 * a trial step outside the model's domain as a rejected step, not a fault.
 */
export function workerRequests(): {
  attach(worker: NodeWorkerLike): void;
  post<T extends (Float64Array | null)[] = Float64Array[]>(worker: NodeWorkerLike, payload: Record<string, unknown>): Promise<T>;
  clear(): void;
} {
  const pending = new Map<number, { worker: NodeWorkerLike; resolve: (r: Reply) => void; reject: (e: Error) => void }>();
  const dead = new Map<NodeWorkerLike, string>();
  let nextId = 1;
  const fail = (worker: NodeWorkerLike, why: string): void => {
    if (!dead.has(worker)) dead.set(worker, why);
    for (const [id, p] of pending) {
      if (p.worker !== worker) continue;
      pending.delete(id);
      p.reject(new Error(`an evaluator worker stopped: ${why}`));
    }
  };
  return {
    attach(worker) {
      worker.on("message", (msg: Reply) => {
        const p = pending.get(msg.id);
        if (p) {
          pending.delete(msg.id);
          p.resolve(msg);
        }
      });
      worker.on("error", (e: Error) => fail(worker, e instanceof Error ? e.message : String(e)));
      worker.on("exit", (code: number) => fail(worker, `exited with code ${code}`));
    },
    post<T extends (Float64Array | null)[] = Float64Array[]>(worker: NodeWorkerLike, payload: Record<string, unknown>): Promise<T> {
      return new Promise<T>((resolve, reject) => {
        const why = dead.get(worker);
        if (why !== undefined) return reject(new Error(`an evaluator worker stopped: ${why}`));
        const id = nextId++;
        pending.set(id, {
          worker,
          reject,
          resolve: (r) => {
            if (r.ok && r.results) return resolve(r.results as T);
            const message = r.error ?? "evaluator failed";
            reject(r.domain ? new ModelDomainError(message) : new Error(message));
          },
        });
        worker.postMessage({ id, ...payload });
      });
    },
    clear() {
      pending.clear();
    },
  };
}

/**
 * What one evaluator worker answers, as a function of its messages: its
 * replica's `calculate` of each set, or, as one shard of a split pool, its
 * block of each set's model curve and of the analytic columns; and a
 * termination's rows, which need no replica. Rebuildable, not fixed: a `spec`
 * message re-derives the replica in place so one pool can serve a series of
 * related problems (the boxcar's per-window fit ranges) instead of respawning
 * a worker per problem.
 */
export function evaluatorService(spec: EvaluatorSpec, shard?: PdfShard): (msg: EvaluatorMessage) => EvaluatorReply {
  let problem = buildProblemForSpec(spec, shard);
  let shardProblem = shard ? (problem as PdfRefinementProblem) : null;
  return (msg) => {
    try {
      if ("spec" in msg) {
        problem = buildProblemForSpec(msg.spec, msg.shard);
        shardProblem = msg.shard ? (problem as PdfRefinementProblem) : null;
        return { ok: true, results: [] };
      }
      if ("bandLimit" in msg) return { ok: true, results: runBandLimitJob(msg.bandLimit) };
      if ("analytic" in msg) {
        if (!shardProblem) throw new Error("analytic columns are asked of a split pool's shards only");
        const byId = new Map(shardProblem.parameters.map((p) => [p.id, p] as const));
        const freeParams = msg.analytic.freeIds.map((id) => byId.get(id)!);
        return { ok: true, results: shardProblem.split.analyticBlock(freeParams, msg.analytic.freeValues) };
      }
      const shardNow = shardProblem;
      return { ok: true, results: msg.sets.map((values) => (shardNow ? shardNow.split.evaluateBlock(values) : problem.calculate(values))) };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e), ...(e instanceof ModelDomainError ? { domain: true } : {}) };
    }
  };
}

interface WorkerThreadsModule {
  Worker: new (filename: URL | string, opts: { workerData: unknown }) => NodeWorkerLike;
  isMainThread: boolean;
  parentPort: { postMessage(msg: unknown): void; on(event: "message", cb: (msg: never) => void): void } | null;
  workerData: unknown;
}

const EVALUATOR_FLAG = "__materiaEvaluator";

/**
 * Worker-mode entry: when the bundle is re-executed as a worker thread with
 * the evaluator flag, build the replica and serve evaluate messages forever.
 * Called from the server entry before it would start the stdio transport.
 * Returns true when running as an evaluator (the caller must not start MCP).
 */
export async function maybeRunAsEvaluator(): Promise<boolean> {
  const wt = await workerThreads();
  if (!wt || wt.isMainThread || !wt.parentPort) return false;
  const data = wt.workerData as { [EVALUATOR_FLAG]?: boolean; spec?: EvaluatorSpec; shard?: PdfShard } | null;
  if (!data || !data[EVALUATOR_FLAG] || !data.spec) return false;
  const answer = evaluatorService(data.spec, data.shard);
  wt.parentPort.on("message", (msg: EvaluatorMessage & { id: number }) => {
    wt.parentPort!.postMessage({ id: msg.id, ...answer(msg) });
  });
  return true;
}

async function workerThreads(): Promise<WorkerThreadsModule | null> {
  try {
    return (await import("node:worker_threads")) as unknown as WorkerThreadsModule;
  } catch {
    return null;
  }
}

/**
 * The entry a pool's workers re-run, or null when no pool may start: no
 * worker threads, an entry a worker cannot re-run, or a call from inside a
 * worker thread. Each worker re-runs the entry, and an entry that skipped
 * `maybeRunAsEvaluator()` would start a pool in every worker, each starting
 * its own, until memory runs out. Refused, a missing guard costs a serial fit.
 */
export function poolEntry(wt: Pick<WorkerThreadsModule, "isMainThread"> | null, entry: string | null): string | null {
  if (!wt || !wt.isMainThread) return null;
  return entry;
}

/** True when the current entry file can be re-executed by a worker thread. */
function runnableEntry(): string | null {
  const url = typeof import.meta !== "undefined" ? import.meta.url : "";
  if (!url.startsWith("file:")) return null;
  if (url.endsWith(".ts") || url.endsWith(".tsx")) return null; // vite-node/vitest — not runnable
  return url;
}

export interface NodeEvaluatorPool extends BatchEvaluator {
  readonly size: number;
  /**
   * Rebuild every replica from a new spec. The problem — including its fit
   * range — is baked into a replica, so a caller that changes the range
   * between solves (the boxcar's per-window fit) must re-init rather than
   * reuse; the alternative, one pool per problem, respawns worker threads that
   * each re-execute the whole bundle.
   */
  init(spec: EvaluatorSpec): Promise<void>;
  dispose(): Promise<void>;
}

/** The most workers of a pool on this spec: 16 where the pool splits by grid block, 6 where every worker holds a whole replica. */
export function nodePoolLimit(spec: EvaluatorSpec): number {
  // A replica of a long-window PDF problem holds a whole pair list (up to 64 MiB); a shard holds its block's share.
  return splitsByBlock(spec) ? 16 : 6;
}

/**
 * The pool over workers already started on `spec` (worker w as shard w of the
 * workers' count when `spec` splits by grid block): the evaluator
 * `refineParallel` drives. Apart from spawning the threads this is the whole
 * pool, so a test runs it over workers of its own.
 */
export function poolOver(workers: readonly NodeWorkerLike[], spec: EvaluatorSpec): NodeEvaluatorPool {
  const requests = workerRequests();
  for (const w of workers) requests.attach(w);
  const count = workers.length;
  const shardOf = (next: EvaluatorSpec, index: number): PdfShard | undefined => (splitsByBlock(next) && count > 1 ? { index, count } : undefined);
  const splitFor = (next: EvaluatorSpec): ReturnType<typeof splitEvaluator> | null =>
    shardOf(next, 0)
      ? splitEvaluator(buildProblemForSpec(next) as PdfRefinementProblem, {
          count,
          evaluateBlocks: (sets) => Promise.all(workers.map((w) => requests.post(w, { sets: sets as Record<string, number>[] }))),
          analyticBlocks: (freeIds, freeValues) => Promise.all(workers.map((w) => requests.post<(Float64Array | null)[]>(w, { analytic: { freeIds, freeValues } }))),
          bandLimit: (w, job) => requests.post(workers[w]!, { bandLimit: job }),
        })
      : null;
  // The driver's side of a split pool (it joins and places); null while the workers hold whole replicas.
  let split = splitFor(spec);

  return {
    size: count,
    get splitsEvaluations(): boolean {
      return split !== null;
    },
    async init(next: EvaluatorSpec): Promise<void> {
      await Promise.all(workers.map((w, index) => {
        const shard = shardOf(next, index);
        return requests.post(w, { spec: next, ...(shard ? { shard } : {}) });
      }));
      split = splitFor(next);
    },
    analyticColumns(freeParams: readonly RefinementParameter[], freeValues: readonly number[]): Promise<(Float64Array | null)[]> {
      if (!split) return Promise.reject(new Error("analytic columns are computed by a split pool only"));
      return split.analyticColumns(freeParams, freeValues);
    },
    async evaluate(sets: readonly Record<string, number>[]): Promise<Float64Array[]> {
      if (split) return split.evaluate(sets);
      const chunkSize = Math.ceil(sets.length / count);
      const jobs: Promise<Float64Array[]>[] = [];
      for (let w = 0, start = 0; w < count && start < sets.length; w++, start += chunkSize) {
        jobs.push(requests.post(workers[w]!, { sets: sets.slice(start, start + chunkSize) as Record<string, number>[] }));
      }
      return (await Promise.all(jobs)).flat();
    },
    async dispose(): Promise<void> {
      requests.clear();
      await Promise.all(workers.map((w) => w.terminate()));
    },
  };
}

/**
 * Create a worker-thread evaluator pool for `spec`, or null when pooling is
 * unavailable (non-node runtime, TS entry, single-core, or a call from inside
 * a worker thread: `poolEntry`). Callers fall back to the serial driver on null.
 */
export async function createNodeEvaluatorPool(spec: EvaluatorSpec, maxWorkers = nodePoolLimit(spec)): Promise<NodeEvaluatorPool | null> {
  const wt = await workerThreads();
  const entry = poolEntry(wt, runnableEntry());
  if (!wt || !entry) return null;
  const os = await import("node:os").catch(() => null);
  const cores = os ? os.availableParallelism() : 2;
  const size = Math.max(0, Math.min(maxWorkers, cores - 1));
  if (size < 2) return null;

  const workers: NodeWorkerLike[] = [];
  try {
    for (let index = 0; index < size; index++) {
      const shard = splitsByBlock(spec) ? { index, count: size } : undefined;
      workers.push(new wt.Worker(new URL(entry), { workerData: { [EVALUATOR_FLAG]: true, spec, ...(shard ? { shard } : {}) } }));
    }
  } catch {
    await Promise.all(workers.map((w) => w.terminate()));
    return null;
  }
  return poolOver(workers, spec);
}
