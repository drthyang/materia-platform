/**
 * THY-128 at today's head (main merged in): the known answer by hand, the
 * single-crystal page's fit as it is now (satellites left out without a model,
 * #278; a batch scale held, #283), main's new joint two-phase PDF fit, and a
 * project an earlier version saved. Invented crystals.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { StructureModel } from "@/core/crystal/types";
import type { SingleCrystalDataset, SingleCrystalReflection } from "@/core/diffraction/types";
import type { RefinementParameter } from "@/core/refinement/types";
import type { SingleCrystalWorkspace } from "@/core/project/types";
import { IDENTITY3 } from "@/core/math/mat3";
import { parseSymmetryOperation } from "@/core/crystal/symmetry";
import { atomMoveProbe } from "@/core/workflow/atomMove";
import { buildSingleCrystalRefinementProblem } from "@/core/workflow/singleCrystalRefinement";
import { refine } from "@/core/refinement/engine";
import { atomMoveReading } from "@/core/diagnostics/atomMoveReading";
import { parseProject } from "@/core/project/io";
import { ComputeClient } from "@/workers/computeClient";
import { reopenedWorkspace } from "@/app/pdfModeBasis";
import { pageView, reportInputOf, singleCrystalFit, singleCrystalPage, withFit, type SingleCrystalPageModel } from "@/app/singleCrystalPage";
import { reportMarkdown } from "@/core/export/reportMarkdown";
import { build_pdf_model, parse_pdf_data, parse_structure } from "@/mcp/tools";
import { buildJointTwoPhaseProblem, localStructureParameters } from "@/core/workflow/pdfTwoPhaseJoint";
import { B2_P4MM_CIF } from "@/testSupport/xiBenchmark";

const rad = Math.PI / 180;

describe("THY-128 at this head", () => {
  it("the known answer: monoclinic (β = 110°), an atom across the cell edge in one cycle, by hand", () => {
    const cell = { a: 5, b: 6, c: 7, alpha: 90, beta: 110, gamma: 90 };
    const model = { id: "s", name: "s", cell, spaceGroup: { operations: [{ rotation: IDENTITY3, translation: [0, 0, 0] as const, xyz: "x,y,z" }] }, sites: [{ label: "O1", element: "O", position: [0.92, 0.3, 0.4], occupancy: 1, adp: { kind: "isotropic", bIso: 0.5 } }] } as unknown as StructureModel;
    const rows: RefinementParameter[] = [
      { id: "x", label: "O1 x", kind: "atomX", value: 0.92, initialValue: 0.92, fixed: false },
      { id: "z", label: "O1 z", kind: "atomZ", value: 0.4, initialValue: 0.4, fixed: false },
    ];
    const probe = atomMoveProbe([{ structure: model, bindings: [{ parameterId: "x", kind: "atomX", targetId: "s", targetKey: "O1" }, { parameterId: "z", kind: "atomZ", targetId: "s", targetKey: "O1" }] }], rows)!;
    // x 0.92 → 0.07 (1.07 across the edge), z 0.40 → 0.49: Δ = (0.15, 0, 0.09) in fractions; a along x, c in the xz plane:
    // Δr = (a·Δx + c·cos β·Δz, 0, c·sin β·Δz) = (0.534527, 0, 0.592006), 0.797616 Å.
    const byHand = Math.hypot(5 * 0.15 + 7 * Math.cos(110 * rad) * 0.09, 7 * Math.sin(110 * rad) * 0.09);
    expect(byHand).toBeCloseTo(0.797616, 6);
    expect(probe({ x: 0.92, z: 0.4 }, { x: 0.07, z: 0.49 })).toEqual({ atom: "O1", distance: expect.closeTo(byHand, 10) });
    // The same move the other way round, and a whole cell translation added: the same distance.
    expect(probe({ x: 0.07, z: 0.49 }, { x: 1.92, z: -0.6 })!.distance).toBeCloseTo(byHand, 10);
  });

  it("the single-crystal page's fit, satellites left out (no model) and batch 2's scale held: the far move read on the fit as it is", async () => {
    const structure = {
      id: "s", name: "s", cell: { a: 20, b: 7, c: 7.5, alpha: 90, beta: 100, gamma: 90 },
      spaceGroup: { hermannMauguin: "P -1", operations: ["x,y,z", "-x,-y,-z"].map((o) => parseSymmetryOperation(o)) },
      sites: [
        { label: "Mn1", element: "Mn", position: [0.1, 0.2, 0.3], occupancy: 1, adp: { kind: "isotropic", bIso: 0.5 } },
        { label: "O1", element: "O", position: [0.35, 0.1, 0.25], occupancy: 1, adp: { kind: "isotropic", bIso: 0.8 } },
      ],
    } as StructureModel;
    const rows: SingleCrystalReflection[] = [];
    for (let h = -1; h <= 1; h++) for (let k = -2; k <= 2; k++) for (let l = 0; l <= 2; l++) if (h || k || l) rows.push({ h, k, l, iObs: 1, sigma: 1, batch: l % 2 ? 2 : 1 });
    const sats = rows.slice(0, Math.min(12, rows.length)).map((r) => ({ ...r, l: r.l + 0.5, iObs: 40 }));
    const set = (reflections: readonly SingleCrystalReflection[]): SingleCrystalDataset => ({ id: "d", name: "d", radiation: { kind: "neutron", wavelength: 1.1 }, reflections });
    const truth = singleCrystalPage(structure, set(rows));
    const fc = pageView({ ...truth, params: truth.params.map((p) => (p.kind === "scale" ? { ...p, value: 10 } : p.id === "bscale_2" ? { ...p, value: 1.5 } : p)) }).comparison.rows.map((r) => r.fcSq);
    const data = set([...rows.map((r, i) => ({ ...r, iObs: fc[i]!, sigma: 0.01 * fc[i]! + 0.1 })), ...sats]);
    // O1 started at x = 0.425, 0.075 (1.5 Å along a = 20 Å) off; the scale and O1's position free; batch 2's scale held at its value.
    const off = { ...structure, sites: structure.sites.map((site) => (site.label === "O1" ? { ...site, position: [0.425, 0.1, 0.25] as [number, number, number] } : site)) };
    const page = singleCrystalPage(off, data);
    expect(pageView(page).satellitesLeftOut).toBe(Math.min(12, rows.length));
    const start: SingleCrystalPageModel = { ...page, params: page.params.map((p) => (p.id === "bscale_2" ? { ...p, value: 1.5, fixed: true } : p.kind === "scale" ? { ...p, value: 10, fixed: false } : p.id.startsWith("pos_O1_") ? { ...p, fixed: false } : { ...p, fixed: true })) };
    // Every cycle's largest move, read independently of the engine's record (limit 0) on the same problem, run serially.
    const seen: number[] = [];
    { const v = pageView(start); const pr = buildSingleCrystalRefinementProblem(v.fitStructure, v.activeDataset, start.params, v.bindings); const all = atomMoveProbe([{ structure: v.fitStructure, bindings: v.bindings }], start.params, 0)!; refine({ ...pr, atomMove: (b, a) => { seen.push(all(b, a)?.distance ?? 0); return undefined; } }, { analyticDerivatives: true }); }
    const fitted = withFit(start, await singleCrystalFit(new ComputeClient(), start));
    expect(pageView(fitted).refinedStructure.sites.find((site) => site.label === "O1")!.position[0]).toBeCloseTo(0.35, 4);
    // The page's fit records exactly the cycles over 0.5 Å, with their distances: here cycles 1 and 2 (0.895 and 0.559 Å).
    const moves = fitted.result!.diagnostics!.largeAtomMoves!;
    const over = seen.map((d, i) => ({ cycle: i + 1, d })).filter((c) => c.d > 0.5);
    expect(over.map((c) => c.cycle)).toEqual([1, 2]);
    expect(moves.map((m) => [m.cycle, m.atom])).toEqual(over.map((c) => [c.cycle, "O1"]));
    moves.forEach((m, i) => expect(m.distance).toBeCloseTo(over[i]!.d, 9));
    expect(atomMoveReading(fitted.result)!.summary).toMatch(/^O1 moved \d\.\d\d Å in cycle 1/);
    // The report states it.
    expect(reportMarkdown(reportInputOf(fitted))).toContain("O1 moved");
  }, 120_000);

  it("main's joint two-phase PDF fit carries the reading, for the average and the local structure, by phase", () => {
    const { pattern } = parse_pdf_data({ text: readFileSync(new URL("./fixtures/xi-benchmark/xi10_clean.gr", import.meta.url), "utf8"), filename: "xi10_clean.gr" });
    const { structure } = parse_structure({ cif: B2_P4MM_CIF });
    const built = build_pdf_model({ structure, pattern });
    const avg = built.parameters.map((p) => ({ ...p, fixed: !["pdfScale", "pos_Fe1_0"].includes(p.id) }));
    const local = localStructureParameters(avg, avg.map((p) => ({ ...p })), { pos_Fe1_0: 0.04 });
    const joint = buildJointTwoPhaseProblem({ structure, pattern, parameters: avg, bindings: built.bindings }, { structure, parameters: local, bindings: built.bindings }, { min: 1.5, max: 12 }, { form: "exp", start: { length: 6, amplitude: 1.4 } });
    const probe = joint.problem.atomMove!;
    expect(probe).toBeDefined();
    const values: Record<string, number> = Object.fromEntries(joint.problem.parameters.map((p) => [p.id, p.value]));
    expect(probe(values, values)).toBeUndefined();
    const avgFar = probe(values, { ...values, pos_Fe1_0: values.pos_Fe1_0! + 0.4 });
    expect(avgFar).toMatchObject({ atom: expect.stringMatching(/^Fe1/), phase: "average" });
    const localId = `${joint.localPrefix}pos_Fe1_0`;
    expect(joint.localFreeIds).toContain("pos_Fe1_0");
    expect(probe(values, { ...values, [localId]: values[localId]! + 0.4 })).toMatchObject({ phase: "local" });
  });

  it("a project an earlier version saved (before #275): opens, its fit stays, and no warning is said of it", () => {
    const f = parseProject(readFileSync("src/app/fixtures/mergedFit/unnum_b2_resolution.materia.json", "utf8"));
    const ws = f.workspace as SingleCrystalWorkspace;
    const page = singleCrystalPage(f.structures[0]!, ws.dataset, { restore: reopenedWorkspace(f.structures, ws).workspace as SingleCrystalWorkspace });
    expect(page.result?.diagnostics?.largeAtomMoves).toBeUndefined();
    expect(atomMoveReading(page.result)).toBeUndefined();
    expect(reportMarkdown(reportInputOf(page))).not.toContain("Atom move");
  });
});
