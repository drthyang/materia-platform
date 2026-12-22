/**
 * THY-128, review round 1: the far moves of every pass of a reweighted
 * single-crystal fit, the joint two-phase PDF fit's moves returned, the nearest
 * image in a very oblique cell, the digits at the limit, the restart's words.
 * Invented crystals; the ξ benchmark's B2 model.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { StructureModel } from "@/core/crystal/types";
import type { SingleCrystalDataset, SingleCrystalReflection } from "@/core/diffraction/types";
import { parseSymmetryOperation } from "@/core/crystal/symmetry";
import { orthogonalizationMatrix } from "@/core/crystal/unitCell";
import { largestAtomMove } from "@/core/workflow/atomMove";
import { ATOM_MOVE_DETAIL, atomMoveReading } from "@/core/diagnostics/atomMoveReading";
import { refineSingleCrystal } from "@/core/workflow/singleCrystalRefinement";
import { pageView, singleCrystalPage, type SingleCrystalPageModel } from "@/app/singleCrystalPage";
import { build_pdf_model, parse_pdf_data, parse_structure } from "@/mcp/tools";
import { jointTwoPhaseFit, localStructureParameters } from "@/core/workflow/pdfTwoPhaseJoint";
import { B2_P4MM_CIF } from "@/testSupport/xiBenchmark";

/** The single-crystal case of atomMoveAtHead.test.ts: O1 started 1.5 Å off along a = 20 Å. */
function scCase(): { start: SingleCrystalPageModel; data: SingleCrystalDataset } {
  const structure = {
    id: "s", name: "s", cell: { a: 20, b: 7, c: 7.5, alpha: 90, beta: 100, gamma: 90 },
    spaceGroup: { hermannMauguin: "P -1", operations: ["x,y,z", "-x,-y,-z"].map((o) => parseSymmetryOperation(o)) },
    sites: [
      { label: "Mn1", element: "Mn", position: [0.1, 0.2, 0.3], occupancy: 1, adp: { kind: "isotropic", bIso: 0.5 } },
      { label: "O1", element: "O", position: [0.35, 0.1, 0.25], occupancy: 1, adp: { kind: "isotropic", bIso: 0.8 } },
    ],
  } as StructureModel;
  const rows: SingleCrystalReflection[] = [];
  for (let h = -1; h <= 1; h++) for (let k = -2; k <= 2; k++) for (let l = 0; l <= 2; l++) if (h || k || l) rows.push({ h, k, l, iObs: 1, sigma: 1 });
  const set = (reflections: readonly SingleCrystalReflection[]): SingleCrystalDataset => ({ id: "d", name: "d", radiation: { kind: "neutron", wavelength: 1.1 }, reflections });
  const truth = singleCrystalPage(structure, set(rows));
  const fc = pageView({ ...truth, params: truth.params.map((p) => (p.kind === "scale" ? { ...p, value: 10 } : p)) }).comparison.rows.map((r) => r.fcSq);
  const data = set(rows.map((r, i) => ({ ...r, iObs: fc[i]!, sigma: 0.01 * fc[i]! + 0.1 })));
  const off = { ...structure, sites: structure.sites.map((site) => (site.label === "O1" ? { ...site, position: [0.425, 0.1, 0.25] as [number, number, number] } : site)) };
  const page = singleCrystalPage(off, data);
  return { data, start: { ...page, params: page.params.map((p) => (p.kind === "scale" ? { ...p, value: 10, fixed: false } : p.id.startsWith("pos_O1_") ? { ...p, fixed: false } : { ...p, fixed: true })) } };
}

