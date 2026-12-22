import { describe, it, expect } from "vitest";
import type { UnitCell } from "@/core/crystal/types";
import type { ExpandedAtom } from "@/core/diffraction/structureFactor";
import { expandStructureAtoms } from "@/core/diffraction/structureFactor";
import { compositionWeights, groupedWeights, numberDensity, pairWeight } from "@/core/totalscattering/weights";
import { colocatedGroups, streamPairs, type ColocatedGroups } from "@/core/pdf/pairEnumerator";
import { pairReach, sphereEnvelope, type PdfModelParams } from "@/core/pdf/forwardModel";
import { terminationActive } from "@/core/pdf/termination";
import { resolveTies } from "@/core/refinement/constraints";
import { applyParameters } from "@/core/workflow/apply";
import { PDF_DEFAULTS, PDF_STAGE_KINDS, terminationPlanFor, windowFor } from "@/core/workflow/pdf";
import { refine, refineParallel, type RefinementProblem } from "@/core/refinement/engine";
import { refineStaged, refineStagedAsync } from "@/core/refinement/staged";
import { stagesFromKindGroups } from "@/core/workflow/structureRefinement";
import type { RefinementParameter } from "@/core/refinement/types";
import { expectBitIdentical, gataSplitCase, inProcessSplitPool, mixedSiteSplitCase, type SplitCase } from "@/testSupport/pdfSplitCases";

/**
 * The gate of Track 1 (docs/plans/PDF_LARGE_R_PERFORMANCE.md): its commits
 * changed how the PDF model is computed and never what. The scale's column
 * comes from a kept curve, a fit's last Jacobian and curve are reused, the
 * termination sums only the window's rows and is shared among a pool's
 * workers, and the pool has more of them. Every number must be the one the
 * code gave before, bit for bit.
 *
 * "Before" is kept here word for word, as it stood at d3419e5: the pair sum
 * of `computeGofR` (scale applied inside its last loop) and the whole-curve
 * `bandLimit` (one loop with |i − j|, the kernel sampled for the call), in a
 * problem that keeps nothing between evaluations: the pairs are enumerated
 * for each one, the whole curve is terminated and then sliced. The analytic
 * columns' model curves come from pdf/gradients.ts, which Track 1 did not
 * touch; their termination and placing are the reference's.
 *
 * One line of the kept `bandLimit` is not d3419e5's: since THY-130 the image
 * term K(r + r′) is subtracted on every row, where d3419e5 stopped at the rows
 * below the termination margin. That changed what is computed (the numbers
 * moved, on purpose); the copy follows it so that this gate keeps its job,
 * which is how the sum is carried out.
 */

const GAUSS_WINDOW = 5;
const SIGMA_FLOOR = 1e-4;

/** `computeGofR` as of d3419e5 (pairs generated chunk by chunk, as it did when none were given). */
function referenceGofR(cell: UnitCell, atoms: readonly ExpandedAtom[], rGrid: ArrayLike<number>, params: PdfModelParams, groups: ColocatedGroups | null): Float64Array {
  const n = rGrid.length;
  const g = new Float64Array(n);
  if (n === 0 || atoms.length === 0) return g;

  const r0 = rGrid[0]!;
  const step = n > 1 ? rGrid[1]! - rGrid[0]! : 1;
  const rMaxGrid = rGrid[n - 1]!;

  const cellWeights = compositionWeights(atoms, params.scatteringType);
  const weights = groups ? groupedWeights(cellWeights, groups.rep) : cellWeights;
  const rho0 = numberDensity(weights.nEff, cell);
  const norm = 1 / (weights.bAvgAbs2 * weights.nEff);

  const sratio = params.sratio ?? 1;
  const rcut = params.rcut ?? 0;
  const d1 = params.delta1;
  const d2 = params.delta2;
  const qb2 = params.qbroad * params.qbroad;

  const source = streamPairs(cell, atoms, rMaxGrid + pairReach(cell, atoms, params, rMaxGrid), groups);
  const kFirst = 0;
  const kLast = n - 1;

  const INV_SQRT_2PI = 1 / Math.sqrt(2 * Math.PI);
  source.forEachChunk((c) => {
    for (let p = 0; p < c.length; p++) {
      const r = c.r[p]!;
      const msd = c.msd[p]!;
      let sig2 = msd * (1 - d1 / r - d2 / (r * r) + qb2 * r * r);
      if (!(sig2 > 0)) sig2 = msd > 0 ? msd : SIGMA_FLOOR * SIGMA_FLOOR;
      let sigma = Math.sqrt(sig2);
      if (rcut > 0 && r < rcut) sigma *= sratio;
      if (sigma < SIGMA_FLOOR) sigma = SIGMA_FLOOR;

      const amp = pairWeight(weights, c.i[p]!, c.j[p]!) * norm / r;
      const invTwoSig2 = 1 / (2 * sigma * sigma);
      const peak = amp * INV_SQRT_2PI / sigma;

      const lo = Math.max(kFirst, Math.ceil((r - GAUSS_WINDOW * sigma - r0) / step));
      const hi = Math.min(kLast, Math.floor((r + GAUSS_WINDOW * sigma - r0) / step));
      for (let k = lo; k <= hi; k++) {
        const dr = r0 + k * step - r;
        g[k] = g[k]! + peak * Math.exp(-dr * dr * invTwoSig2);
      }
    }
  });

  const fourPiRho0 = 4 * Math.PI * rho0;
  const spd = params.spdiameter ?? 0;
  for (let k = kFirst; k <= kLast; k++) {
    const r = rGrid[k]!;
    let val = g[k]! - fourPiRho0 * r;
    if (spd > 0) val *= sphereEnvelope(r, spd);
    if (params.qdamp > 0) val *= Math.exp(-0.5 * (r * params.qdamp) * (r * params.qdamp));
    g[k] = params.scale * val;
  }
  return g;
}

