import { describe, expect, it } from "vitest";
import { computeAgreementFactors } from "@/core/refinement/factors";
import { excludedPointMask, leftOutNote, selectPoints } from "@/core/refinement/pointSelection";
import { powderPointWeights } from "@/core/workflow/powder";
import { refine } from "@/core/refinement/engine";
import type { PowderPattern, PowderPoint } from "@/core/diffraction/types";
import { mulberry32 } from "@/core/refinement/multiStart";

/**
 * Which points count and with what weight. The known answers are worked by
 * hand from w = 1/σ² (the weighted mean Σwy/Σw and its χ²), or are the mean
 * the Poisson counts were drawn with.
 */

const patternOf = (y: readonly number[], sigma?: (y: number, i: number) => number | undefined): PowderPattern => ({
  id: "p", name: "invented", xUnit: "twoTheta", radiation: { kind: "xray", wavelength: 1.54 },
  points: y.map((yObs, i): PowderPoint => {
    const s = sigma?.(yObs, i);
    return { x: 10 + 0.02 * i, yObs, ...(s !== undefined ? { sigma: s } : {}) };
  }),
});

/** One constant fitted to a pattern with the fit's own weights: its value, N and χ². */
function constantFit(pattern: PowderPattern): { value: number; n: number; chi2: number } {
  const weights = powderPointWeights(pattern);
  const yObs = Float64Array.from(pattern.points.map((p) => p.yObs));
  const result = refine({
    parameters: [{ id: "c", label: "c", kind: "background", value: 1, initialValue: 1, fixed: false }],
    observations: yObs,
    weights,
    calculate: (v) => new Float64Array(yObs.length).fill(v.c!),
  });
  const value = result.parameters.c!;
  let chi2 = 0;
  weights.forEach((w, i) => { chi2 += w * (yObs[i]! - value) ** 2; });
  return { value, n: weights.filter((w) => w > 0).length, chi2 };
}

/** Poisson counts of a mean, by Knuth's product of uniforms. */
function poisson(mean: number, n: number, seed: number): number[] {
  const u = mulberry32(seed);
  const floor = Math.exp(-mean);
  return Array.from({ length: n }, () => {
    let k = -1;
    for (let p = 1; p > floor; p *= u()) k++;
    return k;
  });
}

const leftOut = (y: readonly number[], sigma?: (y: number, i: number) => number | undefined): number =>
  excludedPointMask(y, patternOf(y, sigma).points).filter(Boolean).length;

describe("rule 1: zeros of a file with no errors are counts", () => {
  it("0 1 0 0 2 0 1 0 0 1 fitted by a constant gives 8/19, N = 10, χ² = 63/19", () => {
    // w = 1 at 0 and 1, 1/2 at 2: Σw = 19/2, Σwy = 4, Σwy² = 5. Without the zeros: 8/7, N = 4.
    const fit = constantFit(patternOf([0, 1, 0, 0, 2, 0, 1, 0, 0, 1]));
    expect(fit.value).toBeCloseTo(8 / 19, 6);
    expect(fit.n).toBe(10);
    expect(fit.chi2).toBeCloseTo(63 / 19, 8);
  });

  it("no point of Poisson counts is left out, at any low mean", () => {
    for (const mean of [0.05, 0.3, 1, 2, 5]) expect(leftOut(poisson(mean, 4000, 7)), `mean ${mean}`).toBe(0);
  });

  it("keeps √y between 0 and 1, and gives a pattern without zeros the weights 1/√y² to the last bit", () => {
    const y = [0.04, 0.25, 0.9, 1, 3, 7.5, 400, -0.2, 1e-6];
    const before = y.map((v) => { const s = v > 0 ? Math.sqrt(v) : 1; return 1 / (s * s); });
    expect(Array.from(powderPointWeights(patternOf(y)))).toEqual(before);
    const given = y.map((_, i) => 0.1 + 0.3 * i);
    expect(Array.from(powderPointWeights(patternOf(y, (_, i) => given[i])))).toEqual(given.map((s) => 1 / (s * s)));
  });
});

