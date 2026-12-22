/**
 * Task 008, review round 2 (the last): a self-conjugate k judged in the centred
 * lattice, the report's moments those the fit calculates, the saved fit of a
 * project whose intensities change on opening, the notice once, and |m| over
 * the modulation said so. Invented crystals; the projects main saved.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { StructureModel, UnitCell } from "@/core/crystal/types";
import type { MagneticModel } from "@/core/magnetic/types";
import type { Vec3 } from "@/core/math/types";
import type { SingleCrystalWorkspace } from "@/core/project/types";
import { buildSpaceGroup } from "@/core/crystal/spaceGroups";
import { centringTranslations } from "@/core/crystal/symmetry";
import { expandSpinField } from "@/core/crystal/cellExpansion";
import { momentMagnitude, OVER_MODULATION } from "@/core/magnetic/moment";
import { momentCoverage } from "@/core/magnetic/powderTies";
import { momentRows, type ReportMagnetic } from "@/core/export/report";
import { interpretStructure } from "@/core/diagnostics/interpret";
import { momentViews } from "@/agent/magneticPort";
import { momentRange } from "@/app/reportInputs";
import { parseProject } from "@/core/project/io";
import { reportMarkdown } from "@/core/export/reportMarkdown";
import { reopenedWorkspace } from "@/app/pdfModeBasis";
import { reportInputOf, singleCrystalPage, workspaceOf } from "@/app/singleCrystalPage";

const C2CELL: UnitCell = { a: 5, b: 6, c: 7, alpha: 90, beta: 104, gamma: 90 };
const c2 = { id: "s", name: "s", cell: C2CELL, spaceGroup: buildSpaceGroup("C 1 2 1", C2CELL), sites: [{ label: "Mn", element: "Mn", position: [0.1, 0.2, 0.3], occupancy: 1, adp: { kind: "isotropic", bIso: 0.3 } }] } as StructureModel;
const sineOnly = (k: Vec3): MagneticModel => ({ id: "m", structureId: "s", propagation: [k], moments: [{ siteLabel: "Mn", formFactorId: "Mn2", frame: "crystallographic", components: [0, 0, 0], sinComponents: [0, 2, 0] }] });
const dir = "src/app/fixtures/cartesianFrame";
const file = (name: string) => parseProject(readFileSync(`${dir}/${name}.materia.json`, "utf8"));
const modulated = { modulated: { kText: ["0", "0", "0"] as [string, string, string], ionState: {}, moment: 2, seed: 1, restarts: 1 } };

describe("task 008, review round 2", () => {
  it("1: C 2, k = (½, 0, 0) is not self-conjugate in the C-centred lattice: a sine (0, 2, 0) reads 2 µB everywhere, and 4 of 4 carry it", () => {
    const helix = sineOnly([0.5, 0, 0]);
    // −k ≡ k would need 2k = (1, 0, 0) in the reciprocal lattice of C, where h + k is even: it is not.
    expect(centringTranslations(c2.spaceGroup.operations).length).toBe(1);
    const expanded = Math.max(...expandSpinField(c2, helix).atoms.flatMap((a) => (a.moment ? [Math.hypot(...a.moment)] : [])));
    expect(expanded).toBeCloseTo(2, 9);
    const section = { magnetic: helix, k: [0.5, 0, 0], group: { symbol: "C2" }, params: [], status: "s", structure: c2 } as ReportMagnetic;
    expect(momentRows(section, c2)[0]!.magnitude).toBeCloseTo(2, 12);
    expect(momentViews(c2, helix)[0]!.muB).toBeCloseTo(2, 12);
    expect(momentRange(c2, helix)).toBe(`2.00 µB (${OVER_MODULATION})`);
    expect(interpretStructure({ structure: c2, magnetic: helix }).findings.find((x) => x.category === "magnetism")!.summary).toContain(`|m|max ≈ 2.00 µB (${OVER_MODULATION})`);
    expect(momentCoverage(c2, helix, ["Mn"])).toEqual({ carrying: 4, total: 4 });
    // In the primitive lattice the same k is self-conjugate: the sine part is ignored there.
    const p2 = { ...c2, spaceGroup: buildSpaceGroup("P 1 2 1", C2CELL) } as StructureModel;
    expect(momentMagnitude(C2CELL, helix.moments[0]!, [0.5, 0, 0], centringTranslations(p2.spaceGroup.operations))).toBe(0);
  });

  it("2: the report gives the moments the fit calculates: the model with its moment rows at their values", () => {
    const f = file("crystal-axes");
    const ws = f.workspace as SingleCrystalWorkspace;
    const page = singleCrystalPage(f.structures[0]!, ws.dataset, { restore: ws });
    // A moment row moved after the model was stored: the report follows the row.
    const row = page.params.find((p) => p.kind === "momentMode")!;
    const moved = { ...page, params: page.params.map((p) => (p.id === row.id ? { ...p, value: 3.4 } : p)) };
    const text = reportMarkdown(reportInputOf(moved));
    expect(text).not.toContain("| Mn1 | 0.1200 | 0.2300 | 0.3100 | 2.100 | −0.800 | 1.300 | 2.328 |");
    expect(text).toMatch(/\| Mn1 \| 0\.1200 \| 0\.2300 \| 0\.3100 \| 3\.400 \|/);
  });

  it("3: opening a project whose intensities change: its saved fit is not shown and its esds go; the values stay", () => {
    const f = file("cartesian");
    const ws = f.workspace as SingleCrystalWorkspace;
    const withFit = { ...ws, refinement: { ...ws.refinement, parameters: ws.refinement.parameters.map((p, i) => (i === 0 ? { ...p, esd: 1e-16 } : p)), lastResult: { status: "converged", iterations: 5, parameters: {}, esd: {}, agreement: { rFactor: 0 }, history: [] } } } as unknown as SingleCrystalWorkspace;
    const { workspace, note } = reopenedWorkspace(f.structures, withFit);
    const out = workspace as SingleCrystalWorkspace;
    expect(note).toBe("This project's magnetic moments are given in Cartesian components; they are now read along the crystal axes, as its magnetic modes are, which changes its calculated intensities: the fit saved in it is not shown, and the values are as saved. Refine again.");
    expect(out.refinement.lastResult).toBeUndefined();
    expect(out.refinement.parameters.every((p) => p.esd === undefined)).toBe(true);
    expect(out.refinement.parameters.map((p) => p.value)).toEqual(ws.refinement.parameters.map((p) => p.value));
  });

  it("4: the model is taken along the axes on opening: saved by this version and opened again, no notice", () => {
    const f = file("cartesian");
    const { workspace, note } = reopenedWorkspace(f.structures, f.workspace);
    expect(note).not.toBeNull();
    const ws = workspace as SingleCrystalWorkspace;
    expect(ws.magnetic!.moments.every((m) => m.frame === "crystallographic")).toBe(true);
    const saved = JSON.parse(JSON.stringify(workspaceOf(singleCrystalPage(f.structures[0]!, ws.dataset, { restore: ws }), modulated))) as SingleCrystalWorkspace;
    expect(reopenedWorkspace(f.structures, saved).note).toBeNull();
    // The report of the opened project: main's along-the-axes numbers.
    expect(reportMarkdown(reportInputOf(singleCrystalPage(f.structures[0]!, ws.dataset, { restore: ws })))).toContain("| Mn1 | 0.1200 | 0.2300 | 0.3100 | 2.100 | −0.800 | 1.300 | 2.328 |");
  });

  it("5: |m| over the modulation is said so in the report's tables; a moment without a sine part is not marked", () => {
    const hex = { ...c2, cell: { a: 5, b: 5, c: 6, alpha: 90, beta: 90, gamma: 120 }, spaceGroup: buildSpaceGroup("P 1", { a: 5, b: 5, c: 6, alpha: 90, beta: 90, gamma: 120 }) } as StructureModel;
    const section = (magnetic: MagneticModel) => ({ magnetic, k: magnetic.propagation[0]!, group: { symbol: "P1" }, params: [], status: "s", structure: hex }) as ReportMagnetic;
    const rows = momentRows(section(sineOnly([0, 0, 0.25])), hex);
    expect(rows[0]!.overModulation).toBe(true);
    const plain: MagneticModel = { ...sineOnly([0, 0, 0.25]), moments: [{ siteLabel: "Mn", formFactorId: "Mn2", frame: "crystallographic", components: [2, 0, 0] }] };
    expect(momentRows(section(plain), hex)[0]!.overModulation).toBe(false);
    expect(momentRange(hex, plain)).toBe("2.00 µB");
  });
});
