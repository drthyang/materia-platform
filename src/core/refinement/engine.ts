/**
 * Data-agnostic non-linear least-squares refinement engine.
 *
 * Levenberg–Marquardt. Parameters the model depends on *linearly* (scale,
 * background) get an exact Jacobian column from a single evaluation; the rest use
 * a central-difference numerical Jacobian. The engine sees only numbers: a flat
 * parameter list, observations, weights, and a `calculate(values)` closure
 * supplied by the active workflow. It knows nothing about crystallography.
 */

import {
  ModelDomainError,
  type AgreementFactors,
  type BoundActiveParameter,
  type CalculateOptions,
  type LargeAtomMove,
  type ParameterKind,
  type RefinementIteration,
  type RefinementOptions,
  type RefinementParameter,
  type RefinementCorrelation,
  type RefinementResult,
  type RefinementStatus,
} from "@/core/refinement/types";
import { chiSquared, computeAgreementFactors } from "@/core/refinement/factors";
import { parseTie, refines, resolveTies, tieDependence } from "@/core/refinement/constraints";
import { CORRELATION_REPORTED } from "@/core/diagnostics/thresholds";
import {
  pseudoInverseSymmetric,
  shiftedPseudoInverseSolver,
  type Matrix,
  type SymmetricPseudoInverseResult,
} from "@/core/math/linalg";

/** The problem handed to the engine. `calculate` maps all param values → y_calc. */
export interface RefinementProblem {
  readonly parameters: readonly RefinementParameter[];
  readonly observations: Float64Array;
  readonly weights: Float64Array;
  /**
   * For data whose variance follows the calculated pattern (raw counts:
   * pointSelection.ts `curveSigma`): the weights at a calculated pattern, as
   * `calculate` returns it. The fit then takes them anew from the curve each
   * cycle starts from, holds them through that cycle's trial steps, and ends
   * with those of its last curve: its agreement factors, χ² and esds are of
   * them. `weights` are then those of the observed values, for a reader that
   * has no curve. A weight is 0 in both or in neither.
   */
  readonly weightsAt?: (yCalc: Float64Array) => Float64Array;
  /** With `weightsAt`: what a fit with those weights minimises, at a calculated pattern (pointSelection.ts `curveMisfit`), its restraint rows' χ² included. Two curves' χ² have two sets of weights; this compares them. */
  readonly misfitAt?: (yCalc: Float64Array) => number;
  readonly calculate: (values: Readonly<Record<string, number>>, options?: CalculateOptions) => Float64Array;
  /**
   * Optional analytic derivatives (roadmap F1.1). Given the current free
   * parameters and their values, return ∂calc/∂p (in *calculated-pattern* space,
   * length = observations.length) for each free parameter the problem can
   * differentiate in closed form, or `null` for the ones it cannot — those fall
   * back to the finite-difference column. The engine folds in the −√w residual
   * factor, so a provider returns the raw model derivative and never has to know
   * the weighting or sign convention. An analytic column contributes NO
   * evaluation batch, so it is free of finite-difference truncation error and
   * costs the parallel evaluator nothing. Every analytic kind is kept honest by
   * an analytic-vs-finite-difference agreement test (analyticJacobian.test.ts).
   */
  readonly analyticColumns?: (
    freeParams: readonly RefinementParameter[],
    freeValues: readonly number[],
  ) => (Float64Array | null)[];
  /**
   * How many leading observations are data. Those after it are restraint
   * pseudo-observations: they steer the fit (χ²) but are left out of the
   * agreement factors, which describe the data alone (R, wR, GoF). Default:
   * every observation.
   */
  readonly dataLength?: number;
  /**
   * Linear combinations of the free parameters whose esds the result reports
   * (`combinationEsd`), from the full covariance: the esd of Σ cᵢpᵢ is
   * √(cᵀ·C·c), not the cᵢσᵢ in quadrature — two fractions that trade against
   * each other can sum to a far better determined value than either. The
   * single-crystal problem names the Flack x of a twin with both hands (the
   * inverted domains' fractions together). One with a fixed term is skipped.
   */
  readonly combinations?: readonly { readonly id: string; readonly terms: readonly { readonly id: string; readonly coefficient: number }[] }[];
  /**
   * For a problem whose rows place atoms: the atom an accepted cycle moved
   * farthest, when that is farther than the problem's warning limit (Å), else
   * undefined. The engine does not know what an atom is; it calls this once
   * per accepted cycle, with the full values before and after it, and records
   * what comes back with the cycle's number (`diagnostics.largeAtomMoves`). A
   * reading only: it must not touch the model `calculate` evaluates, and
   * nothing it returns changes a step, the status or a number of the fit. The
   * structural builders all take theirs from workflow/atomMove.ts.
   */
  readonly atomMove?: (
    before: Readonly<Record<string, number>>,
    after: Readonly<Record<string, number>>,
  ) => { readonly atom: string; readonly distance: number; readonly phase?: string } | undefined;
}

const DEFAULT_OPTIONS: RefinementOptions = {
  maxIterations: 20,
  convergenceTolerance: 1e-4,
  // Shift-based convergence is opt-in: 0 disables it, leaving the χ² test as the
  // sole stopping rule (unchanged default behavior). The shift/esd metric is
  // always *reported* in diagnostics regardless.
  shiftTolerance: 0,
  lambda: 1e-3,
  svdTolerance: 1e-6,
  correlationThreshold: 0.95,
  maxReportedCorrelations: 12,
};

/**
 * Free parameters resting on a bound at the end of the fit. A refined parameter
 * pinned to its min/max is not converged in the interior; flag it so the caller
 * does not read a meaningless value/esd off a bound.
 */
function boundActiveParameters(
  params: readonly RefinementParameter[],
  values: readonly number[],
): BoundActiveParameter[] {
  const out: BoundActiveParameter[] = [];
  for (let j = 0; j < params.length; j++) {
    const p = params[j]!;
    const v = values[j]!;
    // Tolerance relative to the parameter's own magnitude, not an absolute floor:
    // a scale factor legitimately converges to ~1e-10, and an absolute 1e-6 tol
    // would misreport that healthy value as "railing at min 0". A clamped value
    // sits exactly on its bound, so |v − bound| = 0 still trips a relative tol.
    const tolFor = (bound: number) => 1e-6 * Math.max(Math.abs(v), Math.abs(bound));
    if (p.min !== undefined && v - p.min <= tolFor(p.min)) out.push({ parameterId: p.id, bound: "min", value: p.min });
    else if (p.max !== undefined && p.max - v <= tolFor(p.max)) out.push({ parameterId: p.id, bound: "max", value: p.max });
  }
  return out;
}

/**
 * Kinds whose contribution to the calculated pattern is linear (affine) by
 * construction: `scale·I_calc`, `magneticScale·I_mag`, and `Σ c_k·basis_k(x)`
 * background terms. Used as the default when a parameter does not set `linear`.
 */
const LINEAR_KINDS: ReadonlySet<ParameterKind> = new Set<ParameterKind>([
  "scale",
  "background",
  "magneticScale",
  "pdfScale", // G(r) = pdfScale · (pair sum − baseline) · envelope
  "mpdfOrdScale", // G(r) = G_nuc + ordScale·d_ord + paraScale·d_para — affine in both
  "mpdfParaScale",
]);

/** Whether the model is linear in this parameter (explicit flag, else by kind). */
function isLinear(p: RefinementParameter): boolean {
  return p.linear ?? LINEAR_KINDS.has(p.kind);
}

function clamp(value: number, p: RefinementParameter): number {
  let v = value;
  if (p.min !== undefined && v < p.min) v = p.min;
  if (p.max !== undefined && v > p.max) v = p.max;
  return v;
}

/**
 * Limit a per-cycle parameter shift to at most `MAX_REL_SHIFT`× the parameter's
 * current magnitude — a safety net against a single ill-conditioned step
 * launching the model out of its basin. A parameter at ~0 (`atZero`, see
 * `zeroShiftCaps`) has no magnitude of its own to limit a shift by: it is left
 * unlimited, so refining toward/away from zero is not blocked, until the
 * step-rejection loop hands it a cap (`zeroCap` > 0).
 */