describe("a value far below one count weighs as a zero does", () => {
  it.each([1e-308, 1e-305, 1e-11])("two points of %s beside 50 of 100 have weight 1, and wR is a number", (tiny) => {
    const p = patternOf([...new Array<number>(50).fill(100), tiny, tiny]);
    const w = powderPointWeights(p);
    expect([...w.slice(50)]).toEqual([1, 1]);
    const a = computeAgreementFactors(Float64Array.from(p.points.map((q) => q.yObs)), new Float64Array(52).fill(90), w, 1);
    // √[(50 × 0.01 × 10² + 2 × 90²)/(50 × 0.01 × 100²)].
    expect(a.rWeighted).toBeCloseTo(Math.sqrt(16250 / 5000), 12);
    // Its own error is used as it is, and it is not left out where a zero would be.
    expect(powderPointWeights(patternOf([100, 100, tiny], () => 2))[2]).toBe(0.25);
  });
});

describe("rule 2: zeros are fitted in raw counts only", () => {
  it("raw counts with errors: an error above 0 is used as it is, an error of 0 weighs one count", () => {
    const y = poisson(3, 400, 11);
    for (const [given, weight] of [[0, 1], [1, 1], [1.7, 1 / (1.7 * 1.7)]] as const) {
      const w = powderPointWeights(patternOf(y, (v) => (v === 0 ? given : Math.sqrt(v))));
      y.forEach((v, i) => expect(w[i], `point ${i}`).toBeCloseTo(v === 0 ? weight : 1 / v, 12));
    }
  });

  it("errors of √y rounded to the file's decimals are raw counts", () => {
    const y = poisson(3, 400, 11);
    for (const f of [1, 10, 100]) expect(leftOut(y, (v) => Math.round(f * Math.sqrt(v)) / f), `1/${f}`).toBe(0);
  });

  it("where one count is 100 units the zeros are left out, whatever error the file writes for them", () => {
    const y = poisson(0.5, 4000, 11).map((c) => 100 * c);
    const zeros = y.filter((v) => v === 0).length;
    for (const written of [0, 1, 100, undefined]) {
      const p = patternOf(y, (v) => (v === 0 ? written : 10 * Math.sqrt(v)));
      expect(selectPoints(y, p.points).reason.filter((r) => r === "unknownCount"), `${written}`).toHaveLength(zeros);
      // With σ = 1 for the zeros the constant came out at 0.007 for a true 50; without them it is above it, as before option B.
      expect(constantFit(p).value).toBeGreaterThan(100);
    }
    // One zero of σ = 1 between points of 100 ± 100.
    const one = [...new Array<number>(30).fill(100), 0, ...new Array<number>(30).fill(100)];
    expect(selectPoints(one, patternOf(one, (v) => (v === 0 ? 1 : 100)).points).reason[30]).toBe("unknownCount");
  });

  it("without errors whole numbers are counts, and other values are not", () => {
    const flat = Array.from({ length: 1000 }, (_, i) => 0.5 + 0.001 * (i % 7));
    const y = [...new Array<number>(30).fill(0), ...flat, ...new Array<number>(30).fill(0)];
    expect(selectPoints(y, null).reason.filter((r) => r === "unknownCount")).toHaveLength(60);
    // The padding took it to 0.488.
    expect(constantFit(patternOf(y)).value).toBeCloseTo(0.503, 3);
    expect(leftOut([0, 1, 0, 2.5, 0, 1])).toBe(3);
    expect(leftOut([0, 1, 0, 2, 0, 1])).toBe(0);
  });

  it("the raw-count test is 1 % wide: errors 0.4 % off √y pass, 0.6 % off (1.2 % in σ²) do not", () => {
    const y = [0, 4, 9, 16, 25, 36];
    expect(leftOut(y, (v) => 1.004 * Math.sqrt(v))).toBe(0);
    expect(leftOut(y, (v) => 1.006 * Math.sqrt(v))).toBe(1);
  });

  it("a zero without an error among points that have one is read as an error of 0", () => {
    const y = [0, 4, 9, 16, 25, 36];
    expect(leftOut(y, (v) => (v === 0 ? undefined : Math.sqrt(v)))).toBe(0);
    expect(leftOut(y, (v) => (v === 0 ? undefined : 3 * Math.sqrt(v)))).toBe(1);
  });
});

