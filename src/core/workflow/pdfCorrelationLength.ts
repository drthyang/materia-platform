/**
 * The correlation length ξ of a local distortion, read from the misfit of an
 * average-structure fit to G(r).
 *
 * Fit the AVERAGE model over the whole window, then slide a fixed-width box
 * across r (the boxcar plan of `pdfBoxcar.ts`) and integrate |G_obs − G_calc|
 * inside each box. Where the local structure departs from the average one the
 * average model misfits, so the box integral is large at low r and falls to a
 * floor (noise and the model's own limits) once r passes the distortion's
 * correlation length. The box integrals are fitted with
 *
 *     y(r_b) = a·exp(−r_b/ξ) + bk
 *
 * against the box centre r_b. Unweighted least squares, a ≥ 0 and bk ≥ 0 —
 * the method of the owner's CoFeSn study (JACS, Supporting Information; its
 * script `corr_length.py`), which gives ξ = 26.27 Å on the 100 K fit; the test
 * reproduces that number.
 *
 * Nothing here refines the structure: the residual is the page's current fit.
 *
 * Box integral: Σ|ΔG|·Δr over the box's grid points (Å⁻¹ for G in Å⁻²), so
 * it does not depend on the grid spacing. The JACS script summed the points
 * without Δr; on a uniform grid that only rescales a and bk, and ξ is the same.
 *
 * Box centre: the mean r of the points in the box, as the script took it. On a
 * uniform grid it is the window's centre.
 *
 * Error bars: the data's own σ(G) (a dG column, or σ propagated from S(Q)),
 * summed over the box and enlarged for the points' correlation —
 *
 *     σ_box = Δr·√(Σσ_i²)·√(N/N_ind),  N_ind = min(N, w·Qmax/π)
 *
 * with N points in a box of width w and N_ind its independent points (the
 * Nyquist count: G(r) points are correlated over about π/Qmax). It treats the
 * N points as N_ind independent blocks over which the misfit keeps its sign,
 * so |ΔG| moves with the noise one for one. The bars carry the data's noise
 * only, not the model's misfit, and the fit stays unweighted (the paper's
 * method): they show which boxes the noise could move, not the fit's weights.
 *
 * The signal check: the misfit's size also falls with r because the signal
 * does — the Q_damp envelope exp(−(Q_damp·r)²/2) and the peak broadening damp
 * all of G(r), the misfit with it. So each box also integrates |G_obs| over the
 * same points, the same decay is fitted to those (ξ_signal), and the estimate
 * warns when the misfit's ξ is not clearly shorter, (ξ_signal − ξ)/σ < 2 with
 * σ the two esds in quadrature: ξ may then measure the fading signal rather
 * than a local structure. (On the owner's CoFeSn 100 K fit, ξ_signal ≈ 30 Å
 * against the misfit's 26 Å, and the misfit relative to the signal does not
 * fall with r.)
 *
 * The instrument's envelope: with the fit's Q_damp known, E(r) =
 * exp(−(Q_damp·r)²/2) goes inside the fitted model,
 *
 *     y_b = ⟨E(r)·(a·exp(−r/ξ) + c)⟩_b + bk,
 *
 * ⟨·⟩_b the mean over box b's grid points (E changes across a box at high r).
 * The data carry the instrument's damping and the model applies it, so a
 * structural misfit carries it too; the noise does not. So a·exp(−r/ξ) is the
 * local departure, c the average model's own misfit (both damped by E), and bk
 * the noise floor (not damped). Dividing the misfit by E instead would blow
 * the noise up as 1/E at high r. ξ is then the decay beyond the instrument's:
 * a misfit that is a fixed share of the damped signal at every r gives a = 0,
 * no correlation length, where the plain decay reads E's own fall (a 1/e
 * length near √2/Q_damp over a wide range) as ξ. a, c and bk are in the box
 * integral's units, as a and bk are in the plain form. Peak broadening
 * (Qbroad, δ1, δ2) also damps the misfit with r and is not in E: the signal
 * check, fitted with the same envelope, is what reads it.
 */

import type { PdfPattern } from "@/core/diffraction/types";
import { invertMatrix } from "@/core/math/linalg";
import type { RefinementParameter } from "@/core/refinement/types";
import { boxcarPlanIssue, boxcarWindows, type BoxcarWindow, type XiMethod } from "@/core/workflow/pdfBoxcar";

/** The fewest boxes an estimate is made from: three fitted numbers and one degree of freedom. */
export const XI_MIN_BOXES = 4;

/** The fewest boxes with the instrument's envelope in the model: four fitted numbers (a, ξ, c, bk) and one degree of freedom. */
export const XI_MIN_BOXES_ENVELOPE = 5;

/** The ξ estimate's default box step (Å): half the default 5 Å box, as the CoFeSn study used. */
export const XI_DEFAULT_STEP = 2.5;

/** The ξ view's step on a boxcar plan: its own, else the default. */
export function xiStepOf(plan: { readonly xiStep?: number }): number {
  return plan.xiStep ?? XI_DEFAULT_STEP;
}

/** How the ξ view reads ξ on a boxcar plan: its own choice, else the two-phase fit (pdfTwoPhaseXi.ts). */
export function xiMethodOf(plan: { readonly xiMethod?: XiMethod }): XiMethod {
  return plan.xiMethod ?? "twoPhase";
}

/** One box's integrated misfit. */
export interface DiffBox {
  /** The window (Å), inclusive. */
  readonly min: number;
  readonly max: number;
  /** r_b: the mean r of the grid points inside the window (Å). */
  readonly center: number;
  /** Grid points inside the window. */
  readonly points: number;
  /** ∫|G_obs − G_calc| dr over the window (Å⁻¹ for G in Å⁻²). */
  readonly integral: number;
  /** No calculated G(r) anywhere in the box: the model was not computed there (outside the fit window). */
  readonly noModel: boolean;
  /** The integral's standard uncertainty from the data's σ(G) (the module's formula); absent without σ. */
  readonly esd?: number;
  /** ∫|G_obs| dr over the same points (Å⁻¹): the data's own amplitude, for the signal check. */
  readonly signal: number;
}

