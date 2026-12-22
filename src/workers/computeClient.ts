/**
 * Thin typed client over the compute worker. Components call `refinePowder` /
 * `refineSingleCrystal` and await a RefinementResult; the postMessage plumbing
 * and request/response correlation live here, not in the UI.
 *
 * `refinePowderParallel` / `refineMagneticPowderParallel` run the SAME
 * Levenberg–Marquardt core with the Jacobian columns fanned out over a pool of
 * evaluator workers (each holding a bit-identical problem replica); the
 * baseline/trial evaluations run on a local problem instance. Falls back to
 * the single-worker (or in-thread) path when Web Workers are unavailable or
 * the machine has no spare cores.
 */

import type {
  ComputeRequest,
  ComputeResponse,
  EvaluatorReady,
  EvaluatorSpec,
  LeBailPrefitRequest,
  RefineMagneticRequest,
  RefineMpdfRequest,
  RefinePdfRequest,
  RefinePdfTwoPhaseRequest,
  RefinePowderRequest,
  RefineSingleCrystalRequest,
  WorkerMessage,
} from "@/workers/protocol";
import type { MagneticModel } from "@/core/magnetic/types";
import { leBailCellPrefit, type LeBailPrefitResult } from "@/core/workflow/leBailPrefit";
import { ModelDomainError, type RefinementResult, type RefinementOptions, type AgreementFactors, type RefinementParameter } from "@/core/refinement/types";
import type { PdfRefinementProblem } from "@/core/workflow/pdf";
import { poolLimit, splitEvaluator, splitsByBlock, REPLICA_POOL_LIMIT, type SplitWorkers } from "@/workers/pdfSplitPool";
import { recordResultYCalc, refine, refineParallel, type BatchEvaluator } from "@/core/refinement/engine";
import { analyticDriverPolicy, applyResultToParams, boxcarScan, momentMultiStart, poolSolver, type MomentSearchResult } from "@/workers/strategy";
import { refineSingleCrystal, weighted, withFitWeights } from "@/core/workflow/singleCrystalRefinement";
import { refineMagneticSingleCrystal, withMagneticFitWeights } from "@/core/workflow/magnetic";
import { GPU_DIFFERENCE_STEPS, gpuServesPowderPattern } from "@/workers/gpuScope";
import { runPowderRefinement, runPdfRefinement, runMpdfRefinement, buildProblemForSpec, type PowderProgress } from "@/workers/runPowder";
import { refineStagedAsync } from "@/core/refinement/staged";
import { stagesFromKindGroups } from "@/core/workflow/structureRefinement";
import { refineMultiStart, type MultiStartOptions, type MultiStartResult } from "@/core/refinement/multiStart";
import type { SequentialOptions, SequentialResult } from "@/core/refinement/sequential";
import type { BoxcarWindow } from "@/core/workflow/pdfBoxcar";
import type { JointTwoPhaseFit } from "@/core/workflow/pdfTwoPhaseJoint";
import { runTwoPhaseJoint } from "@/workers/runTwoPhase";
import {
  samplePosterior,
  samplePosteriorParallel,
  type SampleOptions,
  type SampleResult,
} from "@/core/refinement/bayes/sampler";

type Pending = (response: ComputeResponse) => void;

/**
 * Spawn the compute worker. The `new URL("./compute.worker.ts", import.meta.url)`
 * must appear LITERALLY inside `new Worker(...)` — Vite detects that exact pattern
 * to emit a proper worker chunk. Hiding it behind a helper made Vite treat the
 * `.ts` as a generic asset and inline it as a `data:video/mp2t` URL, which a
 * module worker refuses to load, so `EvaluatorPool.init` awaited an ack that never
 * came and the whole refinement hung. Keep the pattern inline at every call site.
 */
function spawnWorker(): Worker {
  return new Worker(new URL("./compute.worker.ts", import.meta.url), { type: "module" });
}

/** WebGPU present on this thread — a reliable proxy for the worker having it too
 *  (same browser), used to decide whether to try the GPU |F|² evaluator. */
function hasWebGpu(): boolean {
  return typeof navigator !== "undefined" && !!(navigator as Navigator & { gpu?: unknown }).gpu;
}

/**
 * A single evaluator worker that sources the Jacobian's |F|² from the WebGPU
 * structure-factor kernel. Unlike the CPU pool it does NOT split the batch: one
 * worker receives every column so the kernel can batch them in one dispatch (the
 * GPU serializes work regardless, so more workers would not help and each would
 * spin up its own device). Off the driver thread, so the UI stays free.
 */
class GpuEvaluator implements BatchEvaluator {
  private readonly worker = spawnWorker();
  private nextId = 1;
  private readonly pending = new Map<number, (r: ComputeResponse) => void>();

  constructor() {
    this.worker.addEventListener("message", (event: MessageEvent<WorkerMessage>) => {
      const msg = event.data;
      if ("progress" in msg) return;
      const resolve = this.pending.get(msg.requestId);
      if (resolve) {
        this.pending.delete(msg.requestId);
        resolve(msg);
      }
    });
    // A worker that fails to load (bad chunk URL, CSP, network) fires `error`
    // before any message; reject every pending request so init/evaluate throws
    // instead of awaiting forever. runParallel then falls back to the CPU pool.
    this.worker.addEventListener("error", () => this.failAll("gpu evaluator worker failed to load"));
  }

  private failAll(error: string): void {
    for (const [id, resolve] of this.pending) {
      this.pending.delete(id);
      resolve({ requestId: id, ok: false, error });
    }
  }

  private send(req: ComputeRequest): Promise<ComputeResponse> {
    return new Promise((resolve) => {
      this.pending.set(req.requestId, resolve);
      this.worker.postMessage(req);
    });
  }

  /** Build the replica and try to engage the GPU. Returns whether it engaged. */
  async init(spec: EvaluatorSpec): Promise<boolean> {
    const ack = await this.send({ type: "initEvaluator", requestId: this.nextId++, spec, useGpu: true });
    if (!ack.ok) throw new Error(`gpu evaluator init failed: ${(ack as { error?: string }).error ?? "unknown"}`);
    return (ack as EvaluatorReady).gpu === true;
  }

  async evaluate(sets: readonly Record<string, number>[]): Promise<Float64Array[]> {
    const r = await this.send({ type: "evaluate", requestId: this.nextId++, sets: sets as Record<string, number>[] });
    if (!r.ok || !("results" in r)) throw new Error(`gpu evaluation failed: ${(r as { error?: string }).error ?? "bad response"}`);
    return r.results;
  }

