/**
 * Task 035, review round 1: two more caches the fit's curve must follow. The
 * magnetic PDF's form-factor envelope, weighted by the spins counted with their
 * occupancies, was kept from the first evaluation; and the symmetry cache of a
 * site's orbit was keyed on its coordinates rounded to 10⁻⁴, so a position just
 * across the coincidence tolerance reused another orbit. And a PDF fit of a
 * riding torsion. Invented crystals; a fresh problem is the answer.
 */
import { describe, expect, it } from "vitest";
import type { StructureModel, UnitCell } from "@/core/crystal/types";
import type { PdfPattern } from "@/core/diffraction/types";
import type { MagneticModel } from "@/core/magnetic/types";
import type { ParameterBinding, RefinementParameter } from "@/core/refinement/types";
import { buildSpaceGroup } from "@/core/crystal/spaceGroups";
import { distinctSiteOps } from "@/core/diffraction/structureFactor";
import { buildSyntheticPowder } from "@/examples/synthetic";
import { buildPowderSpec } from "@/app/powderSpec";
import { buildPowderProblem } from "@/core/workflow/powder";
import { buildMpdfProblem } from "@/core/workflow/mpdf";
import { buildPdfProblem } from "@/core/workflow/pdf";
import { buildMagneticSingleCrystalProblem } from "@/core/workflow/magnetic";
import { refine } from "@/core/refinement/engine";
import { build_mpdf_model, build_pdf_model } from "@/mcp/tools";
import { hydrogenFragment } from "@/testSupport/scPages";
import { ridingRules } from "@/core/crystal/riding";

const CELL: UnitCell = { a: 4.7, b: 5.2, c: 5.7, alpha: 90, beta: 104, gamma: 90 };
const crystal = (group: string, mnAt: [number, number, number]): StructureModel => ({
  id: "s", name: "s", cell: CELL, spaceGroup: buildSpaceGroup(group, CELL),
  sites: [
    { label: "Mn", element: "Mn", position: mnAt, occupancy: 1, adp: { kind: "isotropic", bIso: 0.4 } },
    { label: "Fe", element: "Fe", position: [0.57, 0.63, 0.74], occupancy: 1, adp: { kind: "isotropic", bIso: 0.5 } },
  ],
} as StructureModel);
const pdfPattern = (n: number, step: number, from: number, kind: "neutron" | "xray" = "neutron"): PdfPattern =>
  ({ id: "g", name: "g", scatteringType: kind, qmax: 25, points: Array.from({ length: n }, (_, i) => ({ r: from + step * i, gObs: 0 })) }) as unknown as PdfPattern;

