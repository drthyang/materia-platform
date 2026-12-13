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
    expect(res.stages).toEqual([
      { name: "cell", status: "maxIterations", iterations: 0 },
      { name: "zero shift and asymmetry", status: "maxIterations", iterations: 0 },
    ]);
    expect(leBailUnfinished(res.stages)).toBe("stopped at the cap (cell; zero shift and asymmetry)");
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
  });

  it("words: stalled and stopped at the cap, each with its stages", () => {
    expect(leBailUnfinished([
      { name: "cell", status: "stalled", iterations: 7 },
      { name: "zero shift and asymmetry", status: "maxIterations", iterations: 50 },
    ])).toBe("stalled (cell), stopped at the cap (zero shift and asymmetry)");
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
    expect(capped.leBail.unfinished).toBe("stopped at the cap (cell; zero shift and asymmetry)");
    expect(capped.passed).toBe(capped.everyPeakIndexes && capped.absencesConsistent);
    expect(read(capped)).toMatch(/ The Le Bail fit stopped at the cap \(cell; zero shift and asymmetry\): its cell and Rwp are those of a fit that did not converge\.$/);
    expect(cellCheckSummary({ passed: true, leBail: { Rwp: 12.3, unfinished: capped.leBail.unfinished! }, cellValues: {} }, [])).toBe(
      "every peak indexes; no absence flagged; the Le Bail fit (every intensity free) reached Rwp 12.30 %, and stopped at the cap (cell; zero shift and asymmetry)");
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
    expect(read(stalled)).toMatch(/ The Le Bail fit stalled \(cell\): its cell and Rwp are those of a fit that did not converge\.$/);
  });
});