describe("rule 3: a repeated negative value is a mask", () => {
  it("−3 five times or more is left out, less often it is data", () => {
    expect(excludedPointMask([-3, -3, -3, -3, -3, -3, 10, 250, 40, 5], null)).toEqual([true, true, true, true, true, true, false, false, false, false]);
    expect(leftOut([-3, -3, -3, -3, 10, 250, 40, 5])).toBe(0);
    expect(leftOut([-0.4, 12, -0.1, 30, 0.2, 45])).toBe(0);
  });

  it("the mask is found beside many zeros, which hid it while one rule took both", () => {
    const y = [...new Array<number>(6).fill(-3), ...poisson(1, 400, 3)];
    expect(leftOut(y)).toBe(6);
    expect(selectPoints(y, null).maskValues).toEqual([-3]);
  });

  it("a second value that stands five times in a row is one too", () => {
    const y = [...new Array<number>(6).fill(-3), ...new Array<number>(5).fill(-4), ...new Array<number>(20).fill(50)];
    expect(leftOut(y)).toBe(11);
    expect(selectPoints(y, null).maskValues).toEqual([-3, -4]);
    expect(leftOut([...new Array<number>(6).fill(-3), ...new Array<number>(4).fill(-4), 50])).toBe(6);
  });

  it("scattered negative values of a background-subtracted pattern: only the commonest is lost", () => {
    const y = poisson(5, 4000, 13).map((c) => c - 5);
    const { reason, maskValues } = selectPoints(y, patternOf(y, () => 2.24).points);
    expect(maskValues).toEqual([-1]);
    expect(reason.filter((q) => q === "mask")).toHaveLength(y.filter((v) => v === -1).length);
  });
});