  dispose(): void {
    this.worker.terminate();
    this.pending.clear();
  }
}

/** A failed evaluation as the error to throw: a ModelDomainError stays one across the worker boundary. */
function evaluationError(r: ComputeResponse, what: string): Error {
  const failure = r as { ok: boolean; error?: string; domain?: boolean };
  const message = `${what}: ${failure.ok ? "bad response" : failure.error ?? "unknown"}`;
  return failure.domain ? new ModelDomainError(message) : new Error(message);
}

/**
 * A pool of evaluator workers for the parallel Jacobian. Each worker holds a
 * problem replica built from the shared spec; `evaluate` splits a batch into
 * contiguous chunks (one per worker), so reassembly preserves order exactly.
 *
 * A single-phase PDF spec is split instead of replicated: worker w holds only
 * the pairs its block of the model grid can see (core/workflow/pdf
 * `PdfSplit`), every evaluation goes to every worker, and the blocks are
 * joined here. The joined curves' termination goes back to the workers, each
 * summing a run of its rows (`bandLimitBatch`), so this thread only joins and
 * places (workers/pdfSplitPool, which MCP's pool shares). The result is
 * bit-identical to `calculate`, and no isolate holds the whole pair list —
 * not even the driver's, which takes the single evaluations and analytic
 * columns off its own thread as well.
 */
class EvaluatorPool implements BatchEvaluator {
  private readonly workers: Worker[] = [];
  private nextId = 1;
  private readonly pending = new Map<number, { resolve: (r: ComputeResponse) => void }>();
  /** The split evaluator while the pool is split by grid block: it joins the workers' blocks and shares the termination among them. */
  private split: ReturnType<typeof splitEvaluator> | null = null;

  constructor(size: number) {
    for (let i = 0; i < size; i++) {
      const w = spawnWorker();
      w.addEventListener("message", (event: MessageEvent<WorkerMessage>) => {
        const msg = event.data;
        if ("progress" in msg) return;
        const entry = this.pending.get(msg.requestId);
        if (entry) {
          this.pending.delete(msg.requestId);
          entry.resolve(msg);
        }
      });
      // A worker that fails to load fires `error` before any message — fail every
      // pending request so `init`/`evaluate` throws instead of hanging forever
      // (the bug that inlined the worker as a data: URL and spun the UI).
      w.addEventListener("error", () => {
        for (const [id, entry] of this.pending) {
          this.pending.delete(id);
          entry.resolve({ requestId: id, ok: false, error: "evaluator worker failed to load" });
        }
      });
      this.workers.push(w);
    }
  }

  get size(): number {
    return this.workers.length;
  }

  private send(worker: Worker, req: ComputeRequest): Promise<ComputeResponse> {
    return new Promise((resolve) => {
      this.pending.set(req.requestId, { resolve });
      worker.postMessage(req);
    });
  }

  /** True while the pool is split by grid block (refineParallel then sends it the single evaluations and the analytic columns). */
  get splitsEvaluations(): boolean {
    return this.split !== null;
  }

  async init(spec: EvaluatorSpec): Promise<void> {
    const count = this.workers.length;
    const split = splitsByBlock(spec) && count > 1;
    this.split = null;
    const acks = await Promise.all(
      this.workers.map((w, index) => this.send(w, { type: "initEvaluator", requestId: this.nextId++, spec, ...(split ? { shard: { index, count } } : {}) })),
    );
    for (const ack of acks) {
      if (!ack.ok) throw new Error(`evaluator init failed: ${(ack as { error?: string }).error ?? "unknown"}`);
    }
    // The driver's copy of the problem joins and places; it never evaluates.
    if (split) this.split = splitEvaluator(buildProblemForSpec(spec) as PdfRefinementProblem, this.splitWorkers());
  }

  /** How the split evaluator reaches this pool's workers (worker w holds shard w). */
  private splitWorkers(): SplitWorkers {
    const fromAll = async <T>(request: (id: number) => ComputeRequest, pick: (r: ComputeResponse) => T | undefined, what: string): Promise<T[]> => {
      const responses = await Promise.all(this.workers.map((w) => this.send(w, request(this.nextId++))));
      return responses.map((r) => {
        const answer = r.ok ? pick(r) : undefined;
        if (!answer) throw evaluationError(r, what);
        return answer;
      });
    };
    return {
      count: this.workers.length,
      evaluateBlocks: (sets) => fromAll(
        (requestId) => ({ type: "evaluate", requestId, sets: sets as Record<string, number>[] }),
        (r) => ("results" in r ? r.results : undefined),
        "evaluation failed",
      ),
      analyticBlocks: (freeIds, freeValues) => fromAll(
        (requestId) => ({ type: "analytic", requestId, freeIds, freeValues }),
        (r) => ("columns" in r ? r.columns : undefined),
        "analytic columns failed",
      ),
      bandLimit: async (w, job) => {
        const worker = this.workers[w];
        // A pool disposed mid-evaluation (cancel) has no workers left.
        if (!worker) throw new Error(`termination failed: ${CANCELLED}`);
        const r = await this.send(worker, { type: "bandLimitBatch", requestId: this.nextId++, ...job });
        if (!r.ok || !("curves" in r)) throw evaluationError(r, "termination failed");
        return r.curves;
      },
    };
  }

  async analyticColumns(freeParams: readonly RefinementParameter[], freeValues: readonly number[]): Promise<(Float64Array | null)[]> {
    if (!this.split) throw new Error("analytic columns are computed by a split pool only");
    return this.split.analyticColumns(freeParams, freeValues);
  }

  async evaluate(sets: readonly Record<string, number>[]): Promise<Float64Array[]> {
    if (this.split) return this.split.evaluate(sets);
    const n = this.workers.length;
    const chunkSize = Math.ceil(sets.length / n);
    const jobs: Promise<ComputeResponse>[] = [];
    for (let w = 0, start = 0; w < n && start < sets.length; w++, start += chunkSize) {
      const chunk = sets.slice(start, start + chunkSize) as Record<string, number>[];
      jobs.push(this.send(this.workers[w]!, { type: "evaluate", requestId: this.nextId++, sets: chunk }));
    }
    const responses = await Promise.all(jobs);
    const out: Float64Array[] = [];
    for (const r of responses) {
      if (!r.ok || !("results" in r)) throw evaluationError(r, "evaluation failed");
      out.push(...r.results);
    }
    return out;
  }

