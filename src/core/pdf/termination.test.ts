import { describe, it, expect } from "vitest";
import {
  bandLimit,
  bandLimitWindow,
  extendGridForTermination,
  terminationActive,
  terminationMargin,
  uniformStep,
} from "@/core/pdf/termination";
import { sphereEnvelope, computeGofR, makeRGrid } from "@/core/pdf/forwardModel";
import { expandStructureAtoms } from "@/core/diffraction/structureFactor";
import { IDENTITY3 } from "@/core/math/mat3";
import type { StructureModel, AtomSite, UnitCell } from "@/core/crystal/types";

const IDENTITY_OP = { rotation: IDENTITY3, translation: [0, 0, 0] as const, xyz: "x,y,z" };

/** 0-aligned grid r_k = h·(k0 + k), the PDFgetX3/Mantid shape. */
function grid(h: number, k0: number, n: number): Float64Array {
  return Float64Array.from({ length: n }, (_, k) => h * (k0 + k));
}

describe("uniformStep / terminationActive / margin", () => {
  it("detects the uniform step and rejects a warped grid", () => {
    expect(uniformStep([0.01, 0.02, 0.03, 0.04])).toBeCloseTo(0.01, 12);
    expect(uniformStep([0.01, 0.02, 0.035, 0.05])).toBeNull();
    expect(uniformStep([1])).toBeNull();
  });
  it("is inactive at/above the grid Nyquist π/h", () => {
    expect(terminationActive(25, 0.01)).toBe(true);
    expect(terminationActive(Math.PI / 0.01, 0.01)).toBe(false);
    expect(terminationActive(400, 0.01)).toBe(false);
    expect(terminationActive(0, 0.01)).toBe(false);
  });
  it("margin is 6 ripple periods", () => {
    expect(terminationMargin(30)).toBeCloseTo((6 * 2 * Math.PI) / 30, 12);
  });
});