describe("rules 4 and 5: zeros judged padding", () => {
  it("1000 points of 400 followed by five zeros: 400, N = 1000", () => {
    // With the zeros at weight 1: 1000/(1000/400 + 5) = 133.33.
    const y = [...new Array<number>(1000).fill(400), 0, 0, 0, 0, 0];
    for (const sigma of [undefined, (v: number) => Math.sqrt(Math.max(v, 1))]) {
      const fit = constantFit(patternOf(y, sigma));
      expect(fit.value).toBeCloseTo(400, 8);
      expect(fit.n).toBe(1000);
    }
  });

  it("the threshold is run length × neighbouring median > 20", () => {
    const beside = (m: number, run: number): number => leftOut([...new Array<number>(40).fill(m), ...new Array<number>(run).fill(0)]);
    expect(beside(4, 5)).toBe(0); // 20
    expect(beside(4, 6)).toBe(6); // 24
    expect(beside(21, 1)).toBe(1);
  });

  it("the lower side decides: true zeros beside a peak are kept", () => {
    const y = [...poisson(0.3, 60, 5), ...new Array<number>(10).fill(0), ...new Array<number>(30).fill(500)];
    expect(leftOut(y)).toBe(0);
  });

  it("padding between the data and a mask is read from the data's side", () => {
    expect(leftOut([...new Array<number>(40).fill(400), 0, 0, 0, ...new Array<number>(10).fill(-3)])).toBe(13);
  });

  it("stray counts in the padding do not save it: 1000 of 400, ten zeros, a 1, ten zeros", () => {
    const step = (level: number, tail: readonly number[]): number[] => [...new Array<number>(1000).fill(level), ...tail];
    const ten = new Array<number>(10).fill(0);
    const y = step(400, [...ten, 1, ...ten]);
    expect(selectPoints(y, null).reason.slice(1000)).toEqual([...ten.map(() => "padding"), undefined, ...ten.map(() => "padding")]);
    // The stray count of 1 stays, at weight 1: (1000 + 1)/(1000/400 + 1). With the zeros: 42.6.
    const fit = constantFit(patternOf(y));
    expect(fit.n).toBe(1001);
    expect(fit.value).toBeCloseTo(286, 6);
    expect(leftOut([...step(400, [...ten, 1, 0, 0, 2, ...ten]), ...new Array<number>(30).fill(-3)])).toBe(52);
    // A dead stretch in the middle, with a stray count.
    expect(leftOut([...step(400, [...ten, 1, ...ten]), ...new Array<number>(40).fill(400)])).toBe(20);
    // Beside fewer than 10 counts it is kept: a peak's flank passes through such counts to a true background.
    expect(leftOut(step(8, [...ten, 1, ...ten]))).toBe(0);
  });

  it("a low background after a peak is not padding", () => {
    let zeros = 0;
    let lost = 0;
    for (let trial = 0; trial < 200; trial++) {
      const u = mulberry32(5000 + trial);
      const width = 3 + 25 * u();
      const y = Array.from({ length: 500 }, (_, i) => poisson(0.05 + 200 * Math.exp(-0.5 * ((i - 250) / width) ** 2), 1, 7919 * trial + i)[0]!);
      zeros += y.filter((v) => v === 0).length;
      lost += leftOut(y);
    }
    expect(zeros).toBeGreaterThan(50000);
    expect(lost).toBe(0);
  });

  it("is made on the whole pattern: a fit window does not change it", () => {
    // Five zeros between 1 and 100 counts are counts; seen from inside the window they would stand at an end, beside 100.
    const p: PowderPattern = { ...patternOf([]), points: [...new Array<number>(20).fill(1), 0, 0, 0, 0, 0, ...new Array<number>(75).fill(100)].map((yObs, i) => ({ x: 20 + 0.05 * i, yObs })) };
    expect(powderPointWeights(p, { min: 21, max: 24.95 }).filter((w) => w > 0)).toHaveLength(80);
  });

  it("drops no true zero of 300,000 Poisson counts, and catches all padding from a neighbouring mean of 25", () => {
    let zeros = 0;
    let wrong = 0;
    for (const mean of [0.02, 0.1, 0.3, 0.5, 0.7, 1, 1.5, 2, 3, 5]) {
      const y = poisson(mean, 30000, 100 + Math.round(100 * mean));
      zeros += y.filter((v) => v === 0).length;
      wrong += leftOut(y);
    }
    expect(zeros).toBeGreaterThan(130000);
    expect(wrong).toBe(0);
    for (let trial = 0; trial < 200; trial++) {
      expect(leftOut([...poisson(25, 60, 1000 + trial), 0]), `trial ${trial}`).toBe(1);
    }
  });

  it("fails on padding beside a low background: five zeros after 3 counts are kept, and pull the mean down", () => {
    const y = [...new Array<number>(40).fill(3), 0, 0, 0, 0, 0];
    expect(leftOut(y)).toBe(0);
    expect(constantFit(patternOf(y)).value).toBeCloseTo(40 / (40 / 3 + 5), 5); // 2.18 for 3
  });

  it("fails on true zeros in a valley between two broad peaks on a background near 0: a few per cent are left out", () => {
    let zeros = 0;
    let lost = 0;
    for (let trial = 0; trial < 40; trial++) {
      const y = Array.from({ length: 700 }, (_, i) => poisson(0.02 + 60 * (Math.exp(-0.5 * ((i - 150) / 25) ** 2) + Math.exp(-0.5 * ((i - 550) / 25) ** 2)), 1, 6007 * trial + i)[0]!);
      zeros += y.filter((v) => v === 0).length;
      lost += leftOut(y);
    }
    expect(lost / zeros).toBeGreaterThan(0.02);
    expect(lost / zeros).toBeLessThan(0.1);
  });

  it("fails on true zeros at an end where the counts rise at once: a scan that starts on a peak's flank", () => {
    const y = [...new Array<number>(10).fill(0), ...new Array<number>(20).fill(5), ...poisson(0.3, 100, 9)];
    expect(leftOut(y)).toBe(10);
  });
});

describe("the bias that stays (docs/LIMITATIONS.md, Low counts)", () => {
  it("weights from the observed counts read a flat background of 2 to 5 counts low by 32 to 24 %", () => {
    // The fit tends to Σₖ P(k)·k·w(k) / Σₖ P(k)·w(k), P Poisson and w = 1/max(k, 1): 1.364 at 2 counts, 3.780 at 5.
    for (const mean of [2, 5]) {
      let p = Math.exp(-mean), sw = p, swy = 0;
      for (let k = 1; k < 60; k++) { p *= mean / k; sw += p / k; swy += p; }
      const fit = constantFit(patternOf(poisson(mean, 40000, 21)));
      expect(fit.n).toBe(40000);
      expect(Math.abs(fit.value / (swy / sw) - 1), `mean ${mean}`).toBeLessThan(0.015);
      expect(1 - swy / sw / mean).toBeCloseTo(mean === 2 ? 0.318 : 0.244, 3);
    }
  });
});

