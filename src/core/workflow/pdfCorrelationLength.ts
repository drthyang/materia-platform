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
 */

import type { PdfPattern } from "@/core/diffraction/types";
import { invertMatrix } from "@/core/math/linalg";
import { boxcarPlanIssue, boxcarWindows, type BoxcarWindow, type XiMethod } from "@/core/workflow/pdfBoxcar";

/** The fewest boxes an estimate is made from: three fitted numbers and one degree of freedom. */
export const XI_MIN_BOXES = 4;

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

/** y = a·exp(−r/ξ) + bk, fitted to the box integrals. */
export interface ExpDecayFit {
  /** a: the decaying part's value at r = 0 (the paper's form). */
  readonly amplitude: number;
  /** ξ (Å). */
  readonly xi: number;
  /** bk: the floor the misfit falls to. */
  readonly floor: number;
  /** Esds from the curvature, scaled by the residual variance (scipy's
   *  curve_fit with absolute_sigma=False — what the JACS script reported). */
  readonly esd: { readonly amplitude: number; readonly xi: number; readonly floor: number };
  /** Σ (y − fit)² over the boxes, and the degrees of freedom (boxes − 3). */
  readonly rss: number;
  readonly dof: number;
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
}

/** A fitted curve: the observed and calculated G(r) on one grid, and the data's σ(G) when known. */
export interface ResidualCurve {
  readonly x: ArrayLike<number>;
  readonly yObs: ArrayLike<number>;
  readonly yCalc: ArrayLike<number>;
  /** σ of each G_obs, aligned with `x`; a point without one is undefined or NaN. */
  readonly sigma?: ArrayLike<number | undefined>;
}

/** The plan an estimate is made on: the boxes, and the data's Qmax (Å⁻¹) for the error bars. */
export interface XiEstimatePlan {
  readonly range: { readonly min: number; readonly max: number };
  readonly width: number;
  readonly step: number;
  readonly qmax?: number;
}

const EDGE = 1e-6;

/**
 * Each window's ∫|G_obs − G_calc| dr. Δr is the grid's median spacing inside
 * the range (a PDF grid is uniform; the median ignores a stray duplicate).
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
 * Least-squares y = a·exp(−x/ξ) + bk with a, bk ≥ 0. For a fixed ξ the model
 * is linear in (a, bk), so ξ is found by a one-dimensional search of the
 * profiled residual (a log grid, then golden section) — no starting values to
 * pick, no local minimum of a three-parameter search to land in.
 *
 * Returns null with a reason when no ξ can be read: too few boxes, a misfit
 * that does not fall with r, or a decay too short or too long for the boxes.
 */