const MAX_REL_SHIFT = 5;

/**
 * The round-off of χ², as a fraction of it: a trial step that the normal
 * equations predict to lower χ² by less than this is not evaluated. χ² is a
 * sum over the points of squares of differences of nearly equal numbers;
 * re-evaluating it at a shift of 1e-7 esd on the NOMAD example moved it by
 * 1e-13 of itself, up or down, where the predicted gain was 3e-14. Such a
 * trial is accepted or rejected by its round-off. See `stepPredictsRoundOff`.
 */
const CHI_ROUND_OFF = 1e-12;

/**
 * Whether the damped step from here can only gain round-off, so that no trial
 * of this cycle is worth an evaluation (each is a whole pattern: 0.3 s on the
 * NOMAD example, where a fit run again at its minimum spent 23 of them).
 *
 * For the damped solution δ of (A + λD)δ = −g the predicted gain
 * −2gᵀδ − δᵀAδ is the most the model offers at this λ, and it only falls as λ
 * grows: if it is below the round-off now, it is for every later trial. That
 * reasoning needs the step to BE that solution, and both guards are part of
 * it:
 *
 *  - `limited`: a component was cut by a shift limit or a bound. A cut step is
 *    no solution of anything; its prediction can be negative where a smaller
 *    step (a larger λ, uncut) still descends. Stopping there ended fits that
 *    converge: a supercell child's modes from the kick, k from a nearby start.
 *  - a pending cap: a parameter numerically at zero is unlimited on a cycle's
 *    first trial and capped from the second (`zeroShiftCaps`), so a later
 *    trial is not this step with more damping.
 *
 * A negative prediction never counts: it says the step is wrong, not small.
 */
export function stepPredictsRoundOff(
  delta: readonly number[],
  jtj: Matrix,
  jtr: readonly number[],
  chi: number,
  limited: boolean,
  capPending: boolean,
): boolean {
  if (limited || capPending || !(chi > 0)) return false;
  let linear = 0;
  let quadratic = 0;
  for (let i = 0; i < delta.length; i++) {
    linear += jtr[i]! * delta[i]!;
    for (let j = 0; j < delta.length; j++) quadratic += delta[i]! * jtj[i]![j]! * delta[j]!;
  }
  const gain = -2 * linear - quadratic;
  return gain >= 0 && gain <= CHI_ROUND_OFF * chi;
}

function limitShift(delta: number, value: number, maxShift: number | undefined, atZero: boolean, zeroCap: number): number {
  let cap = atZero ? zeroCap : MAX_REL_SHIFT * Math.abs(value);
  // An explicit absolute cap (RefinementParameter.maxShift) applies on top,
  // including at value ≈ 0 where the relative cap is off.
  if (maxShift !== undefined) cap = cap > 0 ? Math.min(cap, maxShift) : maxShift;
  return cap > 0 && Math.abs(delta) > cap ? Math.sign(delta) * cap : delta;
}

/**
 * A free parameter is numerically at zero when its whole value moves the
 * weighted calculated pattern by no more than this fraction of the pattern's
 * norm, to first order: |p_j|·‖J_j‖ ≤ NUMERICALLY_ZERO·‖√w·y_calc‖. The model
 * is the same to a part per million without it. The measure has the units of
 * the pattern whatever the parameter's, so a scale factor of 1e-11 that
 * carries the whole pattern is not at zero, and a 1e-10 Å shift is.
 */
const NUMERICALLY_ZERO = 1e-6;

/**
 * Which free parameters are numerically at zero, and the cap the
 * step-rejection loop puts on each one's shift once a trial of the cycle has
 * been rejected (0: none).
 *
 * `limitShift` once took |value| as the scale of its cap unless the value was
 * exactly 0, where it set no limit and relied on the step-rejection loop.
 * Both ends failed on the PDF page's distortion modes (secondary-modes-refine,
 * 2026-11-20):
 *
 *  - a mode left at 1e-15 by round-off was not "at 0": it could grow sixfold
 *    per cycle at most, and the fit "converged" with it still at 1e-11;
 *  - a mode at exactly 0 beside an order parameter just kicked (0.01 Å) has a
 *    weak column (first order in the kick), which the unit-diagonal scaling
 *    turns into a shift of an ångström or more, far outside the range that
 *    column describes (about the kick itself). The damping tried (to 1.4e4)
 *    never brought it back in range, every trial went uphill, and the fit
 *    "stalled" at once.
 *
 * So "at 0" is `NUMERICALLY_ZERO`, and the loop now reaches these rows. The
 * first trial of a cycle is as before, every parameter at ~0 unlimited. Once
 * it is rejected, a non-linear parameter at ~0 is limited as its kind is:
 * `MAX_REL_SHIFT`× the r.m.s. magnitude of the free parameters of the same
 * kind (the same unit, the same sort of motion) that are not at zero, and a
 * third of the last cap on each trial after that, while the damping grows as
 * it always did. With no such parameter (every position at 0 in a first
 * cycle) there is no scale and no cap. A linear parameter needs none: the
 * model is exact in it at any step.
 */
function zeroShiftCaps(
  freeParams: readonly RefinementParameter[],
  freeValues: readonly number[],
  jtj: Matrix,
  patternNorm: number,
): { atZero: boolean[]; cap: number[] } {
  const atZero = freeValues.map((v, j) => Math.abs(v) * Math.sqrt(Math.max(jtj[j]![j]!, 0)) <= NUMERICALLY_ZERO * patternNorm);
  const kinds = new Map<ParameterKind, { sum: number; n: number }>();
  freeParams.forEach((p, j) => {
    if (atZero[j]!) return;
    const k = kinds.get(p.kind) ?? { sum: 0, n: 0 };
    k.sum += freeValues[j]! * freeValues[j]!;
    k.n++;
    kinds.set(p.kind, k);
  });
  const cap = freeParams.map((p, j) => {
    const k = kinds.get(p.kind);
    return atZero[j]! && k && !isLinear(p) ? MAX_REL_SHIFT * Math.sqrt(k.sum / k.n) : 0;
  });
  return { atZero, cap };
}

/**
 * Build the full id→value record from base params overlaid with free values,
 * with tie expressions resolved.
 *
 * Resolving matters for the RESULT: a tied parameter is not refined (its value
 * follows another's), and the residual already sees the resolved value —
 * every problem builder calls `resolveTies` before evaluating. Returning the
 * stale stored value instead would hand the caller a result that disagrees
 * with the fit it just ran: an equal-|M| moment amplitude, say, would keep the
 * magnitude it was seeded with while the reference amplitudes moved.
 *
 * A tie referencing a parameter outside this problem cannot be evaluated here;
 * the unresolved record is then returned rather than failing a finished
 * refinement (the builders that DO see the reference resolve it themselves).
 */
function valuesRecord(
  params: readonly RefinementParameter[],
  freeIds: readonly string[],
  freeValues: readonly number[],
): Record<string, number> {
  const rec: Record<string, number> = {};
  for (const p of params) rec[p.id] = p.value;
  for (let i = 0; i < freeIds.length; i++) rec[freeIds[i]!] = freeValues[i]!;
  if (!params.some((p) => p.expression)) return rec;
  try {
    return resolveTies(params, rec);
  } catch {
    return rec;
  }
}

function weightedResiduals(
  yObs: Float64Array,
  yCalc: Float64Array,
  weights: Float64Array,
): Float64Array {
  const r = new Float64Array(yObs.length);
  for (let i = 0; i < yObs.length; i++) {
    r[i] = Math.sqrt(weights[i]!) * (yObs[i]! - yCalc[i]!);
  }
  return r;
}

