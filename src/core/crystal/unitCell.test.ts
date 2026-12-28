import { describe, it, expect } from "vitest";
import type { UnitCell } from "@/core/crystal/types";
import {
  cellVolume,
  reciprocalTensorA,
  dSpacing,
  qMagnitude,
  orthogonalizationMatrix,
  withinDistance,
} from "@/core/crystal/unitCell";

/**
 * Golden values taken directly from the GSAS-II refinement output
 * (data/isothermal_hex/Untitled.lst): the refined Mn₃Ga hexagonal phase and the
 * MnO cubic impurity phase. These pin the metric-tensor and volume math to an
 * established tool.
 */
const mn3gaHex: UnitCell = { a: 5.413171, b: 5.413171, c: 4.364621, alpha: 90, beta: 90, gamma: 120 };
const mnoCubic: UnitCell = { a: 4.450147, b: 4.450147, c: 4.450147, alpha: 90, beta: 90, gamma: 90 };

describe("unitCell — validated against GSAS-II .lst", () => {
  it("reproduces the Mn₃Ga hexagonal cell volume (GSAS: 110.759 Å³)", () => {
    expect(cellVolume(mn3gaHex)).toBeCloseTo(110.759, 2);
  });

  it("reproduces the MnO cubic cell volume (GSAS: 88.130 Å³)", () => {
    expect(cellVolume(mnoCubic)).toBeCloseTo(88.13, 2);
  });

  it("reproduces the Mn₃Ga reciprocal metric tensor A (GSAS values)", () => {
    // GSAS: A11=A22=A12=0.045502499, A33=0.052493673, A13=A23=0.
    const A = reciprocalTensorA(mn3gaHex);
    expect(A.a11).toBeCloseTo(0.045502499, 6);
    expect(A.a22).toBeCloseTo(0.045502499, 6);
    expect(A.a33).toBeCloseTo(0.052493673, 6);
    expect(A.a12).toBeCloseTo(0.045502499, 6);
    expect(A.a13).toBeCloseTo(0, 8);
    expect(A.a23).toBeCloseTo(0, 8);
  });

  it("reproduces the MnO cubic reciprocal metric tensor A (GSAS: 0.050495334)", () => {
    const A = reciprocalTensorA(mnoCubic);
    expect(A.a11).toBeCloseTo(0.050495334, 6);
    expect(A.a12).toBeCloseTo(0, 8);
  });
});

describe("unitCell — internal consistency", () => {
  it("computes d-spacing consistent with 1/d² from the tensor", () => {
    const d = dSpacing(mn3gaHex, 1, 0, 0);
    // For hexagonal (100): 1/d² = A11 → d = 1/√A11.
    expect(d).toBeCloseTo(1 / Math.sqrt(0.045502499), 4);
  });

  it("relates |Q| and d by |Q| = 2π/d", () => {
    const q = qMagnitude(mn3gaHex, 1, 1, 0);
    const d = dSpacing(mn3gaHex, 1, 1, 0);
    expect(q).toBeCloseTo((2 * Math.PI) / d, 8);
  });

  it("orthogonalization matrix preserves the a-axis length", () => {
    const m = orthogonalizationMatrix(mnoCubic);
    // For a cubic cell M is diagonal with a on the diagonal.
    expect(m[0][0]).toBeCloseTo(4.450147, 5);
    expect(m[1][1]).toBeCloseTo(4.450147, 5);
    expect(m[2][2]).toBeCloseTo(4.450147, 5);
  });
});

describe("withinDistance", () => {
  it("agrees with every image in the neighbouring cells, in oblique cells too", () => {
    // A small deterministic generator (mulberry32).
    let seed = 318;
    const random = (): number => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    let [near, notRounded] = [0, 0];
    for (let n = 0; n < 3000; n++) {
      // Short, strongly oblique cells against a long distance: there the nearest image is often not the rounded one.
      const cell: UnitCell = { a: 3 + 5 * random(), b: 3 + 5 * random(), c: 3 + 5 * random(), alpha: 65 + 20 * random(), beta: 65 + 20 * random(), gamma: 30 + 120 * random() };
      if (!(cellVolume(cell) > 5)) continue;
      const m = orthogonalizationMatrix(cell);
      const length = (f: readonly number[]): number => Math.hypot(...m.map((row) => row[0]! * f[0]! + row[1]! * f[1]! + row[2]! * f[2]!));
      const [a, b] = [0, 1].map(() => [0, 1, 2].map(() => 4 * random() - 2) as [number, number, number]) as [[number, number, number], [number, number, number]];
      const d = b.map((x, i) => x - a[i]!);
      const rounded = d.map((x) => x - Math.round(x));
      let shortest = Infinity;
      for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) for (let k = -4; k <= 4; k++) shortest = Math.min(shortest, length([rounded[0]! + i, rounded[1]! + j, rounded[2]! + k]));
      const limit = 0.2 + 2.3 * random();
      if (Math.abs(shortest - limit) < 1e-6) continue;
      expect(withinDistance(cell, a, b, limit), JSON.stringify({ cell, a, b, limit, shortest })).toBe(shortest < limit);
      if (shortest < limit) near++;
      if (shortest < limit && length(rounded) > limit) notRounded++;
      expect(withinDistance(cell, a, b, shortest)).toBe(true);
      expect(withinDistance(cell, a, b, shortest - 1e-6)).toBe(false);
    }
    expect(near).toBeGreaterThan(300);
    expect(notRounded).toBeGreaterThan(5);
  });

  const cube: UnitCell = { a: 6, b: 6, c: 6, alpha: 90, beta: 90, gamma: 90 };
  it.each<[string, Partial<UnitCell>]>([
    ["no length", { a: 0 }],
    ["flat", { alpha: 120, beta: 120, gamma: 120 }],
    ["almost flat", { alpha: 120, beta: 120, gamma: 120 - 1e-9 }],
    ["impossible angles", { alpha: 150, beta: 150, gamma: 150 }],
    ["not a number", { b: NaN }],
    ["infinite", { c: Infinity }],
  ])("finds nothing close in a cell that is none, and ends: %s", (_, damage) => {
    expect(withinDistance({ ...cube, ...damage }, [0.1, 0.2, 0.3], [0.1, 0.2, 0.3], 0.2)).toBe(false);
  });

  it("ends for coordinates of any size", () => {
    expect(withinDistance(cube, [0, 0.1, 0], [1e17, 0, 0], 0.2)).toBe(false);
    expect(withinDistance(cube, [0, 0, 0], [1e17, 0, 0], 0.2)).toBe(true);
    expect(withinDistance(cube, [0, 0, 0], [Infinity, 0, 0], 0.2)).toBe(false);
  });
});