/** y = a·exp(−r/ξ) + bk fitted to the box integrals, or with the instrument's envelope ⟨E(r)·(a·exp(−r/ξ) + c)⟩_b + bk. */
export interface ExpDecayFit {
  /** a: the decaying part's value at r = 0 (the paper's form), before the envelope when there is one. */
  readonly amplitude: number;
  /** ξ (Å). */
  readonly xi: number;
  /** bk: the floor the misfit falls to — with the envelope, the noise floor only (the noise is not damped). */
  readonly floor: number;
  /** Esds from the curvature, scaled by the residual variance (scipy's
   *  curve_fit with absolute_sigma=False — what the JACS script reported).
   *  With the envelope, a number held at its bound of 0 has none (NaN). */
  readonly esd: { readonly amplitude: number; readonly xi: number; readonly floor: number };
  /** Σ (y − fit)² over the boxes, and the degrees of freedom (boxes − the fitted numbers). */
  readonly rss: number;
  readonly dof: number;
  /** The instrument's envelope inside the model: its Q_damp (Å⁻¹) and c, the average model's own misfit, which the envelope damps with the decaying part. Absent for the plain decay. */
  readonly envelope?: { readonly qdamp: number; readonly damped: number; readonly dampedEsd: number };
}

export interface CorrelationLengthEstimate {
  /** The boxes, ascending in r. */
  readonly boxes: readonly DiffBox[];
  /** The fit, or null when no ξ can be read (then `issue` says why). */
  readonly fit: ExpDecayFit | null;
  readonly issue: string | null;
  /** How far to trust the ξ the fit gives, one plain line each. */
  readonly warnings: readonly string[];
  /** The plan the boxes came from. */
  readonly width: number;
  readonly step: number;
  readonly range: { readonly min: number; readonly max: number };
  /** What the boxes' error bars are, or why there are none: one line for a caption. */
  readonly errorBars: string;
  /** The same decay fitted to each box's ∫|G_obs| dr: how fast the data's own amplitude falls. Null when it gives no fit. */
  readonly signal: { readonly xi: number; readonly esd: number } | null;
  /** The model's value for each box, as fitted (aligned with `boxes`); null without a fit. */
  readonly fitted: readonly number[] | null;
  /**
   * The instrument's envelope: its Q_damp when it is inside the fitted model,
   * else null; `alone`, the plain decay fitted to the envelope by itself on
   * these boxes (the ξ the instrument alone would read as, when it gives one);
   * and one line for a caption.
   */
  readonly envelope: { readonly qdamp: number | null; readonly alone: number | null; readonly line: string };
  /** With the envelope in the model: the plain decay a·exp(−r_b/ξ) + bk fitted to the same boxes, for comparison. Null otherwise, or when it gives no fit. */
  readonly plain: { readonly xi: number; readonly esd: number } | null;
}

/** A fitted curve: the observed and calculated G(r) on one grid, and the data's σ(G) when known. */
export interface ResidualCurve {
  readonly x: ArrayLike<number>;
  readonly yObs: ArrayLike<number>;
  readonly yCalc: ArrayLike<number>;
  /** σ of each G_obs, aligned with `x`; a point without one is undefined or NaN. */
  readonly sigma?: ArrayLike<number | undefined>;
}

/**
 * The plan an estimate is made on: the boxes, the data's Qmax (Å⁻¹) for the
 * error bars, and the fit's Q_damp (Å⁻¹): above 0, the instrument's envelope
 * goes inside the fitted model.
 */
export interface XiEstimatePlan {
  readonly range: { readonly min: number; readonly max: number };
  readonly width: number;
  readonly step: number;
  readonly qmax?: number;
  readonly qdamp?: number;
}

/** A fit's Q_damp row, as {@link correlationLengthOfFit} takes it: its value, and whether the fit refines it. Absent without one. */
export function qdampRowOf(params: readonly RefinementParameter[]): { readonly value: number; readonly free: boolean } | undefined {
  const p = params.find((q) => q.kind === "qdamp");
  return p ? { value: p.value, free: !p.fixed } : undefined;
}

/** A fit's Q_broad row, as {@link correlationLengthOfFit} takes it: its value, and whether the fit refines it. Absent without one. */
export function qbroadRowOf(params: readonly RefinementParameter[]): { readonly value: number; readonly free: boolean } | undefined {
  const p = params.find((q) => q.kind === "qbroad");
  return p ? { value: p.value, free: !p.fixed } : undefined;
}

/**
 * The cautions for an instrument term the fit refines against the sample,
 * one line each, for the reading that reads ξ. A Q_damp refined on the sample
 * can take up a crystallite size, and a Q_broad a microstrain (both stand in
 * for the instrument's resolution only when a standard calibrates them), and
 * with them part of what ξ is meant to read:
 * - the misfit decay: Q_damp the decay itself; Q_broad part of the distortion
 *   whose misfit it reads;
 * - the two-phase fit: Q_damp part of the fading the crossover reads; Q_broad
 *   part of a strain distortion, which then drops out of G_loc − G_avg, since
 *   both models take the average fit's Q_broad.
 * `qdamp` counts only above 0 (Q_damp 0 is no envelope); `qbroad` whenever it
 * is free.
 */