/**
 * Jacobian J_ij = ∂r_i/∂p_j of the weighted residual r = √w·(obs − calc); the
 * −√w factor is folded in so J carries the residual's sign.
 *
 * Linear parameters (scale, background — the model is affine in them) get an
 * exact column: since `calc(base + h) = calc(base) + h·∂calc/∂p` with no
 * higher-order terms, `(calc(base + h) − baseline)/h` is the true derivative for
 * *any* step `h`, with zero truncation error. It reuses the already-computed
 * baseline y_calc, costing one `calculate()` call instead of the two a central
 * difference needs. The step is sized to the parameter's own magnitude (floored
 * at 1) so the perturbed contribution stays well clear of the baseline — no
 * catastrophic cancellation whether the parameter sits at ~1e-11 (scale) or
 * ~1e4 (a background coefficient).
 *
 * Non-linear parameters use a central difference as before.
 */
interface JacobianColumnPlan {
  /** Column index in the Jacobian. */
  readonly j: number;
  readonly linear: boolean;
  readonly h: number;
  /** Index of the forward evaluation in the batch. */
  readonly forward: number;
  /** Index of the backward evaluation (central difference), −1 for linear. */
  readonly backward: number;
  /**
   * Closed-form ∂calc/∂p for this column (roadmap F1.1). When present the column
   * needs no evaluation batch — `forward`/`backward` are −1 and `assembleJacobian`
   * folds in the −√w factor directly.
   */
  readonly analytic?: Float64Array;
}

/**
 * The evaluation batch for one Jacobian: every column's perturbed value-set,
 * built exactly as the sequential loop used to (linear: one forward point with
 * h = max(1, |p|); non-linear: central difference with h = max(1e-6, |p|·1e-5)).
 * The sets are independent pure evaluations, so a driver may run them serially
 * or in parallel — the assembled Jacobian is identical either way.
 */
function jacobianPlan(
  problem: RefinementProblem,
  freeParams: readonly RefinementParameter[],
  freeValues: readonly number[],
  analytic: readonly (Float64Array | null)[] | undefined,
  steps?: RefinementOptions["differenceSteps"],
): { sets: Record<string, number>[]; plan: JacobianColumnPlan[] } {
  const freeIds = freeParams.map((p) => p.id);
  const sets: Record<string, number>[] = [];
  const plan: JacobianColumnPlan[] = [];
  // Ask the problem for closed-form columns up front (roadmap F1.1); each entry
  // is either an exact ∂calc/∂p (no evaluation batch needed) or null → finite
  // difference below. Providing analytic columns is purely additive: an unaware
  // problem leaves `analyticColumns` undefined and every column stays FD. The
  // parallel driver disables them unless its caller allows them, so column
  // work stays on the worker pool rather than the UI thread — see refineCore.
  //
  // The linear columns' sets come first in the batch, whatever the order of
  // the parameters: each is the point itself with one linear parameter moved,
  // so a problem that keeps its last evaluation's linear factorization (the
  // PDF problem's curve before its scale, workflow/pdf) answers it from the
  // point evaluated just before the batch, with no model sum. A central
  // difference evaluated first would have replaced that point. The sets are
  // independent evaluations, so the Jacobian is the same in any order.
  const linearAt = freeParams.map((p, j) => !analytic?.[j] && isLinear(p));
  for (let j = 0; j < freeValues.length; j++) {
    if (!linearAt[j]) continue;
    const base = freeValues[j]!;
    const h = Math.max(1, Math.abs(base));
    const forward = [...freeValues];
    forward[j] = base + h;
    plan.push({ j, linear: true, h, forward: sets.length, backward: -1 });
    sets.push(valuesRecord(problem.parameters, freeIds, forward));
  }
  for (let j = 0; j < freeValues.length; j++) {
    if (linearAt[j]) continue;
    const base = freeValues[j]!;
    const analyticCol = analytic?.[j];
    if (analyticCol) {
      plan.push({ j, linear: false, h: 0, forward: -1, backward: -1, analytic: analyticCol });
      continue;
    }
    // The caller's step for this kind (an evaluator in single precision), or the engine's own.
    const step = steps?.[freeParams[j]!.kind];
    const h = step ? Math.max(step.floor, Math.abs(base) * step.relative) : Math.max(1e-6, Math.abs(base) * 1e-5);
    const forward = [...freeValues];
    forward[j] = base + h;
    const backward = [...freeValues];
    backward[j] = base - h;
    plan.push({ j, linear: false, h, forward: sets.length, backward: sets.length + 1 });
    sets.push(valuesRecord(problem.parameters, freeIds, forward));
    sets.push(valuesRecord(problem.parameters, freeIds, backward));
  }
  return { sets, plan };
}

/**
 * Jacobian J_ij = ∂r_i/∂p_j of the weighted residual r = √w·(obs − calc); the
 * −√w factor is folded in so J carries the residual's sign.
 *
 * Linear parameters (scale, background — the model is affine in them) get an
 * exact column: since `calc(base + h) = calc(base) + h·∂calc/∂p` with no
 * higher-order terms, `(calc(base + h) − baseline)/h` is the true derivative for
 * *any* step `h`, with zero truncation error. It reuses the already-computed
 * baseline y_calc, costing one `calculate()` call instead of the two a central
 * difference needs. The step is sized to the parameter's own magnitude (floored
 * at 1) so the perturbed contribution stays well clear of the baseline — no
 * catastrophic cancellation whether the parameter sits at ~1e-11 (scale) or
 * ~1e4 (a background coefficient).
 *
 * Non-linear parameters use a central difference as before.
 */
function assembleJacobian(
  problem: RefinementProblem,
  plan: readonly JacobianColumnPlan[],
  n: number,
  baseline: Float64Array,
  results: readonly Float64Array[],
): Matrix {
  const m = problem.observations.length;
  const jac: Matrix = Array.from({ length: m }, () => new Array<number>(n).fill(0));
  const sqrtW = new Float64Array(m);
  for (let i = 0; i < m; i++) sqrtW[i] = Math.sqrt(problem.weights[i]!);

  for (const col of plan) {
    if (col.analytic) {
      // Closed-form ∂calc/∂p (roadmap F1.1); apply the same −√w residual factor
      // the finite-difference branches do, so analytic and FD columns are
      // interchangeable in the assembled Jacobian.
      const d = col.analytic;
      for (let i = 0; i < m; i++) jac[i]![col.j] = -sqrtW[i]! * d[i]!;
    } else if (col.linear) {
      const yF = results[col.forward]!;
      for (let i = 0; i < m; i++) {
        // r = √w·(obs − calc) ⇒ ∂r/∂p = −√w·∂calc/∂p.
        const dCalc = (yF[i]! - baseline[i]!) / col.h;
        jac[i]![col.j] = -sqrtW[i]! * dCalc;
      }
    } else {
      const yF = results[col.forward]!;
      const yB = results[col.backward]!;
      for (let i = 0; i < m; i++) {
        const dCalc = (yF[i]! - yB[i]!) / (2 * col.h);
        jac[i]![col.j] = -sqrtW[i]! * dCalc;
      }
    }
  }
  return jac;
}

/** JᵀJ and Jᵀr for the normal equations. */
function normalEquations(jac: Matrix, r: Float64Array): { jtj: Matrix; jtr: number[] } {
  const m = jac.length;
  const n = m > 0 ? jac[0]!.length : 0;
  const jtj: Matrix = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const jtr = new Array<number>(n).fill(0);

  for (let i = 0; i < m; i++) {
    const row = jac[i]!;
    const ri = r[i]!;
    for (let a = 0; a < n; a++) {
      const ja = row[a]!;
      jtr[a]! += ja * ri;
      for (let b = a; b < n; b++) {
        jtj[a]![b]! += ja * row[b]!;
      }
    }
  }
  // Symmetric fill.
  for (let a = 0; a < n; a++) {
    for (let b = 0; b < a; b++) {
      jtj[a]![b] = jtj[b]![a]!;
    }
  }
  return { jtj, jtr };
}

