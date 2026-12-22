import { describe, it, expect } from "vitest";
import type { StructureModel } from "@/core/crystal/types";
import type { PowderPattern } from "@/core/diffraction/types";
import type { InstrumentParameters } from "@/core/diffraction/instrument";
import type { LinearRestraint, ParameterBinding, RefinementParameter } from "@/core/refinement/types";
import { parseCif } from "@/parsers/cif";
import { buildPowderSpec } from "@/app/powderSpec";
import { buildMultiPhaseSpec } from "@/app/multiPhaseSpec";
import { applyParameters } from "@/core/workflow/apply";
import { resolveTies } from "@/core/refinement/constraints";
import { computeAgreementFactors } from "@/core/refinement/factors";
import { excludedPointMask } from "@/core/refinement/pointSelection";
import { evaluateBackground } from "@/core/diffraction/background";
import { refine } from "@/core/refinement/engine";
import { phaseBindingsFor } from "@/core/workflow/multiPhase";
import { buildPowderProblem, powderCurves, powderMeasurement, reflectionRange, startValues, type MeasuredPhase, type PowderProfile } from "@/core/workflow/powder";

/**
 * One powder pattern of a measurement (`powderMeasurement`): the pattern the
 * fit minimizes, the curve that is drawn and the points that count come from
 * one place, so they agree by construction, not by convention.
 *
 * Known truth: silicon, alone and with rock-salt MnO as a second phase, on an
 * invented time-of-flight bank (difC 9000 µs/Å, difA −3 µs/Å², difB 0.5 µs·Å,
 * Zero −4 µs; d 0.25–3.3 Å). The pattern is
 * the model's own at known values, so a fit from a moved start has to return
 * those values. The first 40 points are a GSAS-style excluded plateau (a
 * constant −3), and the fit window is narrower than the pattern.
 */

const SI = `data_si
_cell_length_a 5.431
_cell_length_b 5.431
_cell_length_c 5.431
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
_symmetry_space_group_name_H-M "F d -3 m:1"
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
_atom_site_U_iso_or_equiv
Si1 Si 0 0 0 0.0063
`;
const MNO = `data_MnO
_cell_length_a 4.446
_cell_length_b 4.446
_cell_length_c 4.446
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
_symmetry_space_group_name_H-M "F m -3 m"
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
_atom_site_U_iso_or_equiv
Mn1 Mn 0 0 0 0.006
O1 O 0.5 0.5 0.5 0.006
`;

// The bank's calibration, every term of it present: T(d) = difC·d + difA·d² + difB/d + Zero.
const DIFC = 9000; // µs/Å
const DIFA = -3; // µs/Å²
const DIFB = 0.5; // µs·Å
const ZERO = -4; // µs
const INSTRUMENT: InstrumentParameters = { kind: "tof", difC: DIFC, difA: DIFA, difB: DIFB, zero: ZERO, alpha: 0.6, beta0: 0.04, beta1: 0.005, sig1: 30 };
/** The time of flight (µs) of a d-spacing (Å) on this bank, written out here: not the code under test. */
const tofOf = (d: number): number => DIFC * d + DIFA * d * d + DIFB / d + ZERO;
const PLATEAU = 40;
const WINDOW = { min: 4000, max: 26000 };

/** The bank's points with nothing observed yet. */
function emptyPattern(): PowderPattern {
  const points = [];
  for (let t = DIFC * 0.25; t <= DIFC * 3.3; t *= 1.0009) points.push({ x: t, yObs: 0, sigma: 1 });
  return { id: "bank", name: "bank", xUnit: "tof", radiation: { kind: "neutron-tof" }, points } as PowderPattern;
}

interface Model {
  readonly phases: MeasuredPhase[];
  readonly pattern: PowderPattern;
  /** The rows at the known values. */
  readonly truth: RefinementParameter[];
  readonly profile: PowderProfile;
}

/** The rows of a spec at the known values: each scale and the flat background set, the rest as the spec seeds them. */
const atTruth = (params: readonly RefinementParameter[]): RefinementParameter[] => {
  let scales = 0;
  return params.map((p) => {
    const value = p.kind === "scale" ? [50, 12][scales++]! : p.kind === "background" ? (p.id.endsWith("0") ? 20 : 0) : p.value;
    return { ...p, value, initialValue: value };
  });
};

