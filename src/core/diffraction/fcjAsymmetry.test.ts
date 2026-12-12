/**
 * Finger–Cox–Jephcoat axial asymmetry (`fcjSubPeaks`): the stated accuracy,
 * FCJ_TOLERANCE (10⁻⁴ of the peak height), against an independent
 * integration of eq (6) of Finger, Cox & Jephcoat, J. Appl. Cryst. 27 (1994)
 * 892, and against peaks GSAS-II calculates (Gaussian peaks with S/L = H/L
 * and R/Γ up to 1.3 only). Equations: docs/EQUATIONS.md.
 */
import { describe, it, expect } from "vitest";
import { FCJ_MAX_PANELS, FCJ_NODES_PER_PANEL, FCJ_TOLERANCE, fcjInAccurateDomain, fcjSubPeaks, pseudoVoigt, tchPseudoVoigt } from "@/core/diffraction/profile";

const RAD = Math.PI / 180;
type Sub = { center: number; weight: number };

/** The asymmetric peak from its sub-peaks: Σ w·pV(x; 2φ, Γ, η). */
function peakFrom(xs: readonly number[], subs: readonly Sub[], fwhm: number, eta: number): number[] {
  return xs.map((x) => subs.reduce((a, s) => a + s.weight * pseudoVoigt(x, s.center, fwhm, eta), 0));
}

/**
 * An independent reference, written from the paper and not from
 * fcjSubPeaks: eq (6) with Δ = 2θ − 2φ = R·s², which turns the 1/√Δ
 * singularity at 2φ = 2θ into a smooth integrand in s, then the midpoint
 * rule in s on [0, s_infl] and [s_infl, 1] (W has a kink at 2φ_infl), with
 * h² = cos²2φ/cos²2θ − 1 as eq (1) prints it. At least 200 points per
 * FWHM of the range: its error is below 10⁻⁶ of the peak height, a hundred
 * times under the tolerance tested. `stableH` writes h² in the identical form
 * sin Δ·sin(2·2θ − Δ)/cos²2θ (cos²a − cos²b = sin(b − a)·sin(b + a)), which
 * keeps its digits when R is a tiny fraction of a degree, where eq (1) as
 * printed cancels to nothing.
 */
function referenceDistribution(tth: number, sl: number, hl: number, fwhm: number, stableH = false): Sub[] {
  const c = Math.cos(tth * RAD);
  const twoPhiMin = Math.acos(Math.min(1, c * Math.hypot(1, sl + hl))) / RAD;
  const twoPhiInfl = sl === hl ? tth : Math.acos(Math.min(1, c * Math.hypot(1, hl - sl))) / RAD;
  const R = tth - twoPhiMin;
  const sInfl = Math.sqrt(Math.max(0, Math.min(1, (tth - twoPhiInfl) / R)));
  const n = Math.ceil((400 * R) / fwhm) + 2000;
  const out: Sub[] = [];
  let norm = 0;
  for (const [a, b] of [[0, sInfl], [sInfl, 1]] as const) {
    const m = Math.ceil(n * (b - a));
    for (let i = 0; i < m; i++) {
      const s = a + ((i + 0.5) * (b - a)) / m;
      const twoPhi = tth - R * s * s;
      const d = R * s * s * RAD;
      const h = stableH
        ? Math.sqrt((Math.sin(d) * Math.sin(2 * tth * RAD - d)) / (c * c))
        : Math.sqrt(Math.cos(twoPhi * RAD) ** 2 / (c * c) - 1);
      const W = twoPhi < twoPhiInfl ? sl + hl - h : 2 * Math.min(sl, hl);
      const g = ((b - a) / m) * 2 * R * s * Math.max(W, 0) / (h * Math.cos(twoPhi * RAD));
      if (g > 0) {
        out.push({ center: twoPhi, weight: g });
        norm += g;
      }
    }
  }
  return out.map((p) => ({ center: p.center, weight: p.weight / norm }));
}

