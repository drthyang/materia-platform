import { describe, expect, it } from "vitest";
import type { AtomSite, StructureModel, UnitCell } from "@/core/crystal/types";
import type { SingleCrystalDataset } from "@/core/diffraction/types";
import type { ParameterBinding, RefinementParameter } from "@/core/refinement/types";
import { IDENTITY3 } from "@/core/math/mat3";
import { refine, type RefinementProblem } from "@/core/refinement/engine";
import { refineStaged } from "@/core/refinement/staged";
import { ATOM_MOVE_WARNING } from "@/core/diagnostics/thresholds";
import { atomMoveProbe, largestAtomMove } from "@/core/workflow/atomMove";
import { buildSingleCrystalRefinementProblem } from "@/core/workflow/singleCrystalRefinement";

/**
 * THY-128, option 4: a refinement cycle that moves an atom farther than
 * ATOM_MOVE_WARNING is recorded on the result (`diagnostics.largeAtomMoves`),
 * and nothing else about the fit changes.
 */

const P1 = { operations: [{ rotation: IDENTITY3, translation: [0, 0, 0] as const, xyz: "x,y,z" }] };

function structure(cell: UnitCell, sites: readonly (readonly [string, number, number, number])[]): StructureModel {
  const atomSites: AtomSite[] = sites.map(([label, x, y, z]) => ({
    label,
    element: label.replace(/\d+$/, ""),
    position: [x, y, z],
    occupancy: 1,
    adp: { kind: "isotropic", bIso: 0.5 },
  }));
  return { id: "s", name: "s", cell, spaceGroup: P1, sites: atomSites };
}

const CUBIC: UnitCell = { a: 10, b: 10, c: 10, alpha: 90, beta: 90, gamma: 90 };
const MONOCLINIC: UnitCell = { a: 5, b: 6, c: 7, alpha: 90, beta: 110, gamma: 90 };

describe("the largest atom move between two placements of a structure", () => {
  it("is the Cartesian distance, in Å, and names the atom", () => {
    const before = structure(CUBIC, [["Fe1", 0, 0, 0], ["O1", 0.2, 0.3, 0.4]]);
    const after = structure(CUBIC, [["Fe1", 0.01, 0, 0], ["O1", 0.2, 0.33, 0.44]]);
    const move = largestAtomMove(before, after)!;
    expect(move.atom).toBe("O1");
    expect(move.distance).toBeCloseTo(0.5, 12);
  });

  it("does not count a lattice translation: the shortest image is taken", () => {
    const before = structure(CUBIC, [["O1", 0.98, 0.5, 0.5]]);
    // The same atom listed one cell on, and 0.04 of a cell further along a.
    const after = structure(CUBIC, [["O1", 2.02, 0.5, -3.5]]);
    expect(largestAtomMove(before, after)!.distance).toBeCloseTo(0.4, 10);
    // A whole number of cells is no move at all.
    expect(largestAtomMove(before, structure(CUBIC, [["O1", -6.02, 3.5, 0.5]]))!.distance).toBeCloseTo(0, 10);
  });

  it("measures in the cell after the cycle, on its own axes", () => {
    const before = structure(CUBIC, [["O1", 0.1, 0.1, 0.1]]);
    // The cell changed and the atom kept its fractional position: no move.
    expect(largestAtomMove(before, structure({ ...CUBIC, a: 11 }, [["O1", 0.1, 0.1, 0.1]]))!.distance).toBe(0);
    // 0.1 along a and 0.1 along c of a monoclinic cell: |0.1·a + 0.1·c| with the angle β between them.
    const m0 = structure(MONOCLINIC, [["O1", 0.2, 0.2, 0.2]]);
    const m1 = structure(MONOCLINIC, [["O1", 0.3, 0.2, 0.3]]);
    const expected = Math.sqrt(0.5 ** 2 + 0.7 ** 2 + 2 * 0.5 * 0.7 * Math.cos((110 * Math.PI) / 180));
    expect(largestAtomMove(m0, m1)!.distance).toBeCloseTo(expected, 12);
    // Half a cell and a bit across an oblique cell: the shorter way round.
    const m2 = structure(MONOCLINIC, [["O1", 0.8, 0.2, 0.8]]);
    const back = Math.sqrt((0.4 * 5) ** 2 + (0.4 * 7) ** 2 + 2 * 0.4 * 5 * 0.4 * 7 * Math.cos((110 * Math.PI) / 180));
    expect(largestAtomMove(m0, m2)!.distance).toBeCloseTo(back, 12);
  });
});

