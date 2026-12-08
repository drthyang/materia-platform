import { describe, it, expect } from "vitest";
import type { SpaceGroup, StructureModel, UnitCell } from "@/core/crystal/types";
import type { MagneticModel } from "@/core/magnetic/types";
import type { Mat3, Vec3 } from "@/core/math/types";
import { buildSpaceGroup } from "@/core/crystal/spaceGroups";
import { transformCell, transformPosition, transformSpaceGroup } from "@/core/crystal/settings";
import { rotateUAniso, sphereU, uIsoFromBIso } from "@/core/crystal/adp";
import { allowedAnisotropicAdpModes } from "@/core/crystal/adpConstraints";
import { rotationOnUnitAxes } from "@/core/crystal/unitCell";
import { expandStructureAtoms, nuclearStructureFactor } from "@/core/diffraction/structureFactor";
import { cartesianAdpTensor } from "@/core/pdf/pairEnumerator";
import { crystalComponentsToCartesian } from "@/core/magnetic/moment";
import { expandMagneticAtoms } from "@/core/magnetic/structureFactor";
import { expandSpinField } from "@/core/crystal/cellExpansion";

/**
 * The CIF U^ij and a crystal-axis moment are components on NORMALIZED axes, so
 * an operation's fractional rotation R acts on them with the axis lengths in
 * it (unitCell.ts `rotationOnUnitAxes`). In every conventional setting R mixes
 * only axes of equal length and the factors are 1. They are not in a setting
 * read from a CIF with its own operations whose axes the symmetry mixes at
 * unequal lengths — here P4 with a′ = a + c (the same lattice; the 4-fold now
 * mixes a′, b and c).
 */
const cell: UnitCell = { a: 4, b: 4, c: 10, alpha: 90, beta: 90, gamma: 90 };
const p4 = buildSpaceGroup("P 4", cell);
const P: Mat3 = [[1, 0, 0], [0, 1, 0], [1, 0, 1]] as unknown as Mat3;
const cell2 = transformCell(cell, P);
const p4b: SpaceGroup = { operations: transformSpaceGroup(p4, P).operations };
const general: Vec3 = [0.13, 0.27, 0.31];
const B = 1.6;
const radiation = { kind: "neutron" as const, wavelength: 1.54 };
const model = (c: UnitCell, sg: SpaceGroup, position: Vec3, anisotropic: boolean): StructureModel => ({
  id: "x", name: "x", cell: c, spaceGroup: sg,
  sites: [{ label: "Ni", element: "Ni", position, occupancy: 1, adp: anisotropic ? { kind: "anisotropic", uAniso: sphereU(uIsoFromBIso(B), c) } : { kind: "isotropic", bIso: B } }],
} as StructureModel);

describe("the rotation of components on normalized axes", () => {
  it("is the operation's own matrix (the same object) wherever it mixes only axes of equal length", () => {
    for (const [symbol, c] of [["P 4", cell], ["P 6/m m m", { a: 3, b: 3, c: 5, alpha: 90, beta: 90, gamma: 120 }], ["F m -3 m", { a: 4, b: 4, c: 4, alpha: 90, beta: 90, gamma: 90 }], ["P 1 21/c 1", { a: 5, b: 6, c: 7, alpha: 90, beta: 105, gamma: 90 }]] as const) {
      for (const op of buildSpaceGroup(symbol, c).operations) {
        expect(rotationOnUnitAxes(c, op.rotation, "reciprocal")).toBe(op.rotation);
        expect(rotationOnUnitAxes(c, op.rotation, "direct")).toBe(op.rotation);
      }
    }
    expect(p4b.operations.some((op) => rotationOnUnitAxes(cell2, op.rotation, "reciprocal") !== op.rotation)).toBe(true);
  });

  it("a spherical U stays the sphere on every image, in the setting that mixes unequal axes", () => {
    const sphere = sphereU(0.02, cell2);
    for (const op of p4b.operations) {
      rotateUAniso(sphere, op.rotation, cell2).forEach((v, i) => expect(v).toBeCloseTo(sphere[i]!, 12));
    }
    // Every expanded atom's Cartesian tensor is U·1 (what the PDF's peak widths read).
    for (const atom of expandStructureAtoms(model(cell2, p4b, transformPosition(general, P), true))) {
      const U = cartesianAdpTensor(cell2, atom.adp);
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) expect(U[i]![j]!).toBeCloseTo(i === j ? uIsoFromBIso(B) : 0, 12);
    }
  });

  it("the structure factor of a spherical tensor is the isotropic one (it was off by up to 28 %)", () => {
    const position = transformPosition(general, P);
    for (const [h, k, l] of [[1, 2, 3], [2, 1, 1], [3, 0, 2], [0, 1, 4]] as const) {
      const iso = nuclearStructureFactor(model(cell2, p4b, position, false), radiation, h, k, l);
      const aniso = nuclearStructureFactor(model(cell2, p4b, position, true), radiation, h, k, l);
      expect(aniso.re).toBeCloseTo(iso.re, 10);
      expect(aniso.im).toBeCloseTo(iso.im, 10);
    }
  });

  it("the modes a 4-fold axis allows hold the sphere; a general site has six", () => {
    const onAxis = transformPosition([0, 0, 0.2], P);
    const sphere = sphereU(0.02, cell2);
    const { modes, dimension } = allowedAnisotropicAdpModes(p4b.operations, onAxis, sphere, cell2);
    expect(dimension).toBe(2); // U⊥ and U∥, as in the conventional setting
    const rebuilt = [0, 1, 2, 3, 4, 5].map((c) => modes.reduce((t, m) => t + m.coefficient * m.basis[c]!, 0));
    rebuilt.forEach((v, c) => expect(v).toBeCloseTo(sphere[c]!, 12));
    expect(allowedAnisotropicAdpModes(p4b.operations, transformPosition(general, P), sphere, cell2).dimension).toBe(6);
    expect(allowedAnisotropicAdpModes(p4.operations, [0, 0, 0.2], sphereU(0.02, cell), cell).dimension).toBe(2);
  });

  it("a crystal-axis moment keeps its length on every image, in the structure factor and in the spin field", () => {
    const structure = model(cell2, p4b, transformPosition(general, P), false);
    const components: Vec3 = [1.2, 0.7, 0.4];
    const length = Math.hypot(...crystalComponentsToCartesian(cell2, components));
    const magnetic = (frame: "crystallographic" | "cartesian"): MagneticModel => ({
      id: "m", structureId: "x", propagation: [[0, 0, 0]],
      moments: [{ siteLabel: "Ni", frame, formFactorId: "Ni2", components: frame === "cartesian" ? crystalComponentsToCartesian(cell2, components) : components }],
    });
    const crystal = expandMagneticAtoms(structure, magnetic("crystallographic"));
    const cartesian = expandMagneticAtoms(structure, magnetic("cartesian")); // exact in any setting: M·R·M⁻¹
    expect(crystal.length).toBe(4);
    crystal.forEach((atom, i) => {
      expect(Math.hypot(...atom.momentCart)).toBeCloseTo(length, 12);
      atom.momentCart.forEach((v, c) => expect(v).toBeCloseTo(cartesian[i]!.momentCart[c]!, 12));
    });
    for (const atom of expandSpinField(structure, magnetic("crystallographic")).atoms) {
      expect(Math.hypot(...crystalComponentsToCartesian(cell2, atom.moment!))).toBeCloseTo(length, 12);
    }
  });
});
