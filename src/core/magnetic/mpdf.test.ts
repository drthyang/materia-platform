import { describe, it, expect } from "vitest";
import type { UnitCell } from "@/core/crystal/types";
import {
  computeNormalizedMpdf,
  enumerateSpinPairs,
  averageMomentSq,
  netMomentPerSpin,
  mpdfExtendedGrid,
  formFactorEnvelope,
  j0Profile,
  computeUnnormalizedMpdf,
  spinCount,
  MPDF_GRID_EXTENSION,
  type MpdfSpin,
} from "@/core/magnetic/mpdf";

// a = b = 6 ≠ 4 = c/2 so the 4 Å AFM bond along c is the ONLY pair at 4 Å —
// with a = 4 the in-plane same-sublattice neighbours land on the same distance
// and their positive transverse correlation cancels the AFM peak.
const CELL: UnitCell = { a: 6, b: 6, c: 8, alpha: 90, beta: 90, gamma: 90 };
/** AFM stacking along c: +m at z=0, −m at z=½ (nearest inter-spin distance 4 Å). */
const AFM: MpdfSpin[] = [
  { position: [0, 0, 0], moment: [3, 0, 0] },
  { position: [0, 0, 0.5], moment: [-3, 0, 0] },
];
const FM: MpdfSpin[] = [
  { position: [0, 0, 0], moment: [3, 0, 0] },
  { position: [0, 0, 0.5], moment: [3, 0, 0] },
];

const GRID = mpdfExtendedGrid(12, 0.02);
const at = (r: number): number => Math.round(r / 0.02);

describe("mPDF kernel physics", () => {
  it("extended grid spans 0 … rMax + extension", () => {
    expect(GRID[0]).toBe(0);
    expect(GRID[GRID.length - 1]!).toBeCloseTo(12 + MPDF_GRID_EXTENSION, 9);
  });

  it("an AFM nearest-neighbour pair with transverse moments gives a NEGATIVE peak", () => {
    // Bond along c, moments along a ⇒ fully transverse: A_ij = −|m|² < 0.
    const f = computeNormalizedMpdf(CELL, AFM, GRID, { psigma: 0.1 });
    expect(f[at(4)]!).toBeLessThan(0);
    // The same-sublattice neighbour at 8 Å (parallel moments) is positive.
    expect(f[at(8)]!).toBeGreaterThan(0);
  });

  it("the FM case flips the 4 Å correlation positive", () => {
    const f = computeNormalizedMpdf(CELL, FM, GRID, { psigma: 0.1 });
    expect(f[at(4)]!).toBeGreaterThan(0);
  });

  it("the FM net-moment line keeps f(r) oscillating about zero (AFM unaffected)", () => {
    // Without the −4πrρ₀m̄² term a ferromagnet's baseline grows linearly; with
    // it the mean over several periods stays near zero.
    const f = computeNormalizedMpdf(CELL, FM, GRID, { psigma: 0.1 });
    const i0 = at(2);
    const i1 = at(14);
    let mean = 0;
    let scale = 0;
    for (let k = i0; k < i1; k++) {
      mean += f[k]!;
      scale = Math.max(scale, Math.abs(f[k]!));
    }
    mean /= i1 - i0;
    expect(Math.abs(mean)).toBeLessThan(0.05 * scale);
    expect(netMomentPerSpin(FM)).toBeCloseTo(3, 12);
    expect(netMomentPerSpin(AFM)).toBe(0);
    expect(averageMomentSq(AFM)).toBeCloseTo(9, 12);
  });

  it("ordScale is a pure multiplier and corrLength damps high r", () => {
    const f1 = computeNormalizedMpdf(CELL, AFM, GRID, { psigma: 0.1 });
    const f2 = computeNormalizedMpdf(CELL, AFM, GRID, { psigma: 0.1, ordScale: 2.5 });
    for (let k = 0; k < GRID.length; k += 37) expect(f2[k]!).toBeCloseTo(2.5 * f1[k]!, 10);
    const damped = computeNormalizedMpdf(CELL, AFM, GRID, { psigma: 0.1, corrLength: 3 });
    expect(Math.abs(damped[at(12)]!)).toBeLessThan(Math.abs(f1[at(12)]!) * 0.1);
    expect(damped[at(4)]! / f1[at(4)]!).toBeCloseTo(Math.exp(-4 / 3), 6);
  });

  it("a precomputed spin-pair list is bit-identical to inline enumeration", () => {
    const pairs = enumerateSpinPairs(CELL, AFM.map((s) => s.position), GRID[GRID.length - 1]! + 0.01);
    const a = computeNormalizedMpdf(CELL, AFM, GRID, { psigma: 0.1, qdamp: 0.02 });
    const b = computeNormalizedMpdf(CELL, AFM, GRID, { psigma: 0.1, qdamp: 0.02 }, pairs);
    expect(Array.from(b)).toEqual(Array.from(a));
  });

  it("collinear moments ALONG the bond contribute only baseline (A_ij = 0)", () => {
    // Moments parallel to c and the 4 Å bond along c: transverse part is zero,
    // so no δ peak at 4 Å — only the smooth B_ij baseline (no sharp feature).
    const longitudinal: MpdfSpin[] = [
      { position: [0, 0, 0], moment: [0, 0, 3] },
      { position: [0, 0, 0.5], moment: [0, 0, -3] },
    ];
    const f = computeNormalizedMpdf(CELL, longitudinal, GRID, { psigma: 0.05 });
    const transverse = computeNormalizedMpdf(CELL, AFM, GRID, { psigma: 0.05 });
    // The transverse config has a deep sharp peak at 4 Å; the longitudinal one
    // must be far smaller there (baseline only).
    expect(Math.abs(f[at(4)]!)).toBeLessThan(0.2 * Math.abs(transverse[at(4)]!));
  });
});

