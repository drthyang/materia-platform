import { describe, it, expect } from "vitest";
import { parseSymmetryOperation } from "@/core/crystal/symmetry";
import type { StructureModel } from "@/core/crystal/types";
import type { PowderPattern } from "@/core/diffraction/types";
import type { ParameterBinding, ParameterKind, RefinementParameter } from "@/core/refinement/types";
import { refine } from "@/core/refinement/engine";
import { generateReflections } from "@/core/diffraction/reflections";
import { applyParameters } from "@/core/workflow/apply";
import { multiPhaseCurves } from "@/core/workflow/multiPhase";
import { powderReflectionObsCalc } from "@/core/workflow/obsCalc";
import { asymmetryDomainCount } from "@/core/workflow/asymmetryDomain";
import { buildPowderProblem, powderCurves, reflectionRange, startValues, type PowderProfile } from "@/core/workflow/powder";
import { tickDRanges } from "@/app/shortD";
import { bundledSession } from "@/app/powderSession";
import { mn3gaPowgenExample } from "@/examples/mn3gaPowgen";

/**
 * Every measured point gets every reflection whose drawn peak reaches it.
 *
 * The truth is the same model on a wider range of data: there the reflection
 * just outside the short pattern lies well inside, so the curve at the shared
 * points holds its peak. One case is worked by hand from textbook formulas.
 */

const WL = 1.54056;
const P1 = { hermannMauguin: "P 1", operations: [parseSymmetryOperation("x,y,z")] };

function iron(a: number, id = "s", c = a): StructureModel {
  return {
    id, name: id,
    cell: { a, b: a, c, alpha: 90, beta: 90, gamma: 90 },
    spaceGroup: P1,
    sites: [{ label: "Fe1", element: "Fe", position: [0, 0, 0], occupancy: 1, adp: { kind: "isotropic", bIso: 0.5 } }],
  };
}

/** 2θ (degrees) of a d-spacing. */
const twoTheta = (d: number, wl = WL): number => (2 * Math.asin(wl / (2 * d)) * 180) / Math.PI;

type Axis = { xUnit: PowderPattern["xUnit"]; radiation: PowderPattern["radiation"]; step: number };
const NEUTRONS: Axis = { xUnit: "twoTheta", radiation: { kind: "neutron", wavelength: WL }, step: 0.02 };
const LAB_TUBE: Axis = { xUnit: "twoTheta", radiation: { kind: "xray", wavelength: WL, kAlpha2: { wavelength: 1.54439, ratio: 0.5 } }, step: 0.02 };

function pattern(axis: Axis, lo: number, hi: number): PowderPattern {
  const n = Math.round((hi - lo) / axis.step);
  return {
    id: "p", name: "p", xUnit: axis.xUnit, radiation: axis.radiation,
    points: Array.from({ length: n + 1 }, (_, i) => ({ x: +(lo + i * axis.step).toFixed(6), yObs: 100 })),
  };
}

type Row = [kind: ParameterKind, value: number, targetKey?: string | undefined, axis?: readonly [number, number, number]];

function rows(list: readonly Row[], targetId = "p", prefix = ""): { params: RefinementParameter[]; bindings: ParameterBinding[] } {
  const params: RefinementParameter[] = [];
  const bindings: ParameterBinding[] = [];
  for (const [kind, value, targetKey, axis] of list) {
    const id = `${prefix}${kind}${targetKey ?? ""}`;
    params.push({ id, label: id, kind, value, initialValue: value, fixed: true });
    bindings.push({ parameterId: id, kind, targetId, ...(targetKey !== undefined ? { targetKey } : {}), ...(axis ? { axis } : {}) });
  }
  return { params, bindings };
}

const GAUSS: PowderProfile = { shape: "gaussian" };
const PSEUDO_VOIGT: PowderProfile = { shape: "pseudoVoigt" };
/** A Gaussian of FWHM 0.2° at scale 1, and what a case adds. */
const model = (...extra: Row[]): Row[] => [["scale", 1], ["peakWidth", 0.2], ...extra];

