/**
 * Raw counts weighed by the calculated curve (pointSelection.ts `curveSigma`,
 * engine.ts `weightsAt`): the user's switch, off by default.
 *
 * Known answers. With σ² = y_calc the fit solves Σ (y_o − y_c)/y_c · ∂y_c = 0, the
 * maximum of the Poisson likelihood: a constant is the plain mean of the
 * counts, and in any fit with a free overall scale Σ y_c = Σ y_o. Neither needs
 * this code. The truth of the other cases is the mean the counts were drawn from.
 */
import { describe, expect, it } from "vitest";
import type { PowderPattern } from "@/core/diffraction/types";
import { refine, refineParallel, weightedAtStart, type RefinementProblem } from "@/core/refinement/engine";
import { computeAgreementFactors } from "@/core/refinement/factors";
import { mulberry32 } from "@/core/refinement/multiStart";
import { curveSigma, selectPoints } from "@/core/refinement/pointSelection";
import type { RefinementParameter } from "@/core/refinement/types";
import { powderPointWeights, powderWeighting } from "@/core/workflow/powder";

const N = 2000;
const X = Array.from({ length: N }, (_, i) => i);
const line = (c: number) => (x: number): number => Math.exp(-0.5 * ((x - c) / 6) ** 2);
const LINES = X.map((x) => { let s = 0; for (let c = 100; c < N; c += 200) s += line(c)(x); return s; });
/** Peaks no model below has. */
const FOREIGN = X.map((x) => line(450)(x) + line(1050)(x));

function poisson(u: () => number, mean: number): number {
  // In parts, so that e^−mean does not underflow.
  let k = 0;
  for (let left = mean; left > 0; left -= 50) {
    const floor = Math.exp(-Math.min(left, 50));
    for (let p = u(); p > floor; p *= u()) k++;
  }
  return k;
}
const counts = (seed: number, mean: (i: number) => number): number[] => { const u = mulberry32(seed); return X.map((_, i) => poisson(u, mean(i))); };
const patternOf = (y: readonly number[], sigma?: (v: number) => number): PowderPattern => ({ id: "p", name: "p", xUnit: "twoTheta", radiation: { kind: "neutron", wavelength: 1.5 }, points: y.map((yObs, x) => ({ x, yObs, ...(sigma ? { sigma: sigma(yObs) } : {}) })) });
const row = (id: string, value: number, fixed = false): RefinementParameter => ({ id, label: id, kind: "background", value, initialValue: value, fixed });
/** The user's switch on (the profile's `calculatedWeights`); off is main's fit, tested last. */
const ON = { calculatedWeights: true };
/** A flat background and peaks of one height at known places. */
function problemOf(pattern: PowderPattern, start: { bg: number; h?: number }): RefinementProblem {
  return {
    parameters: [row("bg", start.bg), row("h", start.h ?? 0, start.h === undefined)],
    observations: Float64Array.from(pattern.points.map((p) => p.yObs)),
    ...powderWeighting(pattern, undefined, ON),
    calculate: (v) => Float64Array.from(LINES, (p) => v.bg! + v.h! * p),
  };
}
const byObserved = ({ weightsAt: _curve, ...problem }: RefinementProblem): RefinementProblem => problem;
const mean = (v: readonly number[]): number => v.reduce((a, b) => a + b, 0) / v.length;

