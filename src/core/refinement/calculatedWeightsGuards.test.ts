/**
 * What compares two fits when each is weighed by its own curve (the switch on,
 * pointSelection.ts `curveSigma`): one quantity, the one the fit minimises.
 *
 * Known answers. For counts y about a curve c, −ln L = Σ (c − y·ln c) up to a
 * constant of the data. For [0,0,0,4,2,2,2,2] a constant fits at the mean,
 * 1.5: −ln L = 12 − 12·ln 1.5 = 7.134; a step at the fifth point fits at the
 * two halves' means, 1 and 2: 12 − 8·ln 2 = 6.455. Freeing the step is the
 * better fit, though wR, each at its own curve's weights, goes up.
 */
import { describe, expect, it } from "vitest";
import type { PowderPattern } from "@/core/diffraction/types";
import { refine, type RefinementProblem } from "@/core/refinement/engine";
import { fitMomentsWithRestarts, noiseOf } from "@/core/magnetic/momentRestarts";
import { refineMultiStart } from "@/core/refinement/multiStart";
import { curveMisfit, curveSigma, selectPoints } from "@/core/refinement/pointSelection";
import { refineStaged } from "@/core/refinement/staged";
import type { RefinementParameter } from "@/core/refinement/types";
import { notRawCounts, powderWeighting } from "@/core/workflow/powder";

const COUNTS = [0, 0, 0, 4, 2, 2, 2, 2];
const patternOf = (y: readonly number[], sigma?: readonly (number | undefined)[]): PowderPattern => ({ id: "p", name: "p", xUnit: "twoTheta", radiation: { kind: "neutron", wavelength: 1.5 }, points: y.map((yObs, x) => ({ x, yObs, ...(sigma?.[x] !== undefined ? { sigma: sigma[x]! } : {}) })) });
const hasRawCounts = (p: PowderPattern): boolean => notRawCounts(p) === undefined;
const row = (id: string, value: number, fixed = false): RefinementParameter => ({ id, label: id, kind: id === "b" ? "background" : "scale", value, initialValue: value, fixed });
const step = (on: boolean) => (parameters: readonly RefinementParameter[]): RefinementProblem => ({
  parameters,
  observations: Float64Array.from(COUNTS),
  ...powderWeighting(patternOf(COUNTS), undefined, { calculatedWeights: on }),
  calculate: (v) => Float64Array.from(COUNTS, (_, i) => v.b! + (i >= 4 ? v.h! : 0)),
});
const STAGES = [{ name: "b", select: (p: RefinementParameter) => p.id === "b" }, { name: "h", select: (p: RefinementParameter) => p.id === "h" }];
const minusLnL = (v: Readonly<Record<string, number>>): number => COUNTS.reduce((s, y, i) => { const c = v.b! + (i >= 4 ? v.h! : 0); return s + c - y * Math.log(c); }, 0);

describe("the staged guard and the restarts compare what the fit minimises", () => {
  it("a stage that raises the likelihood is kept, though its wR goes up", () => {
    const out = refineStaged([row("b", 1.2), row("h", 0)], step(true), STAGES);
    const [first, second] = out.stages;
    expect(second!.rejected).toBeUndefined();
    expect(minusLnL(first!.result.parameters)).toBeCloseTo(7.134, 3);
    expect(minusLnL(second!.result.parameters)).toBeCloseTo(6.455, 2);
    expect(second!.result.agreement.rWeighted!).toBeGreaterThan(first!.result.agreement.rWeighted! + 0.02);
    expect(out.parameters.find((p) => p.id === "h")!.value).toBeCloseTo(1, 1);
    // −2 ln L of the two fits, by what the results carry.
    expect(first!.result.minimised!.misfit - second!.result.minimised!.misfit).toBeCloseTo(2 * (7.134 - 6.455), 2);
  });

  it("the same of the restarts, a page's and the magnetic ranking's", async () => {
    const without = refine(step(true)([row("b", 1.2), row("h", 0, true)]));
    const better = refine(step(true)([row("b", 1.2), row("h", 0.5)]));
    expect(better.history.at(-1)!.chiSquared).toBeGreaterThan(without.history.at(-1)!.chiSquared);
    let start = 0;
    const kept = await refineMultiStart([row("b", 1.2), row("h", 0)], async (parameters) => ({ parameters: [...parameters], final: start++ === 0 ? without : better }), { restarts: 1 });
    expect([kept.bestStartIndex, kept.improved]).toEqual([1, true]);
    start = 0;
    const moments = await fitMomentsWithRestarts([row("h", 1)], () => { const r = start++ === 0 ? without : better; return { values: r.parameters, agreement: r.agreement.rWeighted!, ...noiseOf(r) }; }, { restarts: 1 });
    expect(moments.bestStart).toBe(1);
    expect(noiseOf(better)).toEqual({ chi2: better.minimised!.misfit, dof: 6, misfit: better.minimised!.misfit });
  });

  it("off: no such quantity on the result, and the guard reads wR as before", () => {
    const out = refineStaged([row("b", 1.2), row("h", 0)], step(false), STAGES);
    for (const s of out.stages) expect("minimised" in s.result).toBe(false);
    expect(Object.keys(noiseOf(out.final!)).sort()).toEqual(["chi2", "dof"]);
  });
});