function curve(structure: StructureModel, p: PowderPattern, list: readonly Row[], profile: PowderProfile = GAUSS): number[] {
  const { params, bindings } = rows(list);
  return powderCurves(structure, p, params, bindings, profile).yCalc;
}

/** The largest difference over the shared points, relative to `strongest`, the wide curve's highest value there. */
function worst(short: PowderPattern, yShort: readonly number[], wide: PowderPattern, yWide: readonly number[]): { difference: number; strongest: number } {
  const at = new Map(wide.points.map((q, i) => [q.x, yWide[i]!]));
  let difference = 0;
  let strongest = 0;
  short.points.forEach((q, i) => {
    const y = at.get(q.x);
    if (y === undefined) return;
    strongest = Math.max(strongest, y);
    difference = Math.max(difference, Math.abs(yShort[i]! - y));
  });
  return { difference: difference / strongest, strongest };
}

/** The short pattern's curve is the wide one's at every shared point, to rounding. */
function expectSame(axis: Axis, structure: StructureModel, short: [number, number], wide: [number, number], list: readonly Row[], profile: PowderProfile = GAUSS): void {
  const s = pattern(axis, ...short);
  const w = pattern(axis, ...wide);
  const { difference, strongest } = worst(s, curve(structure, s, list, profile), w, curve(structure, w, list, profile));
  expect(strongest).toBeGreaterThan(0);
  expect(difference).toBeLessThan(1e-12);
}

const cubic = iron(4.5);
/** (100), (110), … of the 4.5 Å cell. */
const at100 = twoTheta(4.5); // 19.712°
const at220 = twoTheta(4.5 / Math.sqrt(8)); // 57.9°

