import { describe, it, expect } from "vitest";
import type { StructureModel, UnitCell } from "@/core/crystal/types";
import type { MagneticModel, MagneticMoment } from "@/core/magnetic/types";
import type { Vec3 } from "@/core/math/types";
import { buildSpaceGroup } from "@/core/crystal/spaceGroups";
import { expandSpinField } from "@/core/crystal/cellExpansion";
import { cartesianToCrystalComponents, crystalComponentsToCartesian } from "@/core/magnetic/moment";
import { expandMagneticAtoms, magneticStructureFactor } from "@/core/magnetic/structureFactor";

/**
 * A moment may be given along the crystal axes (â, b̂, ĉ) or in Cartesian
 * components. The two are one vector, so every image of it must be the same:
 * the Cartesian components turn by R_cart = M·R·M⁻¹, not by the fractional R,
 * which is not an orthogonal matrix on oblique axes.
 */
const hex: UnitCell = { a: 5, b: 5, c: 6, alpha: 90, beta: 90, gamma: 120 };
const structure: StructureModel = {
  id: "h", name: "h", cell: hex, spaceGroup: buildSpaceGroup("P 3", hex),
  sites: [{ label: "Mn", element: "Mn", position: [0.3, 0.1, 0.2], occupancy: 1, adp: { kind: "isotropic", bIso: 0.3 } }],
} as StructureModel;

const model = (k: Vec3, moment: Omit<MagneticMoment, "siteLabel" | "formFactorId">): MagneticModel => ({
  id: "m", structureId: "h", propagation: [k], moments: [{ siteLabel: "Mn", formFactorId: "Mn2", ...moment }],
});
/** The same moment in both frames. */
const bothFrames = (k: Vec3, crystal: Vec3, sinCrystal?: Vec3): { crystallographic: MagneticModel; cartesian: MagneticModel } => ({
  crystallographic: model(k, { frame: "crystallographic", components: crystal, ...(sinCrystal ? { sinComponents: sinCrystal } : {}) }),
  cartesian: model(k, {
    frame: "cartesian",
    components: crystalComponentsToCartesian(hex, crystal),
    ...(sinCrystal ? { sinComponents: crystalComponentsToCartesian(hex, sinCrystal) } : {}),
  }),
});

describe("a moment in Cartesian components is the same vector as in crystal-axis components", () => {
  it("the two conversions are inverses on oblique axes", () => {
    const m: Vec3 = [1.3, -0.7, 2.1];
    cartesianToCrystalComponents(hex, crystalComponentsToCartesian(hex, m)).forEach((v, i) => expect(v).toBeCloseTo(m[i]!, 13));
  });

  it("under the 3-fold of a hexagonal cell every image keeps its length (the third came out 2.83 μ_B for 2)", () => {
    const { crystallographic, cartesian } = bothFrames([0, 0, 0], [2, 0, 0]);
    const a = expandMagneticAtoms(structure, crystallographic);
    const b = expandMagneticAtoms(structure, cartesian);
    expect(b.length).toBe(3);
    b.forEach((atom, i) => {
      expect(Math.hypot(...atom.momentCart)).toBeCloseTo(2, 12);
      atom.momentCart.forEach((v, c) => expect(v).toBeCloseTo(a[i]!.momentCart[c]!, 12));
    });
  });

  it("the magnetic structure factor is the same in either frame: k = 0, and a two-arm k with a sine part", () => {
    const cases = [bothFrames([0, 0, 0], [1.5, 0.4, 0.8]), bothFrames([0, 0, 0.25], [2, 0.5, 0], [0, 1.2, 0.7])];
    for (const { crystallographic, cartesian } of cases) {
      const k = crystallographic.propagation[0]!;
      let strongest = 0;
      for (const [h, kk, l] of [[1, 0, 0], [1, 1, 0], [0, 1, 1], [2, -1, 1], [1, 2, 3]] as const) {
        const index: Vec3 = [h + k[0], kk + k[1], l + k[2]];
        const a = magneticStructureFactor(structure, crystallographic, ...index).squared;
        const b = magneticStructureFactor(structure, cartesian, ...index).squared;
        expect(Math.abs(a - b)).toBeLessThanOrEqual(1e-10 * Math.max(a, 1));
        strongest = Math.max(strongest, a);
      }
      expect(strongest).toBeGreaterThan(0);
    }
  });

  it("the spin field (the structure view, the magnetic PDF) reads the Cartesian frame too", () => {
    const { crystallographic, cartesian } = bothFrames([0, 0, 0.5], [2, 0.5, 1]);
    const a = expandSpinField(structure, crystallographic).atoms;
    const b = expandSpinField(structure, cartesian).atoms;
    expect(b.filter((atom) => atom.moment).length).toBe(6);
    b.forEach((atom, i) => atom.moment?.forEach((v, c) => expect(v).toBeCloseTo(a[i]!.moment![c]!, 12)));
  });
});
