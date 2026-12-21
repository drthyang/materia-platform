/**
 * The supercell panel's problem carries every term of the page's nuclear model
 * over to the magnetic supercell: anisotropic displacements turned with each
 * image, extinction, twin domains, batch scales, the weighting scheme. The
 * panel had one scale and none of them, and copied U^ij unturned.
 *
 * Invented crystals. The intensities are worked out in
 * testSupport/modulatedCrystal.ts, in the base cell, with no code of the engine.
 */
import { describe, expect, it } from "vitest";
import type { StructureModel } from "@/core/crystal/types";
import type { ExtinctionModel, SingleCrystalDataset } from "@/core/diffraction/types";
import { parseSymmetryOperation } from "@/core/crystal/symmetry";
import { nuclearStructureFactorSquared } from "@/core/diffraction/structureFactor";
import { buildModulatedMomentModel, expandStructureToSupercell } from "@/core/magnetic/magneticSupercell";
import { applyMagneticMoments, magneticComparison } from "@/core/workflow/magnetic";
import { buildSingleCrystalSpec, nuclearIntensities, schemeSigma } from "@/core/workflow/singleCrystalRefinement";
import { magneticSupercellFit, type SupercellFit } from "@/core/workflow/magneticSupercellFit";
import { crystalIntensity, points, type M3, type ModulatedCrystal, type V3 } from "@/testSupport/modulatedCrystal";

const E: M3 = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const atoms: ModulatedCrystal["atoms"] = [
  { label: "Mn1", element: "Mn", x: [0.13, 0.21, 0.31], occupancy: 0.8, u: [0.02, 0.03, 0.04, 0.012, 0.008, 0.004] },
  { label: "O1", element: "O", x: [0.42, 0.07, 0.66], occupancy: 1, u: [0.011, 0.016, 0.009, -0.003, 0.002, 0.001] },
];
/** Trigonal, γ = 120°: the images turn U^ij by more than signs. A quarter along a. */
const P3: ModulatedCrystal = {
  cell: [6.1, 6.1, 7.4, 90, 90, 120], wavelength: 1.1, k: [0.25, 0, 0], atoms, moment: { amplitude: 3, direction: [0, 0, 1], phase: Math.PI / 4 },
  operations: [{ xyz: "x,y,z", R: E, t: [0, 0, 0] }, { xyz: "-y,x-y,z", R: [[0, -1, 0], [1, -1, 0], [0, 0, 1]], t: [0, 0, 0] }, { xyz: "-x+y,-x,z", R: [[-1, 1, 0], [-1, 0, 0], [0, 0, 1]], t: [0, 0, 0] }],
};
/** The same with k along c, which every domain shares. */
const P3C: ModulatedCrystal = { ...P3, k: [0, 0, 0.5], moment: { amplitude: 3, direction: [1, 0.4, 0], phase: 0 } };
/** Monoclinic, β = 107°, a screw axis; k has two components and thirds. */
const P21: ModulatedCrystal = {
  cell: [5.2, 6.4, 7.3, 90, 107, 90], wavelength: 1.3, k: [0.5, 0, 1 / 3], atoms, moment: { amplitude: 2.2, direction: [1, 0.5, -0.3], phase: 0.4 },
  operations: [{ xyz: "x,y,z", R: E, t: [0, 0, 0] }, { xyz: "-x,y+1/2,-z", R: [[-1, 0, 0], [0, 1, 0], [0, 0, -1]], t: [0, 0.5, 0] }],
};
/** (h, k, l) → (k, h, −l): a symmetry of the trigonal lattice, not of P3. */
const TWIN: M3 = [[0, 1, 0], [1, 0, 0], [0, 0, -1]];

const structureOf = (c: ModulatedCrystal): StructureModel => ({
  id: "s", name: "s", cell: { a: c.cell[0], b: c.cell[1], c: c.cell[2], alpha: c.cell[3], beta: c.cell[4], gamma: c.cell[5] },
  spaceGroup: { hermannMauguin: "made up", operations: c.operations.map((o) => parseSymmetryOperation(o.xyz)) },
  sites: c.atoms.map((a) => ({ label: a.label, element: a.element, oxidationState: a.element === "Mn" ? 2 : -2, position: [...a.x] as [number, number, number], occupancy: a.occupancy, adp: { kind: "anisotropic" as const, uAniso: a.u } })),
});
const plus = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const N2 = (fit: SupercellFit): number => fit.expansion.supercell.multiplicity.reduce((a, b) => a * b, 1) ** 2;