describe("the bias on a weak peak", () => {
  it("on a background of 1 count the area reads 25 % low at a height of 5 counts, 38 % low at 1", () => {
    // Expected values: the two-parameter least squares with Σₖ P(k)·w(k) and Σₖ P(k)·k·w(k) at each point's own mean.
    const shape = Array.from({ length: 61 }, (_, i) => Math.exp(-0.5 * ((i - 30) / 4) ** 2));
    const u = mulberry32(17);
    for (const [height, expected] of [[5, 0.75], [1, 0.62]] as const) {
      const y: number[] = [];
      for (let r = 0; r < 1500; r++) for (const g of shape) {
        const floor = Math.exp(-(1 + height * g));
        let k = -1;
        for (let p = 1; p > floor; p *= u()) k++;
        y.push(k);
      }
      const w = powderPointWeights(patternOf(y));
      let a = 0, b = 0, c = 0, p = 0, q = 0;
      y.forEach((v, i) => { const g = shape[i % 61]!; a += w[i]!; b += w[i]! * g; c += w[i]! * g * g; p += w[i]! * v; q += w[i]! * v * g; });
      expect((a * q - b * p) / (a * c - b * b) / height, `height ${height}`).toBeGreaterThan(expected - 0.02);
      expect((a * q - b * p) / (a * c - b * b) / height, `height ${height}`).toBeLessThan(expected + 0.02);
    }
  });
});

describe("the page's words", () => {
  const x = (n: number): number[] => Array.from({ length: n }, (_, i) => i);
  it("says how many points are left out inside the window, and why", () => {
    const y = [...new Array<number>(6).fill(-3), ...new Array<number>(40).fill(400), 0, 0];
    const s = selectPoints(y, null);
    expect(leftOutNote(s, x(48), null)!.line).toBe("8 points are left out of the fit and wR: 6 at the repeated value −3 (a mask), 2 zeros judged padding.");
    expect(leftOutNote(s, x(48), { min: 6, max: 46 })!.line).toBe("1 point is left out of the fit and wR: 1 zero judged padding.");
    expect(leftOutNote(s, x(48), { min: 6, max: 45 })).toBeNull();
  });
  it("says that padding is a judgment, and that nothing brings the zeros back yet", () => {
    const y = [...new Array<number>(40).fill(400), 0, 0];
    const { detail } = leftOutNote(selectPoints(y, null), x(42), null)!;
    expect(detail).toContain("This is a rule of thumb, and it can take true zeros beside a steep rise.");
    expect(detail).toContain("There is no way yet to keep the zeros left out here; changing the fit range does not bring them back.");
  });
  it("names zeros in data that are not raw counts, and several masks", () => {
    const y = [0, 4, 9, 16, 25, 36];
    const n = leftOutNote(selectPoints(y, patternOf(y, (v) => 3 * Math.sqrt(v)).points), x(6), null)!;
    expect(n.line).toBe("1 point is left out of the fit and wR: 1 zero in data that are not raw counts.");
    expect(n.detail).toContain("To fit them, load the raw counts.");
    const two = [...new Array<number>(6).fill(-3), ...new Array<number>(5).fill(-4), 50];
    expect(leftOutNote(selectPoints(two, null), x(12), null)!.line).toBe("11 points are left out of the fit and wR: 11 at the repeated values −3 and −4 (a mask).");
  });
});

describe("wR over the selection", () => {
  it("counts the zeros in N − P and R_exp", () => {
    const p = patternOf([0, 1, 0, 0, 2, 0, 1, 0, 0, 1]);
    const a = computeAgreementFactors(Float64Array.from(p.points.map((q) => q.yObs)), new Float64Array(10).fill(8 / 19), powderPointWeights(p), 1);
    expect(a.goodnessOfFit! ** 2).toBeCloseTo(63 / 19 / 9, 8);
  });
});
