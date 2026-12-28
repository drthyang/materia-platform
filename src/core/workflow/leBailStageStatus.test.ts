import { describe, it, expect } from "vitest";
import type { StructureModel } from "@/core/crystal/types";
import type { PowderPattern } from "@/core/diffraction/types";
import type { ParameterBinding, RefinementParameter } from "@/core/refinement/types";
import { parseSymmetryOperation } from "@/core/crystal/symmetry";
import { generateReflections } from "@/core/diffraction/reflections";
import { gaussian } from "@/core/diffraction/profile";
import { LeBailStopped, leBailCellPrefit, leBailUnfinished } from "@/core/workflow/leBailPrefit";
import { checkCellSymmetry } from "@/core/workflow/cellSymmetryCheck";
import { cellCheckReading } from "@/core/diagnostics/cellReading";
import { cellCheckSummary } from "@/agent/executorRecord";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { check_cell_symmetry, parse_instrument, parse_powder_data, parse_structure } from "@/mcp/tools";

// The synthetic P1 fixture of leBailPrefit.test.ts (THY-131: the #255 review's case).
const WL = 1.54;
const twoTheta = (d: number): number => (2 * Math.asin(WL / (2 * d)) * 180) / Math.PI;
const TRUTH = { a: 5.0, b: 6.0, c: 7.0, alpha: 90, beta: 90, gamma: 90 };
const spaceGroup = { operations: [parseSymmetryOperation("x,y,z")] };
const structure = (a: number): StructureModel => ({
  id: "s", name: "orthoP1", cell: { ...TRUTH, a }, spaceGroup,
  sites: [{ label: "A", element: "Fe", position: [0, 0, 0], occupancy: 1, adp: { kind: "isotropic", bIso: 0.5 } }],
});
const FWHM = 0.5;
const grid = Array.from({ length: 500 }, (_, i) => 12 + (i * 58) / 500);
const centers = generateReflections(TRUTH, spaceGroup, 1.3, 9).map((r) => twoTheta(r.d)).filter((t) => Number.isFinite(t));
const pattern: PowderPattern = {
  id: "p", name: "p", xUnit: "twoTheta", radiation: { kind: "xray", wavelength: WL }, wavelength: WL,
  points: grid.map((x) => ({ x, yObs: centers.reduce((s, c) => s + gaussian(x, c, FWHM), 0) })),
};
const binding: ParameterBinding = { parameterId: "cell_a", kind: "cellLength", targetId: "s", targetKey: "a" };
const cellA = (value: number): RefinementParameter => ({ id: "cell_a", label: "a", kind: "cellLength", value, initialValue: value, min: 4.7, max: 5.3, fixed: false });