/**
 * Two atoms on a 10 Å P1 cell, O1 placed along a at `startX` where the data put it at 0.3; the reflections are
 * h, k = −1…1 (l = 0), so the intensities fall steadily as O1 goes from 0 to half a cell: one minimum, and a first
 * step from 0.12 of about a quarter of the cell. The intensities carry a fixed 1 % pattern (`scaleOfData` scales
 * them), so the esds are those of an inexact fit.
 */
function dataset(scaleOfData = 1): SingleCrystalDataset {
  const truth = structure(CUBIC, [["Fe1", 0, 0, 0], ["O1", 0.3, 0, 0]]);
  const radiation = { kind: "neutron", wavelength: 1 } as const;
  const hkls: { h: number; k: number; l: number; iObs: number }[] = [];
  for (let h = -1; h <= 1; h++) {
    for (let k = -1; k <= 1; k++) {
      if (h === 0 && k === 0) continue;
      hkls.push({ h, k, l: 0, iObs: 0 });
    }
  }
  const d: SingleCrystalDataset = { id: "d", name: "d", radiation, reflections: hkls };
  const intensity = buildSingleCrystalRefinementProblem(truth, d, [], []).calculate({});
  return { ...d, reflections: hkls.map((r, i) => ({ ...r, iObs: scaleOfData * intensity[i]! * (1 + 0.01 * Math.sin(7 * r.h + 3 * r.k)) })) };
}

function farStart(startX: number): { problem: RefinementProblem; bare: RefinementProblem; parameters: RefinementParameter[]; bindings: ParameterBinding[]; model: StructureModel } {
  const model = structure(CUBIC, [["Fe1", 0, 0, 0], ["O1", startX, 0, 0]]);
  const parameters: RefinementParameter[] = [
    { id: "scale", label: "scale", kind: "scale", value: 1, initialValue: 1, fixed: true },
    { id: "O1_x", label: "O1 x", kind: "atomX", value: startX, initialValue: startX, fixed: false },
  ];
  const bindings: ParameterBinding[] = [
    { parameterId: "scale", kind: "scale", targetId: "s" },
    { parameterId: "O1_x", kind: "atomX", targetId: "s", targetKey: "O1" },
  ];
  const problem = buildSingleCrystalRefinementProblem(model, dataset(), parameters, bindings);
  const { atomMove: _atomMove, ...bare } = problem;
  return { problem, bare, parameters, bindings, model };
}

describe("a refinement cycle that moves an atom far", () => {
  it("is recorded with the atom, its displacement and the cycle", () => {
    const { problem } = farStart(0.12);
    expect(problem.atomMove).toBeDefined();
    const result = refine(problem, { maxIterations: 30 });
    expect(result.parameters.O1_x).toBeCloseTo(0.3, 2);
    const moves = result.diagnostics!.largeAtomMoves!;
    expect(moves.length).toBeGreaterThan(0);
    for (const m of moves) {
      expect(m.atom).toBe("O1");
      expect(m.distance).toBeGreaterThan(ATOM_MOVE_WARNING);
      expect(m.cycle).toBeGreaterThanOrEqual(1);
      expect(m.cycle).toBeLessThanOrEqual(result.history.length);
    }
    // The first cycle's step: from 0.12 by about a quarter of the 10 Å cell.
    expect(moves[0]!.cycle).toBe(1);
    expect(moves[0]!.distance).toBeGreaterThan(1.5);
    expect(moves[0]!.distance).toBeLessThan(3.5);
  });

  it("changes no number of the fit: the same problem without the reading gives the same result", () => {
    const { problem, bare } = farStart(0.12);
    const withReading = refine(problem, { maxIterations: 30 });
    const without = refine(bare, { maxIterations: 30 });
    expect(without.diagnostics!.largeAtomMoves).toBeUndefined();
    const { largeAtomMoves: _moves, ...diagnostics } = withReading.diagnostics!;
    expect({ ...withReading, diagnostics }).toEqual(without);
    expect(Object.is(withReading.parameters.O1_x, without.parameters.O1_x)).toBe(true);
  });

  it("is absent from a fit whose atoms move little", () => {
    const { problem } = farStart(0.298);
    const result = refine(problem, { maxIterations: 30 });
    expect(result.parameters.O1_x).toBeCloseTo(0.3, 2);
    expect(result.diagnostics).toBeDefined();
    expect("largeAtomMoves" in result.diagnostics!).toBe(false);
  });

  it("stays on the result of a staged refinement when a later stage ends it", () => {
    const { parameters, bindings, model } = farStart(0.12);
    const data = dataset(1.02);
    const rows = parameters.map((p) => ({ ...p, fixed: false }));
    const out = refineStaged(rows, (ps) => buildSingleCrystalRefinementProblem(model, data, ps, bindings), [
      { name: "positions", select: (p) => p.kind === "atomX" },
      { name: "scale", select: (p) => p.kind === "scale" },
    ], { maxIterations: 30 });
    expect(out.stages.map((s) => s.rejected)).toEqual([undefined, undefined]);
    const first = out.stages[0]!.result.diagnostics!.largeAtomMoves!;
    expect(first.length).toBeGreaterThan(0);
    // The last stage starts where the first ended: its own cycles move the atom little.
    expect(out.stages[1]!.result.diagnostics!.largeAtomMoves).toBeUndefined();
    expect(out.final!.diagnostics!.largeAtomMoves).toEqual(first.map((m) => ({ ...m, stage: "positions" })));
    expect(out.final!.parameters).toEqual(out.stages[1]!.result.parameters);
  });
});