/**
 * Squared DEAD-COLUMN noise floors, one per Jacobian column (0 = exact column,
 * never dead). A parameter with no leverage at the current point (an exactly
 * stationary pseudo-symmetric direction — e.g. an atom whose pair distances
 * depend on a coordinate only quadratically at a special value) has a
 * central-difference column that is pure floating-point cancellation noise:
 * magnitude ~ eps·|√w·y|/(2h). Such a column must not be normalized up to a
 * unit diagonal by the preconditioner — the noise would become an O(1)
 * direction whose astronomically amplified (1/s_j) step poisons every LM
 * attempt and stalls the whole fit. Columns at the noise floor are instead
 * given the LARGEST scale (see `preconditionScales`), so they stay ~0 in the
 * scaled system and the SVD truncation drops them cleanly — reported via
 * `singularParameterIds`. Linear and analytic columns are exact by
 * construction and exempt: a legitimately tiny exact column (parameters many
 * orders apart in units) is precisely what the preconditioner exists to fix.
 * C = 100 absorbs rounding accumulation across the model sum (√N ulps) with a
 * safety margin — only columns within ~2 orders of the eps floor are killed,
 * where no real information survives in double precision anyway.
 */
function deadColumnFloors(
  plan: readonly JacobianColumnPlan[],
  n: number,
  baseline: Float64Array,
  weights: Float64Array,
): number[] {
  let wy = 0;
  for (let i = 0; i < baseline.length; i++) wy += weights[i]! * baseline[i]! * baseline[i]!;
  const wyNorm = Math.sqrt(wy);
  const EPS = 2.220446049250313e-16;
  const C = 100;
  const floors = new Array<number>(n).fill(0);
  for (const col of plan) {
    if (col.analytic || col.linear) continue; // exact columns are never dead
    const f = (C * EPS * wyNorm) / (2 * col.h);
    floors[col.j] = f * f;
  }
  return floors;
}

/**
 * Diagonal preconditioner scales s_j = √(JᵀJ_jj), plus an explicit per-column
 * deadness verdict. A column at or below its noise floor (see
 * `deadColumnFloors`) is DEAD: its scaled row/column and gradient entry are
 * zeroed outright by the callers, so its step component is exactly 0 and the
 * direction is reported singular — never solved. This is deliberate: relying
 * on the SVD cutoff alone fails when the largest diagonal is ITSELF dead
 * (e.g. every freed mode sitting at a stationary seed with no live scale
 * column) — normalizing noise by noise puts it at O(1) and the pre-guard
 * pathology returns. `maxDiag` is therefore the largest LIVE diagonal, and
 * deadness is carried out-of-band rather than smuggled through the scales.
 */
function preconditionScales(
  jtj: Matrix,
  floors?: readonly number[],
): { scales: number[]; dead: boolean[] } {
  const dead = jtj.map((row, j) => {
    const d = row[j]!;
    return !(d > (floors?.[j] ?? 0)) || !Number.isFinite(d);
  });
  let maxDiag = 0;
  for (let j = 0; j < jtj.length; j++) {
    const d = jtj[j]![j]!;
    if (!dead[j]! && d > maxDiag) maxDiag = d;
  }
  const scales = jtj.map((row, j) =>
    dead[j]! ? (maxDiag > 0 ? Math.sqrt(maxDiag) : 1) : Math.sqrt(row[j]!),
  );
  return { scales, dead };
}

function normalizedPseudoInverse(
  jtj: Matrix,
  rcond: number,
  floors?: readonly number[],
): { covarianceBase: Matrix; diagnostics: SymmetricPseudoInverseResult } {
  const { scales: scale, dead } = preconditionScales(jtj, floors);
  // Dead rows/columns are zeroed, not just down-scaled: their singular values
  // are exactly 0, so the pseudo-inverse drops them and their variance is 0
  // (esd 0), even when EVERY column is dead and no live scale reference exists.
  const normalized = jtj.map((row, i) =>
    row.map((v, j) => (dead[i]! || dead[j]! ? 0 : v / (scale[i]! * scale[j]!))),
  );
  const raw = pseudoInverseSymmetric(normalized, rcond);
  const deadIdx = dead.flatMap((isDead, j) => (isDead ? [j] : []));
  const diagnostics: SymmetricPseudoInverseResult = {
    ...raw,
    droppedIndices: [...new Set([...raw.droppedIndices, ...deadIdx])],
    zeroCount: Math.max(raw.zeroCount, deadIdx.length),
  };
  const covarianceBase = diagnostics.inverse.map((row, i) =>
    row.map((v, j) => v / (scale[i]! * scale[j]!)),
  );
  return { covarianceBase, diagnostics };
}

/**
 * Weighted residual below which a fit counts as exact. No measurement is
 * precise to a part per million, so such a fit is to noise-free (simulated)
 * data: its residual, and every esd scaled from it, is round-off.
 */
const EXACT_FIT_RWP = 1e-6;

/**
 * The largest shift/esd the Gauss–Newton step still predicts at which a fit
 * with no downhill step is at its minimum: the remaining distance is a
 * hundredth of an esd, far below any shift the fit could report, and the χ²
 * it would gain is round-off, which is why no trial step lowered it.
 */
export const AT_MINIMUM_SHIFT_OVER_ESD = 0.01;

/**
 * The status when no downhill step exists. A zero gradient is a minimum; so
 * is an exact fit (its χ² at the round-off floor, where no step can lower
 * it), a fit whose last accepted step moved nothing by more than the
 * shift tolerance in esds, and a fit where the undamped (Gauss–Newton) step
 * predicts no shift above AT_MINIMUM_SHIFT_OVER_ESD: a refinement run again
 * at its minimum (full-refinement, 2026-11-07: "stalled" with every shift 0,
 * GoF 0.97, and its stages taken off the record). Only with shifts still
 * large and χ² refusing to fall is it a stall. (macOS arm64 reached χ²
 * 1.2e-21 on the polar-origin fit and found no step below it: "stalled",
 * where Linux's round-off had let the relative-χ² test fire first.)
 */
export function noDescentStatus(at: {
  readonly gradNorm: number;
  readonly chi: number;
  /** The data's weighted R, when the data are not all zero. */
  readonly rWeighted?: number;
  readonly lastShiftOverEsd?: number;
  readonly shiftTolerance?: number;
  /** The largest shift/esd of the undamped step from where the fit stands: how far the minimum still is. */
  readonly remainingShiftOverEsd?: number;
}): "converged" | "stalled" {
  if (at.gradNorm < 1e-6 * (1 + at.chi)) return "converged";
  if (at.rWeighted !== undefined && at.rWeighted < EXACT_FIT_RWP) return "converged";
  if (at.lastShiftOverEsd !== undefined && at.shiftTolerance !== undefined && at.lastShiftOverEsd < at.shiftTolerance) return "converged";
  if (at.remainingShiftOverEsd !== undefined && at.remainingShiftOverEsd <= AT_MINIMUM_SHIFT_OVER_ESD) return "converged";
  return "stalled";
}

/**
 * Weighted residual at which an exact fit stops: far below EXACT_FIT_RWP, so
 * the values are those of the minimum to many digits, and far above the
 * round-off floor (~1e-16), so every platform reaches it.
 */
const EXACT_FIT_STOP_RWP = 1e-12;

/** esd_j = √(C_jj · χ²_red); 0 for a dropped (dead or singular) direction. */
function esdsFrom(covarianceBase: Matrix, reducedChi: number): number[] {
  return covarianceBase.map((row, j) => {
    const variance = row[j]! * reducedChi;
    return variance > 0 ? Math.sqrt(variance) : 0;
  });
}

/**
 * Largest shift/esd of a step, max_j |Δp_j| / σ_j — the crystallographic
 * convergence measure (settled when below ~0.1). Dividing by the esd, not by
 * |p_j|, keeps it meaningful for parameters that refine near zero, such as
 * atom-position offsets. A parameter with esd 0 (a dropped direction, already
 * reported in `singularParameterIds`) has no scale to compare against and is
 * skipped. `index` is −1 when no parameter qualifies.
 */
function maxShiftOverEsd(step: readonly number[], esd: readonly number[]): { value: number; index: number } {
  let value = 0;
  let index = -1;
  for (let j = 0; j < step.length; j++) {
    const s = esd[j]!;
    if (!(s > 0)) continue;
    const ratio = Math.abs(step[j]!) / s;
    if (ratio > value) {
      value = ratio;
      index = j;
    }
  }
  return { value, index };
}