describe("a peak whose reflection lies just outside the data, 2θ axis", () => {
  it("has the height worked by hand at the first point", () => {
    // Fe at the origin, neutrons: |F|² = b²·exp(−2B·sin²θ/λ²), b = 9.45 fm; six {100} reflections;
    // Lp = 1/(sin²θ·cosθ); a Gaussian of unit area and FWHM Γ: G = (2/Γ)·√(ln2/π)·exp(−4 ln2·(x − x₀)²/Γ²).
    const theta = Math.asin(WL / 9);
    const f2 = 9.45 ** 2 * Math.exp((-2 * 0.5 * Math.sin(theta) ** 2) / WL ** 2);
    const lp = 1 / (Math.sin(theta) ** 2 * Math.cos(theta));
    const gauss = (x: number): number => ((2 / 0.2) * Math.sqrt(Math.LN2 / Math.PI)) * Math.exp((-4 * Math.LN2 * (x - at100) ** 2) / 0.2 ** 2);
    const y = curve(cubic, pattern(NEUTRONS, 19.74, 25), model());
    expect(at100).toBeCloseTo(19.712, 3);
    for (const i of [0, 1, 5, 10]) {
      const hand = 6 * lp * f2 * gauss(19.74 + 0.02 * i);
      expect(y[i]! / hand).toBeCloseTo(1, 9);
    }
  });

  for (const [name, profile] of [["Gaussian", GAUSS], ["pseudo-Voigt", PSEUDO_VOIGT]] as const) {
    it(`low edge, ${name}`, () => expectSame(NEUTRONS, cubic, [19.74, 60], [10, 60], model(), profile));
    it(`high edge, ${name}`, () => expectSame(NEUTRONS, cubic, [25, 57.88], [25, 70], model(), profile));
  }

  it("zero shift that moves the peak into the data, low edge", () => {
    expectSame(NEUTRONS, cubic, [19.78, 60], [10, 60], model(["zeroShift", 0.1]));
    expectSame(NEUTRONS, cubic, [20.1, 60], [10, 60], model(["zeroShift", 0.5]));
  });
  it("zero shift that moves the peak into the data, high edge", () => {
    expect(at220).toBeGreaterThan(57.88);
    expectSame(NEUTRONS, cubic, [25, 57.5], [25, 70], model(["zeroShift", -0.5]));
  });
  it("zero shift that moves the peak away from the data leaves it as it was", () => {
    expectSame(NEUTRONS, cubic, [19.7, 60], [10, 60], model(["zeroShift", -0.1]));
    expectSame(NEUTRONS, cubic, [25, 57.92], [25, 70], model(["zeroShift", 0.1]));
  });
  it("sample displacement and transparency, both signs", () => {
    expectSame(NEUTRONS, cubic, [19.84, 60], [10, 60], model(["sampleDisplacement", 0.2]));
    expectSame(NEUTRONS, cubic, [25, 57.8], [25, 70], model(["sampleDisplacement", -0.2]));
    expectSame(NEUTRONS, cubic, [25, 57.8], [25, 70], model(["sampleTransparency", -0.2]));
  });

  it("a Kα₂ line inside the data whose Kα₁ line is outside, and the reverse", () => {
    const d = 4.5 / Math.sqrt(27);
    const [first, second] = [twoTheta(d), twoTheta(d, 1.54439)]; // 125.7° and 126.3°
    const between = +((first + second) / 2).toFixed(1);
    const sharp: Row[] = [["scale", 1], ["peakWidth", 0.02]];
    expect(second - first).toBeGreaterThan(0.5);
    expectSame(LAB_TUBE, cubic, [between, 140], [100, 140], sharp);
    expectSame(LAB_TUBE, cubic, [100, between], [100, 140], sharp);
  });

  it("Caglioti and Lorentzian widths, with the axial asymmetry's tail across the high edge", () => {
    const widths: Row[] = [["scale", 1], ["profileU", 40], ["profileV", -20], ["profileW", 60], ["profileX", 5], ["profileY", 8]];
    expectSame(NEUTRONS, cubic, [30, 125], [30, 133], widths, PSEUDO_VOIGT);
    expectSame(NEUTRONS, cubic, [12, 19.6], [12, 40], [...widths, ["asymSL", 0.03], ["asymHL", 0.03]], PSEUDO_VOIGT);
  });

  it("widths that depend on the reflection's direction", () => {
    const widths: Row[] = [["scale", 1], ["profileU", 0], ["profileV", 0], ["profileW", 4], ["profileX", 0], ["profileY", 0]];
    const long = iron(4.5, "s", 6);
    // The (00l) reflections are broad, the others sharp: the reach is the broad ones'.
    expectSame(NEUTRONS, long, [30, 100], [30, 110], [...widths, ["anisoSizePerp", 0], ["anisoSizePar", 40, undefined, [0, 0, 1]]], PSEUDO_VOIGT);
    expectSame(NEUTRONS, long, [30, 100], [30, 110], [...widths, ["mustrainPerp", 0], ["mustrainPar", 40, undefined, [0, 0, 1]]], PSEUDO_VOIGT);
    // Stephens, triclinic: the third term is S004.
    expectSame(NEUTRONS, long, [30, 100], [30, 110], [...widths, ["stephensStrain", 0, "0"], ["stephensStrain", 0, "1"], ["stephensStrain", 1e-8, "2"]], PSEUDO_VOIGT);
  });

  it("data that start at or below 0°, or end at or above 180°", () => {
    const big = iron(50); // (100) at 1.77°
    for (const from of [-2, 0]) expectSame(NEUTRONS, big, [from, 12], [0.5, 12], [["scale", 1], ["peakWidth", 0.05]]);
    expectSame(NEUTRONS, cubic, [-30, 60], [10, 60], model());
    const back = iron(1.5406); // (200) at 179.2°
    for (const to of [180, 181, 185]) expectSame(NEUTRONS, back, [100, to], [100, 179.9], model());
  });
});

