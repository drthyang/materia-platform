/**
 * The correlation length ξ of a local distortion, from a two-phase crossover
 * fit of G(r).
 *
 * Picture: inside a locally ordered region the atoms follow the LOCAL model;
 * neighbouring regions take the distortion in unrelated orientations, so a
 * pair whose atoms lie in different regions sees the AVERAGE model. With γ(r)
 * the chance that two atoms r apart share a region,
 *
 *     G(r) ≈ c·[ G_avg(r) + a·γ(r; L)·(G_loc(r) − G_avg(r)) ]
 *
 * G_avg is the average model's calculated G(r) (the page's fit), G_loc the
 * local model's (one box of a boxcar scan, its structural values), both
 * calculated with the same instrument and correlated-motion terms. Their
 * difference D = G_loc − G_avg is the misfit the local structure would leave
 * if it reached every r, so the Q_damp envelope, the peak broadening and the
 * distortion's own growth with r are inside the model, not divided out.
 *
 * Two forms of γ: exp(−r/ξ) (region boundaries placed at random), and the
 * overlap of spherical regions of diameter d, 1 − 3r/2d + r³/2d³ for r < d
 * (PDFgui's particle envelope). ξ is γ's 1/e length and d the regions'
 * diameter: one γ gives different numbers in the two forms (a sphere of
 * d = 8ξ/3 has the same ∫γ dr), and neither is a threshold length read off a
 * refined parameter. The model itself, the complementary
 * c·[(1 − aγ)·G_avg + aγ·G_loc], is MATERIA's own construction; the closest
 * published precedent we found fits a spherical-domain form factor to refined
 * bond lengths (Qiu et al., PRL 94, 177203 (2005)).
 *
 * For a fixed length the model is linear in (c, c·a), so the length is found
 * by a one-dimensional search of the profiled residual: no starting values,
 * no local minimum to land in. Its interval is where χ² rises by 1 (or 3.84)
 * with the N points counted as N_ind = span·Qmax/π independent ones.
 *
 * Checked against an independent Python implementation on the owner's CoFeSn
 * 100 K x-ray G(r) (docs/reports/2026-12-08-xi-two-phase.md), and on synthetic
 * G(r) of known ξ (the tests).
 */

import type { RefinementParameter } from "@/core/refinement/types";
import { boxcarWindows } from "@/core/workflow/pdfBoxcar";

/** Rows a local model's values do not replace: the scale and the instrument and correlated-motion terms stay the average fit's, so G_loc − G_avg is the structures' difference alone. */
export const SHARED_KINDS: ReadonlySet<string> = new Set(["scale", "pdfScale", "qdamp", "qbroad", "delta1", "delta2", "spdiameter", "sratio", "rcut"]);

/** The average fit's rows with a local model's structural values (positions or modes, cell, ADPs, occupancies) in place of its own. */
export function localModelParameters(params: readonly RefinementParameter[], local: Readonly<Record<string, number>>): RefinementParameter[] {
  return params.map((p) => (SHARED_KINDS.has(p.kind) ? p : { ...p, value: local[p.id] ?? p.value }));
}

export type CrossoverForm = "exp" | "sphere";

/**
 * γ(r): the chance that two atoms r apart lie in one locally ordered region.
 *
 *     exp:     γ(r; ξ) = exp(−r/ξ)
 *     sphere:  γ(r; d) = 1 − 3u/2 + u³/2,  u = r/d < 1;   0 for r ≥ d
 *
 * ∫₀^∞ γ dr is ξ for exp and 3d/8 for the sphere (so d = 8ξ/3 has the same).
 * Symbols → code: ξ or d `length` (Å); r `r` (Å); u `u`. Dimensionless.
 * Reference: exp, region boundaries placed at random; the sphere, the overlap
 * of spheres of diameter d, PDFgui's particle envelope (Farrow et al., J.
 * Phys.: Condens. Matter 19 (2007) 335219).
 * The sphere form is a copy of pdf/forwardModel.ts `sphereEnvelope`
 * (docs/EQUATIONS.md §16). ∂γ/∂L is pdfTwoPhaseJoint.ts `crossoverSlope`.
 */