describe("task 035, review round 1", () => {
  it("1: the magnetic PDF follows an occupancy: Mn 1 → 0.25, G(r) as a fresh problem gives it", () => {
    const structure = crystal("P 1", [0.11, 0.21, 0.31]);
    const magnetic: MagneticModel = { id: "m", structureId: "s", propagation: [[0, 0, 0]], moments: [
      { siteLabel: "Mn", formFactorId: "Mn2", frame: "crystallographic", components: [3, 1, 0] },
      { siteLabel: "Fe", formFactorId: "Fe2", frame: "crystallographic", components: [-1, 0, 2] },
    ] };
    const pattern = pdfPattern(180, 0.04, 0.5);
    const nuclear = build_pdf_model({ structure, pattern });
    const built = build_mpdf_model({ structure, pattern, magnetic, parameters: nuclear.parameters, bindings: nuclear.bindings });
    const occ = built.parameters.find((p) => p.kind === "occupancy" && p.label.startsWith("Mn"))!;
    const at = (o: number): Record<string, number> => ({ ...Object.fromEntries(built.parameters.map((p) => [p.id, p.value])), [occ.id]: o });
    const problem = buildMpdfProblem(structure, built.magnetic, pattern, built.parameters, built.bindings);
    problem.calculate(at(1));
    const moved = Array.from(problem.calculate(at(0.25)));
    const fresh = Array.from(buildMpdfProblem(structure, built.magnetic, pattern, built.parameters, built.bindings).calculate(at(0.25)));
    expect(moved).toEqual(fresh);
  });

  it("2: a site's orbit as a fresh one: Mn at x = 0.00049 then 0.00051 in P −1 (one image, then two)", () => {
    const ops = buildSpaceGroup("P -1", CELL).operations;
    const first = distinctSiteOps(ops, [0.00049, 0, 0]).length;
    const second = distinctSiteOps(ops, [0.00051, 0, 0]).length;
    const fresh = distinctSiteOps([...ops], [0.00051, 0, 0]).length;
    expect([first, second]).toEqual([1, fresh]);
    expect(fresh).toBe(2);
    // The powder curve at λ 1.54 Å, as a fresh problem gives it.
    const structure = crystal("P -1", [0.00049, 0, 0]);
    const pattern = buildSyntheticPowder(structure);
    const spec = buildPowderSpec(structure, pattern, { kind: "constantWavelength", wavelength: 1.54 });
    const row: RefinementParameter = { id: "mn_x", label: "Mn x", kind: "atomX", value: 0.00049, initialValue: 0.00049, fixed: false };
    const parameters = [...spec.params, row];
    const bindings = [...spec.bindings, { parameterId: "mn_x", kind: "atomX", targetId: "s", targetKey: "Mn" } as ParameterBinding];
    const at = (x: number): Record<string, number> => ({ ...Object.fromEntries(parameters.map((p) => [p.id, p.value])), mn_x: x });
    const problem = buildPowderProblem(structure, pattern, parameters, bindings, spec.profile);
    problem.calculate(at(0.00049));
    const moved = Array.from(problem.calculate(at(0.00051)));
    const freshCurve = Array.from(buildPowderProblem(structure, { ...pattern }, parameters, bindings, spec.profile).calculate(at(0.00051)));
    expect(moved).toEqual(freshCurve);
  });

  it("3: a PDF fit of a methyl's torsion from 25° recovers the 40° its G(r) was made with", () => {
    const base = hydrogenFragment();
    const { rules } = ridingRules(base, { refine: ["H3'"] });
    const methyl = { ...base, riding: rules };
    const pattern = pdfPattern(300, 0.02, 0.8, "neutron");
    const model = build_pdf_model({ structure: methyl, pattern });
    const row: RefinementParameter = { id: "rot_C1", label: "C1 methyl torsion", kind: "ridingTorsion", value: 25, initialValue: 25, fixed: false };
    const parameters = [...model.parameters.filter((p) => p.id !== "rot_C1").map((p) => ({ ...p, fixed: true })), row];
    const bindings = [...model.bindings.filter((b) => b.parameterId !== "rot_C1"), { parameterId: "rot_C1", kind: "ridingTorsion", targetId: methyl.id, targetKey: "C1" } as ParameterBinding];
    const g = buildPdfProblem(methyl, pattern, parameters, bindings).calculate({ ...Object.fromEntries(parameters.map((p) => [p.id, p.value])), rot_C1: 40 });
    const data: PdfPattern = { ...pattern, points: pattern.points.map((p, i) => ({ ...p, gObs: g[i]! })) };
    const result = refine(buildPdfProblem(methyl, data, parameters, bindings), { maxIterations: 40 });
    expect(result.parameters.rot_C1).toBeCloseTo(40, 3);
  });
});