describe("bandLimit — ideal low-pass on a uniform grid", () => {
  const h = 0.01;
  const n = 3000; // r ∈ (0, 30]
  const r = grid(h, 1, n);
  const qmax = 25;
  const margin = terminationMargin(qmax);

  it("is the identity at the grid Nyquist (sampled kernel = δ)", () => {
    const g = Float64Array.from(r, (x) => Math.sin(3 * x) + 0.2 * x);
    const out = bandLimit(g, r[0]!, h, Math.PI / h);
    let maxDiff = 0;
    for (let i = 0; i < n; i++) maxDiff = Math.max(maxDiff, Math.abs(out[i]! - g[i]!));
    expect(maxDiff).toBe(0); // terminationActive gate → exact copy
  });

  it("passes an in-band sine untouched — including near r = 0 (odd reflection)", () => {
    const q0 = 2.0;
    const g = Float64Array.from(r, (x) => Math.sin(q0 * x));
    const out = bandLimit(g, r[0]!, h, qmax);
    // Interior: away from the top edge by the margin.
    let errInterior = 0;
    let errNearZero = 0;
    for (let i = 0; i < n; i++) {
      const x = r[i]!;
      const e = Math.abs(out[i]! - g[i]!);
      if (x <= margin) errNearZero = Math.max(errNearZero, e);
      else if (x < 30 - margin) errInterior = Math.max(errInterior, e);
    }
    expect(errInterior).toBeLessThan(5e-3);
    // Without the odd-reflection term this error is O(0.1–1); with it, small.
    expect(errNearZero).toBeLessThan(2e-2);
  });

  it("kills an out-of-band sine in the interior", () => {
    // q0 well above qmax: a windowed sine's spectrum has 1/(L·Δq) tails, so a
    // mode just past the cutoff legitimately keeps ~2/(L·Δq) in-band content —
    // the test uses a far mode where that bound is ≪ the tolerance.
    const g = Float64Array.from(r, (x) => Math.sin(100 * x)); // q0 = 100 ≫ qmax = 25
    const out = bandLimit(g, r[0]!, h, qmax);
    let errInterior = 0;
    for (let i = 0; i < n; i++) {
      const x = r[i]!;
      if (x > margin && x < 30 - margin) errInterior = Math.max(errInterior, Math.abs(out[i]!));
    }
    expect(errInterior).toBeLessThan(5e-3);
  });

  it("is (approximately) a projection: applying twice equals applying once", () => {
    // A band-limit is idempotent; the discrete edge truncation breaks that only
    // within the margin of the array ends.
    const g = Float64Array.from(r, (x) => Math.exp(-((x - 12) ** 2) / 0.02)); // sharp peak → strong ripple
    const once = bandLimit(g, r[0]!, h, qmax);
    const twice = bandLimit(once, r[0]!, h, qmax);
    let err = 0;
    for (let i = 0; i < n; i++) {
      const x = r[i]!;
      if (x > margin && x < 30 - margin) err = Math.max(err, Math.abs(twice[i]! - once[i]!));
    }
    const scale = Math.max(...once.map(Math.abs));
    expect(err).toBeLessThan(2e-3 * scale);
  });

  it("the 'fft' method reproduces the exact sum", () => {
    // The gate is wrap-around: too small a transform aliases the kernel's
    // mirrored half onto its forward half, which no physics assertion in this
    // file would notice. 1e-11 is loose enough for the FFT's own rounding
    // (~1e-13 relative) and tight enough that aliasing cannot hide under it.
    const g = Float64Array.from(r, (x) => Math.exp(-((x - 12) ** 2) / 0.02) + 0.1 * Math.sin(4 * x));
    const exact = bandLimit(g, r[0]!, h, qmax);
    const fft = bandLimit(g, r[0]!, h, qmax, "fft");
    const scale = Math.max(...exact.map(Math.abs));
    let err = 0;
    for (let i = 0; i < n; i++) err = Math.max(err, Math.abs(fft[i]! - exact[i]!));
    expect(err).toBeLessThan(1e-11 * scale);
  });

  it("splitting a small term off and FFT-ing only that matches the single exact call", () => {
    // The property `workflow/mpdf` relies on: band-limiting is linear, so a big
    // term done exactly plus a small one done by FFT equals the whole thing.
    // `small` is ~5 % of `big`, the magnetic fraction of a real neutron G(r).
    const big = Float64Array.from(r, (x) => Math.exp(-((x - 12) ** 2) / 0.02) * 8 - 0.35 * x);
    const small = Float64Array.from(r, (x) => 0.05 * Math.sin(2.4 * x) * Math.exp(-x / 20));
    const whole = Float64Array.from(big, (v, i) => v + small[i]!);

    const oneCall = bandLimit(whole, r[0]!, h, qmax);
    const split = bandLimit(big, r[0]!, h, qmax);
    const splitSmall = bandLimit(small, r[0]!, h, qmax, "fft");
    for (let i = 0; i < n; i++) split[i] = split[i]! + splitSmall[i]!;

    const scale = Math.max(...oneCall.map(Math.abs));
    let err = 0;
    for (let i = 0; i < n; i++) err = Math.max(err, Math.abs(split[i]! - oneCall[i]!));
    expect(err).toBeLessThan(1e-12 * scale);
  });

  it("a sharp peak gains the sinc ripple: first zero at π/Qmax, negative sidelobe", () => {
    const rPeak = 12;
    const g = Float64Array.from(r, (x) => (Math.abs(x - rPeak) < h / 2 ? 1 : 0)); // ~δ at 12 Å
    const out = bandLimit(g, r[0]!, h, qmax);
    const at = (x: number): number => out[Math.round(x / h) - 1]!;
    // Main lobe positive, near-zero at the first sinc zero, negative in between.
    expect(at(rPeak)).toBeGreaterThan(0);
    const firstZero = Math.PI / qmax;
    expect(Math.abs(at(rPeak + firstZero))).toBeLessThan(0.05 * at(rPeak));
    expect(at(rPeak + 1.43 * firstZero)).toBeLessThan(0); // first sidelobe trough
  });
});