export function crossover(form: CrossoverForm, length: number, r: number): number {
  if (form === "exp") return Math.exp(-r / length);
  if (r >= length) return 0;
  const u = r / length;
  return 1 - 1.5 * u + 0.5 * u * u * u;
}

/** The curves on one grid: the data, the average model's and the local model's calculated G(r). */
export interface TwoPhaseCurves {
  readonly x: ArrayLike<number>;
  readonly yObs: ArrayLike<number>;
  readonly yAvg: ArrayLike<number>;
  readonly yLoc: ArrayLike<number>;
}

export interface TwoPhasePlan {
  /** The r span fitted (Å): inside the window both models were calculated over. */
  readonly range: { readonly min: number; readonly max: number };
  /** The window the local model was refined over (Å): the gate is read there. */
  readonly local: { readonly min: number; readonly max: number };
  /** The projection's boxes (Å). */
  readonly width: number;
  readonly step: number;
  /** The data's Qmax (Å⁻¹): sets how many points count as independent. */
  readonly qmax?: number;
}

export interface CrossoverFit {
  readonly form: CrossoverForm;
  /** ξ (exp) or d (sphere), Å. With `unbounded` the search's upper end: read `interval.lo` as a lower bound. */
  readonly length: number;
  /** The residual still falls at the longest length searched: the crossover lies beyond this range. */
  readonly unbounded: boolean;
  /** Where Δχ² ≤ 1 (and ≤ 3.84); `hi` null when the profile never rises that far above the best length. */
  readonly interval: { readonly lo: number; readonly hi: number | null };
  readonly interval95: { readonly lo: number; readonly hi: number | null };
  /** a: the local fraction at r → 0. */
  readonly amplitude: number;
  /** c: the scale on the whole model. */
  readonly scale: number;
  /** Rw over the range, uniform weights. */
  readonly rw: number;
}

/** One box of the projection: how much of D the residual holds there, γ_b = Σ(G_obs/c − G_avg)·D / ΣD². */
export interface ProjectionBox {
  readonly min: number;
  readonly max: number;
  readonly center: number;
  /** Null where D vanishes in the box (nothing to project on). */
  readonly gamma: number | null;
  readonly esd: number | null;
}

export interface TwoPhaseEstimate {
  /** Both forms' fits, or null when no crossover can be read (`issue` says why). */
  readonly fits: { readonly exp: CrossoverFit; readonly sphere: CrossoverFit } | null;
  /**
   * How much of the average model's misfit the local model explains inside its
   * own window: f = 1 − Σ(ΔG − βD)²/ΣΔG², with ΔG = G_obs − G_avg and β the
   * best multiple of D. Low f: the local model describes a small part of the
   * misfit, and ξ describes only that part.
   */
  readonly gate: { readonly fraction: number; readonly beta: number; readonly window: { readonly min: number; readonly max: number } } | null;
  /** Δχ² (counted on N_ind) of the alternatives against the exponential fit: no local term, and a local structure that never fades. */
  readonly support: { readonly noLocal: number; readonly persistent: number } | null;
  /** Rw of the average model alone over the range. */
  readonly rwAverage: number;
  readonly boxes: readonly ProjectionBox[];
  readonly points: number;
  readonly independent: number;
  readonly issue: string | null;
  readonly warnings: readonly string[];
  /** What the interval is, one line for a caption. */
  readonly intervalNote: string;
}

const EDGE = 1e-6;
/** Below this Δχ² the local term (or a never-fading one) is not told apart. */
const SUPPORT_MIN = 4;
/** The gate's caution threshold. */
const GATE_MIN = 0.5;

