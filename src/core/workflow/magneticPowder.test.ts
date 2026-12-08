import { describe, it, expect } from "vitest";
import type { PowderPattern } from "@/core/diffraction/types";
import type { ParameterBinding, RefinementParameter } from "@/core/refinement/types";
import { refine } from "@/core/refinement/engine";
import { buildMagneticPowderProblem, magneticComponentCurve, magneticPowderComponents } from "@/core/workflow/magneticPowder";
import { exampleMagnetic, magneticParameters, magneticBindings } from "@/examples/mn3gaMagnetic";
import { satelliteIntensities } from "@/core/magnetic/powderAverage";
import { magneticStructureFactorEvaluator } from "@/core/magnetic/structureFactor";
import { lorentzPolarization, marchDollase } from "@/core/diffraction/intensity";

const neutron = { kind: "neutron" as const, wavelength: 1.54 };

describe("magnetic powder refinement (Phase 7)", () => {
  const { structure, magnetic } = exampleMagnetic();
  const grid = Array.from({ length: 500 }, (_, i) => 10 + (i * 100) / 500);

  // Parameters: moments (from example) + scales + width, all bound to the pattern/model.
  const baseParams = magneticParameters(magnetic);
  const bindings: ParameterBinding[] = [
    ...magneticBindings(magnetic).filter((b) => b.kind !== "scale" && b.kind !== "magneticScale"),
    { parameterId: "scaleN", kind: "scale", targetId: structure.id },
    { parameterId: "scaleM", kind: "magneticScale", targetId: magnetic.id },
    { parameterId: "width", kind: "peakWidth", targetId: "pat" },
  ];
  const withScales = (scaleM: number): RefinementParameter[] => [
    ...baseParams.filter((p) => p.id !== "scaleN" && p.id !== "scaleM").map((p) => ({ ...p, fixed: true })),
    { id: "scaleN", label: "sN", kind: "scale", value: 1, initialValue: 1, fixed: true },
    { id: "scaleM", label: "sM", kind: "magneticScale", value: scaleM, initialValue: scaleM, fixed: false },
    { id: "width", label: "w", kind: "peakWidth", value: 0.6, initialValue: 0.6, fixed: true },
  ];

  const empty: PowderPattern = { id: "pat", name: "p", xUnit: "twoTheta", radiation: neutron, wavelength: 1.54, points: grid.map((x) => ({ x, yObs: 0 })) };
  const truth = magneticPowderComponents(structure, magnetic, empty, withScales(1), bindings);
  const obs: PowderPattern = { ...empty, points: grid.map((x, i) => ({ x, yObs: truth.yCalc[i]! })) };

  it("produces separable nuclear and magnetic pattern components", () => {
    expect(Math.max(...truth.yNuclear)).toBeGreaterThan(0);
    expect(Math.max(...truth.yMagnetic)).toBeGreaterThan(0);
    // Total is the sum of the two components.
    for (let i = 0; i < truth.yCalc.length; i++) {
      expect(truth.yCalc[i]!).toBeCloseTo(truth.yNuclear[i]! + truth.yMagnetic[i]!, 6);
    }
  });

  it("recovers the magnetic scale from a wrong start", () => {
    const problem = buildMagneticPowderProblem(structure, magnetic, obs, withScales(0.3), bindings);
    const result = refine(problem, { maxIterations: 25 });
    expect(result.parameters.scaleM).toBeCloseTo(1, 1);
  });

  // Regression: the nuclear + magnetic co-refinement ignored the fit-range knobs.
  it("a fit range zeroes the weight of out-of-range points (restricts the refinement)", () => {
    const range = { min: 30, max: 70 };
    const problem = buildMagneticPowderProblem(structure, magnetic, obs, withScales(1), bindings, { shape: "gaussian" }, range);
    grid.forEach((x, i) => {
      if (x < range.min || x > range.max) expect(problem.weights[i]).toBe(0);
      else expect(problem.weights[i]).toBeGreaterThan(0);
    });
    // No range → nothing masked (every point keeps a positive weight).
    const full = buildMagneticPowderProblem(structure, magnetic, obs, withScales(1), bindings);
    expect(Array.from(full.weights).every((w) => w > 0)).toBe(true);
  });
});

/**
 * The satellites are peaks of the same crystallites as the nuclear ones: they
 * take the sample's texture, the pattern's Lorentz factor (or none) and the
 * hkl-dependent widths. Each was once applied to the nuclear peaks alone.
 */