describe("the quantity the fit minimises", () => {
  const at = (y: number, c: number): number => curveMisfit(selectPoints([y], null), [y], [c], [true]);

  it("is −2 ln L where the curve is within 5σ and at 1 count or more", () => {
    for (const [y, a, b] of [[4, 1.5, 6], [100, 90, 130], [0, 1, 7], [3, 3, 9]] as const) {
      const lnL = (c: number): number => -2 * (c - y * Math.log(c));
      expect(at(y, b) - at(y, a)).toBeCloseTo(lnL(a) - lnL(b), 9);
    }
    expect(at(7, 7)).toBe(0);
  });

  it("has everywhere the slope the fit's weights solve for, −2 (y − c)/σ², and no jump: at the floor of 1 and at 5σ too", () => {
    for (const y of [0, 1, 3, 5, 6, 8, 40, 2000]) {
      const selection = selectPoints([y], null);
      for (let k = -40; k < 400; k++) {
        const c = (k + 0.37) * Math.max(y, 4) / 40;
        const h = 1e-5 * Math.max(1, Math.abs(c));
        const s = curveSigma(selection, [y], [c], true)[0]!;
        const slope = (at(y, c + h) - at(y, c - h)) / (2 * h);
        // At a change of rule within the step the slope is between the two.
        if (curveSigma(selection, [y], [c + h], true)[0]! !== curveSigma(selection, [y], [c - h], true)[0]! && Math.abs(slope + (2 * (y - c)) / s ** 2) > 1e-3 * (1 + Math.abs(slope))) {
          expect(Math.abs(at(y, c + h) - at(y, c - h))).toBeLessThan(1e-3 * (1 + at(y, c)));
          continue;
        }
        expect(slope).toBeCloseTo((-2 * (y - c)) / s ** 2, 3);
      }
    }
  });

  it("a curve that is not finite: the observed σ, so no weight of 0 beside a positive one, and no finite misfit", () => {
    const y = [100, 100, 100];
    const s = curveSigma(selectPoints(y, null), y, [Infinity, -Infinity, NaN], true);
    expect(s).toEqual([10, 10, 10]);
    const w = powderWeighting(patternOf(y), undefined, { calculatedWeights: true });
    expect([...w.weightsAt!(Float64Array.from([Infinity, 100, NaN]))].every((v) => v > 0)).toBe(true);
    expect(Number.isFinite(at(100, Infinity))).toBe(false);
  });
});