/** The pattern a model gives at its known values (whole pattern, no window), with the plateau written over its first points. */
function observed(phases: MeasuredPhase[], truth: RefinementParameter[], profile: PowderProfile): PowderPattern {
  const empty = emptyPattern();
  const y = powderMeasurement({ pattern: empty, phases, parameters: truth, profile }).curvesAt(startValues(truth)).yCalc;
  return { ...empty, points: empty.points.map((p, i) => (i < PLATEAU ? { x: p.x, yObs: -3 } : { x: p.x, yObs: y[i]!, sigma: Math.sqrt(Math.max(y[i]!, 1)) })) };
}

function onePhase(change: (p: RefinementParameter) => RefinementParameter = (p) => p): Model {
  const si = parseCif(SI, "si");
  const spec = buildPowderSpec(si, emptyPattern(), INSTRUMENT, true, 2);
  const truth = atTruth(spec.params).map(change);
  // One phase: every binding acts on it, as given.
  const phases = [{ structure: si, bindings: spec.bindings }];
  return { phases, pattern: observed(phases, truth, spec.profile), truth, profile: spec.profile };
}

function twoPhases(): Model {
  const structures: StructureModel[] = [parseCif(SI, "si"), parseCif(MNO, "mno")];
  const spec = buildMultiPhaseSpec(structures, emptyPattern(), INSTRUMENT, 2);
  const truth = atTruth(spec.params);
  // Several phases: each takes its own rows and the shared instrument rows.
  const phases = structures.map((structure) => ({ structure, bindings: phaseBindingsFor(spec.bindings, structure.id) as ParameterBinding[] }));
  return { phases, pattern: observed(phases, truth, spec.profile), truth, profile: spec.profile };
}

/** The rows a fit starts from: scales and cells moved off the truth and free, with the background; the rest held. */
const movedStart = (truth: readonly RefinementParameter[]): RefinementParameter[] =>
  truth.map((p) => {
    if (p.expression) return p;
    if (p.kind === "scale") return { ...p, value: p.value * 0.9, fixed: false };
    if (p.kind === "cellLength") return { ...p, value: p.value + 0.003, fixed: false };
    return { ...p, fixed: p.kind !== "background" };
  });

const same = (a: ArrayLike<number>, b: ArrayLike<number>, what: string): void => {
  expect(a.length, what).toBe(b.length);
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) expect.fail(`${what}, point ${i}: ${a[i]} is not ${b[i]}`);
};

