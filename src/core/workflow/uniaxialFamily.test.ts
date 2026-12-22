import { describe, it, expect } from "vitest";
import type { StructureModel, UnitCell } from "@/core/crystal/types";
import type { PowderPattern } from "@/core/diffraction/types";
import type { RefinementParameter } from "@/core/refinement/types";
import { buildSpaceGroup } from "@/core/crystal/spaceGroups";
import { generateReflections } from "@/core/diffraction/reflections";
import { applyParameters } from "@/core/workflow/apply";
import { buildStructureRefinement } from "@/core/workflow/structureRefinement";
import { placePeaks } from "@/core/workflow/powder";

/**
 * A uniaxial width depends on the angle between a reflection and the axis. The
 * members of a powder line's family make one angle with it only when the Laue
 * group leaves the axis on itself. In a cubic cell they do not: the line is
 * then a sum of sub-families, each with its own width — it was drawn whole at
 * the width of the list's representative, (1 0 0) for {100}, across the axis.
 */
const neutron = { kind: "neutron" as const, wavelength: 1.54 };
const pattern = (id: string): PowderPattern => ({ id, name: id, xUnit: "twoTheta", radiation: neutron, wavelength: 1.54, points: [{ x: 10, yObs: 0 }, { x: 120, yObs: 0 }] });
const site = { label: "A", element: "Ni", position: [0, 0, 0] as [number, number, number], occupancy: 1, adp: { kind: "isotropic" as const, bIso: 0.3 } };

function applied(structure: StructureModel, options: Parameters<typeof buildStructureRefinement>[2], set: Record<string, number>) {
  const spec = buildStructureRefinement(structure, pattern(structure.id), { caglioti: { u: 0, v: 0, w: 2 }, lorentzian: { x: 0, y: 10 }, refineAdp: false, refinePositions: false, ...options });
  const values = Object.fromEntries(spec.params.map((p: RefinementParameter) => [p.id, set[p.id] ?? p.value]));
  for (const id of Object.keys(set)) expect(spec.params.some((p) => p.id === id), id).toBe(true);
  return applyParameters(structure, spec.bindings, values);
}

describe("a uniaxial width on a family whose members lie at different angles to the axis", () => {
  const cubic: UnitCell = { a: 4, b: 4, c: 4, alpha: 90, beta: 90, gamma: 90 };
  const structure: StructureModel = { id: "cubic", name: "cubic", cell: cubic, spaceGroup: buildSpaceGroup("P m -3 m", cubic), sites: [site] } as StructureModel;
  const line = (h: number, k: number, l: number, intensity: number) => {
    const r = generateReflections(cubic, structure.spaceGroup, 1.2, 4.1).find((x) => x.h === h && x.k === k && x.l === l)!;
    return [{ d: r.d, intensity, h, k, l }];
  };

  it("size, cubic {100} on [001]: four members across the axis at X⊥, two along it at X∥", () => {
    const mixed = placePeaks(pattern("cubic"), applied(structure, { uniaxialSize: { axis: [0, 0, 1] } }, { sizePerp: 2, sizePar: 20 }), line(1, 0, 0, 6));
    const across = placePeaks(pattern("cubic"), applied(structure, { uniaxialSize: { axis: [0, 0, 1] } }, { sizePerp: 2, sizePar: 2 }), line(1, 0, 0, 6));
    const along = placePeaks(pattern("cubic"), applied(structure, { uniaxialSize: { axis: [0, 0, 1] } }, { sizePerp: 20, sizePar: 20 }), line(1, 0, 0, 6));
    expect(across.length).toBe(1); // X∥ = X⊥: one angle-independent width, one peak
    expect(along.length).toBe(1);
    expect(mixed.length).toBe(2);
    const [narrow, broad] = [...mixed].sort((a, b) => a.fwhm - b.fwhm);
    expect(narrow!.intensity).toBeCloseTo(4, 12);
    expect(broad!.intensity).toBeCloseTo(2, 12);
    expect(narrow!.fwhm).toBeCloseTo(across[0]!.fwhm, 12);
    expect(narrow!.eta).toBeCloseTo(across[0]!.eta!, 12);
    expect(broad!.fwhm).toBeCloseTo(along[0]!.fwhm, 12);
    expect(broad!.eta).toBeCloseTo(along[0]!.eta!, 12);
    expect(broad!.fwhm).toBeGreaterThan(2 * narrow!.fwhm);
    expect(mixed.every((p) => p.center === across[0]!.center)).toBe(true);
  });

  it("the sub-families of {110}, {111} and {210}: 4 + 8, one, and 8 + 8 + 8", () => {
    const a = applied(structure, { uniaxialSize: { axis: [0, 0, 1] } }, { sizePerp: 2, sizePar: 20 });
    const shares = (h: number, k: number, l: number, m: number): number[] => placePeaks(pattern("cubic"), a, line(h, k, l, m)).map((p) => Math.round(p.intensity)).sort((x, y) => x - y);
    expect(shares(1, 1, 0, 12)).toEqual([4, 8]);
    expect(shares(1, 1, 1, 8)).toEqual([8]);
    expect(shares(2, 1, 0, 24)).toEqual([8, 8, 8]);
  });

  it("strain, cubic {200} on [001]: the same split, the intensity conserved", () => {
    const mixed = placePeaks(pattern("cubic"), applied(structure, { uniaxialStrain: { axis: [0, 0, 1] } }, { mustrainPerp: 5, mustrainPar: 60 }), line(2, 0, 0, 6));
    expect(mixed.length).toBe(2);
    expect(mixed.reduce((t, p) => t + p.intensity, 0)).toBeCloseTo(6, 12);
    const [narrow, broad] = [...mixed].sort((x, y) => x.fwhm - y.fwhm);
    expect([narrow!.intensity, broad!.intensity].map((v) => +v.toFixed(9))).toEqual([4, 2]);
  });

  it("an axis the Laue group keeps (c of a hexagonal cell): every line stays one peak, at its representative", () => {
    const hex: UnitCell = { a: 3, b: 3, c: 5, alpha: 90, beta: 90, gamma: 120 };
    const hexagonal: StructureModel = { id: "hex", name: "hex", cell: hex, spaceGroup: buildSpaceGroup("P 6/m m m", hex), sites: [site] } as StructureModel;
    const a = applied(hexagonal, { uniaxialSize: { axis: [0, 0, 1] }, uniaxialStrain: { axis: [0, 0, 1] } }, { sizePerp: 2, sizePar: 20, mustrainPerp: 5, mustrainPar: 60 });
    const lines = generateReflections(hex, hexagonal.spaceGroup, 0.9, 6).map((r) => ({ d: r.d, intensity: r.multiplicity, h: r.h, k: r.k, l: r.l }));
    expect(lines.length).toBeGreaterThan(20);
    expect(placePeaks(pattern("hex"), a, lines).length).toBe(lines.length);
  });

  it("a magnetic satellite (a fractional index) keeps the width of its own index", () => {
    const a = applied(structure, { uniaxialSize: { axis: [0, 0, 1] } }, { sizePerp: 2, sizePar: 20 });
    expect(placePeaks(pattern("cubic"), a, [{ d: 3.2, intensity: 1, h: 1, k: 0, l: 0.5 }]).length).toBe(1);
  });
});
