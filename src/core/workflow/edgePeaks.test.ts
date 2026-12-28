import { describe, it, expect } from "vitest";
import { parseSymmetryOperation } from "@/core/crystal/symmetry";
import type { StructureModel } from "@/core/crystal/types";
import type { PowderPattern } from "@/core/diffraction/types";
import type { ParameterBinding, ParameterKind, RefinementParameter } from "@/core/refinement/types";
import { refine } from "@/core/refinement/engine";
import { generateReflections } from "@/core/diffraction/reflections";
import { applyParameters } from "@/core/workflow/apply";
import { buildMagneticPowderProblem, magneticPowderComponents } from "@/core/workflow/magneticPowder";
import { multiPhaseCurves } from "@/core/workflow/multiPhase";
import { powderReflectionObsCalc } from "@/core/workflow/obsCalc";
import { asymmetryDomainCount } from "@/core/workflow/asymmetryDomain";
import { buildPowderProblem, placePeaks, powderCurves, reflectionRange, startValues, type PowderProfile } from "@/core/workflow/powder";
import { dRange } from "@/core/workflow/leBail";
import { powderPeakIntensities } from "@/core/diffraction/intensity";
import { synthesizePattern } from "@/core/diffraction/profile";
import { pageReflectionLimit } from "@/app/reflectionLimit";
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
    // The strain width is put on at the Bragg angle and taken off at the shifted one: (200) at 90°, zero −1° and +1°.
    const right = iron(2 * WL * Math.SQRT1_2);
    const strained: Row[] = [["scale", 1], ["profileU", 0], ["profileV", 0], ["profileW", 0.01], ["profileX", 0], ["profileY", 40], ["mustrainPerp", 40], ["mustrainPar", 40, undefined, [0, 0, 1]]];
    expectSame(NEUTRONS, right, [70, 81.05], [70, 100], [...strained, ["zeroShift", -1]], PSEUDO_VOIGT);
    expectSame(NEUTRONS, right, [98.9, 110], [80, 110], [...strained, ["zeroShift", 1]], PSEUDO_VOIGT);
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

/**
 * The owner's rule of 2026-12-26 for constant wavelength: a line past the data's end is drawn only up to 2θ = 170°,
 * read as the Bragg angle of the main wavelength. The truth here is the sum of the peaks of a chosen list of lines.
 */