/**
 * The reference at S/L = 0 or H/L = 0, the limit of eq (6) as the smaller of
 * the two tends to 0: 2φ_infl meets 2φ_min, so W = 2·min(S/L, H/L) is one
 * constant over the whole range and cancels in the normalization. What is
 * left is ρ ∝ 1/(h·cos 2φ) on [2φ_min, 2θ], with 2φ_min from eq (4) with
 * the other one alone (`big`). Written from that statement, with eq (1) as
 * printed and the midpoint rule in s (Δ = R·s²), as referenceDistribution.
 */
function limitReference(tth: number, big: number, fwhm: number): Sub[] {
  const c = Math.cos(tth * RAD);
  const R = tth - Math.acos(Math.min(1, c * Math.hypot(1, big))) / RAD;
  const m = Math.ceil((400 * R) / fwhm) + 2000;
  const out: Sub[] = [];
  let norm = 0;
  for (let i = 0; i < m; i++) {
    const s = (i + 0.5) / m;
    const twoPhi = tth - R * s * s;
    const h = Math.sqrt(Math.cos(twoPhi * RAD) ** 2 / (c * c) - 1);
    const g = (2 * R * s) / (m * h * Math.cos(twoPhi * RAD));
    out.push({ center: twoPhi, weight: g });
    norm += g;
  }
  return out.map((p) => ({ center: p.center, weight: p.weight / norm }));
}

/** The largest |a − b| as a fraction of max b. */
function maxRel(a: readonly number[], b: readonly number[]): number {
  const peak = Math.max(...b);
  return Math.max(...a.map((v, i) => Math.abs(v - b[i]!))) / peak;
}