export function freeInstrumentCautions(
  reading: XiMethod,
  rows: { readonly qdamp?: { readonly value: number; readonly free: boolean }; readonly qbroad?: { readonly value: number; readonly free: boolean } },
): string[] {
  const hold = "Hold it at a standard's calibration (Ni, Si) and refine again before reading ξ.";
  const qdampFree = rows.qdamp !== undefined && rows.qdamp.free && Number.isFinite(rows.qdamp.value) && rows.qdamp.value > 0;
  const qbroadFree = rows.qbroad !== undefined && rows.qbroad.free;
  return [
    ...(qdampFree
      ? [reading === "misfit"
          ? `Q_damp is free in this fit, refined against this sample: it can take up the very decay ξ measures. ${hold}`
          : `Q_damp is free in this fit, refined against this sample: it can take up a crystallite size, or part of the fading the crossover reads. ${hold}`]
      : []),
    ...(qbroadFree
      ? [reading === "misfit"
          ? `Q_broad is free in this fit, refined against this sample: it can take up a microstrain, and with it part of the local distortion whose misfit ξ reads. ${hold}`
          : `Q_broad is free in this fit, refined against this sample: it can take up a microstrain, and with it part of a local strain distortion, which then drops out of G_loc − G_avg. ${hold}`]
      : []),
  ];
}

/**
 * The instrument's Q-resolution envelope at r, as the forward model applies it:
 *
 *     E(r) = exp(−(Q_damp·r)²/2),   1 for Q_damp ≤ 0
 *
 * Symbols → code: Q_damp `qdamp` (Å⁻¹); r `r` (Å). Dimensionless.
 * Reference: Farrow et al., J. Phys.: Condens. Matter 19 (2007) 335219.
 * A copy of the envelope in pdf/forwardModel.ts `computeUnscaledGofR`, which
 * lists the others (docs/EQUATIONS.md §16).
 */
export function qdampEnvelope(qdamp: number, r: number): number {
  return qdamp > 0 ? Math.exp(-0.5 * (r * qdamp) * (r * qdamp)) : 1;
}

const EDGE = 1e-6;

/**
 * Each window's ∫|G_obs − G_calc| dr, its error bar and its signal:
 *
 *     y_b = Δr·Σ_{i∈b} |G_obs,i − G_calc,i|        s_b = Δr·Σ_{i∈b} |G_obs,i|
 *     σ_b = Δr·√(Σ_{i∈b} σ_i²)·√(N_b/N_ind,b),     N_ind,b = max(1, min(N_b, w·Qmax/π))
 *
 * Symbols → code: y_b `integral`, s_b `signal`, σ_b `esd` (Å⁻¹ for G in Å⁻²);
 * Δr `dr` (Å); G_obs, G_calc `curve.yObs`, `curve.yCalc` (Å⁻²); σ_i
 * `curve.sigma` (Å⁻²); N_b `count`; N_ind,b `independent`; w the window's
 * width (Å); Qmax `qmax` (Å⁻¹). Reference: the module header (the CoFeSn
 * study's method). Δr is the median spacing of the curve's grid (a PDF grid
 * is uniform; the median ignores a stray duplicate).
 * With σ on every point of every box, each box also gets its `esd` (the
 * module's formula; `qmax` sets the independent points, and without it the
 * points count as independent). A box with any point lacking σ leaves every
 * box without one: bars on some boxes only would read as a pattern in r.
 */
export function diffBoxes(curve: ResidualCurve, windows: readonly BoxcarWindow[], qmax?: number): DiffBox[] {
  const n = curve.x.length;
  const dr = medianSpacing(curve.x);
  const sigma = curve.sigma && curve.sigma.length === n ? curve.sigma : null;
  const boxes = windows.map((w) => {
    let sum = 0;
    let signal = 0;
    let rSum = 0;
    let count = 0;
    let modelled = false;
    let var2 = 0;
    let allSigma = sigma !== null;
    for (let i = 0; i < n; i++) {
      const r = curve.x[i]!;
      if (r < w.min - EDGE || r > w.max + EDGE) continue;
      sum += Math.abs(curve.yObs[i]! - curve.yCalc[i]!);
      signal += Math.abs(curve.yObs[i]!);
      rSum += r;
      count++;
      if (curve.yCalc[i] !== 0) modelled = true;
      if (allSigma) {
        const s = sigma![i];
        if (s !== undefined && Number.isFinite(s) && s > 0) var2 += s * s;
        else allSigma = false;
      }
    }
    const independent = qmax !== undefined && Number.isFinite(qmax) && qmax > 0 ? Math.max(1, Math.min(count, ((w.max - w.min) * qmax) / Math.PI)) : count;
    const esd = allSigma && count > 0 ? dr * Math.sqrt(var2) * Math.sqrt(count / independent) : undefined;
    return { min: w.min, max: w.max, center: count ? rSum / count : w.center, points: count, integral: sum * dr, signal: signal * dr, noModel: count > 0 && !modelled, ...(esd !== undefined ? { esd } : {}) };
  });
  return boxes.every((b) => b.esd !== undefined) ? boxes : boxes.map(({ esd: _esd, ...b }) => b);
}

/** Each window's grid points r (Å), as {@link diffBoxes} takes them: what a box's mean of the envelope runs over. */
export function boxGrids(curve: { readonly x: ArrayLike<number> }, windows: readonly BoxcarWindow[]): Float64Array[] {
  return windows.map((w) => {
    const r: number[] = [];
    for (let i = 0; i < curve.x.length; i++) {
      const v = curve.x[i]!;
      if (v >= w.min - EDGE && v <= w.max + EDGE) r.push(v);
    }
    return Float64Array.from(r);
  });
}

/** The caption for the boxes' error bars: what they are, or why there are none. */
function errorBarsLine(boxes: readonly DiffBox[], plan: XiEstimatePlan): string {
  if (boxes.length === 0 || boxes.some((b) => b.esd === undefined)) {
    return "No error bars: the G(r) carries no σ for every point of the range (a dG column, or S(Q) errors to propagate).";
  }
  const q = plan.qmax;
  if (q === undefined || !Number.isFinite(q) || !(q > 0)) {
    return "Error bars: the data's σ(G) summed over each box as if its points were independent — no Qmax is known to say how correlated they are, so the bars understate the noise. They carry the data's noise only, not the model's misfit; the fit is unweighted.";
  }
  const nInd = (plan.width * q) / Math.PI;
  return `Error bars: the data's σ(G) summed over each box and enlarged for correlated points (about ${Math.round(nInd)} independent points per ${fmt(plan.width)} Å box at Qmax ${fmt(q)} Å⁻¹). They carry the data's noise only, not the model's misfit; the fit is unweighted.`;
}