describe("the Le Bail cell fit reports how each stage ended (THY-131)", () => {
  it("a cap of 0 iterations: every stage is named and reads maxIterations", () => {
    const res = leBailCellPrefit(structure(5.1), pattern, [cellA(5.1)], [binding], { shape: "gaussian", fwhm0: FWHM, maxIterations: 0 });
    expect(res.cellValues["cell_a"]).toBe(5.1); // nothing moved
    // Nothing moved, so the zero-and-asymmetry stage cannot lower Rwp: the cell stage is the one kept.
    expect(res.stages).toEqual([
      { name: "cell", status: "maxIterations", iterations: 0, kept: true },
      { name: "zero shift and asymmetry", status: "maxIterations", iterations: 0 },
    ]);
    expect(leBailUnfinished(res.stages)).toBe("stopped at the cap (cell)");
  });

  it("a fit that settles: the stages carry the engine's own status and iteration count", () => {
    const res = leBailCellPrefit(structure(5.1), pattern, [cellA(5.1)], [binding], { shape: "gaussian", fwhm0: FWHM });
    expect(res.stages.map((s) => s.name)).toEqual(["cell", "zero shift and asymmetry"]);
    for (const s of res.stages) {
      expect(s.status).toBe("converged");
      expect(s.iterations).toBeGreaterThan(0);
    }
    expect(leBailUnfinished(res.stages)).toBeNull();
  });

  it("no free cell row: no stage ran", () => {
    const res = leBailCellPrefit(structure(5.1), pattern, [{ ...cellA(5.1), fixed: true }], [binding], { shape: "gaussian" });
    expect(res.refined).toBe(false);
    expect(res.stages).toEqual([]);
  });

  it("the ladder's windows and its final fit are named", () => {
    // A cap of 2 from a = 5.25: the direct fit is left unsettled, and the ladder's result is the one kept.
    const res = leBailCellPrefit(structure(5.25), pattern, [cellA(5.25)], [binding], { shape: "gaussian", fwhm0: FWHM, maxIterations: 2, lowAngleFirst: true });
    expect(res.stages.map((s) => s.name)).toEqual([
      "window 1 (to 21.1°): cell", "window 1 (to 21.1°): zero shift and asymmetry",
      "window 2 (to 38.5°): cell", "window 2 (to 38.5°): zero shift and asymmetry",
      "whole pattern: cell", "whole pattern: zero shift and asymmetry",
    ]);
    expect(res.stages.every((s) => s.status === "maxIterations" && s.iterations === 2)).toBe(true);
    // Only the whole-pattern fit's values are returned: one stage is kept, and it is one of those.
    const kept = res.stages.filter((s) => s.kept);
    expect(kept).toHaveLength(1);
    expect(kept[0]!.name.startsWith("whole pattern: ")).toBe(true);
  });

  it("words: the KEPT stage's status only, since only its values are returned", () => {
    // Kept stage capped, a discarded one stalled: the words speak for the kept stage.
    expect(leBailUnfinished([
      { name: "cell", status: "stalled", iterations: 7 },
      { name: "zero shift and asymmetry", status: "maxIterations", iterations: 50, kept: true },
    ])).toBe("stopped at the cap (zero shift and asymmetry)");
    // The reverse: the kept cell stage converged, the discarded zero-and-asymmetry stage stalled.
    expect(leBailUnfinished([
      { name: "cell", status: "converged", iterations: 9, kept: true },
      { name: "zero shift and asymmetry", status: "stalled", iterations: 5 },
    ])).toBeNull();
    // No stage ran, or none is marked kept: nothing to say.
    expect(leBailUnfinished([])).toBeNull();
    expect(leBailUnfinished([{ name: "cell", status: "stalled", iterations: 3 }])).toBeNull();
  });

  it("shouldStop ends the fit between evaluations with LeBailStopped, and no result", () => {
    let calls = 0;
    expect(() => leBailCellPrefit(structure(5.1), pattern, [cellA(5.1)], [binding], { shape: "gaussian", fwhm0: FWHM, shouldStop: () => ++calls > 5 })).toThrow(LeBailStopped);
    expect(calls).toBe(6); // stopped at the first evaluation after the signal, not at the end of the stage
  });
});

describe("the cell check shows a Le Bail stage that did not converge (THY-131)", () => {
  const run = (maxIterations?: number) => checkCellSymmetry(structure(5.02), pattern, [cellA(5.02)], [binding], { shape: "gaussian", dMin: 1.3, ...(maxIterations !== undefined ? { maxIterations } : {}) });
  const read = (c: ReturnType<typeof run>): string => cellCheckReading(c, { loaded: structure(5.02).cell, unit: "twoTheta", scale: null });

  it("capped: the stages are on the result, the reading and the record's line say so; passed is untouched", () => {
    const capped = run(0);
    expect(capped.leBail.stages.map((s) => s.status)).toEqual(["maxIterations", "maxIterations"]);
    const kept = capped.leBail.stages.filter((s) => s.kept);
    expect(kept).toHaveLength(1);
    expect(capped.leBail.unfinished).toBe(`stopped at the cap (${kept[0]!.name})`);
    expect(capped.passed).toBe(capped.everyPeakIndexes && capped.absencesConsistent);
    expect(read(capped)).toContain(` The Le Bail fit stopped at the cap (${kept[0]!.name}): its cell and Rwp are those of a fit that did not converge.`);
    expect(read(capped)).not.toContain("Refine again from this cell");
    expect(cellCheckSummary({ passed: true, leBail: { Rwp: 12.3, unfinished: capped.leBail.unfinished! }, cellValues: {} }, [])).toBe(
      `every peak indexes; no absence flagged; the Le Bail fit (every intensity free) reached Rwp 12.30 %, and stopped at the cap (${kept[0]!.name})`);
  });

  it("converged: no status word anywhere, and the reading is as before", () => {
    const ok = run();
    expect(ok.leBail.stages.every((s) => s.status === "converged")).toBe(true);
    expect(ok.leBail.unfinished).toBeUndefined();
    expect(read(ok)).not.toMatch(/stalled|the cap/);
    expect(cellCheckSummary({ passed: true, leBail: { Rwp: 1 }, cellValues: {} }, [])).toBe("every peak indexes; no absence flagged; the Le Bail fit (every intensity free) reached Rwp 1.00 %");
  });

  it("stalled reads stalled", () => {
    const ok = run();
    const stalled = { ...ok, leBail: { ...ok.leBail, unfinished: "stalled (cell)" } };
    expect(read(stalled)).toMatch(/ The Le Bail fit stalled \(cell\): its cell and Rwp are those of a fit that did not converge\. Refine again from this cell\.$/);
    // The record's line carries the same action; a capped fit's does not.
    expect(cellCheckSummary({ passed: true, leBail: { Rwp: 2, unfinished: "stalled (cell)" }, cellValues: {} }, [])).toBe(
      "every peak indexes; no absence flagged; the Le Bail fit (every intensity free) reached Rwp 2.00 %, and stalled (cell): refine again from this cell");
  });
});