describe("FCJ asymmetry: accuracy against an independent integration of eq (6)", () => {
  // 2θ (deg), S/L, H/L, FWHM Γ (deg); R/Γ from 0.002 to 45, equal and unequal S/L, H/L.
  const cases: [number, number, number, number][] = [
    [3, 0.005, 0.02, 0.1], // the worst case of the full grid (pure Lorentzian): R/Γ = 3.6
    [3, 0.01, 0.01, 0.005], // synchrotron width at low angle: R/Γ = 45
    [5, 0.01, 0.01, 0.03],
    [10, 0.03, 0.01, 0.01], // the kink at 2φ_infl inside the range: R/Γ = 26
    [10, 0.01, 0.01, 0.08], // a lab peak: R/Γ = 0.8
    [20, 0.02, 0.02, 0.05],
    [30, 0.005, 0.02, 0.005],
    [45, 0.05, 0.05, 0.3],
    [60, 0.001, 0.001, 0.1], // R/Γ = 0.002
    [85, 0.02, 0.03, 0.01],
    [89, 0.05, 0.05, 0.005],
  ];
  for (const [tth, sl, hl, fwhm] of cases) {
    it(`2θ ${tth}°, S/L ${sl}, H/L ${hl}, Γ ${fwhm}°: within ${FCJ_TOLERANCE} of the peak height for η = 0, ½, 1`, () => {
      const ref = referenceDistribution(tth, sl, hl, fwhm);
      const subs = fcjSubPeaks(tth, { sl, hl }, fwhm);
      const R = tth - Math.min(...ref.map((p) => p.center));
      const xs: number[] = [];
      for (let x = tth - R - 5 * fwhm; x <= tth + 5 * fwhm; x += fwhm / 10) xs.push(x);
      for (const eta of [0, 0.5, 1]) {
        expect(maxRel(peakFrom(xs, subs, fwhm, eta), peakFrom(xs, ref, fwhm, eta))).toBeLessThan(FCJ_TOLERANCE);
      }
      expect(subs.reduce((a, s) => a + s.weight, 0)).toBeCloseTo(1, 12);
    });
  }

  it("integrates a very narrow peak too: the negligible-range cutoff follows Γ, not a fixed 10⁻⁹°", () => {
    // Γ = 10⁻⁹° with R ≈ 0.65 Γ: a fixed 10⁻⁹° cutoff drew the symmetric peak, 7.6 % off.
    const tth = 10;
    const fwhm = 1e-9;
    const ref = referenceDistribution(tth, 1e-6, 1e-6, fwhm, true);
    const subs = fcjSubPeaks(tth, { sl: 1e-6, hl: 1e-6 }, fwhm);
    expect(subs.length).toBeGreaterThan(1);
    let lo = Infinity;
    for (const p of ref) if (p.center < lo) lo = p.center;
    const xs = Array.from({ length: 400 }, (_, i) => lo - 5 * fwhm + (i * (tth - lo + 10 * fwhm)) / 399);
    for (const eta of [0, 0.5, 1]) {
      expect(maxRel(peakFrom(xs, subs, fwhm, eta), peakFrom(xs, ref, fwhm, eta))).toBeLessThan(FCJ_TOLERANCE);
    }
    // Two S/L a rounding apart give the same peak (the fixed cutoff fell between them).
    const a = fcjSubPeaks(tth, { sl: 1.2404601390431095e-6, hl: 1.2404601390431095e-6 }, fwhm);
    const b = fcjSubPeaks(tth, { sl: 1.24046013904311e-6, hl: 1.24046013904311e-6 }, fwhm);
    expect(maxRel(peakFrom(xs, a, fwhm, 0.5), peakFrom(xs, b, fwhm, 0.5))).toBeLessThan(1e-6);
  });

  // S/L or H/L exactly 0 (owner, 2026-12-12): the continuous limit, with no jump from small values.
  // 2θ (deg), the one that is not 0, FWHM Γ (deg); R/Γ from 0.02 to 35.
  const zeroCases: [number, number, number][] = [
    [10, 0.02, 0.05], // the case of the review round: a symmetric peak there was a step of 42 % of the peak height
    [5, 0.01, 0.01],
    [3, 0.02, 0.005], // synchrotron width at low angle: R/Γ = 35
    [30, 0.05, 0.02],
    [60, 0.2, 0.3],
    [85, 0.03, 0.01],
    [20, 0.001, 0.1], // R/Γ = 8·10⁻⁴
  ];
  for (const [tth, big, fwhm] of zeroCases) {
    for (const which of ["S/L", "H/L"] as const) {
      it(`${which} = 0 at 2θ ${tth}°, the other ${big}, Γ ${fwhm}°: the limit of small values (10⁻¹², 10⁻⁹) to 10⁻⁷ of the peak height, each within ${FCJ_TOLERANCE} of its reference`, () => {
        const axial = (min: number) => (which === "S/L" ? { sl: min, hl: big } : { sl: big, hl: min });
        const R = tth - Math.acos(Math.min(1, Math.cos(tth * RAD) * Math.hypot(1, big))) / RAD;
        const xs: number[] = [];
        for (let x = tth - R - 5 * fwhm; x <= tth + 5 * fwhm; x += fwhm / 10) xs.push(x);
        const atZero = fcjSubPeaks(tth, axial(0), fwhm);
        expect(atZero.length).toBeGreaterThan(1);
        expect(atZero.reduce((a, s) => a + s.weight, 0)).toBeCloseTo(1, 12);
        const limit = limitReference(tth, big, fwhm);
        for (const eta of [0, 0.5, 1]) {
          const y0 = peakFrom(xs, atZero, fwhm, eta);
          // No jump: min = 0 against min = 10⁻¹² and 10⁻⁹.
          for (const min of [1e-12, 1e-9]) {
            expect(maxRel(peakFrom(xs, fcjSubPeaks(tth, axial(min), fwhm), fwhm, eta), y0)).toBeLessThan(1e-7);
          }
          // Both against the independent reference: the limit's at 0, eq (6) as the paper writes it at 10⁻¹².
          expect(maxRel(y0, peakFrom(xs, limit, fwhm, eta))).toBeLessThan(FCJ_TOLERANCE);
          const { sl, hl } = axial(1e-12);
          expect(maxRel(peakFrom(xs, fcjSubPeaks(tth, { sl, hl }, fwhm), fwhm, eta), peakFrom(xs, referenceDistribution(tth, sl, hl, fwhm), fwhm, eta))).toBeLessThan(FCJ_TOLERANCE);
        }
      });
    }
  }

  it("S/L = H/L = 0 stays a single unit-weight peak: no asymmetry", () => {
    expect(fcjSubPeaks(10, { sl: 0, hl: 0 }, 0.05)).toEqual([{ center: 10, weight: 1 }]);
  });

  it("gives finite weights summing to 1 when S/L and H/L overflow, instead of NaN", () => {
    const subs = fcjSubPeaks(10, { sl: 1e308, hl: 1e308 }, 0.1);
    expect(subs.every((p) => Number.isFinite(p.weight) && Number.isFinite(p.center))).toBe(true);
    expect(subs.reduce((a, p) => a + p.weight, 0)).toBeCloseTo(1, 12);
  });

  it("is continuous where a panel is added (R crossing a multiple of Γ) and where S/L passes H/L", () => {
    const tth = 10;
    const axial = { sl: 0.02, hl: 0.02 };
    // R = 2θ − 2φ_min, eq (4); with Γ = R/3 the range is exactly three panels.
    const R = tth - Math.acos(Math.cos(tth * RAD) * Math.hypot(1, axial.sl + axial.hl)) / RAD;
    const atBoundary = R / 3;
    const wider = fcjSubPeaks(tth, axial, atBoundary * (1 + 1e-9)); // three panels
    const narrower = fcjSubPeaks(tth, axial, atBoundary * (1 - 1e-9)); // a fourth, of almost no width
    expect(narrower.length).toBeGreaterThan(wider.length);
    const xs = Array.from({ length: 400 }, (_, i) => tth - R - atBoundary + (i * (R + 2 * atBoundary)) / 399);
    expect(maxRel(peakFrom(xs, narrower, atBoundary, 0.5), peakFrom(xs, wider, atBoundary, 0.5))).toBeLessThan(1e-7);
    const equal = fcjSubPeaks(tth, axial, 0.01);
    const unequal = fcjSubPeaks(tth, { sl: 0.02, hl: 0.02 + 1e-12 }, 0.01);
    const xs2 = Array.from({ length: 400 }, (_, i) => tth - R - 0.05 + (i * (R + 0.1)) / 399);
    expect(maxRel(peakFrom(xs2, unequal, 0.01, 0.5), peakFrom(xs2, equal, 0.01, 0.5))).toBeLessThan(1e-7);
  });

  it(`uses ${FCJ_NODES_PER_PANEL} sub-peaks while the range is under one FWHM, and at most ${FCJ_MAX_PANELS + 1} panels`, () => {
    expect(fcjSubPeaks(20, { sl: 0.01, hl: 0.01 }, 0.1)).toHaveLength(FCJ_NODES_PER_PANEL);
    // S/L = H/L = 0.2 at 2θ = 20° with Γ = 0.001°: R = 20° = 20 000 Γ.
    expect(fcjSubPeaks(20, { sl: 0.2, hl: 0.2 }, 0.001).length).toBeLessThanOrEqual((FCJ_MAX_PANELS + 1) * FCJ_NODES_PER_PANEL);
  });
});