function highCorrelations(
  covariance: Matrix,
  normal: Matrix,
  ids: readonly string[],
  threshold: number,
  maxPairs: number,
) {
  const pairs: RefinementCorrelation[] = [];
  for (let i = 0; i < covariance.length; i++) {
    const vi = covariance[i]![i]!;
    if (!(vi > 0)) continue;
    for (let j = i + 1; j < covariance.length; j++) {
      const vj = covariance[j]![j]!;
      if (!(vj > 0)) continue;
      const coefficient = covariance[i]![j]! / Math.sqrt(vi * vj);
      if (Number.isFinite(coefficient) && Math.abs(coefficient) >= threshold) {
        const nn = normal[i]![i]! * normal[j]![j]!;
        const conditional = nn > 0 ? -normal[i]![j]! / Math.sqrt(nn) : NaN;
        pairs.push({ parameterIdA: ids[i]!, parameterIdB: ids[j]!, coefficient, ...(Number.isFinite(conditional) ? { conditional } : {}) });
      }
    }
  }
  return pairs.sort((a, b) => Math.abs(b.coefficient) - Math.abs(a.coefficient)).slice(0, maxPairs);
}

/**
 * The calculated data points at a result's parameters, by result object. Kept
 * beside the result and never on it: a result is saved in project files,
 * validated against a schema and compared whole in tests, and the curve is
 * neither a part of the fit's record nor small.
 */
const resultYCalc = new WeakMap<RefinementResult, Float64Array>();

/**
 * Record `yCalc` as the calculated data points at `result`'s parameters, and
 * return `result`. `refineCore` records every result it returns; a caller
 * that hands on a COPY of a result for the same point (across a worker
 * boundary, or rebuilt by a driver) carries the curve over with this.
 */
export function recordResultYCalc(result: RefinementResult, yCalc: Float64Array): RefinementResult {
  resultYCalc.set(result, yCalc);
  return result;
}

/**
 * The calculated data points (restraint rows left out) the refinement that
 * returned `result` ended on: `problem.calculate(result.parameters)`, bit for
 * bit, without evaluating it. Undefined for a result this module did not
 * return and nobody recorded (one read from a project file, a copy): the
 * caller then evaluates the model.
 */
export function yCalcOfResult(result: RefinementResult): Float64Array | undefined {
  return resultYCalc.get(result);
}

/** The analytic columns at the free values, asked of the driver (refineCore's "remote" mode). */
export interface AnalyticRequest {
  readonly analytic: { readonly freeParams: readonly RefinementParameter[]; readonly freeValues: readonly number[] };
}

/** What the core yields: a batch of value-sets to evaluate, or an analytic-columns request. */
type CoreRequest = Record<string, number>[] | AnalyticRequest;

/** `problem` with the weights of the curve at its parameters' values: for a reader that takes no steps, or holds the weights while it does (a sampler). */
export function weightedAtStart(problem: RefinementProblem): RefinementProblem {
  if (!problem.weightsAt) return problem;
  const { weightsAt, misfitAt: _ofCurves, ...fixed } = problem;
  return { ...fixed, weights: weightsAt(problem.calculate(Object.fromEntries(problem.parameters.map((p) => [p.id, p.value])))) };
}

/**
 * The Levenberg–Marquardt core as a sans-io generator: it yields batches of
 * value-sets to evaluate and receives their `calculate` results, so the SAME
 * algorithm runs under the synchronous driver (`refine`) or the parallel one
 * (`refineParallel`) — a driver only decides WHERE evaluations happen, never
 * what happens next. Evaluations are pure, so any faithful driver produces a
 * bit-identical trajectory. A driver whose evaluation throws hands the error
 * back with `throw()`, at the batch it came from: the core decides whether the
 * point it asked for may fail (a trial step outside the model's domain). In
 * the remote mode it also yields `AnalyticRequest`s, answered with the
 * analytic columns.
 */