describe("the same on a d and a Q axis", () => {
  const D: Axis = { xUnit: "dSpacing", radiation: { kind: "neutron", wavelength: WL }, step: 0.001 };
  const Q: Axis = { xUnit: "q", radiation: { kind: "neutron", wavelength: WL }, step: 0.001 };
  const d110 = 4.5 / Math.SQRT2; // 3.182 Å
  const q110 = (2 * Math.PI) / d110; // 1.975 Å⁻¹
  const width: Row = ["peakWidth", 0.02];
  for (const [axis, at, lo, hi] of [[D, d110, 1, 4.2], [Q, q110, 1.5, 6]] as const) {
    for (const zero of [0, 0.03, -0.03]) {
      it(`${axis.xUnit}, zero ${zero}`, () => {
        const list: Row[] = [["scale", 1], width, ["zeroShift", zero]];
        const below = +(at + zero - 0.01).toFixed(3);
        const above = +(at + zero + 0.01).toFixed(3);
        expectSame(axis, cubic, [above, hi], [lo, hi], list);
        expectSame(axis, cubic, [lo, below], [lo, hi], list);
      });
    }
  }
});

describe("two phases, a fit, and the derivatives at the edge", () => {
  it("each phase's own reflection outside the data is drawn", () => {
    const phases = [{ structure: iron(4.5, "one"), id: "one" }, { structure: iron(4.52, "two"), id: "two" }];
    const shared = rows([["peakWidth", 0.2], ["zeroShift", 0.05]]);
    const own = [rows([["scale", 1]], "one", "a_"), rows([["scale", 0.4]], "two", "b_")];
    const params = [...shared.params, ...own.flatMap((o) => o.params)];
    const bindings = [...shared.bindings, ...own.flatMap((o) => o.bindings)];
    const short = pattern(NEUTRONS, 19.78, 60);
    const wide = pattern(NEUTRONS, 10, 60);
    const y = (p: PowderPattern): number[] => multiPhaseCurves(phases, p, params, bindings, GAUSS).yCalc;
    expect(worst(short, y(short), wide, y(wide)).difference).toBeLessThan(1e-12);
  });

  /** The counts of a known model on a wide range, cut at 19.76°: (100), at 19.712° + zero, is inside only through its zero shift. */
  function cutData(): { data: PowderPattern; truth: Record<string, number>; bindings: ParameterBinding[]; params: RefinementParameter[] } {
    const { params, bindings } = rows([["scale", 2], ["peakWidth", 0.2], ["zeroShift", 0.15], ["cellLength", 4.5, "a"]]);
    bindings[3] = { ...bindings[3]!, targetId: "s" };
    for (const key of ["b", "c"]) bindings.push({ parameterId: "cellLengtha", kind: "cellLength", targetId: "s", targetKey: key });
    const wide = pattern(NEUTRONS, 10, 60);
    const y = powderCurves(cubic, wide, params, bindings, GAUSS).yCalc;
    const points = wide.points.map((p, i) => ({ x: p.x, yObs: y[i]!, sigma: Math.sqrt(y[i]! + 100) })).filter((p) => p.x >= 19.76);
    return { data: { ...wide, points }, truth: startValues(params), bindings, params };
  }

  it("a fit whose zero shift moves (100) across the edge comes back to the known values", () => {
    const { data, truth, bindings, params } = cutData();
    const start: Record<string, number> = { scale: 1.5, peakWidth: 0.25, zeroShift: 0, cellLengtha: 4.503 };
    const free = params.map((p) => ({ ...p, fixed: false, value: start[p.id]!, initialValue: start[p.id]! }));
    const fit = refine(buildPowderProblem(cubic, data, free, bindings, GAUSS), { maxIterations: 60 });
    for (const [id, value] of Object.entries(truth)) expect(Math.abs(fit.parameters[id]! - value), id).toBeLessThan(1e-6);
    expect(fit.agreement.rWeighted!).toBeLessThan(1e-6);
  });

  it("the analytic columns see the list the curve is drawn with", () => {
    const { params, bindings } = rows([["scale", 1], ["peakWidth", 0.2], ["zeroShift", 0.1], ["occupancy", 1, "Fe1"], ["bIso", 0.5, "Fe1"]]);
    const own = bindings.map((b) => (b.kind === "occupancy" || b.kind === "bIso" ? { ...b, targetId: "s" } : b));
    const free = params.map((p) => ({ ...p, fixed: p.kind !== "occupancy" && p.kind !== "bIso" }));
    // To 25°: (100) is the only reflection near, and it lies outside the data.
    const problem = buildPowderProblem(cubic, pattern(NEUTRONS, 19.74, 25), free, own, GAUSS);
    const at = startValues(free);
    const moving = free.filter((p) => !p.fixed);
    const analytic = problem.analyticColumns!(moving, moving.map((p) => p.value));
    moving.forEach((p, k) => {
      const h = 1e-5;
      const up = problem.calculate({ ...at, [p.id]: p.value + h });
      const down = problem.calculate({ ...at, [p.id]: p.value - h });
      const numeric = Array.from(up, (v, i) => (v - down[i]!) / (2 * h));
      const largest = Math.max(...numeric.map(Math.abs));
      expect(largest).toBeGreaterThan(1000);
      numeric.forEach((v, i) => expect(Math.abs(analytic[k]![i]! - v) / largest).toBeLessThan(1e-7));
    });
  });
});

