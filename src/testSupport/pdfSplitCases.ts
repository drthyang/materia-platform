/**
 * The two PDF problems the split-pool and Track 1 tests run, and a split pool
 * held in one process. The problems are those of
 * core/workflow/pdfSplit.test.ts (which keeps its own copy): the GaTa₄Se₈ demo
 * on a short window, and a multi-element-site wolframite on a synthetic
 * neutron grid.
 */

import { sharedSiteWolframite } from "@/examples/mnwo4";
import { gata4se8PdfExample } from "@/examples/gata4se8Pdf";
import { pdfPage, pageView } from "@/app/pdfPage";
import { buildPdfProblem, type PdfRefinementProblem, type PdfShard } from "@/core/workflow/pdf";
import type { BatchEvaluator } from "@/core/refinement/engine";
import type { LinearRestraint, ParameterBinding, RefinementParameter } from "@/core/refinement/types";
import type { StructureModel } from "@/core/crystal/types";
import type { PdfPattern } from "@/core/diffraction/types";
import { makeRGrid } from "@/core/pdf/forwardModel";
import { runBandLimitJob, splitEvaluator, type BandLimitJob } from "@/workers/pdfSplitPool";

export interface SplitCase {
  readonly name: string;
  readonly structure: StructureModel;
  readonly pattern: PdfPattern;
  readonly bindings: readonly ParameterBinding[];
  readonly restraints: readonly LinearRestraint[];
  readonly fitRange: { readonly min: number; readonly max: number };
  readonly build: (params: readonly RefinementParameter[], shard?: PdfShard) => PdfRefinementProblem;
  readonly params: RefinementParameter[];
  /** Value sets to evaluate in turn (the later ones widen the peaks: a shard must widen its margin). */
  readonly sets: Record<string, number>[];
  readonly free: (p: RefinementParameter) => boolean;
}

export function gataSplitCase(): SplitCase {
  const ex = gata4se8PdfExample();
  // A shorter window than the demo's keeps the sweeps quick; the blocks and margins are the same code at any range.
  const fitRange = { min: 1.5, max: 11 };
  const page = pdfPage(ex.structure, ex.pattern, { preset: { values: ex.refinedParams, fitRange } });
  const v = pageView(page);
  const base = Object.fromEntries(page.params.map((p) => [p.id, p.value]));
  return {
    name: "GaTa₄Se₈ (X-ray, anisotropic, δ1/δ2, Qdamp/Qbroad)",
    structure: v.fitStructure,
    pattern: ex.pattern,
    bindings: v.bindings,
    restraints: v.spec.restraints,
    fitRange,
    build: (params, shard) => buildPdfProblem(v.fitStructure, ex.pattern, params, v.bindings, v.spec.restraints, fitRange, shard),
    params: page.params.map((p) => ({ ...p })),
    sets: [
      base,
      { ...base, cell_a: base.cell_a! * 1.0004, pos_Ta1_0: 0.003, pos_Se1_0: -0.002, U_Ta1_1: 0.004 },
      // Much wider peaks at long r, sharper ones below rcut, a finite particle: every shard's margin must grow.
      { ...base, qbroad: 0.09, delta1: -0.4, delta2: 2.5, sratio: 0.7, rcut: 3.4, spdiameter: 45, qdamp: 0.06 },
    ],
    free: (p) => ["pdfScale", "cell_a", "qdamp", "qbroad", "delta1", "delta2", "spdiameter", "pos_Ta1_0", "pos_Se1_0", "pos_Se2_0", "occ_Ta1", "occ_Se2"].includes(p.id) || p.id.startsWith("U_"),
  };
}

export function mixedSiteSplitCase(): SplitCase {
  // A multi-element-site wolframite (a test fixture) on a synthetic neutron grid (Qmax 30, Δr 0.01: termination on).
  const st = sharedSiteWolframite();
  const pattern: PdfPattern = { id: "he", name: "he", scatteringType: "neutron", qmax: 30, points: Array.from(makeRGrid(0.01, 17, 0.01), (r) => ({ r, gObs: Math.sin(r) / r })) };
  const fitRange = { min: 1.5, max: 15 };
  const page = pdfPage(st, pattern, { preset: { fitRange } });
  const v = pageView(page);
  const base = Object.fromEntries(page.params.map((p) => [p.id, p.value]));
  const pos = page.params.filter((p) => p.kind === "positionShift").map((p) => p.id);
  const bs = page.params.filter((p) => p.kind === "bIso").map((p) => p.id);
  const occ = page.params.filter((p) => p.kind === "occupancy").map((p) => p.id);
  return {
    name: "a multi-element site (groups, neutron, occupancy ties)",
    structure: v.fitStructure,
    pattern,
    bindings: v.bindings,
    restraints: v.spec.restraints,
    fitRange,
    build: (params, shard) => buildPdfProblem(v.fitStructure, pattern, params, v.bindings, v.spec.restraints, fitRange, shard),
    params: page.params.map((p) => ({ ...p })),
    sets: [
      base,
      { ...base, ...Object.fromEntries(pos.map((id, i) => [id, 0.002 * (i % 3 - 1)])), ...Object.fromEntries(bs.map((id) => [id, base[id]! * 1.3])) },
      { ...base, qbroad: 0.07, delta2: 3, ...Object.fromEntries(bs.map((id) => [id, base[id]! * 2.5])) },
    ],
    free: (p) => p.kind === "pdfScale" || p.kind === "cellLength" || p.kind === "cellAngle" || pos.includes(p.id) || bs.includes(p.id) || occ.slice(0, 3).includes(p.id) || p.kind === "delta2",
  };
}

/** Throws at the first element of `got` that is not `ref`'s, bit for bit. */
export function expectBitIdentical(got: ArrayLike<number>, ref: ArrayLike<number>, what: string): void {
  if (got.length !== ref.length) throw new Error(`${what}: length ${got.length} vs ${ref.length}`);
  for (let k = 0; k < ref.length; k++) {
    if (!Object.is(got[k], ref[k])) throw new Error(`${what}: index ${k}: ${got[k]} vs ${ref[k]}`);
  }
}

/** One termination job a pool's driver sent, as a test records it. */
export interface RecordedJob {
  readonly worker: number;
  readonly offset: number;
  readonly length: number;
  readonly curves: number;
}

/**
 * The pools' own split evaluator (workers/pdfSplitPool) over `count` shards
 * held in this process, each asked as a pool asks its worker: the free
 * parameters by id, a termination job as a copy. `inlineBelow` and `jobs`
 * steer and record how the termination was shared.
 */
export function inProcessSplitPool(c: SplitCase, params: readonly RefinementParameter[], count: number, inlineBelow?: number, jobs?: RecordedJob[]): BatchEvaluator {
  const driver = c.build(params);
  const shards = Array.from({ length: count }, (_, index) => c.build(params, { index, count }));
  return splitEvaluator(driver, {
    count,
    evaluateBlocks: (sets) => Promise.resolve(shards.map((s) => sets.map((v) => s.split.evaluateBlock(v)))),
    analyticBlocks: (freeIds, freeValues) => Promise.resolve(shards.map((s) => {
      const byId = new Map(s.parameters.map((p) => [p.id, p] as const));
      return s.split.analyticBlock(freeIds.map((id) => byId.get(id)!), freeValues);
    })),
    bandLimit: (worker, job: BandLimitJob) => {
      jobs?.push({ worker, offset: job.offset, length: job.length, curves: job.curves.length });
      return Promise.resolve(runBandLimitJob(structuredClone(job)));
    },
  }, inlineBelow);
}