  dispose(): void {
    for (const w of this.workers) w.terminate();
    this.workers.length = 0;
    // SETTLE every in-flight request, don't just forget it. `cancel()` disposes
    // the active pool, and a terminated worker will never answer — so dropping
    // the resolvers leaves `evaluate` awaiting forever, which strands
    // refineParallel → refineMultiStart → the caller's promise, and the UI sits
    // on "Refining…" with no way out. Resolving with an error makes `evaluate`
    // throw, which the callers already handle. Mirrors the worker `error` path.
    for (const [id, entry] of this.pending) {
      this.pending.delete(id);
      entry.resolve({ requestId: id, ok: false, error: CANCELLED });
    }
  }
}

/** Result of {@link ComputeClient.refineMagneticPowderMultiStart}: the standard
 *  multi-start report plus the magnetic degeneracies (flat directions / ±m sign)
 *  detected at the final converged state (workers/strategy.ts). */
export type MagneticMultiStartResult = MomentSearchResult;

/** The evaluator specs that carry a magnetic model over a fitted pattern — the
 *  reciprocal-space powder co-refinement and its real-space mPDF twin; the
 *  pattern's points are what the joint fit's progress streams. */
type MagneticEvaluatorSpec = Extract<EvaluatorSpec, { kind: "magneticPowder" | "mpdf" }>;