function medianSpacing(x: ArrayLike<number>): number {
  const d: number[] = [];
  for (let i = 1; i < x.length; i++) {
    const s = x[i]! - x[i - 1]!;
    if (s > 0) d.push(s);
  }
  if (d.length === 0) return 1;
  d.sort((a, b) => a - b);
  return d[Math.floor(d.length / 2)]!;
}

/**
 * The best (a', bk) ≥ 0 for y ≈ a'·e + bk at one ξ, where e is the decay
 * measured from the first box (a = a'·exp(x0/ξ)): the unconstrained solution
 * when it is feasible, else the best one with a' or bk on its bound.
 */
function linearPart(y: readonly number[], e: readonly number[]): { a: number; c: number; rss: number } {
  const n = y.length;
  let see = 0, se = 0, sy = 0, sey = 0;
  for (let i = 0; i < n; i++) {
    see += e[i]! * e[i]!;
    se += e[i]!;
    sy += y[i]!;
    sey += e[i]! * y[i]!;
  }
  const rssOf = (a: number, c: number): number => {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const d = y[i]! - a * e[i]! - c;
      s += d * d;
    }
    return s;
  };
  const det = see * n - se * se;
  const candidates: { a: number; c: number }[] = [];
  if (Math.abs(det) > 1e-300 * Math.max(1, see * n)) {
    const a = (sey * n - se * sy) / det;
    const c = (see * sy - se * sey) / det;
    if (a >= 0 && c >= 0) return { a, c, rss: rssOf(a, c) };
  }
  candidates.push({ a: 0, c: Math.max(0, sy / n) });
  candidates.push({ a: see > 0 ? Math.max(0, sey / see) : 0, c: 0 });
  let best = { a: 0, c: 0, rss: Infinity };
  for (const k of candidates) {
    const rss = rssOf(k.a, k.c);
    if (rss < best.rss) best = { ...k, rss };
  }
  return best;
}

/**
 * Least-squares y = a·exp(−x/ξ) + bk with a, bk ≥ 0, unweighted:
 *
 *     y_b ≈ a·exp(−r_b/ξ) + bk
 *
 * Symbols → code: r_b `x` (box centres, Å); y_b `y` (box integrals, Å⁻¹);
 * a `amplitude`, bk `floor` (y's unit); ξ `xi` (Å). Esds from the Jacobian of
 * (a, ξ, bk) scaled by rss/(N − 3) (scipy's curve_fit, absolute_sigma=False).
 * Reference: the owner's CoFeSn study (JACS, Supporting Information; its
 * script `corr_length.py`). For a fixed ξ the model
 * is linear in (a, bk), so ξ is found by a one-dimensional search of the
 * profiled residual (a log grid, then golden section) — no starting values to
 * pick, no local minimum of a three-parameter search to land in.
 *
 * Returns null with a reason when no ξ can be read: too few boxes, a misfit
 * that does not fall with r, or a decay too short or too long for the boxes.
 */
export function fitExpDecay(x: readonly number[], y: readonly number[]): { fit: ExpDecayFit; edge: null } | { fit: null; edge: DecayEdge } {
  const n = x.length;
  if (n < XI_MIN_BOXES) return { fit: null, edge: "few" };
  const x0 = Math.min(...x);
  const profile = (t: number): { a: number; c: number; rss: number } => {
    const xi = Math.exp(t);
    return linearPart(y, x.map((v) => Math.exp(-(v - x0) / xi)));
  };
  const search = searchLogXi(x, profile);
  if (search.t === null) return { fit: null, edge: search.edge };
  const t = search.t;
  const xi = Math.exp(t);
  const lin = profile(t);
  if (!(lin.a > 0)) return { fit: null, edge: "flat" };
  const amplitude = lin.a * Math.exp(x0 / xi);
  // a at r = 0 is an extrapolation from the first box: a ξ far below r0 overflows it.
  if (!Number.isFinite(amplitude)) return { fit: null, edge: "short" };
  const floor = lin.c;
  // Covariance from the Jacobian of (a, ξ, bk), scaled by the residual variance.
  // a·exp(−r/ξ) is formed from the first box (a'·exp(−(r − r0)/ξ)) so it never under- or overflows.
  const J = x.map((v) => {
    const decay = lin.a * Math.exp(-(v - x0) / xi);
    return [Math.exp(-v / xi), (decay * v) / (xi * xi), 1];
  });
  const JtJ = [0, 1, 2].map((i) => [0, 1, 2].map((j) => J.reduce((s, row) => s + row[i]! * row[j]!, 0)));
  const dof = n - 3;
  const s2 = dof > 0 ? lin.rss / dof : NaN;
  let esd = { amplitude: NaN, xi: NaN, floor: NaN };
  try {
    const cov = invertMatrix(JtJ);
    const sd = (i: number): number => Math.sqrt(Math.max(0, cov[i]![i]! * s2));
    esd = { amplitude: sd(0), xi: sd(1), floor: sd(2) };
  } catch {
    // A singular curvature leaves the esds unknown; the value still stands.
  }
  return { fit: { amplitude, xi, floor, esd, rss: lin.rss, dof }, edge: null };
}

/** Why a decay gives no ξ: too few boxes, a misfit that does not fall, a decay inside the first step, or one longer than the range. */
type DecayEdge = "few" | "flat" | "short" | "long";

/**
 * The ln ξ that minimises a profiled residual: `profile(t)` solves the linear
 * parts at ξ = eᵗ and gives the decaying amplitude and the residual. A log grid
 * from a fiftieth of the closest box centres to a hundred times their span,
 * then golden section between the best node's neighbours.
 */
