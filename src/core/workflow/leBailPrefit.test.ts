import { describe, it, expect } from "vitest";
import type { StructureModel } from "@/core/crystal/types";
import type { PowderPattern } from "@/core/diffraction/types";
import type { ParameterBinding, RefinementParameter } from "@/core/refinement/types";
import { parseSymmetryOperation } from "@/core/crystal/symmetry";
import { generateReflections } from "@/core/diffraction/reflections";
import { gaussian } from "@/core/diffraction/profile";
import { leBailCellPrefit } from "@/core/workflow/leBailPrefit";
import { powderPointWeights } from "@/core/workflow/powder";
import { parse_structure, simulate_pattern } from "@/mcp/tools";

const WL = 1.54;
const twoTheta = (d: number): number => (2 * Math.asin(WL / (2 * d)) * 180) / Math.PI;

// Orthorhombic P1 truth cell — the pattern is generated from its peak positions.
const TRUTH = { a: 5.0, b: 6.0, c: 7.0, alpha: 90, beta: 90, gamma: 90 };
const spaceGroup = { operations: [parseSymmetryOperation("x,y,z")] };

function structureWith(a: number): StructureModel {
  return {
    id: "s", name: "orthoP1",
    cell: { ...TRUTH, a },
    spaceGroup,
    sites: [{ label: "A", element: "Fe", position: [0, 0, 0], occupancy: 1, adp: { kind: "isotropic", bIso: 0.5 } }],
  };
}

// Synthetic pattern: unit-intensity Gaussians at every reflection of the truth
// cell — exactly what a Le Bail free-intensity fit reconstructs, so χ² is zero
// only when the refined cell reproduces those peak positions.
const FWHM = 0.5;
const grid = Array.from({ length: 500 }, (_, i) => 12 + (i * 58) / 500); // 12–70° 2θ
const refls = generateReflections(TRUTH, spaceGroup, 1.3, 9);
const centers = refls.map((r) => twoTheta(r.d)).filter((t) => Number.isFinite(t));
const pattern: PowderPattern = {
  id: "p", name: "p", xUnit: "twoTheta", radiation: { kind: "xray", wavelength: WL }, wavelength: WL,
  points: grid.map((x) => ({ x, yObs: centers.reduce((s, c) => s + gaussian(x, c, FWHM), 0) })),
};

const cellBinding: ParameterBinding = { parameterId: "cell_a", kind: "cellLength", targetId: "s", targetKey: "a" };

