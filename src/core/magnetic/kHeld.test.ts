/**
 * Task 041 (the owner's decision, 2026-12-22): on the powder page a
 * commensurate k (each component the fraction p/q, q ≤ 12, it is written as:
 * kFraction) is held, never refined. Its k rows are not offered (the page's
 * Continue with k, MCP's build_magnetic_model with refineK: the reason in the
 * notes), and a powder fit refuses a k row it would move (free, or tied to a
 * free row) by name. An incommensurate k still refines. Invented model.
 */
import { describe, expect, it } from "vitest";
import type { StructureModel } from "@/core/crystal/types";
import type { PdfPattern, PowderPattern } from "@/core/diffraction/types";
import type { RefinementParameter } from "@/core/refinement/types";
import type { Vec3 } from "@/core/math/types";
import { parseSymmetryOperation } from "@/core/crystal/symmetry";
import { buildMagneticModel } from "@/core/magnetic/momentModel";
import { commensurateKText, offeredKParameters, propagationKParameters, savedKOffModel } from "@/core/magnetic/refinableK";
import { buildMagneticSingleCrystalProblem } from "@/core/workflow/magnetic";
import { buildMpdfProblem } from "@/core/workflow/mpdf";
import { buildMagneticPowderProblem } from "@/core/workflow/magneticPowder";
import * as tools from "@/mcp/tools";

const structure: StructureModel = {
  id: "helix", name: "helix",
  cell: { a: 4, b: 4.6, c: 5, alpha: 90, beta: 90, gamma: 90 },
  spaceGroup: { hermannMauguin: "P 1", operations: [parseSymmetryOperation("x,y,z")] },
  sites: [{ label: "Fe1", element: "Fe", oxidationState: 3, position: [0, 0, 0], occupancy: 1, adp: { kind: "isotropic", bIso: 0.3 } }],
};
const build = (k: Vec3) => buildMagneticModel(structure, k, ["Fe1"], structure.spaceGroup.operations, { moment: 2 });
const pattern: PowderPattern = { id: "p", name: "p", xUnit: "twoTheta", radiation: { kind: "neutron", wavelength: 1.5 }, points: Array.from({ length: 100 }, (_, i) => ({ x: 10 + i, yObs: 1 })) };
const HELD = "k = (0, 0, 1/4) is commensurate (each component a fraction with denominator ≤ 12): it is held, never refined; k is refined only for an incommensurate k";

describe("task 041: a commensurate k is held on the powder page", () => {
  it("which k are commensurate: as written, each component p/q with q ≤ 12", () => {
    expect(commensurateKText([0, 0, 0.25])).toBe(HELD);
    expect(commensurateKText([0, 0, 0.3333])).toMatch(/^k = \(0, 0, 1\/3\) is commensurate/);
    expect(commensurateKText([0.1, 0.2, 0.3])).not.toBeNull();
    expect(commensurateKText([0, 0, 0.2317])).toBeNull();
    expect(commensurateKText([0, 0, 0.165])).toBeNull();
  });

  it("its rows are not offered, with the reason; an incommensurate k's are; a self-conjugate k keeps its own reason", () => {
    const quarter = build([0, 0, 0.25]);
    expect(propagationKParameters(structure, quarter.magnetic).params.length).toBeGreaterThan(0);
    expect(offeredKParameters(structure, quarter.magnetic)).toEqual({ params: [], bindings: [], directions: [], notes: [HELD] });
    expect(offeredKParameters(structure, build([0, 0, 0.2317]).magnetic).params.length).toBeGreaterThan(0);
    expect(offeredKParameters(structure, build([0, 0, 0.5]).magnetic).notes[0]).toMatch(/self-conjugate/);
  });

  it("MCP's build_magnetic_model with refineK: no k rows, the reason in kRefinement.notes", () => {
    const b = tools.build_magnetic_model({ structure, ionLabels: ["Fe1"], k: [0, 0, 0.25], moment: 2, refineK: true });
    expect(b.kRefinement?.parameterIds).toEqual([]);
    expect(b.kRefinement?.notes).toEqual([HELD]);
    expect(b.parameters.some((p) => p.kind === "propagationK")).toBe(false);
  });

  it("a powder fit refuses a k row it would move, by name: free, or tied to a free row", () => {
    const m = build([0, 0, 0.25]);
    const rows = propagationKParameters(structure, m.magnetic);
    const free = rows.params.map((p) => ({ ...p, fixed: false })) as RefinementParameter[];
    const k3 = free.find((p) => p.id === "prop_k3")!;
    expect(() => buildMagneticPowderProblem(structure, m.magnetic, pattern, [...m.params, ...free], [...m.bindings, ...rows.bindings]))
      .toThrow(`${free.find((p) => !p.expression)!.label} is free, but ${HELD}. Hold it.`);
    // k₃ tied to a free row of its own.
    const lead: RefinementParameter = { id: "lead", label: "lead", kind: "scale", value: 0.25, initialValue: 0.25, fixed: false };
    const tied = rows.params.map((p) => (p.id === "prop_k3" ? { ...p, fixed: true, expression: "= lead" } : { ...p, fixed: true })) as RefinementParameter[];
    expect(() => buildMagneticPowderProblem(structure, m.magnetic, pattern, [...m.params, lead, ...tied], [...m.bindings, ...rows.bindings]))
      .toThrow(`${k3.label} is tied to lead, which is free, but ${HELD}. Hold lead or remove the tie.`);
  });
});