function searchLogXi(x: readonly number[], profile: (t: number) => { readonly a: number; readonly rss: number }): { t: number; edge: null } | { t: null; edge: DecayEdge } {
  const x0 = Math.min(...x);
  const span = Math.max(...x) - x0;
  const gaps = x.slice(1).map((v, i) => Math.abs(v - x[i]!)).filter((d) => d > 0);
  const minGap = gaps.length ? Math.min(...gaps) : span;
  if (!(span > 0)) return { t: null, edge: "few" };
  // ξ well below a box step decays inside the first box; far above the span it
  // is a straight line. Both ends are searched, and a minimum on either is refused.
  const lo = Math.log(minGap / 50);
  const hi = Math.log(span * 100);
  const N = 400;
  let bestK = 0;
  let bestRss = Infinity;
  for (let k = 0; k <= N; k++) {
    const r = profile(lo + ((hi - lo) * k) / N).rss;
    if (r < bestRss) {
      bestRss = r;
      bestK = k;
    }
  }
  // No decaying part at the best ξ means none at any: a misfit that is level or
  // rises with r (the profile is then flat in ξ, and its first node "wins").
  if (!(profile(lo + ((hi - lo) * bestK) / N).a > 0)) return { t: null, edge: "flat" };
  if (bestK === 0) return { t: null, edge: "short" };
  if (bestK === N) return { t: null, edge: "long" };
  // Golden section between the grid neighbours of the best node.
  let a = lo + ((hi - lo) * (bestK - 1)) / N;
  let b = lo + ((hi - lo) * (bestK + 1)) / N;
  const g = (Math.sqrt(5) - 1) / 2;
  let c1 = b - g * (b - a);
  let c2 = a + g * (b - a);
  let f1 = profile(c1).rss;
  let f2 = profile(c2).rss;
  for (let it = 0; it < 200 && b - a > 1e-12; it++) {
    if (f1 < f2) {
      b = c2; c2 = c1; f2 = f1; c1 = b - g * (b - a); f1 = profile(c1).rss;
    } else {
      a = c1; c1 = c2; f1 = f2; c2 = a + g * (b - a); f2 = profile(c2).rss;
    }
  }
  return { t: (a + b) / 2, edge: null };
}

/**
 * min ‖Σ_k p_k·cols[k] − y‖² over p ≥ 0, exactly: the optimum is the
 * unconstrained solution on some subset of the columns that comes out
 * non-negative, so every subset is tried (three columns: seven of them).
 * A subset whose columns are (nearly) dependent is skipped; a smaller one
 * covers it. Fewer columns are tried first, and more win only by lowering the
 * residual past rounding (10⁻¹² of Σy²): on data a smaller set fits exactly,
 * a column that only trades rounding error keeps its 0.
 */
function nonNegativeLsq(y: readonly number[], cols: readonly (readonly number[])[]): { p: number[]; rss: number } {
  const k = cols.length;
  const rssOf = (p: readonly number[]): number => {
    let s = 0;
    for (let i = 0; i < y.length; i++) {
      let m = 0;
      for (let j = 0; j < k; j++) m += p[j]! * cols[j]![i]!;
      s += (y[i]! - m) ** 2;
    }
    return s;
  };
  const total = rssOf(new Array<number>(k).fill(0));
  const tol = 1e-12 * total;
  let best = { p: new Array<number>(k).fill(0), rss: total };
  const bits = (mask: number): number => Array.from({ length: k }, (_, j) => (mask >> j) & 1).reduce((s, v) => s + v, 0);
  const masks = Array.from({ length: (1 << k) - 1 }, (_, i) => i + 1).sort((a, b) => bits(a) - bits(b) || a - b);
  for (const mask of masks) {
    const idx = Array.from({ length: k }, (_, j) => j).filter((j) => mask & (1 << j));
    const sol = solveNormal(y, idx.map((j) => cols[j]!));
    if (!sol || sol.some((v) => !(v >= 0))) continue;
    const p = new Array<number>(k).fill(0);
    idx.forEach((j, m) => (p[j] = sol[m]!));
    const rss = rssOf(p);
    if (rss < best.rss - tol) best = { p, rss };
  }
  return best;
}

/** The least-squares coefficients of y on the columns (normal equations, scaled to a unit diagonal), or null when the columns are (nearly) dependent. */
function solveNormal(y: readonly number[], cols: readonly (readonly number[])[]): number[] | null {
  const m = cols.length;
  const norm = cols.map((c) => Math.sqrt(c.reduce((s, v) => s + v * v, 0)));
  if (norm.some((v) => !(v > 0) || !Number.isFinite(v))) return null;
  const A = cols.map((ci, i) => [...cols.map((cj, j) => ci.reduce((s, v, t) => s + v * cj[t]!, 0) / (norm[i]! * norm[j]!)), ci.reduce((s, v, t) => s + v * y[t]!, 0) / norm[i]!]);
  for (let c = 0; c < m; c++) {
    let p = c;
    for (let r = c + 1; r < m; r++) if (Math.abs(A[r]![c]!) > Math.abs(A[p]![c]!)) p = r;
    if (Math.abs(A[p]![c]!) < 1e-10) return null;
    [A[c], A[p]] = [A[p]!, A[c]!];
    for (let r = 0; r < m; r++) {
      if (r === c) continue;
      const f = A[r]![c]! / A[c]![c]!;
      for (let k = c; k <= m; k++) A[r]![k]! -= f * A[c]![k]!;
    }
  }
  return A.map((row, i) => row[m]! / row[i]! / norm[i]!);
}

/**
 * Least-squares y_b = ⟨E(r)·(a·exp(−r/ξ) + c)⟩_b + bk with a, c, bk ≥ 0,
 * E(r) = exp(−(Q_damp·r)²/2) and ⟨·⟩_b the mean over box b's grid points
 * (`grids`, aligned with the box centres `x`). For a fixed ξ the model is
 * linear in (a, c, bk), so ξ is searched as {@link fitExpDecay} searches it.
 * The esds come from the Jacobian of the numbers off their bound of 0, scaled
 * by rss/(N − 4).
 *
 * Symbols → code: r_b `x` (Å); y_b `y` (Å⁻¹); the box's grid points r `grids`
 * (Å); Q_damp `qdamp` (Å⁻¹); E(r) {@link qdampEnvelope}; a `amplitude`,
 * c `envelope.damped`, bk `floor` (y's unit); ξ `xi` (Å).
 * Reference: the plain decay's ({@link fitExpDecay}); E(r) as the forward
 * model applies it (Farrow et al., J. Phys.: Condens. Matter 19 (2007)
 * 335219). The envelope inside the fit is MATERIA's own (the module header).
 */