interface Case { readonly extinction?: number; readonly model?: ExtinctionModel; readonly twin?: number; readonly batch?: number; readonly weighting?: { readonly a: number; readonly b: number } }
const SCALE = 4;
/** The page's data and rows at the truth, the fit built from them, and the true intensities, nuclear reflections first. */
function scene(c: ModulatedCrystal, o: Case = {}): { fit: SupercellFit; want: number[]; nuclear: SingleCrystalDataset; params: ReturnType<typeof buildSingleCrystalSpec>["params"]; bindings: ReturnType<typeof buildSingleCrystalSpec>["bindings"]; structure: StructureModel } {
  const terms = { scale: SCALE, ...(o.extinction ? { extinction: o.extinction } : {}), ...(o.twin ? { twin: { R: TWIN, fraction: o.twin } } : {}) };
  const row = (q: V3, i: number, [h, k, l]: V3): { r: SingleCrystalDataset["reflections"][number]; want: number } => {
    const want = crystalIntensity(c, q, terms) * (o.batch && i % 2 ? o.batch : 1);
    return { want, r: { h, k, l, iObs: want, sigma: 0.02 * want + 0.3, ...(o.batch ? { batch: 1 + (i % 2) } : {}) } };
  };
  const nuclearRows = points(c, 0.62).map((h, i) => row(h, i, h));
  const satelliteRows = points(c, 0.5, c.k).map((h, i) => row(plus(h, c.k), i, h));
  const radiation = { kind: "neutron" as const, wavelength: c.wavelength };
  const nuclear: SingleCrystalDataset = {
    id: "n", name: "n", radiation, reflections: nuclearRows.map((x) => x.r), extinctionModel: o.model ?? "shelx",
    ...(o.twin ? { twinLaws: [{ matrix: TWIN }] } : {}), ...(o.weighting ? { weighting: o.weighting } : {}),
  };
  const structure = structureOf(c);
  const spec = buildSingleCrystalSpec(structure, nuclear, { extinction: o.extinction ?? 0, scale: SCALE, ...(o.twin ? { twinFractions: [o.twin] } : {}) });
  const params = spec.params.map((p) => (p.id === "bscale_2" ? { ...p, value: o.batch! } : p));
  const fit = magneticSupercellFit({ structure, nuclear, magnetic: { id: "m", name: "m", radiation, reflections: satelliteRows.map((x) => x.r) }, k: [...c.k] as [number, number, number], ions: [{ site: "Mn1", direction: [...c.moment.direction] as [number, number, number], phase: c.moment.phase }], moment: 1, parameters: params, bindings: spec.bindings });
  return { fit, want: [...nuclearRows, ...satelliteRows].map((x) => x.want), nuclear, params, bindings: spec.bindings, structure };
}
/** The fit's rows with the scale and the moment at the truth. */
const atTruth = (c: ModulatedCrystal, fit: SupercellFit): SupercellFit["parameters"] => fit.parameters.map((p) => (p.id === "scale" ? { ...p, value: SCALE / N2(fit) } : p.id === fit.amplitudes[0] ? { ...p, value: c.moment.amplitude } : p));
const calculated = (c: ModulatedCrystal, fit: SupercellFit): ReturnType<typeof magneticComparison> => magneticComparison(fit.expansion.structure, fit.magnetic, fit.dataset, atTruth(c, fit), fit.bindings);
const close = (got: readonly number[], want: readonly number[], digits = 1e-9): void => {
  expect(got).toHaveLength(want.length);
  const top = Math.max(...want);
  want.forEach((w, i) => { if (Math.abs(got[i]! - w) > digits * top) throw new Error(`row ${i}: ${got[i]} against ${w}`); });
};

describe("the supercell's structure", () => {
  it.each([["P3", P3], ["P21", P21]] as const)("%s: |F|² at n·h is N² times the base cell's, with every image's U^ij turned", (_name, c) => {
    const structure = structureOf(c);
    const { structure: big, supercell: { multiplicity: n } } = expandStructureToSupercell(structure, [...c.k] as [number, number, number]);
    const N = n[0] * n[1] * n[2];
    const radiation = { kind: "neutron" as const, wavelength: c.wavelength };
    const hkl = points(c, 0.62);
    const want = hkl.map((h) => crystalIntensity({ ...c, moment: { ...c.moment, amplitude: 0 } }, h, { scale: 1 }));
    close(hkl.map(([h, k, l]) => nuclearStructureFactorSquared(big, radiation, n[0] * h, n[1] * k, n[2] * l) / N ** 2), want);
    close(hkl.map(([h, k, l]) => nuclearStructureFactorSquared(structure, radiation, h, k, l)), want);
  });

  it("a reviewer's crystal: P2, 5 Å, U12 = 0.012, doubled c: |F(110)|² is 61.740, not 59.398", () => {
    const p2: StructureModel = { ...structureOf({ ...P21, cell: [5, 5, 5, 90, 90, 90], atoms: [atoms[0]!], operations: [P21.operations[0]!, { ...P21.operations[1]!, xyz: "-x,y,-z", t: [0, 0, 0] }] }) };
    expect(nuclearStructureFactorSquared(expandStructureToSupercell(p2, [0, 0, 0.5]).structure, { kind: "neutron", wavelength: 1 }, 1, 1, 0)).toBeCloseTo(61.74, 3);
  });

  it("every replica has its own label, and with it its own moment: 144 of them for k = (0, 1/12, 5/12)", () => {
    const base = structureOf({ ...P21, operations: [P21.operations[0]!], atoms: [atoms[0]!] });
    const k: [number, number, number] = [0, 1 / 12, 5 / 12];
    const expansion = expandStructureToSupercell(base, k);
    expect(new Set(expansion.structure.sites.map((s) => s.label)).size).toBe(144);
    const mod = buildModulatedMomentModel(expansion, k, [{ site: "Mn1", direction: [0, 0, 1] }]);
    const { moments } = applyMagneticMoments(mod.magnetic, mod.bindings, { [mod.params[0]!.id]: 2 });
    expansion.replicas.forEach((r, i) => {
      expect(moments[i]!.siteLabel).toBe(r.label);
      expect(moments[i]!.components[2], r.label).toBeCloseTo(2 * Math.cos(2 * Math.PI * (r.offset[1] / 12 + (5 * r.offset[2]) / 12)), 12);
    });
    // Up to ten cells along each axis the labels are as they were.
    expect(expandStructureToSupercell(base, [0.25, 0, 0.1]).replicas.at(-1)!.label).toBe("Mn1_1_309");
  });
});