describe.each([
  ["one phase", onePhase],
  ["two phases", twoPhases],
])("a measurement of %s: fitted, drawn and scored from the same pattern", (_name, make) => {
  const model = make();
  const start = movedStart(model.truth);
  const measurement = powderMeasurement({ pattern: model.pattern, phases: model.phases, parameters: start, profile: model.profile, window: WINDOW });
  const n = model.pattern.points.length;

  it("weighs in the fit exactly the points it scores at the starting values: inside the window, off the plateau", () => {
    const scored = measurement.scored(startValues(start));
    same(measurement.problem.weights, scored.weights, "the problem's weights and the scored weights");
    expect(scored.window).toEqual(WINDOW);
    const excluded = excludedPointMask(model.pattern.points.map((p) => p.yObs), model.pattern.points);
    let counted = 0;
    model.pattern.points.forEach((p, i) => {
      const inside = !excluded[i] && p.x >= WINDOW.min && p.x <= WINDOW.max;
      expect(scored.weights[i]! > 0, `point ${i}`).toBe(inside);
      // w = 1/σ² with the point's own σ.
      if (inside) expect(scored.weights[i]).toBe(1 / (p.sigma! * p.sigma!));
      if (inside) counted++;
    });
    expect(counted).toBeGreaterThan(1500);
    expect(excluded.filter(Boolean)).toHaveLength(PLATEAU);
  });

  it("draws the pattern the fit calculates, bit for bit, at any values", () => {
    const base = startValues(start);
    const scale = start.find((p) => p.kind === "scale")!;
    const cell = start.find((p) => p.kind === "cellLength")!;
    for (const values of [base, { ...base, [scale.id]: scale.value * 1.3 }, { ...base, [cell.id]: cell.value * 1.0004 }, base]) {
      const curves = measurement.curvesAt(values);
      same(curves.yCalc, measurement.problem.calculate(values), "the drawn and the fitted pattern");
      same(curves.diff, curves.yObs.map((o, i) => o - curves.yCalc[i]!), "the difference curve");
      expect(curves.x).toEqual(model.pattern.points.map((p) => p.x));
    }
  });

  it("draws the background on the extent of all the pattern's points, not of the window", () => {
    const xs = model.pattern.points.map((p) => p.x);
    expect(measurement.background).toEqual({ basis: model.profile.backgroundType ?? "chebyshev", domain: { min: xs[0], max: xs[n - 1] } });
    expect(measurement.background.domain.min).toBeLessThan(WINDOW.min);
    expect(measurement.background.domain.max).toBeGreaterThan(WINDOW.max);
    // A sloping background, so that the domain matters: c0 + c1·T1(t), t = −1 at the first point and +1 at the last.
    const sloped = { ...startValues(start), bkg0: 20, bkg1: 5 };
    const { yBackground } = measurement.curvesAt(sloped);
    same(yBackground!, xs.map((x) => evaluateBackground(x, [20, 5], measurement.background.basis, xs[0]!, xs[n - 1]!)), "the background");
    expect(yBackground![0]).toBeCloseTo(15, 12);
    expect(yBackground![n - 1]).toBeCloseTo(25, 12);
  });

  it("returns the known values from a moved start, with the agreement of the scored points", () => {
    const result = refine(measurement.problem, { maxIterations: 30 });
    expect(result.status).toBe("converged");
    for (const p of model.truth.filter((r) => r.kind === "scale" || r.kind === "cellLength")) {
      expect(Math.abs(result.parameters[p.id]! / p.value - 1), p.id).toBeLessThan(1e-7);
    }
    expect(result.agreement.rWeighted).toBeLessThan(1e-6);
    // The engine's wR is the drawn curve against the scored points, which these raw counts (σ = √y) weigh by that curve: the same numbers, so the same double.
    const final = { ...startValues(start), ...result.parameters };
    const free = start.filter((p) => !p.fixed && !p.expression).length;
    const curve = Float64Array.from(measurement.curvesAt(final).yCalc);
    const weights = measurement.problem.weightsAt!(curve);
    expect(weights.map((w) => (w > 0 ? 1 : 0))).toEqual(measurement.scored(startValues(start)).weights.map((w) => (w > 0 ? 1 : 0)));
    const agreement = computeAgreementFactors(Float64Array.from(model.pattern.points.map((p) => p.yObs)), curve, weights, free);
    expect(Object.is(agreement.rWeighted, result.agreement.rWeighted)).toBe(true);
    expect(Object.is(agreement.goodnessOfFit, result.agreement.goodnessOfFit)).toBe(true);
  });
});

