import { describe, expect, it } from "vitest";
import { buildSpaceGroup } from "@/core/crystal/spaceGroups";
import type { StructureModel } from "@/core/crystal/types";
import { powderPeakIntensities } from "@/core/diffraction/intensity";
import { applyParameters } from "@/core/workflow/apply";
import { buildPdfSpec } from "@/core/workflow/pdf";
import { buildSingleCrystalSpec, singleCrystalRefinementComparison } from "@/core/workflow/singleCrystalRefinement";
import { buildStructureRefinement } from "@/core/workflow/structureRefinement";
import { valuesOf } from "@/testSupport/sharedSite";

function structure(c: number, o: number): StructureModel {
  return {
    id: "co", name: "C and O",
    cell: { a: 6, b: 6, c: 6, alpha: 90, beta: 90, gamma: 90 },
    spaceGroup: buildSpaceGroup(1),
    sites: [
      { label: "C1", element: "C", position: [c, 0, 0], occupancy: 1, adp: { kind: "isotropic", bIso: 0 } },
      { label: "O1", element: "O", position: [o, 0, 0], occupancy: 1, adp: { kind: "isotropic", bIso: 4 } },
    ],
  };
}

const radiation = { kind: "neutron", wavelength: 1.54 } as const;
const hkl = { h: 3, k: 0, l: 0 };
const data = { id: "sc", name: "300", radiation, reflections: [{ ...hkl, iObs: 0 }] };
const builders = {
  "single crystal": (s: StructureModel) => buildSingleCrystalSpec(s, data, { scale: 1, refineOccupancy: true }),
  powder: (s: StructureModel) => buildStructureRefinement(s, {
    id: "powder", name: "powder", radiation, xUnit: "dSpacing", points: [],
  }, { refineOccupancy: true }),
  PDF: (s: StructureModel) => buildPdfSpec(s, { id: "pdf", name: "PDF", scatteringType: "neutron", points: [] }),
};

for (const [name, build] of Object.entries(builders)) {
  describe(name, () => {
    it("shares rows only within 1e-3 of a lattice translation", () => {
      const count = (x: number) => build(structure(0, x)).params.filter((p) => p.kind === "bIso").length;
      expect(count(2.00099)).toBe(1);
      expect(count(2.00101)).toBe(2);
    });

    it("gives O1 independent rows a cell and a quarter away", () => {
      const s = structure(0, 1.25);
      const { params, bindings } = build(s);
      const values = valuesOf(params);
      expect(values).toMatchObject({ B_O1: 4, occ_O1: 1, pos_O1_0: 0, pos_O1_1: 0, pos_O1_2: 0 });
      expect(params.find((p) => p.id === "occ_O1")!.expression).toBeUndefined();
      const { model } = applyParameters(s, bindings, { ...values, B_O1: 2, occ_O1: 0.5, pos_O1_0: 0.125 });
      expect(model.sites[0]).toEqual(s.sites[0]);
      expect(model.sites[1]).toMatchObject({ adp: { bIso: 2 }, occupancy: 0.5, position: [1.375, 0, 0] });
    });

    it.each([[0, 1], [0, 2], [0.9999, 0], [-0.00005, 1]])("shares B and shifts at %s and %s", (c, o) => {
      const { params, bindings } = build(structure(c, o));
      expect(params.filter((p) => p.kind === "bIso")).toHaveLength(1);
      expect(params.filter((p) => p.kind === "positionShift")).toHaveLength(3);
      const targets = bindings.filter((b) => b.targetKey === "O1").map((b) => b.parameterId);
      expect(targets).toEqual(expect.arrayContaining(["B_C1", "pos_C1_0", "pos_C1_1", "pos_C1_2"]));
    });
  });
}

// (300): sin θ / λ = 3/12 = 0.25. O at x = 1.25 has phase 2π × 3.75, so
// F = 6.646 exp(−B_C × 0.0625) − i 5.803 exp(−4 × 0.0625) fm.
describe.each([0, 1])("neutron |F(300)|² with B_C = %s", (b) => {
  const expected = 6.646 ** 2 * Math.exp(-2 * b * 0.0625) + 5.803 ** 2 * Math.exp(-2 * 4 * 0.0625);

  it.each([1.25, 0.25, -0.75])("single crystal at x = %s", (x) => {
    const s = structure(0, x);
    const { params, bindings } = builders["single crystal"](s);
    const rows = params.map((p) => p.id === "B_C1" ? { ...p, value: b } : p);
    expect(singleCrystalRefinementComparison(s, data, rows, bindings).rows[0]!.fcSq).toBeCloseTo(expected, 10);
  });

  it.each([1.25, 0.25, -0.75])("powder at x = %s", (x) => {
    const s = structure(0, x);
    const { params, bindings } = builders.powder(s);
    const { model, scale } = applyParameters(s, bindings, { ...valuesOf(params), B_C1: b });
    const line = { ...hkl, d: 2, q: Math.PI, multiplicity: 2 };
    const [peak] = powderPeakIntensities(model, radiation, [line], scale, undefined, false);
    expect(peak!.intensity / line.multiplicity).toBeCloseTo(expected, 10);
  });
});