function* refineCore(
  given: RefinementProblem,
  options: Partial<RefinementOptions> = {},
  // Whether this driver may consult the problem's closed-form columns (roadmap
  // F1.1) — a statement about WHERE the generator runs, not about the numerics:
  // an analytic column is computed inline on the thread driving the generator.
  // The serial `refine` always passes true (it runs in a worker in the browser,
  // in-process in node/MCP). `refineParallel` passes it only when the caller
  // declares its driver thread can afford the work (`analyticOnDriver`), since
  // in the browser that thread is the UI thread — cheap for the fused PDF pass
  // (one traversal yields every column), ruinous for the powder template (one
  // pattern synthesis per column). Either way analytic is also gated behind
  // `options.analyticDerivatives` (default off), so both drivers stay
  // finite-difference and bit-identical out of the box.
  //
  // "remote": the driver's evaluator computes them (one that splits every
  // evaluation across its workers): the core yields an `AnalyticRequest` and
  // receives the columns, which must be exactly `problem.analyticColumns`'.
  allowAnalytic: boolean | "remote" = false,
): Generator<CoreRequest, RefinementResult, Float64Array[] | readonly (Float64Array | null)[]> {
  // The problem at the weights in force: the data's own, or those of a curve (`weightsAt`).
  let problem = given;
  const opts = { ...DEFAULT_OPTIONS, ...options };
  const useAnalytic = allowAnalytic !== false && (opts.analyticDerivatives ?? false);
  // The analytic columns at a point: inline, or asked of the driver.
  function* analyticAt(freeValuesNow: readonly number[]): Generator<CoreRequest, readonly (Float64Array | null)[] | undefined, Float64Array[] | readonly (Float64Array | null)[]> {
    if (!useAnalytic || !problem.analyticColumns) return undefined;
    if (allowAnalytic === "remote") return (yield { analytic: { freeParams, freeValues: freeValuesNow } }) as readonly (Float64Array | null)[];
    return problem.analyticColumns(freeParams, freeValuesNow);
  }
  // A tied row is not free, whatever its `fixed` flag (constraints.ts `refines`).
  const freeParams = problem.parameters.filter(refines);
  const freeIds = freeParams.map((p) => p.id);
  const n = freeParams.length;

  const history: RefinementIteration[] = [];
  let freeValues = freeParams.map((p) => p.value);
  let lambda = opts.lambda ?? 1e-3;
  let maxLambda = lambda;
  // Per-parameter shift Δp of the most recent accepted step, measured against
  // the esds for the reported shift/esd diagnostic and the opt-in shift-based
  // convergence test.
  let lastStep: number[] | undefined;
  // Degrees of freedom use the number of *contributing* observations (positive
  // weight), not the raw array length — masked/excluded points must not inflate
  // N, or the reduced χ² and every ESD derived from it come out optimistic.
  let nUsed = 0;
  for (let i = 0; i < problem.weights.length; i++) if (problem.weights[i]! > 0) nUsed++;
  const dof = Math.max(nUsed - n, 1);

  // Agreement factors over the data alone, not the restraint rows after it.
  const dataLength = problem.dataLength ?? problem.observations.length;
  const dataAgreement = (yCalc: Float64Array, nParams: number): AgreementFactors =>
    computeAgreementFactors(problem.observations.subarray(0, dataLength), yCalc.subarray(0, dataLength), problem.weights.subarray(0, dataLength), nParams);
  // Σ w·y_obs² over the data: zero when the observations are all zero (a residual
  // posed as the observable), where Rw reads 0 and says nothing about the fit.
  const dataScaleNow = (): number => {
    let sum = 0;
    for (let i = 0; i < dataLength; i++) sum += problem.weights[i]! * problem.observations[i]! ** 2;
    return sum;
  };
  let dataScale = dataScaleNow();
  const withChi = (yCalc: Float64Array): { yCalc: Float64Array; chi: number } => ({
    yCalc,
    chi: chiSquared(problem.observations, yCalc, problem.weights),
  });
  /** What the fit minimised, at the curve it ends on, where its χ² has that curve's own weights. */
  const minimised = (yCalc: Float64Array): Pick<RefinementResult, "minimised"> => (given.misfitAt ? { minimised: { misfit: given.misfitAt(yCalc), dof } } : {});
  /** The point `at`, scored by the weights of its own curve from here on. */
  const reweighted = (at: { yCalc: Float64Array; chi: number }): { yCalc: Float64Array; chi: number } => {
    if (!given.weightsAt) return at;
    problem = { ...given, weights: given.weightsAt(at.yCalc) };
    dataScale = dataScaleNow();
    return withChi(at.yCalc);
  };

  if (n === 0) {
    const { yCalc, chi } = reweighted(withChi(((yield [valuesRecord(problem.parameters, freeIds, freeValues)]) as Float64Array[])[0]!));
    const agreement = dataAgreement(yCalc, 0);
    return recordResultYCalc({
      status: "converged",
      parameters: valuesRecord(problem.parameters, [], []),
      esd: {},
      agreement,
      history: [{ iteration: 0, chiSquared: chi, agreement }],
      ...minimised(yCalc),
      message: "No free parameters; evaluated current model.",
    }, yCalc.slice(0, dataLength));
  }

  let current = reweighted(withChi(((yield [valuesRecord(problem.parameters, freeIds, freeValues)]) as Float64Array[])[0]!));
  let status: RefinementStatus = "maxIterations";
  const solveDropped = new Set<string>();
  let maxSolveZeroCount = 0;
  let maxSolveConditionNumber = 0;
  // Trial steps that left the model's domain (ModelDomainError), and the first one's reason.
  let outsideDomain = 0;
  let outsideDomainReason = "";
  // No step was ever accepted, and the fit stood at its minimum: the values are those it started from.
  let atMinimumUnchanged = false;
  // The normal matrix and dead-column floors of the last cycle's Jacobian,
  // while the fit still stands at the point they were computed at (null once a
  // step is accepted). A fit that ends with no step accepted takes its
  // covariance from them: the Jacobian there is the one the cycle evaluated.
  let currentPointJacobian: { readonly jtj: Matrix; readonly floors: number[] } | null = null;
  // The accepted cycles that moved an atom farther than the problem's warning limit (RefinementProblem.atomMove).
  const largeAtomMoves: LargeAtomMove[] = [];

  for (let iter = 0; iter < opts.maxIterations; iter++) {
    if (iter > 0) current = reweighted(current);
    const chiBefore = current.chi;
    const r = weightedResiduals(problem.observations, current.yCalc, problem.weights);
    const { sets, plan } = jacobianPlan(problem, freeParams, freeValues, yield* analyticAt(freeValues), opts.differenceSteps);
    const jac = assembleJacobian(problem, plan, n, current.yCalc, (yield sets) as Float64Array[]);
    const { jtj, jtr } = normalEquations(jac, r);

    // Gradient norm ‖Jᵀr‖: near zero means we sit at a (local) minimum.
    const gradNorm = Math.sqrt(jtr.reduce((acc, v) => acc + v * v, 0));

    // Diagonal preconditioning: rescale so JᵀJ has a unit diagonal before the
    // solve. This keeps the normal matrix well-conditioned even when parameters
    // span many orders of magnitude (scale ~1e-11, cell ~10, B ~1, xyz ~0.1),
    // which is the main cause of stalls/divergence. s_j = sqrt(JᵀJ_jj), with
    // the dead-column guard (see `deadColumnFloors`/`preconditionScales`):
    // zero-leverage FD columns are zeroed out of the scaled system and the
    // gradient — their step component is exactly 0 (never a noise-amplified
    // garbage shift, even when EVERY free column is dead) — and reported via
    // `singularParameterIds`.
    const floors = deadColumnFloors(plan, n, current.yCalc, problem.weights);
    currentPointJacobian = { jtj, floors };
    const { scales: sc, dead } = preconditionScales(jtj, floors);
    const A: Matrix = jtj.map((row, i) =>
      row.map((v, j) => (dead[i]! || dead[j]! ? 0 : v / (sc[i]! * sc[j]!))),
    );
    const b = jtr.map((g, i) => (dead[i]! ? 0 : g / sc[i]!));
    for (let j = 0; j < n; j++) {
      if (dead[j]!) {
        const id = freeIds[j];
        if (id !== undefined) solveDropped.add(id);
      }
    }

    // The parameters numerically at zero, and their caps once a trial is rejected (zeroShiftCaps).
    let patternNorm = 0;
    for (let i = 0; i < current.yCalc.length; i++) patternNorm += problem.weights[i]! * current.yCalc[i]! * current.yCalc[i]!;
    const zero = zeroShiftCaps(freeParams, freeValues, jtj, Math.sqrt(patternNorm));

    // LM damping on the (unit-diagonal) scaled system; retry with larger λ.
    // Solve (D·JᵀJ·D + λI)·y = −D·Jᵀr with a truncated pseudo-inverse, then
    // unscale Δp_j = y_j / s_j. The truncation removes near-null directions
    // instead of letting a singular Hessian inject huge shifts. One
    // eigen-decomposition serves every λ tried: A + λI has A's eigenvectors.
    const solveDamped = shiftedPseudoInverseSolver(A, opts.svdTolerance ?? 1e-6);
    const minusB = b.map((v) => -v);
    let stepAccepted = false;
    for (let attempt = 0; attempt < 15 && !stepAccepted; attempt++) {
      maxLambda = Math.max(maxLambda, lambda);
      const { x: y, diagnostics: solveDiagnostics } = solveDamped(lambda, minusB);
      maxSolveZeroCount = Math.max(maxSolveZeroCount, solveDiagnostics.zeroCount);
      maxSolveConditionNumber = Math.max(maxSolveConditionNumber, solveDiagnostics.conditionNumber);
      for (const dropped of solveDiagnostics.droppedIndices) {
        const id = freeIds[dropped];
        if (id !== undefined) solveDropped.add(id);
      }

      const delta = y.map((yj, j) => limitShift(yj / sc[j]!, freeValues[j]!, freeParams[j]!.maxShift, zero.atZero[j]!, attempt === 0 ? 0 : zero.cap[j]! / 3 ** (attempt - 1)));
      if (delta.some((d) => !Number.isFinite(d))) {
        lambda *= 10;
        maxLambda = Math.max(maxLambda, lambda);
        continue;
      }

      const trial = freeValues.map((v, j) => clamp(v + delta[j]!, freeParams[j]!));
      const limited = delta.some((d, j) => d !== y[j]! / sc[j]! || trial[j] !== freeValues[j]! + d);
      // Nothing to gain but round-off: no trial, and the status below is decided as when every trial is rejected.
      if (stepPredictsRoundOff(delta, jtj, jtr, current.chi, limited, zero.cap.some((c) => c > 0))) break;
      let trialEval: { yCalc: Float64Array; chi: number } | null = null;
      try {
        trialEval = withChi(((yield [valuesRecord(problem.parameters, freeIds, trial)]) as Float64Array[])[0]!);
      } catch (e) {
        // A point where the model has no pattern (a free cell length driven
        // below 0): the step is too long, not the refinement wrong. Any other
        // error is a fault, and ends the refinement.
        if (!(e instanceof ModelDomainError)) throw e;
        if (outsideDomain++ === 0) outsideDomainReason = e.message;
      }

      // Reject a point outside the model's domain and non-finite objectives
      // (overflow/NaN) as well as uphill steps.
      if (trialEval && Number.isFinite(trialEval.chi) && trialEval.chi < current.chi) {
        // The step actually taken, after clamping, against the pre-step values.
        lastStep = trial.map((v, j) => v - freeValues[j]!);
        if (problem.atomMove) {
          // A reading of the step just accepted, never a condition on it: one that fails records nothing.
          try {
            const moved = problem.atomMove(valuesRecord(problem.parameters, freeIds, freeValues), valuesRecord(problem.parameters, freeIds, trial));
            if (moved) largeAtomMoves.push({ cycle: iter + 1, ...moved });
          } catch {
            // The fit goes on as it would without the reading.
          }
        }
        freeValues = trial;
        current = trialEval;
        currentPointJacobian = null;
        lambda = Math.max(lambda / 3, 1e-12);
        stepAccepted = true;
      } else {
        lambda *= 3;
        maxLambda = Math.max(maxLambda, lambda);
      }
    }

    const agreement = dataAgreement(current.yCalc, n);
    history.push({ iteration: iter + 1, chiSquared: current.chi, agreement });
    opts.onIteration?.(current.yCalc, agreement);

    if (!stepAccepted) {
      const shiftTolerance = opts.shiftTolerance ?? 0;
      const stepEsds = esdsFrom(normalizedPseudoInverse(jtj, opts.svdTolerance ?? 1e-6, floors).covarianceBase, current.chi / dof);
      const lastShiftOverEsd = shiftTolerance > 0 && lastStep ? maxShiftOverEsd(lastStep, stepEsds).value : undefined;
      // The undamped step from here, against the same esds: how far the minimum still is.
      const remaining = solveDamped(0, minusB).x.map((yj, j) => (dead[j]! ? 0 : yj / sc[j]!));
      const remainingShiftOverEsd = remaining.every(Number.isFinite) ? maxShiftOverEsd(remaining, stepEsds).value : undefined;
      status = noDescentStatus({
        gradNorm,
        chi: current.chi,
        ...(dataScale > 0 && agreement.rWeighted !== undefined ? { rWeighted: agreement.rWeighted } : {}),
        ...(lastShiftOverEsd !== undefined ? { lastShiftOverEsd, shiftTolerance } : {}),
        ...(remainingShiftOverEsd !== undefined ? { remainingShiftOverEsd } : {}),
      });
      atMinimumUnchanged = status === "converged" && lastStep === undefined;
      break;
    }
    // An exact fit (noise-free, simulated data) is converged: past it χ² and
    // every shift are round-off, which differs between platforms (summation
    // order, libm), so the relative-χ² and shift/esd tests below could pass on
    // one machine and run to maxIterations on another.
    if (dataScale > 0 && agreement.rWeighted !== undefined && agreement.rWeighted < EXACT_FIT_STOP_RWP) {
      status = "converged";
      break;
    }
    if (history.length >= 2) {
      // Against the χ² this cycle started from, at the same weights: the last cycle's own where the weights are the data's.
      const rel = Math.abs(chiBefore - current.chi) / Math.max(chiBefore, 1e-30);
      if (rel < opts.convergenceTolerance) {
        status = "converged";
        break;
      }
    }
    // Dual convergence: also stop when the parameters have effectively stopped
    // moving, even if χ² is still creeping down a shallow valley (the classic
    // correlated-parameter case). Disabled when shiftTolerance is 0. The esds
    // are this iteration's, by the same recipe as the final ones below: the
    // normal matrix the step was solved from, scaled by the post-step χ²_red.
    const shiftTol = opts.shiftTolerance ?? 0;
    if (shiftTol > 0 && lastStep) {
      const { covarianceBase: stepCovariance } = normalizedPseudoInverse(jtj, opts.svdTolerance ?? 1e-6, floors);
      if (maxShiftOverEsd(lastStep, esdsFrom(stepCovariance, current.chi / dof)).value < shiftTol) {
        status = "converged";
        break;
      }
    }
  }

  // Covariance & esds from a normalized pseudo-inverse of the final Hessian,
  // scaled by reduced χ² (GoF²). Normalization plus SVD truncation follows the
  // robust crystallographic least-squares pattern used by GSAS-II: keep stable
  // directions, drop near-null ones, and report the troublemakers.
  const esd: Record<string, number> = {};
  // A cycle that accepted no step stands on the curve its weights are of.
  if (!currentPointJacobian) current = reweighted(current);
  const reducedChi = current.chi / dof;
  const finalResiduals = weightedResiduals(problem.observations, current.yCalc, problem.weights);
  // The Jacobian at the final point. When the last cycle accepted no step the
  // fit still stands where that cycle's Jacobian was evaluated: the same
  // values, the same baseline, the same evaluations. Evaluating it again
  // would return the same normal matrix and floors, at the cost of a whole
  // Jacobian (a fit run again at its minimum is little else).
  let finalJtj: Matrix;
  let finalFloors: number[];
  const standing: { readonly jtj: Matrix; readonly floors: number[] } | null = currentPointJacobian;
  if (standing) {
    finalJtj = standing.jtj;
    finalFloors = standing.floors;
  } else {
    const { sets: finalSets, plan: finalPlan } = jacobianPlan(problem, freeParams, freeValues, yield* analyticAt(freeValues), opts.differenceSteps);
    const finalJacobian = assembleJacobian(problem, finalPlan, n, current.yCalc, (yield finalSets) as Float64Array[]);
    finalJtj = normalEquations(finalJacobian, finalResiduals).jtj;
    finalFloors = deadColumnFloors(finalPlan, n, current.yCalc, problem.weights);
  }
  const { covarianceBase, diagnostics: covDiagnostics } = normalizedPseudoInverse(
    finalJtj,
    opts.svdTolerance ?? 1e-6,
    finalFloors,
  );
  const esds = esdsFrom(covarianceBase, reducedChi);
  // The esds with the uncertainty of named held parameters included (`esdWith`): a second covariance, over
  // the refined parameters and those, at this same point. No step is taken in it; the refined parameters'
  // esds are read off its diagonal. A direction it drops means the data cannot separate the held rows from
  // the refined ones, and the esds stay those of the refined parameters alone.
  let esdIncludes: string[] | undefined;
  let esdWithFailed: string | undefined;
  const heldWith = (opts.esdWith ?? []).length === 0 ? [] : problem.parameters.filter((p) => p.fixed && !p.expression && opts.esdWith!.includes(p.id));
  if (heldWith.length > 0) {
    const withParams = [...freeParams, ...heldWith];
    const withValues = [...freeValues, ...heldWith.map((p) => p.value)];
    const { sets: withSets, plan: withPlan } = jacobianPlan(problem, withParams, withValues, undefined, opts.differenceSteps);
    const withJacobian = assembleJacobian(problem, withPlan, withParams.length, current.yCalc, (yield withSets) as Float64Array[]);
    const { jtj: withJtj } = normalEquations(withJacobian, finalResiduals);
    const withCovariance = normalizedPseudoInverse(withJtj, opts.svdTolerance ?? 1e-6, deadColumnFloors(withPlan, withParams.length, current.yCalc, problem.weights));
    if (withCovariance.diagnostics.zeroCount === 0) {
      const withEsds = esdsFrom(withCovariance.covarianceBase, current.chi / Math.max(nUsed - withParams.length, 1));
      for (let j = 0; j < n; j++) esds[j] = withEsds[j]!;
      esdIncludes = heldWith.map((p) => p.id);
    } else {
      const dropped = [...new Set(withCovariance.diagnostics.droppedIndices.map((i) => withParams[i]?.id).filter((id): id is string => id !== undefined))];
      esdWithFailed = `the data do not determine ${dropped.length > 0 ? dropped.join(", ") : "a combination of the held and the refined parameters"} together: the esds are those of the refined parameters alone`;
    }
  }
  for (let j = 0; j < n; j++) esd[freeIds[j]!] = esds[j]!;
  const combinationEsd: Record<string, number> = {};
  for (const c of problem.combinations ?? []) {
    const terms = c.terms.map((t) => ({ j: freeIds.indexOf(t.id), c: t.coefficient }));
    if (terms.length === 0 || terms.some((t) => t.j < 0)) continue;
    let variance = 0;
    for (const a of terms) for (const b of terms) variance += a.c * b.c * covarianceBase[a.j]![b.j]!;
    variance *= reducedChi;
    if (variance > 0) combinationEsd[c.id] = Math.sqrt(variance);
  }
  // A row that follows several free ones ("= c ± f·sum(a, b, …)": a shared site's
  // last occupancy, one minus the others'), directly or through other tied rows:
  // its esd from the full covariance, as a named combination's, by the row's id.
  // A fixed reference adds nothing.
  for (const [id, terms] of tieDependence(problem.parameters).of) {
    if (!terms) continue;
    const row = problem.parameters.find((p) => p.id === id)!;
    if (terms.length < 2 && parseTie(row.expression!).kind !== "sum") continue;
    const js = terms.map((t) => ({ j: freeIds.indexOf(t.id), c: t.factor })).filter((t) => t.j >= 0);
    if (js.length === 0) continue;
    // One factor for all of them (a sum of untied rows): taken out of the sum.
    const common = js.every((t) => t.c === js[0]!.c) ? js[0]!.c : null;
    let variance = 0;
    for (const a of js) for (const b of js) variance += common !== null ? covarianceBase[a.j]![b.j]! : a.c * b.c * covarianceBase[a.j]![b.j]!;
    variance *= common !== null ? common * common * reducedChi : reducedChi;
    if (variance > 0) combinationEsd[id] = Math.sqrt(variance);
  }
  const agreement: AgreementFactors = dataAgreement(current.yCalc, n);
  // The last accepted step against the esds reported with it — unless the fit
  // is exact, where both are round-off and their ratio means nothing.
  const exactFit = agreement.rWeighted !== undefined && agreement.rWeighted < EXACT_FIT_RWP;
  const lastShift = lastStep && !exactFit ? maxShiftOverEsd(lastStep, esds) : { value: 0, index: -1 };
  const singularParameterIds = Array.from(new Set([
    ...covDiagnostics.droppedIndices.map((i) => freeIds[i]).filter((id): id is string => id !== undefined),
    ...solveDropped,
  ]));
  const nullDirections = covDiagnostics.droppedVectors.map((v) =>
    Object.fromEntries(v.flatMap((c, j) => (Math.abs(c) >= 1e-9 ? [[freeIds[j]!, c] as const] : []))),
  );
  const diagnostics = {
    svdZeroCount: Math.max(covDiagnostics.zeroCount, maxSolveZeroCount),
    singularParameterIds,
    ...(nullDirections.length > 0 ? { nullDirections } : {}),
    conditionNumber: Math.max(covDiagnostics.conditionNumber, maxSolveConditionNumber),
    ...(() => {
      const threshold = opts.correlationThreshold ?? 0.95;
      const max = opts.maxReportedCorrelations ?? 12;
      const all = highCorrelations(covarianceBase, finalJtj, freeIds, Math.min(threshold, CORRELATION_REPORTED), Number.POSITIVE_INFINITY);
      const moderate = all.filter((c) => Math.abs(c.coefficient) < threshold).slice(0, max);
      return { highCorrelations: all.filter((c) => Math.abs(c.coefficient) >= threshold).slice(0, max), ...(moderate.length > 0 ? { moderateCorrelations: moderate } : {}) };
    })(),
    maxLambda,
    atBounds: boundActiveParameters(freeParams, freeValues),
    maxShiftOverEsd: lastShift.value,
    ...(lastShift.index >= 0 ? { maxShiftParameterId: freeIds[lastShift.index]! } : {}),
    ...(esdIncludes ? { esdIncludes } : {}),
    ...(esdWithFailed ? { esdWithFailed } : {}),
    ...(largeAtomMoves.length > 0 ? { largeAtomMoves } : {}),
  };

  const finalValues = valuesRecord(problem.parameters, freeIds, freeValues);

  return recordResultYCalc({
    status,
    parameters: finalValues,
    esd,
    ...(Object.keys(combinationEsd).length > 0 ? { combinationEsd } : {}),
    agreement,
    history,
    ...minimised(current.yCalc),
    diagnostics,
    message: `${status} after ${history.length} iteration(s)${atMinimumUnchanged ? ", no change: already at the minimum" : ""}${
      diagnostics.svdZeroCount > 0 ? `; SVD dropped ${diagnostics.svdZeroCount} near-null direction(s)` : ""
    }${outsideDomain > 0 ? `; ${outsideDomain} trial step(s) rejected outside the model's domain (${outsideDomainReason})` : ""}`,
  }, current.yCalc.slice(0, dataLength));
}