/**
 * Regression: the form-factor envelope's r = 0 must be located by its own
 * `center` index, not re-derived as round(rHalfWidth / step). `formFactorEnvelope`
 * builds its grid from nHalf = round(rMax / rStep), so for a step that does not
 * divide rMax (0.03 Å: 2·nHalf = 334 but round(10/0.03) = 333) the two disagree
 * by one bin — which slid the WHOLE ordered mPDF term one r-step against the
 * nuclear peaks. Every committed golden uses rStep = 0.01, which divides evenly,
 * so none of them could see it.
 */
describe("form-factor envelope centering", () => {
  for (const step of [0.01, 0.02, 0.025, 0.03, 0.015, 0.04]) {
    it(`r = 0 is the reported center at step ${step} Å`, () => {
      const env = formFactorEnvelope(j0Profile(["Mn2"]), 5, step);
      // The self-convolution of an even function is even about r = 0, and peaks
      // there — so the true center is both the maximum and the symmetry point.
      let argmax = 0;
      for (let k = 1; k < env.s.length; k++) if (env.s[k]! > env.s[argmax]!) argmax = k;
      expect(env.center).toBe(argmax);
      for (const d of [1, 5, 20]) {
        expect(env.s[env.center + d]!).toBeCloseTo(env.s[env.center - d]!, 12);
      }
    });
  }

  it("the magnetic peak lands at the same r whatever the grid step", () => {
    // The AFM 4 Å bond must stay at 4 Å: a mis-centered envelope shifts d(r)
    // by one step, which a step-dependent peak position exposes.
    const peakR = (step: number): number => {
      const grid = mpdfExtendedGrid(10, step);
      const f = computeNormalizedMpdf(CELL, AFM, grid, { psigma: 0.1 });
      const env = formFactorEnvelope(j0Profile(["Mn2"]), 5, step);
      const d = computeUnnormalizedMpdf(grid, f, env, 0, averageMomentSq(AFM));
      // Most-negative point in 3–5 Å (the transverse AFM bond).
      let best = -1;
      for (let k = 0; k < grid.length; k++) {
        const r = grid[k]!;
        if (r < 3 || r > 5) continue;
        if (best < 0 || d[k]! < d[best]!) best = k;
      }
      return grid[best]!;
    };
    for (const step of [0.02, 0.03, 0.015]) {
      expect(Math.abs(peakR(step) - peakR(0.01)), `step ${step}`).toBeLessThan(0.031);
    }
  });
});

/**
 * A site's occupancy by the magnetic atom is the probability that its spin is
 * there: pairs carry o_i·o_j and the spins number Σ o_i. The kernel counted
 * every site as a full spin.
 */