describe("raw counts: every σ is √y as the file writes it, or there is none", () => {
  const Y = [100, 90, 110, 12, 1000];
  const root = Y.map(Math.sqrt);
  const put = (i: number, v: number | undefined): (number | undefined)[] => root.map((s, k) => (k === i ? v : s));
  const written = (f: (s: number) => string): number[] => root.map((s) => Number(f(s)));

  it.each([
    ["none given", undefined],
    ["√y", root],
    ["to 3 decimals", written((s) => s.toFixed(3))],
    ["to 1 decimal", written((s) => s.toFixed(1))],
    ["to 4 figures", written((s) => s.toPrecision(4))],
    ["in 32 bits", root.map(Math.fround)],
    ["one of them left out", put(2, undefined)],
  ])("%s: yes", (_, sigma) => expect(hasRawCounts(patternOf(Y, sigma))).toBe(true));

  it.each([
    ["one σ ten times √y", put(4, 316)],
    ["one a little off", put(0, 10.5)],
    ["one 0", put(3, 0)],
    ["one below 0", put(3, -1)],
    ["all 2 % off", root.map((s) => 1.02 * s)],
    ["all 1", Y.map(() => 1)],
    // Whole σ say nothing of their rounding: √y exactly, or refused.
    ["√y rounded to whole numbers", written((s) => s.toFixed(0))],
  ])("%s: no", (_, sigma) => expect(hasRawCounts(patternOf(Y, sigma))).toBe(false));

  it("Codex's pattern: four σ of 10 and one of 100 on 100 counts; the fit then has the file's weights", () => {
    const p = patternOf([100, 100, 100, 100, 100], [10, 10, 10, 10, 100]);
    expect(hasRawCounts(p)).toBe(false);
    const w = powderWeighting(p, undefined, { calculatedWeights: true });
    expect(w.weightsAt).toBeUndefined();
    expect([...w.weights]).toEqual([0.01, 0.01, 0.01, 0.01, 0.0001].map((v) => expect.closeTo(v, 12)));
  });

  it("a σ that no rounding of √y gives, in a column of whole ones: 0.5 for 1 count; the constant stays where the file's weights put it", () => {
    const p = patternOf([1, 1, 4, 4, 1], [1, 1, 2, 2, 0.5]);
    expect(notRawCounts(p)).toBe("σ is not √y at one point (y = 1 with σ = 0.5)");
    const constant = refine({ parameters: [row("b", 2)], observations: Float64Array.from([1, 1, 4, 4, 1]), ...powderWeighting(p, undefined, { calculatedWeights: true }), calculate: (v) => new Float64Array(5).fill(v.b!) });
    // Σ y/σ² / Σ 1/σ² = (1 + 1 + 1 + 1 + 4)/(1 + 1 + ¼ + ¼ + 4) = 8/6.5; the plain mean is 2.2.
    expect(constant.parameters.b!).toBeCloseTo(8 / 6.5, 5);
  });

  it.each([
    ["2 for √5 = 2.236 in whole σ", [1, 1, 4, 4, 5], [1, 1, 2, 2, 2]],
    ["9 for √90 = 9.487 in whole σ", [100, 100, 100, 400, 90], [10, 10, 10, 20, 9]],
    ["1.5 for 1 count", [1, 1, 4, 4, 1], [1, 1, 2, 2, 1.5]],
    ["0.9 for 1 count", [1, 1, 4, 4, 1], [1, 1, 2, 2, 0.9]],
    ["2.3 for √5 = 2.236 to 1 decimal", [1, 4, 9, 9, 5], [1, 2, 3, 3, 2.3]],
    ["2 for √5 beside σ of 2 decimals", [1, 2, 3, 9, 5], [1, 1.41, 1.73, 3, 2]],
    ["31.7 for √1000 = 31.62 to 3 figures", [100, 90, 110, 12, 1000], [10, 9.49, 10.5, 3.46, 31.7]],
  ] as [string, number[], number[]][])("%s: no", (_, y, sigma) => expect(hasRawCounts(patternOf(y, sigma))).toBe(false));

  it.each([
    ["2 decimals", (s: number) => Number(s.toFixed(2))],
    ["3 figures", (s: number) => Number(s.toPrecision(3))],
    ["3 figures, some left out", (s: number, i: number) => (i % 3 === 0 ? undefined : Number(s.toPrecision(3)))],
    ["exact, some left out", (s: number, i: number) => (i % 3 === 0 ? undefined : s)],
  ] as [string, (s: number, i: number) => number | undefined][])("√y to %s, of every count from 1 to 3000: yes", (_, f) => {
    const y = Array.from({ length: 3000 }, (_, i) => i + 1);
    expect(notRawCounts(patternOf(y, y.map((v, i) => f(Math.sqrt(v), i))))).toBeUndefined();
  });

  it("whole σ that are √y exactly: yes", () => expect(hasRawCounts(patternOf([1, 1, 4, 4, 100], [1, 1, 2, 2, 10]))).toBe(true));

  it("a point of 0 counts has σ 0 or 1 or none; any other is no raw count's", () => {
    for (const s of [0, 1, undefined]) expect(hasRawCounts(patternOf([...Y, 0], [...root, s]))).toBe(true);
    expect(hasRawCounts(patternOf([...Y, 0], [...root, 50]))).toBe(false);
  });
});