interface Sums {
  readonly r: Float64Array;
  readonly y: Float64Array;
  readonly A: Float64Array;
  readonly D: Float64Array;
  readonly sAA: number;
  readonly sAy: number;
  readonly syy: number;
}

interface LinearSolution {
  readonly c: number;
  readonly e: number;
  readonly rss: number;
}

/** The best (c, e) for y ≈ c·A + e·γ·D at one length, and its residual. */
function solve(s: Sums, gammaOf: (r: number) => number): LinearSolution {
  let sAX = 0, sXX = 0, sXy = 0;
  for (let i = 0; i < s.r.length; i++) {
    const x = gammaOf(s.r[i]!) * s.D[i]!;
    sAX += s.A[i]! * x;
    sXX += x * x;
    sXy += x * s.y[i]!;
  }
  const det = s.sAA * sXX - sAX * sAX;
  if (!(sXX > 1e-300) || !(det > 1e-12 * s.sAA * sXX)) {
    const c = s.sAy / s.sAA;
    return { c, e: 0, rss: Math.max(0, s.syy - c * s.sAy) };
  }
  const c = (s.sAy * sXX - sXy * sAX) / det;
  const e = (sXy * s.sAA - s.sAy * sAX) / det;
  return { c, e, rss: Math.max(0, s.syy - c * s.sAy - e * sXy) };
}

interface Profile {
  readonly best: number;
  readonly sol: LinearSolution;
  readonly unbounded: boolean;
  readonly atShort: boolean;
  readonly interval: { lo: number; hi: number | null };
  readonly interval95: { lo: number; hi: number | null };
}

/**
 * The profiled residual over a log grid of lengths, refined by golden section
 * between the best node's neighbours; the interval where Δχ² crosses its
 * limit, bracketed on the same grid and found on the profile by bisection.
 */
function profileFit(s: Sums, form: CrossoverForm, lo: number, hi: number, nEff: number, n: number): Profile {
  const N = 480;
  const tOf = (k: number): number => Math.log(lo) + ((Math.log(hi) - Math.log(lo)) * k) / N;
  const rssAt = (t: number): number => solve(s, (r) => crossover(form, Math.exp(t), r)).rss;
  const grid = Array.from({ length: N + 1 }, (_, k) => rssAt(tOf(k)));
  let k0 = 0;
  for (let k = 1; k <= N; k++) if (grid[k]! < grid[k0]!) k0 = k;
  let t = tOf(k0);
  if (k0 > 0 && k0 < N) {
    let a = tOf(k0 - 1);
    let b = tOf(k0 + 1);
    const g = (Math.sqrt(5) - 1) / 2;
    let c1 = b - g * (b - a);
    let c2 = a + g * (b - a);
    let f1 = rssAt(c1);
    let f2 = rssAt(c2);
    for (let it = 0; it < 120 && b - a > 1e-10; it++) {
      if (f1 < f2) {
        b = c2; c2 = c1; f2 = f1; c1 = b - g * (b - a); f1 = rssAt(c1);
      } else {
        a = c1; c1 = c2; f1 = f2; c2 = a + g * (b - a); f2 = rssAt(c2);
      }
    }
    t = (a + b) / 2;
  }
  const best = Math.exp(t);
  const sol = solve(s, (r) => crossover(form, best, r));
  // Δχ² on N_ind points: the residual variance from the best fit, the sum's curvature cut by N_ind/N.
  const s2 = sol.rss / Math.max(1, n - 3);
  const dchi = (rss: number): number => (s2 > 0 ? ((rss - sol.rss) / s2) * (nEff / n) : Infinity);
  // The crossing of Δχ² = limit on one side of the best length: walk the grid
  // out from it to the first node outside, then bisect the profile itself
  // between that node and the last point inside (a node, or the best length).
  // Read off the grid instead, a crossing narrower than its 2.3 % step comes
  // out too narrow (by up to 3× on clean data: docs/reports/2026-12-11-xi-benchmark.md).
  const dt = (Math.log(hi) - Math.log(lo)) / N;
  const crossing = (limit: number, dir: -1 | 1): number | null => {
    const kf = (t - tOf(0)) / dt;
    let k = dir < 0 ? Math.ceil(kf) - 1 : Math.floor(kf) + 1;
    let tIn = t;
    for (; dir < 0 ? k >= 0 : k <= N; k += dir) {
      if (dchi(grid[k]!) > limit) {
        let a = tIn;
        let b = tOf(k);
        for (let it = 0; it < 60 && Math.abs(b - a) > 1e-12; it++) {
          const m = (a + b) / 2;
          if (dchi(rssAt(m)) <= limit) a = m;
          else b = m;
        }
        return Math.exp((a + b) / 2);
      }
      tIn = tOf(k);
    }
    return null;
  };
  const bound = (limit: number): { lo: number; hi: number | null } => ({
    lo: crossing(limit, -1) ?? Math.exp(tOf(0)),
    hi: crossing(limit, 1),
  });
  return { best, sol, unbounded: k0 === N, atShort: k0 === 0, interval: bound(1), interval95: bound(3.84) };
}