describe("bandLimit against the exact band limit of a known curve (THY-130)", () => {
  it("a damped sine astride Qmax: every row is the cut in Q space, far from r = 0 too", () => {
    // One broadened reflection at Q_B, just under Qmax: G(r) = sin(Q_B·r)·exp(−(s·r)²/2), whose sine transform is
    //   F(Q) = ∫₀^∞ G(r) sin(Qr) dr = √(π/8)/s · exp(−(Q − Q_B)²/(2s²))      (the image at −Q_B is < 1e-300)
    // The band limit is the cut in Q space, G_t(r) = (2/π)·∫₀^Qmax F(Q) sin(Qr) dQ: Qmax cuts the reflection
    // 0.6 s above its centre. Simpson's rule in Q gives it with no kernel and no r grid.
    const h = 0.01;
    const qB = 24.95;
    const s = 0.08;
    const qmax = 25;
    const n = 10000; // to 100 Å, where the envelope is 1e-14
    const r = grid(h, 1, n);
    const g = Float64Array.from(r, (x) => Math.sin(qB * x) * Math.exp(-0.5 * (s * x) ** 2));
    const out = bandLimit(g, r[0]!, h, qmax);

    const qLo = qB - 9 * s; // F is 2e-18 of its peak there
    const intervals = 16000;
    const dq = (qmax - qLo) / intervals;
    const f = Float64Array.from({ length: intervals + 1 }, (_, m) => {
      const q = qLo + m * dq;
      const weight = m === 0 || m === intervals ? 1 : m % 2 === 1 ? 4 : 2;
      return (weight * dq / 3) * (Math.sqrt(Math.PI / 8) / s) * Math.exp(-((q - qB) ** 2) / (2 * s * s));
    });
    const exactAt = (x: number): number => {
      let acc = 0;
      for (let m = 0; m <= intervals; m++) acc += f[m]! * Math.sin((qLo + m * dq) * x);
      return (2 / Math.PI) * acc;
    };

    let worst = 0;
    let largest = 0;
    for (let i = 0; i < 6000; i += 20) {
      const exact = exactAt(r[i]!);
      largest = Math.max(largest, Math.abs(exact));
      worst = Math.max(worst, Math.abs(out[i]! - exact));
    }
    expect(largest).toBeGreaterThan(0.1); // the cut curve is of order the sine itself
    // Without K(r + r′) beyond the first 1.5 Å the rows are off by ~0.1.
    expect(worst).toBeLessThan(1e-9);
  });
});

describe("extendGridForTermination", () => {
  it("extends by the margin both ways on the same lattice, clamped above r = 0", () => {
    const { rExt, offset } = extendGridForTermination(0.5, 0.01, 100, 30);
    const margin = terminationMargin(30); // 1.26 Å > r0 → downward extension clamps at the first grid point above 0
    expect(rExt[offset]).toBeCloseTo(0.5, 10);
    expect(rExt[0]).toBeGreaterThan(0);
    expect(rExt[0]!).toBeCloseTo(0.01, 10);
    expect(rExt[rExt.length - 1]!).toBeGreaterThanOrEqual(0.5 + 99 * 0.01 + margin - 0.011);
    // Lattice preserved: same step throughout.
    expect(rExt[1]! - rExt[0]!).toBeCloseTo(0.01, 12);
  });
  it("a grid already starting near 0 only extends up", () => {
    const { rExt, offset } = extendGridForTermination(0.01, 0.01, 100, 30);
    expect(offset).toBe(0);
    expect(rExt[0]).toBeCloseTo(0.01, 12);
    expect(rExt.length).toBeGreaterThan(100);
  });
});

describe("sphereEnvelope (spdiameter)", () => {
  it("matches the PDFfit2 characteristic function", () => {
    expect(sphereEnvelope(0, 10)).toBe(1);
    expect(sphereEnvelope(5, 10)).toBeCloseTo(1 - 1.5 * 0.5 + 0.5 * 0.125, 12);
    expect(sphereEnvelope(10, 10)).toBe(0);
    expect(sphereEnvelope(15, 10)).toBe(0);
    expect(sphereEnvelope(3, 0)).toBe(1); // disabled
  });

  it("multiplies the whole G(r): zero beyond the diameter, scaled inside", () => {
    const cell: UnitCell = { a: 4, b: 4, c: 4, alpha: 90, beta: 90, gamma: 90 };
    const sites: AtomSite[] = [{ label: "A", element: "C", position: [0, 0, 0], occupancy: 1, adp: { kind: "isotropic", bIso: 0.3 } }];
    const model: StructureModel = { id: "s", name: "s", cell, spaceGroup: { operations: [IDENTITY_OP] }, sites };
    const atoms = expandStructureAtoms(model);
    const rGrid = makeRGrid(0.5, 12, 0.01);
    const base = { scatteringType: "neutron" as const, scale: 1, qdamp: 0, qbroad: 0, delta1: 0, delta2: 0 };
    const bulk = computeGofR(cell, atoms, rGrid, base);
    const nano = computeGofR(cell, atoms, rGrid, { ...base, spdiameter: 8 });
    for (let k = 0; k < rGrid.length; k++) {
      const r = rGrid[k]!;
      if (r >= 8) expect(Math.abs(nano[k]!)).toBe(0);
      else expect(nano[k]).toBeCloseTo(bulk[k]! * sphereEnvelope(r, 8), 10);
    }
  });
});