describe("partly occupied magnetic sites", () => {
  const withOccupancy = (spins: readonly MpdfSpin[], o: number): MpdfSpin[] => spins.map((sp) => ({ ...sp, occupancy: o }));

  it("full sites (o = 1, or none given) are the plain sums, bit for bit", () => {
    for (const spins of [AFM, FM]) {
      expect(computeNormalizedMpdf(CELL, withOccupancy(spins, 1), GRID, { psigma: 0.1, corrLength: 20 })).toEqual(computeNormalizedMpdf(CELL, spins, GRID, { psigma: 0.1, corrLength: 20 }));
      expect(averageMomentSq(withOccupancy(spins, 1))).toBe(averageMomentSq(spins));
      expect(netMomentPerSpin(withOccupancy(spins, 1))).toBe(netMomentPerSpin(spins));
      expect(spinCount(spins)).toBe(2);
    }
  });

  it("every site at occupancy o: f(r) per spin is o times the full one (o² pairs over o·N spins), ⟨m²⟩ and m̄ per spin unchanged", () => {
    for (const spins of [AFM, FM]) {
      const full = computeNormalizedMpdf(CELL, spins, GRID, { psigma: 0.1 });
      const half = computeNormalizedMpdf(CELL, withOccupancy(spins, 0.5), GRID, { psigma: 0.1 });
      const top = Math.max(...Array.from(full, Math.abs));
      for (let k = 0; k < full.length; k++) expect(Math.abs(half[k]! - 0.5 * full[k]!)).toBeLessThanOrEqual(1e-12 * top);
      expect(spinCount(withOccupancy(spins, 0.5))).toBe(1);
      expect(averageMomentSq(withOccupancy(spins, 0.5))).toBeCloseTo(averageMomentSq(spins), 14);
      expect(netMomentPerSpin(withOccupancy(spins, 0.5))).toBeCloseTo(netMomentPerSpin(spins), 14);
    }
  });

  it("an empty site is no spin: it changes nothing, and a box of empty sites has no magnetic PDF", () => {
    const extra: MpdfSpin[] = [...AFM, { position: [0.5, 0.5, 0.25], moment: [0, 5, 0], occupancy: 0 }];
    const f = computeNormalizedMpdf(CELL, extra, GRID, { psigma: 0.1 });
    const plain = computeNormalizedMpdf(CELL, AFM, GRID, { psigma: 0.1 });
    for (let k = 0; k < f.length; k++) expect(f[k]!).toBeCloseTo(plain[k]!, 12);
    expect(averageMomentSq(extra)).toBe(averageMomentSq(AFM));
    expect(Array.from(computeNormalizedMpdf(CELL, withOccupancy(AFM, 0), GRID, { psigma: 0.1 })).every((v) => v === 0)).toBe(true);
    expect(averageMomentSq(withOccupancy(AFM, 0))).toBe(0);
  });

  it("the ⟨j0⟩ profile of two ions is their mean weighted by their spins", () => {
    const equal = j0Profile(["Mn2", "Fe3"]);
    const weighted = j0Profile(["Mn2", "Fe3"], 25, 0.01, [3, 1]);
    const mn = j0Profile(["Mn2"]);
    const fe = j0Profile(["Fe3"]);
    const k = 400; // Q = 4 Å⁻¹
    expect(equal.f[k]!).toBeCloseTo((mn.f[k]! + fe.f[k]!) / 2, 14);
    expect(weighted.f[k]!).toBeCloseTo((3 * mn.f[k]! + fe.f[k]!) / 4, 14);
    expect(j0Profile(["Mn2"], 25, 0.01, [0.5]).f[k]!).toBeCloseTo(mn.f[k]!, 14);
  });
});

describe("a crystal's spin pairs do not depend on which lattice image of a spin is listed (THY-70)", () => {
  // The image range of enumerateSpinPairs, ceil((rMax + body diagonal)·|a*|),
  // as in pdf/pairEnumerator.ts: a spin listed far outside the cell (the
  // nuclear positions it follows, moved by a large distortion-mode amplitude)
  // must pair as the same spin in the cell does, since the crystal is the same.
  const rMax = GRID[GRID.length - 1]! + 0.01;
  const moved = (k: number): MpdfSpin[] => [AFM[0]!, { ...AFM[1]!, position: [AFM[1]!.position[0], AFM[1]!.position[1], AFM[1]!.position[2] + k] }];

  for (const k of [10, -10]) {
    it(`lists the same pairs, and gives the same f(r), with one spin ${k > 0 ? "+" : "−"}10 cells along c`, () => {
      const far = moved(k);
      expect(enumerateSpinPairs(CELL, far.map((s) => s.position), rMax).length).toBe(enumerateSpinPairs(CELL, AFM.map((s) => s.position), rMax).length);
      const profile = { psigma: 0.1 };
      const f0 = computeNormalizedMpdf(CELL, AFM, GRID, profile);
      const f1 = computeNormalizedMpdf(CELL, far, GRID, profile);
      const peak = Math.max(...Array.from(f0, Math.abs));
      let worst = 0;
      for (let i = 0; i < f0.length; i++) worst = Math.max(worst, Math.abs(f1[i]! - f0[i]!));
      // Round-off only: the distances are the same up to the last bits of a coordinate ten cells out.
      expect(worst).toBeLessThan(1e-9 * peak);
    });
  }
});