describe("FCJ asymmetry: the domain the accuracy is stated for (fcjInAccurateDomain)", () => {
  it("2θ < 90°: a peak at 90° or above, where no tail is drawn, is outside", () => {
    expect(fcjInAccurateDomain(89.99, { sl: 0.001, hl: 0.001 }, 0.1)).toBe(true);
    expect(fcjInAccurateDomain(90, { sl: 0.001, hl: 0.001 }, 0.1)).toBe(false);
    expect(fcjInAccurateDomain(120, { sl: 0.001, hl: 0.001 }, 0.1)).toBe(false);
  });

  it("S/L and H/L ≤ 0.2", () => {
    expect(fcjInAccurateDomain(60, { sl: 0.2, hl: 0.2 }, 0.5)).toBe(true);
    expect(fcjInAccurateDomain(60, { sl: 0.2001, hl: 0.01 }, 0.5)).toBe(false);
    expect(fcjInAccurateDomain(60, { sl: 0.01, hl: 0.2001 }, 0.5)).toBe(false);
  });

  it("tan 2θ ≥ S/L + H/L: below it eq (4) has no solution for 2φ_min", () => {
    // tan 5° = 0.08749.
    expect(fcjInAccurateDomain(5, { sl: 0.04, hl: 0.047 }, 1)).toBe(true);
    expect(fcjInAccurateDomain(5, { sl: 0.04, hl: 0.048 }, 1)).toBe(false);
  });

  it("R ≤ 256 Γ: beyond it the panels widen and the error grows", () => {
    const tth = 3;
    const axial = { sl: 0.01, hl: 0.01 };
    const R = tth - Math.acos(Math.cos(tth * RAD) * Math.hypot(1, axial.sl + axial.hl)) / RAD;
    expect(fcjInAccurateDomain(tth, axial, (R / FCJ_MAX_PANELS) * (1 + 1e-9))).toBe(true);
    expect(fcjInAccurateDomain(tth, axial, (R / FCJ_MAX_PANELS) * (1 - 1e-9))).toBe(false);
    // S/L = 0 with H/L given (the continuous limit) has the same range as its limit from above.
    expect(fcjInAccurateDomain(10, { sl: 0, hl: 0.02 }, 0.05)).toBe(true);
    expect(fcjInAccurateDomain(10, { sl: 0, hl: 0.02 }, 1e-5)).toBe(false);
  });

  it("S/L = H/L = 0: no divergence, the symmetric peak is exact at every angle", () => {
    for (const tth of [5, 60, 90, 150]) expect(fcjInAccurateDomain(tth, { sl: 0, hl: 0 }, 0.1)).toBe(true);
  });
});