export class ComputeClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly progress = new Map<number, PowderProgress>();
  private activePool: EvaluatorPool | null = null;
  private activeGpu: GpuEvaluator | null = null;

  private ensureWorker(): Worker | null {
    if (this.worker) return this.worker;
    if (typeof Worker === "undefined") return null;
    this.worker = spawnWorker();
    this.worker.addEventListener("message", (event: MessageEvent<WorkerMessage>) => {
      const msg = event.data;
      if ("progress" in msg) {
        this.progress.get(msg.requestId)?.(msg.progress.yCalc, msg.progress.rWeighted);
        return;
      }
      const resolve = this.pending.get(msg.requestId);
      if (resolve) {
        this.pending.delete(msg.requestId);
        this.progress.delete(msg.requestId);
        resolve(msg);
      }
    });
    // Surface a worker load failure as a rejected request rather than an infinite
    // wait (see spawnWorker's note on the data:-URL hang).
    this.worker.addEventListener("error", () => {
      for (const [id, resolve] of this.pending) {
        this.pending.delete(id);
        this.progress.delete(id);
        resolve({ requestId: id, ok: false, error: "compute worker failed to load" });
      }
    });
    return this.worker;
  }

  private run(req: ComputeRequest, onProgress?: PowderProgress): Promise<RefinementResult> {
    const worker = this.ensureWorker();
    if (!worker) {
      return Promise.resolve(runInline(req, onProgress));
    }
    return new Promise<RefinementResult>((resolve, reject) => {
      if (onProgress) this.progress.set(req.requestId, onProgress);
      this.pending.set(req.requestId, (response) => {
        // The result arrives as a copy, so the worker's record of the curve it ended on is made again for it.
        if (response.ok && "result" in response) resolve(response.yCalc ? recordResultYCalc(response.result, response.yCalc) : response.result);
        else reject(new Error(response.ok ? "unexpected response" : response.error));
      });
      worker.postMessage(req);
    });
  }

  refinePowder(req: Omit<RefinePowderRequest, "requestId" | "type">, onProgress?: PowderProgress): Promise<RefinementResult> {
    return this.run({ ...req, type: "refinePowder", requestId: this.nextId++ }, onProgress);
  }

  /** Real-space PDF refinement off the main thread (inline in node/tests). */
  refinePdf(req: Omit<RefinePdfRequest, "requestId" | "type">, onProgress?: PowderProgress): Promise<RefinementResult> {
    return this.run({ ...req, type: "refinePdf", requestId: this.nextId++ }, onProgress);
  }

  /** Nuclear + magnetic real-space (mPDF) co-refinement off the main thread. */
  refineMpdf(req: Omit<RefineMpdfRequest, "requestId" | "type">, onProgress?: PowderProgress): Promise<RefinementResult> {
    return this.run({ ...req, type: "refineMpdf", requestId: this.nextId++ }, onProgress);
  }

  /**
   * Le Bail cell pre-fit off the main thread: refine the cell against peak
   * positions with free intensities (no structure), returning the refined cell +
   * free-cell values to seed a structural refinement. Runs inline only when no
   * worker is available (node/tests).
   */
  leBailPrefit(req: Omit<LeBailPrefitRequest, "requestId" | "type">): Promise<LeBailPrefitResult> {
    const worker = this.ensureWorker();
    const full: LeBailPrefitRequest = { ...req, type: "leBailPrefit", requestId: this.nextId++ };
    if (!worker) {
      return Promise.resolve(leBailCellPrefit(req.structure, req.pattern, req.cellParameters, req.cellBindings, {
        shape: req.shape,
        ...(req.eta !== undefined ? { eta: req.eta } : {}),
        ...(req.fitRange ? { fitRange: req.fitRange } : {}),
        ...(req.tof ? { tof: req.tof } : {}),
        ...(req.lowAngleFirst ? { lowAngleFirst: true } : {}),
      }));
    }
    return new Promise<LeBailPrefitResult>((resolve, reject) => {
      this.pending.set(full.requestId, (response) => {
        if (response.ok && "leBail" in response) resolve(response.leBail);
        else reject(new Error(response.ok ? "unexpected response" : response.error));
      });
      worker.postMessage(full);
    });
  }

  /**
   * The joint two-phase ξ fit (core/workflow/pdfTwoPhaseJoint) off the main
   * thread: the forms asked, one after the other, in one worker. Not on the
   * evaluator pool yet: a fit takes about a minute on a small cell. Cancel
   * rejects it with CANCELLED. Runs in this thread only when no worker exists
   * (node/tests).
   */
  refinePdfTwoPhase(req: Omit<RefinePdfTwoPhaseRequest, "requestId" | "type">): Promise<JointTwoPhaseFit[]> {
    const worker = this.ensureWorker();
    const full: RefinePdfTwoPhaseRequest = { ...req, type: "refinePdfTwoPhase", requestId: this.nextId++ };
    if (!worker) return Promise.resolve(runTwoPhaseJoint(req));
    return new Promise<JointTwoPhaseFit[]>((resolve, reject) => {
      this.pending.set(full.requestId, (response) => {
        if (response.ok && "twoPhase" in response) resolve(response.twoPhase);
        else reject(new Error(response.ok ? "unexpected response" : response.error));
      });
      worker.postMessage(full);
    });
  }

  /**
   * Pool size: leave one core for the UI/driver; 0 or 1 means "don't pool".
   * At most 6 workers, or 16 for a pool on a spec that splits by grid block
   * (workers/pdfSplitPool `poolLimit`: a single-phase PDF problem, whose
   * workers each hold a share of the pairs and not a replica). Without a spec
   * the answer only says whether to pool at all.
   */
  private poolSize(spec?: EvaluatorSpec): number {
    if (typeof Worker === "undefined") return 0;
    const cores = typeof navigator !== "undefined" ? navigator.hardwareConcurrency ?? 2 : 2;
    return Math.max(0, Math.min(spec ? poolLimit(spec) : REPLICA_POOL_LIMIT, cores - 1));
  }

  /** The evaluator spec for a powder request (single-phase or multi-phase). */
  private powderSpec(req: Omit<RefinePowderRequest, "requestId" | "type">): EvaluatorSpec {
    const multiPhase = req.extraPhases && req.extraPhases.length > 0;
    return multiPhase
      ? {
          kind: "multiPhasePowder",
          phases: [{ structure: req.structure, id: req.structure.id }, ...req.extraPhases!.map((st) => ({ structure: st, id: st.id }))],
          pattern: req.pattern,
          parameters: req.parameters,
          bindings: req.bindings,
          ...(req.restraints ? { restraints: req.restraints } : {}),
          shape: req.shape,
          ...(req.eta !== undefined ? { eta: req.eta } : {}),
          ...(req.lorentz !== undefined ? { lorentz: req.lorentz } : {}),
          ...(req.backgroundType !== undefined ? { backgroundType: req.backgroundType } : {}),
          ...(req.fitRange ? { fitRange: req.fitRange } : {}),
        }
      : {
          kind: "powder",
          structure: req.structure,
          pattern: req.pattern,
          parameters: req.parameters,
          bindings: req.bindings,
          ...(req.restraints ? { restraints: req.restraints } : {}),
          shape: req.shape,
          ...(req.eta !== undefined ? { eta: req.eta } : {}),
          ...(req.lorentz !== undefined ? { lorentz: req.lorentz } : {}),
          ...(req.backgroundType !== undefined ? { backgroundType: req.backgroundType } : {}),
          ...(req.fitRange ? { fitRange: req.fitRange } : {}),
        };
  }

  /**
   * PDF refinement with the Jacobian parallelized over the evaluator pool —
   * same replica-construction guarantee as the powder path (both sides build
   * from `buildProblemForSpec`, so pooled and serial are bit-identical). The
   * staged sequence runs each stage's Jacobian on the pool too; falls back to
   * the single-worker `refinePdf` when pooling is unavailable.
   */
  async refinePdfParallel(
    req: Omit<RefinePdfRequest, "requestId" | "type">,
    onProgress?: PowderProgress,
  ): Promise<RefinementResult> {
    const size = this.poolSize();
    if (size < 2) {
      return this.refinePdf(req, onProgress);
    }
    const spec = this.pdfSpec(req);
    if (req.staged && req.staged.length > 0) {
      return this.runStagedParallel(spec, req.staged, req.options ?? {}, req.pattern.points.length, onProgress);
    }
    return this.runParallel(spec, req.options ?? {}, req.pattern.points.length, onProgress, false);
  }

  /**
   * Nuclear + magnetic real-space (mPDF) co-refinement with the Jacobian
   * parallelized over the evaluator pool — the real-space twin of
   * `refineMagneticPowderParallel`, built from the same `buildProblemForSpec`
   * so pooled and serial are bit-identical. Falls back to the single-worker
   * `refineMpdf` when pooling is unavailable.
   */
  async refineMpdfParallel(
    req: Omit<RefineMpdfRequest, "requestId" | "type">,
    onProgress?: PowderProgress,
  ): Promise<RefinementResult> {
    if (this.poolSize() < 2) {
      return this.refineMpdf(req, onProgress);
    }
    const spec = this.mpdfSpec(req);
    if (req.staged && req.staged.length > 0) {
      return this.runStagedParallel(spec, req.staged, req.options ?? {}, req.pattern.points.length, onProgress);
    }
    return this.runParallel(spec, req.options ?? {}, req.pattern.points.length, onProgress, false);
  }

  /** The mpdf EvaluatorSpec for a refine request. */
  private mpdfSpec(req: Omit<RefineMpdfRequest, "requestId" | "type">): Extract<EvaluatorSpec, { kind: "mpdf" }> {
    return {
      kind: "mpdf",
      structure: req.structure,
      magnetic: req.magnetic,
      pattern: req.pattern,
      parameters: req.parameters,
      bindings: req.bindings,
      ...(req.restraints && req.restraints.length ? { restraints: req.restraints } : {}),
      ...(req.fitRange ? { fitRange: req.fitRange } : {}),
    };
  }

  /**
   * Local-minimum-resistant mPDF refinement — the real-space "Escape min". The
   * moment-sign (±m) and sublattice-partition degeneracies are properties of the
   * magnetic model, not of the observable, so this is the SAME strategy the
   * magnetic powder path uses (see {@link refineMagneticPowderMultiStart}),
   * shared verbatim through {@link magneticMultiStartForSpec}.
   */
  async refineMpdfMultiStart(
    req: Omit<RefineMpdfRequest, "requestId" | "type">,
    multiStart: MultiStartOptions = {},
    onProgress?: PowderProgress,
  ): Promise<MagneticMultiStartResult> {
    return this.magneticMultiStartForSpec(this.mpdfSpec(req), multiStart, req.options ?? {}, onProgress);
  }

  /** Posterior sampling over an mPDF (nuclear + magnetic real-space) problem. */
  async sampleMpdfPosterior(
    req: Omit<RefineMpdfRequest, "requestId" | "type">,
    options: SampleOptions,
  ): Promise<SampleResult> {
    return this.sampleForSpec(this.mpdfSpec(req), options);
  }

  /** The pdf EvaluatorSpec for a refine request (single- or multi-phase). */
  private pdfSpec(req: Omit<RefinePdfRequest, "requestId" | "type">): Extract<EvaluatorSpec, { kind: "pdf" }> {
    return {
      kind: "pdf",
      structure: req.structure,
      ...(req.extraPhases && req.extraPhases.length ? { extraPhases: req.extraPhases } : {}),
      pattern: req.pattern,
      parameters: req.parameters,
      bindings: req.bindings,
      ...(req.restraints && req.restraints.length ? { restraints: req.restraints } : {}),
      ...(req.fitRange ? { fitRange: req.fitRange } : {}),
    };
  }

  /**
   * Multi-start PDF refinement (escape local minima): one baseline refine plus
   * perturbed restarts sharing ONE evaluator pool, keeping the lowest-χ² result
   * — the real-space twin of `refinePowderMultiStart` (same generic core).
   */
  async refinePdfMultiStart(
    req: Omit<RefinePdfRequest, "requestId" | "type">,
    multiStart: MultiStartOptions = {},
    onProgress?: PowderProgress,
  ): Promise<MultiStartResult> {
    const spec = this.pdfSpec(req);
    const options = req.options ?? {};
    const patternLen = req.pattern.points.length;

    if (this.poolSize() < 2) {
      const runOnce = (start: readonly RefinementParameter[]): { parameters: RefinementParameter[]; final: RefinementResult } => {
        const result = refine(buildProblemForSpec({ ...spec, parameters: [...start] }), options);
        return { parameters: applyResultToParams(start, result), final: result };
      };
      return refineMultiStart(spec.parameters, runOnce, multiStart);
    }

    const pool = new EvaluatorPool(this.poolSize(spec));
    this.activePool = pool;
    try {
      await pool.init(spec);
      const onIteration = onProgress
        ? (yCalc: Float64Array, agreement: AgreementFactors): void =>
            onProgress(Array.from(yCalc.subarray(0, patternLen)), agreement.rWeighted ?? 0)
        : undefined;
      const policy = analyticDriverPolicy(spec, { ...options, ...(onIteration ? { onIteration } : {}) });
      const runOnce = async (start: readonly RefinementParameter[]): Promise<{ parameters: RefinementParameter[]; final: RefinementResult }> => {
        const problem = buildProblemForSpec({ ...spec, parameters: [...start] });
        const result = await refineParallel(problem, policy.opts, pool, policy.driver);
        return { parameters: applyResultToParams(start, result), final: result };
      };
      return await refineMultiStart(spec.parameters, runOnce, multiStart);
    } finally {
      pool.dispose();
      if (this.activePool === pool) this.activePool = null;
    }
  }

  /**
   * Boxcar (sliding-window) PDF refinement: the sequential controller over the
   * SAME pattern with per-box fit ranges, each box seeded from the previous
   * one's refined values (see core/workflow/pdfBoxcar.ts for the window plan).
   * With a magnetic model the boxes solve the mPDF co-refinement problem, so a
   * spin-model page runs its boxcar against the identical residual it refines.
   *
   * One evaluator pool serves every box (as the multi-start does), but unlike
   * the multi-start it must RE-INIT the replicas per box: the fit range is part
   * of the problem (window, observation count), not of the value record. The
   * partial series survives cancellation — completed boxes have already been
   * delivered through `onStep` when the pool's rejection propagates.
   *
   * `restarts` adds a randomized multi-start INSIDE each box: the seeded values
   * stay as the baseline candidate and `restarts` perturbed starts are refined
   * alongside it, the lowest-χ² one winning and seeding the next box. That is
   * the answer to a boxcar's characteristic failure — seeding every box from
   * the last one makes the series path-dependent, so a track can inherit one
   * box's local minimum all the way out. Costs (restarts + 1)× the scan.
   */
  async refinePdfBoxcar(
    req: Omit<RefinePdfRequest, "requestId" | "type" | "fitRange">,
    windows: readonly BoxcarWindow[],
    boxcar: {
      /** Present → the boxes refine nuclear + magnetic G(r) (the mPDF problem). */
      readonly magnetic?: MagneticModel;
      readonly seedFromPrevious?: boolean;
      readonly rejectDiverged?: boolean;
      /** Perturbed random restarts per box (0 = seed only). */
      readonly restarts?: number;
      readonly onStep?: SequentialOptions["onStep"];
    } = {},
  ): Promise<SequentialResult> {
    const base: Extract<EvaluatorSpec, { kind: "pdf" | "mpdf" }> = boxcar.magnetic
      ? this.mpdfSpec({
          structure: req.structure,
          magnetic: boxcar.magnetic,
          pattern: req.pattern,
          parameters: req.parameters,
          bindings: req.bindings,
          ...(req.restraints ? { restraints: req.restraints } : {}),
        })
      : this.pdfSpec(req);
    return this.withPool(base, (pool) => boxcarScan(base, windows, poolSolver(pool), {
      refineOptions: req.options ?? {},
      ...(boxcar.seedFromPrevious !== undefined ? { seedFromPrevious: boxcar.seedFromPrevious } : {}),
      ...(boxcar.rejectDiverged !== undefined ? { rejectDiverged: boxcar.rejectDiverged } : {}),
      ...(boxcar.restarts !== undefined ? { restarts: boxcar.restarts } : {}),
      ...(boxcar.onStep ? { onStep: boxcar.onStep } : {}),
    }));
  }

  /**
   * Bayesian posterior sampling over any evaluator-spec problem (ensemble
   * MCMC): the sans-io sampler generator runs on THIS thread, and every
   * half-ensemble batch of `calculate` evaluations fans out over the evaluator
   * pool — the exact contract `refineParallel` uses, so pooled and serial
   * chains are bit-identical (RNG never leaves the generator). Falls back to
   * fully in-thread sampling when pooling is unavailable. `options.onStep`
   * fires on the driver thread each ensemble step (progress display);
   * `options.init` continues a previous run's chain from its resume token.
   */
  private async sampleForSpec(spec: EvaluatorSpec, options: SampleOptions): Promise<SampleResult> {
    const problem = buildProblemForSpec(spec);
    if (this.poolSize() < 2) {
      if (!options.signal) return samplePosterior(problem, options);
      // In this thread but stoppable: each batch waits a macrotask first, so a
      // Stop click is handled between batches (same chain: order is kept).
      const inThread: BatchEvaluator = {
        evaluate: async (sets) => {
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
          return sets.map((values) => problem.calculate(values));
        },
      };
      return samplePosteriorParallel(problem, options, inThread);
    }
    const pool = new EvaluatorPool(this.poolSize(spec));
    this.activePool = pool;
    try {
      await pool.init(spec);
      return await samplePosteriorParallel(problem, options, pool);
    } finally {
      pool.dispose();
      if (this.activePool === pool) this.activePool = null;
    }
  }

  /** Posterior sampling over a PDF problem (single- or multi-phase). */
  async samplePdfPosterior(
    req: Omit<RefinePdfRequest, "requestId" | "type">,
    options: SampleOptions,
  ): Promise<SampleResult> {
    return this.sampleForSpec(this.pdfSpec(req), options);
  }

  /** Posterior sampling over a nuclear powder problem (single- or multi-phase). */
  async samplePowderPosterior(
    req: Omit<RefinePowderRequest, "requestId" | "type">,
    options: SampleOptions,
  ): Promise<SampleResult> {
    return this.sampleForSpec(this.powderSpec(req), options);
  }

  /** Posterior sampling over a nuclear+magnetic powder co-refinement problem. */
  async sampleMagneticPowderPosterior(
    spec: Omit<Extract<EvaluatorSpec, { kind: "magneticPowder" }>, "kind">,
    options: SampleOptions,
  ): Promise<SampleResult> {
    return this.sampleForSpec({ kind: "magneticPowder", ...spec }, options);
  }

  /**
   * Flat powder refinement with the Jacobian parallelized over an evaluator
   * pool. Bit-identical to `refinePowder` (same generator core, replica
   * problems from the same builder); falls back to it when pooling is
   * unavailable or the request needs paths the pool does not cover
   * (staged sequences, multi-phase).
   */
  async refinePowderParallel(
    req: Omit<RefinePowderRequest, "requestId" | "type">,
    onProgress?: PowderProgress,
  ): Promise<RefinementResult> {
    const size = this.poolSize();
    if (size < 2) {
      return this.refinePowder(req, onProgress);
    }
    const spec = this.powderSpec(req);
    if (req.staged && req.staged.length > 0) {
      // Staged sequence with every stage's Jacobian on the pool. One init
      // serves all stages: replicas evaluate from the full values record, so
      // stage-local fixed flags and carried values never touch them.
      return this.runStagedParallel(spec, req.staged, req.options ?? {}, req.pattern.points.length, onProgress);
    }
    return this.runParallel(spec, req.options ?? {}, req.pattern.points.length, onProgress, req.useGpu ?? false);
  }

  /**
   * Multi-start powder refinement (escape local minima): one baseline refine
   * plus `multiStart.restarts` perturbed restarts, keeping the lowest-χ² result.
   * Every start is a full pool-parallel refine sharing ONE evaluator pool (init
   * once, reuse across restarts), so the cost is ~(restarts+1)× a single refine
   * without repeated worker spin-up. Works for single- and multi-phase powder.
   */
  async refinePowderMultiStart(
    req: Omit<RefinePowderRequest, "requestId" | "type">,
    multiStart: MultiStartOptions = {},
    onProgress?: PowderProgress,
  ): Promise<MultiStartResult> {
    const spec = this.powderSpec(req);
    const options = req.options ?? {};
    const patternLen = req.pattern.points.length;

    if (this.poolSize() < 2) {
      // No pool: run each start in-thread through the serial engine.
      const runOnce = (start: readonly RefinementParameter[]): { parameters: RefinementParameter[]; final: RefinementResult } => {
        const result = refine(buildProblemForSpec({ ...spec, parameters: [...start] }), options);
        return { parameters: applyResultToParams(start, result), final: result };
      };
      return refineMultiStart(spec.parameters, runOnce, multiStart);
    }

    const pool = new EvaluatorPool(this.poolSize(spec));
    this.activePool = pool;
    try {
      await pool.init(spec);
      const onIteration = onProgress
        ? (yCalc: Float64Array, agreement: AgreementFactors): void =>
            onProgress(Array.from(yCalc.subarray(0, patternLen)), agreement.rWeighted ?? 0)
        : undefined;
      const runOnce = async (start: readonly RefinementParameter[]): Promise<{ parameters: RefinementParameter[]; final: RefinementResult }> => {
        const problem = buildProblemForSpec({ ...spec, parameters: [...start] });
        const result = await refineParallel(problem, { ...options, ...(onIteration ? { onIteration } : {}) }, pool);
        return { parameters: applyResultToParams(start, result), final: result };
      };
      return await refineMultiStart(spec.parameters, runOnce, multiStart);
    } finally {
      pool.dispose();
      if (this.activePool === pool) this.activePool = null;
    }
  }

  private async runStagedParallel(
    spec: EvaluatorSpec,
    staged: RefinePowderRequest["staged"] & object,
    options: Partial<RefinementOptions>,
    patternLen: number,
    onProgress?: PowderProgress,
  ): Promise<RefinementResult> {
    const pool = new EvaluatorPool(this.poolSize(spec));
    this.activePool = pool;
    try {
      await pool.init(spec);
      const onIteration = onProgress
        ? (yCalc: Float64Array, agreement: AgreementFactors): void =>
            onProgress(Array.from(yCalc.subarray(0, patternLen)), agreement.rWeighted ?? 0)
        : undefined;
      const policy = analyticDriverPolicy(spec, { ...options, ...(onIteration ? { onIteration } : {}) });
      const out = await refineStagedAsync(
        spec.parameters,
        (params) => buildProblemForSpec({ ...spec, parameters: [...params] }),
        stagesFromKindGroups(staged),
        policy.opts,
        (problem, o) => refineParallel(problem, o, pool, policy.driver),
      );
      if (!out.final) throw new Error("staged refinement unlocked no parameters");
      return out.final;
    } finally {
      pool.dispose();
      if (this.activePool === pool) this.activePool = null;
    }
  }

  /** Nuclear + magnetic powder co-refinement through the evaluator pool. */
  async refineMagneticPowderParallel(
    spec: Omit<Extract<EvaluatorSpec, { kind: "magneticPowder" }>, "kind">,
    options: Partial<RefinementOptions> = {},
    onProgress?: PowderProgress,
  ): Promise<RefinementResult> {
    const full: EvaluatorSpec = { kind: "magneticPowder", ...spec };
    const size = this.poolSize();
    if (size < 2) {
      const problem = buildProblemForSpec(full);
      return refine(problem, options);
    }
    return this.runParallel(full, options, spec.pattern.points.length, onProgress);
  }

  /**
   * Local-minimum-resistant magnetic powder refinement — the "Escape min" path
   * for magnetic structures (GAP #1), the moment search of workers/strategy.ts
   * (momentMultiStart) on this client's pool. Phase 1a on Mn₃Ga showed the
   * instability is NOT distinct deep minima but a near-flat "sublattice-partition"
   * valley plus the global time-reversal (±m) degeneracy
   * (docs/REFINEMENT_NOTES.md). So the strategy is, cheapest-sufficient-first:
   *
   *  1. FREEZE the nuclear scaffold and search ONLY the moment subspace with the
   *     existing seeded multi-start — leaving the TOF profile free during the
   *     moment search is exactly what let one 1a start diverge, and the
   *     moment↔moment flat direction reads clean only with nuclear held.
   *  2. Seed the best moment partition into ONE final joint LM over the caller's
   *     full freed set; e.s.d.s and correlations are reported from that step only.
   *  3. Canonicalize the global sign so ±m twins collapse to one deterministic
   *     answer, and surface the data-limited (flat) directions as a degeneracy
   *     report rather than pretending a unique partition.
   *
   * Basin hopping is intentionally NOT added: 1a found no discrete basins to hop
   * between (23/24 starts within <1% of the same χ²).
   */
  async refineMagneticPowderMultiStart(
    spec: Omit<Extract<EvaluatorSpec, { kind: "magneticPowder" }>, "kind">,
    multiStart: MultiStartOptions = {},
    options: Partial<RefinementOptions> = {},
    onProgress?: PowderProgress,
  ): Promise<MagneticMultiStartResult> {
    return this.magneticMultiStartForSpec({ kind: "magneticPowder", ...spec }, multiStart, options, onProgress);
  }

  /**
   * The moment search for the pattern engines (reciprocal-space powder and
   * real-space mPDF), with the joint fit's progress streamed. Every observable
   * sees the same ±m sign and sublattice-partition flat directions, because
   * those live in the magnetic MODEL — so one strategy (workers/strategy.ts,
   * momentMultiStart) serves these and the single crystal alike.
   */
  private async magneticMultiStartForSpec(
    spec: MagneticEvaluatorSpec,
    multiStart: MultiStartOptions,
    options: Partial<RefinementOptions>,
    onProgress?: PowderProgress,
  ): Promise<MagneticMultiStartResult> {
    // The search itself is the strategy module's (workers/strategy.ts). Each
    // restart is a moment-only solve; a real-space mPDF evaluation is not cheap
    // (it re-sums the spin pairs over an extended grid), and eight restarts of
    // it in this thread froze the browser for about a minute, so every solve
    // runs on one pool whenever workers exist. The joint fit streams its
    // progress.
    const patternLen = spec.pattern.points.length;
    const jointOptions = onProgress
      ? { ...options, onIteration: (yCalc: Float64Array, agreement: AgreementFactors): void => onProgress(Array.from(yCalc.subarray(0, patternLen)), agreement.rWeighted ?? 0) }
      : options;
    return this.withPool(spec, (pool) => momentMultiStart(spec, poolSolver(pool), multiStart, options, jointOptions));
  }

  /** A strategy on one evaluator pool, sized for the spec it solves, when workers exist (cancel disposes it), or in this thread. */
  private async withPool<T>(spec: EvaluatorSpec, run: (pool: EvaluatorPool | null) => Promise<T>): Promise<T> {
    const pool = this.poolSize() >= 2 ? new EvaluatorPool(this.poolSize(spec)) : null;
    if (pool) this.activePool = pool;
    try {
      return await run(pool);
    } finally {
      if (pool) {
        pool.dispose();
        if (this.activePool === pool) this.activePool = null;
      }
    }
  }

  private async runParallel(
    spec: EvaluatorSpec,
    options: Partial<RefinementOptions>,
    patternLen: number,
    onProgress?: PowderProgress,
    useGpu = false,
  ): Promise<RefinementResult> {
    const onIteration = onProgress
      ? (yCalc: Float64Array, agreement: AgreementFactors): void =>
          onProgress(Array.from(yCalc.subarray(0, patternLen)), agreement.rWeighted ?? 0)
      : undefined;
    const opts = { ...options, ...(onIteration ? { onIteration } : {}) };

    // GPU |F|² path (opt-in): single-phase nuclear powder batches its Jacobian
    // columns through the structure-factor kernel in ONE worker. Falls through to
    // the CPU pool when not requested, WebGPU is unavailable, or the worker could
    // not engage it — the baseline/trial evaluations stay on the driver either way.
    // A time-of-flight fit never takes it: its derivative columns would carry the kernel's
    // single-precision round-off (gpuScope.ts).
    if (useGpu && spec.kind === "powder" && gpuServesPowderPattern(spec.pattern) && hasWebGpu()) {
      const gpuEval = new GpuEvaluator();
      let engaged = false;
      try {
        engaged = await gpuEval.init(spec);
      } catch {
        // No adapter, a failed worker load, a rejected device: stay on the CPU pool.
      }
      if (engaged) {
        this.activeGpu = gpuEval;
        try {
          // The kernel's |F|² are single precision: the B_iso, U and occupancy
          // columns are differenced over a wider step (gpuScope.ts).
          return await refineParallel(buildProblemForSpec(spec), { differenceSteps: GPU_DIFFERENCE_STEPS, ...opts }, gpuEval);
        } finally {
          gpuEval.dispose();
          if (this.activeGpu === gpuEval) this.activeGpu = null;
        }
      }
      gpuEval.dispose();
    }

    const pool = new EvaluatorPool(this.poolSize(spec));
    this.activePool = pool;
    try {
      await pool.init(spec);
      const policy = analyticDriverPolicy(spec, opts);
      return await refineParallel(buildProblemForSpec(spec), policy.opts, pool, policy.driver);
    } finally {
      pool.dispose();
      if (this.activePool === pool) this.activePool = null;
    }
  }

  refineSingleCrystal(
    req: Omit<RefineSingleCrystalRequest, "requestId" | "type">,
  ): Promise<RefinementResult> {
    return this.run({ ...req, type: "refineSingleCrystal", requestId: this.nextId++ });
  }

  /** Single-crystal refinement with the Jacobian over the evaluator pool —
   *  nearly every SC parameter is geometry (each column recomputes all |F|²),
   *  so large aniso-ADP refinements scale with the pool size. */
  async refineSingleCrystalParallel(
    req: Omit<RefineSingleCrystalRequest, "requestId" | "type">,
  ): Promise<RefinementResult> {
    // With analytic derivatives one kernel pass yields every column: the serial
    // worker, which computes them off the UI thread, beats the pool's two
    // evaluations per parameter by far.
    if (this.poolSize() < 2 || req.options?.analyticDerivatives) return this.refineSingleCrystal(req);
    // The pool evaluates one problem: a weighting scheme's weights are fixed at the start.
    const spec: EvaluatorSpec = { kind: "singleCrystal", structure: req.structure, dataset: withFitWeights(req.structure, req.dataset, req.parameters, req.bindings), parameters: req.parameters, bindings: req.bindings };
    return this.runParallel(spec, req.options ?? {}, req.dataset.reflections.length);
  }

  /**
   * Multi-start single-crystal F² refinement (escape local minima): one
   * baseline refine plus `multiStart.restarts` perturbed restarts, keeping the
   * lowest-χ² result — the single-crystal twin of `refinePowderMultiStart`
   * (same generic core; one evaluator pool shared across every start). An F²
   * surface traps LM readily: a positional mode driven onto its ±bound, or an
   * atom settled into a neighbour's basin, converges cleanly to a wrong answer
   * with a plausible wR2. Pass `multiStart.minKick` so a mode sitting at 0
   * still gets a physically sized kick (see MultiStartOptions).
   */
  async refineSingleCrystalMultiStart(
    req: Omit<RefineSingleCrystalRequest, "requestId" | "type">,
    multiStart: MultiStartOptions = {},
  ): Promise<MultiStartResult> {
    // Every start weighted alike (a weighting scheme's weights fixed at the base model), so their χ² compare.
    const spec: Extract<EvaluatorSpec, { kind: "singleCrystal" }> = {
      kind: "singleCrystal", structure: req.structure, dataset: withFitWeights(req.structure, req.dataset, req.parameters, req.bindings), parameters: req.parameters, bindings: req.bindings,
    };
    const options = req.options ?? {};

    if (this.poolSize() < 2) {
      // No pool: run each start in-thread through the serial engine.
      const runOnce = (start: readonly RefinementParameter[]): { parameters: RefinementParameter[]; final: RefinementResult } => {
        const result = refine(buildProblemForSpec({ ...spec, parameters: [...start] }), options);
        return { parameters: applyResultToParams(start, result), final: result };
      };
      return refineMultiStart(spec.parameters, runOnce, multiStart);
    }

    const pool = new EvaluatorPool(this.poolSize(spec));
    this.activePool = pool;
    try {
      await pool.init(spec);
      // Analytic columns come from one kernel pass on the driver, about two
      // evaluations' work, where the pool would spend two per parameter.
      const driver = options.analyticDerivatives ? { analyticOnDriver: true } : {};
      const runOnce = async (start: readonly RefinementParameter[]): Promise<{ parameters: RefinementParameter[]; final: RefinementResult }> => {
        const result = await refineParallel(buildProblemForSpec({ ...spec, parameters: [...start] }), options, pool, driver);
        return { parameters: applyResultToParams(start, result), final: result };
      };
      return await refineMultiStart(spec.parameters, runOnce, multiStart);
    } finally {
      pool.dispose();
      if (this.activePool === pool) this.activePool = null;
    }
  }

  refineMagnetic(req: Omit<RefineMagneticRequest, "requestId" | "type">): Promise<RefinementResult> {
    return this.run({ ...req, type: "refineMagnetic", requestId: this.nextId++ });
  }

  /** Magnetic single-crystal (nuclear + moments) through the evaluator pool. */
  async refineMagneticParallel(req: Omit<RefineMagneticRequest, "requestId" | "type">): Promise<RefinementResult> {
    // Under a weighting scheme the fit is refined again with the weights of its own Fc², which one worker does (refineMagneticSingleCrystal); the pool evaluates one problem.
    if (this.poolSize() < 2 || (weighted(req.dataset) && !req.dataset.fitSigma)) return this.refineMagnetic(req);
    const spec: EvaluatorSpec = { kind: "magneticSingleCrystal", structure: req.structure, magnetic: req.magnetic, dataset: req.dataset, parameters: req.parameters, bindings: req.bindings };
    return this.runParallel(spec, req.options ?? {}, req.dataset.reflections.length);
  }

  /**
   * Local-minimum-resistant magnetic single-crystal refinement — the "escape min"
   * path for a single magnetic dataset (the merged magnetic-supercell `.int`,
   * whose nuclear reflections and satellites live in ONE dataset). Same shape as
   * the powder and joint siblings: freeze the nuclear scaffold, search the moment
   * subspace from a seeded multi-start, seed the best partition into one final LM
   * over the caller's full freed set, canonicalize the global ±m sign, and report
   * the data-limited moment directions.
   */
  async refineMagneticSingleCrystalMultiStart(
    spec: Omit<Extract<EvaluatorSpec, { kind: "magneticSingleCrystal" }>, "kind">,
    multiStart: MultiStartOptions = {},
    options: Partial<RefinementOptions> = {},
  ): Promise<MagneticMultiStartResult> {
    // The powder search's own strategy (workers/strategy.ts), on the pool when workers exist.
    // Every start weighted alike (a weighting scheme's weights fixed at the base model), so their χ² compare.
    const full = { kind: "magneticSingleCrystal" as const, ...spec, dataset: withMagneticFitWeights(spec.structure, spec.magnetic, spec.dataset, spec.parameters, spec.bindings) };
    return this.withPool(full, (pool) => momentMultiStart(full, poolSolver(pool), multiStart, options));
  }

  /** Abort any in-flight refinement: terminate the worker(s) (fresh ones are
   *  created on the next run) and reject every pending request as cancelled. */
  cancel(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.activePool?.dispose();
    this.activePool = null;
    this.activeGpu?.dispose();
    this.activeGpu = null;
    for (const [requestId, resolve] of this.pending) {
      resolve({ requestId, ok: false, error: CANCELLED });
    }
    this.pending.clear();
    this.progress.clear();
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    this.activePool?.dispose();
    this.activePool = null;
    this.activeGpu?.dispose();
    this.activeGpu = null;
    this.pending.clear();
  }
}

/** Error message a cancelled refinement rejects with (callers detect it). */
export const CANCELLED = "__refinement_cancelled__";

function runInline(req: ComputeRequest, onProgress?: PowderProgress): RefinementResult {
  if (req.type === "refinePowder") {
    return runPowderRefinement(req, onProgress);
  }
  if (req.type === "refinePdf") {
    return runPdfRefinement(req, onProgress);
  }
  if (req.type === "refineMpdf") {
    return runMpdfRefinement(req, onProgress);
  }
  if (req.type === "refineMagnetic") {
    return refineMagneticSingleCrystal(req.structure, req.magnetic, req.dataset, req.parameters, req.bindings, req.options ?? {});
  }
  if (req.type === "refineSingleCrystal") {
    return refineSingleCrystal(req.structure, req.dataset, req.parameters, req.bindings, req.options ?? {});
  }
  throw new Error(`request type ${req.type} has no in-thread fallback`);
}
