import { describe, expect, it } from "vitest";
import { applyExclusionMask, fitRangeMask, weightsFromSigma, computeAgreementFactors } from "@/core/refinement/factors";
import { excludedPointMask } from "@/core/refinement/pointSelection";

describe("fitRangeMask", () => {
  const xs = [10, 20, 30, 40, 50];

  it("excludes points outside an inclusive window", () => {
    expect(fitRangeMask(xs, { min: 20, max: 40 })).toEqual([true, false, false, false, true]);
  });

  it("leaves a side unrestricted when its bound is omitted", () => {
    expect(fitRangeMask(xs, { min: 30 })).toEqual([true, true, false, false, false]);
    expect(fitRangeMask(xs, { max: 30 })).toEqual([false, false, false, true, true]);
  });

  it("excludes nothing for an undefined or empty range", () => {
    expect(fitRangeMask(xs, undefined).every((m) => !m)).toBe(true);
    expect(fitRangeMask(xs, {}).every((m) => !m)).toBe(true);
  });
});

describe("applyExclusionMask + agreement", () => {
  it("zeroes masked weights and excludes them from R factors", () => {
    const yObs = Float64Array.from([-3, -3, -3, -3, -3, 100, 90, 110]);
    const yCalc = Float64Array.from([999, 999, 999, 999, 999, 100, 90, 110]); // perfect on real points, garbage on masked
    const mask = excludedPointMask(Array.from(yObs), null);
    const weights = applyExclusionMask(weightsFromSigma(Array.from({ length: yObs.length }, () => undefined)), mask);
    for (let i = 0; i < 5; i++) expect(weights[i]).toBe(0);
    const a = computeAgreementFactors(yObs, yCalc, weights, 1);
    // Masked points are excluded, so the fit reads as perfect.
    expect(a.rFactor).toBeCloseTo(0, 10);
    expect(a.rWeighted).toBeCloseTo(0, 10);
  });
});