/**
 * GSAS-II's calculated FCJ peaks. Generated with GSAS-II v5.11.0 (git 46b3d7b,
 * version 5849), by a script kept outside this repository:
 *   y = 100 · GSASIIpwd.getFCJVoigt3(tth, sig, gam, shl, x)[0]
 * (per degree; GSAS-II takes S/L = H/L = shl/2), at x = tth + (k0 + i)·step,
 * i = 0, 1, …; `peak` is the maximum of the same call on a grid of FWHM/400.
 * sig is the Gaussian variance in centidegrees², gam the Lorentzian FWHM in
 * centidegrees; the cases are Gaussian peaks (gam = 0.0005 of the FWHM) with
 * R/FWHM from 0.002 to 1.3. MATERIA builds the same peak from the same
 * numbers: Γ and η from tchPseudoVoigt, then fcjSubPeaks.
 */
const GSAS2_FCJ: readonly { tth: number; shl: number; sig: number; gam: number; step: number; k0: number; peak: number; y: readonly number[] }[] = [
  { tth: 5, shl: 0.002, sig: 18.0239792, gam: 0.00499999989, step: 0.025, k0: -9, peak: 9.392121,
    y: [0.0002127047, 0.0004030448, 0.002297651, 0.01910852, 0.1258303, 0.5947455, 1.992812, 4.724383, 7.921311, 9.39201, 7.873922, 4.668036, 1.957275, 0.5806557, 0.1221253, 0.01844593, 0.002215161, 0.0003951222] },
  { tth: 10, shl: 0.002, sig: 18.0239792, gam: 0.00499999989, step: 0.025, k0: -9, peak: 9.392259,
    y: [0.0002124122, 0.0004010079, 0.002276475, 0.01893934, 0.1248898, 0.5911911, 1.983908, 4.710377, 7.909689, 9.392231, 7.885786, 4.681957, 1.965984, 0.584085, 0.1230214, 0.01860522, 0.002234885, 0.0003970137] },
  { tth: 20, shl: 0.002, sig: 18.0239792, gam: 0.00499999989, step: 0.025, k0: -9, peak: 9.392294,
    y: [0.0002122641, 0.0003999862, 0.002265844, 0.01885416, 0.1244149, 0.5893904, 1.979381, 4.703229, 7.903717, 9.392288, 7.89182, 4.689084, 1.970461, 0.5858539, 0.123485, 0.01868788, 0.002245147, 0.0003979985] },
  { tth: 30, shl: 0.002, sig: 18.0239792, gam: 0.00499999989, step: 0.025, k0: -9, peak: 9.392289,
    y: [0.0002122066, 0.0003995908, 0.002261729, 0.01882115, 0.1242306, 0.5886903, 1.977618, 4.70044, 7.901378, 9.392297, 7.89417, 4.691868, 1.972213, 0.5865474, 0.1236671, 0.01872039, 0.002249187, 0.0003983864] },
  { tth: 20, shl: 0.04, sig: 18.0239792, gam: 0.00499999989, step: 0.025, k0: -14, peak: 8.259983,
    y: [0.0001001265, 0.0001176238, 0.000146238, 0.0002565206, 0.001017493, 0.005777492, 0.02873358, 0.1136205, 0.3610383, 0.951944, 2.137958, 4.08938, 6.46872, 8.116419, 7.784782, 5.559693, 2.906953, 1.101123, 0.3003153, 0.05892451, 0.008495728, 0.00108234, 0.0002747376] },
  { tth: 5, shl: 0.01, sig: 72.0959167, gam: 0.00999999978, step: 0.05, k0: -9, peak: 4.682568,
    y: [0.0001105637, 0.0002351553, 0.001489175, 0.0121292, 0.07643813, 0.3456287, 1.110243, 2.529167, 4.083928, 4.673012, 3.788284, 2.175711, 0.8852908, 0.2552963, 0.05229265, 0.007723769, 0.000928072, 0.0001803718] },
  { tth: 5, shl: 0.01, sig: 288.383667, gam: 0.0199999996, step: 0.1, k0: -9, peak: 2.346371,
    y: [5.403285e-05, 0.0001071315, 0.0006400218, 0.005289275, 0.03423446, 0.1589155, 0.5231367, 1.219067, 2.010186, 2.345156, 1.935491, 1.130131, 0.46692, 0.1365561, 0.02833125, 0.004228325, 0.0005071977, 9.432459e-05] },
  { tth: 20, shl: 0.01, sig: 288.383667, gam: 0.0199999996, step: 0.1, k0: -9, peak: 2.347978,
    y: [5.325423e-05, 0.0001013108, 0.00058012, 0.004822568, 0.03170916, 0.1496334, 0.5005653, 1.184791, 1.983367, 2.347908, 1.965336, 1.16335, 0.4870416, 0.1442709, 0.0302989, 0.004570315, 0.0005487098, 9.829373e-05] },
  { tth: 70, shl: 0.01, sig: 288.383667, gam: 0.0199999996, step: 0.1, k0: -9, peak: 2.348074,
    y: [5.305927e-05, 9.994997e-05, 0.0005659763, 0.00470965, 0.031082, 0.1472651, 0.4946378, 1.175479, 1.975654, 2.348073, 1.973232, 1.172599, 0.4928214, 0.1465451, 0.03089268, 0.004675795, 0.0005617621, 9.954525e-05] },
];

