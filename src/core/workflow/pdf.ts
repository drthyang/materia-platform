/**
 * PDF refinement workflow: structure + observed reduced PDF `G(r)` + parameters
 * → RefinementProblem, plus obs/calc/difference curves for plotting and export
 * (PDF_MPDF_ROADMAP §4, phase P1 — "real-space Rietveld").
 *
 * The observable changes (reciprocal → real space) but the engine does not: a
 * PDF fit is the same `RefinementProblem` shape the powder workflow builds, so
 * `refine` / `refineStaged` / `refineMultiStart` are reused verbatim.
 *
 * Two deliberate departures from the powder template (roadmap §8):
 *  - **Uniform weights.** G(r) points from a finite-Q sine transform have
 *    strongly correlated errors, so `w = 1/σ²` is not a true statistical weight
 *    and would make esds/GoF wildly optimistic. The fit minimizes the plain sum
 *    of squares and reports Rw over G(r) as a *relative* quality measure.
 *  - **No `σ = √yObs` fallback and no `yObs ≤ 0` exclusion.** G(r) legitimately
 *    oscillates about 0; negative observations are data, not gaps.
 */

import type { StructureModel, UnitCell } from "@/core/crystal/types";
import type { PdfPattern, PowderPattern } from "@/core/diffraction/types";
import type {
  LinearRestraint,
  ParameterBinding,
  ParameterKind,
  RefinementParameter,
} from "@/core/refinement/types";
import type { RefinementProblem } from "@/core/refinement/engine";
import type { StageKinds } from "@/core/workflow/structureRefinement";
import type { FitRange } from "@/core/workflow/powder";
import type { PairShell, PairSource } from "@/core/pdf/pairEnumerator";
import { applyExclusionMask, fitRangeMask } from "@/core/refinement/factors";
import { renamedTie, resolveTies, tieDependence } from "@/core/refinement/constraints";
import { applyParameters } from "@/core/workflow/apply";
import { withAtomMove } from "@/core/workflow/atomMove";
import { buildStructureRefinement } from "@/core/workflow/structureRefinement";
import {
  expandStructureAtoms,
  expandStructureAtomsWithProvenance,
  type ExpandedAtom,
} from "@/core/diffraction/structureFactor";
import { cartesianAdpTensor, colocatedGroups, pairSourceFor, type ColocatedGroups } from "@/core/pdf/pairEnumerator";
import { computeGofR, computeUnscaledGofR, largestAdpNorm, pairReach, pairReachToBuild, scaleGofR, PAIR_REACH_MARGIN, type GridBlock, type PdfModelParams } from "@/core/pdf/forwardModel";
import { computeGofRWithColumns, DUISO_DBISO, requestsUniformOver, type PdfColumnRequest } from "@/core/pdf/gradients";
import { rotateUAniso, toIsotropic, uEquivalent } from "@/core/crystal/adp";
import { ridingDependence } from "@/core/crystal/riding";
import type { Mat3, Vec3 } from "@/core/math/types";
import { orthogonalizationMatrix } from "@/core/crystal/unitCell";
import { mulVec } from "@/core/math/mat3";
import { computePartialsGofR } from "@/core/pdf/partials";
import { bandLimit, bandLimitWindow, extendGridForTermination, terminationActive, uniformStep } from "@/core/pdf/termination";

/**
 * Parameter kinds whose value changes the pair list (positions/distances via
 * the cell and coordinates, per-pair widths via the ADPs). Everything else —
 * `pdfScale`, the Qdamp/Qbroad envelope, δ1/δ2, occupancy (a pure per-atom
 * weight) — reuses the cached pairs, which dominates the Jacobian evaluations.
 */
export const PAIR_GEOMETRY_KINDS: ReadonlySet<ParameterKind> = new Set<ParameterKind>([
  "cellLength", "cellAngle", "atomX", "atomY", "atomZ", "positionShift", "bIso", "uAniso",
  // A riding group's torsion moves its hydrogens.
  "ridingTorsion",
]);

/** Neutral PDF parameter set when no PDF kind is bound (identity envelope). */
export const PDF_DEFAULTS = { scale: 1, qdamp: 0, qbroad: 0, delta1: 0, delta2: 0, spdiameter: 0, sratio: 1, rcut: 0 } as const;

/** How a terminated model evaluation maps onto the data grid: the (possibly
 *  margin-extended) model grid and the slice back onto the observations.
 *  Exported for the sibling mPDF workflow (workflow/mpdf.ts), which shares the
 *  nuclear machinery and adds the magnetic component before band-limiting. */
export interface TerminationPlan {
  readonly modelGrid: Float64Array;
  readonly sliceOffset: number;
  readonly terminate: boolean;
  readonly step: number;
  readonly qmax: number;
}

export function terminationPlanFor(pattern: PdfPattern, rValues: readonly number[]): TerminationPlan {
  const qmax = pattern.qmax ?? 0;
  const step = uniformStep(rValues) ?? 0;
  const terminate = step > 0 && rValues.length > 1 && terminationActive(qmax, step);
  if (!terminate) return { modelGrid: Float64Array.from(rValues), sliceOffset: 0, terminate, step, qmax };
  const { rExt, offset } = extendGridForTermination(rValues[0]!, step, rValues.length, qmax);
  return { modelGrid: rExt, sliceOffset: offset, terminate, step, qmax };
}

/** The contiguous index window of `rValues` inside the fit range. Points
 *  outside carry zero weight, so the model is never evaluated there — the
 *  difference between a snappy fit and a hung UI on an r → 100 Å file. */
export function windowFor(rValues: readonly number[], fitRange?: FitRange): { i0: number; i1: number } {
  const min = fitRange?.min ?? -Infinity;
  const max = fitRange?.max ?? Infinity;
  let i0 = 0;
  while (i0 < rValues.length && rValues[i0]! < min) i0++;
  let i1 = rValues.length;
  while (i1 > i0 && rValues[i1 - 1]! > max) i1--;
  return { i0, i1 };
}

/**
 * The single-phase PDF problem, extended with the differentiable-model surface
 * (roadmap F1.1 real-space): `analyticColumns` feeds the LM engine exact
 * Jacobian columns for the supported kinds, and `gradChi2` is the scalar
 * χ²-gradient contract a gradient-based sampler (NUTS) consumes — analytic
 * columns where supported, central-difference fill-in elsewhere, so the
 * gradient is always complete.
 */
export interface PdfRefinementProblem extends RefinementProblem {
  readonly gradChi2: (
    freeParams: readonly RefinementParameter[],
    freeValues: readonly number[],
  ) => { chi2: number; grad: Float64Array };
  /** The same evaluation split by model-grid block, for a pool that holds each block's pairs in one worker. */
  readonly split: PdfSplit;
}

/** Which block of the model grid a problem built for one pool worker computes: `index` of `count`. */
export interface PdfShard {
  readonly index: number;
  readonly count: number;
}

/**
 * One evaluation split by model-grid block. Worker w of W holds only the pairs
 * whose ±5σ window can reach its block, and computes that block of the model
 * curve (or of every analytic column); the driver joins the blocks and
 * finishes them (termination, the window, the restraint rows). Each grid point
 * receives the same terms in the same order as in the whole curve, so the
 * joined result is bit-identical to `calculate` / `analyticColumns`.
 */
export interface PdfSplit {
  /** The model grid's length (the sum of the blocks'). */
  readonly gridLength: number;
  /** The model grid's rows that are the fit window's points: [offset, offset + length). */
  readonly window: { readonly offset: number; readonly length: number };
  /**
   * The termination a model curve takes before its window is cut
   * (pdf/termination `bandLimitWindow`, on the model grid from `r0`); null
   * when the problem does not terminate, and the window is cut from the model
   * curve as it is.
   */
  readonly termination: { readonly r0: number; readonly step: number; readonly qmax: number } | null;
  /** Block `index` of `count`: contiguous, balanced by r³ (the pairs a block draws on grow as r²). */
  blockOf(index: number, count: number): GridBlock;
  /** This shard's block of the model curve at `values` (enveloped and scaled, not terminated). Only on a problem built with a shard. */
  evaluateBlock(values: Readonly<Record<string, number>>): Float64Array;
  /** This shard's block of every analytic column at the free values (null: finite differences). Only on a problem built with a shard. */
  analyticBlock(freeParams: readonly RefinementParameter[], freeValues: readonly number[]): (Float64Array | null)[];
  /** The model curve on the whole grid → the calculated vector. */
  finish(values: Readonly<Record<string, number>>, model: Float64Array): Float64Array;
  /** The columns' model curves → the Jacobian columns (null stays null). */
  finishColumns(freeParams: readonly RefinementParameter[], model: readonly (Float64Array | null)[]): (Float64Array | null)[];
  /**
   * A model curve's window, already terminated (its rows `window`) → the
   * calculated vector: `finish` without the termination, for a driver whose
   * workers have summed it (workers/pdfSplitPool).
   */
  place(values: Readonly<Record<string, number>>, window: Float64Array): Float64Array;
  /** The columns' windows, already terminated → the Jacobian columns (null stays null). */
  placeColumns(freeParams: readonly RefinementParameter[], windows: readonly (Float64Array | null)[]): (Float64Array | null)[];
}