describe("the points that count follow the values they are asked at", () => {
  // β = 0.04 + β₁/d⁴ is ≤ 0 below d = (−β₁/0.04)^¼: no peak is defined there, the list stops, and the points below are left out.
  const stopAt = (beta1: number): number => (-beta1 / 0.04) ** 0.25;
  const model = onePhase((p) => (p.id === "tof_beta1" ? { ...p, value: -0.002, initialValue: -0.002 } : p));
  const measurement = powderMeasurement({ pattern: model.pattern, phases: model.phases, parameters: model.truth, profile: model.profile });
  const start = startValues(model.truth);
  const applied = applyParameters(model.phases[0]!.structure, model.phases[0]!.bindings, resolveTies(model.truth, start));

  it("narrows the scored window to where the reflection list reaches, at the position of that d", () => {
    const range = reflectionRange(model.pattern, applied);
    expect(range.stop).toBe("profile");
    expect(range.fittedFrom!).toBeGreaterThanOrEqual(stopAt(-0.002));
    const scored = measurement.scored(start);
    expect(scored.window).toEqual({ min: measurement.xAt(range.fittedFrom!, start) });
    // The cut is the time of flight of that d, with every term of the calibration.
    expect(scored.window!.min).toBeCloseTo(tofOf(range.fittedFrom!), 9);
    model.pattern.points.forEach((p, i) => expect(scored.weights[i]! > 0, `point ${i}`).toBe(i >= PLATEAU && p.x >= scored.window!.min!));
    same(measurement.problem.weights, scored.weights, "the problem's weights and the scored weights");
  });

  it("scores other points at other values, while the fit keeps those of its start", () => {
    // With β₁ twice as negative the profile stops at a longer d, so fewer points count there.
    const later = { ...start, tof_beta1: -0.004 };
    const scoredLater = measurement.scored(later);
    expect(measurement.dAt(scoredLater.window!.min!, later)).toBeGreaterThanOrEqual(stopAt(-0.004));
    expect(scoredLater.window!.min!).toBeGreaterThan(measurement.scored(start).window!.min!);
    const count = (w: Float64Array): number => w.reduce((k, v) => k + (v > 0 ? 1 : 0), 0);
    expect(count(scoredLater.weights)).toBeLessThan(count(measurement.problem.weights));
    same(measurement.problem.weights, measurement.scored(start).weights, "the problem's weights and the scored weights at its start");
  });
});

describe("a d-spacing and its position on the pattern's axis", () => {
  it("time of flight: T(d) = difC·d + difA·d² + difB/d + Zero, every term, and back", () => {
    const model = onePhase();
    const measurement = powderMeasurement({ pattern: model.pattern, phases: model.phases, parameters: model.truth, profile: model.profile });
    const start = startValues(model.truth);
    // By hand, with difC 9000 µs/Å, difA −3 µs/Å², difB 0.5 µs·Å, Zero −4 µs:
    //   d = 0.5 Å:   4500 − 0.75 + 1    − 4 =  4496.25 µs
    //   d = 1 Å:     9000 − 3    + 0.5  − 4 =  8993.5  µs
    //   d = 2 Å:    18000 − 12   + 0.25 − 4 = 17984.25 µs
    for (const [d, t] of [[0.5, 4496.25], [1, 8993.5], [2, 17984.25]] as const) {
      expect(tofOf(d)).toBe(t);
      expect(measurement.xAt(d, start)).toBe(t);
      expect(measurement.dAt(t, start)).toBeCloseTo(d, 9);
    }
    for (const d of [0.31, 1.9201, 3.1]) {
      expect(measurement.xAt(d, start)).toBeCloseTo(tofOf(d), 9);
      expect(measurement.dAt(measurement.xAt(d, start), start)).toBeCloseTo(d, 9);
    }
    // The calibration and the zero are the rows', at the values asked. At 1 Å, 8993.5 µs with the bank's own:
    expect(measurement.xAt(1, { ...start, zero: ZERO + 1 })).toBe(8994.5); // one µs more on the zero row
    expect(measurement.xAt(1, { ...start, tof_difA: 0 })).toBe(8996.5); // without difA
    expect(measurement.xAt(1, { ...start, tof_difB: 0 })).toBe(8993); // without difB
    expect(measurement.dAt(8994.5, { ...start, zero: ZERO + 1 })).toBeCloseTo(1, 9);
  });

  it("constant wavelength: 2θ(d) = 2·asin(λ/2d) + zero, and back", () => {
    // λ = 1.5 Å, zero = 0.05°. d = 1.5 Å: sin θ = λ/2d = 0.5, so 2θ = 60° and the position 60.05°; d = λ/√2: 2θ = 90°, the position 90.05°.
    const si = parseCif(SI, "si");
    const points = [];
    for (let twoTheta = 10; twoTheta <= 150; twoTheta += 0.05) points.push({ x: twoTheta, yObs: 100, sigma: 10 });
    const pattern = { id: "cw", name: "cw", xUnit: "twoTheta", radiation: { kind: "neutron", wavelength: 1.5 }, points } as PowderPattern;
    const spec = buildPowderSpec(si, pattern, { kind: "constantWavelength", wavelength: 1.5, zero: 0.05, u: 0.2, v: -0.04, w: 0.02 }, true, 2);
    const measurement = powderMeasurement({ pattern, phases: [{ structure: si, bindings: spec.bindings }], parameters: spec.params, profile: spec.profile });
    const values = startValues(spec.params);
    expect(values.zero).toBe(0.05);
    expect(measurement.xAt(1.5, values)).toBeCloseTo(60.05, 10);
    expect(measurement.xAt(1.5 / Math.SQRT2, values)).toBeCloseTo(90.05, 10);
    expect(measurement.dAt(60.05, values)).toBeCloseTo(1.5, 10);
    expect(measurement.dAt(90.05, values)).toBeCloseTo(1.5 / Math.SQRT2, 10);
    // The zero is the row's: with none, the same d sits at 60°.
    expect(measurement.xAt(1.5, { ...values, zero: 0 })).toBeCloseTo(60, 10);
  });
});