export function fitEnvelopedDecay(x: readonly number[], y: readonly number[], grids: readonly ArrayLike<number>[], qdamp: number): { fit: ExpDecayFit; edge: null } | { fit: null; edge: DecayEdge } {
  const n = x.length;
  if (n < XI_MIN_BOXES_ENVELOPE || grids.length !== n || grids.some((g) => g.length === 0)) return { fit: null, edge: "few" };
  // exp(−r/ξ) is formed from the smallest r of any box, so no term overflows at a short ξ.
  let r0 = Infinity;
  for (const g of grids) for (let i = 0; i < g.length; i++) r0 = Math.min(r0, g[i]!);
  const env = grids.map((g) => Float64Array.from(g, (r) => qdampEnvelope(qdamp, r)));
  const dist = grids.map((g) => Float64Array.from(g, (r) => r - r0));
  const damped = env.map((e) => e.reduce((s, v) => s + v, 0) / e.length);
  const ones = x.map(() => 1);
  // A box on a uniform grid (a PDF's) steps e^(−(r − r0)/ξ) by one factor per
  // point: one exp per box rather than per point, at every ξ the search tries.
  const uniform = grids.map((g) => {
    if (g.length < 2) return null;
    const h = (g[g.length - 1]! - g[0]!) / (g.length - 1);
    for (let i = 1; i < g.length; i++) if (Math.abs(g[i]! - g[i - 1]! - h) > 1e-9) return null;
    return h;
  });
  // ⟨E·e^(−(r − r0)/ξ)⟩_b, and with withR its r-weighted twin (for ∂/∂ξ).
  const decayMeans = (xi: number, withR = false): number[] =>
    env.map((e, b) => {
      const d = dist[b]!;
      const g = grids[b]!;
      const h = uniform[b];
      let s = 0;
      if (h != null) {
        const q = Math.exp(-h / xi);
        let w = Math.exp(-d[0]! / xi);
        for (let i = 0; i < e.length; i++, w *= q) s += e[i]! * w * (withR ? g[i]! : 1);
      } else {
        for (let i = 0; i < e.length; i++) s += e[i]! * Math.exp(-d[i]! / xi) * (withR ? g[i]! : 1);
      }
      return s / e.length;
    });
  const solve = (xi: number): { p: number[]; rss: number } => nonNegativeLsq(y, [decayMeans(xi), damped, ones]);
  const search = searchLogXi(x, (t) => {
    const s = solve(Math.exp(t));
    return { a: s.p[0]!, rss: s.rss };
  });
  if (search.t === null) return { fit: null, edge: search.edge };
  const xi = Math.exp(search.t);
  const lin = solve(xi);
  const [aShift, c, floor] = lin.p as [number, number, number];
  if (!(aShift > 0)) return { fit: null, edge: "flat" };
  const amplitude = aShift * Math.exp(r0 / xi);
  if (!Number.isFinite(amplitude)) return { fit: null, edge: "short" };
  // Jacobian of (a, ξ) and of c and bk where they are off their bound; columns
  // scaled to a unit diagonal before the inversion (a, ξ, c, bk differ in size).
  const shift = Math.exp(-r0 / xi);
  const cols: { key: "amplitude" | "xi" | "damped" | "floor"; v: number[] }[] = [
    { key: "amplitude", v: decayMeans(xi).map((m) => m * shift) },
    { key: "xi", v: decayMeans(xi, true).map((m) => (aShift * m) / (xi * xi)) },
    ...(c > 0 ? [{ key: "damped" as const, v: damped }] : []),
    ...(floor > 0 ? [{ key: "floor" as const, v: ones }] : []),
  ];
  const dof = n - 4;
  const s2 = dof > 0 ? lin.rss / dof : NaN;
  const sd: Record<"amplitude" | "xi" | "damped" | "floor", number> = { amplitude: NaN, xi: NaN, damped: NaN, floor: NaN };
  const scale = cols.map((col) => Math.sqrt(col.v.reduce((s, v) => s + v * v, 0)));
  if (scale.every((s) => s > 0 && Number.isFinite(s))) {
    try {
      const JtJ = cols.map((ci, i) => cols.map((cj, j) => ci.v.reduce((s, v, t) => s + v * cj.v[t]!, 0) / (scale[i]! * scale[j]!)));
      const cov = invertMatrix(JtJ);
      cols.forEach((col, i) => (sd[col.key] = Math.sqrt(Math.max(0, (cov[i]![i]! * s2) / (scale[i]! * scale[i]!)))));
    } catch {
      // A singular curvature leaves the esds unknown; the values still stand.
    }
  }
  return {
    fit: { amplitude, xi, floor, esd: { amplitude: sd.amplitude, xi: sd.xi, floor: sd.floor }, rss: lin.rss, dof, envelope: { qdamp, damped: c, dampedEsd: sd.damped } },
    edge: null,
  };
}

/**
 * ξ from a fitted curve's residual: the boxes of the plan over `range` (which
 * must lie where the model was calculated — the fit window), their integrals,
 * and the decay fitted to them, with the caveats that bear on reading ξ.
 */
