import { describe, it, expect } from "vitest";
import { cylinderAbsorption, lorentzPolarization, marchDollase, marchDollaseFamily, powderPeakIntensities, surfaceRoughness } from "@/core/diffraction/intensity";
import type { StructureModel, UnitCell } from "@/core/crystal/types";
import { buildSpaceGroup } from "@/core/crystal/spaceGroups";
import { generateReflections, lauEquivalents, type Reflection } from "@/core/diffraction/reflections";
import { nuclearStructureFactorSquared } from "@/core/diffraction/structureFactor";

describe("lorentzPolarization", () => {
  it("weights the perpendicular X-ray component by P", () => {
    // docs/EQUATIONS.md, Lorentz and polarization. λ = d gives θ = 30°.
    // P + (1 − P) cos²60° = 3/4 + 1/16. Divide by sin²30° cos30° = √3/8.
    const lp = lorentzPolarization({ kind: "xray", wavelength: 1.5, polarization: 0.75 }, 1.5);
    expect(lp).toBeCloseTo(13 / (2 * Math.sqrt(3)), 12);
  });
});

describe("cylinderAbsorption (GSAS-II Debye–Scherrer)", () => {
  it("is unity with no absorber and decreases as μR grows", () => {
    expect(cylinderAbsorption(0, 10)).toBe(1);
    const a05 = cylinderAbsorption(0.5, 10);
    const a1 = cylinderAbsorption(1.0, 10);
    const a2 = cylinderAbsorption(2.0, 10);
    expect(a05).toBeLessThan(1);
    expect(a1).toBeLessThan(a05);
    expect(a2).toBeLessThan(a1);
    expect(a2).toBeGreaterThan(0);
  });

  it("stays finite and positive across the μR=3 branch boundary", () => {
    for (const muR of [2.9, 3.0, 3.1, 5, 8]) {
      const a = cylinderAbsorption(muR, 20);
      expect(Number.isFinite(a)).toBe(true);
      expect(a).toBeGreaterThan(0);
      expect(a).toBeLessThan(1);
    }
  });

  it("is angle-dependent (cylinder path length varies with 2θ)", () => {
    expect(cylinderAbsorption(1.5, 5)).not.toBeCloseTo(cylinderAbsorption(1.5, 60), 4);
  });
});

describe("surfaceRoughness (Suortti flat-plate)", () => {
  it("is the identity at SRA=1 or SRB=0 (no roughness)", () => {
    expect(surfaceRoughness(1, 0.2, 20)).toBe(1);
    expect(surfaceRoughness(0.8, 0, 20)).toBe(1);
  });

  it("normalizes to 1 at θ=90° (2θ=180°) and suppresses low-angle intensity", () => {
    // GSAS-II SurfaceRough normalizes T2 so C=1 at back-scattering.
    expect(surfaceRoughness(0.6, 0.15, 180)).toBeCloseTo(1, 6);
    const low = surfaceRoughness(0.6, 0.15, 20);
    expect(low).toBeLessThan(1);
    expect(low).toBeGreaterThan(0);
  });

  it("increases monotonically from low to high angle", () => {
    const c10 = surfaceRoughness(0.6, 0.15, 10);
    const c40 = surfaceRoughness(0.6, 0.15, 40);
    const c120 = surfaceRoughness(0.6, 0.15, 120);
    expect(c10).toBeLessThan(c40);
    expect(c40).toBeLessThan(c120);
  });

  it("matches the GSAS-II closed form C=[SRA+(1-SRA)e^(-SRB/sinθ)]/[SRA+(1-SRA)e^(-SRB)]", () => {
    const sra = 0.7, srb = 0.2, twoTheta = 30;
    const sinTheta = Math.sin((twoTheta / 2) * (Math.PI / 180));
    const expected = (sra + (1 - sra) * Math.exp(-srb / sinTheta)) / (sra + (1 - sra) * Math.exp(-srb));
    expect(surfaceRoughness(sra, srb, twoTheta)).toBeCloseTo(expected, 12);
  });
});

describe("marchDollase preferred orientation", () => {
  const cubic: UnitCell = { a: 5, b: 5, c: 5, alpha: 90, beta: 90, gamma: 90 };
  it("returns 1 for a random distribution (r=1)", () => {
    expect(marchDollase(cubic, [0, 0, 1], 1, 1, 1, 1)).toBe(1);
  });
  it("enhances the axis reflection and suppresses the perpendicular for r<1", () => {
    // Platy crystallites (r<1): the (00l) parallel to the MD axis is enhanced,
    // (h00) perpendicular is suppressed — opposite sides of 1.
    const parallel = marchDollase(cubic, [0, 0, 1], 0, 0, 2, 0.7);
    const perpendicular = marchDollase(cubic, [0, 0, 1], 2, 0, 0, 0.7);
    expect(parallel).toBeGreaterThan(1);
    expect(perpendicular).toBeLessThan(1);
  });
});