describe("σ beside a calculated curve", () => {
  it("√y_calc in raw counts; the observed value's own more than 5σ from the curve; never below 1", () => {
    const y = [3, 0, 100, 151, 40, 0, 7, 1];
    const calc = [2, 2, 100, 100, 100, -0.5, 1, NaN];
    const s = curveSigma(selectPoints(y, null), y, calc, true);
    // 151 and 40 are 5.1σ and 6σ from 100, 7 is 6σ from 1. At −0.5 the floor, 1; with no curve, the observed.
    [2, 2, 100, 151, 40, 1, 7, 1].forEach((variance, i) => expect(s[i]! ** 2).toBeCloseTo(variance, 12));
  });

  it("leaves data that are not raw counts, and their fit, as they were", () => {
    for (const p of [patternOf([1.5, 2, 0.5, 3]), patternOf([10, 20, 30, 40], () => 1), patternOf([5, -1, 4, 3])]) {
      const y = p.points.map((q) => q.yObs);
      const selection = selectPoints(y, p.points);
      expect(selection.notRawCounts).toBeTruthy();
      expect(curveSigma(selection, y, [9, 9, 9, 9], true)).toBe(selection.sigma);
      expect(powderWeighting(p, undefined, ON).weightsAt).toBeUndefined();
    }
    // Counts with their √y, exact or rounded, are raw counts, and so are counts beside GSAS's mask.
    for (const p of [patternOf([4, 9, 16, 25], Math.sqrt), patternOf([4, 9, 16, 25]), patternOf([-3, -3, -3, -3, -3, 4, 9])]) expect(selectPoints(p.points.map((q) => q.yObs), p.points).notRawCounts).toBeUndefined();
  });

  it("weighs the same points: nothing left out, outside the window or masked comes in; restraint rows keep their weight", () => {
    const p = patternOf([-3, -3, -3, -3, -3, 4, 9, 5]);
    const w = powderWeighting(p, { max: 6 }, ON, [{ target: 1, weight: 400 }]);
    expect([...w.weights]).toEqual([0, 0, 0, 0, 0, 1 / 4, 1 / 9, 0, 400].map((v) => expect.closeTo(v, 12)));
    expect([...w.weightsAt!(new Float64Array(9).fill(8))]).toEqual([0, 0, 0, 0, 0, 1 / 8, 1 / 8, 0, 400].map((v) => expect.closeTo(v, 12)));
  });
});

describe("a fit of raw counts", () => {
  it("a constant is the plain mean of the counts", () => {
    for (const truth of [1, 2, 5, 100]) {
      const y = counts(11, () => truth);
      const r = refine(problemOf(patternOf(y), { bg: 3 * truth }));
      // Within the fit's own convergence; and a point beyond 5σ keeps its own weight: at a mean of 1
      // that is one count in 10⁴, a 7 here, which counts 1/7 and moves the constant by 6·(1 − 1/7)/2000 = 0.0026.
      expect(Math.abs(r.parameters.bg! - mean(y))).toBeLessThan((truth === 1 ? 0.25 : 0.1) * r.esd.bg!);
      expect(r.agreement.goodnessOfFit!).toBeCloseTo(1, 1);
    }
  });

  it("the background and the peaks' height come out within their errors, where the observed weights read many esds low", () => {
    for (const [bg, h, wasLow] of [[1, 5, 0.2], [2, 20, 0.25], [5, 50, 0.2]] as const) {
      const fits = Array.from({ length: 12 }, (_, k) => {
        const problem = problemOf(patternOf(counts(100 + k, (i) => bg + h * LINES[i]!)), { bg: 2 * bg, h: h / 2 });
        return { now: refine(problem), was: refine(byObserved(problem)) };
      });
      const off = (id: string, truth: number): number => (mean(fits.map((f) => f.now.parameters[id]!)) - truth) / (mean(fits.map((f) => f.now.esd[id]!)) / Math.sqrt(fits.length));
      expect(Math.abs(off("bg", bg))).toBeLessThan(3.5);
      expect(Math.abs(off("h", h))).toBeLessThan(3.5);
      expect(1 - mean(fits.map((f) => f.was.parameters.bg!)) / bg).toBeGreaterThan(wasLow);
    }
  }, 60_000);

  it("peaks the model lacks do not take the background with them", () => {
    const bg = 100;
    const problem = problemOf(patternOf(counts(7, (i) => bg + 1000 * LINES[i]! + 2000 * FOREIGN[i]!)), { bg, h: 1000 });
    const { weightsAt: _ours, ...rest } = problem;
    const plain = refine({ ...rest, weightsAt: (calc) => calc.map((v) => 1 / Math.max(v, 1)) });
    // σ² = y_calc for every point: 35 % high. With the rule: 3 to 4 %, as near as by the observed counts.
    expect(plain.parameters.bg!).toBeGreaterThan(1.3 * bg);
    expect(refine(problem).parameters.bg!).toBeLessThan(1.05 * bg);
    expect(refine(problem).agreement.goodnessOfFit!).toBeLessThan(0.4 * plain.agreement.goodnessOfFit!);
  });
});