export function correlationLengthEstimate(curve: ResidualCurve, plan: XiEstimatePlan): CorrelationLengthEstimate {
  const qdamp = plan.qdamp !== undefined && Number.isFinite(plan.qdamp) && plan.qdamp > 0 ? plan.qdamp : null;
  const range = { min: plan.range.min, max: plan.range.max };
  const none = { fitted: null, plain: null, signal: null };
  const planIssue = boxcarPlanIssue(plan, "range");
  if (planIssue) return { width: plan.width, step: plan.step, range, boxes: [], fit: null, issue: planIssue, warnings: [], errorBars: errorBarsLine([], plan), envelope: envelopeOf(qdamp, null), ...none };
  const windows = boxcarWindows(plan);
  const boxes = diffBoxes(curve, windows, plan.qmax);
  const centers = boxes.map((b) => b.center);
  const empty = boxes.filter((b) => b.points === 0).length;
  const grids = qdamp !== null && !empty ? boxGrids(curve, windows) : null;
  // The ξ the instrument alone reads as: the plain decay fitted to each box's mean envelope.
  const alone = qdamp !== null && grids ? (fitExpDecay(centers, grids.map((g) => g.reduce((s, r) => s + qdampEnvelope(qdamp, r), 0) / g.length)).fit?.xi ?? null) : null;
  const base = { width: plan.width, step: plan.step, range, errorBars: errorBarsLine(boxes, plan), envelope: envelopeOf(qdamp, alone), ...none };
  if (empty) return { ...base, boxes, fit: null, issue: `${empty} box${empty === 1 ? " holds" : "es hold"} no data points — the range runs past the data.`, warnings: [] };
  const unmodelled = boxes.filter((b) => b.noModel).length;
  if (unmodelled) {
    return { ...base, boxes, fit: null, issue: `${unmodelled} box${unmodelled === 1 ? " has" : "es have"} no calculated G(r) — the range runs outside the fit window, where the model was not computed. ξ reads the fit's misfit: keep the range inside the window it was refined over.`, warnings: [] };
  }
  const integrals = boxes.map((b) => b.integral);
  // With the envelope in the model, the method without it on the same boxes, to compare.
  const plainFit = qdamp !== null ? fitExpDecay(centers, integrals).fit : null;
  const plain = plainFit ? { xi: plainFit.xi, esd: plainFit.esd.xi } : null;
  const res = qdamp !== null && grids ? fitEnvelopedDecay(centers, integrals, grids, qdamp) : fitExpDecay(centers, integrals);
  if (!res.fit) {
    const issue = {
      few: qdamp !== null
        ? `ξ with the instrument's envelope needs at least ${XI_MIN_BOXES_ENVELOPE} boxes (a, ξ, c and the floor are fitted); the plan gives ${boxes.length} — shrink the step or widen the range.`
        : `ξ needs at least ${XI_MIN_BOXES} boxes (a, ξ and the floor are fitted); the plan gives ${boxes.length} — shrink the step or widen the range.`,
      flat: qdamp !== null
        ? `The misfit falls with r no faster than the instrument's envelope (Q_damp = ${fmt(qdamp)} Å⁻¹): past the instrument's damping, the average model misfits the high-r boxes as much as the low-r ones, so there is no correlation length to read.`
        : "The misfit does not fall with r across the range: the average model fits the low-r boxes as well as the high-r ones, so there is no correlation length to read.",
      short: `The misfit drops to its floor within the first box step: ξ is shorter than a ${fmt(plan.step)} Å step resolves — shrink the step.`,
      long: "The misfit falls in a straight line across the whole range, with no floor: ξ is longer than this range can measure — widen the fit window if the data reach further.",
    }[res.edge];
    return { ...base, boxes, fit: null, issue, warnings: [], plain };
  }
  const f = res.fit;
  const fitted = boxes.map((b, i) => (grids ? grids[i]!.reduce((s, r) => s + expDecayAt(f, r), 0) / grids[i]!.length : expDecayAt(f, b.center)));
  const span = boxes[boxes.length - 1]!.center - boxes[0]!.center;
  const warnings: string[] = [];
  // The signal check: the same decay (with the same envelope) on each box's ∫|G_obs| dr.
  const signals = boxes.map((b) => b.signal);
  const sig = (qdamp !== null && grids ? fitEnvelopedDecay(centers, signals, grids, qdamp) : fitExpDecay(centers, signals)).fit;
  const signal = sig ? { xi: sig.xi, esd: sig.esd.xi } : null;
  if (signal && !clearlyShorter(f.xi, f.esd.xi, signal.xi, signal.esd)) {
    warnings.push(
      qdamp !== null
        ? `Past the instrument's envelope, the data's own amplitude still falls over ξ_signal = ${fmtLen(signal.xi, signal.esd)} Å (the peak broadening), and the misfit's ξ is not clearly shorter: it may measure the fading signal, not a local structure. Compare the models box by box (Refine per box). The two-phase fit (this view's other reading) puts the fading in the model instead of fitting it.`
        : `The data's own amplitude falls over ξ_signal = ${fmtLen(signal.xi, signal.esd)} Å (the Q_damp envelope and the peak broadening), and the misfit's ξ is not clearly shorter: it may measure the fading signal, not a local structure. Compare the models box by box (Refine per box), or read each box's misfit relative to its signal. The two-phase fit (this view's other reading) puts the fading in the model instead of fitting it.`,
    );
  }
  if (f.xi > span / 3) {
    warnings.push(`ξ is more than a third of the ${fmt(span)} Å the box centres span: the misfit has not levelled off inside the range, so ξ trades off against the floor — widen the fit window if the data reach further.`);
  }
  if (f.xi < 2 * plan.step) {
    warnings.push(`ξ is shorter than two ${fmt(plan.step)} Å box steps: the decay rests on the first box or two — shrink the step.`);
  }
  if (Number.isFinite(f.esd.xi) && f.esd.xi > f.xi / 2) {
    warnings.push("ξ's esd is more than half its value: the decay is poorly determined.");
  }
  if (plan.step < plan.width - EDGE) {
    warnings.push(`The boxes overlap (a ${fmt(plan.step)} Å step under a ${fmt(plan.width)} Å box), so neighbouring integrals share points: the esd treats them as independent and understates the uncertainty.`);
  }
  return { ...base, boxes, fit: f, issue: null, warnings, signal, fitted, plain };
}