describe("March–Dollase on a powder family", () => {
  const cubic: UnitCell = { a: 5, b: 5, c: 5, alpha: 90, beta: 90, gamma: 90 };
  const r = 0.7;
  it("averages over the family's members: cubic (100) on [001] has two along the axis, four across", () => {
    const sg = buildSpaceGroup(221);
    expect(marchDollaseFamily(cubic, sg, [0, 0, 1], 2, 0, 0, r)).toBeCloseTo((2 * r ** -3 + 4 * r ** 1.5) / 6, 12);
  });
  it("is the powder intensity's correction", () => {
    const sg = buildSpaceGroup(221);
    const model = { id: "x", name: "x", cell: cubic, spaceGroup: sg, sites: [{ label: "A", element: "Fe", position: [0, 0, 0], occupancy: 1, adp: { kind: "isotropic", bIso: 0.4 } }] } as StructureModel;
    const refl = generateReflections(cubic, sg, 2, 3).filter((x) => x.h === 2 && x.k === 0 && x.l === 0);
    const radiation = { kind: "neutron", wavelength: 1.5 } as const;
    const [plain] = powderPeakIntensities(model, radiation, refl, 1, undefined);
    const [textured] = powderPeakIntensities(model, radiation, refl, 1, { axis: [0, 0, 1], ratio: r });
    expect(textured!.intensity / plain!.intensity).toBeCloseTo((2 * r ** -3 + 4 * r ** 1.5) / 6, 10);
  });
});

describe("a powder line whose Friedel mates scatter differently (no inversion, an absorbing nucleus)", () => {
  const radiation = { kind: "neutron", wavelength: 1.54 } as const;
  const iso = (bIso: number) => ({ kind: "isotropic" as const, bIso });
  const cubic: UnitCell = { a: 6.48, b: 6.48, c: 6.48, alpha: 90, beta: 90, gamma: 90 };
  const zincBlende = (cation: string, anion: string): StructureModel => ({
    id: "zb", name: "zb", cell: cubic, spaceGroup: buildSpaceGroup("F -4 3 m", cubic),
    sites: [
      { label: "M", element: cation, position: [0, 0, 0], occupancy: 1, adp: iso(0.5) },
      { label: "X", element: anion, position: [0.25, 0.25, 0.25], occupancy: 1, adp: iso(0.5) },
    ],
  } as StructureModel);
  const hex: UnitCell = { a: 4.136, b: 4.136, c: 6.714, alpha: 90, beta: 90, gamma: 120 };
  const wurtziteCdS: StructureModel = {
    id: "cds", name: "CdS", cell: hex, spaceGroup: buildSpaceGroup("P 63 m c", hex),
    sites: [
      { label: "Cd", element: "Cd", position: [1 / 3, 2 / 3, 0], occupancy: 1, adp: iso(0.6) },
      { label: "S", element: "S", position: [1 / 3, 2 / 3, 0.377], occupancy: 1, adp: iso(0.7) },
    ],
  } as StructureModel;
  /** The definition: |F|² summed over every member of the line's Laue family. */
  const familySum = (model: StructureModel, r: Reflection): number =>
    lauEquivalents(model.spaceGroup, r.h, r.k, r.l).reduce((sum, [h, k, l]) => sum + nuclearStructureFactorSquared(model, radiation, h, k, l), 0);
  const unitIntensities = (model: StructureModel, refl: readonly Reflection[]): number[] =>
    powderPeakIntensities(model, radiation, refl, 1, undefined, false).map((p) => p.intensity);

  it("CdTe, natural Cd: the (111) line is 4·|F(111)|² + 4·|F(−1−1−1)|², 14 % above 8·|F(111)|²", () => {
    const cdte = zincBlende("Cd", "Te");
    const refl = generateReflections(cubic, cdte.spaceGroup, 3.5, 4.0);
    expect(refl.map((r) => [r.h, r.k, r.l, r.multiplicity])).toEqual([[1, 1, 1, 8]]);
    const direct = nuclearStructureFactorSquared(cdte, radiation, 1, 1, 1);
    const mate = nuclearStructureFactorSquared(cdte, radiation, -1, -1, -1);
    expect(mate / direct).toBeGreaterThan(1.3); // the pair differs: b(Cd) = 4.87 − 0.70i fm
    const [line] = unitIntensities(cdte, refl);
    expect(line).toBeCloseTo(4 * direct + 4 * mate, 9);
    expect(line! / (8 * direct)).toBeCloseTo(1.1633, 3);
  });

  it("every line is |F|² summed over its family (CdTe, wurtzite CdS)", () => {
    for (const model of [zincBlende("Cd", "Te"), wurtziteCdS]) {
      const refl = generateReflections(model.cell, model.spaceGroup, 0.9, 10);
      expect(refl.length).toBeGreaterThan(20);
      const lines = unitIntensities(model, refl);
      let differing = 0;
      refl.forEach((r, i) => {
        const sum = familySum(model, r);
        expect(Math.abs(lines[i]! - sum)).toBeLessThanOrEqual(1e-10 * Math.max(sum, 1));
        if (Math.abs(sum - r.multiplicity * nuclearStructureFactorSquared(model, radiation, r.h, r.k, r.l)) > 1e-6 * sum) differing++;
      });
      expect(differing).toBeGreaterThan(0); // one member times the multiplicity is wrong on these
    }
  });

  it("with real amplitudes, or with an inversion, a line stays m·|F|² of its representative, bit for bit", () => {
    const zns = zincBlende("Zn", "S"); // no inversion, real scattering lengths
    const cdo: StructureModel = { ...zincBlende("Cd", "O"), spaceGroup: buildSpaceGroup("F m -3 m", cubic), sites: [zincBlende("Cd", "O").sites[0]!, { ...zincBlende("Cd", "O").sites[1]!, position: [0.5, 0.5, 0.5] }] };
    for (const model of [zns, cdo]) {
      const refl = generateReflections(model.cell, model.spaceGroup, 0.9, 10);
      const lines = unitIntensities(model, refl);
      refl.forEach((r, i) => expect(lines[i]).toBe(r.multiplicity * 1 * 1 * nuclearStructureFactorSquared(model, radiation, r.h, r.k, r.l) * 1));
    }
  });
});