describe("magnetic satellites take the texture, the Lorentz factor and the hkl widths of the nuclear peaks", () => {
  const { structure, magnetic } = exampleMagnetic();
  const grid = Array.from({ length: 2000 }, (_, i) => 10 + (i * 100) / 2000);
  const pattern: PowderPattern = { id: "pat", name: "p", xUnit: "twoTheta", radiation: neutron, wavelength: 1.54, points: grid.map((x) => ({ x, yObs: 0 })) };
  const baseBindings: ParameterBinding[] = [
    ...magneticBindings(magnetic).filter((b) => b.kind !== "scale" && b.kind !== "magneticScale"),
    { parameterId: "scaleN", kind: "scale", targetId: structure.id },
    { parameterId: "width", kind: "peakWidth", targetId: "pat" },
  ];
  const baseParams = (width: number): RefinementParameter[] => [
    ...magneticParameters(magnetic).filter((p) => p.id !== "scaleN" && p.id !== "scaleM").map((p) => ({ ...p, fixed: true })),
    { id: "scaleN", label: "sN", kind: "scale", value: 1, initialValue: 1, fixed: true },
    { id: "width", label: "w", kind: "peakWidth", value: width, initialValue: width, fixed: true },
  ];
  const sum = (y: readonly number[]): number => y.reduce((t, v) => t + v, 0);

  it("texture: a line is Σ P_MD(α_Q)·|F_M⊥(Q)|² over its members, each at its own angle to the axis", () => {
    const po = { axis: [0, 0, 1] as [number, number, number], ratio: 0.7 };
    const evaluate = magneticStructureFactorEvaluator(structure, magnetic);
    const plain = satelliteIntensities(structure, magnetic, 1.0, 20);
    const textured = satelliteIntensities(structure, magnetic, 1.0, 20, po);
    expect(textured.length).toBe(plain.length);
    let moved = 0;
    textured.forEach((line, i) => {
      const direct = line.members.reduce((t, m) => t + marchDollase(structure.cell, po.axis, m[0], m[1], m[2], po.ratio) * evaluate(m[0], m[1], m[2]).squared, 0);
      expect(Math.abs(line.squared - direct)).toBeLessThanOrEqual(1e-12 * Math.max(direct, 1));
      if (plain[i]!.squared > 1e-6 && Math.abs(line.squared / plain[i]!.squared - 1) > 0.02) moved++;
    });
    expect(moved).toBeGreaterThan(0);
    // No texture (r = 1) is the plain sum, bit for bit.
    expect(satelliteIntensities(structure, magnetic, 1.0, 20, { axis: po.axis, ratio: 1 })).toEqual(plain);
  });

  it("texture reaches the pattern's magnetic curve (the March coefficient was in the cache key, and never applied)", () => {
    const bindings: ParameterBinding[] = [...baseBindings, { parameterId: "po", kind: "poRatio", targetId: "pat", axis: [0, 0, 1] }];
    const withPo = (ratio: number): RefinementParameter[] => [...baseParams(0.6), { id: "po", label: "MD", kind: "poRatio", value: ratio, initialValue: ratio, fixed: true }];
    const untextured = magneticPowderComponents(structure, magnetic, pattern, baseParams(0.6), baseBindings).yMagnetic;
    const atOne = magneticPowderComponents(structure, magnetic, pattern, withPo(1), bindings).yMagnetic;
    const textured = magneticPowderComponents(structure, magnetic, pattern, withPo(0.7), bindings).yMagnetic;
    expect(atOne).toEqual(untextured);
    const change = Math.max(...textured.map((v, i) => Math.abs(v - untextured[i]!))) / Math.max(...untextured);
    expect(change).toBeGreaterThan(0.02);
    // The refinement problem draws the same curve the components show.
    const problem = buildMagneticPowderProblem(structure, magnetic, pattern, withPo(0.7), bindings);
    const values = Object.fromEntries(withPo(0.7).map((p) => [p.id, p.value]));
    const total = magneticPowderComponents(structure, magnetic, pattern, withPo(0.7), bindings).yCalc;
    Array.from(problem.calculate(values)).forEach((v, i) => expect(v).toBeCloseTo(total[i]!, 8));
  });

  it("an already Lorentz-corrected pattern: no Lorentz factor on the satellites either", () => {
    // Narrow peaks, so one line stands alone at the curve's maximum.
    const withLp = magneticPowderComponents(structure, magnetic, pattern, baseParams(0.05), baseBindings, { shape: "gaussian" }).yMagnetic;
    const without = magneticPowderComponents(structure, magnetic, pattern, baseParams(0.05), baseBindings, { shape: "gaussian", lorentz: false }).yMagnetic;
    const iMax = without.indexOf(Math.max(...without));
    expect(without[iMax]!).toBeGreaterThan(0);
    const d = 1.54 / (2 * Math.sin((grid[iMax]! * Math.PI) / 360));
    const ratio = withLp[iMax]! / without[iMax]!;
    expect(ratio / lorentzPolarization(neutron, d)).toBeCloseTo(1, 2);
    expect(ratio).toBeGreaterThan(2); // it was 1: the flag reached the nuclear peaks only
    // The overlay curve reads the same flag.
    const overlay = magneticComponentCurve(structure, magnetic, pattern, baseParams(0.05), baseBindings, { shape: "gaussian", lorentz: false });
    expect(overlay).toEqual(without);
  });

  it("Stephens strain broadens the satellites as it does the nuclear peaks (same area, lower and wider)", () => {
    const strain: ParameterBinding[] = [0, 1, 2].map((i) => ({ parameterId: `st${i}`, kind: "stephensStrain", targetId: "pat", targetKey: String(i) }));
    const withStrain = (s: number): RefinementParameter[] => [
      ...baseParams(0.3),
      ...[0, 1, 2].map((i): RefinementParameter => ({ id: `st${i}`, label: `S${i}`, kind: "stephensStrain", value: s, initialValue: s, fixed: true })),
    ];
    const sharp = magneticPowderComponents(structure, magnetic, pattern, withStrain(0), [...baseBindings, ...strain]);
    const strained = magneticPowderComponents(structure, magnetic, pattern, withStrain(2e-5), [...baseBindings, ...strain]);
    expect(Math.max(...strained.yNuclear)).toBeLessThan(0.9 * Math.max(...sharp.yNuclear));
    expect(Math.max(...strained.yMagnetic)).toBeLessThan(0.9 * Math.max(...sharp.yMagnetic));
    expect(sum(strained.yMagnetic) / sum(sharp.yMagnetic)).toBeCloseTo(1, 1);
  });
});