/** `bandLimit`'s exact sum as of d3419e5, with the image term on every row (THY-130). */
function referenceBandLimit(g: ArrayLike<number>, r0: number, h: number, qmax: number): Float64Array {
  const n = g.length;
  const out = new Float64Array(n);
  if (n === 0 || !terminationActive(qmax, h)) {
    for (let i = 0; i < n; i++) out[i] = g[i]!;
    return out;
  }
  const k0Real = r0 / h;
  const k0 = Math.round(k0Real);
  const aligned = Math.abs(k0Real - k0) < 1e-6;
  const kernelLen = aligned ? 2 * n + 2 * k0 : n;
  const kernel = new Float64Array(kernelLen);
  kernel[0] = (h * qmax) / Math.PI;
  for (let d = 1; d < kernelLen; d++) {
    const x = d * h;
    kernel[d] = Math.sin(qmax * x) / (Math.PI * x) * h;
  }
  for (let i = 0; i < n; i++) {
    let acc = 0;
    for (let j = 0; j < n; j++) {
      acc += kernel[Math.abs(i - j)]! * g[j]!;
    }
    out[i] = acc;
  }
  if (aligned) {
    for (let i = 0; i < n; i++) {
      let acc = 0;
      for (let j = 0; j < n; j++) {
        acc += kernel[i + j + 2 * k0]! * g[j]!;
      }
      out[i] = out[i]! - acc;
    }
  }
  return out;
}

/** The case's problem as it was computed before Track 1: nothing kept, the whole curve terminated, then sliced and placed. */
function referenceProblem(c: SplitCase, params: readonly RefinementParameter[]): RefinementProblem {
  const data = c.build(params);
  const rValues = c.pattern.points.map((p) => p.r);
  const { i0, i1 } = windowFor(rValues, c.fitRange);
  const rWindow = rValues.slice(i0, i1);
  const plan = terminationPlanFor(c.pattern, rWindow);
  const grid = plan.modelGrid;
  const windowOf = (model: Float64Array): Float64Array =>
    plan.terminate ? referenceBandLimit(model, grid[0]!, plan.step, plan.qmax).subarray(plan.sliceOffset, plan.sliceOffset + rWindow.length) : model;
  return {
    parameters: params,
    observations: data.observations,
    weights: data.weights,
    ...(data.dataLength !== undefined ? { dataLength: data.dataLength } : {}),
    calculate: (values) => {
      const resolved = resolveTies(params, values);
      const applied = applyParameters(c.structure, c.bindings, resolved);
      const atoms = expandStructureAtoms(applied.model);
      const model = referenceGofR(applied.model.cell, atoms, grid, { scatteringType: c.pattern.scatteringType, ...(applied.pdf ?? PDF_DEFAULTS) }, colocatedGroups(atoms));
      const out = new Float64Array(rValues.length + c.restraints.length);
      out.set(windowOf(model).subarray(0, rWindow.length), i0);
      c.restraints.forEach((restraint, i) => {
        let value = 0;
        for (const term of restraint.terms) value += term.coefficient * (resolved[term.parameterId] ?? 0);
        out[rValues.length + i] = value;
      });
      return out;
    },
    analyticColumns: (freeParams, freeValues) =>
      // The columns' model curves on the whole grid, from a problem built for this one request.
      c.build(params).split.analyticBlock(freeParams, freeValues).map((col, j) => {
        if (!col) return null;
        const full = new Float64Array(rValues.length + c.restraints.length);
        full.set(windowOf(col).subarray(0, rWindow.length), i0);
        c.restraints.forEach((restraint, t) => {
          let coeff = 0;
          for (const term of restraint.terms) if (term.parameterId === freeParams[j]!.id) coeff += term.coefficient;
          full[rValues.length + t] = coeff;
        });
        return full;
      }),
  };
}