/**
 * `bandLimit`'s exact sum as it stood before `bandLimitWindow` (2026-12-09):
 * one loop per row over j with |i − j|, the kernel sampled for the call. Kept
 * here as the reference the windowed rows are held to: how the sum is carried
 * out, bit for bit. One thing is not as it stood then: the odd reflection is
 * subtracted on every row (THY-130), where it stopped at the rows below the
 * termination margin. Whether the sum is the right one is the test against
 * the exact band limit, above.
 */
function bandLimitReference(g: ArrayLike<number>, r0: number, h: number, qmax: number): Float64Array {
  const n = g.length;
  const out = new Float64Array(n);
  if (n === 0 || !terminationActive(qmax, h)) {
    for (let i = 0; i < n; i++) out[i] = g[i]!;
    return out;
  }
  const k0Real = r0 / h;
  const k0 = Math.round(k0Real);
  const aligned = Math.abs(k0Real - k0) < 1e-6;
  const kernelLen = aligned ? 2 * n + 2 * k0 : n;
  const kernel = new Float64Array(kernelLen);
  kernel[0] = (h * qmax) / Math.PI;
  for (let d = 1; d < kernelLen; d++) {
    const x = d * h;
    kernel[d] = Math.sin(qmax * x) / (Math.PI * x) * h;
  }
  for (let i = 0; i < n; i++) {
    let acc = 0;
    for (let j = 0; j < n; j++) {
      acc += kernel[Math.abs(i - j)]! * g[j]!;
    }
    out[i] = acc;
  }
  if (aligned) {
    for (let i = 0; i < n; i++) {
      let acc = 0;
      for (let j = 0; j < n; j++) {
        acc += kernel[i + j + 2 * k0]! * g[j]!;
      }
      out[i] = out[i]! - acc;
    }
  }
  return out;
}

