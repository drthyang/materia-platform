/// <reference lib="webworker" />
/**
 * Compute worker: runs refinement off the main thread so the UI stays
 * responsive. Only the refinement driver lives here; it delegates to the pure
 * core workflow builders.
 *
 * A worker can also act as an EVALUATOR — one member of the parallel-Jacobian
 * pool: `initEvaluator` builds a replica of the refinement problem from its
 * spec (the same construction path the driver uses, see
 * `buildProblemForSpec`), and each `evaluate` request maps value-sets through
 * the replica's pure `calculate`, returning the curves with zero-copy
 * transfer. Replica outputs are bit-identical to the driver's.
 */

import type { ComputeRequest, ComputeResponse, ComputeSuccess, EvaluatorSpec } from "@/workers/protocol";
import { refine, yCalcOfResult, type RefinementProblem } from "@/core/refinement/engine";
import { ModelDomainError, type RefinementResult } from "@/core/refinement/types";
import type { PdfRefinementProblem } from "@/core/workflow/pdf";
import { refineSingleCrystal } from "@/core/workflow/singleCrystalRefinement";
import { buildMagneticSingleCrystalProblem } from "@/core/workflow/magnetic";
import { runPowderRefinement, runPdfRefinement, runMpdfRefinement, buildProblemForSpec } from "@/workers/runPowder";
import { runBandLimitJob } from "@/workers/pdfSplitPool";
import { leBailCellPrefit } from "@/core/workflow/leBailPrefit";
import { GpuStructureFactor } from "@/workers/gpuStructureFactor";
import { evaluatePowderBatchOnGpu } from "@/workers/gpuPowderEvaluator";
import { runTwoPhaseJoint } from "@/workers/runTwoPhase";

const post = (msg: unknown, transfer?: Transferable[]): void =>
  (self as DedicatedWorkerGlobalScope).postMessage(msg, transfer ?? []);

/** The problem replica when this worker serves as a pool evaluator. */
let evaluatorProblem: RefinementProblem | null = null;
/** Set when the replica is one shard of a split pool: it answers with its block of the model grid. */
let shardProblem: PdfRefinementProblem | null = null;
/** GPU |F|² accelerator + its spec, set when this evaluator runs the GPU path. */
let gpu: GpuStructureFactor | null = null;
let gpuSpec: Extract<EvaluatorSpec, { kind: "powder" }> | null = null;

/** A refinement's response: the result, and beside it the calculated curve it ended on (when the engine recorded one). */
function refined(requestId: number, result: RefinementResult): ComputeSuccess {
  const yCalc = yCalcOfResult(result);
  return { requestId, ok: true, result, ...(yCalc ? { yCalc } : {}) };
}

async function handle(req: ComputeRequest): Promise<ComputeResponse> {
  try {
    if (req.type === "initEvaluator") {
      evaluatorProblem = null;
      shardProblem = null;
      evaluatorProblem = buildProblemForSpec(req.spec, req.shard);
      shardProblem = req.shard ? (evaluatorProblem as PdfRefinementProblem) : null;
      gpu = null;
      gpuSpec = null;
      // GPU |F|² path: single-phase nuclear powder only. Feature-detected; on any
      // failure the worker just serves the CPU forward model (gpu: false).
      if (req.useGpu && req.spec.kind === "powder") {
        gpu = await GpuStructureFactor.create();
        if (gpu) gpuSpec = req.spec;
      }
      return { requestId: req.requestId, ok: true, ready: true, gpu: gpu !== null };
    }
    if (req.type === "evaluate") {
      if (!evaluatorProblem) throw new Error("evaluate before initEvaluator");
      const results = shardProblem
        ? req.sets.map((values) => shardProblem!.split.evaluateBlock(values))
        : gpu && gpuSpec
          ? await evaluatePowderBatchOnGpu(gpuSpec, evaluatorProblem, gpu, req.sets)
          : req.sets.map((values) => evaluatorProblem!.calculate(values));
      return { requestId: req.requestId, ok: true, results };
    }
    if (req.type === "analytic") {
      if (!shardProblem) throw new Error("analytic columns are asked of a split pool's shards only");
      const byId = new Map(shardProblem.parameters.map((p) => [p.id, p] as const));
      const freeParams = req.freeIds.map((id) => byId.get(id)!);
      return { requestId: req.requestId, ok: true, columns: shardProblem.split.analyticBlock(freeParams, req.freeValues) };
    }
    if (req.type === "bandLimitBatch") {
      // A split pool's termination, shared among its workers by rows: no replica is read.
      return { requestId: req.requestId, ok: true, curves: runBandLimitJob(req) };
    }
    if (req.type === "refinePowder") {
      // Emit each accepted cycle's calculated curve as a progress message so the
      // UI can animate convergence; the final result is returned below.
      const result = runPowderRefinement(req, (yCalc, rWeighted) =>
        post({ requestId: req.requestId, progress: { yCalc, rWeighted } }),
      );
      return refined(req.requestId, result);
    }
    if (req.type === "refinePdf") {
      const result = runPdfRefinement(req, (yCalc, rWeighted) =>
        post({ requestId: req.requestId, progress: { yCalc, rWeighted } }),
      );
      return refined(req.requestId, result);
    }
    if (req.type === "refineMpdf") {
      const result = runMpdfRefinement(req, (yCalc, rWeighted) =>
        post({ requestId: req.requestId, progress: { yCalc, rWeighted } }),
      );
      return refined(req.requestId, result);
    }
    if (req.type === "refinePdfTwoPhase") {
      return { requestId: req.requestId, ok: true, twoPhase: runTwoPhaseJoint(req) };
    }
    if (req.type === "leBailPrefit") {
      const leBail = leBailCellPrefit(req.structure, req.pattern, req.cellParameters, req.cellBindings, {
        shape: req.shape,
        ...(req.eta !== undefined ? { eta: req.eta } : {}),
        ...(req.fitRange ? { fitRange: req.fitRange } : {}),
        ...(req.tof ? { tof: req.tof } : {}),
        ...(req.lowAngleFirst ? { lowAngleFirst: true } : {}),
      });
      return { requestId: req.requestId, ok: true, leBail };
    }
    if (req.type === "refineMagnetic") {
      const problem = buildMagneticSingleCrystalProblem(
        req.structure, req.magnetic, req.dataset, req.parameters, req.bindings,
      );
      const result = refine(problem, req.options ?? {});
      return refined(req.requestId, result);
    }
    const result = refineSingleCrystal(req.structure, req.dataset, req.parameters, req.bindings, req.options ?? {});
    return refined(req.requestId, result);
  } catch (err) {
    return { requestId: req.requestId, ok: false, error: err instanceof Error ? err.message : String(err), ...(err instanceof ModelDomainError ? { domain: true } : {}) };
  }
}

self.addEventListener("message", (event: MessageEvent<ComputeRequest>) => {
  void handle(event.data).then((response) => {
    // Zero-copy the evaluation curves (or a shard's column blocks, a termination's rows, a fit's final curve) back to the driver.
    const transfer = "results" in response && response.ok
      ? response.results.map((r) => r.buffer as ArrayBuffer)
      : "columns" in response && response.ok
        ? response.columns.flatMap((c) => (c ? [c.buffer as ArrayBuffer] : []))
        : "curves" in response && response.ok
          ? response.curves.map((c) => c.buffer as ArrayBuffer)
          : "result" in response && response.ok && response.yCalc
            ? [response.yCalc.buffer as ArrayBuffer]
            : [];
    post(response, transfer);
  });
});
