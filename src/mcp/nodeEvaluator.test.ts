import { describe, expect, it } from "vitest";
import { EventEmitter } from "node:events";
import { evaluatorService, nodePoolLimit, poolEntry, poolOver, workerRequests, type EvaluatorMessage, type NodeWorkerLike } from "@/mcp/nodeEvaluator";
import type { EvaluatorSpec } from "@/workers/protocol";
import { buildProblemForSpec } from "@/workers/runPowder";
import type { PdfShard } from "@/core/workflow/pdf";
import { refine, refineParallel } from "@/core/refinement/engine";
import { ModelDomainError } from "@/core/refinement/types";
import { expectBitIdentical, gataSplitCase } from "@/testSupport/pdfSplitCases";

/** A worker stand-in: posted messages are kept, events are emitted by hand. */
function fakeWorker(): NodeWorkerLike & { emitter: EventEmitter; posted: { id: number }[] } {
  const emitter = new EventEmitter();
  const posted: { id: number }[] = [];
  return {
    emitter,
    posted,
    postMessage: (msg) => void posted.push(msg as { id: number }),
    on: (event, cb) => void emitter.on(event, cb as (...a: unknown[]) => void),
    terminate: async () => 0,
  };
}

describe("the evaluator pool's requests", () => {
  it("are answered by their reply, and rejected when their worker dies, instead of waiting forever", async () => {
    const requests = workerRequests();
    const a = fakeWorker();
    const b = fakeWorker();
    requests.attach(a);
    requests.attach(b);
    const fromA = requests.post(a, { sets: [] });
    const fromB = requests.post(b, { sets: [] });
    b.emitter.emit("message", { id: b.posted[0]!.id, ok: true, results: [new Float64Array([1, 2])] });
    await expect(fromB).resolves.toEqual([new Float64Array([1, 2])]);
    a.emitter.emit("error", new Error("out of memory"));
    await expect(fromA).rejects.toThrow(/an evaluator worker stopped: out of memory/);
    // A later request to the dead worker fails at once.
    await expect(requests.post(a, { sets: [] })).rejects.toThrow(/stopped/);
    const late = requests.post(b, { sets: [] });
    b.emitter.emit("exit", 1);
    await expect(late).rejects.toThrow(/exited with code 1/);
  });
});

/**
 * A worker thread stood in for in this process: its service (the function a
 * real thread runs) answers each message a tick later, and the message and
 * the answer cross as structured clones, as they do between threads.
 */
function serviceWorker(spec: EvaluatorSpec, shard?: PdfShard): NodeWorkerLike & { asked: string[] } {
  const emitter = new EventEmitter();
  const answer = evaluatorService(structuredClone(spec), shard);
  const asked: string[] = [];
  return {
    asked,
    postMessage: (msg) => {
      const { id, ...rest } = structuredClone(msg) as EvaluatorMessage & { id: number };
      asked.push(Object.keys(rest)[0]!);
      queueMicrotask(() => emitter.emit("message", structuredClone({ id, ...answer(rest as EvaluatorMessage) })));
    },
    on: (event, cb) => void emitter.on(event, cb as (...a: unknown[]) => void),
    terminate: async () => 0,
  };
}

