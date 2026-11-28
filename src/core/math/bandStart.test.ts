import { describe, it, expect } from "vitest";
import { bandStart, BAND_START_TOLERANCE } from "@/core/math/bandStart";

/** Counts the evaluations of f. */
function counted(f: (x: number) => number | null): { f: (x: number) => number | null; calls: () => number } {
  let n = 0;
  return { f: (x) => (n++, f(x)), calls: () => n };
}

describe("bandStart: the lower end of the band of f ≥ 0 that ends at hi", () => {
  it("finds the root of a monotonic f to 10⁻⁹ in x, from above", () => {
    for (const root of [1.000001, 1.2345678, Math.SQRT2, 1.9999]) {
      const c = counted((x) => x - root);
      const r = bandStart(c.f, 1, 2)!;
      expect(r.below).toBe("negative");
      // Never below the root: f ≥ 0 at the x returned.
      expect(r.x).toBeGreaterThanOrEqual(root);
      expect(r.x - root).toBeLessThanOrEqual(BAND_START_TOLERANCE * root);
      // The scan (which stops at the band's end) and one bisection: no more than 257 + 23 evaluations.
      expect(c.calls()).toBeLessThanOrEqual(280);
    }
  });

  it("finds the root however slowly the fixed-point iteration x ← g(x) would converge", () => {
    // The list's equation with a support that is the fraction s of the flight time: f(d) = d + s·d − 1, root 1/(1 + s).
    // The iteration d ← 1 − s·d contracts by s a step: in 20 steps it is 10⁻⁹ from the root only for s below 0.35.
    // Stopped there and read at its lowest iterate (the first, 1 − s), it lies below the root.
    for (const s of [0.1, 0.35, 0.5, 0.7, 0.9, 0.99]) {
      const root = 1 / (1 + s);
      const r = bandStart((d) => d + s * d - 1, 0.5, 1)!;
      expect(r.below).toBe("negative");
      expect(r.x).toBeGreaterThanOrEqual(root);
      expect(r.x - root).toBeLessThanOrEqual(BAND_START_TOLERANCE * root);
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

  it("returns lo when the band runs down to it, and says the range ended the search", () => {
    expect(bandStart((x) => x - 0.5, 1, 2)).toEqual({ x: 1, below: "lo" });
    expect(bandStart(() => 0, 1, 2)).toEqual({ x: 1, below: "lo" });
    expect(bandStart((x) => x - 1, 1, 1)).toEqual({ x: 1, below: "lo" });
  });

  it("returns null when no band ends at hi: f negative or undefined there, or a range that is none", () => {
    expect(bandStart((x) => x - 3, 1, 2)).toBeNull();
    expect(bandStart(() => null, 1, 2)).toBeNull();
    expect(bandStart((x) => x - 3, 1, 1)).toBeNull();
    // f ≥ 0 lower down does not make a band that ends at hi.
    expect(bandStart((x) => 1.5 - x, 1, 2)).toBeNull();
    expect(bandStart((x) => x, 0, 2)).toBeNull();
    expect(bandStart((x) => x, 2, 1)).toBeNull();
  });

  it("takes the band that ends at hi, not a lower one", () => {
    // f ≥ 0 on [1.2, 1.4] and on [1.7, 2]: (x − 1.2)(x − 1.4)(x − 1.7) is negative below 1.2 and between 1.4 and 1.7.
    const f = (x: number): number => (x - 1.2) * (x - 1.4) * (x - 1.7);
    const r = bandStart(f, 1, 2)!;
    expect(r.below).toBe("negative");
    expect(r.x).toBeGreaterThanOrEqual(1.7);
    expect(r.x - 1.7).toBeLessThanOrEqual(1.7e-9);
    // With hi inside the lower band, that band's own start.
    const lower = bandStart(f, 1, 1.3)!;
    expect(lower.x).toBeGreaterThanOrEqual(1.2);
    expect(lower.x - 1.2).toBeLessThanOrEqual(1.2e-9);
    // With lo inside the band that ends at hi, lo.
    expect(bandStart(f, 1.8, 2)).toEqual({ x: 1.8, below: "lo" });
  });

  it("does not take in a band that diverges at the limit of definition, below a stretch where f < 0 (a support with 1/β as β → 0⁺)", () => {
    // Undefined below v; above it 1/(x − v) − K: ≥ 0 only on (v, v + 1/K], then negative up to a second root at 1.8.
    const v = 1.23456789;
    for (const K of [2, 1e2, 1e4, 1e8]) {
      const f = (x: number): number | null => (x <= v ? null : Math.max(1 / (x - v) - K, x - 1.8));
      const r = bandStart(f, 1, 2)!;
      expect(r.below).toBe("negative");
      expect(r.x).toBeGreaterThanOrEqual(1.8);
      expect(r.x - 1.8).toBeLessThanOrEqual(1.8e-9);
    }
    // When the two bands have merged (the diverging band reaches up to the other: K = 1.5, 1/(1.8 − v) = 1.77), one band, from v.
    const merged = bandStart((x) => (x <= v ? null : Math.max(1 / (x - v) - 1.5, x - 1.8)), 1, 2)!;
    expect(merged.below).toBe("undefined");
    expect(merged.x).toBeGreaterThan(v);
    expect(merged.x - v).toBeLessThanOrEqual(BAND_START_TOLERANCE * v);
  });

  it("a band that ends where f stops being defined: the first defined x, and \"undefined\" below", () => {
    const v = 1.2;
    const r = bandStart((x) => (x < v ? null : x - 1.1), 1, 2)!;
    expect(r.below).toBe("undefined");
    expect(r.x).toBeGreaterThanOrEqual(v);
    expect(r.x - v).toBeLessThanOrEqual(BAND_START_TOLERANCE * v);
    // f defined from v on but negative up to a root above it: the root, in the same cell as v or a later one.
    for (const root of [v + 2e-4, 1.6]) {
      const q = bandStart((x) => (x < v ? null : x - root), 1, 2)!;
      expect(q.below).toBe("negative");
      expect(q.x).toBeGreaterThanOrEqual(root);
      expect(q.x - root).toBeLessThanOrEqual(BAND_START_TOLERANCE * root);
    }
  });

  it("a stretch where f is undefined ends the band, as a negative one does", () => {
    // Positive to 1.5, undefined on (1.5, 1.6), positive again above: the band that ends at hi starts at 1.6.
    const r = bandStart((x) => (x > 1.5 && x < 1.6 ? null : 1), 1, 2)!;
    expect(r.below).toBe("undefined");
    expect(r.x).toBeGreaterThanOrEqual(1.6);
    expect(r.x - 1.6).toBeLessThanOrEqual(1.6e-9);
  });

  it("an undefined stretch narrower than a cell, right at the band's end: the first defined x above it, and \"undefined\" below", () => {
    // Negative to 1.5, undefined on (1.5, 1.5005), then positive: a cell is 2.7×10⁻³ wide, the stretch 3×10⁻⁴.
    const r = bandStart((x) => (x <= 1.5 ? -1 : x < 1.5005 ? null : 1), 1, 2)!;
    expect(r.below).toBe("undefined");
    expect(r.x).toBeGreaterThanOrEqual(1.5005);
    expect(r.x - 1.5005).toBeLessThanOrEqual(1.6e-9);
  });

  it("a failing stretch narrower than a cell is passed over, and the band reads longer, never shorter", () => {
    // f ≥ 0 from 1.3 up, but for a stretch 10⁻⁵ wide at 1.6. Wherever it falls against the scan's points (between two of
    // them, or inside the cell the end is bracketed in), the x returned is at or below the stretch and f ≥ 0 there.
    for (const at of [1.6, 1.61234, 1.3002, 1.3027]) {
      const f = (x: number): number => (x > at && x < at + 1e-5 ? -1 : x - 1.3);
      const r = bandStart(f, 1, 2)!;
      expect(f(r.x)).toBeGreaterThanOrEqual(0);
      expect(r.x).toBeLessThanOrEqual(at + 1e-5 + 2e-9);
      expect(r.x).toBeGreaterThanOrEqual(1.3);
    }
    // A stretch wider than a cell is always seen: the band starts above it.
    const wide = bandStart((x) => (x > 1.6 && x < 1.61 ? -1 : x - 1.3), 1, 2)!;
    expect(wide.x).toBeGreaterThanOrEqual(1.61);
    expect(wide.x - 1.61).toBeLessThanOrEqual(1.7e-9);
  });

  it("a value that is not a number counts as undefined; cells and tolerance that are not positive numbers fall back to the defaults", () => {
    const r = bandStart((x) => (x < 1.4 ? NaN : 1), 1, 2)!;
    expect(r.below).toBe("undefined");
    expect(r.x).toBeGreaterThanOrEqual(1.4);
    expect(r.x - 1.4).toBeLessThanOrEqual(1.4e-9);
    expect(bandStart(() => NaN, 1, 2)).toBeNull();
    for (const options of [{ cells: NaN }, { cells: 0 }, { cells: -3 }, { cells: Infinity }, { tolerance: NaN }, { tolerance: 0 }, { tolerance: -1 }, { tolerance: Infinity }]) {
      const q = bandStart((x) => x - 1.5, 1, 2, options)!;
      expect(q.below, JSON.stringify(options)).toBe("negative");
      expect(q.x, JSON.stringify(options)).toBeGreaterThanOrEqual(1.5);
      expect(q.x - 1.5, JSON.stringify(options)).toBeLessThanOrEqual(1.5e-9);
    }
  });

  it("is continuous in a parameter of f: the root follows it with no jump", () => {
    // f(x) = x + s(x)·x − e with a support fraction that changes with x: the root moves smoothly with e.
    const f = (e: number) => (x: number): number => x + (0.3 + 0.4 * x) * x - e;
    let previous = NaN;
    for (let e = 1.0; e <= 1.6; e += 0.001) {
      const r = bandStart(f(e), 0.5 * e, e)!;
      expect(f(e)(r.x)).toBeGreaterThanOrEqual(0);
      expect(f(e)(r.x * (1 - 1e-8))).toBeLessThan(0);
      if (!Number.isNaN(previous)) expect(Math.abs(r.x - previous)).toBeLessThan(0.001);
      previous = r.x;
    }
  });

  it("the scan stops at the band's end, and its cells and the tolerance can be set", () => {
    // A band 5 % wide: 19 of the 256 cells are scanned, then the bisection.
    const narrow = counted((x) => x - 1.9);
    bandStart(narrow.f, 1, 2);
    expect(narrow.calls()).toBeLessThan(50);
    const c = counted((x) => x - 1.5);
    const r = bandStart(c.f, 1, 2, { cells: 8, tolerance: 1e-3 })!;
    expect(r.x).toBeGreaterThanOrEqual(1.5);
    expect(r.x - 1.5).toBeLessThanOrEqual(1.5e-3);
    expect(c.calls()).toBeLessThan(20);
  });
});
