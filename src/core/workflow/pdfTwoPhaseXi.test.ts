import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { crossover, twoPhaseCorrelationLength, type CrossoverForm, type TwoPhaseCurves } from "./pdfTwoPhaseXi";

/** A seeded generator (mulberry32), so the noise is the same on every run. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const R = Array.from({ length: 5801 }, (_, i) => 2 + i * 0.01);
const envelope = (r: number): number => Math.exp(-0.5 * (0.03 * r) ** 2);
/** The average model: two damped cosines. The local difference: two others, unrelated to them. */
const AVG = R.map((r) => envelope(r) * (3 * Math.cos(2.1 * r) + 2 * Math.cos(3.4 * r + 0.5)));
const DIFF = R.map((r) => envelope(r) * 0.4 * (Math.cos(2.6 * r + 1) + 0.7 * Math.cos(4.1 * r)));

/** Noise band-limited below Qmax = 25 Å⁻¹, as a G(r) carries it: a sum of sines of random Q and phase, rms `rms`. */
function noise(seed: number, rms: number): number[] {
  const u = rng(seed);
  const waves = Array.from({ length: 300 }, () => ({ q: 0.5 + 24.5 * u(), p: 2 * Math.PI * u() }));
  const n = R.map((r) => waves.reduce((s, w) => s + Math.sin(w.q * r + w.p), 0));
  const sd = Math.sqrt(n.reduce((s, v) => s + v * v, 0) / n.length);
  return n.map((v) => (v * rms) / sd);
}

function curves(form: CrossoverForm, length: number, opts: { a?: number; c?: number; rms?: number; seed?: number; extra?: (r: number) => number } = {}): TwoPhaseCurves {
  const { a = 1, c = 1.02, rms = 0.02, seed = 1, extra } = opts;
  const n = noise(seed, rms);
  return {
    x: R,
    yObs: R.map((r, i) => c * (AVG[i]! + a * crossover(form, length, r) * DIFF[i]!) + n[i]! + (extra ? extra(r) : 0)),
    yAvg: AVG,
    yLoc: R.map((_, i) => AVG[i]! + DIFF[i]!),
  };
}

const PLAN = { range: { min: 2, max: 60 }, local: { min: 2, max: 7 }, width: 5, step: 5, qmax: 25 };

describe("crossover", () => {
  it("is exp(−r/ξ), and the overlap of spheres of diameter d: 1 at r = 0, 0 from d on, smooth at d", () => {
    expect(crossover("exp", 10, 10)).toBeCloseTo(Math.exp(-1), 12);
    expect(crossover("sphere", 30, 0)).toBe(1);
    expect(crossover("sphere", 30, 15)).toBeCloseTo(1 - 0.75 + 0.0625, 12);
    expect(crossover("sphere", 30, 30)).toBe(0);
    expect(crossover("sphere", 30, 29.999)).toBeLessThan(1e-8);
  });
});

/**
 * The Δχ² interval worked out here, independently of the module: χ²(L) of the
 * two-column least squares y ≈ c·G_avg + e·γ(r; L)·D at each length, scaled as
 * the module scales it (residual variance rss/(n − 3); N_ind = span·Qmax/π of the
 * n points), and the crossing of `limit` found by bisection on either side of
 * the best length.
 */
function exactInterval(c: TwoPhaseCurves, form: CrossoverForm, best: number, limit: number, plan = PLAN): { lo: number; hi: number } {
  const idx = Array.from(c.x, (r, i) => (r >= plan.range.min - 1e-6 && r <= plan.range.max + 1e-6 ? i : -1)).filter((i) => i >= 0);
  const n = idx.length;
  const rss = (L: number): number => {
    let aa = 0, ax = 0, xx = 0, ay = 0, xy = 0, yy = 0;
    for (const i of idx) {
      const A = c.yAvg[i]!, X = crossover(form, L, c.x[i]!) * (c.yLoc[i]! - c.yAvg[i]!), y = c.yObs[i]!;
      aa += A * A; ax += A * X; xx += X * X; ay += A * y; xy += X * y; yy += y * y;
    }
    const det = aa * xx - ax * ax;
    return yy - ((ay * xx - xy * ax) / det) * ay - ((xy * aa - ay * ax) / det) * xy;
  };
  const r0 = rss(best);
  const nEff = Math.min(n, ((c.x[idx[n - 1]!]! - c.x[idx[0]!]!) * plan.qmax) / Math.PI);
  const dchi = (L: number): number => ((rss(L) - r0) / (r0 / (n - 3))) * (nEff / n);
  const cross = (up: boolean): number => {
    let inside = best;
    let outside = up ? best * 1.5 : best / 1.5;
    while (dchi(outside) < limit) outside = up ? outside * 1.5 : outside / 1.5;
    for (let k = 0; k < 80; k++) {
      const m = Math.sqrt(inside * outside);
      if (dchi(m) < limit) inside = m;
      else outside = m;
    }
    return Math.sqrt(inside * outside);
  };
  return { lo: cross(false), hi: cross(true) };
}

