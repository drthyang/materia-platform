/**
 * Task 008, review round 1: the cell the powder arrows convert with, a partly
 * driven Cartesian moment converted rather than refused, a helix's sine part in
 * every reported |m|, coverage judged by |m|, and the notice on opening such a
 * project. Invented crystals.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { StructureModel, UnitCell } from "@/core/crystal/types";
import type { MagneticModel } from "@/core/magnetic/types";
import type { Vec3 } from "@/core/math/types";
import type { SingleCrystalWorkspace } from "@/core/project/types";
import { buildSpaceGroup } from "@/core/crystal/spaceGroups";
import { expandSpinField } from "@/core/crystal/cellExpansion";
import { buildMagneticModel } from "@/core/magnetic/momentModel";
import { crystalComponentsToCartesian, modelAlongAxes, momentMagnitude } from "@/core/magnetic/moment";
import { momentCoverage } from "@/core/magnetic/powderTies";
import { applyMagneticMoments } from "@/core/workflow/magnetic";
import { magneticFacts, momentRows, type ReportMagnetic } from "@/core/export/report";
import { interpretStructure } from "@/core/diagnostics/interpret";
import { momentViews } from "@/agent/magneticPort";
import { momentRange } from "@/app/reportInputs";
import { powderMomentEntries } from "@/app/powderPage";
import { parseProject } from "@/core/project/io";
import { reportMarkdown } from "@/core/export/reportMarkdown";
import { cartesianModeMomentText, reopenedWorkspace } from "@/app/pdfModeBasis";
import { reportInputOf, singleCrystalPage } from "@/app/singleCrystalPage";

const rad = Math.PI / 180;
const P1 = (cell: UnitCell, sites: readonly [string, number, number, number][]): StructureModel => ({
  id: "s", name: "s", cell, spaceGroup: buildSpaceGroup("P 1", cell),
  sites: sites.map(([label, x, y, z]) => ({ label, element: "Mn", position: [x, y, z], occupancy: 1, adp: { kind: "isotropic", bIso: 0.3 } })),
} as StructureModel);
const one = (frame: "crystallographic" | "cartesian", components: Vec3, k: Vec3 = [0, 0, 0], sinComponents?: Vec3): MagneticModel => ({
  id: "m", structureId: "s", propagation: [k], moments: [{ siteLabel: "Mn", formFactorId: "Mn2", frame, components, ...(sinComponents ? { sinComponents } : {}) }],
});
const HEX: UnitCell = { a: 5, b: 5, c: 6, alpha: 90, beta: 90, gamma: 120 };

describe("task 008, review round 1", () => {
  it("1: the powder arrows convert with the cell drawn, the refined one: β refined from 104° to 90°, a Cartesian (0, 0, 2) is (0, 0, 2)", () => {
    const loaded = P1({ a: 5, b: 6, c: 7, alpha: 90, beta: 104, gamma: 90 }, [["Mn", 0.1, 0.2, 0.3]]);
    const refined = { ...loaded, cell: { ...loaded.cell, beta: 90 } };
    const live = one("cartesian", [0, 0, 2]);
    powderMomentEntries(live, refined)[0]!.components.forEach((v, i) => expect(v).toBeCloseTo([0, 0, 2][i]!, 12));
    // With the loaded cell the arrow leaned: (0.4987, 0, 2.0612) along the axes of β = 104°, drawn in the cell of β = 90°.
    expect(powderMomentEntries(live, loaded)[0]!.components[0]).toBeCloseTo(2 / Math.tan(104 * rad) * -1, 4);
  });

  it("2: a Cartesian moment with a sine part, cosine-only mode rows: converted exactly with the cell, at k = 0, (½, 0, 0) and (0, 0, ¼)", () => {
    for (const k of [[0, 0, 0], [0.5, 0, 0], [0, 0, 0.25]] as Vec3[]) {
      const structure = P1(HEX, [["Mn", 0.1, 0.2, 0.3]]);
      const build = buildMagneticModel(structure, k, ["Mn"], structure.spaceGroup.operations, { tieSameSite: false });
      const cosOnly = build.bindings.filter((b) => b.kind !== "momentMode" || (b.momentPart ?? "cos") === "cos");
      const values = Object.fromEntries(build.params.map((p, i) => [p.id, [1.2, -0.7, 0.4, 0.3, 0.2, 0.1][i] ?? 0]));
      const sinAlong: Vec3 = [0.3, 0.5, -0.2];
      const along: MagneticModel = { ...build.magnetic, moments: build.magnetic.moments.map((m) => ({ ...m, sinComponents: sinAlong })) };
      const cartesian: MagneticModel = { ...along, moments: along.moments.map((m) => ({ ...m, frame: "cartesian" as const, components: crystalComponentsToCartesian(HEX, m.components), sinComponents: crystalComponentsToCartesian(HEX, sinAlong) })) };
      const a = applyMagneticMoments(along, cosOnly, values, HEX);
      const b = applyMagneticMoments(cartesian, cosOnly, values, HEX);
      b.moments.forEach((m, i) => {
        expect(m.frame).toBe("crystallographic");
        m.components.forEach((v, j) => expect(v).toBeCloseTo(a.moments[i]!.components[j]!, 12));
        m.sinComponents!.forEach((v, j) => expect(v).toBeCloseTo(sinAlong[j]!, 12));
      });
      // Without the cell it cannot be read: refused, in words a caller can act on.
      expect(() => applyMagneticMoments(cartesian, cosOnly, values)).toThrow("The moment of Mn is in Cartesian components, and the magnetic modes, along the crystal axes, drive only part of it: give the moments along the crystal axes.");
    }
  });

  it("2: a project main saved with such a moment produces its report", () => {
    const f = parseProject(readFileSync("src/app/fixtures/cartesianFrame/cartesian.materia.json", "utf8"));
    const ws = f.workspace as SingleCrystalWorkspace;
    const withSin = { ...ws, magnetic: { ...ws.magnetic!, moments: ws.magnetic!.moments.map((m) => ({ ...m, sinComponents: [0.2, 0, 0.1] as Vec3 })) } };
    expect(() => reportMarkdown(reportInputOf(singleCrystalPage(f.structures[0]!, ws.dataset, { restore: withSin })))).not.toThrow();
  });

  it("3: a helix (cosine 0, sine (0, 2, 0) at k = (0, 0, ¼)): 2 µB on every surface, the largest over the modulation", () => {
    const structure = P1(HEX, [["Mn", 0.1, 0.2, 0.3]]);
    const helix = one("crystallographic", [0, 0, 0], [0, 0, 0.25], [0, 2, 0]);
    const expanded = Math.max(...expandSpinField(structure, helix).atoms.flatMap((a) => (a.moment ? [Math.hypot(...a.moment)] : [])));
    expect(expanded).toBeCloseTo(2, 9);
    const section = { magnetic: helix, k: [0, 0, 0.25], group: { symbol: "P1" }, params: [], status: "s", structure } as ReportMagnetic;
    expect(momentRows(section, structure)[0]!.magnitude).toBeCloseTo(2, 12);
    expect(magneticFacts(section, structure).ordered).toBe("1 of 1 sublattice ordered");
    expect(momentRange(structure, helix)).toBe("2.00 µB (the largest over the modulation)");
    expect(momentViews(structure, helix)[0]!.muB).toBeCloseTo(2, 12);
    expect(interpretStructure({ structure, magnetic: helix }).findings.find((x) => x.category === "magnetism")!.summary).toContain("|m|max ≈ 2.00 µB");
    // An ellipse: cosine (1, 0, 0), sine (0, 2, 0) along the axes of γ = 120°: the semi-major axis, the expansion's largest.
    const ellipse = one("crystallographic", [1, 0, 0], [0, 0, 0.25], [0, 2, 0]);
    const big = Math.max(...expandSpinField(structure, ellipse).atoms.flatMap((a) => (a.moment ? [Math.hypot(...a.moment)] : [])));
    expect(momentMagnitude(HEX, ellipse.moments[0]!, [0, 0, 0.25])).toBeGreaterThanOrEqual(big - 1e-9);
    // At a self-conjugate k the sine part is ignored, as the model's type says.
    expect(momentMagnitude(HEX, one("crystallographic", [1, 0, 0], [0.5, 0, 0], [0, 2, 0]).moments[0]!, [0.5, 0, 0])).toBeCloseTo(1, 12);
  });

  it("4: coverage judged by |m|: two hexagonal sites (1, 1, 0) and (1.2e-6, 0, 0) carry 2 of 2 in either frame", () => {
    const structure = P1(HEX, [["Mn", 0.1, 0.2, 0.3], ["Mn2", 0.6, 0.5, 0.4]]);
    const along: MagneticModel = { id: "m", structureId: "s", propagation: [[0, 0, 0]], moments: [
      { siteLabel: "Mn", formFactorId: "Mn2", frame: "crystallographic", components: [1, 1, 0] },
      { siteLabel: "Mn2", formFactorId: "Mn2", frame: "crystallographic", components: [1.2e-6, 0, 0] },
    ] };
    const cartesian: MagneticModel = { ...along, moments: along.moments.map((m) => ({ ...m, frame: "cartesian" as const, components: crystalComponentsToCartesian(HEX, m.components) })) };
    expect(momentCoverage(structure, along, ["Mn", "Mn2"])).toEqual({ carrying: 2, total: 2 });
    expect(momentCoverage(structure, cartesian, ["Mn", "Mn2"])).toEqual({ carrying: 2, total: 2 });
    expect(modelAlongAxes(along, HEX)).toBe(along);
  });

  it("5: opening a project with a Cartesian moment its mode rows drive says so in one line; a crystal-axis one says nothing", () => {
    const open = (name: string) => { const f = parseProject(readFileSync(`src/app/fixtures/cartesianFrame/${name}.materia.json`, "utf8")); return reopenedWorkspace(f.structures, f.workspace); };
    const text = "This project's magnetic moments are given in Cartesian components; they are now read along the crystal axes, as its magnetic modes are, which changes its calculated intensities: the fit saved in it is not shown, and the values are as saved. Refine again.";
    expect(open("cartesian").note).toBe(text);
    expect(open("crystal-axes").note).toBeNull();
    expect(cartesianModeMomentText(parseProject(readFileSync("src/app/fixtures/cartesianFrame/crystal-axes.materia.json", "utf8")).workspace)).toBeNull();
  });
});