describe("what stays as it was", () => {
  const applied = (list: readonly Row[], structure = cubic) => {
    const { params, bindings } = rows(list);
    return applyParameters(structure, bindings, startValues(params));
  };

  it("a runaway width lists no reflection below half the edge's d, nor past the cell's longest axis", () => {
    const p = pattern(NEUTRONS, 25, 40);
    const edge = WL / (2 * Math.sin((20 * Math.PI) / 180));
    for (const width of [0.2, 2, 50, 1e6]) {
      const r = reflectionRange(p, applied([["scale", 1], ["peakWidth", width]]));
      expect(r.dMin).toBeGreaterThanOrEqual(edge * 0.5 * (1 - 2e-4));
      expect(r.dMin).toBeLessThanOrEqual(edge);
      expect(r.dMax).toBeLessThan(cubic.cell.a * 1.0001 + 7.2);
      expect(r.stop).toBe("data");
    }
  });

  it("a broad peak near 180° beyond a gap that does not reach the data is not listed, as on time of flight", () => {
    // Widths grow as tan θ, so far past the edge a peak at 173° (N = 34) can reach back over sharper ones that do not.
    const list: Row[] = [["scale", 1], ["profileU", 40], ["profileV", -20], ["profileW", 60], ["profileX", 5], ["profileY", 8]];
    const r = reflectionRange(pattern(NEUTRONS, 30, 125), applied(list));
    expect(twoTheta(r.dMin)).toBeGreaterThan(130);
    expect(twoTheta(r.dMin)).toBeLessThan(135);
  });

  it("the X-ray list ends at 0.25 Å, and the points it does not reach are left out as before", () => {
    const hard: Axis = { xUnit: "twoTheta", radiation: { kind: "xray", wavelength: 0.3 }, step: 0.02 };
    const past = reflectionRange(pattern(hard, 2, 90), applied([["scale", 1], ["peakWidth", 0.1]]));
    expect(past).toMatchObject({ dMin: 0.25, stop: "xray" });
    // d at 2θ(0.25 Å) − 20 × 0.1°.
    expect(past.fittedFrom!).toBeCloseTo(0.3 / (2 * Math.sin(((twoTheta(0.25, 0.3) - 2) * Math.PI) / 360)), 9);
    // Data that begin at or below 0° end there too.
    for (const from of [-2, 0]) expect(reflectionRange(pattern(hard, from, 90), applied([["scale", 1], ["peakWidth", 0.1]]))).toMatchObject({ dMin: 0.25, stop: "xray", fittedFrom: past.fittedFrom });
    // Data that end just above 0.25 Å: the peaks past their edge are drawn down to 0.25 Å, and no point is left out.
    const near = reflectionRange(pattern(hard, 2, 73), applied([["scale", 1], ["peakWidth", 0.1]]));
    expect(near.stop).toBe("data");
    expect(near.fittedFrom).toBeUndefined();
    expect(near.dMin).toBeGreaterThanOrEqual(0.25);
  });

  it("the time-of-flight list of the bundled POWGEN example", () => {
    const demo = mn3gaPowgenExample();
    const s = bundledSession(demo);
    const page = { structure: s.structure, extraPhases: s.extraPhases, pattern: s.pattern, powderParams: s.powderParams, powderBindings: s.powderBindings };
    const list = { dMin: 0.3992769470452341, dMax: 5.986358553051615 };
    expect(tickDRanges(page, demo.fitRange)!.nuclear).toEqual([list, list]);
  });

  it("the tick marks, the reflection table and the asymmetry count list the reflections they listed", () => {
    const list: Row[] = [["scale", 1], ["profileU", 0], ["profileV", 0], ["profileW", 400], ["profileX", 0], ["profileY", 0], ["asymSL", 0.03], ["asymHL", 0.03]];
    const { params, bindings } = rows(list);
    const p = pattern(NEUTRONS, 19.74, 57.88);
    const [first, last] = [WL / (2 * Math.sin((57.88 * Math.PI) / 360)), WL / (2 * Math.sin((19.74 * Math.PI) / 360))];
    const ticks = tickDRanges({ structure: cubic, pattern: p, powderParams: params, powderBindings: bindings }, null)!;
    expect(ticks.nuclear[0]!.dMin).toBeCloseTo(first, 12);
    expect(ticks.nuclear[0]!.dMax).toBeCloseTo(last, 12);
    // The 37 Friedel pairs of {110}, {111}, {200}, {210} and {211}: (100) and (220) are drawn, not listed.
    const table = powderReflectionObsCalc(cubic, p, params, bindings, PSEUDO_VOIGT);
    expect(table).toHaveLength(37);
    expect(new Set(table.map((r) => r.h ** 2 + r.k ** 2 + r.l ** 2))).toEqual(new Set([2, 3, 4, 5, 6]));
    expect(asymmetryDomainCount({ structure: cubic, pattern: p, parameters: params, bindings })).toBe(0);
  });

  it("data from below 0° or to above 180° list the reflections inside them, as data that stay within", () => {
    const { params, bindings } = rows(model());
    const listed = (structure: StructureModel, axis: Axis, lo: number, hi: number): string[] => {
      const p = pattern(axis, lo, hi);
      const ticks = tickDRanges({ structure, pattern: p, powderParams: params, powderBindings: bindings }, null)!.nuclear[0]!;
      const table = powderReflectionObsCalc(structure, p, params, bindings, GAUSS);
      const marks = generateReflections(structure.cell, structure.spaceGroup, ticks.dMin, ticks.dMax);
      expect(table.map((r) => r.d)).toEqual(marks.map((r) => r.d));
      return table.map((r) => `${r.h}${r.k}${r.l}`);
    };
    const q: Axis = { xUnit: "q", radiation: NEUTRONS.radiation, step: 0.01 };
    const low = listed(cubic, NEUTRONS, 10, 60);
    expect(low).toHaveLength(46);
    expect(listed(cubic, NEUTRONS, -30, 60)).toEqual(low);
    expect(listed(cubic, NEUTRONS, 0, 60)).toEqual(low);
    expect(listed(cubic, q, -2, 4)).toEqual(listed(cubic, q, 1, 4));
    // a = 1.5406 Å: {111} at 120° and {200} at 179.4°.
    const high = listed(iron(1.5406), NEUTRONS, 100, 179.9);
    expect(high).toHaveLength(7);
    expect(listed(iron(1.5406), NEUTRONS, 100, 185)).toEqual(high);
  });

  it("the reflection table of exact data gives F_obs = F_calc for the peaks beside the edge", () => {
    const { params, bindings } = rows([["scale", 1], ["profileU", 0], ["profileV", 0], ["profileW", 10000], ["profileX", 0], ["profileY", 0]]);
    // FWHM 1°, data from (110)'s flank: (100) is outside, its tail under (110).
    const wide = pattern(NEUTRONS, 10, 60);
    const y = powderCurves(cubic, wide, params, bindings, GAUSS).yCalc;
    const data = { ...wide, points: wide.points.map((q, i) => ({ x: q.x, yObs: y[i]! })).filter((q) => q.x >= 20) };
    for (const r of powderReflectionObsCalc(cubic, data, params, bindings, GAUSS)) expect(r.iObs / r.iCalc, `${r.h}${r.k}${r.l}`).toBeCloseTo(1, 9);
  });
});