/** The shards' blocks of one model curve (shard w's at index w), joined into the whole grid. */
export function joinBlocks(split: PdfSplit, blocks: readonly Float64Array[]): Float64Array {
  const model = new Float64Array(split.gridLength);
  for (let w = 0; w < blocks.length; w++) model.set(blocks[w]!, split.blockOf(w, blocks.length).k0);
  return model;
}

/** Pairs shorter than this are kept by every shard: they are few, and their width bound (through δ1/r, δ2/r²) is the loosest. */
const SHARD_SHORT_PAIRS = 4;

/**
 * An upper bound (Å) of how far a pair's ±5σ window reaches, for every pair at
 * r ∈ [SHARD_SHORT_PAIRS, rTop], plus two grid steps for the window's rounding:
 * σ² is msd·(1 − δ1/r − δ2/r² + Qbroad²r²) or, in the fallbacks, msd or the
 * floor; |msd| = |n̂ᵀ(U_i + U_j)n̂| ≤ ‖U_i‖ + ‖U_j‖, each norm bounded by the
 * smaller of the Frobenius norm and the largest Gershgorin row sum (exact for
 * an isotropic U); sratio can only widen it below rcut. A shard excludes a
 * pair only beyond this reach of its block.
 */
export function pairReachBound(cell: UnitCell, atoms: readonly ExpandedAtom[], params: PdfModelParams, rTop: number, step: number): number {
  // The rounding of the norm bound is far inside the (1 + 1e-9) and two-step slack below.
  const msdBound = 2 * largestAdpNorm(cell, atoms);
  const rLow = SHARD_SHORT_PAIRS;
  const broadBound = 1 + Math.abs(params.delta1) / rLow + Math.abs(params.delta2) / (rLow * rLow) + params.qbroad * params.qbroad * rTop * rTop;
  let sigma = Math.sqrt(Math.max(msdBound * broadBound, msdBound, 1e-8));
  if ((params.rcut ?? 0) > 0) sigma *= Math.max(1, Math.abs(params.sratio ?? 1));
  sigma = Math.max(sigma, 1e-4);
  return 5 * sigma * (1 + 1e-9) + 2 * step;
}

/**
 * The ids whose values the model curve BEFORE its scale depends on, by
 * exclusion: every parameter, and every id a binding reads, except those
 * bound to `pdfScale` and to nothing else. `applyParameters` reads the values
 * through the bindings only, so two points equal on these ids differ by the
 * scale alone, and G at the second is the first's unscaled curve times its
 * scale (forwardModel `scaleGofR`). A scale that another kind also binds, or
 * a row tied to the scale and bound elsewhere, stays in the key: that point
 * is computed afresh.
 */
export function unscaledCurveIds(parameters: readonly RefinementParameter[], bindings: readonly ParameterBinding[]): string[] {
  const scaleOnly = new Map<string, boolean>();
  for (const b of bindings) scaleOnly.set(b.parameterId, (scaleOnly.get(b.parameterId) ?? true) && b.kind === "pdfScale");
  const ids = new Set<string>([...parameters.map((p) => p.id), ...bindings.map((b) => b.parameterId)]);
  return [...ids].filter((id) => scaleOnly.get(id) !== true);
}