function fmt(x: number, digits = 3): string {
  return String(+x.toPrecision(digits));
}

/**
 * The two-phase estimate on the plan's range: both forms' fits with their
 * intervals, the gate, the alternatives' Δχ², the projection's boxes, and the
 * cautions that bear on reading ξ.
 *
 *     G_obs(r) ≈ c·[G_avg(r) + a·γ(r; L)·(G_loc(r) − G_avg(r))],   D = G_loc − G_avg
 *     Δχ²(L) = [rss(L) − rss(L̂)] / [rss(L̂)/(N − 3)] · N_ind/N,   N_ind = max(1, min(N, span·Qmax/π))
 *     interval: Δχ² ≤ 1 (and ≤ 3.84)
 *     gate:  f = (Σ ΔG·D)² / (Σ D²·Σ ΔG²) over the local window,   ΔG = G_obs − G_avg
 *     box b: γ_b = Σ_b (G_obs/c − G_avg)·D / Σ_b D²,   σ(γ_b) = √[(s²/c²)·(N_b/N_ind,b) / Σ_b D²],   s² = rss(L̂)/(N − 3)
 *
 * Unweighted. For a fixed L the model is linear in (c, c·a), solved in closed
 * form; L by a log grid and golden section, the interval's ends by bisection.
 * Symbols → code: G_obs, G_avg, G_loc `curves.yObs`, `yAvg`, `yLoc` (Å⁻²);
 * D `D`; c `scale`; a `amplitude`; L `length` (ξ or d, Å); γ {@link crossover};
 * N `points`; N_ind `independent`; Qmax `plan.qmax` (Å⁻¹); f `gate.fraction`;
 * γ_b `gamma`, σ(γ_b) `esd`.
 * Reference: the model is MATERIA's own (the module header); the closest
 * precedent found, a spherical-domain form factor fitted to refined bond
 * lengths: Qiu et al., PRL 94, 177203 (2005).
 */