describe("a real stall speaks for the returned cell only when the kept stage stalled (THY-131 review)", () => {
  // Mn₃Ga 30 K (the published Example 3 files), the loaded cell perturbed: the engine's own statuses, not injected ones.
  const read = (f: string): string => readFileSync(resolve(__dirname, "../../../examples/mcp", f), "utf8");
  const instrument = parse_instrument({ text: read("mn3ga_30k.instprm") });
  const pattern = parse_powder_data({ text: read("mn3ga_30k_sim.xye"), filename: "mn3ga_30k_sim.xye", instrument }).pattern;
  const base = parse_structure({ cif: read("mn3ga_30k_nuclear.cif") }).structure;
  const check = (fc: number) => check_cell_symmetry({ structure: { ...base, cell: { ...base.cell, c: base.cell.c * fc } }, pattern, instrument });

  it("c × 1.0053: the cell stage stalls, the kept zero-and-asymmetry stage converges, so nothing is said", () => {
    // Both statuses stay under rounding-size changes of the start and of the data; at c × 1.006 they do not.
    const c = check(1.0053);
    expect(c.leBail.stages.map((s) => `${s.name}:${s.status}${s.kept ? "*" : ""}`)).toEqual(["cell:stalled", "zero shift and asymmetry:converged*"]);
    expect(c.leBail.unfinished).toBeUndefined();
    expect(c.reading).not.toMatch(/did not converge|stalled|the cap/);
  }, 60_000);

  it("the kept zero-and-asymmetry stage itself stalls, so the reading says so", () => {
    // P1 cell, truth a = 5 Å, started at 5.02 Å. The data end at 57.20°, 0.1° below the strong 310 line at 57.305°, whose
    // flank they hold. The Le Bail list ends with the data, so 310 enters it only when a is too long: the best fit lies on
    // that jump, and no step goes down. The kept stage stalls so in nearly every run with the start, the data's ends or
    // their last digits changed a little, but not in all (rounding, which differs between platforms), so three neighbouring
    // ends are fitted: the engine must stall in one at least, and in each the words must follow the kept stage's status.
    // The cell stage before it, whose values are not returned, ends stalled or converged by rounding: not asserted.
    const lines = generateReflections(TRUTH, spaceGroup, 1.0, 9).map((r) => ({ at: twoTheta(r.d), height: r.h === 3 && Math.abs(r.k) === 1 && r.l === 0 ? 2000 : 100 }));
    const points = Array.from({ length: 4522 }, (_, i) => 12 + i * 0.01).map((x) => ({ x, yObs: 1 + lines.reduce((s, l) => s + l.height * gaussian(x, l.at, FWHM), 0) }));
    let stalls = 0;
    for (const n of [4520, 4521, 4522]) {
      const c = checkCellSymmetry(structure(5.02), { ...pattern, points: points.slice(0, n) }, [cellA(5.02)], [binding], { shape: "gaussian", dMin: 1.0 });
      const reading = cellCheckReading(c, { loaded: structure(5.02).cell, unit: "twoTheta", scale: null });
      expect(c.leBail.stages.map((s) => `${s.name}${s.kept ? "*" : ""}`)).toEqual(["cell", "zero shift and asymmetry*"]);
      if (c.leBail.stages[1]!.status === "stalled") {
        stalls++;
        expect(c.leBail.unfinished).toBe("stalled (zero shift and asymmetry)");
        expect(reading).toContain("The Le Bail fit stalled (zero shift and asymmetry): its cell and Rwp are those of a fit that did not converge. Refine again from this cell.");
      } else {
        expect(c.leBail.stages[1]!.status).toBe("converged");
        expect(c.leBail.unfinished).toBeUndefined();
        expect(reading).not.toMatch(/did not converge|stalled|the cap/);
      }
    }
    expect(stalls).toBeGreaterThanOrEqual(1);
  }, 60_000);
});