describe("the intensities of the supercell fit, against the base cell worked out by hand", () => {
  const CASES: readonly (readonly [string, ModulatedCrystal, Case])[] = [
    ["a scale alone", P3, {}],
    ["a scale alone, monoclinic, k = (½, 0, ⅓)", P21, {}],
    ["SHELXL extinction", P3, { extinction: 30 }],
    ["SHELXL extinction, monoclinic", P21, { extinction: 30 }],
    ["a twin that shares k", P3C, { twin: 0.35 }],
    ["a twin that turns k away: its satellites are elsewhere", P3, { twin: 0.35 }],
    ["batch scales", P3, { batch: 1.4 }],
    ["all of them", P3, { extinction: 30, twin: 0.35, batch: 1.4 }],
    ["all of them, k shared", P3C, { extinction: 30, twin: 0.35, batch: 1.4 }],
  ];
  it.each(CASES)("%s", (_name, c, o) => {
    const { fit, want } = scene(c, o);
    const rows = calculated(c, fit);
    close(rows.map((r) => r.iTotal), want);
    // Every satellite is magnetic alone, every nuclear reflection nuclear alone here.
    const n = fit.dataset.reflections.length - points(c, 0.5, c.k).length;
    expect(Math.max(...rows.slice(n).map((r) => r.iNuclear))).toBeLessThan(1e-9 * Math.max(...want));
    // The terms are held; the scale starts where the nuclear data put it.
    expect(fit.parameters.filter((p) => !p.fixed).map((p) => p.id)).toEqual(["scale", "modAmp_Mn1"]);
    expect(fit.parameters[0]!.value * N2(fit)).toBeCloseTo(SCALE, 6);
  });

  it.each(["shelx", "bc-1-lorentzian", "bc-1-gaussian", "bc-2-lorentzian", "bc-2-gaussian"] as const)("%s extinction, twin and batches: the nuclear reflections are the base cell's fit's", (model) => {
    // Eg and Es are small numbers: chosen so that y falls well below 1.
    const { fit, nuclear, params, bindings, structure } = scene(P3, { model, extinction: model === "shelx" ? 30 : 0.02, twin: 0.35, batch: 1.4 });
    const base = nuclearIntensities(structure, nuclear, params, bindings).nuclear;
    const without = nuclearIntensities(structure, nuclear, params.map((p) => (p.kind === "extinction" ? { ...p, value: 0 } : p)), bindings).nuclear;
    expect(Math.min(...[...base].map((v, i) => v / without[i]!))).toBeLessThan(0.9);
    close(calculated(P3, fit).slice(0, base.length).map((r) => r.iNuclear), [...base]);
  });

  it("the weighting scheme gives each nuclear reflection the σ it has in the base cell's fit", () => {
    const { fit, nuclear, params, bindings, structure } = scene(P3, { weighting: { a: 0.03, b: 2.5 }, extinction: 30 });
    const base = schemeSigma(structure, nuclear, params, bindings)!;
    expect(Math.max(...base.map((s, i) => s / nuclear.reflections[i]!.sigma!))).toBeGreaterThan(1.2);
    close(schemeSigma(fit.expansion.structure, fit.dataset, atTruth(P3, fit), fit.bindings)!.slice(0, base.length), base);
  });

  it("a tied extinction or fraction enters at the value its tie gives", () => {
    const { nuclear, params, bindings, structure } = scene(P3, { extinction: 30, twin: 0.35 });
    const tied = params.map((p) => (p.id === "twin_1" ? { ...p, value: 0.1, expression: "= 0.01*extinction" } : p));
    const fit = magneticSupercellFit({ structure, nuclear, magnetic: { ...nuclear, reflections: [] }, k: [0.25, 0, 0], ions: [{ site: "Mn1", direction: [0, 0, 1] }], moment: 1, parameters: tied, bindings });
    expect(fit.parameters.find((p) => p.id === "twin_1")).toMatchObject({ value: 0.3, fixed: true });
    expect(fit.parameters.find((p) => p.id === "twin_1")!.expression).toBeUndefined();
  });
});
