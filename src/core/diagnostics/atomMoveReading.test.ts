import { describe, expect, it } from "vitest";
import type { LargeAtomMove, RefinementParameter, RefinementResult } from "@/core/refinement/types";
import { ATOM_MOVE_ADVICE, ATOM_MOVE_DETAIL, atomMoveReading } from "@/core/diagnostics/atomMoveReading";
import { ATOM_MOVE_WARNING } from "@/core/diagnostics/thresholds";
import { assessRefinement } from "@/core/diagnostics/assessment";
import { findingChecks } from "@/agent/reportChecks";
import { pdfCaveats, singleCrystalCaveats } from "@/core/export/reportResult";

/**
 * THY-128: the warning for a cycle that moved an atom far, as every surface
 * words it (the page's result, the Agent's refine output, assess_refinement,
 * the reports). The strings are model-visible: each is pinned here in full.
 */

function resultWith(moves: readonly LargeAtomMove[] | undefined): RefinementResult {
  return {
    status: "converged",
    parameters: { scale: 1, O1_x: 0.3 },
    esd: { O1_x: 0.001 },
    agreement: { rFactor: 0.03, rWeighted: 0.04, rExpected: 0.03, goodnessOfFit: 1.3 },
    history: [1, 2, 3].map((iteration) => ({ iteration, chiSquared: 10 / iteration, agreement: { rFactor: 0.03, rWeighted: 0.04 } })),
    diagnostics: {
      svdZeroCount: 0, singularParameterIds: [], conditionNumber: 10, highCorrelations: [], maxLambda: 1e-3, atBounds: [], maxShiftOverEsd: 0.01,
      ...(moves ? { largeAtomMoves: moves } : {}),
    },
    message: "converged after 3 iteration(s)",
  };
}

const PARAMETERS: RefinementParameter[] = [
  { id: "scale", label: "scale", kind: "scale", value: 1, initialValue: 1, fixed: true },
  { id: "O1_x", label: "O1 x", kind: "atomX", value: 0.3, initialValue: 0.12, fixed: false },
];

describe("the warning's words", () => {
  it("says nothing for a fit with no far move", () => {
    expect(atomMoveReading(resultWith(undefined))).toBeUndefined();
    expect(atomMoveReading(null)).toBeUndefined();
  });

  it("is one line: the atom, the distance, the cycle", () => {
    const one = atomMoveReading(resultWith([{ cycle: 1, atom: "O1", distance: 2.4132 }]))!;
    expect(one.summary).toBe(`O1 moved 2.41 Å in cycle 1: more than ${ATOM_MOVE_WARNING} Å in one cycle.`);
    expect(one.detail).toBe(ATOM_MOVE_DETAIL);
    expect(one.cycles).toBe(1);
  });

  it("names the largest of several cycles, the phase and the stage", () => {
    const several = atomMoveReading(resultWith([
      { cycle: 1, atom: "O1", distance: 0.8 },
      { cycle: 2, atom: "Ti1", distance: 3.127, phase: "SrTiO3", stage: "positions" },
      { cycle: 4, atom: "O2", distance: 0.61 },
    ]))!;
    expect(several.summary).toBe(`Ti1 (SrTiO3) moved 3.13 Å in cycle 2 of stage positions, the largest of 3 cycles that each moved an atom more than ${ATOM_MOVE_WARNING} Å.`);
    expect(several.largest.atom).toBe("Ti1");
  });

  it("has the account and the Agent's sentence as written", () => {
    expect(ATOM_MOVE_DETAIL).toBe(
      "A cycle normally moves an atom by a small fraction of a bond length. A move this large means the step left the neighbourhood the fit started in: a start far from the minimum, or a row with no size of its own to limit its first step (a mode amplitude at 0). The warning changes no number of the fit. Check the refined positions and distances before using them; if they are wrong, go back to the values before this refinement and free fewer position rows at a time. The move is the distance between the atom's positions before and after the cycle, lattice translations removed; in a Prefit or an Escape restart, a cycle is measured from that restart's own start.",
    );
    expect(ATOM_MOVE_ADVICE).toBe(
      "A step this large usually left the neighbourhood the fit started in: check the refined positions and distances before going on. The warning changes no number of the fit.",
    );
  });
});

describe("the warning in the assessment and the reports", () => {
  const moved = resultWith([{ cycle: 1, atom: "O1", distance: 2.4132 }]);
  const summary = `O1 moved 2.41 Å in cycle 1: more than ${ATOM_MOVE_WARNING} Å in one cycle.`;

  it("is a warning among assess_refinement's findings, with its numbers", () => {
    const a = assessRefinement({ result: moved, parameters: PARAMETERS, observationCount: 200 });
    const f = a.findings.filter((x) => x.category === "atom-move");
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ severity: "warning", summary, detail: ATOM_MOVE_DETAIL, evidence: { atom: "O1", distance: 2.4132, cycle: 1, cycles: 1, limit: ATOM_MOVE_WARNING } });
    // Without a far move the assessment is the one it was.
    const calm = assessRefinement({ result: resultWith(undefined), parameters: PARAMETERS, observationCount: 200 });
    expect(calm.findings.some((x) => x.category === "atom-move")).toBe(false);
    expect(a.findings.filter((x) => x.category !== "atom-move")).toEqual(calm.findings);
  });

  it("is a row of the Agent's report checks", () => {
    const a = assessRefinement({ result: moved, parameters: PARAMETERS, observationCount: 200 });
    expect(findingChecks(a)).toContainEqual({ name: "Atom moves", status: "warn", detail: summary });
  });

  it("is a caveat of the page's report", () => {
    const assessment = assessRefinement({ result: moved, parameters: PARAMETERS, observationCount: 200, mode: "pdf" });
    const pdf = pdfCaveats({ assessment, result: moved, parameters: PARAMETERS } as unknown as Parameters<typeof pdfCaveats>[0]);
    expect(pdf).toContainEqual({ tone: "warn", label: "Atom move", text: summary.replace(/\.$/, ""), detail: ATOM_MOVE_DETAIL });
    expect(pdf.filter((c) => /moved/.test(c.text))).toHaveLength(1);
    const sc = singleCrystalCaveats({ verdict: { checks: [] }, result: moved, parameters: PARAMETERS } as unknown as Parameters<typeof singleCrystalCaveats>[0]);
    expect(sc).toContainEqual({ tone: "warn", label: "Atom move", text: summary.replace(/\.$/, ""), detail: ATOM_MOVE_DETAIL });
    // A result that no longer describes the values on screen states nothing of its cycles.
    const stale = singleCrystalCaveats({ verdict: { checks: [] }, result: moved, parameters: PARAMETERS } as unknown as Parameters<typeof singleCrystalCaveats>[0], true);
    expect(stale.some((c) => c.label === "Atom move")).toBe(false);
  });
});