/** Synchronous driver: every yielded batch is evaluated serially in-process. */
export function refine(
  problem: RefinementProblem,
  options: Partial<RefinementOptions> = {},
): RefinementResult {
  // Serial driver runs in-thread (a worker in the browser, inline in node/MCP),
  // so it may use analytic columns when the caller opts in via options.
  const gen = refineCore(problem, options, true);
  let step = gen.next();
  while (!step.done) {
    const request = step.value;
    if (!Array.isArray(request)) throw new Error("the serial driver computes analytic columns inline");
    let results: Float64Array[];
    try {
      results = request.map((values) => problem.calculate(values));
    } catch (e) {
      step = gen.throw(e);
      continue;
    }
    step = gen.next(results);
  }
  return step.value;
}

/**
 * Evaluates batches of value-sets, e.g. on a pool of Web Workers each holding a
 * replica of the problem. Results must be ordered like the input sets and be
 * exactly what `problem.calculate` would return — replicas are pure functions
 * of the same problem definition, so this holds by construction.
 */
export interface BatchEvaluator {
  evaluate(sets: readonly Record<string, number>[]): Promise<Float64Array[]>;
  /**
   * True when the evaluator splits each evaluation across its workers (each
   * holding part of the problem, none the whole): `refineParallel` then hands
   * it the single evaluations too, and asks it for the analytic columns
   * (`analyticColumns`), so the driver thread holds and computes nothing
   * heavy. Its results must be exactly `problem.calculate`'s and
   * `problem.analyticColumns`'.
   */
  readonly splitsEvaluations?: boolean;
  /** The problem's analytic columns at the free values, computed by the evaluator (with `splitsEvaluations`). */
  analyticColumns?(freeParams: readonly RefinementParameter[], freeValues: readonly number[]): Promise<(Float64Array | null)[]>;
}