describe("the reading a problem carries", () => {
  it("is offered only where a row places atoms", () => {
    const model = structure(CUBIC, [["Fe1", 0, 0, 0], ["O1", 0.3, 0, 0]]);
    const scale: RefinementParameter = { id: "scale", label: "scale", kind: "scale", value: 1, initialValue: 1, fixed: false };
    const x: RefinementParameter = { id: "O1_x", label: "O1 x", kind: "atomX", value: 0.3, initialValue: 0.3, fixed: false };
    const scaleBinding: ParameterBinding = { parameterId: "scale", kind: "scale", targetId: "s" };
    const xBinding: ParameterBinding = { parameterId: "O1_x", kind: "atomX", targetId: "s", targetKey: "O1" };
    expect(atomMoveProbe([{ structure: model, bindings: [scaleBinding] }], [scale])).toBeUndefined();
    expect(atomMoveProbe([{ structure: model, bindings: [scaleBinding, xBinding] }], [scale, x])).toBeDefined();
  });

  it("returns a move only above the limit, and names the phase when there are several", () => {
    const a = structure(CUBIC, [["O1", 0.3, 0, 0]]);
    const b = { ...structure(CUBIC, [["O1", 0.1, 0, 0]]), id: "b", name: "second" };
    const rows: RefinementParameter[] = [
      { id: "a_x", label: "O1 x", kind: "atomX", value: 0.3, initialValue: 0.3, fixed: false },
      { id: "b_x", label: "O1 x", kind: "atomX", value: 0.1, initialValue: 0.1, fixed: false },
    ];
    const probe = atomMoveProbe([
      { structure: a, bindings: [{ parameterId: "a_x", kind: "atomX", targetId: "s", targetKey: "O1" }] },
      { structure: b, bindings: [{ parameterId: "b_x", kind: "atomX", targetId: "b", targetKey: "O1" }] },
    ], rows)!;
    const at = (ax: number, bx: number): Record<string, number> => ({ a_x: ax, b_x: bx });
    expect(probe(at(0.3, 0.1), at(0.3 + (ATOM_MOVE_WARNING - 0.01) / 10, 0.1))).toBeUndefined();
    const moved = probe(at(0.3, 0.1), at(0.31, 0.1 + (ATOM_MOVE_WARNING + 0.3) / 10))!;
    expect(moved).toEqual({ atom: "O1", distance: expect.closeTo(ATOM_MOVE_WARNING + 0.3, 10), phase: "second" });
    // A mode amplitude moves every atom it is bound to: positionShift, along its axis.
    const mode = atomMoveProbe([{ structure: a, bindings: [{ parameterId: "m", kind: "positionShift", targetId: "s", targetKey: "O1", axis: [0, 0.1, 0] }] }], [
      { id: "m", label: "mode", kind: "positionShift", value: 0, initialValue: 0, fixed: false },
    ])!;
    expect(mode({ m: 0 }, { m: 1.2 })).toEqual({ atom: "O1", distance: expect.closeTo(1.2, 10) });
    // A step of thousands of Å is read by where it lands: here 3.7 Å from the nearest image of the start.
    expect(mode({ m: 0 }, { m: 72036.3 })!.distance).toBeCloseTo(3.7, 6);
  });
});