/** Whether two points are the same on a key's ids, value for value (`Object.is`: −0 is not 0). */
function sameValues(a: readonly (number | undefined)[], b: readonly (number | undefined)[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
}

/** A model curve before its scale, and the point (on `unscaledCurveIds`) it was computed at. */
interface KeptUnscaled {
  readonly key: readonly (number | undefined)[];
  readonly blockKey: string;
  readonly curve: Float64Array;
}

export function buildPdfProblem(
  structure: StructureModel,
  pattern: PdfPattern,
  parameters: readonly RefinementParameter[],
  bindings: readonly ParameterBinding[],
  restraints: readonly LinearRestraint[] = [],
  fitRange?: FitRange,
  shard?: PdfShard,
): PdfRefinementProblem {
  const rValues = pattern.points.map((p) => p.r);
  const gObs = pattern.points.map((p) => p.gObs);
  const observations = Float64Array.from([...gObs, ...restraints.map((r) => r.target)]);

  // Uniform unit weights over G(r) (see the module header); the fit-range mask
  // zeroes excluded points. Restraint rows keep their own 1/σ² strength.
  const uniform = new Float64Array(rValues.length).fill(1);
  const dataWeights = applyExclusionMask(uniform, fitRangeMask(rValues, fitRange));
  const weights = new Float64Array(observations.length);
  weights.set(dataWeights, 0);
  for (let i = 0; i < restraints.length; i++) {
    const sigma = Math.max(restraints[i]!.sigma, 1e-12);
    weights[rValues.length + i] = 1 / (sigma * sigma);
  }

  // Model only the fit window: everything outside has zero weight and stays 0
  // in the calculated vector (never drawn, never fitted, never enumerated).
  const { i0, i1 } = windowFor(rValues, fitRange);
  const rWindow = rValues.slice(i0, i1);

  // Single-entry pair-list cache keyed on the exact values of every
  // geometry-bound parameter (the `createPeakBuilder` pattern). Amplitudes are
  // assembled per evaluation from the atoms (occupancy lives there), and the
  // scale multiplies last (forwardModel `scaleGofR`), so a cache hit is
  // bit-identical to a fresh enumeration.
  const geomIds = [...new Set(bindings.filter((b) => PAIR_GEOMETRY_KINDS.has(b.kind)).map((b) => b.parameterId))];

  // Finite-Qmax termination (pdf/termination.ts): when the data carries a Qmax
  // and sits on a uniform grid oversampled past its Nyquist, the model is
  // evaluated on the margin-extended grid, band-limited, and sliced back onto
  // the data grid. Otherwise the model grid IS the (windowed) data grid.
  const { modelGrid, sliceOffset, terminate, step, qmax } = terminationPlanFor(pattern, rWindow);
  const rMaxModel = modelGrid.length ? modelGrid[modelGrid.length - 1]! : 0;
  const gridStep = modelGrid.length > 1 ? modelGrid[1]! - modelGrid[0]! : 1;

  const blockOf = (index: number, count: number): GridBlock => {
    const n = modelGrid.length;
    if (count <= 1 || n === 0) return { k0: 0, k1: n };
    const r0 = modelGrid[0]!;
    const rN = modelGrid[n - 1]!;
    const edge = (w: number): number => {
      if (w <= 0) return 0;
      if (w >= count) return n;
      const target = r0 * r0 * r0 + (w / count) * (rN * rN * rN - r0 * r0 * r0);
      let k = 0;
      while (k < n && modelGrid[k]! * modelGrid[k]! * modelGrid[k]! < target) k++;
      return k;
    };
    return { k0: edge(index), k1: edge(index + 1) };
  };
  // A shard's own block, and the r range of the pairs that can reach it.
  const ownBlock: GridBlock | undefined = shard && shard.count > 1 ? blockOf(shard.index, shard.count) : undefined;
  const shellFor = (margin: number, rReach: number): PairShell | undefined => {
    if (!ownBlock) return undefined;
    const n = modelGrid.length;
    // The block's edges on the lattice the pair windows are cut on (r0 + k·step, computeGofR's).
    const rA = ownBlock.k0 > 0 ? modelGrid[0]! + ownBlock.k0 * gridStep : -Infinity;
    const rB = ownBlock.k1 < n ? modelGrid[0]! + (ownBlock.k1 - 1) * gridStep : Infinity;
    return { rMin: Math.max(0, rA - margin), rMax: Math.min(rReach, rB + margin), rAlways: SHARD_SHORT_PAIRS };
  };

  // The pairs: a compact list (pdf/pairEnumerator), or a stream beyond its
  // storage budget, out to the grid's end plus the reach the widths need
  // (`pairReach`): checked at every evaluation, as the list is kept while only
  // the widths move (Qbroad, δ1, δ2, sratio are not in its key). A shard keeps
  // only the pairs its block can see, with a margin checked the same way
  // (`pairReachBound`).
  interface CachedPairs { readonly key: string; readonly margin: number; readonly reach: number; readonly pairs: PairSource }
  let cached: CachedPairs | null = null;
  // A mixed site's species (same position, same ADP) pair once, through one
  // representative carrying their summed weight: about a third of the pairs
  // for a six-species site. Null when no atoms coincide, and the sum is per atom.
  let cachedGroups: ColocatedGroups | null = null;
  // The per-atom pairs at the same geometry, for a gradient request that tells
  // a group's atoms apart (built only then).
  let atomPairs: CachedPairs | null = null;

  const geometryKey = (resolved: Readonly<Record<string, number>>): string => {
    let key = "";
    for (const id of geomIds) key += `|${resolved[id]}`;
    return key;
  };
  const marginNeeded = (cell: UnitCell, atoms: readonly ExpandedAtom[], params: PdfModelParams, rReach: number): number =>
    ownBlock ? pairReachBound(cell, atoms, params, rReach, gridStep) : 0;
  /** What a kept list must cover at this evaluation, and whether `kept` does: the reach beyond the grid, and a shard's margin out to that reach. */
  const pairNeeds = (kept: CachedPairs | null, key: string, cell: UnitCell, atoms: readonly ExpandedAtom[], params: PdfModelParams): { reuse: boolean; reach: number; margin: number } => {
    const needReach = pairReach(cell, atoms, params, rMaxModel);
    const keepReach = kept !== null && kept.key === key && kept.reach >= needReach;
    const reach = keepReach ? kept.reach : pairReachToBuild(needReach);
    const need = marginNeeded(cell, atoms, params, rMaxModel + reach);
    return { reuse: keepReach && kept.margin >= need, reach, margin: 1.5 * need };
  };
  const pairsFor = (cell: UnitCell, atoms: readonly ExpandedAtom[], resolved: Readonly<Record<string, number>>, params: PdfModelParams): { pairs: PairSource; groups: ColocatedGroups | null } => {
    const key = geometryKey(resolved);
    const { reuse, reach, margin } = pairNeeds(cached, key, cell, atoms, params);
    if (!cached || !reuse) {
      cachedGroups = colocatedGroups(atoms);
      const rReach = rMaxModel + reach;
      cached = null; // let the old list go before the new one is built
      cached = { key, margin, reach, pairs: pairSourceFor(cell, atoms, rReach, cachedGroups, shellFor(margin, rReach)) };
    }
    return { pairs: cached.pairs, groups: cachedGroups };
  };
  const perAtomPairsFor = (cell: UnitCell, atoms: readonly ExpandedAtom[], resolved: Readonly<Record<string, number>>, params: PdfModelParams): PairSource => {
    const key = geometryKey(resolved);
    const { reuse, reach, margin } = pairNeeds(atomPairs, key, cell, atoms, params);
    if (!atomPairs || !reuse) {
      const rReach = rMaxModel + reach;
      atomPairs = null;
      atomPairs = { key, margin, reach, pairs: pairSourceFor(cell, atoms, rReach, null, shellFor(margin, rReach)) };
    }
    return atomPairs.pairs;
  };

  // The curve before its scale at the last point evaluated (one entry). A
  // point that differs from it by `pdfScale` alone (the scale's column of
  // every Jacobian: the engine evaluates scale + h straight after the point
  // itself, refinement/engine `jacobianPlan`) is that curve times the new
  // scale: the product `computeGofR` forms, on the same values, with no pair
  // sum.
  const unscaledIds = unscaledCurveIds(parameters, bindings);
  let keptUnscaled: KeptUnscaled | null = null;

  /** The model curve (model grid, enveloped and scaled, not terminated), on `block` or the whole grid. */
  const modelCurve = (values: Readonly<Record<string, number>>, block?: GridBlock): Float64Array => {
    const resolved = resolveTies(parameters, values);
    const applied = applyParameters(structure, bindings, resolved);
    const params: PdfModelParams = { scatteringType: pattern.scatteringType, ...(applied.pdf ?? PDF_DEFAULTS) };
    const key = unscaledIds.map((id) => resolved[id]);
    const blockKey = block ? `${block.k0}:${block.k1}` : "all";
    if (keptUnscaled && keptUnscaled.blockKey === blockKey && sameValues(keptUnscaled.key, key)) {
      return scaleGofR(keptUnscaled.curve, params.scale, block);
    }
    const atoms = expandStructureAtoms(applied.model);
    const { pairs, groups } = pairsFor(applied.model.cell, atoms, resolved, params);
    // No atoms or no grid: zeros at any scale, and nothing worth keeping.
    if (atoms.length === 0 || modelGrid.length === 0) return computeGofR(applied.model.cell, atoms, modelGrid, params, pairs, groups, block);
    keptUnscaled = null; // let the old curve go before the new one is computed
    const curve = computeUnscaledGofR(applied.model.cell, atoms, modelGrid, params, pairs, groups, block);
    keptUnscaled = { key, blockKey, curve };
    return scaleGofR(curve, params.scale, block);
  };

  /**
   * The fit window's rows of a model curve, terminated when the problem
   * terminates. Only those rows are summed: the margins' rows, which the
   * termination needs as input and the fit never reads, are not.
   */
  const windowOf = (model: Float64Array): Float64Array =>
    terminate
      ? bandLimitWindow(model, modelGrid[0]!, step, qmax, sliceOffset, rWindow.length)
      : model.subarray(sliceOffset, sliceOffset + rWindow.length);

  /** A model curve's window → the calculated vector: the window at its place on the data grid, then the restraint rows. */
  const place = (values: Readonly<Record<string, number>>, gWindow: Float64Array): Float64Array => {
    const resolved = resolveTies(parameters, values);
    const out = new Float64Array(rValues.length + restraints.length);
    out.set(gWindow.subarray(0, rWindow.length), i0);
    for (let i = 0; i < restraints.length; i++) {
      const restraint = restraints[i]!;
      let value = 0;
      for (const term of restraint.terms) value += term.coefficient * (resolved[term.parameterId] ?? 0);
      out[rValues.length + i] = value;
    }
    return out;
  };

  const finish = (values: Readonly<Record<string, number>>, gModel: Float64Array): Float64Array => place(values, windowOf(gModel));

  const calculate = (values: Readonly<Record<string, number>>): Float64Array => {
    if (ownBlock) throw new Error("a PDF shard computes its block only (split.evaluateBlock)");
    return finish(values, modelCurve(values));
  };

  // Free parameters that tied rows follow, directly or through other tied rows:
  // moving one moves them too — an indirect model path the analytic columns
  // don't carry, so those fall back to finite differences (null). Except an
  // occupancy that occupancies alone follow linearly (a shared site's last one,
  // 1 − Σ the others): its column carries the followers' sites, each with its
  // factor, as the single-crystal problem's columns carry a complement.
  const kindOf = new Map(parameters.map((p) => [p.id, p.kind] as const));
  const { followers } = tieDependence(parameters);
  const occupancyFollowers = new Map([...followers].filter(([id, rows]) => kindOf.get(id) === "occupancy" && rows.every((f) => f.through !== "norm" && kindOf.get(f.id) === "occupancy")));
  const tieReferencedIds = new Set([...followers.keys()].filter((id) => !occupancyFollowers.has(id)));

  /** Analytic ∂(model curve)/∂p for every free parameter the fused gradient
   *  pass can differentiate, null (→ engine FD) elsewhere, on `block` or the
   *  whole model grid. */
  const modelColumns = (
    freeParams: readonly RefinementParameter[],
    freeValues: readonly number[],
    block?: GridBlock,
  ): (Float64Array | null)[] => {
    const record: Record<string, number> = {};
    for (const p of parameters) record[p.id] = p.value;
    for (let j = 0; j < freeParams.length; j++) record[freeParams[j]!.id] = freeValues[j]!;
    const resolved = resolveTies(parameters, record);
    const applied = applyParameters(structure, bindings, resolved);
    const { atoms, provenance } = expandStructureAtomsWithProvenance(applied.model);
    const cell = applied.model.cell;
    const pdf = applied.pdf ?? PDF_DEFAULTS;
    const params: PdfModelParams = { scatteringType: pattern.scatteringType, ...pdf };
    const grouped = pairsFor(cell, atoms, resolved, params);
    const M = orthogonalizationMatrix(cell);

    const siteIndexByLabel = new Map(applied.model.sites.map((s, i) => [s.label, i] as const));
    const orbit: number[][] = applied.model.sites.map(() => []);
    for (let a = 0; a < provenance.length; a++) orbit[provenance[a]!.siteIndex]!.push(a);
    // The riding hydrogens (crystal/riding.ts), as the single-crystal columns carry them: a parent's B_iso or U
    // mode moves their U_iso (uFactor·U_eq), and a position shift of a parent or of a neighbour that places
    // them moves them (∂x_H/∂x at these values). A row on such a hydrogen's own U or position moves nothing:
    // finite differences.
    const riders = applied.ridingU ?? new Map<string, readonly { readonly site: string; readonly uFactor: number }[]>();
    const ridingU = new Set([...riders.values()].flatMap((rs) => rs.map((r) => r.site)));
    const movers = new Map<string, { site: number; jacobian: Mat3 }[]>();
    const placed = new Set<string>();
    for (const dep of ridingDependence(applied.model)) {
      const h = siteIndexByLabel.get(dep.site);
      if (h === undefined) continue;
      placed.add(dep.site);
      for (const on of dep.on) movers.set(on.label, [...(movers.get(on.label) ?? []), { site: h, jacobian: on.jacobian }]);
    }
    /** Adds the U_iso of `label`'s riding hydrogens, each image, at `perParent`·uFactor. */
    const addRiders = (constant: Float64Array, label: string, perParent: number): void => {
      for (const r of riders.get(label) ?? []) {
        const hi = siteIndexByLabel.get(r.site);
        if (hi !== undefined) for (const a of orbit[hi]!) constant[a] = constant[a]! + r.uFactor * perParent;
      }
    };

    const requests: (PdfColumnRequest | null)[] = freeParams.map((p) => {
      if (tieReferencedIds.has(p.id)) return null;
      const bs = bindings.filter((b) => b.parameterId === p.id);
      if (bs.length === 0) return null;
      const kind = bs[0]!.kind;
      if (bs.some((b) => b.kind !== kind)) return null;
      switch (kind) {
        case "qdamp":
          return { kind: "qdamp" };
        case "qbroad":
          return { kind: "sigma", target: "qbroad" };
        case "delta1":
          return { kind: "sigma", target: "delta1" };
        case "delta2":
          return { kind: "sigma", target: "delta2" };
        case "spdiameter":
          // At diameter 0 the envelope is disabled (bulk) and the derivative is
          // one-sided — leave that boundary to FD.
          return pdf.spdiameter > 0 ? { kind: "spdiameter" } : null;
        case "occupancy": {
          const dOcc = new Float64Array(atoms.length);
          for (const b of bs) {
            const si = b.targetKey !== undefined ? siteIndexByLabel.get(b.targetKey) : undefined;
            if (si === undefined) return null;
            for (const a of orbit[si]!) dOcc[a] = dOcc[a]! + 1;
          }
          for (const f of occupancyFollowers.get(p.id) ?? []) {
            for (const b of bindings) {
              if (b.parameterId !== f.id) continue;
              const si = b.kind === "occupancy" && b.targetKey !== undefined ? siteIndexByLabel.get(b.targetKey) : undefined;
              if (si === undefined) return null;
              for (const a of orbit[si]!) dOcc[a] = dOcc[a]! + f.factor;
            }
          }
          return { kind: "occupancy", dOcc };
        }
        case "bIso": {
          const constant = new Float64Array(atoms.length);
          for (const b of bs) {
            const si = b.targetKey !== undefined ? siteIndexByLabel.get(b.targetKey) : undefined;
            if (si === undefined || ridingU.has(b.targetKey!)) return null;
            // apply.ts writes bIso only onto an isotropic site — an anisotropic
            // target is a no-op, so its derivative is exactly zero.
            if (applied.model.sites[si]!.adp.kind !== "isotropic") continue;
            for (const a of orbit[si]!) constant[a] = constant[a]! + DUISO_DBISO;
            addRiders(constant, b.targetKey!, DUISO_DBISO);
          }
          return { kind: "msd", constant, tensors: atoms.map(() => null) };
        }
        case "uAniso": {
          const constant = new Float64Array(atoms.length);
          const tensors: (Mat3Like | null)[] = atoms.map(() => null);
          for (const b of bs) {
            const si = b.targetKey !== undefined ? siteIndexByLabel.get(b.targetKey) : undefined;
            if (si === undefined || !b.uBasis || ridingU.has(b.targetKey!)) return null;
            // U_eq is linear in U and the same in every image.
            addRiders(constant, b.targetKey!, uEquivalent(b.uBasis, cell));
            for (const a of orbit[si]!) {
              // The orbit image sees the mode basis through its operation:
              // dU_image = R·uBasis·Rᵀ, then to Cartesian (linear in U).
              const rotated = rotateUAniso(b.uBasis, provenance[a]!.rotation, cell);
              const dU = cartesianAdpTensor(cell, { kind: "anisotropic", uAniso: rotated });
              const prev = tensors[a];
              tensors[a] = prev
                ? (prev.map((row, ri) => row.map((v, ci) => v + dU[ri]![ci]!)) as unknown as Mat3Like)
                : dU;
            }
          }
          return { kind: "msd", constant, tensors: tensors as (import("@/core/math/types").Mat3 | null)[] };
        }
        case "positionShift": {
          const velocity: ([number, number, number] | null)[] = atoms.map(() => null);
          const move = (si: number, axis: readonly number[]): void => {
            for (const a of orbit[si]!) {
              // du_image/dv = M·(R·axis): the fractional mode axis, carried to
              // the image by its operation's rotation, then to Cartesian.
              const R = provenance[a]!.rotation;
              const rAxis: [number, number, number] = [
                R[0]![0]! * axis[0]! + R[0]![1]! * axis[1]! + R[0]![2]! * axis[2]!,
                R[1]![0]! * axis[0]! + R[1]![1]! * axis[1]! + R[1]![2]! * axis[2]!,
                R[2]![0]! * axis[0]! + R[2]![1]! * axis[1]! + R[2]![2]! * axis[2]!,
              ];
              const cartV = mulVec(M, rAxis);
              const prev = velocity[a];
              velocity[a] = prev
                ? [prev[0] + cartV[0], prev[1] + cartV[1], prev[2] + cartV[2]]
                : [cartV[0], cartV[1], cartV[2]];
            }
          };
          for (const b of bs) {
            const si = b.targetKey !== undefined ? siteIndexByLabel.get(b.targetKey) : undefined;
            if (si === undefined || !b.axis || placed.has(b.targetKey!)) return null;
            move(si, b.axis);
            // The riding hydrogens this atom places move by ∂x_H/∂x·axis.
            for (const m of movers.get(b.targetKey!) ?? []) move(m.site, mulVec(m.jacobian, b.axis as Vec3));
          }
          return { kind: "position", velocity };
        }
        default:
          // pdfScale rides the engine's exact linear-column path; cell,
          // sratio/rcut and raw coordinates stay on FD in v1.
          return null;
      }
    });

    const out: (Float64Array | null)[] = requests.map(() => null);
    const activeIdx: number[] = [];
    const activeReqs: PdfColumnRequest[] = [];
    for (let j = 0; j < requests.length; j++) {
      const r = requests[j];
      if (r) {
        activeIdx.push(j);
        activeReqs.push(r);
      }
    }
    if (activeReqs.length === 0) return out;

    let { pairs, groups } = grouped;
    if (groups && !requestsUniformOver(activeReqs, groups)) {
      pairs = perAtomPairsFor(cell, atoms, resolved, params);
      groups = null;
    }
    const { columns } = computeGofRWithColumns(cell, atoms, modelGrid, params, pairs, activeReqs, groups, block);
    for (let c = 0; c < activeIdx.length; c++) out[activeIdx[c]!] = columns[c]!;
    return out;
  };

  /** Model-grid columns → Jacobian columns. Columns live in calculated-pattern
   *  space: the same termination convolution (bandLimit is linear) and window
   *  splice as the value path; restraint rows are affine in the parameters, so
   *  their entries are the term coefficients — restraints are supported, not
   *  refused (unlike the powder template). */
  const placeColumns = (freeParams: readonly RefinementParameter[], windows: readonly (Float64Array | null)[]): (Float64Array | null)[] =>
    windows.map((colWindow, j) => {
      if (!colWindow) return null;
      const full = new Float64Array(rValues.length + restraints.length);
      full.set(colWindow.subarray(0, rWindow.length), i0);
      const pid = freeParams[j]!.id;
      for (let t = 0; t < restraints.length; t++) {
        let coeff = 0;
        for (const term of restraints[t]!.terms) {
          if (term.parameterId === pid) coeff += term.coefficient;
          // A term on a row that follows this one moves with it.
          for (const f of occupancyFollowers.get(pid) ?? []) if (term.parameterId === f.id) coeff += term.coefficient * f.factor;
        }
        full[rValues.length + t] = coeff;
      }
      return full;
    });

  const finishColumns = (freeParams: readonly RefinementParameter[], model: readonly (Float64Array | null)[]): (Float64Array | null)[] =>
    placeColumns(freeParams, model.map((col) => (col ? windowOf(col) : null)));

  /** Analytic ∂calc/∂p for every free parameter the fused gradient pass can
   *  differentiate, null (→ engine FD) elsewhere. */
  const columnsFor = (
    freeParams: readonly RefinementParameter[],
    freeValues: readonly number[],
  ): (Float64Array | null)[] => {
    if (ownBlock) throw new Error("a PDF shard computes its block only (split.analyticBlock)");
    return finishColumns(freeParams, modelColumns(freeParams, freeValues));
  };

  const split: PdfSplit = {
    gridLength: modelGrid.length,
    window: { offset: sliceOffset, length: rWindow.length },
    termination: terminate ? { r0: modelGrid[0]!, step, qmax } : null,
    blockOf,
    evaluateBlock: (values) => {
      const b = ownBlock ?? { k0: 0, k1: modelGrid.length };
      return modelCurve(values, ownBlock).slice(b.k0, b.k1);
    },
    analyticBlock: (freeParams, freeValues) => {
      const b = ownBlock ?? { k0: 0, k1: modelGrid.length };
      return modelColumns(freeParams, freeValues, ownBlock).map((c) => (c ? c.slice(b.k0, b.k1) : null));
    },
    finish,
    finishColumns,
    place,
    placeColumns,
  };

  const gradChi2 = (
    freeParams: readonly RefinementParameter[],
    freeValues: readonly number[],
  ): { chi2: number; grad: Float64Array } => {
    const record: Record<string, number> = {};
    for (const p of parameters) record[p.id] = p.value;
    for (let j = 0; j < freeParams.length; j++) record[freeParams[j]!.id] = freeValues[j]!;
    const yCalc = calculate(record);
    let chi2 = 0;
    for (let k = 0; k < observations.length; k++) {
      const d = observations[k]! - yCalc[k]!;
      chi2 += weights[k]! * d * d;
    }
    const cols = columnsFor(freeParams, freeValues);
    const grad = new Float64Array(freeParams.length);
    for (let j = 0; j < freeParams.length; j++) {
      let col = cols[j];
      if (!col) {
        // Central-difference fill-in (engine step recipe) — the gradient is
        // complete even for kinds the analytic pass declines.
        const base = freeValues[j]!;
        const h = Math.max(1e-6, Math.abs(base) * 1e-5);
        record[freeParams[j]!.id] = base + h;
        const fwd = calculate(record);
        record[freeParams[j]!.id] = base - h;
        const bwd = calculate(record);
        record[freeParams[j]!.id] = base;
        col = new Float64Array(observations.length);
        for (let k = 0; k < col.length; k++) col[k] = (fwd[k]! - bwd[k]!) / (2 * h);
      }
      let s = 0;
      for (let k = 0; k < observations.length; k++) {
        s += weights[k]! * (observations[k]! - yCalc[k]!) * col[k]!;
      }
      grad[j] = -2 * s;
    }
    return { chi2, grad };
  };

  return { parameters, observations, weights, dataLength: rValues.length, calculate, analyticColumns: columnsFor, gradChi2, split, ...withAtomMove([{ structure, bindings }], parameters) };
}

/** Structural alias for a 3×3 tensor built row-wise in the uAniso accumulation. */
type Mat3Like = readonly (readonly number[])[];

/** Obs/calc/difference G(r) curves for the current parameter values. The field
 *  names match `PowderCurves` so the same plot component consumes both. */
export interface PdfCurves {
  readonly x: number[];
  readonly yObs: number[];
  readonly yCalc: number[];
  readonly diff: number[];
}

export function pdfCurves(
  structure: StructureModel,
  pattern: PdfPattern,
  parameters: readonly RefinementParameter[],
  bindings: readonly ParameterBinding[],
  fitRange?: FitRange,
): PdfCurves {
  const problem = buildPdfProblem(structure, pattern, parameters, bindings, [], fitRange);
  const values: Record<string, number> = {};
  for (const p of parameters) values[p.id] = p.value;
  const yCalc = problem.calculate(values);
  const x = pattern.points.map((p) => p.r);
  const yObs = pattern.points.map((p) => p.gObs);
  const diff = yObs.map((o, i) => o - (yCalc[i] ?? 0));
  return { x, yObs, yCalc: Array.from(yCalc), diff };
}

// ---------------------------------------------------------------------------
// Multi-phase PDF (roadmap P3): G(r) = Σ_p G_p(r), each phase carrying its own
// pdfScale (the phase fraction folds into it, PDFfit2 convention), cell, atoms,
// correlated-motion δs and particle envelope — while the instrument resolution
// (Qdamp/Qbroad) is one-per-sample, shared across phases.
// ---------------------------------------------------------------------------

export interface PdfPhase {
  readonly structure: StructureModel;
  /** Phase id used to route bindings (scale/cell/atoms/δ) to this phase. */
  readonly id: string;
}

/** Kinds shared by every phase (the instrument's Q-resolution envelope). */
const PDF_SHARED_KINDS: ReadonlySet<ParameterKind> = new Set<ParameterKind>(["qdamp", "qbroad"]);

/** The bindings acting on one phase: its own (routed by `targetId`) plus the
 *  shared instrument bindings. */
export function pdfPhaseBindingsFor(bindings: readonly ParameterBinding[], phaseId: string): ParameterBinding[] {
  return bindings.filter((b) => b.targetId === phaseId || PDF_SHARED_KINDS.has(b.kind));
}

export function buildMultiPhasePdfProblem(
  phases: readonly PdfPhase[],
  pattern: PdfPattern,
  parameters: readonly RefinementParameter[],
  bindings: readonly ParameterBinding[],
  restraints: readonly LinearRestraint[] = [],
  fitRange?: FitRange,
): RefinementProblem {
  const rValues = pattern.points.map((p) => p.r);
  const gObs = pattern.points.map((p) => p.gObs);
  const observations = Float64Array.from([...gObs, ...restraints.map((r) => r.target)]);
  const uniform = new Float64Array(rValues.length).fill(1);
  const dataWeights = applyExclusionMask(uniform, fitRangeMask(rValues, fitRange));
  const weights = new Float64Array(observations.length);
  weights.set(dataWeights, 0);
  for (let i = 0; i < restraints.length; i++) {
    const sigma = Math.max(restraints[i]!.sigma, 1e-12);
    weights[rValues.length + i] = 1 / (sigma * sigma);
  }

  // Model only the fit window (see buildPdfProblem — zero-weight tails are
  // never enumerated or convolved).
  const { i0, i1 } = windowFor(rValues, fitRange);
  const rWindow = rValues.slice(i0, i1);
  const { modelGrid, sliceOffset, terminate, step, qmax } = terminationPlanFor(pattern, rWindow);
  const rMaxModel = modelGrid.length ? modelGrid[modelGrid.length - 1]! : 0;

  // One geometry-keyed pair cache per phase (same exactness argument as the
  // single-phase cache: amplitudes rebuild per evaluation, scale applies last).
  // A list is also rebuilt when the phase's widths come to reach further than it was built for (`pairReach`).
  // Each phase also keeps its curve before its scale at the last point
  // evaluated, keyed on the values its own bindings read except a scale-only
  // one (`unscaledCurveIds`, on the phase's bindings: the phase's model reads
  // nothing else). A set that moves this phase's scale, or another phase
  // only, takes this phase's curve from it with no pair sum.
  const caches = new Map<string, { geomIds: string[]; lastKey: string | null; reach: number; pairs: PairSource; unscaledIds: string[]; kept: KeptUnscaled | null }>();
  for (const phase of phases) {
    const phaseBindings = pdfPhaseBindingsFor(bindings, phase.id);
    const geomIds = [...new Set(phaseBindings.filter((b) => PAIR_GEOMETRY_KINDS.has(b.kind)).map((b) => b.parameterId))];
    caches.set(phase.id, { geomIds, lastKey: null, reach: 0, pairs: { forEachChunk: () => {} }, unscaledIds: unscaledCurveIds([], phaseBindings), kept: null });
  }

  const calculate = (values: Readonly<Record<string, number>>): Float64Array => {
    const resolved = resolveTies(parameters, values);
    const gSum = new Float64Array(modelGrid.length);
    for (const phase of phases) {
      const phaseBindings = pdfPhaseBindingsFor(bindings, phase.id);
      const applied = applyParameters(phase.structure, phaseBindings, resolved);
      const cache = caches.get(phase.id)!;
      const params: PdfModelParams = { scatteringType: pattern.scatteringType, ...(applied.pdf ?? PDF_DEFAULTS) };
      const unscaledKey = cache.unscaledIds.map((id) => resolved[id]);
      let g: Float64Array;
      if (cache.kept && sameValues(cache.kept.key, unscaledKey)) {
        g = scaleGofR(cache.kept.curve, params.scale);
      } else {
        const atoms = expandStructureAtoms(applied.model);
        let key = "";
        for (const id of cache.geomIds) key += `|${resolved[id]}`;
        const needReach = pairReach(applied.model.cell, atoms, params, rMaxModel);
        if (key !== cache.lastKey || cache.reach < needReach) {
          cache.reach = pairReachToBuild(needReach);
          cache.pairs = pairSourceFor(applied.model.cell, atoms, rMaxModel + cache.reach);
          cache.lastKey = key;
        }
        if (atoms.length === 0 || modelGrid.length === 0) {
          // No atoms or no grid: zeros at any scale, and nothing worth keeping.
          g = computeGofR(applied.model.cell, atoms, modelGrid, params, cache.pairs);
        } else {
          cache.kept = null;
          const curve = computeUnscaledGofR(applied.model.cell, atoms, modelGrid, params, cache.pairs);
          cache.kept = { key: unscaledKey, blockKey: "all", curve };
          g = scaleGofR(curve, params.scale);
        }
      }
      for (let k = 0; k < gSum.length; k++) gSum[k] = gSum[k]! + g[k]!;
    }
    const gWindow = terminate
      ? bandLimit(gSum, modelGrid[0]!, step, qmax).subarray(sliceOffset, sliceOffset + rWindow.length)
      : gSum;
    const out = new Float64Array(rValues.length + restraints.length);
    out.set(gWindow.subarray(0, rWindow.length), i0);
    for (let i = 0; i < restraints.length; i++) {
      const restraint = restraints[i]!;
      let value = 0;
      for (const term of restraint.terms) value += term.coefficient * (resolved[term.parameterId] ?? 0);
      out[rValues.length + i] = value;
    }
    return out;
  };

  return {
    parameters, observations, weights, dataLength: rValues.length, calculate,
    ...withAtomMove(phases.map((phase) => ({ structure: phase.structure, bindings: pdfPhaseBindingsFor(bindings, phase.id) })), parameters),
  };
}

/** Obs/calc/difference curves for a multi-phase PDF at the current values. */
export function multiPhasePdfCurves(
  phases: readonly PdfPhase[],
  pattern: PdfPattern,
  parameters: readonly RefinementParameter[],
  bindings: readonly ParameterBinding[],
  fitRange?: FitRange,
): PdfCurves {
  const problem = buildMultiPhasePdfProblem(phases, pattern, parameters, bindings, [], fitRange);
  const values: Record<string, number> = {};
  for (const p of parameters) values[p.id] = p.value;
  const yCalc = problem.calculate(values);
  const x = pattern.points.map((p) => p.r);
  const yObs = pattern.points.map((p) => p.gObs);
  const diff = yObs.map((o, i) => o - (yCalc[i] ?? 0));
  return { x, yObs, yCalc: Array.from(yCalc.subarray(0, x.length)), diff };
}

/**
 * Per-phase contributions on the data grid (terminated like the total): the
 * plot's decomposition overlay for a multi-phase fit — which phase makes which
 * peak. Sums exactly to the multi-phase calc.
 */
export function pdfPhaseCurves(
  phases: readonly PdfPhase[],
  pattern: PdfPattern,
  parameters: readonly RefinementParameter[],
  bindings: readonly ParameterBinding[],
  fitRange?: FitRange,
): PdfPartialCurve[] {
  const rValues = pattern.points.map((p) => p.r);
  const { i0, i1 } = windowFor(rValues, fitRange);
  const rWindow = rValues.slice(i0, i1);
  const plan = terminationPlanFor(pattern, rWindow);
  const values: Record<string, number> = {};
  for (const p of parameters) values[p.id] = p.value;
  const resolved = resolveTies(parameters, values);
  return phases.map((phase) => {
    const applied = applyParameters(phase.structure, pdfPhaseBindingsFor(bindings, phase.id), resolved);
    const atoms = expandStructureAtoms(applied.model);
    const params: PdfModelParams = { scatteringType: pattern.scatteringType, ...(applied.pdf ?? PDF_DEFAULTS) };
    const g = computeGofR(applied.model.cell, atoms, plan.modelGrid, params);
    const gWindow = plan.terminate
      ? bandLimit(g, plan.modelGrid[0]!, plan.step, plan.qmax).subarray(plan.sliceOffset, plan.sliceOffset + rWindow.length)
      : g;
    const y = new Float64Array(rValues.length);
    y.set(gWindow.subarray(0, rWindow.length), i0);
    return { label: phase.structure.name || phase.id, y: Array.from(y) };
  });
}

/**
 * Multi-phase PDF parameter set: each phase's single-phase spec with per-phase
 * ids prefixed `p{i}_` and its PDF scale/δ/envelope re-bound to the phase id;
 * the shared instrument Qdamp/Qbroad emitted once (from phase 0). Mirrors the
 * powder `buildMultiPhaseSpec` convention so the UI merge logic carries over.
 */
export function buildMultiPhasePdfSpec(
  structures: readonly StructureModel[],
  pattern: PdfPattern,
  ties: PdfSiteTies = {},
): PdfSpec & { phases: PdfPhase[] } {
  const params: RefinementParameter[] = [];
  const bindings: ParameterBinding[] = [];
  const restraints: LinearRestraint[] = [];
  structures.forEach((structure, i) => {
    const spec = buildPdfSpec(structure, pattern, ties);
    const prefix = (id: string): string => `p${i}_${id}`;
    for (const p of spec.params) {
      if (PDF_SHARED_KINDS.has(p.kind)) {
        if (i === 0) params.push(p);
        continue;
      }
      params.push({ ...p, id: prefix(p.id), label: `${structure.name || structure.id}: ${p.label}`, ...(p.expression ? { expression: renamedTie(p.expression, prefix) } : {}) });
    }
    for (const b of spec.bindings) {
      if (PDF_SHARED_KINDS.has(b.kind)) {
        if (i === 0) bindings.push(b);
        continue;
      }
      // Per-phase PDF parameters (scale, correlated motion, particle Ø) re-bind
      // from the pattern to this phase so the router sends them here only.
      const perPhasePdf =
        b.kind === "pdfScale" || b.kind === "delta1" || b.kind === "delta2" ||
        b.kind === "spdiameter" || b.kind === "sratio" || b.kind === "rcut";
      bindings.push({ ...b, parameterId: prefix(b.parameterId), ...(perPhasePdf ? { targetId: structure.id } : {}) });
    }
    for (const r of spec.restraints) {
      restraints.push({ ...r, id: prefix(r.id), terms: r.terms.map((t) => ({ ...t, parameterId: prefix(t.parameterId) })) });
    }
  });
  return { params, bindings, restraints, phases: structures.map((s) => ({ structure: s, id: s.id })) };
}

// ---------------------------------------------------------------------------
// Multi-dataset PDF co-refinement (roadmap P3): one structure fitted against
// several G(r) datasets at once — a temperature series, or joint X-ray +
// neutron. One concatenated residual; the structure (cell/positions/ADPs) and
// the sample terms (δ1/δ2, particle Ø) are shared, while each dataset keeps its
// own scale and its own instrument envelope (Qdamp/Qbroad) routed by pattern id.
// ---------------------------------------------------------------------------

/** Kinds owned by one dataset (routed by the binding's targetId = pattern id). */
const PDF_PER_DATASET_KINDS: ReadonlySet<ParameterKind> = new Set<ParameterKind>(["pdfScale", "qdamp", "qbroad"]);

/** The bindings acting on one dataset: everything except the other datasets'
 *  scale/envelope bindings. */
function pdfDatasetBindingsFor(bindings: readonly ParameterBinding[], datasetId: string): ParameterBinding[] {
  return bindings.filter((b) => !PDF_PER_DATASET_KINDS.has(b.kind) || b.targetId === datasetId);
}

export function buildMultiDatasetPdfProblem(
  structure: StructureModel,
  patterns: readonly PdfPattern[],
  parameters: readonly RefinementParameter[],
  bindings: readonly ParameterBinding[],
  restraints: readonly LinearRestraint[] = [],
  fitRanges: readonly (FitRange | undefined)[] = [],
): RefinementProblem {
  const plans = patterns.map((pattern, i) => {
    const rValues = pattern.points.map((p) => p.r);
    const { i0, i1 } = windowFor(rValues, fitRanges[i]);
    const rWindow = rValues.slice(i0, i1);
    return { pattern, rValues, i0, rWindow, plan: terminationPlanFor(pattern, rWindow) };
  });
  const nData = plans.reduce((s, d) => s + d.rValues.length, 0);

  const observations = new Float64Array(nData + restraints.length);
  const weights = new Float64Array(nData + restraints.length);
  let offset = 0;
  plans.forEach((d, i) => {
    const uniform = new Float64Array(d.rValues.length).fill(1);
    const masked = applyExclusionMask(uniform, fitRangeMask(d.rValues, fitRanges[i]));
    for (let k = 0; k < d.rValues.length; k++) {
      observations[offset + k] = d.pattern.points[k]!.gObs;
      weights[offset + k] = masked[k]!;
    }
    offset += d.rValues.length;
  });
  for (let i = 0; i < restraints.length; i++) {
    observations[nData + i] = restraints[i]!.target;
    weights[nData + i] = 1 / Math.max(restraints[i]!.sigma, 1e-12) ** 2;
  }

  // One shared pair cache reaching the farthest dataset's model grid: pairs
  // depend only on the (shared) geometry, and pairs beyond a shorter grid cost
  // nothing in the accumulation (their window is empty).
  const geomIds = [...new Set(bindings.filter((b) => PAIR_GEOMETRY_KINDS.has(b.kind)).map((b) => b.parameterId))];
  const rMaxAll = Math.max(0, ...plans.map((d) => (d.plan.modelGrid.length ? d.plan.modelGrid[d.plan.modelGrid.length - 1]! : 0)));
  let lastKey: string | null = null;
  let cachedPairs: PairSource = { forEachChunk: () => {} };
  // How far (Å, from r = 0) the kept list goes: every dataset's grid end plus
  // the reach its own widths need (`pairReach`: each dataset has its own
  // Qbroad), worked out for all of them before the list is built.
  let cachedReach = 0;

  const calculate = (values: Readonly<Record<string, number>>): Float64Array => {
    const resolved = resolveTies(parameters, values);
    const out = new Float64Array(nData + restraints.length);
    let cursor = 0;
    const evaluations = plans.map((d) => {
      const applied = applyParameters(structure, pdfDatasetBindingsFor(bindings, d.pattern.id), resolved);
      const atoms = expandStructureAtoms(applied.model);
      const params: PdfModelParams = { scatteringType: d.pattern.scatteringType, ...(applied.pdf ?? PDF_DEFAULTS) };
      const rMaxGrid = d.plan.modelGrid.length ? d.plan.modelGrid[d.plan.modelGrid.length - 1]! : 0;
      return { d, applied, atoms, params, rMaxGrid, reach: pairReach(applied.model.cell, atoms, params, rMaxGrid) };
    });
    let key = "";
    for (const id of geomIds) key += `|${resolved[id]}`;
    const needed = Math.max(0, ...evaluations.map((e) => e.rMaxGrid + e.reach));
    if (evaluations.length > 0 && (key !== lastKey || cachedReach < needed)) {
      cachedReach = Math.max(rMaxAll + PAIR_REACH_MARGIN, ...evaluations.map((e) => e.rMaxGrid + pairReachToBuild(e.reach)));
      cachedPairs = pairSourceFor(evaluations[0]!.applied.model.cell, evaluations[0]!.atoms, cachedReach);
      lastKey = key;
    }
    for (const { d, applied, atoms, params } of evaluations) {
      const g = computeGofR(applied.model.cell, atoms, d.plan.modelGrid, params, cachedPairs);
      const gWindow = d.plan.terminate
        ? bandLimit(g, d.plan.modelGrid[0]!, d.plan.step, d.plan.qmax).subarray(d.plan.sliceOffset, d.plan.sliceOffset + d.rWindow.length)
        : g;
      out.set(gWindow.subarray(0, d.rWindow.length), cursor + d.i0);
      cursor += d.rValues.length;
    }
    for (let i = 0; i < restraints.length; i++) {
      const restraint = restraints[i]!;
      let value = 0;
      for (const term of restraint.terms) value += term.coefficient * (resolved[term.parameterId] ?? 0);
      out[nData + i] = value;
    }
    return out;
  };

  // The structure is shared by the datasets; a dataset's own rows (scale, envelope) place no atom.
  return { parameters, observations, weights, dataLength: nData, calculate, ...withAtomMove([{ structure, bindings }], parameters) };
}

/**
 * Multi-dataset parameter set: the shared structural + sample spec (from the
 * first pattern) plus one scale/Qdamp/Qbroad trio per dataset, prefixed
 * `d{i}_` and routed by pattern id.
 */
export function buildMultiDatasetPdfSpec(
  structure: StructureModel,
  patterns: readonly PdfPattern[],
  ties: PdfSiteTies = {},
): PdfSpec {
  const first = buildPdfSpec(structure, patterns[0]!, ties);
  const perDataset = new Set<string>(["pdfScale", "qdamp", "qbroad"]);
  const params: RefinementParameter[] = first.params.filter((p) => !perDataset.has(p.id));
  const bindings: ParameterBinding[] = first.bindings.filter((b) => !perDataset.has(b.parameterId));
  patterns.forEach((pattern, i) => {
    const spec = buildPdfSpec(structure, pattern, ties);
    for (const id of perDataset) {
      const p = spec.params.find((q) => q.id === id)!;
      const label = patterns.length > 1 ? `${pattern.name || pattern.id}: ${p.label}` : p.label;
      params.push({ ...p, id: `d${i}_${id}`, label });
      bindings.push({ parameterId: `d${i}_${id}`, kind: p.kind, targetId: pattern.id });
    }
  });
  return { params, bindings, restraints: first.restraints };
}

/** One element-pair partial G_AB(r) on the data grid (terminated like the total). */
export interface PdfPartialCurve {
  readonly label: string;
  readonly y: number[];
}

/**
 * Element-pair partial PDFs at the current parameter values, band-limited and
 * sliced exactly like the total curve — so overlays sum to the plotted calc.
 */
export function pdfPartialCurves(
  structure: StructureModel,
  pattern: PdfPattern,
  parameters: readonly RefinementParameter[],
  bindings: readonly ParameterBinding[],
  fitRange?: FitRange,
): PdfPartialCurve[] {
  const rValues = pattern.points.map((p) => p.r);
  const { i0, i1 } = windowFor(rValues, fitRange);
  const rWindow = rValues.slice(i0, i1);
  const plan = terminationPlanFor(pattern, rWindow);
  const values: Record<string, number> = {};
  for (const p of parameters) values[p.id] = p.value;
  const resolved = resolveTies(parameters, values);
  const applied = applyParameters(structure, bindings, resolved);
  const atoms = expandStructureAtoms(applied.model);
  const params: PdfModelParams = { scatteringType: pattern.scatteringType, ...(applied.pdf ?? PDF_DEFAULTS) };
  const partials = computePartialsGofR(applied.model.cell, atoms, plan.modelGrid, params);
  return partials.map((p) => {
    const gWindow = plan.terminate
      ? bandLimit(p.g, plan.modelGrid[0]!, plan.step, plan.qmax).subarray(plan.sliceOffset, plan.sliceOffset + rWindow.length)
      : p.g;
    const y = new Float64Array(rValues.length);
    y.set(gWindow.subarray(0, rWindow.length), i0);
    return { label: p.label, y: Array.from(y) };
  });
}

/**
 * Least-squares single scale κ = Σ G_obs·G_calc / Σ G_calc² — the exact optimum
 * for a linear scale, used to seed `pdfScale` from the first calculated curve.
 * Returns 1 when the calculated curve is degenerate (all zero).
 */
export function optimalPdfScale(gObs: readonly number[], gCalc: readonly number[]): number {
  let num = 0;
  let den = 0;
  const n = Math.min(gObs.length, gCalc.length);
  for (let i = 0; i < n; i++) {
    num += gObs[i]! * gCalc[i]!;
    den += gCalc[i]! * gCalc[i]!;
  }
  return den > 0 && num > 0 ? num / den : 1;
}

/**
 * Staged (guided) order for a PDF refinement — roadmap P1: scale first, the
 * cell (peak positions), then ADPs (peak widths), correlated motion (low-r
 * sharpening), positions, and occupancy last. Qdamp/Qbroad are instrument
 * constants calibrated from a standard and are deliberately not staged.
 */
export const PDF_STAGE_KINDS: readonly StageKinds[] = [
  { name: "scale", kinds: ["pdfScale"] },
  { name: "cell", kinds: ["cellLength", "cellAngle"] },
  { name: "ADP", kinds: ["bIso", "uAniso"] },
  { name: "correlated motion", kinds: ["delta1", "delta2"] },
  { name: "positions", kinds: ["positionShift"] },
  { name: "occupancy", kinds: ["occupancy"] },
];

/**
 * Whether atoms sharing a crystallographic site are tied (mirrors `SiteTies`).
 * Their occupancies always sum to exactly the site's total by a hard tie:
 * `totals` by the site's key (its first member's label), 1 where absent.
 */
export interface PdfSiteTies {
  readonly positions?: boolean;
  readonly adp?: boolean;
  readonly composition?: boolean;
  readonly totals?: Readonly<Record<string, number>>;
}

export interface PdfSpec {
  readonly params: RefinementParameter[];
  readonly bindings: ParameterBinding[];
  readonly restraints: LinearRestraint[];
}

/**
 * Build the full PDF parameter set for a structure + observed G(r): the PDF
 * scale and envelope parameters, plus the same symmetry-reduced cell /
 * symmetry-adapted positions / per-site ADP / occupancy set the powder UI
 * refines.
 *
 * The structural parameters are emitted by `buildStructureRefinement` — whose
 * structural half is pattern-independent (the pattern only stamps binding
 * `targetId`s and gates profile/correction parameters, all disabled here) — so
 * the symmetry machinery (cell reduction, position/ADP modes, shared-site ties,
 * occupancy restraints) is reused rather than duplicated. Its reciprocal-space
 * leftovers (Rietveld `scale`, single `peakWidth`) are filtered out.
 *
 * A shared site's occupancies sum to exactly its total (1 unless `ties.totals`
 * sets one): its last member's row follows the total minus the others'
 * (`sharedOccupancyTies`), held fixed, so n − 1 refine and the engine gives
 * the follower its esd from the covariance. No soft Σ restraint is emitted.
 *
 * Free on load: `pdfScale` and the cell — the safe first fit. ADPs, δ1/δ2,
 * positions, and occupancies start fixed (freed per row or by the guided
 * sequence); Qdamp/Qbroad start fixed at the header/calibration values.
 */
export function buildPdfSpec(structure: StructureModel, pattern: PdfPattern, ties: PdfSiteTies = {}): PdfSpec {
  // Minimal placeholder so the structural emitter can stamp binding targetIds.
  // Its unit/radiation are never read: no corrections are requested, no profile
  // options are set, and backgroundTerms = 0 emits no background.
  const placeholder: PowderPattern = {
    id: pattern.id,
    name: pattern.name,
    xUnit: "dSpacing",
    radiation: { kind: "neutron", wavelength: 1.5 },
    points: [],
  };
  const structural = buildStructureRefinement(structure, placeholder, {
    backgroundTerms: 0,
    refineOccupancy: true,
    tieSharedPositions: ties.positions ?? true,
    tieSharedAdp: ties.adp ?? true,
    // A shared site's Σ occupancy is a hard tie to its total, not the soft restraint.
    tieSharedOccupancy: true,
    ...(ties.totals ? { occupancyTotals: ties.totals } : {}),
    holdComposition: ties.composition ?? false,
  });
  const drop = new Set<ParameterKind>(["scale", "peakWidth"]);
  const keptIds = new Set(structural.params.filter((p) => !drop.has(p.kind)).map((p) => p.id));

  const params: RefinementParameter[] = [];
  const bindings: ParameterBinding[] = [];
  const push = (p: RefinementParameter): void => {
    params.push(p);
    bindings.push({ parameterId: p.id, kind: p.kind, targetId: pattern.id });
  };
  push({ id: "pdfScale", label: "PDF scale", kind: "pdfScale", value: 1, initialValue: 1, min: 0, fixed: false });
  // Qdamp/Qbroad: instrument resolution, calibrated from a standard (Ni/Si) and
  // then held — refined only deliberately. Seed from the .gr header when the
  // reduction wrote them; else a moderate synchrotron/TOF ballpark for Qdamp.
  const qdamp = pattern.qdamp ?? 0.03;
  const qbroad = pattern.qbroad ?? 0;
  push({ id: "qdamp", label: "Qdamp", kind: "qdamp", value: qdamp, initialValue: qdamp, min: 0, max: 0.5, fixed: true });
  push({ id: "qbroad", label: "Qbroad", kind: "qbroad", value: qbroad, initialValue: qbroad, min: 0, max: 0.5, fixed: true });
  // Correlated-motion sharpening: δ1 (1/r) and δ2 (1/r²) are near-degenerate —
  // the guided sequence frees them in one stage but users typically keep one.
  push({ id: "delta1", label: "δ1 (corr. motion)", kind: "delta1", value: 0, initialValue: 0, min: 0, max: 5, fixed: true });
  push({ id: "delta2", label: "δ2 (corr. motion)", kind: "delta2", value: 0, initialValue: 0, min: 0, max: 10, fixed: true });
  // Nanoparticle sphere envelope: 0 = bulk (disabled). Set a starting diameter
  // by hand, then free it — refining from 0 is impossible (flat at the bound).
  push({ id: "spdiameter", label: "particle Ø (Å)", kind: "spdiameter", value: 0, initialValue: 0, min: 0, fixed: true });
  // Alternative correlated-motion model (PDFgui sratio/rcut): step-sharpen the
  // peaks below rcut instead of the smooth δ1/δ2 laws. Mutually exclusive with
  // δ1/δ2 — see correlatedMotionConflict; both start disabled.
  push({ id: "sratio", label: "sratio (r < rcut)", kind: "sratio", value: 1, initialValue: 1, min: 0.1, max: 1, fixed: true });
  push({ id: "rcut", label: "rcut (Å)", kind: "rcut", value: 0, initialValue: 0, min: 0, fixed: true });

  const structuralFixed = new Set<ParameterKind>(["bIso", "uAniso", "positionShift", "atomX", "atomY", "atomZ", "occupancy"]);
  for (const p of structural.params) {
    if (!keptIds.has(p.id)) continue;
    params.push(structuralFixed.has(p.kind) ? { ...p, fixed: true } : p);
  }
  for (const b of structural.bindings) {
    if (keptIds.has(b.parameterId)) bindings.push(b);
  }
  return { params, bindings, restraints: structural.restraints };
}

/**
 * Kinds the PDF guided (staged) sequence may unlock — the staged stages minus
 * occupancy (correlates with scale/ADP; freed only deliberately, mirroring the
 * powder guided flow) and minus δ2 (near-degenerate with δ1; δ1 carries the
 * correlated-motion stage).
 */
const PDF_GUIDED_UNLOCK: ReadonlySet<ParameterKind> = new Set<ParameterKind>([
  "pdfScale", "cellLength", "cellAngle", "bIso", "uAniso", "delta1", "positionShift",
]);

/** Free the guided-refinable rows (per-row fixed choices are overridden). */
export function guidedPdfParams(params: readonly RefinementParameter[]): RefinementParameter[] {
  return params.map((p) => (PDF_GUIDED_UNLOCK.has(p.kind) ? { ...p, fixed: false } : { ...p }));
}

/**
 * The two correlated-motion models — smooth δ1/δ2 laws vs the sratio/rcut step
 * — describe the same physics and must not be refined together (they are
 * near-degenerate; PDFgui carries the same warning). Returns a user-facing
 * message when both families have free parameters, else null.
 */
export function correlatedMotionConflict(params: readonly RefinementParameter[]): string | null {
  const freeDelta = params.some((p) => !p.fixed && (p.kind === "delta1" || p.kind === "delta2"));
  const freeStep = params.some((p) => !p.fixed && (p.kind === "sratio" || p.kind === "rcut"));
  return freeDelta && freeStep
    ? "δ1/δ2 and sratio/rcut are alternative correlated-motion models — refine one family, fix the other."
    : null;
}

/**
 * Below this an ADP is *missing*, not small: a real B_iso is O(0.1–5) Å², and
 * nothing physical sits at 1e-6.
 */
const ZERO_ADP_TOLERANCE = 1e-6;

/**
 * Sites carrying no displacement parameter at all (B_iso ≈ 0).
 *
 * Plenty of CIFs — the Pearson's / structure-report dialects especially — have
 * no `_atom_site_U_iso_or_equiv` (or `_B_iso_`) column, and every site then
 * parses with B_iso = 0. In reciprocal space that is merely wrong (no
 * Debye–Waller falloff); in real space it is fatal. The Gaussian width of every
 * pair collapses to the r-dependent floor, each G(r) peak becomes a delta-like
 * spike far taller than the data, and the least-squares PDF scale drops by
 * orders of magnitude to compensate. The refinement then reports "converged" on
 * a model that is nothing but sharpened noise.
 *
 * Deliberately a warning and not a substituted default: picking an ADP for the
 * user would hide the defect and invent physics. Returns a user-facing message,
 * or null when every site has one.
 */
export function zeroAdpWarning(structures: readonly StructureModel[]): string | null {
  const labels: string[] = [];
  const qualify = structures.length > 1;
  for (const s of structures) {
    for (const site of s.sites) {
      const iso = toIsotropic(site.adp, s.cell);
      if (iso.kind === "isotropic" && Math.abs(iso.bIso) < ZERO_ADP_TOLERANCE) {
        labels.push(qualify ? `${s.name || s.id}/${site.label}` : site.label);
      }
    }
  }
  if (labels.length === 0) return null;
  const shown = labels.length > 6
    ? `${labels.slice(0, 6).join(", ")} (+${labels.length - 6} more)`
    : labels.join(", ");
  return `No displacement parameter on ${labels.length === 1 ? "site" : "sites"} ${shown} (B_iso = 0) — typically a CIF with no _atom_site_U_iso_or_equiv / _atom_site_B_iso_or_equiv column. A zero ADP makes every G(r) peak delta-sharp, so the refined PDF scale collapses to compensate and the fit is meaningless no matter what Rw it reports. Set a B_iso per site before refining (0.3–1 Å², i.e. U_iso ≈ 0.004–0.013 Å², is a typical room-temperature starting value).`;
}