describe("task 035, review round 2", () => {
  const CELL2: UnitCell = { a: 5.1, b: 5.6, c: 6.2, alpha: 90, beta: 97, gamma: 90 };
  const p1bar = { id: "s", name: "s", cell: CELL2, spaceGroup: buildSpaceGroup("P -1", CELL2), sites: [
    { label: "Mn", element: "Mn", position: [0, 0, 0], occupancy: 1, adp: { kind: "isotropic", bIso: 0.4 } },
    { label: "Fe", element: "Fe", position: [0.31, 0.27, 0.19], occupancy: 1, adp: { kind: "isotropic", bIso: 0.5 } },
  ] } as StructureModel;
  const spins: MagneticModel = { id: "m", structureId: "s", propagation: [[0, 0, 0]], moments: [
    { siteLabel: "Mn", formFactorId: "Mn2", frame: "crystallographic", components: [3, 1, 0] },
    { siteLabel: "Fe", formFactorId: "Fe3", frame: "crystallographic", components: [-1, 0, 2] },
  ] };

  it("1: the magnetic PDF's envelope follows the ions' populations: Mn on and off the inversion centre (x 0 → 0.02, 0.0004 → 0.0006)", () => {
    const pattern = pdfPattern(180, 0.04, 0.5);
    const nuclear = build_pdf_model({ structure: p1bar, pattern });
    const built = build_mpdf_model({ structure: p1bar, pattern, magnetic: spins, parameters: nuclear.parameters, bindings: nuclear.bindings });
    const row: RefinementParameter = { id: "mn_x", label: "Mn x", kind: "atomX", value: 0, initialValue: 0, fixed: false };
    const parameters = [...built.parameters, row];
    const bindings = [...built.bindings, { parameterId: "mn_x", kind: "atomX", targetId: "s", targetKey: "Mn" } as ParameterBinding];
    const at = (x: number): Record<string, number> => ({ ...Object.fromEntries(parameters.map((p) => [p.id, p.value])), mn_x: x });
    for (const [from, to] of [[0, 0.02], [0.0004, 0.0006]] as const) {
      const problem = buildMpdfProblem(p1bar, built.magnetic, pattern, parameters, bindings);
      problem.calculate(at(from));
      const moved = Array.from(problem.calculate(at(to)));
      const fresh = Array.from(buildMpdfProblem(p1bar, built.magnetic, pattern, parameters, bindings).calculate(at(to)));
      expect(moved, `${from} → ${to}`).toEqual(fresh);
    }
  });

  it("2: a k row tied to a free row is refused by the magnetic PDF and the single-crystal fit; tied to a held one, accepted", () => {
    const k: Vec3Row[] = [
      { id: "lead", label: "lead", kind: "occupancy", value: 0.25, initialValue: 0.25, fixed: false },
      { id: "k_3", label: "k3 (r.l.u.)", kind: "propagationK", value: 0.25, initialValue: 0.25, fixed: true, expression: "= lead" },
    ];
    const pattern = pdfPattern(60, 0.05, 0.5);
    const structure = crystal("P 1", [0.11, 0.21, 0.31]);
    const magnetic: MagneticModel = { ...spins, propagation: [[0, 0, 0.25]] };
    const nuclear = build_pdf_model({ structure, pattern });
    expect(() => buildMpdfProblem(structure, magnetic, pattern, [...nuclear.parameters, ...k], nuclear.bindings)).toThrow("The magnetic PDF keeps k fixed, and k3 (r.l.u.) is tied to lead, which is free: hold lead or remove the tie. Refine k against Bragg satellites on the powder page.");
    const dataset = { id: "d", name: "d", radiation: { kind: "neutron" as const, wavelength: 1.2 }, reflections: [{ h: 1, k: 0, l: 0.25, iObs: 1, sigma: 1 }] };
    expect(() => buildMagneticSingleCrystalProblem(structure, magnetic, dataset, k, [])).toThrow("Single-crystal refinement keeps k fixed, and k3 (r.l.u.) is tied to lead, which is free: hold lead or remove the tie. Satellite indices come from the reflection file.");
    const held = k.map((p) => (p.id === "lead" ? { ...p, fixed: true } : p));
    expect(() => buildMpdfProblem(structure, magnetic, pattern, [...nuclear.parameters, ...held], nuclear.bindings)).not.toThrow();
  });
});
type Vec3Row = RefinementParameter;