describe("pull request 299, fix round 1", () => {
  const m = build([0, 0, 0.25]);
  const rows = propagationKParameters(structure, m.magnetic);
  const k3 = rows.params.find((p) => p.id === "prop_k3")!;
  const held = rows.params.map((p) => ({ ...p, fixed: true })) as RefinementParameter[];

  it("1: a row of another kind bound to k moves it: refused in the powder fit, the single-crystal fit and the magnetic PDF", () => {
    for (const kind of ["cellLength", "momentMode"] as const) {
      const other: RefinementParameter = { id: "other", label: `a ${kind} row`, kind, value: 0.25, initialValue: 0.25, fixed: false };
      const bindings = [...m.bindings, ...rows.bindings, { parameterId: "other", kind: "propagationK" as const, targetId: m.magnetic.id, targetKey: "k3" }];
      const params = [...m.params, ...held, other];
      expect(() => buildMagneticPowderProblem(structure, m.magnetic, pattern, params, bindings), kind).toThrow(`a ${kind} row is free, but ${HELD}. Hold it.`);
      const dataset = { id: "d", name: "d", radiation: { kind: "neutron" as const, wavelength: 1.2 }, reflections: [{ h: 1, k: 0, l: 0.25, iObs: 1, sigma: 1 }] };
      expect(() => buildMagneticSingleCrystalProblem(structure, m.magnetic, dataset, params, bindings), kind).toThrow("Single-crystal refinement keeps k fixed");
      const pdf = { id: "g", name: "g", scatteringType: "neutron", qmax: 25, points: Array.from({ length: 60 }, (_, i) => ({ r: 0.5 + 0.05 * i, gObs: 0 })) } as unknown as PdfPattern;
      expect(() => buildMpdfProblem(structure, m.magnetic, pdf, params, bindings), kind).toThrow("The magnetic PDF keeps k fixed");
    }
  });

  it("2: a constant tie (= 0*scale+0.25) moves no k: the fit builds with the scale free", () => {
    const scale: RefinementParameter = { id: "lead", label: "lead", kind: "scale", value: 17, initialValue: 17, fixed: false };
    const tied = held.map((p) => (p.id === "prop_k3" ? { ...p, expression: "= 0*lead+0.25" } : p));
    expect(() => buildMagneticPowderProblem(structure, m.magnetic, pattern, [...m.params, scale, ...tied], [...m.bindings, ...rows.bindings])).not.toThrow();
  });

  it("3: the refusal prints k's fractions as read: (0, 0, 1/3), not 0.3333333333", () => {
    expect(commensurateKText([0, 0, 1 / 3])).toBe("k = (0, 0, 1/3) is commensurate (each component a fraction with denominator ≤ 12): it is held, never refined; k is refined only for an incommensurate k");
    expect(commensurateKText([-0.25, 0.5, 0])).toMatch(/^k = \(−1\/4, 1\/2, 0\)/);
  });

  it("4: a saved k row off the model's fraction: kept and shown, restored and held in one click; refining it refused until then", () => {
    const saved = held.map((p) => (p.id === "prop_k3" ? { ...p, value: 0.2503 } : p));
    const bindings = [...m.bindings, ...rows.bindings];
    const off = savedKOffModel(m.magnetic, saved, bindings)!;
    expect(off).toEqual({ line: "Saved k₃ = 0.2503; the model's k₃ = ¼.", label: "Restore and hold ¼", restore: [{ id: "prop_k3", value: 0.25 }] });
    // Held, the saved calculation stands: the fit builds, at the row's k.
    expect(() => buildMagneticPowderProblem(structure, m.magnetic, pattern, [...m.params, ...saved], bindings)).not.toThrow();
    // Freed, refused, with the line and the button's words.
    const freed = saved.map((p) => (p.id === "prop_k3" ? { ...p, fixed: false } : p));
    expect(() => buildMagneticPowderProblem(structure, m.magnetic, pattern, [...m.params, ...freed], bindings)).toThrow(`${k3.label} is free, but ${HELD}. Hold it. Saved k₃ = 0.2503; the model's k₃ = ¼. Restore and hold ¼ first.`);
    // Restored: nothing to say.
    const restored = saved.map((p) => { const r = off.restore.find((x) => x.id === p.id); return r ? { ...p, value: r.value, fixed: true } : p; });
    expect(savedKOffModel(m.magnetic, restored, bindings)).toBeNull();
    // An incommensurate model: nothing to restore to.
    const inc = build([0, 0, 0.2317]);
    const incRows = propagationKParameters(structure, inc.magnetic);
    expect(savedKOffModel(inc.magnetic, incRows.params.map((p) => ({ ...p, value: p.value + 0.001 })), incRows.bindings)).toBeNull();
  });

  it("5: a mixed k ((1/4, 0, 0.2317)) is not held now: its rows are offered per symmetry, as on main", () => {
    const mixed = build([0.25, 0, 0.2317]);
    expect(offeredKParameters(structure, mixed.magnetic)).toEqual(propagationKParameters(structure, mixed.magnetic));
  });
});