describe("no line past 170° is added to the data", () => {
  /** Widths that grow with tan θ, as an instrument file gives them. */
  const WIDTHS: Row[] = [["scale", 1], ["profileU", 40], ["profileV", -20], ["profileW", 60], ["profileX", 5], ["profileY", 8]];
  /** A cubic cell whose last line, h² + k² + l² = 35, lies at this angle; the one before it, 34, is 9° or more below. */
  const cellWith35At = (angle: number): StructureModel => iron((Math.sqrt(35) * WL) / 2 / Math.sin((angle * Math.PI) / 360));
  /** The peaks of the lines whose h² + k² + l² is at most `last`, summed. */
  function sumTo(last: number, structure: StructureModel, p: PowderPattern, list: readonly Row[], profile: PowderProfile): number[] {
    const { params, bindings } = rows(list);
    const applied = applyParameters(structure, bindings, startValues(params));
    const lines = generateReflections(structure.cell, structure.spaceGroup, structure.cell.a / Math.sqrt(last + 0.5), structure.cell.a * 1.01);
    const peaks = powderPeakIntensities(applied.model, p.radiation, lines, 1, applied.po, true);
    return Array.from(synthesizePattern(p.points.map((q) => q.x), placePeaks(p, applied, peaks), { shape: profile.shape }));
  }
  const largestGap = (y: readonly number[], z: readonly number[]): number => Math.max(...y.map((v, i) => Math.abs(v - z[i]!))) / Math.max(...z);

  it("data from 30° to 150°, a line at 179.98°: the curve is the one without it", () => {
    const p = pattern(NEUTRONS, 30, 150);
    const s = cellWith35At(179.98);
    const y = curve(s, p, WIDTHS, PSEUDO_VOIGT);
    expect(y[0]!).toBeLessThan(2); // it was 10 978
    expect(largestGap(y, sumTo(34, s, p, WIDTHS, PSEUDO_VOIGT))).toBeLessThan(1e-12);
  });

  it("data to 165°: lines at 169.9° and 170° are drawn, one at 170.1° is not", () => {
    const p = pattern(NEUTRONS, 30, 165);
    for (const [angle, last] of [[169.9, 35], [170, 35], [170.1, 34]] as const) {
      const s = cellWith35At(angle);
      const [without, whole] = [sumTo(34, s, p, WIDTHS, PSEUDO_VOIGT), sumTo(35, s, p, WIDTHS, PSEUDO_VOIGT)];
      expect(largestGap(whole, without), `${angle}`).toBeGreaterThan(1e-3); // it reaches the data
      expect(largestGap(curve(s, p, WIDTHS, PSEUDO_VOIGT), last === 35 ? whole : without), `${angle}`).toBeLessThan(1e-12);
    }
  });

  it("the same lines on a d and a Q axis", () => {
    const at = (angle: number): number => WL / 2 / Math.sin((angle * Math.PI) / 360);
    const list: Row[] = [["scale", 1], ["peakWidth", 0.01]];
    const D: Axis = { xUnit: "dSpacing", radiation: NEUTRONS.radiation, step: 0.001 };
    const Q: Axis = { xUnit: "q", radiation: NEUTRONS.radiation, step: 0.001 };
    for (const p of [pattern(D, 0.78, 3), pattern(Q, 2, 8.05)]) for (const [angle, last] of [[169.9, 35], [170, 35], [170.1, 34]] as const) {
      expect(p.xUnit === "q" || p.points[0]!.x > at(angle)).toBe(true);
      const s = cellWith35At(angle);
      expect(largestGap(curve(s, p, list), sumTo(last, s, p, list, GAUSS)), `${p.xUnit} ${angle}`).toBeLessThan(1e-12);
    }
  });

  it("data to 175°: the lines inside are drawn past 170° too, none past the end is, and the list ends where the data end", () => {
    const p = pattern(NEUTRONS, 30, 175);
    const { params, bindings } = rows(WIDTHS);
    for (const [angle, last] of [[172, 35], [178, 34]] as const) {
      const s = cellWith35At(angle);
      expect(reflectionRange(p, applyParameters(s, bindings, startValues(params))).dMin).toBe(dRange(p).dMin);
      expect(largestGap(curve(s, p, WIDTHS, PSEUDO_VOIGT), sumTo(last, s, p, WIDTHS, PSEUDO_VOIGT)), `${angle}`).toBeLessThan(1e-12);
    }
  });

  it("a doublet is drawn whole or not at all, by its first line: Kα₁ at 169.5° with Kα₂ at 173°, and Kα₁ at 170.5°", () => {
    const p = pattern(LAB_TUBE, 30, 165);
    expect(twoTheta(WL / 2 / Math.sin((169.5 * Math.PI) / 360), 1.54439)).toBeGreaterThan(173);
    for (const [angle, last] of [[169.5, 35], [170.5, 34]] as const) {
      const s = cellWith35At(angle);
      expect(largestGap(sumTo(35, s, p, WIDTHS, PSEUDO_VOIGT), sumTo(34, s, p, WIDTHS, PSEUDO_VOIGT))).toBeGreaterThan(1e-3);
      expect(largestGap(curve(s, p, WIDTHS, PSEUDO_VOIGT), sumTo(last, s, p, WIDTHS, PSEUDO_VOIGT)), `${angle}`).toBeLessThan(1e-12);
    }
  });

  it("a zero shift does not change which lines are drawn", () => {
    const p = pattern(NEUTRONS, 30, 165);
    for (const zero of [0.3, -0.3]) for (const [angle, last] of [[169.9, 35], [170.1, 34]] as const) {
      const s = cellWith35At(angle);
      const list: Row[] = [...WIDTHS, ["zeroShift", zero]];
      expect(largestGap(curve(s, p, list, PSEUDO_VOIGT), sumTo(last, s, p, list, PSEUDO_VOIGT)), `${angle} ${zero}`).toBeLessThan(1e-12);
    }
  });

  it("a fit whose cell takes a line across 170° goes on, and ends at the known cell when the line is not at 170° itself", () => {
    // The last point (169°) moves by 6 % of the strongest peak when the line passes 170°.
    const wide = pattern(NEUTRONS, 30, 169);
    for (const [truth, from] of [[170.1, 169.8], [169.9, 170.2], [170.02, 169.98], [169.98, 170.02]] as const) {
      const s = cellWith35At(truth);
      const y = curve(s, wide, WIDTHS, PSEUDO_VOIGT);
      const data = { ...wide, points: wide.points.map((q, i) => ({ x: q.x, yObs: y[i]!, sigma: Math.sqrt(y[i]! + 100) })) };
      const { params, bindings } = rows([...WIDTHS, ["zeroShift", 0], ["cellLength", s.cell.a, "a"]]);
      const cell = bindings.length - 1;
      bindings[cell] = { ...bindings[cell]!, targetId: "s" };
      for (const key of ["b", "c"]) bindings.push({ parameterId: "cellLengtha", kind: "cellLength", targetId: "s", targetKey: key });
      const start = cellWith35At(from);
      const free = params.map((q) => (q.kind === "cellLength" ? { ...q, fixed: false, value: start.cell.a, initialValue: start.cell.a } : { ...q, fixed: q.kind !== "scale" && q.kind !== "zeroShift" }));
      const fit = refine(buildPowderProblem(start, data, free, bindings, PSEUDO_VOIGT), { maxIterations: 40 });
      const off = Math.abs(fit.parameters.cellLengtha! - s.cell.a);
      if (Math.abs(truth - 170) > 0.05) {
        expect(fit.status, `${from} to ${truth}`).toBe("converged");
        expect(off, `${from} to ${truth}`).toBeLessThan(1e-7);
      } else {
        // The best fit lies 0.02° from the jump. The fit may rest beside it, the line within 0.03° of its place.
        expect(["converged", "stalled", "maxIterations"], `${from} to ${truth}`).toContain(fit.status);
        expect(off, `${from} to ${truth}`).toBeLessThan(1e-4);
        expect(fit.agreement.rWeighted!, `${from} to ${truth}`).toBeLessThan(0.01);
      }
    }
  });
});