describe("leBailCellPrefit", () => {
  it("recovers the unit cell from peak positions with no structural model", () => {
    // Start 2% off (a = 5.1): peaks are misplaced but still overlap the truth,
    // so the free-intensity fit can walk the cell back to a = 5.0.
    const cellParam: RefinementParameter = {
      id: "cell_a", label: "a", kind: "cellLength", value: 5.1, initialValue: 5.1, min: 4.7, max: 5.3, fixed: false,
    };
    const res = leBailCellPrefit(structureWith(5.1), pattern, [cellParam], [cellBinding], {
      shape: "gaussian", fwhm0: FWHM, maxIterations: 25,
    });
    expect(res.refined).toBe(true);
    expect(res.cellValues["cell_a"]).toBeCloseTo(5.0, 2);
    expect(res.cell.a).toBeCloseTo(5.0, 2);
    expect(res.cell.b).toBe(6.0); // untouched dimensions preserved
    // The free-intensity fit at the recovered cell is essentially perfect.
    expect(res.rWeighted).toBeLessThan(0.05);
  });

  it("leaves out the points a refinement leaves out: a −3 mask and padding give the fit of the file without them", () => {
    // Counts: 1000 per peak area on a background of 40, σ = √y; no errors in the file.
    const counts = pattern.points.map((p) => ({ x: p.x, yObs: Math.round(40 + 1000 * p.yObs) }));
    const step = grid[1]! - grid[0]!;
    const before = Array.from({ length: 60 }, (_, i) => ({ x: grid[0]! + (i - 60) * step, yObs: -3 }));
    const after = Array.from({ length: 30 }, (_, i) => ({ x: grid[499]! + (i + 1) * step, yObs: 0 }));
    const cellParam: RefinementParameter = {
      id: "cell_a", label: "a", kind: "cellLength", value: 5.05, initialValue: 5.05, min: 4.7, max: 5.3, fixed: false,
    };
    const fit = (points: PowderPattern["points"]) => leBailCellPrefit(structureWith(5.05), { ...pattern, points }, [cellParam], [cellBinding], { shape: "gaussian", fwhm0: FWHM, maxIterations: 25 });
    const clean = fit(counts);
    const padded = fit([...before, ...counts, ...after]);
    expect(padded.cellValues).toEqual(clean.cellValues);
    expect(padded.rWeighted).toBe(clean.rWeighted);
    expect(clean.cellValues["cell_a"]).toBeCloseTo(5.0, 2);
    // The background curve is on the caller's points: the fit's own on the counted ones, its end values beyond.
    expect(padded.backgroundCurve).toHaveLength(590);
    expect(padded.backgroundCurve.slice(60, 560)).toEqual(clean.backgroundCurve);
    expect(padded.backgroundCurve[0]).toBe(clean.backgroundCurve[0]);
    expect(padded.backgroundCurve[589]).toBe(clean.backgroundCurve[499]);
  });

  it("refuses a pattern with no point to fit, where the refinement counts none either", () => {
    const cellParam: RefinementParameter = { id: "cell_a", label: "a", kind: "cellLength", value: 5.05, initialValue: 5.05, min: 4.7, max: 5.3, fixed: false };
    const fit = (points: PowderPattern["points"], fitRange?: { min: number; max: number }) => leBailCellPrefit(structureWith(5.05), { ...pattern, points }, [cellParam], [cellBinding], { shape: "gaussian", fwhm0: FWHM, ...(fitRange ? { fitRange } : {}) });
    const empty = grid.slice(0, 50).map((x) => ({ x, yObs: 0, sigma: 0 }));
    expect(powderPointWeights({ ...pattern, points: empty }).every((w) => w === 0)).toBe(true);
    expect(() => fit(empty)).toThrow("no data to fit: every point is left out (masks, padding, or zeros in data that are not raw counts)");
    expect(() => fit(pattern.points, { min: 100, max: 110 })).toThrow(/^no data to fit: every point in the fit range is left out/);
    expect(() => fit([])).toThrow("no data to fit: the pattern has no points");
  });

  it("takes a cropped pattern as it is where the caller selected its points on the whole of it", () => {
    // Five zeros between 1 and 40 counts are counts; at the start of the cropped pattern they would be judged padding.
    const x = Array.from({ length: 200 }, (_, i) => 20 + 0.05 * i);
    const whole = x.map((xi, i) => ({ x: xi, yObs: i < 40 ? 1 : i < 45 ? 0 : Math.round(40 + 200 * centers.reduce((s, c) => s + gaussian(xi, c, FWHM), 0)) }));
    const crop = whole.slice(40);
    const cellParam: RefinementParameter = { id: "cell_a", label: "a", kind: "cellLength", value: 5.02, initialValue: 5.02, min: 4.7, max: 5.3, fixed: false };
    const fit = (selected: boolean) => leBailCellPrefit(structureWith(5.02), { ...pattern, points: crop }, [cellParam], [cellBinding], { shape: "gaussian", fwhm0: FWHM, maxIterations: 5, ...(selected ? { selected } : {}) });
    expect(powderPointWeights({ ...pattern, points: whole }, { min: crop[0]!.x }).filter((w) => w > 0)).toHaveLength(160);
    const without = leBailCellPrefit(structureWith(5.02), { ...pattern, points: crop.slice(5) }, [cellParam], [cellBinding], { shape: "gaussian", fwhm0: FWHM, maxIterations: 5 });
    expect(fit(false).rWeighted).toBe(without.rWeighted);
    expect(fit(true).rWeighted).not.toBe(without.rWeighted);
  });

  it("weighs a tiny value of a cropped pattern as the whole pattern's fit does", () => {
    // Twenty ones and 1e-8 inside the crop, 20 outside: the weight of the tiny point is 1/y in both.
    const y = [...new Array<number>(20).fill(1), 1e-8, ...new Array<number>(10).fill(20)];
    const whole = { ...pattern, points: y.map((yObs, i) => ({ x: 20 + 0.05 * i, yObs })) };
    const cellParam: RefinementParameter = { id: "cell_a", label: "a", kind: "cellLength", value: 5, initialValue: 5, min: 4.7, max: 5.3, fixed: false };
    const crop = whole.points.slice(0, 21);
    const fit = (points: PowderPattern["points"]) => leBailCellPrefit(structureWith(5), { ...whole, points }, [cellParam], [cellBinding], { shape: "gaussian", fwhm0: FWHM, maxIterations: 3, selected: true }).rWeighted;
    const w = powderPointWeights(whole);
    expect(w[20]).toBeCloseTo(1e8, 4);
    // The crop fitted with the whole pattern's weights written out as errors, and with weight 1 for the tiny point.
    expect(fit(crop)).toBeCloseTo(fit(crop.map((p, i) => ({ ...p, sigma: 1 / Math.sqrt(w[i]!) }))), 9);
    expect(fit(crop)).not.toBeCloseTo(fit(crop.map((p) => ({ ...p, sigma: 1 }))), 3);
  });

  it("recovers a TOF unit cell using the diffractometer calibration", () => {
    // TOF = difC·d (difA = difB = Zero = 0). A cubic cell gives a few well-
    // separated peaks; counts + Poisson σ keep the fit well-conditioned.
    const difC = 3000; // µs/Å
    const tof = { difC, difA: 0, difB: 0, zero: 0 };
    const structureTof = (a: number): StructureModel => ({
      id: "s", name: "tof", cell: { a, b: a, c: a, alpha: 90, beta: 90, gamma: 90 }, spaceGroup,
      sites: [{ label: "A", element: "Fe", position: [0, 0, 0], occupancy: 1, adp: { kind: "isotropic", bIso: 0.5 } }],
    });
    const cubicBindings: ParameterBinding[] = (["a", "b", "c"] as const).map((k) => ({
      parameterId: "cell_a", kind: "cellLength", targetId: "s", targetKey: k,
    }));
    const tofRefls = generateReflections({ a: 5, b: 5, c: 5, alpha: 90, beta: 90, gamma: 90 }, spaceGroup, 2, 6);
    const tofCenters = tofRefls.map((r) => difC * r.d);
    const fwhmTof = 30; // µs
    const gridTof = Array.from({ length: 700 }, (_, i) => 5500 + (i * 13000) / 700);
    const patternTof: PowderPattern = {
      id: "ptof", name: "tof", xUnit: "tof", radiation: { kind: "neutron-tof" },
      points: gridTof.map((x) => {
        const y = 1000 * tofCenters.reduce((s, c) => s + gaussian(x, c, fwhmTof), 0) + 5;
        return { x, yObs: y, sigma: Math.sqrt(y) };
      }),
    };
    const start = 5.01; // ~1 FWHM shift on the leading reflection
    const cellParam: RefinementParameter = {
      id: "cell_a", label: "a", kind: "cellLength", value: start, initialValue: start, min: 4.8, max: 5.2, fixed: false,
    };
    const res = leBailCellPrefit(structureTof(start), patternTof, [cellParam], cubicBindings, {
      fwhm0: fwhmTof, maxIterations: 30, tof,
    });
    expect(res.refined).toBe(true);
    expect(res.cellValues["cell_a"]).toBeCloseTo(5.0, 2);
    expect(res.rWeighted).toBeLessThan(0.05);

    // Without the calibration the same fit is degenerate (every reflection maps
    // to a NaN position): the cell cannot move off its wrong start.
    const noCal = leBailCellPrefit(structureTof(start), patternTof, [cellParam], cubicBindings, { fwhm0: fwhmTof, maxIterations: 30 });
    expect(noCal.cellValues["cell_a"]).toBeCloseTo(start, 3);
  });

  it("is a no-op when no cell parameter is free", () => {
    const fixed: RefinementParameter = {
      id: "cell_a", label: "a", kind: "cellLength", value: 5.0, initialValue: 5.0, fixed: true,
    };
    const res = leBailCellPrefit(structureWith(5.0), pattern, [fixed], [cellBinding], { fwhm0: FWHM });
    expect(res.refined).toBe(false);
    expect(res.cell.a).toBe(5.0);
    expect(res.cellValues).toEqual({});
  });

  it("TOF: recovers the back-to-back-exponential widths of an engine-simulated pattern", () => {
    // A CsCl pattern from the engine's own TOF profile, whose widths grow ~30×
    // across d = 0.7–6 Å. Started from the data alone (no instrument shape), the
    // Le Bail peaks must land on the same α, β₀ and σ₂².
    const cscl = parse_structure({ cif: `data_t
_cell_length_a 4.12
_cell_length_b 4.12
_cell_length_c 4.12
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
_symmetry_space_group_name_H-M 'P m -3 m'
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
_atom_site_occupancy
_atom_site_U_iso_or_equiv
Cs1 Cs 0 0 0 1 0.01
Cl1 Cl 0.5 0.5 0.5 1 0.01
` }).structure;
    const truth = { alpha: 0.1, beta0: 0.013, sig2: 100 };
    const sim = simulate_pattern({ structure: cscl, instrument: { kind: "tof", difC: 22585.8, sig1: 300, ...truth }, xMin: 15000, xMax: 135000, points: 12000 });
    const top = Math.max(...sim.curves.yCalc);
    const tofPattern: PowderPattern = {
      id: "t", name: "tof", xUnit: "tof", radiation: { kind: "neutron-tof" },
      points: sim.curves.x.map((x, i) => {
        const y = (20000 * sim.curves.yCalc[i]!) / top + 300;
        return { x, yObs: y, sigma: Math.sqrt(y) };
      }),
    };
    const cubic: ParameterBinding[] = (["a", "b", "c"] as const).map((k) => ({ parameterId: "cell_a", kind: "cellLength", targetId: cscl.id, targetKey: k }));
    const a: RefinementParameter = { id: "cell_a", label: "a", kind: "cellLength", value: 4.12, initialValue: 4.12, fixed: false };
    const res = leBailCellPrefit(cscl, tofPattern, [a], cubic, { shape: "tof", tof: { difC: 22585.8, difA: 0, difB: 0, zero: 0 } });
    expect(res.rWeighted).toBeLessThan(0.01);
    expect(res.cellValues["cell_a"]).toBeCloseTo(4.12, 4);
    expect(res.tofProfile!.alpha).toBeCloseTo(truth.alpha, 2);
    expect(res.tofProfile!.beta0).toBeCloseTo(truth.beta0, 3);
    expect(res.tofProfile!.sig2! / truth.sig2).toBeCloseTo(1, 1);
  });
  // A pattern longer than a function call takes arguments (Node throws a
  // RangeError at about 125 000, Safari's JavaScriptCore at 65 536): the x
  // extent used to be taken with Math.min(...x) / Math.max(...x).
  const LONG = 300_000;
  it("a 2θ pattern of 300 000 points: the background terms and the Chebyshev domain read without a stack overflow", () => {
    // A cubic 5 Å cell over 20–30° 2θ: a few reflections, so the fit is quick.
    const cubic: StructureModel = { ...structureWith(5.0), cell: { a: 5, b: 5, c: 5, alpha: 90, beta: 90, gamma: 90 } };
    const cubicBindings: ParameterBinding[] = (["a", "b", "c"] as const).map((k) => ({ parameterId: "cell_a", kind: "cellLength", targetId: "s", targetKey: k }));
    const cubicCenters = generateReflections(cubic.cell, spaceGroup, 2.9, 4.5).map((r) => twoTheta(r.d));
    const longPattern: PowderPattern = {
      ...pattern,
      points: Array.from({ length: LONG }, (_, i) => {
        const x = 20 + (i * 10) / LONG;
        return { x, yObs: 1000 * cubicCenters.reduce((s, c) => s + gaussian(x, c, FWHM), 0) + 5 };
      }),
    };
    const cellParam: RefinementParameter = {
      id: "cell_a", label: "a", kind: "cellLength", value: 5.0, initialValue: 5.0, min: 4.8, max: 5.2, fixed: false,
    };
    const res = leBailCellPrefit(cubic, longPattern, [cellParam], cubicBindings, { shape: "gaussian", fwhm0: FWHM, maxIterations: 1, cycles: 1 });
    expect(Number.isFinite(res.rWeighted)).toBe(true);
  }, 60_000);

  it("a TOF pattern of 300 000 points: the d span and the Chebyshev domain read without a stack overflow", () => {
    const difC = 3000;
    const tof = { difC, difA: 0, difB: 0, zero: 0 };
    const structureTof: StructureModel = {
      id: "s", name: "tof", cell: { a: 5, b: 5, c: 5, alpha: 90, beta: 90, gamma: 90 }, spaceGroup,
      sites: [{ label: "A", element: "Fe", position: [0, 0, 0], occupancy: 1, adp: { kind: "isotropic", bIso: 0.5 } }],
    };
    const cubicBindings: ParameterBinding[] = (["a", "b", "c"] as const).map((k) => ({ parameterId: "cell_a", kind: "cellLength", targetId: "s", targetKey: k }));
    const tofCenters = generateReflections(structureTof.cell, spaceGroup, 2, 6).map((r) => difC * r.d);
    const longTof: PowderPattern = {
      id: "ptof", name: "tof", xUnit: "tof", radiation: { kind: "neutron-tof" },
      points: Array.from({ length: LONG }, (_, i) => {
        const x = 5500 + (i * 13000) / LONG;
        const y = 1000 * tofCenters.reduce((s, c) => s + gaussian(x, c, 30), 0) + 5;
        return { x, yObs: y, sigma: Math.sqrt(y) };
      }),
    };
    const cellParam: RefinementParameter = {
      id: "cell_a", label: "a", kind: "cellLength", value: 5.0, initialValue: 5.0, min: 4.8, max: 5.2, fixed: false,
    };
    const res = leBailCellPrefit(structureTof, longTof, [cellParam], cubicBindings, { fwhm0: 30, maxIterations: 1, cycles: 1, tof });
    expect(Number.isFinite(res.rWeighted)).toBe(true);
  }, 60_000);
});
