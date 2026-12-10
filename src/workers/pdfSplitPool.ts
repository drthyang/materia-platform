/**
 * The driver's side of a PDF pool split by grid block (core/workflow/pdf
 * `PdfSplit`), written once for both runtimes: the browser's Web Workers
 * (workers/computeClient) and MCP's worker threads (mcp/nodeEvaluator) each
 * hand it a way to reach their workers, and get back the evaluator
 * `refineParallel` drives. Nothing here touches a Worker.
 *
 * One evaluation: every worker computes its block of the model curve, the
 * blocks are joined, and the joined curve is terminated. The termination's
 * rows are independent of one another (pdf/termination `bandLimitWindow`), so
 * the workers share them too, each summing a run of the data window's rows of
 * every curve; the driver only joins and places. A whole evaluation is then
 * off the driver's thread (in the browser, the page's), and every number is
 * the one `calculate` and `analyticColumns` return, bit for bit.
 */

import type { EvaluatorSpec } from "@/workers/protocol";
import type { BatchEvaluator } from "@/core/refinement/engine";
import type { RefinementParameter } from "@/core/refinement/types";
import { joinBlocks, type PdfRefinementProblem } from "@/core/workflow/pdf";
import { bandLimitWindow } from "@/core/pdf/termination";

/**
 * Whether a pool on this spec splits every evaluation by grid block: a
 * single-phase PDF problem. The multi-phase sum, the mPDF and every other
 * problem keep a whole replica per worker.
 */
export function splitsByBlock(spec: EvaluatorSpec): boolean {
  return spec.kind === "pdf" && !(spec.extraPhases && spec.extraPhases.length > 0);
}

/** The most workers of a pool whose workers each hold a whole replica of the problem. */
export const REPLICA_POOL_LIMIT = 6;
/** The most workers of a pool split by grid block. */
export const SPLIT_POOL_LIMIT = 16;

/**
 * The most workers of a pool on this spec. A replica of a long-window PDF or
 * mPDF problem holds a whole pair list (up to the 64 MiB storage budget), so
 * sixteen of them would be a gigabyte in one process; a shard of a split pool
 * holds only its block's share, and the blocks are balanced, so a split pool
 * may use every core it is given.
 */
export function poolLimit(spec: EvaluatorSpec): number {
  return splitsByBlock(spec) ? SPLIT_POOL_LIMIT : REPLICA_POOL_LIMIT;
}

/** One worker's share of a termination: rows [offset, offset + length) of every curve's band-limited sum. */
export interface BandLimitJob {
  /** The whole model curves (each row sums over all of its curve). */
  readonly curves: Float64Array[];
  readonly r0: number;
  readonly step: number;
  readonly qmax: number;
  readonly offset: number;
  readonly length: number;
}

/** The job, done: what a worker answers (and the driver itself, for a small one). */
export function runBandLimitJob(job: BandLimitJob): Float64Array[] {
  return job.curves.map((curve) => bandLimitWindow(curve, job.r0, job.step, job.qmax, job.offset, job.length));
}

/** How a split pool's driver reaches its workers; worker w holds shard w of `count`. */
export interface SplitWorkers {
  readonly count: number;
  /** Every worker's block of each set's model curve: [worker][set]. */
  evaluateBlocks(sets: readonly Record<string, number>[]): Promise<Float64Array[][]>;
  /** Every worker's block of every analytic column (null: finite differences): [worker][column]. */
  analyticBlocks(freeIds: string[], freeValues: number[]): Promise<(Float64Array | null)[][]>;
  /** One termination job on worker `w`. */
  bandLimit(w: number, job: BandLimitJob): Promise<Float64Array[]>;
}

/**
 * Below this many kernel products (curves × rows × grid points) the driver
 * sums a termination itself: about 5 ms of work, less than a trip to the
 * workers and back is worth (a boxcar's box, a short window).
 */
export const BAND_LIMIT_INLINE_PRODUCTS = 5e6;

/**
 * The evaluator of a split pool: `problem` is the driver's copy (it joins and
 * places, and never evaluates). `inlineBelow` is the size of termination the
 * driver sums itself (tests set it to share every one, or none).
 */
export function splitEvaluator(
  problem: PdfRefinementProblem,
  workers: SplitWorkers,
  inlineBelow = BAND_LIMIT_INLINE_PRODUCTS,
): BatchEvaluator & { readonly splitsEvaluations: true; analyticColumns(freeParams: readonly RefinementParameter[], freeValues: readonly number[]): Promise<(Float64Array | null)[]> } {
  const { split } = problem;

  /** The data window of each joined model curve, terminated when the problem terminates (null stays null). */
  const windowsOf = async (models: readonly (Float64Array | null)[]): Promise<(Float64Array | null)[]> => {
    const { offset, length } = split.window;
    const t = split.termination;
    if (!t) return models.map((m) => (m ? m.subarray(offset, offset + length) : null));
    const at = models.flatMap((m, i) => (m ? [i] : []));
    const out: (Float64Array | null)[] = models.map(() => null);
    if (at.length === 0 || length === 0) {
      for (const i of at) out[i] = new Float64Array(0);
      return out;
    }
    const curves = at.map((i) => models[i]!);
    const job = (rowOffset: number, rows: number): BandLimitJob => ({ curves, r0: t.r0, step: t.step, qmax: t.qmax, offset: rowOffset, length: rows });
    // Too little to share: summed here.
    if (curves.length * length * split.gridLength < inlineBelow) {
      runBandLimitJob(job(offset, length)).forEach((w, c) => { out[at[c]!] = w; });
      return out;
    }
    // Each worker a contiguous run of the window's rows, of every curve.
    const shares = Math.min(workers.count, length);
    const cut = (w: number): number => Math.floor((w * length) / shares);
    const parts = await Promise.all(Array.from({ length: shares }, (_, w) => workers.bandLimit(w, job(offset + cut(w), cut(w + 1) - cut(w)))));
    at.forEach((i, c) => {
      const window = new Float64Array(length);
      parts.forEach((part, w) => window.set(part[c]!, cut(w)));
      out[i] = window;
    });
    return out;
  };

  /** The workers' blocks of each curve, joined into the whole grid: [worker][curve] → [curve]. */
  const joined = (blocks: readonly (readonly (Float64Array | null)[])[]): (Float64Array | null)[] =>
    blocks[0]!.map((first, s) => (first ? joinBlocks(split, blocks.map((b) => b[s]!)) : null));

  return {
    splitsEvaluations: true,
    async evaluate(sets) {
      const windows = await windowsOf(joined(await workers.evaluateBlocks(sets)));
      return sets.map((values, s) => split.place(values, windows[s]!));
    },
    async analyticColumns(freeParams, freeValues) {
      const windows = await windowsOf(joined(await workers.analyticBlocks(freeParams.map((p) => p.id), [...freeValues])));
      return split.placeColumns(freeParams, windows);
    },
  };
}