describe("MCP's evaluator pool over worker threads", () => {
  const c = gataSplitCase();
  const start = c.params.map((p) => (c.free(p) && p.id !== "spdiameter" ? { ...p, fixed: false, value: p.id === "cell_a" ? p.value * 1.002 : p.id.startsWith("U_") ? p.value * 1.1 : p.id.startsWith("pos") ? 0.002 : p.value * 1.03 } : { ...p, fixed: true }));
  const spec: Extract<EvaluatorSpec, { kind: "pdf" }> = { kind: "pdf", structure: c.structure, pattern: c.pattern, parameters: start, bindings: [...c.bindings], restraints: [...c.restraints], fitRange: c.fitRange };
  const opts = { maxIterations: 2, analyticDerivatives: true } as const;

  it("splits a single-phase PDF problem by grid block: every evaluation on every worker, the serial result bit for bit", async () => {
    const count = 3;
    const workers = Array.from({ length: count }, (_, index) => serviceWorker(spec, { index, count }));
    const pool = poolOver(workers, spec);
    expect(pool.size).toBe(3);
    expect(pool.splitsEvaluations).toBe(true);
    // The driver's own problem never evaluates: the pool takes the single evaluations and the analytic pass too.
    const driver = { ...buildProblemForSpec(spec), calculate: (): Float64Array => { throw new Error("the driver evaluated"); }, analyticColumns: (): (Float64Array | null)[] => { throw new Error("the driver took the columns"); } };
    const pooled = await refineParallel(driver, opts, pool, { analyticOnDriver: true });
    expect(pooled).toStrictEqual(refine(buildProblemForSpec(spec), opts));
    for (const w of workers) {
      expect(new Set(w.asked)).toEqual(new Set(["sets", "analytic", "bandLimit"]));
    }

    // Another fit range: the replicas are rebuilt in place, each as the same shard.
    const next = { ...spec, fitRange: { min: 2, max: 8 } };
    await pool.init(next);
    expect(workers.every((w) => w.asked.at(-1) === "spec")).toBe(true);
    expect(pool.splitsEvaluations).toBe(true);
    expect(await refineParallel(buildProblemForSpec(next), opts, pool, { analyticOnDriver: true })).toStrictEqual(refine(buildProblemForSpec(next), opts));
    await pool.dispose();
  }, 60_000);

  it("keeps a whole replica per worker for a multi-phase problem, and goes split or whole as it is set again", async () => {
    const two: EvaluatorSpec = { ...spec, extraPhases: [{ ...c.structure, id: "second", name: "second" }] };
    const workers = Array.from({ length: 3 }, () => serviceWorker(two));
    const pool = poolOver(workers, two);
    expect(pool.splitsEvaluations).toBe(false);
    await expect(pool.analyticColumns!([], [])).rejects.toThrow(/split pool only/);
    const problem = buildProblemForSpec(two);
    const base = Object.fromEntries(start.map((p) => [p.id, p.value]));
    const sets = [base, { ...base, qdamp: 0.05 }, { ...base, pdfScale: 0.2 }, { ...base, cell_a: base.cell_a! + 1e-3 }];
    const got = await pool.evaluate(sets);
    sets.forEach((values, s) => expectBitIdentical(got[s]!, problem.calculate(values), `set ${s}`));
    // Contiguous chunks, one per worker: four sets on three workers are 2 + 2.
    expect(workers.map((w) => w.asked.filter((m) => m === "sets").length)).toEqual([1, 1, 0]);

    // The same pool set on the single-phase problem splits it, and set back holds replicas again.
    await pool.init(spec);
    expect(pool.splitsEvaluations).toBe(true);
    expectBitIdentical((await pool.evaluate([base]))[0]!, buildProblemForSpec(spec).calculate(base), "split after init");
    await pool.init(two);
    expect(pool.splitsEvaluations).toBe(false);
    expectBitIdentical((await pool.evaluate([base]))[0]!, problem.calculate(base), "whole after init");
  }, 60_000);

  it("allows 16 workers only where the pool splits", () => {
    expect(nodePoolLimit(spec)).toBe(16);
    expect(nodePoolLimit({ ...spec, extraPhases: [c.structure] })).toBe(6);
  });

  it("hands a domain error on as one, and a worker's fault as an error", async () => {
    const requests = workerRequests();
    const w = fakeWorker();
    requests.attach(w);
    const outside = requests.post(w, { sets: [] });
    w.emitter.emit("message", { id: w.posted[0]!.id, ok: false, error: "no pattern here", domain: true });
    await expect(outside).rejects.toBeInstanceOf(ModelDomainError);
    const fault = requests.post(w, { sets: [] });
    w.emitter.emit("message", { id: w.posted[1]!.id, ok: false, error: "a bug" });
    await expect(fault).rejects.not.toBeInstanceOf(ModelDomainError);
    // The service marks the one and not the other.
    const service = evaluatorService(spec);
    const bad = service({ analytic: { freeIds: [], freeValues: [] } });
    expect(bad.ok).toBe(false);
    expect(bad.domain).toBeUndefined();
    expect(bad.error).toMatch(/split pool's shards only/);
  });
});

describe("where an evaluator pool may start (THY-125)", () => {
  const entry = "file:///opt/materia/mcp-server.mjs";

  it("never inside a worker thread: an entry that skipped maybeRunAsEvaluator gets a serial fit, not a pool per worker", () => {
    expect(poolEntry({ isMainThread: false }, entry)).toBeNull();
  });

  it("on the main thread, from a runnable entry, as before", () => {
    expect(poolEntry({ isMainThread: true }, entry)).toBe(entry);
  });

  it("nowhere without worker threads or a runnable entry, as before", () => {
    expect(poolEntry(null, entry)).toBeNull();
    expect(poolEntry({ isMainThread: true }, null)).toBeNull();
  });
});
