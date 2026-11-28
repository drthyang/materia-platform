import { describe, it, expect } from "vitest";
import { lowestCrossing, LOWEST_CROSSING_TOLERANCE } from "@/core/math/lowestCrossing";

/** Counts the evaluations of f. */
function counted(f: (x: number) => number | null): { f: (x: number) => number | null; calls: () => number } {
  let n = 0;
  return { f: (x) => (n++, f(x)), calls: () => n };
}

describe("lowestCrossing: the lowest x in [lo, hi] with f defined and f ≥ 0", () => {
  it("finds the root of a monotonic f to 10⁻⁹ in x, from above", () => {
    for (const root of [1.000001, 1.2345678, Math.SQRT2, 1.9999]) {
      const c = counted((x) => x - root);
      const r = lowestCrossing(c.f, 1, 2)!;
      expect(r.below).toBe("negative");
      // Never below the root: f ≥ 0 at the x returned.
      expect(r.x).toBeGreaterThanOrEqual(root);
      expect(r.x - root).toBeLessThanOrEqual(LOWEST_CROSSING_TOLERANCE * root);
      // The scan and one bisection: no more than 257 + 23 evaluations.
      expect(c.calls()).toBeLessThanOrEqual(280);
    }
  });

  it("finds the root however slowly the fixed-point iteration x ← g(x) would converge", () => {
    // The list's equation with a support that is the fraction s of the flight time: f(d) = d + s·d − 1, root 1/(1 + s).
    // The iteration d ← 1 − s·d contracts by s a step: in 20 steps it is 10⁻⁹ from the root only for s below 0.35.
    // Stopped there and read at its lowest iterate (the first, 1 − s), it lies below the root.
    for (const s of [0.1, 0.35, 0.5, 0.7, 0.9, 0.99]) {
      const root = 1 / (1 + s);
      const r = lowestCrossing((d) => d + s * d - 1, 0.5, 1)!;
      expect(r.below).toBe("negative");
      expect(r.x).toBeGreaterThanOrEqual(root);
      expect(r.x - root).toBeLessThanOrEqual(LOWEST_CROSSING_TOLERANCE * root);
      let d = 1, lowest = 1, converged = false;
      for (let i = 0; i < 20 && !converged; i++) {
        const next = 1 - s * d;
        lowest = Math.min(lowest, next);
        converged = Math.abs(next - d) <= 1e-9 * d;
        d = next;
      }
      if (s >= 0.5) {
        expect(converged).toBe(false);
        expect(lowest).toBeLessThan(root * (1 - 0.2 * s));
      }
    }
  });

  it("returns lo when f(lo) ≥ 0, and says the range ended the search", () => {
    expect(lowestCrossing((x) => x - 0.5, 1, 2)).toEqual({ x: 1, below: "lo" });
    expect(lowestCrossing(() => 0, 1, 2)).toEqual({ x: 1, below: "lo" });
    expect(lowestCrossing((x) => x - 1, 1, 1)).toEqual({ x: 1, below: "lo" });
  });

  it("returns null when f is negative or undefined over the whole range", () => {
    expect(lowestCrossing((x) => x - 3, 1, 2)).toBeNull();
    expect(lowestCrossing(() => null, 1, 2)).toBeNull();
    expect(lowestCrossing((x) => x - 3, 1, 1)).toBeNull();
    expect(lowestCrossing((x) => x, 0, 2)).toBeNull();
    expect(lowestCrossing((x) => x, 2, 1)).toBeNull();
  });

  it("takes the lowest of several bands, not the one that reaches hi", () => {
    // f ≥ 0 on [1.2, 1.4] and on [1.7, 2]: (x − 1.2)(x − 1.4)(x − 1.7) is negative below 1.2 and between 1.4 and 1.7.
    const f = (x: number): number => (x - 1.2) * (x - 1.4) * (x - 1.7);
    const r = lowestCrossing(f, 1, 2)!;
    expect(r.below).toBe("negative");
    expect(r.x).toBeGreaterThanOrEqual(1.2);
    expect(r.x - 1.2).toBeLessThanOrEqual(1.2e-9);
    // From inside the gap, the upper band's start.
    const upper = lowestCrossing(f, 1.5, 2)!;
    expect(upper.x).toBeGreaterThanOrEqual(1.7);
    expect(upper.x - 1.7).toBeLessThanOrEqual(1.7e-9);
    // From inside the lower band, lo.
    expect(lowestCrossing(f, 1.3, 2)).toEqual({ x: 1.3, below: "lo" });
  });

  it("finds the first defined x where f diverges there, however narrow the band (a support with 1/β as β → 0⁺)", () => {
    // Undefined below v; above it 1/(x − v) − K: ≥ 0 only on (v, v + 1/K], then negative up to a second root at 1.8.
    const v = 1.23456789;
    for (const K of [1e2, 1e4, 1e6, 1e8]) {
      const f = (x: number): number | null => (x <= v ? null : Math.max(1 / (x - v) - K, x - 1.8));
      const r = lowestCrossing(f, 1, 2)!;
      expect(r.below).toBe("undefined");
      expect(r.x).toBeGreaterThan(v);
      expect(r.x - v).toBeLessThanOrEqual(LOWEST_CROSSING_TOLERANCE * v);
      expect(f(r.x)!).toBeGreaterThanOrEqual(0);
    }
    // The band is 10⁻⁸ wide at K = 10⁸: a cell of the scan is 2.7×10⁻³ wide. A scan alone would return 1.8.
  });

  it("where f starts defined and negative, finds the root above, in the same cell or a later one", () => {
    const v = 1.2;
    // The root 2×10⁻⁴ above the first defined x (inside its cell), and far above it.
    for (const root of [v + 2e-4, 1.6]) {
      const r = lowestCrossing((x) => (x < v ? null : x - root), 1, 2)!;
      expect(r.below).toBe("negative");
      expect(r.x).toBeGreaterThanOrEqual(root);
      expect(r.x - root).toBeLessThanOrEqual(LOWEST_CROSSING_TOLERANCE * root);
    }
    // f defined from v on and never negative there: v, and undefined below it.
    const r = lowestCrossing((x) => (x < v ? null : x - 1.1), 1, 2)!;
    expect(r.below).toBe("undefined");
    expect(r.x).toBeGreaterThanOrEqual(v);
    expect(r.x - v).toBeLessThanOrEqual(LOWEST_CROSSING_TOLERANCE * v);
  });

  it("names a crossing whose lower side is undefined, when f stops being defined inside a cell and holds again after", () => {
    // Negative to 1.5, undefined on (1.5, 1.5005), then positive: the crossing is the first defined x above the gap.
    const r = lowestCrossing((x) => (x <= 1.5 ? -1 : x < 1.5005 ? null : 1), 1, 2)!;
    expect(r.below).toBe("undefined");
    expect(r.x).toBeGreaterThanOrEqual(1.5005);
    expect(r.x - 1.5005).toBeLessThanOrEqual(1.6e-9);
  });

  it("is continuous in a parameter of f: the root follows it with no jump", () => {
    // f(x) = x + s(x)·x − e with a support fraction that changes with x: the root moves smoothly with e.
    const f = (e: number) => (x: number): number => x + (0.3 + 0.4 * x) * x - e;
    let previous = NaN;
    for (let e = 1.0; e <= 1.6; e += 0.001) {
      const r = lowestCrossing(f(e), 0.5 * e, e)!;
      expect(f(e)(r.x)).toBeGreaterThanOrEqual(0);
      expect(f(e)(r.x * (1 - 1e-8))).toBeLessThan(0);
      if (!Number.isNaN(previous)) expect(Math.abs(r.x - previous)).toBeLessThan(0.001);
      previous = r.x;
    }
  });

  it("the scan's cells and the tolerance can be set", () => {
    const c = counted((x) => x - 1.5);
    const r = lowestCrossing(c.f, 1, 2, { cells: 8, tolerance: 1e-3 })!;
    expect(r.x).toBeGreaterThanOrEqual(1.5);
    expect(r.x - 1.5).toBeLessThanOrEqual(1.5e-3);
    expect(c.calls()).toBeLessThan(20);
  });
});