describe("the Δχ² interval", () => {
  // Noise from 0.02 down to 0.0005: the 1σ half-width from several grid nodes (2.3 % apart in length) to well under one.
  it.each([
    ["exp", 10, 0.02], ["exp", 10, 0.002], ["exp", 20, 0.0005], ["sphere", 30, 0.002],
  ] as const)("is where Δχ² crosses 1 and 3.84, found on the profile itself: %s, length %s, noise %s", (form, length, rms) => {
    const c = curves(form, length, { rms, seed: 7 });
    const f = twoPhaseCorrelationLength(c, PLAN).fits![form];
    const one = exactInterval(c, form, f.length, 1);
    const two = exactInterval(c, form, f.length, 3.84);
    const width = one.hi - one.lo;
    expect(Math.abs(f.interval.lo - one.lo)).toBeLessThan(1e-3 * width);
    expect(Math.abs(f.interval.hi! - one.hi)).toBeLessThan(1e-3 * width);
    expect(Math.abs(f.interval95.lo - two.lo)).toBeLessThan(1e-3 * (two.hi - two.lo));
    expect(Math.abs(f.interval95.hi! - two.hi)).toBeLessThan(1e-3 * (two.hi - two.lo));
  });
});

describe("the caution on a local fraction above 1", () => {
  it("says a ξ read with it came out short on G(r) of known ξ, and points to the Beta note", () => {
    const e = twoPhaseCorrelationLength(curves("exp", 10, { a: 1.6 }), PLAN);
    expect(e.fits!.exp.amplitude).toBeGreaterThan(1.3);
    const w = e.warnings.find((x) => x.startsWith("a = "))!;
    expect(w).toMatch(/^a = 1\.\d+, above 1: the local model, refined over 2–7 Å, holds less of the local structure than the shortest pairs show\./);
    expect(w).toMatch(/On G\(r\) of known ξ, an a above 1 came with a ξ read short where the average model had taken up part of the local structure: check ξ against an independent analysis before relying on it \(the view's Beta note\)\./);
    expect(w).not.toMatch(/shape of the crossover/);
  });
});

describe("twoPhaseCorrelationLength", () => {
  it.each([8, 20])("recovers ξ = %s Å of an exponential crossover, with a ≈ 1, the scale, and an interval that holds it", (xi) => {
    const e = twoPhaseCorrelationLength(curves("exp", xi), PLAN);
    expect(e.issue).toBeNull();
    const f = e.fits!.exp;
    expect(f.length).toBeGreaterThan(xi * 0.95);
    expect(f.length).toBeLessThan(xi * 1.05);
    expect(f.amplitude).toBeCloseTo(1, 1);
    expect(f.scale).toBeCloseTo(1.02, 2);
    expect(f.interval95.lo).toBeLessThan(xi);
    expect(f.interval95.hi!).toBeGreaterThan(xi);
    expect(f.interval.lo).toBeLessThan(f.length);
    expect(f.interval.hi!).toBeGreaterThan(f.length);
    expect(e.support!.noLocal).toBeGreaterThan(100);
    // The local model is the truth here: it explains the whole misfit in its window, up to the noise,
    // at the crossover's mean over the window (β below 1: γ falls inside it, and c = 1.02 is not refitted there).
    expect(e.gate!.fraction).toBeGreaterThan(0.9);
    expect(e.gate!.beta).toBeGreaterThan(0.3);
    expect(e.gate!.beta).toBeLessThan(1);
  });

  it("recovers a spherical domain's diameter with the sphere form, and fits it better than the exponential", () => {
    const e = twoPhaseCorrelationLength(curves("sphere", 30), PLAN);
    expect(e.issue).toBeNull();
    expect(e.fits!.sphere.length).toBeGreaterThan(28.5);
    expect(e.fits!.sphere.length).toBeLessThan(31.5);
    expect(e.fits!.sphere.amplitude).toBeCloseTo(1, 1);
    expect(e.fits!.sphere.rw).toBeLessThan(e.fits!.exp.rw);
  });

  it("projects the residual on G_loc − G_avg box by box: each γ_b near γ(r_b), within its error bar", () => {
    const e = twoPhaseCorrelationLength(curves("exp", 12), PLAN);
    const read = e.boxes.filter((b) => b.gamma !== null);
    expect(read.length).toBeGreaterThan(8);
    for (const b of read) expect(Math.abs(b.gamma! - crossover("exp", 12, b.center))).toBeLessThan(4 * b.esd! + 0.05);
  });

  it("a local structure that never fades: no upper end to ξ, said as a lower bound", () => {
    const e = twoPhaseCorrelationLength({ ...curves("exp", 1e9) }, PLAN);
    expect(e.issue).toBeNull();
    expect(e.fits!.exp.interval.hi).toBeNull();
    expect(e.warnings.some((w) => /not finished inside the range: ξ is at least/.test(w))).toBe(true);
  });

  it("no crossover in the data (the average model plus noise): refused, not a number", () => {
    const e = twoPhaseCorrelationLength(curves("exp", 10, { a: 0 }), PLAN);
    expect(e.fits).toBeNull();
    expect(e.issue).toMatch(/does not improve the fit/);
  });

  it("a local model with the average's values: refused, nothing to fit", () => {
    const c = curves("exp", 10);
    const e = twoPhaseCorrelationLength({ ...c, yLoc: c.yAvg }, PLAN);
    expect(e.fits).toBeNull();
    expect(e.issue).toMatch(/same G\(r\) as the average fit/);
  });

  it("data moving away from the local model (a < 0): refused", () => {
    const e = twoPhaseCorrelationLength(curves("exp", 10, { a: -1 }), PLAN);
    expect(e.fits).toBeNull();
    expect(e.issue).toMatch(/negative weight/);
  });

  it("a misfit the local model does not describe: the gate is low and says so, ξ still read from the part it does", () => {
    // Another short-range misfit, unrelated to G_loc − G_avg, three times its size.
    const extra = (r: number): number => 1.2 * Math.exp(-r / 4) * Math.cos(5.3 * r + 0.3);
    const e = twoPhaseCorrelationLength(curves("exp", 10, { extra }), PLAN);
    expect(e.issue).toBeNull();
    expect(e.gate!.fraction).toBeLessThan(0.5);
    expect(e.warnings.some((w) => /explains \d+ % of the average model's misfit/.test(w))).toBe(true);
    expect(e.fits!.exp.length).toBeGreaterThan(8);
    expect(e.fits!.exp.length).toBeLessThan(12.5);
  });

  it("the interval narrows with more independent points, and without a Qmax the caption says it is too narrow", () => {
    const c = curves("exp", 10, { rms: 0.05 });
    const wide = twoPhaseCorrelationLength(c, { ...PLAN, qmax: 10 }).fits!.exp.interval;
    const narrow = twoPhaseCorrelationLength(c, { ...PLAN, qmax: 25 }).fits!.exp.interval;
    expect(wide.hi! - wide.lo).toBeGreaterThan(narrow.hi! - narrow.lo);
    const { qmax: _q, ...noQ } = PLAN;
    const e = twoPhaseCorrelationLength(c, noQ);
    expect(e.independent).toBe(e.points);
    expect(e.intervalNote).toMatch(/no Qmax is known/);
  });

  it("too few points in the range: refused", () => {
    expect(twoPhaseCorrelationLength(curves("exp", 10), { ...PLAN, range: { min: 2, max: 2.1 } }).issue).toMatch(/too few/);
  });
});

/**
 * The owner's CoFeSn 100 K x-ray G(r) (the JACS SI fit's data, 2.41–100 Å):
 * G_avg the P6/mmm model refit over the whole range, G_loc the Cmmm model refit
 * at 2.4–10 Å on the same data, both calculated by an independent Python
 * PDFfit2-like calculator (it reproduces PDFfit2's G_calc of the 100 K fit to
 * R = 0.0018). The Python profile fit gave ξ = 10.0 Å (1σ 9.1–11.1, 95 %
 * 8.1–12.4), d = 39.2 Å (37.0–41.5), gate 0.28, Δχ² 144.7 for the local term
 * and 127.3 for one that never fades (docs/reports/2026-12-08-xi-two-phase.md).
 * The curves are the owner's and not in the repository: set
 * MATERIA_XI_TWO_PHASE_CURVES to their JSON ({ x, yObs, yAvg, yLoc }) to run this.
 */
const COFESN = process.env.MATERIA_XI_TWO_PHASE_CURVES;
describe.skipIf(!COFESN || !existsSync(COFESN))("two-phase ξ: the CoFeSn 100 K cross-check", () => {
  it("gives the Python study's numbers", () => {
    const c = JSON.parse(readFileSync(COFESN!, "utf8")) as TwoPhaseCurves;
    const e = twoPhaseCorrelationLength(c, { range: { min: 2.4, max: 100 }, local: { min: 2.4, max: 10 }, width: 5, step: 5, qmax: 26 });
    const { exp, sphere } = e.fits!;
    expect(exp.length).toBeGreaterThan(9.9);
    expect(exp.length).toBeLessThan(10.2);
    expect(exp.interval.lo).toBeCloseTo(9.05, 1);
    expect(exp.interval.hi!).toBeCloseTo(11.2, 1);
    expect(exp.interval95.lo).toBeCloseTo(8.1, 1);
    expect(exp.interval95.hi!).toBeCloseTo(12.4, 1);
    expect(sphere.length).toBeGreaterThan(38.9);
    expect(sphere.length).toBeLessThan(39.4);
    expect(e.gate!.fraction).toBeCloseTo(0.28, 2);
    expect(e.support!.noLocal).toBeCloseTo(144.7, 0);
    expect(e.support!.persistent).toBeCloseTo(127.3, 0);
    expect(e.boxes[0]!.gamma).toBeCloseTo(1.028, 2);
  });
});