export function fitExpDecay(x: readonly number[], y: readonly number[]): { fit: ExpDecayFit; edge: null } | { fit: null; edge: "few" | "flat" | "short" | "long" } {
  const n = x.length;
  if (n < XI_MIN_BOXES) return { fit: null, edge: "few" };
  const x0 = Math.min(...x);
  const span = Math.max(...x) - x0;
  const gaps = x.slice(1).map((v, i) => Math.abs(v - x[i]!)).filter((d) => d > 0);
  const minGap = gaps.length ? Math.min(...gaps) : span;
  if (!(span > 0)) return { fit: null, edge: "few" };
  // ξ well below a box step decays inside the first box; far above the span it
  // is a straight line. Both ends are searched, and a minimum on either is refused.
  const lo = Math.log(minGap / 50);
  const hi = Math.log(span * 100);
  const profile = (t: number): { a: number; c: number; rss: number } => {
    const xi = Math.exp(t);
    return linearPart(y, x.map((v) => Math.exp(-(v - x0) / xi)));
  };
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
  if (!(profile(lo + ((hi - lo) * bestK) / N).a > 0)) return { fit: null, edge: "flat" };
  if (bestK === 0) return { fit: null, edge: "short" };
  if (bestK === N) return { fit: null, edge: "long" };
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
  const t = (a + b) / 2;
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

/**
 * ξ from a fitted curve's residual: the boxes of the plan over `range` (which
 * must lie where the model was calculated — the fit window), their integrals,
 * and the decay fitted to them, with the caveats that bear on reading ξ.
 */
export function correlationLengthEstimate(curve: ResidualCurve, plan: XiEstimatePlan): CorrelationLengthEstimate {
  const planIssue = boxcarPlanIssue(plan, "range");
  if (planIssue) return { width: plan.width, step: plan.step, range: { min: plan.range.min, max: plan.range.max }, boxes: [], fit: null, issue: planIssue, warnings: [], errorBars: errorBarsLine([], plan), signal: null };
  const boxes = diffBoxes(curve, boxcarWindows(plan), plan.qmax);
  const base = { width: plan.width, step: plan.step, range: { min: plan.range.min, max: plan.range.max }, errorBars: errorBarsLine(boxes, plan), signal: null };
  const empty = boxes.filter((b) => b.points === 0).length;
  if (empty) return { ...base, boxes, fit: null, issue: `${empty} box${empty === 1 ? " holds" : "es hold"} no data points — the range runs past the data.`, warnings: [] };
  const unmodelled = boxes.filter((b) => b.noModel).length;
  if (unmodelled) {
    return { ...base, boxes, fit: null, issue: `${unmodelled} box${unmodelled === 1 ? " has" : "es have"} no calculated G(r) — the range runs outside the fit window, where the model was not computed. ξ reads the fit's misfit: keep the range inside the window it was refined over.`, warnings: [] };
  }
  const res = fitExpDecay(boxes.map((b) => b.center), boxes.map((b) => b.integral));
  if (!res.fit) {
    const issue = {
      few: `ξ needs at least ${XI_MIN_BOXES} boxes (a, ξ and the floor are fitted); the plan gives ${boxes.length} — shrink the step or widen the range.`,
      flat: "The misfit does not fall with r across the range: the average model fits the low-r boxes as well as the high-r ones, so there is no correlation length to read.",
      short: `The misfit drops to its floor within the first box step: ξ is shorter than a ${fmt(plan.step)} Å step resolves — shrink the step.`,
      long: "The misfit falls in a straight line across the whole range, with no floor: ξ is longer than this range can measure — widen the fit window if the data reach further.",
    }[res.edge];
    return { ...base, boxes, fit: null, issue, warnings: [] };
  }
  const f = res.fit;
  const span = boxes[boxes.length - 1]!.center - boxes[0]!.center;
  const warnings: string[] = [];
  // The signal check: the same decay on each box's ∫|G_obs| dr.
  const sig = fitExpDecay(boxes.map((b) => b.center), boxes.map((b) => b.signal)).fit;
  const signal = sig ? { xi: sig.xi, esd: sig.esd.xi } : null;
  if (signal && !clearlyShorter(f.xi, f.esd.xi, signal.xi, signal.esd)) {
    warnings.push(`The data's own amplitude falls over ξ_signal = ${fmtLen(signal.xi, signal.esd)} Å (the Q_damp envelope and the peak broadening), and the misfit's ξ is not clearly shorter: it may measure the fading signal, not a local structure. The two-phase fit (this view's other reading) puts the fading in the model instead of fitting it.`);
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
  return { ...base, boxes, fit: f, issue: null, warnings, signal };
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
 * values on screen rather than of a converged fit.
 */
export function correlationLengthOfFit(
  fit: { readonly curves: ResidualCurve; readonly fitRange: { readonly min: number; readonly max: number }; readonly refined: boolean; readonly edited: boolean },
  plan: XiEstimatePlan,
): XiView {
  if (!fit.refined) return { estimate: null, blocked: "Refine the average model first: ξ is read from the misfit its fit leaves.", notes: [] };
  const w = fit.fitRange;
  if (plan.range.min < w.min - EDGE || plan.range.max > w.max + EDGE) {
    return { estimate: null, blocked: `ξ reads the fit's misfit, and the model is calculated only inside the fit window (${fmt(w.min)}–${fmt(w.max)} Å): set the range inside it.`, notes: [] };
  }
  return {
    estimate: correlationLengthEstimate(fit.curves, plan),
    blocked: null,
    notes: fit.edited ? ["The rows have changed since the last refinement: this is the misfit of the values on screen, not of a converged fit."] : [],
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

/** The fitted decay at r (for drawing the curve). */
export function expDecayAt(fit: ExpDecayFit, r: number): number {
  return fit.amplitude * Math.exp(-r / fit.xi) + fit.floor;
}

function fmt(x: number): string {
  return String(+x.toFixed(3));
}