describe("THY-128, review round 1", () => {
  it("1: a fit refined again at its own weights (WGHT 0.01 0) keeps every pass's far moves, named by pass and cycle", () => {
    const { start } = scCase();
    const v = pageView(start);
    const weighted = { ...v.activeDataset, weighting: { a: 0.01, b: 0 } };
    const result = refineSingleCrystal(v.fitStructure, weighted, start.params, v.bindings);
    expect(result.message).toMatch(/the weights re-evaluated at the fit's own Fc² [1-9] time/);
    const moves = result.diagnostics!.largeAtomMoves!;
    // Pass 1, the one that started far off, holds the far move; the last pass alone has none.
    expect(moves.filter((m) => m.pass === 1).map((m) => [m.cycle, m.atom])[0]).toEqual([1, "O1"]);
    expect(moves.every((m) => m.pass !== undefined)).toBe(true);
    expect(atomMoveReading(result)!.summary).toMatch(/^O1 moved \d\.\d+ Å in pass 1, cycle 1/);
    // Without a weighting scheme: one pass, no pass named, as before.
    const plain = refineSingleCrystal(v.fitStructure, v.activeDataset, start.params, v.bindings);
    expect(plain.diagnostics!.largeAtomMoves!.every((m) => m.pass === undefined)).toBe(true);
  });

  it("2: the joint two-phase PDF fit returns the moves the engine recorded, and says them among its warnings", () => {
    const { pattern } = parse_pdf_data({ text: readFileSync("src/core/workflow/fixtures/xi-benchmark/xi10_clean.gr", "utf8"), filename: "xi10_clean.gr" });
    const { structure } = parse_structure({ cif: B2_P4MM_CIF });
    const built = build_pdf_model({ structure, pattern });
    const value: Record<string, number> = { qdamp: 0.03, qbroad: 0.01, pos_Fe1_0: START };
    const free = new Set(["pdfScale", "cell_a", "cell_c", "B_Ni1", "B_Fe1", "pos_Fe1_0"]);
    const avg = built.parameters.map((p) => ({ ...p, value: value[p.id] ?? p.value, initialValue: value[p.id] ?? p.value, fixed: !free.has(p.id) }));
    const local = localStructureParameters(avg, avg.map((p) => ({ ...p })), { pos_Fe1_0: 0.04, B_Fe1: 0.3, cell_c: 2.92 });
    const fit = jointTwoPhaseFit({ structure, pattern, parameters: avg, bindings: built.bindings }, { structure, parameters: local, bindings: built.bindings }, { min: 1.5, max: 12 }, { form: "exp", start: { length: 6, amplitude: 1.4 } });
    expect(fit.largeAtomMoves?.length).toBeGreaterThan(0);
    const reading = atomMoveReading({ diagnostics: { largeAtomMoves: fit.largeAtomMoves! } } as never)!;
    expect(fit.warnings).toContain(reading.summary);
    expect(reading.summary).toMatch(/^Fe1(_\d+)? \((average|local)\) moved/);
  });

  it("3: the nearest image in a very oblique cell (1, 10, 5 Å; γ 5°): a displacement (0, 0.3, 0) is 0.2617 Å, as a wide brute force finds", () => {
    const cell = { a: 1, b: 10, c: 5, alpha: 90, beta: 90, gamma: 5 };
    const at = (y: number): StructureModel => ({ id: "s", name: "s", cell, spaceGroup: { operations: [] }, sites: [{ label: "O1", element: "O", position: [0.2, y, 0.1], occupancy: 1, adp: { kind: "isotropic", bIso: 0.5 } }] } as unknown as StructureModel);
    const M = orthogonalizationMatrix(cell);
    let brute = Infinity;
    for (let n0 = -40; n0 <= 40; n0++) for (let n1 = -5; n1 <= 5; n1++) for (let n2 = -5; n2 <= 5; n2++) {
      const f = [n0, 0.3 + n1, n2];
      brute = Math.min(brute, Math.hypot(...[0, 1, 2].map((r) => M[r]![0]! * f[0]! + M[r]![1]! * f[1]! + M[r]![2]! * f[2]!)));
    }
    expect(brute).toBeCloseTo(0.2617, 4);
    expect(largestAtomMove(at(0.1), at(0.4))!.distance).toBeCloseTo(brute, 10);
  });

  it("4: at the limit the line shows the move is over it: 0.5019 Å as 0.502", () => {
    const reading = atomMoveReading({ diagnostics: { largeAtomMoves: [{ cycle: 3, atom: "O1", distance: 0.5019 }] } } as never)!;
    expect(reading.summary).toBe("O1 moved 0.502 Å in cycle 3: more than 0.5 Å in one cycle.");
    expect(atomMoveReading({ diagnostics: { largeAtomMoves: [{ cycle: 3, atom: "O1", distance: 0.81 }] } } as never)!.summary).toBe("O1 moved 0.81 Å in cycle 3: more than 0.5 Å in one cycle.");
  });

  it("5: the account says a restart's cycles are measured from its own start", () => {
    expect(ATOM_MOVE_DETAIL).toMatch(/in a Prefit or an Escape restart, a cycle is measured from that restart's own start\.$/);
  });
});
const START = 0.3;