describe("FCJ asymmetry: GSAS-II's calculated peaks", () => {
  const LN2x8 = 8 * Math.LN2;
  for (const c of GSAS2_FCJ) {
    it(`2θ ${c.tth}°, SH/L ${c.shl}, σ² ${c.sig.toFixed(2)} cdeg²: within ${FCJ_TOLERANCE} of the peak height`, () => {
      const { fwhm, eta } = tchPseudoVoigt(Math.sqrt(LN2x8 * c.sig) / 100, c.gam / 100);
      const xs = c.y.map((_, i) => c.tth + (c.k0 + i) * c.step);
      const subs = fcjSubPeaks(c.tth, { sl: c.shl / 2, hl: c.shl / 2 }, fwhm);
      const ours = peakFrom(xs, subs, fwhm, eta);
      const worst = Math.max(...ours.map((v, i) => Math.abs(v - c.y[i]!)));
      expect(worst / c.peak).toBeLessThan(FCJ_TOLERANCE);
      // The comparison sees the asymmetry: the symmetric peak alone is further off.
      const symmetric = xs.map((x) => pseudoVoigt(x, c.tth, fwhm, eta));
      expect(Math.max(...symmetric.map((v, i) => Math.abs(v - c.y[i]!))) / c.peak).toBeGreaterThan(3 * FCJ_TOLERANCE);
    });
  }
});