/**
 * The long-d end follows the rule of the short-d end: only lines whose drawn peak reaches the data, none that lies
 * outside the data and past 170°, and for X-rays none below 0.25 Å. The truth is the sum of the peaks of chosen lines.
 */
describe("a line at longer d than the data", () => {
  const atAngle = (angle: number): number => WL / 2 / Math.sin((angle * Math.PI) / 360);
  const D: Axis = { xUnit: "dSpacing", radiation: NEUTRONS.radiation, step: 0.0001 };
  const Q: Axis = { xUnit: "q", radiation: NEUTRONS.radiation, step: 0.001 };
  /** The peaks of the lines `keep` takes, summed on the pattern's points. */
  function sumOf(keep: (d: number) => boolean, dMin: number, structure: StructureModel, p: PowderPattern, list: readonly Row[], dMax = 1000): number[] {
    const { params, bindings } = rows(list);
    const applied = applyParameters(structure, bindings, startValues(params));
    const lines = generateReflections(structure.cell, structure.spaceGroup, dMin, dMax).filter((r) => keep(r.d));
    const peaks = powderPeakIntensities(applied.model, p.radiation, lines, 1, applied.po, true);
    return Array.from(synthesizePattern(p.points.map((q) => q.x), placePeaks(p, applied, peaks), GAUSS));
  }
  const gap = (y: readonly number[], z: readonly number[]): number => Math.max(...y.map((v, i) => Math.abs(v - z[i]!))) / Math.max(...z);

  it("a line at 171° is not drawn into data from 172° to 174°, on 2θ, d and Q", () => {
    const s = iron(2 * atAngle(171));
    for (const [p, width] of [[pattern(NEUTRONS, 172, 174), 1], [pattern(D, 0.7714, 0.7721), 0.0005], [pattern(Q, 8.138, 8.146), 0.005]] as const) {
      expect(Math.max(...sumOf((d) => d > 0.77, 0.77, s, p, [["scale", 1], ["peakWidth", width]])), p.xUnit).toBeGreaterThan(1); // it would reach
      expect(Math.max(...curve(s, p, [["scale", 1], ["peakWidth", width]])), p.xUnit).toBe(0);
    }
    expect(Math.max(...curve(iron(2 * atAngle(170.9)), pattern(NEUTRONS, 171, 175), [["scale", 1], ["peakWidth", 0.5]]))).toBe(0);
  });

  it("data from 171°: a line at 169.5° that reaches in is drawn, one at 170.5° is not, one inside is", () => {
    const p = pattern(NEUTRONS, 171, 175);
    const list: Row[] = [["scale", 1], ["peakWidth", 1.5]];
    for (const other of [170.5, 173]) {
      const s = iron(2 * atAngle(other), "s", 2 * atAngle(169.5));
      const inside = other > 171;
      const y = curve(s, p, list);
      const all = sumOf((d) => d > 0.77, 0.77, s, p, list);
      const truth = sumOf((d) => d >= atAngle(170) || (inside && d > 0.77), 0.77, s, p, list);
      expect(gap(y, truth), `${other}`).toBeLessThan(1e-12);
      if (!inside) expect(gap(all, truth)).toBeGreaterThan(0.1);
    }
  });

  it("X-rays with all data below 0.25 Å: the lines inside are drawn, and past the data only those from 0.25 Å on", () => {
    const axis: Axis = { xUnit: "dSpacing", radiation: { kind: "xray", wavelength: 0.3 }, step: 0.0001 };
    const sharp: Row[] = [["scale", 1], ["peakWidth", 0.0001]];
    expect(curve(iron(2.3), pattern(axis, 0.2298, 0.2299), sharp)).toEqual([0, 0]);
    const s = iron(2.498, "s", 2.502); // (10 0 0) at 0.2498 Å, (0 0 10) at 0.2502 Å
    const p = pattern(axis, 0.2494, 0.2496);
    const list: Row[] = [["scale", 1], ["peakWidth", 0.0005]];
    const y = curve(s, p, list);
    expect(gap(y, sumOf((d) => d >= 0.25 || (d >= 0.2494 && d <= 0.2496), 0.2494, s, p, list))).toBeLessThan(1e-12);
    expect(gap(sumOf(() => true, 0.2494, s, p, list), y)).toBeGreaterThan(0.01);
  });

  it("a cell of 58 Å with data from 89° to 90° at a width of 0.01° is calculated: only the lines that reach are listed", () => {
    const s = iron(58);
    const p = pattern(NEUTRONS, 89, 90);
    const list: Row[] = [["scale", 1], ["peakWidth", 0.01]];
    expect(gap(curve(s, p, list), sumOf(() => true, atAngle(90.3), s, p, list, atAngle(88.7)))).toBeLessThan(1e-12);
  });

  it("a second phase beside a magnetic one: the returned curve is the fit's, without the line at 171.2°, or below 0.25 Å", () => {
    const primary = iron(3, "a");
    const magnetic = { id: "a-mag", structureId: "a", propagation: [], moments: [{ siteLabel: "Fe1", frame: "cartesian" as const, components: [0, 0, 1] as const }] };
    const hard: Axis = { xUnit: "q", radiation: { kind: "xray", wavelength: 0.2 }, step: 0.01 };
    for (const [p, a, width] of [[pattern(NEUTRONS, 172, 178), 2 * atAngle(171.2), 0.4], [pattern(hard, 25.5, 30), (20 * Math.PI) / 25.3, 0.05]] as const) {
      const extra = iron(a, "b");
      const all = [rows([["peakWidth", width], ["background", 100, "0"]]), rows([["scale", 1]], "a", "a"), rows([["scale", 1]], "b", "b")];
      const params = all.flatMap((r) => r.params);
      const bindings = all.flatMap((r) => r.bindings);
      const phases = [{ structure: extra, id: "b" }];
      const fit = buildMagneticPowderProblem(primary, magnetic, p, params, bindings, PSEUDO_VOIGT, undefined, phases).calculate(startValues(params));
      const shown = magneticPowderComponents(primary, magnetic, p, params, bindings, PSEUDO_VOIGT, phases).yCalc;
      expect(fit[0]!, p.xUnit).toBeGreaterThanOrEqual(100);
      expect(gap(shown, Array.from(fit)), p.xUnit).toBeLessThan(1e-12);
    }
  });

  it("the lines left out between the data and 0.25 Å do not count towards the limit on the list's size", () => {
    const axis: Axis = { xUnit: "dSpacing", radiation: { kind: "xray", wavelength: 0.35 }, step: 0.0005 };
    const s = iron(14);
    const p = pattern(axis, 0.2, 0.205);
    const list: Row[] = [["scale", 1], ["peakWidth", 0.0025]];
    expect(() => generateReflections(s.cell, s.spaceGroup, 0.2, 0.255)).toThrow(/reflection families/);
    const inside = sumOf(() => true, 0.2, s, p, list, 0.205);
    const past = sumOf(() => true, 0.25, s, p, list, 0.256);
    expect(gap(curve(s, p, list), inside.map((v, i) => v + past[i]!))).toBeLessThan(1e-9);
    const { params, bindings } = rows(list);
    expect(pageReflectionLimit({ structure: s, pattern: p, extraPhases: [], powderParams: params, powderBindings: bindings }, null)).toBeNull();
  });

  it("a line that reaches over lines that do not is drawn at this end", () => {
    // Γ² = 100·tan²θ − 80·tanθ + 16.0001 (centidegrees² × 10⁻⁴): broad at low angle, sharp near 43.6°, where it does not reach data from 45°.
    const list: Row[] = [["scale", 1], ["profileU", 1000000], ["profileV", -800000], ["profileW", 160001], ["profileX", 0], ["profileY", 0]];
    const s = iron(4.5, "s", WL / 2 / Math.sin((43.6 * Math.PI) / 360)); // (100) at 19.7°, (001) at 43.6°
    expectSame(NEUTRONS, s, [45, 50], [10, 50], list);
    const { params, bindings } = rows(list);
    const applied = applyParameters(s, bindings, startValues(params));
    const reach = (d: number): number => { const [q] = placePeaks(pattern(NEUTRONS, 45, 50), applied, [{ d, intensity: 1 }]); return q!.center + 20 * q!.fwhm; };
    expect(reach(4.5)).toBeGreaterThan(45);
    expect(reach(s.cell.c)).toBeLessThan(45);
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

  it("a line outside the data takes no intensity where its peak is not drawn: past 20 widths, and less from 16", () => {
    const { params, bindings } = rows([["scale", 1], ["peakWidth", 0.0001], ["profileX", 25], ["profileY", 0]]);
    const p = pattern(NEUTRONS, 24.7, 28.1); // (100) at 19.712°, 0.25° wide: its peak ends at 24.79°
    const y = powderCurves(cubic, p, params, bindings, PSEUDO_VOIGT).yCalc;
    const table = powderReflectionObsCalc(cubic, { ...p, points: p.points.map((q, i) => ({ ...q, yObs: y[i]! })) }, params, bindings, PSEUDO_VOIGT);
    expect(table.length).toBeGreaterThan(0);
    for (const r of table) expect(Math.abs(r.iObs / r.iCalc - 1), `${r.h}${r.k}${r.l}`).toBeLessThan(1e-6);
  });

  it("lines of one d that rounding puts on both sides of the data's end share the observed intensity", () => {
    // (900), (841), (744) and their like in a 9 Å cell: d = 1 Å, where the data begin, but 1/d² differs in the last digit.
    const nine = iron(9);
    const { params, bindings } = rows([["scale", 1], ["peakWidth", 0.003]]);
    const p = pattern({ xUnit: "dSpacing", radiation: NEUTRONS.radiation, step: 0.001 }, 1, 1.1);
    const atEnd = generateReflections(nine.cell, nine.spaceGroup, 0.99, 1.1).filter((r) => r.h ** 2 + r.k ** 2 + r.l ** 2 === 81);
    expect(atEnd).toHaveLength(51);
    const y = powderCurves(nine, p, params, bindings, GAUSS).yCalc;
    const table = powderReflectionObsCalc(nine, { ...p, points: p.points.map((q, i) => ({ ...q, yObs: y[i]! })) }, params, bindings, GAUSS);
    const rowsAtEnd = table.filter((r) => r.h ** 2 + r.k ** 2 + r.l ** 2 === 81).length;
    expect(rowsAtEnd).toBeGreaterThan(0);
    expect(rowsAtEnd).toBeLessThan(51);
    for (const r of table) expect(Math.abs(r.iObs / r.iCalc - 1), `${r.h}${r.k}${r.l}`).toBeLessThan(1e-6);
  });
});
