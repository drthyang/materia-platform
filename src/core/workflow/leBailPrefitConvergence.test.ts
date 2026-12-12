import { describe, it, expect, vi } from "vitest";
import type { RefinementResult } from "@/core/refinement/types";

// Every Le Bail stage's outcome: the problem carries the fit's own background row.
// The engine records one history entry per iteration, from 1 (no initial entry).
const stages: { status: RefinementResult["status"]; iterations: number; second: boolean }[] = [];
vi.mock("@/core/refinement/engine", async (original) => {
  const engine = await original<typeof import("@/core/refinement/engine")>();
  return {
    ...engine,
    refine: (...args: Parameters<typeof engine.refine>) => {
      const result = engine.refine(...args);
      const ids = args[0].parameters.filter((p) => !p.fixed).map((p) => p.id);
      if (ids.includes("__leBail_bkg")) stages.push({ status: result.status, iterations: result.history.length, second: ids.includes("__leBail_zero") });
      return result;
    },
  };
});

const { check_cell_symmetry } = await import("@/mcp/tools");
const { powderPage, mn3gaSession, mn3gaWrongWavelengthSession } = await import("@/agent/evals/pages");

describe("the cell check's Le Bail fit does not exhaust its iteration cap (THY-127)", () => {
  it.each([
    ["Mn₃Ga, constant wavelength", mn3gaSession],
    ["Mn₃Ga loaded at a wrong wavelength", mn3gaWrongWavelengthSession],
  ])("%s: every stage ends converged, or stalled with no step lowering χ², before the cap", (_name, session) => {
    stages.length = 0;
    const s = powderPage(session()).state();
    check_cell_symmetry({ structure: s.structure, pattern: s.pattern, ...(s.instrument ? { instrument: s.instrument } : {}) });
    expect(stages.some((st) => st.second)).toBe(true); // the zero and asymmetry stage ran
    for (const st of stages) expect(["converged", "stalled"]).toContain(st.status);
  });

  it("the wrong-wavelength stages needed more than the old cap of 12", () => {
    stages.length = 0;
    const s = powderPage(mn3gaWrongWavelengthSession()).state();
    check_cell_symmetry({ structure: s.structure, pattern: s.pattern, ...(s.instrument ? { instrument: s.instrument } : {}) });
    expect(Math.max(...stages.map((st) => st.iterations))).toBeGreaterThan(12);
  });
});