export function twoPhaseCorrelationLength(curves: TwoPhaseCurves, plan: TwoPhasePlan): TwoPhaseEstimate {
  const idx: number[] = [];
  for (let i = 0; i < curves.x.length; i++) {
    const r = curves.x[i]!;
    if (r >= plan.range.min - EDGE && r <= plan.range.max + EDGE && Number.isFinite(curves.yObs[i]!) && Number.isFinite(curves.yAvg[i]!) && Number.isFinite(curves.yLoc[i]!)) idx.push(i);
  }
  const n = idx.length;
  const span = n > 1 ? curves.x[idx[n - 1]!]! - curves.x[idx[0]!]! : 0;
  const q = plan.qmax;
  const hasQ = q !== undefined && Number.isFinite(q) && q > 0;
  const nEff = hasQ ? Math.max(1, Math.min(n, (span * q) / Math.PI)) : n;
  const intervalNote = hasQ
    ? `Interval: where χ² rises by 1 (95 %: 3.84), the ${n} points counted as about ${Math.round(nEff)} independent ones (Qmax ${fmt(q)} Å⁻¹). It treats the residual, misfit included, as noise; it does not carry the models' bias. On G(r) of known ξ it held the truth as often as it should when both models were right, but an average model refined without the local term pulled ξ well outside it. The local box, the form and Q_damp move ξ too.`
    : `Interval: where χ² rises by 1 (95 %: 3.84), the ${n} points counted as independent — no Qmax is known to say how correlated they are, so the interval is too narrow.`;
  const empty = { fits: null, gate: null, support: null, rwAverage: NaN, boxes: [], points: n, independent: nEff, warnings: [], intervalNote };
  if (n < 20) return { ...empty, issue: `The range holds ${n} data points: too few to fit a crossover.` };

  const r = new Float64Array(n), y = new Float64Array(n), A = new Float64Array(n), D = new Float64Array(n);
  let sAA = 0, sAy = 0, syy = 0, sDD = 0, sRes = 0;
  idx.forEach((i, k) => {
    r[k] = curves.x[i]!;
    y[k] = curves.yObs[i]!;
    A[k] = curves.yAvg[i]!;
    D[k] = curves.yLoc[i]! - curves.yAvg[i]!;
    sAA += A[k]! * A[k]!;
    sAy += A[k]! * y[k]!;
    syy += y[k]! * y[k]!;
    sDD += D[k]! * D[k]!;
    sRes += (y[k]! - A[k]!) ** 2;
  });
  const rwAverage = syy > 0 ? Math.sqrt(sRes / syy) : NaN;
  if (!(sAA > 0)) return { ...empty, rwAverage, issue: "The average model's G(r) is zero across the range: it was not calculated there." };
  if (!(sDD > 1e-12 * sAA)) return { ...empty, rwAverage, issue: "The local values give the same G(r) as the average fit: there is no difference to fit. Pick a box whose refined values differ from the fit's." };
  const s: Sums = { r, y, A, D, sAA, sAy, syy };

  // The gate, inside the local model's own window, on the fit as it stands (c = 1).
  let gDD = 0, gGD = 0, gGG = 0;
  for (let k = 0; k < n; k++) {
    if (r[k]! < plan.local.min - EDGE || r[k]! > plan.local.max + EDGE) continue;
    const dg = y[k]! - A[k]!;
    gDD += D[k]! * D[k]!;
    gGD += dg * D[k]!;
    gGG += dg * dg;
  }
  const gate = gDD > 0 && gGG > 0
    ? { fraction: (gGD * gGD) / (gDD * gGG), beta: gGD / gDD, window: { min: plan.local.min, max: plan.local.max } }
    : null;

  // The search: from well inside one grid step to far beyond the range.
  const dr = span / Math.max(1, n - 1);
  const lo = Math.max(dr, 0.1);
  const hi = Math.max(span, plan.range.max) * 100;
  const pe = profileFit(s, "exp", lo, hi, nEff, n);
  const ps = profileFit(s, "sphere", lo, hi, nEff, n);
  const s2 = pe.sol.rss / Math.max(1, n - 3);
  const dchi = (rss: number): number => (s2 > 0 ? ((rss - pe.sol.rss) / s2) * (nEff / n) : Infinity);
  const noLocal = solve(s, () => 0).rss;
  const persistent = solve(s, () => 1).rss;
  const support = { noLocal: dchi(noLocal), persistent: dchi(persistent) };
  const fitOf = (form: CrossoverForm, p: Profile): CrossoverFit => ({
    form,
    length: p.best,
    unbounded: p.unbounded,
    interval: p.interval,
    interval95: p.interval95,
    amplitude: p.sol.c !== 0 ? p.sol.e / p.sol.c : NaN,
    scale: p.sol.c,
    rw: Math.sqrt(p.sol.rss / syy),
  });
  const fits = { exp: fitOf("exp", pe), sphere: fitOf("sphere", ps) };

  // The projection: the residual after the scale, on D, box by box.
  const c = pe.sol.c;
  const boxes: ProjectionBox[] = boxcarWindows({ range: plan.range, width: plan.width, step: plan.step }).map((w) => {
    let sd = 0, sgd = 0, count = 0, rs = 0;
    for (let k = 0; k < n; k++) {
      if (r[k]! < w.min - EDGE || r[k]! > w.max + EDGE) continue;
      const dg = y[k]! / c - A[k]!;
      sd += D[k]! * D[k]!;
      sgd += dg * D[k]!;
      rs += r[k]!;
      count++;
    }
    const center = count ? rs / count : w.center;
    if (!(sd > 1e-12 * (sDD / n) * Math.max(1, count)) || count === 0) return { min: w.min, max: w.max, center, gamma: null, esd: null };
    const ind = hasQ ? Math.max(1, Math.min(count, ((w.max - w.min) * q) / Math.PI)) : count;
    return { min: w.min, max: w.max, center, gamma: sgd / sd, esd: Math.sqrt(((s2 / (c * c)) * (count / ind)) / sd) };
  });

  const base = { gate, support, rwAverage, boxes, points: n, independent: nEff, intervalNote };
  if (pe.atShort || !(support.noLocal >= SUPPORT_MIN)) {
    return { ...base, fits: null, warnings: [], issue: `The local term does not improve the fit (Δχ² = ${fmt(support.noLocal, 2)} on about ${Math.round(nEff)} independent points): the data hold no crossover from this local model to the average one.` };
  }
  if (!(fits.exp.amplitude > 0)) {
    return { ...base, fits: null, warnings: [], issue: "The fit takes the local term with a negative weight (a < 0): the data move away from the local model, so it does not describe the misfit. Refine the local model on the low-r data first." };
  }

  const warnings: string[] = [];
  if (gate && gate.fraction < GATE_MIN) {
    warnings.push(`The local model explains ${Math.round(100 * gate.fraction)} % of the average model's misfit inside its own window (${fmt(gate.window.min)}–${fmt(gate.window.max)} Å): ξ describes that part of the misfit only. A local model that fits the low-r data better makes ξ more trustworthy.`);
  }
  if (fits.exp.unbounded || fits.exp.interval.hi === null) {
    warnings.push(`The crossover is not finished inside the range: ξ is at least ${fmt(fits.exp.interval.lo)} Å, and this range cannot say how much longer — widen it if the data reach further.`);
  } else if (support.persistent < SUPPORT_MIN) {
    warnings.push(`A local structure that never fades fits nearly as well (Δχ² = ${fmt(support.persistent, 2)}): ξ may be longer than the range shows.`);
  }
  if (fits.exp.amplitude > 1.3 && gate) {
    warnings.push(`a = ${fmt(fits.exp.amplitude, 2)}, above 1: the local model, refined over ${fmt(gate.window.min)}–${fmt(gate.window.max)} Å, holds less of the local structure than the shortest pairs show. On G(r) of known ξ, an a above 1 came with a ξ read short where the average model had taken up part of the local structure: check ξ against an independent analysis before relying on it (the view's Beta note).`);
  }
  const box = plan.local.max - plan.local.min;
  if (!fits.exp.unbounded && fits.exp.length < box / 2) {
    warnings.push(`ξ is shorter than half the ${fmt(box)} Å window the local model was refined over: the crossover happens inside that window, where the local model is fitted to it.`);
  }
  return { ...base, fits, warnings, issue: null };
}