/** The case's rows with its free set freed, a little off the starting values. */
function startOf(c: SplitCase): RefinementParameter[] {
  return c.params.map((p) => {
    if (!c.free(p) || p.id === "spdiameter" || p.expression) return { ...p, fixed: true };
    const value = p.kind === "cellLength" ? p.value * 1.001 : p.kind === "uAniso" || p.kind === "bIso" ? p.value * 1.1 : p.kind === "positionShift" ? 0.002 : p.kind === "occupancy" ? p.value * 0.97 : p.kind === "cellAngle" ? p.value : p.value * 1.03;
    return { ...p, fixed: false, value };
  });
}

describe("Track 1 leaves every number as it was (the computation of d3419e5, kept word for word)", () => {
  for (const make of [gataSplitCase, mixedSiteSplitCase]) {
    const c = make();

    it(`calculate and the analytic columns, whatever was evaluated before: ${c.name}`, async () => {
      const problem = c.build(c.params);
      const reference = referenceProblem(c, c.params);
      const free = c.params.filter(c.free);
      const scaleId = c.params.find((p) => p.kind === "pdfScale")!.id;
      const [a, b, wide] = c.sets as [Record<string, number>, Record<string, number>, Record<string, number>];
      // Each point, then the same point at other scales (answered from the kept curve), in an order that revisits.
      const visits = [a, { ...a, [scaleId]: a[scaleId]! + 1 }, b, { ...b, [scaleId]: 0.5 * b[scaleId]! }, a, wide, { ...wide, [scaleId]: 3 }, wide];
      const pool = inProcessSplitPool(c, c.params, 5, 0);
      for (const [s, values] of visits.entries()) {
        const ref = reference.calculate(values);
        expect(ref.some((v) => v !== 0)).toBe(true);
        expectBitIdentical(problem.calculate(values), ref, `visit ${s}, G`);
        expectBitIdentical((await pool.evaluate([values]))[0]!, ref, `visit ${s}, G on the split pool`);
      }
      for (const [s, values] of c.sets.entries()) {
        const freeValues = free.map((p) => values[p.id]!);
        const refCols = reference.analyticColumns!(free, freeValues);
        const cols = problem.analyticColumns!(free, freeValues);
        const pooled = await pool.analyticColumns!(free, freeValues);
        expect(refCols.filter((col) => col !== null).length).toBeGreaterThan(4);
        refCols.forEach((col, j) => {
          if (!col) return expect([cols[j], pooled[j]]).toEqual([null, null]);
          expectBitIdentical(cols[j]!, col, `set ${s}, ∂/∂${free[j]!.id}`);
          expectBitIdentical(pooled[j]!, col, `set ${s}, ∂/∂${free[j]!.id} on the split pool`);
        });
      }
    }, 120_000);

    it(`a flat refinement, serial and on the split pool: ${c.name}`, async () => {
      const start = startOf(c);
      expect(start.filter((p) => !p.fixed).length).toBeGreaterThan(5);
      for (const analyticDerivatives of [true, false]) {
        const opts = { maxIterations: 3, analyticDerivatives } as const;
        const reference = refine(referenceProblem(c, start), opts);
        expect(reference.history.length).toBeGreaterThan(1);
        expect(refine(c.build(start), opts)).toStrictEqual(reference);
        expect(await refineParallel(c.build(start), opts, inProcessSplitPool(c, start, 4), { analyticOnDriver: true })).toStrictEqual(reference);
      }
    }, 240_000);

    it(`a staged refinement, serial and on the split pool: ${c.name}`, async () => {
      const start = startOf(c);
      const stages = stagesFromKindGroups(PDF_STAGE_KINDS);
      const opts = { maxIterations: 3, analyticDerivatives: true } as const;
      const reference = refineStaged(start, (ps) => referenceProblem(c, ps), stages, opts);
      expect(reference.final).toBeDefined();
      expect(reference.stages.filter((s) => s.freeIds.length > 0).length).toBeGreaterThan(2);
      const serial = refineStaged(start, (ps) => c.build(ps), stages, opts);
      expect(serial.final).toStrictEqual(reference.final);
      expect(serial.parameters).toStrictEqual(reference.parameters);
      expect(serial.stages).toStrictEqual(reference.stages);
      // One pool for every stage, as the app and MCP hold it: its shards are built once, from the starting rows.
      const pool = inProcessSplitPool(c, start, 4);
      const pooled = await refineStagedAsync(start, (ps) => c.build(ps), stages, opts, (problem, o) => refineParallel(problem, o, pool, { analyticOnDriver: true }));
      expect(pooled.final).toStrictEqual(reference.final);
      expect(pooled.parameters).toStrictEqual(reference.parameters);
      expect(pooled.stages).toStrictEqual(reference.stages);
    }, 240_000);
  }
});