describe("the weights follow the fit", () => {
  const y = counts(3, (i) => 2 + 20 * LINES[i]!);
  const problem = problemOf(patternOf(y), { bg: 5, h: 5 });

  it("to where they are those of its curve: a second fit from there moves nothing, and Σ y_calc = Σ y_obs", () => {
    const r = refine(problem);
    expect(r.status).toBe("converged");
    const again = refine({ ...problem, parameters: problem.parameters.map((p) => ({ ...p, value: r.parameters[p.id]! })) });
    for (const id of ["bg", "h"]) expect(Math.abs(again.parameters[id]! - r.parameters[id]!)).toBeLessThan(0.05 * r.esd[id]!);
    const calc = problem.calculate(r.parameters);
    expect(Math.abs(calc.reduce((a, b) => a + b, 0) / y.reduce((a, b) => a + b, 0) - 1)).toBeLessThan(2e-3);
  });

  it("so that wR and GoF are at the weights of the final curve, as every reader of the curve makes them", () => {
    const r = refine(problem);
    const calc = problem.calculate(r.parameters);
    expect(r.agreement).toEqual(computeAgreementFactors(problem.observations, calc, problem.weightsAt!(calc), 2));
  });

  it("at the cost of a fit whose weights are held: about as many cycles, no extra evaluations in one", () => {
    const evaluations = (p: RefinementProblem): [number, number] => { let n = 0; const r = refine({ ...p, calculate: (v) => { n++; return p.calculate(v); } }); return [n, r.history.length]; };
    const [n, cycles] = evaluations(problem);
    const [held, heldCycles] = evaluations(byObserved(problem));
    expect(cycles).toBeLessThanOrEqual(heldCycles + 2);
    expect(n / cycles).toBeLessThanOrEqual((held / heldCycles) * 1.2);
    for (const maxIterations of [1, 2, 3]) expect(refine(problem, { maxIterations }).history.length).toBeLessThanOrEqual(maxIterations);
  });

  it("the same under the parallel driver, bit for bit", async () => {
    const evaluator = { evaluate: async (sets: readonly Record<string, number>[]) => sets.map((v) => problem.calculate(v)) };
    expect(await refineParallel(problem, {}, evaluator)).toEqual(refine(problem));
  });

  it("no free row: the curve is scored with its own weights", () => {
    const held = { ...problem, parameters: problem.parameters.map((p) => ({ ...p, fixed: true })) };
    const calc = problem.calculate({ bg: 5, h: 5 });
    expect(refine(held).agreement).toEqual(computeAgreementFactors(problem.observations, calc, problem.weightsAt!(calc), 0));
    const start = weightedAtStart(problem);
    expect(start.weightsAt).toBeUndefined();
    expect([...start.weights]).toEqual([...problem.weightsAt!(calc)]);
  });
});

describe("the switch off, the default", () => {
  it("raw counts have the weights of their observed values and no others: the problem is the one there was before the switch", () => {
    const y = counts(3, (i) => 2 + 20 * LINES[i]!);
    const pattern = patternOf(y);
    for (const profile of [{}, { calculatedWeights: false }]) {
      const w = powderWeighting(pattern, { max: 1500 }, profile);
      expect(Object.keys(w)).toEqual(["weights"]);
      expect(w.weights).toEqual(powderPointWeights(pattern, { max: 1500 }));
    }
    const selection = selectPoints(y, pattern.points);
    expect(selection.notRawCounts).toBeUndefined();
    for (const off of [undefined, false]) expect(curveSigma(selection, y, y, off)).toBe(selection.sigma);
  });
});