/**
 * What the driver thread may take on itself, beyond the single evaluations it
 * already runs. Only the caller knows where its driver runs, so only the caller
 * can answer this.
 */
export interface ParallelDriverCapabilities {
  /**
   * The driver thread may compute the problem's analytic Jacobian columns
   * inline (still subject to `options.analyticDerivatives`). Pass true when the
   * driver is NOT a UI thread (node/MCP), or when the problem's analytic pass is
   * cheap enough to belong there — the PDF problem's fused pass yields G(r) and
   * every requested column in ONE traversal, so it costs about one extra
   * `calculate` per iteration while removing 2×N finite-difference evaluations
   * from the pool. Leave it false for the powder template, whose columns cost a
   * full pattern synthesis EACH.
   */
  readonly analyticOnDriver?: boolean;
}

/**
 * Parallel driver: multi-evaluation batches (the Jacobian columns — the bulk
 * of every iteration's cost) go to the evaluator; single evaluations
 * (baseline, trial steps — inherently sequential) run in-process where the
 * problem's geometry cache stays warm. Identical trajectory to `refine` for
 * any faithful evaluator (and for the same `analyticDerivatives` setting),
 * enforced by engineParallel.test.ts.
 */
export async function refineParallel(
  problem: RefinementProblem,
  options: Partial<RefinementOptions>,
  evaluator: BatchEvaluator,
  driver: ParallelDriverCapabilities = {},
): Promise<RefinementResult> {
  // Analytic columns are computed on THIS thread, so they need the caller's
  // permission as well as the numerical opt-in; without it every column's
  // evaluation stays on the worker pool. An evaluator that splits every
  // evaluation computes them itself, and the single evaluations as well.
  const split = evaluator.splitsEvaluations === true && typeof evaluator.analyticColumns === "function";
  const gen = refineCore(problem, options, split ? "remote" : driver.analyticOnDriver ?? false);
  let step = gen.next();
  while (!step.done) {
    const request = step.value;
    if (!Array.isArray(request)) {
      const { freeParams, freeValues } = request.analytic;
      step = gen.next(await evaluator.analyticColumns!(freeParams, freeValues));
      continue;
    }
    let results: Float64Array[];
    try {
      results = request.length === 1 && !split
        ? [problem.calculate(request[0]!)]
        : await evaluator.evaluate(request);
    } catch (e) {
      step = gen.throw(e);
      continue;
    }
    step = gen.next(results);
  }
  return step.value;
}