/** The estimate's envelope, and its caption: inside the model, or why it is not. */
function envelopeOf(qdamp: number | null, alone: number | null): CorrelationLengthEstimate["envelope"] {
  if (qdamp === null) {
    return { qdamp: null, alone: null, line: "No instrument envelope (no Q_damp above 0 is known): the fitted decay includes the instrument's own damping exp(−(Q_damp·r)²/2), and can read it as a correlation length." };
  }
  return {
    qdamp,
    alone,
    line:
      `The instrument's envelope exp(−(Q_damp·r)²/2), Q_damp = ${fmt(qdamp)} Å⁻¹, is inside the fitted model ⟨E(r)·(a·exp(−r/ξ) + c)⟩ + bk: both curves carry it and the noise does not, so ξ is the decay past the instrument's damping, c the average model's own misfit and bk the noise floor.` +
      (alone !== null ? ` On these boxes the envelope alone would read as ξ = ${alone.toPrecision(3)} Å.` : "") +
      " Q_damp must be the instrument's, calibrated on a standard and held.",
  };
}

/** Whether ξ is shorter than ξ_signal by at least two of their combined esds. Without esds, shorter at all. */
function clearlyShorter(xi: number, esd: number, xiSignal: number, esdSignal: number): boolean {
  const sd = Math.hypot(Number.isFinite(esd) ? esd : 0, Number.isFinite(esdSignal) ? esdSignal : 0);
  return sd > 0 ? (xiSignal - xi) / sd >= 2 : xiSignal > xi;
}

/** A length with its esd, to the esd's two significant figures: "30.2 ± 2.9". */
function fmtLen(v: number, esd: number): string {
  return Number.isFinite(esd) && esd > 0 ? `${v.toPrecision(Math.max(2, Math.floor(Math.log10(Math.abs(v))) - Math.floor(Math.log10(esd)) + 2))} ± ${esd.toPrecision(2)}` : v.toPrecision(3);
}

/** An estimate on a page: the boxes and ξ, or why none can be made; `notes` qualify one that was. */
export interface XiView {
  readonly estimate: CorrelationLengthEstimate | null;
  /** Why no estimate can be made on the fit as it stands (none yet, a range outside its window). */
  readonly blocked: string | null;
  readonly notes: readonly string[];
}

/**
 * ξ from a page's fit: its curves (the model is calculated only inside the fit
 * window, so the range must lie there), once a refinement has been made.
 * `edited`: the rows changed since that refinement, so the misfit is of the
 * values on screen rather than of a converged fit. `qdamp`: the fit's Q_damp
 * row — above 0, its envelope goes inside the fitted model; `free`, refined
 * against this sample, which the notes flag. `qbroad`: the fit's Q_broad row,
 * flagged in the notes when free ({@link freeInstrumentCautions}).
 */
export function correlationLengthOfFit(
  fit: {
    readonly curves: ResidualCurve;
    readonly fitRange: { readonly min: number; readonly max: number };
    readonly refined: boolean;
    readonly edited: boolean;
    readonly qdamp?: { readonly value: number; readonly free: boolean };
    readonly qbroad?: { readonly value: number; readonly free: boolean };
  },
  plan: XiEstimatePlan,
): XiView {
  if (!fit.refined) return { estimate: null, blocked: "Refine the average model first: ξ is read from the misfit its fit leaves.", notes: [] };
  const w = fit.fitRange;
  if (plan.range.min < w.min - EDGE || plan.range.max > w.max + EDGE) {
    return { estimate: null, blocked: `ξ reads the fit's misfit, and the model is calculated only inside the fit window (${fmt(w.min)}–${fmt(w.max)} Å): set the range inside it.`, notes: [] };
  }
  // The fit's Q_damp row, when given, is the one the misfit carries: it decides, 0 meaning no envelope.
  const q = fit.qdamp && Number.isFinite(fit.qdamp.value) && fit.qdamp.value > 0 ? fit.qdamp : null;
  const { qdamp: _planQdamp, ...bare } = plan;
  return {
    estimate: correlationLengthEstimate(fit.curves, fit.qdamp ? { ...bare, ...(q ? { qdamp: q.value } : {}) } : plan),
    blocked: null,
    notes: [
      ...(fit.edited ? ["The rows have changed since the last refinement: this is the misfit of the values on screen, not of a converged fit."] : []),
      ...freeInstrumentCautions("misfit", { ...(q ? { qdamp: q } : {}), ...(fit.qbroad ? { qbroad: fit.qbroad } : {}) }),
    ],
  };
}

/**
 * A fitted curve with the data's σ(G) beside it, when the curve is on the
 * data's own grid (same points, same r): what the error bars are read from.
 * Otherwise, or with no σ in the data, the curve as it is.
 */
export function withDataSigma<C extends { readonly x: ArrayLike<number> }>(curves: C, pattern: PdfPattern): C & { readonly sigma?: readonly (number | undefined)[] } {
  const pts = pattern.points;
  if (pts.length !== curves.x.length || !pts.some((p) => p.sigma !== undefined)) return curves;
  if (pts.some((p, i) => Math.abs(p.r - curves.x[i]!) > 1e-9)) return curves;
  return { ...curves, sigma: pts.map((p) => p.sigma) };
}

/** The fitted decay at r (for drawing the curve): a·exp(−r/ξ) + bk, or E(r)·(a·exp(−r/ξ) + c) + bk with the envelope. */
export function expDecayAt(fit: ExpDecayFit, r: number): number {
  const e = fit.envelope;
  const decay = fit.amplitude * Math.exp(-r / fit.xi);
  return e ? qdampEnvelope(e.qdamp, r) * (decay + e.damped) + fit.floor : decay + fit.floor;
}

/** What the misfit falls to at r: the floor bk, or with the envelope E(r)·c + bk (the average model's own misfit, damped, over the noise). */
export function decayFloorAt(fit: ExpDecayFit, r: number): number {
  const e = fit.envelope;
  return e ? qdampEnvelope(e.qdamp, r) * e.damped + fit.floor : fit.floor;
}

function fmt(x: number): string {
  return String(+x.toFixed(3));
}