describe("bandLimitWindow — the rows of a window, and no others", () => {
  const bitIdentical = (got: ArrayLike<number>, ref: ArrayLike<number>, what: string): void => {
    expect(got.length, what).toBe(ref.length);
    for (let k = 0; k < ref.length; k++) if (!Object.is(got[k], ref[k])) throw new Error(`${what}: index ${k}: ${got[k]} vs ${ref[k]}`);
  };
  /** A curve with structure at every scale: peaks, a ramp, a sign change. */
  const curve = (r: Float64Array): Float64Array => r.map((x, k) => Math.sin(3.1 * x) / (0.2 + x) + 0.4 * Math.exp(-((x - 2.3) ** 2) / 0.02) - 0.05 * x + 1e-3 * ((k * 7919) % 13));
  const cases: { name: string; r: Float64Array; h: number; qmax: number }[] = [
    // 0-aligned from the first point: every row takes the odd reflection.
    { name: "aligned at k0 = 1", r: grid(0.01, 1, 700), h: 0.01, qmax: 25 },
    // Aligned, starting within the termination margin of r = 0 (1.51 Å at Qmax 25).
    { name: "aligned at k0 = 60", r: grid(0.01, 60, 500), h: 0.01, qmax: 25 },
    // Aligned, starting beyond the margin: the reflection is on these rows too.
    { name: "aligned at k0 = 400", r: grid(0.01, 400, 300), h: 0.01, qmax: 25 },
    // Not on the lattice of its step: the reflection is skipped.
    { name: "not aligned", r: Float64Array.from({ length: 400 }, (_, k) => 0.013 + 0.02 * k), h: 0.02, qmax: 31.4 },
  ];

  for (const c of cases) {
    it(`is bandLimit's rows bit for bit, on any window: ${c.name}`, () => {
      const g = curve(c.r);
      const n = g.length;
      const ref = bandLimitReference(g, c.r[0]!, c.h, c.qmax);
      expect(ref.some((v, k) => v !== g[k])).toBe(true);
      // The whole curve by either entry.
      bitIdentical(bandLimit(g, c.r[0]!, c.h, c.qmax), ref, "bandLimit");
      bitIdentical(bandLimitWindow(g, c.r[0]!, c.h, c.qmax, 0, n), ref, "the whole grid as a window");
      // Windows at the start, across the margin's last row (where the reflection stopped before THY-130), in the middle, at the end, of one row, of none.
      for (const [offset, length] of [[0, 1], [0, 37], [80, 30], [89, 2], [90, 5], [140, 139], [n - 60, 60], [n - 1, 1], [200, 0], [n, 0]] as const) {
        bitIdentical(bandLimitWindow(g, c.r[0]!, c.h, c.qmax, offset, length), ref.subarray(offset, offset + length), `rows ${offset}…${offset + length}`);
      }
      // Rows shared out as a pool shares them: any cut of the window joins to the same rows.
      for (const shares of [2, 3, 7, 16]) {
        const offset = 40;
        const length = n - 95;
        const joined = new Float64Array(length);
        const cut = (w: number): number => Math.floor((w * length) / shares);
        for (let w = 0; w < shares; w++) joined.set(bandLimitWindow(g, c.r[0]!, c.h, c.qmax, offset + cut(w), cut(w + 1) - cut(w)), cut(w));
        bitIdentical(joined, ref.subarray(offset, offset + length), `${shares} shares`);
      }
    });
  }

  it("keeps the kernels of the last grids apart: three grids in turn give each its own rows", () => {
    // More grids than kernels are kept, visited in an order that evicts and re-samples each.
    const sets = cases.slice(0, 3).map((c) => ({ c, g: curve(c.r) }));
    const refs = sets.map(({ c, g }) => bandLimitReference(g, c.r[0]!, c.h, c.qmax));
    for (const i of [0, 1, 2, 0, 2, 1, 1, 0]) {
      const { c, g } = sets[i]!;
      bitIdentical(bandLimitWindow(g, c.r[0]!, c.h, c.qmax, 10, 200), refs[i]!.subarray(10, 210), `grid ${i}`);
      bitIdentical(bandLimit(g, c.r[0]!, c.h, c.qmax), refs[i]!, `grid ${i}, whole`);
    }
    // The same grid at another Qmax is another kernel.
    const { c, g } = sets[0]!;
    bitIdentical(bandLimitWindow(g, c.r[0]!, c.h, 18, 0, g.length), bandLimitReference(g, c.r[0]!, c.h, 18), "Qmax 18");
  });

  it("copies the window where the termination does nothing, and refuses rows outside the curve", () => {
    const r = grid(0.01, 1, 50);
    const g = curve(r);
    // At the grid's Nyquist the kernel is δ: the identity.
    bitIdentical(bandLimitWindow(g, r[0]!, 0.01, Math.PI / 0.01, 5, 20), g.subarray(5, 25), "inactive");
    expect(bandLimitWindow(g, r[0]!, 0.01, 0, 0, 50)).not.toBe(g);
    expect(() => bandLimitWindow(g, r[0]!, 0.01, 25, 40, 11)).toThrow(RangeError);
    expect(() => bandLimitWindow(g, r[0]!, 0.01, 25, -1, 5)).toThrow(RangeError);
    expect(() => bandLimitWindow(g, r[0]!, 0.01, 25, 0.5, 5)).toThrow(RangeError);
  });

  it("leaves the 'fft' method's sums as they were", () => {
    // The transform path shares the kept kernel and the reflection's rows; its numbers do not move.
    const r = grid(0.01, 1, 900);
    const g = curve(r);
    const exact = bandLimit(g, r[0]!, 0.01, 25);
    const fft = bandLimit(g, r[0]!, 0.01, 25, "fft");
    let worst = 0;
    for (let k = 0; k < g.length; k++) worst = Math.max(worst, Math.abs(fft[k]! - exact[k]!));
    expect(worst).toBeLessThan(1e-11);
    expect(worst).toBeGreaterThan(0);
  });
});