describe("the single-phase builder and its curves are the measurement's", () => {
  const model = onePhase();
  const start = movedStart(model.truth).map((p) => (p.kind === "bIso" ? { ...p, fixed: false } : p));
  const { structure, bindings } = model.phases[0]!;
  const spec = { pattern: model.pattern, phases: model.phases, parameters: start, profile: model.profile, window: WINDOW };
  const values = startValues(start);
  const restraint: LinearRestraint = { id: "b", label: "B(Si) = 0.5", target: 0.5, sigma: 0.05, terms: [{ parameterId: start.find((p) => p.kind === "bIso")!.id, coefficient: 1 }] };

  it("buildPowderProblem is the measurement's problem, with the closed-form columns", () => {
    const built = buildPowderProblem(structure, model.pattern, start, bindings, model.profile, [], WINDOW);
    const own = powderMeasurement({ ...spec, analyticColumns: true }).problem;
    same(built.weights, own.weights, "weights");
    same(built.observations, own.observations, "observations");
    same(built.calculate(values), own.calculate(values), "the calculated pattern");
    expect(built.dataLength).toBe(model.pattern.points.length);
    const free = start.filter((p) => !p.fixed && !p.expression);
    const columns = built.analyticColumns!(free, free.map((p) => p.value));
    // B_iso has a closed-form column; scale, background and cell do not.
    expect(columns.map((c, i) => (c ? free[i]!.kind : null)).filter(Boolean)).toEqual(["bIso"]);
    same(columns.find((c) => c)!, own.analyticColumns!(free, free.map((p) => p.value)).find((c) => c)!, "the B_iso column");
  });

  it("offers the closed-form columns only when asked, for one phase, without restraints", () => {
    expect(powderMeasurement(spec).problem.analyticColumns).toBeUndefined();
    expect(powderMeasurement({ ...spec, analyticColumns: true, restraints: [restraint] }).problem.analyticColumns).toBeUndefined();
    expect(buildPowderProblem(structure, model.pattern, start, bindings, model.profile, [restraint], WINDOW).analyticColumns).toBeUndefined();
    const two = twoPhases();
    expect(powderMeasurement({ pattern: two.pattern, phases: two.phases, parameters: two.truth, profile: two.profile, analyticColumns: true }).problem.analyticColumns).toBeUndefined();
  });

  it("puts a restraint after the pattern's points: its target, its weight 1/σ², and Σ c·p as its calculated value", () => {
    const n = model.pattern.points.length;
    const problem = powderMeasurement({ ...spec, restraints: [restraint] }).problem;
    expect(problem.dataLength).toBe(n);
    expect(problem.observations).toHaveLength(n + 1);
    expect(problem.observations[n]).toBe(0.5);
    expect(problem.weights[n]).toBe(1 / (0.05 * 0.05));
    const calc = problem.calculate(values);
    expect(calc[n]).toBe(values[restraint.terms[0]!.parameterId]);
    same(calc.subarray(0, n), powderMeasurement(spec).problem.calculate(values), "the pattern's points");
  });

  it("powderCurves is the measurement's curves at the rows' own values", () => {
    const drawn = powderCurves(structure, model.pattern, start, bindings, model.profile, WINDOW);
    const own = powderMeasurement(spec).curvesAt(values);
    for (const key of ["x", "yObs", "yCalc", "yBackground", "diff"] as const) same(drawn[key]!, own[key]!, key);
  });
});
