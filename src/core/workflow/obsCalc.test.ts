import { describe, it, expect } from "vitest";
import { buildSpaceGroup } from "@/core/crystal/spaceGroups";
import type { StructureModel } from "@/core/crystal/types";
import { diagnoseFit } from "@/core/diagnostics/fitDiagnosis";
import { phaseAgreement, worstReflections } from "@/core/diagnostics/powderValidation";
import { powderPlotData } from "@/core/export/plotData";
import { pseudoVoigt, tchPseudoVoigt } from "@/core/diffraction/profile";
import type { PowderPattern } from "@/core/diffraction/types";
import type { ParameterBinding, RefinementParameter } from "@/core/refinement/types";
import { exampleStructure } from "@/examples/mn3ga";
import { mn3gaPowgenExample } from "@/examples/mn3gaPowgen";
import { buildSyntheticPowder } from "@/examples/synthetic";
import { buildPowderSpec } from "@/app/powderSpec";
import { exampleMagnetic, magneticParameters, magneticBindings } from "@/examples/mn3gaMagnetic";
import { buildStructureRefinement } from "@/core/workflow/structureRefinement";
import { powderCurves, powderPointWeights, type PowderProfile } from "@/core/workflow/powder";
import { magneticPowderComponents } from "@/core/workflow/magneticPowder";
import { powderReflectionObsCalc, type ReflectionObsCalc } from "@/core/workflow/obsCalc";

describe("Bragg agreement over fitted points", () => {
  const carbon: StructureModel = {
    id: "c", name: "C", spaceGroup: buildSpaceGroup(221),
    cell: { a: 1, b: 1, c: 1, alpha: 90, beta: 90, gamma: 90 },
    sites: [{ label: "C", element: "C", position: [0, 0, 0], occupancy: 1, adp: { kind: "isotropic", bIso: 0 } }],
  };
  // λ = a puts 100 at 60° and 110 at 90°. Six 100 equivalents, b = 6.646 fm,
  // unit scale and a unit-area Gaussian of width 0.1° at half height.
  const height = 6 * 6.646 ** 2 * 20 * Math.sqrt(Math.LN2 / Math.PI);
  const profile: PowderProfile = { shape: "gaussian", lorentz: false };
  const pattern: PowderPattern = {
    id: "p", name: "p", xUnit: "twoTheta", radiation: { kind: "neutron", wavelength: 1 },
    points: [
      { x: 59.95, yObs: height / 2 }, { x: 60, yObs: height },
      ...[89.9, 89.95, 90, 90.05, 90.1].map((x) => ({ x, yObs: -3 })),
    ],
  };

  it("drops the wholly masked 110 and leaves perfect agreement at 100", () => {
    const rows = powderReflectionObsCalc(carbon, pattern, [], [], profile);
    expect(phaseAgreement(rows)).toMatchObject([{ reflections: 1, rBragg: expect.closeTo(0, 10), rF: expect.closeTo(0, 10) }]);
  });

  const angles = Array.from({ length: 81 }, (_, i) => 60 + (i - 40) / 100);

  it("attributes the fitted shoulders of a masked 100 without counting its intensity", () => {
    const yCalc = angles.map((_, i) => height * 2 ** (-(((i - 40) / 5) ** 2)));
    const points = angles.map((x, i) => {
      const offset = Math.abs(i - 40);
      return { x, yObs: offset <= 3 ? -3 : yCalc[i]! + (offset <= 8 ? 20 : 0), sigma: 2 };
    });
    const data = { ...pattern, points };
    const misfit = { yCalc, sigma: points.map((p) => p.sigma), include: points.map((p) => p.yObs !== -3) };
    const reflections = powderReflectionObsCalc(carbon, data, [], [], profile, null, null, [], "rietveld", misfit);
    const dx = diagnoseFit({
      ...misfit, reflections, x: angles, yObs: points.map((p) => p.yObs), nParams: 0, phases: [carbon],
      twoTheta: true, xOf: () => 60, d: angles.map((x) => 0.5 / Math.sin(x * Math.PI / 360)),
    });
    expect(dx.validation.chi2).toBeCloseTo(1000);
    expect.soft(dx.worst).toMatchObject([{ d: 1, share: 1 }]);
    expect.soft(dx.causes).toMatchObject([{ id: "structure", share: 1 }]);
    expect(worstReflections(reflections, dx.validation.chi2)).toMatchObject([{ share: 1, signature: "under" }]);
    expect(phaseAgreement(reflections)).toEqual([]);
    expect(powderReflectionObsCalc(carbon, data, [], [], profile)).toEqual([]);
  });

  it("has no Bragg or F ratio when only background is observed in the fit", () => {
    const points = angles.map((x) => ({ x, yObs: x < 59.95 ? 120 : 100 }));
    const data = { ...pattern, points };
    const spec = buildStructureRefinement(carbon, data, { scale: 0.002, backgroundTerms: 1 });
    const params = spec.params.map((p) => p.kind === "background" ? { ...p, value: 100 } : p);
    const rows = powderReflectionObsCalc(carbon, data, params, spec.bindings, profile, null, { min: 59.95, max: 60.4 });
    expect(rows).toMatchObject([{ iObs: 0, iCalc: expect.closeTo(53.0032, 4) }]);
    expect(phaseAgreement(rows)).toMatchObject([{ reflections: 1, rBragg: undefined, rF: undefined }]);
  });

  const tof = { difC: 10000, alpha1: 0.1, beta0: 0.1, sig0: 25, sig1: 0 };
  function scan(start: number, length: number): PowderPattern {
    const points = Array.from({ length }, (_, i) => ({ x: start + 2 * i, yObs: 10 }));
    return { ...pattern, xUnit: "tof", radiation: { kind: "neutron-tof" }, points };
  }

  it.each([[9841, 10000], [10000, 10159]])("keeps the mirrored half of a TOF peak from %i to %i", (min, max) => {
    const data = scan(9841, 160);
    const { params, bindings } = buildStructureRefinement(carbon, data, { tof, backgroundTerms: 0 });
    const rows = powderReflectionObsCalc(carbon, data, params, bindings, profile, null, { min, max });
    expect(rows).toMatchObject([{ d: 1, iObs: expect.closeTo(1600, 9) }]);
  });

  it.each([
    { range: { min: 9900, max: 10100 }, fitted: 100, displayed: 38, fraction: 1 },
    { range: null, fitted: 160, displayed: 38, fraction: 1 },
    { range: { min: 10000, max: 10159 }, fitted: 80, displayed: 19, fraction: 0.5 },
  ])("uses all $fitted fitted TOF points for agreement and only $displayed for χ²", ({ range, fitted, displayed, fraction }) => {
    const data = scan(9841, 160);
    const { params, bindings } = buildStructureRefinement(carbon, data, { tof, backgroundTerms: 1 });
    const background = (value: number) => params.map((p) => p.kind === "background" ? { ...p, value } : p);
    const peak = powderCurves(carbon, data, background(0), bindings, profile).yCalc;
    const bg = -0.02 * Math.max(...peak);
    const yCalc = peak.map((y) => y + bg);
    const chi2Include = data.points.map(({ x }, i) => (!range || (x >= range.min && x <= range.max)) && yCalc[i]! > 0);
    const sigma = peak.map(() => 2);
    const args = [carbon, data, background(bg), bindings, profile, null, range] as const;
    const rows = powderReflectionObsCalc(...args, [], "rietveld", { yCalc, sigma, chi2Include });

    const visible = yCalc.filter((_, i) => chi2Include[i]);
    expect(visible).toHaveLength(displayed);
    expect(rows[0]!.chi2).toBeCloseTo(visible.reduce((sum, y) => sum + ((10 - y) / 2) ** 2, 0), 8);
    // Six equivalents, step 2, one peak taking all net counts. Neglect the tiny tails
    // beyond ±100 for the hand estimate, then require exact agreement with the unmasked call.
    const ratio = (6 * 6.646 ** 2 / 2) * fraction / (fitted * (10 - bg));
    expect(phaseAgreement(rows)).toMatchObject([{
      reflections: 1, rBragg: expect.closeTo(1 - ratio, 4), rF: expect.closeTo(1 - Math.sqrt(ratio), 4),
    }]);
    expect(phaseAgreement(rows)).toEqual(phaseAgreement(powderReflectionObsCalc(...args)));
  });

  it.each([
    { start: 10001, profile },
    { start: 10101, profile: { shape: "tof" } },
  ] as const)("shares the TOF tail but reports no intensity for a scan starting at $start", ({ start, profile }) => {
    const data = scan(start, 100);
    const fitRange = { min: start, max: start + 150 };
    const { params, bindings } = buildStructureRefinement(carbon, data, { tof, backgroundTerms: 1 });
    const args = [carbon, data, params, bindings, profile, null, fitRange] as const;
    const curves = powderCurves(carbon, data, params, bindings, profile, fitRange);
    const intensities = powderReflectionObsCalc(...args);
    expect(intensities).toEqual([]);
    const rows = powderReflectionObsCalc(...args, [], "rietveld", { yCalc: curves.yCalc, sigma: curves.x.map(() => 1) });
    expect(phaseAgreement(rows)).toEqual([]);
    expect(rows).toMatchObject([{ misfitOnly: true }]);
    expect(rows[0]!.chi2).toBeGreaterThan(0);
    const file = powderPlotData({
      generator: "", title: "", dataName: data.name, xUnit: data.xUnit, xLabel: "TOF", radiation: data.radiation,
      curves, sigma: [], fitRange, narrowed: true,
      agreement: { wR: null, rExp: null, gof: null }, inFit: data.points.map((p) => p.x <= fitRange.max),
      rows: [{ id: carbon.id, label: "C", color: "", kind: "nuclear", ticks: [{ hkl: "1 0 0", d: 1 }] }],
      intensities, xOfD: (d) => tof.difC * d,
    });
    expect(file.phases[0]!.reflections).toMatchObject({ x: [10000], iCalc: [null], iObs: [null] });
  });

  it("leaves flat background outside the TOF peak support unattributed", () => {
    const data = scan(9201, 450);
    const range = { min: 9201, max: 9351 };
    const spec = buildStructureRefinement(carbon, data, { tof, scale: 1, backgroundTerms: 1 });
    const params = spec.params.map((p) => p.kind === "background" ? { ...p, value: -2 } : p);
    const args = [carbon, data, params, spec.bindings, { shape: "tof" }] as const;
    const { x, yCalc } = powderCurves(...args, range);
    const include = x.map((v) => v <= range.max);
    expect(yCalc.filter((_, i) => include[i])).toEqual(Array(76).fill(-2));
    const rows = powderReflectionObsCalc(...args, null, range, [], "rietveld", { yCalc, include, sigma: x.map(() => 1) });
    expect(worstReflections(rows, 76 * 12 ** 2)).toEqual([]);
  });

  it.each([
    { shape: "pseudoVoigt", radius: 0.0701, expected: 1, tch: true },
    { shape: "pseudoVoigt", radius: 0.0681, expected: 0, tch: true },
    { shape: "gaussian", radius: 0.0601, expected: 1, tch: true },
    { shape: "pseudoVoigt", radius: 0.0301, expected: 0, tch: false },
  ] as const)("counts the finite $shape peak within ±$radius on the X-ray grid", ({ shape, radius, expected, tch }) => {
    const width: RefinementParameter = { id: "X", label: "X", kind: "profileX", initialValue: 10, value: 10, fixed: true };
    const points = Array.from({ length: 10001 }, (_, i) => ({ x: 50 + i * 0.002, yObs: 10 }));
    const data: PowderPattern = { ...pattern, radiation: { kind: "xray", wavelength: 1 }, points };
    const binding: ParameterBinding = { parameterId: "X", kind: "profileX", targetId: "p" };
    const args = [tch ? [width] : [], tch ? [binding] : [], { shape, eta: 0.8, lorentz: false }] as const;
    const range = { min: 60 - radius, max: 60 + radius };
    const { yCalc } = powderCurves(carbon, data, ...args, range);
    const sum = (a: readonly number[]) => a.reduce((s, v) => s + v, 0);
    const fraction = sum(yCalc.filter((_, i) => Math.abs(points[i]!.x - 60) <= radius)) / sum(yCalc);
    expect(fraction >= 0.5).toBe(Boolean(expected));
    const observed = points.map(({ x }, i) => ({ x, yObs: yCalc[i]!, sigma: 1 }));
    const rows = powderReflectionObsCalc(carbon, { ...data, points: observed }, ...args, null, range);
    expect(rows).toHaveLength(expected);
    if (expected) expect(rows[0]!.iObs).toBeCloseTo(rows[0]!.iCalc, 7);
  });

  it.each(["rietveld", "leBail"] as const)("%s drops 110 with only its tail fitted", (method) => {
    const points = [...pattern.points, { x: 90.15, yObs: height / 256 }];
    const rows = powderReflectionObsCalc(carbon, { ...pattern, points }, [], [], profile, null, null, [], method);
    expect(rows.map((r) => r.d)).toEqual([1]);
    expect(phaseAgreement(rows)).toMatchObject([{ reflections: 1, rBragg: expect.closeTo(0, 10), rF: expect.closeTo(0, 10) }]);
  });

  it("keeps exactly half a peak even with its centre outside the fit window", () => {
    const points = [{ x: 0.875, yObs: 50 }, { x: 1.125, yObs: 7 }];
    const data: PowderPattern = { ...pattern, xUnit: "dSpacing", points };
    const rows = powderReflectionObsCalc(carbon, data, [], [], profile, null, { min: 1.1, max: 1.2 });
    expect(rows).toMatchObject([{ d: 1, iObs: 14 }]);
    const below = [points[0]!, { x: 1.12500000000001, yObs: 7 }];
    expect(powderReflectionObsCalc(carbon, { ...data, points: below }, [], [], profile, null, { min: 1.1, max: 1.2 })).toEqual([]);
  });

  it("lets the masked 110 share the fitted points through its Lorentzian tail without a row", () => {
    const width: RefinementParameter = { id: "X", label: "X", kind: "profileX", initialValue: 5, value: 5, fixed: true };
    const line = (x: number, center: number) => {
      const { fwhm, eta } = tchPseudoVoigt(0.1, 0.05 / Math.cos(center * Math.PI / 360));
      return 6 * 6.646 ** 2 * pseudoVoigt(x, center, fwhm, eta);
    };
    // The 110 family has twice the multiplicity of 100.
    const points = pattern.points.map(({ x, yObs }) => ({ x, yObs: yObs < 0 ? yObs : line(x, 60) + 2 * line(x, 90) }));
    const args = [carbon, { ...pattern, points }, [width], [{ parameterId: "X", kind: "profileX", targetId: "p" }], { shape: "pseudoVoigt", lorentz: false }] as const;
    const rows = powderReflectionObsCalc(...args);
    expect(rows.map((r) => r.d)).toEqual([1]);
    expect(rows[0]!.iObs).toBeCloseTo(rows[0]!.iCalc, 7);
    // Only 100 is drawn at the two fitted points, so it owns both unit residuals.
    const misfit = { yCalc: points.map((p) => p.yObs - 1), sigma: points.map(() => 1) };
    const attributed = powderReflectionObsCalc(...args, null, null, [], "rietveld", misfit);
    expect(attributed).toMatchObject([{ ...rows[0]!, chi2: 2 }]);
  });

  it.each(["window", "include", "leBail"])("recovers both full peaks with a spoilt flank excluded by %s", (by) => {
    const yCalc = [height / 2, height, height / 2, height, 2 * height, height];
    const points = [59.95, 60, 60.05, 89.95, 90, 90.05].map((x, i) => ({ x, yObs: i === 0 ? 2 * height : yCalc[i]! }));
    const window = by === "include" ? null : { min: 59.99, max: 91 };
    const misfit = { include: points.map((_, i) => by !== "include" || i > 0), sigma: points.map(() => 1), yCalc };
    const method = by === "leBail" ? "leBail" : "rietveld";
    const rows = powderReflectionObsCalc(carbon, { ...pattern, points }, [], [], profile, null, window, [], method, misfit);
    expect(rows[0]!.iCalc).toBeCloseTo(2 * height, 7);
    expect(rows[0]!.iObs).toBeCloseTo(2 * height, 7);
    expect(phaseAgreement(rows)).toMatchObject([{ reflections: 2, rBragg: expect.closeTo(0, 10), rF: expect.closeTo(0, 10) }]);
    if (method === "rietveld") expect(rows[0]!.chi2).toBe(0);
  });
});

/**
 * The Rietveld obs/calc decomposition must return I_obs = I_calc when the
 * observed pattern IS the calculated one (a perfect fit) — the sanity floor for
 * an F_obs vs F_calc plot.
 */
describe("powderReflectionObsCalc (Rietveld decomposition)", () => {
  const structure = exampleStructure();
  it("keeps the full listed profiles when all Mn₃Ga points count and there is no fit window", () => {
    const pattern = buildSyntheticPowder(structure);
    const { params, bindings } = buildStructureRefinement(structure, pattern, {
      scale: 80, width: 0.5, lorentzian: { x: 5, y: 2 },
    });
    expect(powderPointWeights(pattern).every((w) => w > 0)).toBe(true);
    const rows = powderReflectionObsCalc(structure, pattern, params, bindings, { shape: "pseudoVoigt" });
    // Row count and intensities from main before this change (75cd1139), to ten significant digits.
    expect(rows).toHaveLength(44);
    expect(rows[0]!.iObs.toPrecision(10)).toBe("10703934.08");
    expect(rows[0]!.iCalc.toPrecision(10)).toBe("10687901.79");
    expect(rows.at(-1)!.iObs.toPrecision(10)).toBe("3347324.503");
  });

  const grid = Array.from({ length: 1400 }, (_, i) => 10 + (i * (120 - 10)) / 1399);
  const profile: PowderProfile = { shape: "gaussian" };
  const empty: PowderPattern = {
    id: "pat", name: "p", xUnit: "twoTheta",
    radiation: { kind: "neutron", wavelength: 1.54 }, wavelength: 1.54,
    points: grid.map((x) => ({ x, yObs: 0 })),
  };
  const spec = buildStructureRefinement(structure, empty, {
    scale: 100, backgroundTerms: 2, width: 0.3, refineAdp: false, refinePositions: false,
  });
  const curves = powderCurves(structure, empty, spec.params, spec.bindings, profile);
  const pat: PowderPattern = { ...empty, points: grid.map((x, i) => ({ x, yObs: curves.yCalc[i] ?? 0 })) };

  it("recovers per-reflection I_obs ≈ I_calc for a self-consistent pattern", () => {
    const rows = powderReflectionObsCalc(structure, pat, spec.params, spec.bindings, profile);
    expect(rows.length).toBeGreaterThan(3);

    // Total intensity is conserved by the decomposition (obs = calc here).
    const sumObs = rows.reduce((a, r) => a + r.iObs, 0);
    const sumCalc = rows.reduce((a, r) => a + r.iCalc, 0);
    expect(Math.abs(sumObs / sumCalc - 1)).toBeLessThan(0.02);

    // The strongest, well-separated reflection matches closely.
    const strongest = rows.reduce((a, r) => (r.iCalc > a.iCalc ? r : a), rows[0]!);
    expect(Math.abs(strongest.iObs / strongest.iCalc - 1)).toBeLessThan(0.05);
  });

  it("tags every reflection nuclear when no magnetic model is given", () => {
    const rows = powderReflectionObsCalc(structure, pat, spec.params, spec.bindings, profile);
    expect(rows.every((r) => r.kind === "nuclear")).toBe(true);
  });

  // The Le Bail decomposition partitions the observed intensity by the peak
  // SHAPES with free intensities — independent of the structure — whereas the
  // Rietveld decomposition weights by I_calc and so shifts with the model.
  describe("Le Bail decomposition — structure-independent F_obs", () => {
    // Wide peaks ⇒ heavy overlap, where the two decompositions diverge most.
    const wideSpec = buildStructureRefinement(structure, empty, {
      scale: 100, backgroundTerms: 2, width: 8, refineAdp: false, refinePositions: false,
    });
    const wideCurves = powderCurves(structure, empty, wideSpec.params, wideSpec.bindings, profile);
    const widePat: PowderPattern = { ...empty, points: grid.map((x, i) => ({ x, yObs: wideCurves.yCalc[i] ?? 0 })) };
    // A "wrong" model: same cell/profile (⇒ identical peak shapes) but a drastic
    // occupancy change, so |F_calc| — and its overlap ratios — differ.
    const wrong = { ...structure, sites: structure.sites.map((s, i) => (i === 0 ? { ...s, occupancy: s.occupancy * 0.1 } : s)) };
    const key = (r: { h: number; k: number; l: number }): string => `${r.h},${r.k},${r.l}`;
    const normById = (rows: readonly { h: number; k: number; l: number; iObs: number }[]): Map<string, number> => {
      const total = rows.reduce((a, r) => a + r.iObs, 0) || 1;
      return new Map(rows.map((r) => [key(r), r.iObs / total]));
    };

    it("recovers I_obs ≈ I_calc for a self-consistent pattern", () => {
      const rows = powderReflectionObsCalc(structure, widePat, wideSpec.params, wideSpec.bindings, profile, null, null, [], "leBail");
      const sumObs = rows.reduce((a, r) => a + r.iObs, 0);
      const sumCalc = rows.reduce((a, r) => a + r.iCalc, 0);
      expect(Math.abs(sumObs / sumCalc - 1)).toBeLessThan(0.05);
    });

    it("Le Bail I_obs is invariant to the atoms; Rietveld I_obs is not", () => {
      const lbTrue = normById(powderReflectionObsCalc(structure, widePat, wideSpec.params, wideSpec.bindings, profile, null, null, [], "leBail"));
      const lbWrong = normById(powderReflectionObsCalc(wrong, widePat, wideSpec.params, wideSpec.bindings, profile, null, null, [], "leBail"));
      const rtTrue = normById(powderReflectionObsCalc(structure, widePat, wideSpec.params, wideSpec.bindings, profile, null, null, [], "rietveld"));
      const rtWrong = normById(powderReflectionObsCalc(wrong, widePat, wideSpec.params, wideSpec.bindings, profile, null, null, [], "rietveld"));

      let maxLbDiff = 0;
      let maxRtDiff = 0;
      for (const id of lbTrue.keys()) {
        if (lbWrong.has(id)) maxLbDiff = Math.max(maxLbDiff, Math.abs(lbTrue.get(id)! - lbWrong.get(id)!));
        if (rtWrong.has(id)) maxRtDiff = Math.max(maxRtDiff, Math.abs(rtTrue.get(id)! - rtWrong.get(id)!));
      }
      // Le Bail: the normalized F_obs is unchanged by the wrong model (the
      // partition uses only the peak shapes + data → invariant to machine ε).
      expect(maxLbDiff).toBeLessThan(1e-6);
      // Rietveld: the wrong model visibly drags overlapping reflections' F_obs.
      expect(maxRtDiff).toBeGreaterThan(1e-2);
    });
  });

  it("hides reflections whose peak falls outside the fit range", () => {
    const twoThetaOf = (d: number): number => (2 * Math.asin(Math.min(1, 1.54 / (2 * d))) * 180) / Math.PI;
    const all = powderReflectionObsCalc(structure, pat, spec.params, spec.bindings, profile);
    const windowed = powderReflectionObsCalc(structure, pat, spec.params, spec.bindings, profile, null, { min: 40, max: 80 });

    // Strictly fewer reflections, and every survivor's peak is inside the window.
    expect(windowed.length).toBeGreaterThan(0);
    expect(windowed.length).toBeLessThan(all.length);
    for (const r of windowed) {
      const tt = twoThetaOf(r.d);
      expect(tt).toBeGreaterThanOrEqual(40 - 0.5);
      expect(tt).toBeLessThanOrEqual(80 + 0.5);
    }
    // A reflection outside the window that exists in the full list is dropped.
    const droppedOutside = all.some((r) => twoThetaOf(r.d) < 39 && !windowed.some((w) => w.h === r.h && w.k === r.k && w.l === r.l));
    expect(droppedOutside).toBe(true);
  });
});

/**
 * Near-absent reflections (|F_calc|² ≈ 0 from a special-position cancellation,
 * not a lattice absence) must not appear in the F_obs vs F_calc list: the
 * calc-weighted apportionment pins their I_obs to ~0 regardless of the data, so
 * they would otherwise pile up at the plot origin reading a misleading
 * "F_obs = 0". Reproduced on the real Mn₃Ga POWGEN TOF dataset the app opens
 * with, where h0l reflections like (6 0 1)/(6 0 3)/(6 0 5) compute as ~0.
 */
describe("powderReflectionObsCalc — near-absent reflections excluded", () => {
  const { structure, pattern, instrument } = mn3gaPowgenExample();
  const spec = buildPowderSpec(structure, pattern, instrument, true, 4, {});
  const rows = powderReflectionObsCalc(structure, pattern, spec.params, spec.bindings, spec.profile);
  const maxCalc = Math.max(...rows.map((r) => r.iCalc));

  it("emits no reflection whose calc intensity is a negligible fraction of the strongest", () => {
    // Every returned reflection carries meaningful calc weight, so its F_obs is a
    // real apportioned measurement rather than a forced zero.
    expect(rows.every((r) => r.iCalc > maxCalc * 1e-6)).toBe(true);
  });

  it("no returned reflection floors to F_obs = 0 while F_calc is also ~0", () => {
    const bogusZero = rows.filter(
      (r) => Math.sqrt(Math.max(r.iObs, 0)) < 0.01 && Math.sqrt(Math.max(r.iCalc, 0)) < 0.01,
    );
    expect(bogusZero.length).toBe(0);
  });

  it("keeps genuinely weak-but-present reflections", () => {
    // The dataset has real weak reflections (F_calc ~ 0.4–0.8) well above the
    // near-absence floor; the filter must not remove them. With the background
    // seeded from the data's lower envelope (F1.3) the apportioned F_obs is no
    // longer inflated by background counts, so a few noise-level rows may
    // legitimately come out ≈0 or slightly negative — exactly as Rietveld
    // F_obs extraction reports them — but the population must stay present and
    // overwhelmingly positive.
    const weakReal = rows.filter((r) => {
      const fc = Math.sqrt(Math.max(r.iCalc, 0));
      return fc > 0.2 && fc < 2;
    });
    expect(weakReal.length).toBeGreaterThan(0);
    const positive = weakReal.filter((r) => r.iObs > 0).length;
    expect(positive / weakReal.length).toBeGreaterThan(0.9);
  });
});

/**
 * With *anisotropic* microstrain (Stephens) the apportioning sub-peaks must carry
 * the same hkl-dependent broadening the real pattern gives each reflection — else
 * a perfect fit reads off the F_obs = F_calc line. Build a self-consistent pattern
 * from a model with a real anisotropic strain and require I_obs ≈ I_calc.
 */
describe("powderReflectionObsCalc — anisotropic microstrain stays on the F_obs=F_calc line", () => {
  const structure = exampleStructure();
  const grid = Array.from({ length: 1600 }, (_, i) => 10 + (i * (120 - 10)) / 1599);
  const empty: PowderPattern = {
    id: "pat", name: "p", xUnit: "twoTheta",
    radiation: { kind: "neutron", wavelength: 1.54 }, wavelength: 1.54,
    points: grid.map((x) => ({ x, yObs: 0 })),
  };
  const profile: PowderProfile = { shape: "pseudoVoigt", eta: 0.5 };
  const spec = buildStructureRefinement(structure, empty, {
    scale: 100, backgroundTerms: 2,
    caglioti: { u: 2, v: -2, w: 4 }, lorentzian: { x: 1, y: 2 },
    stephensStrain: true, refineAdp: false, refinePositions: false,
  });
  // Drive the Stephens S-parameters to a visibly anisotropic value.
  const params = spec.params.map((p) =>
    p.kind === "stephensStrain" ? { ...p, value: p.id.endsWith("_0") ? 8 : 3 } : p,
  );
  const curves = powderCurves(structure, empty, params, spec.bindings, profile);
  const pat: PowderPattern = { ...empty, points: grid.map((x, i) => ({ x, yObs: curves.yCalc[i] ?? 0 })) };

  it("recovers I_obs ≈ I_calc for a perfect anisotropic-strain fit", () => {
    const rows = powderReflectionObsCalc(structure, pat, params, spec.bindings, profile);
    const maxCalc = Math.max(...rows.map((r) => r.iCalc));
    const strong = rows.filter((r) => r.iCalc > 0.02 * maxCalc);
    expect(strong.length).toBeGreaterThan(5);
    // Every well-measured reflection sits on the line (pre-fix these drifted ~97%).
    const worst = strong.reduce((m, r) => Math.max(m, Math.abs(r.iObs / r.iCalc - 1)), 0);
    expect(worst).toBeLessThan(0.05);
  });
});

/**
 * With a magnetic model, the decomposition must also emit the magnetic
 * satellites (kind "magnetic"), on the same intensity scale as the nuclear
 * peaks — so an F_obs/F_calc plot can colour them distinctly.
 */
describe("powderReflectionObsCalc — magnetic satellites", () => {
  const { structure, magnetic } = exampleMagnetic();
  const grid = Array.from({ length: 600 }, (_, i) => 10 + (i * 100) / 600);
  const neutron = { kind: "neutron" as const, wavelength: 1.54 };
  const profile: PowderProfile = { shape: "gaussian" };

  // Moments (fixed) + a shared nuclear scale + magnetic-scale ratio + width.
  const params: RefinementParameter[] = [
    ...magneticParameters(magnetic).filter((p) => p.id !== "scaleN" && p.id !== "scaleM").map((p) => ({ ...p, fixed: true })),
    { id: "scaleN", label: "sN", kind: "scale", value: 1, initialValue: 1, fixed: true },
    { id: "scaleM", label: "sM", kind: "magneticScale", value: 1, initialValue: 1, fixed: true },
    { id: "width", label: "w", kind: "peakWidth", value: 0.6, initialValue: 0.6, fixed: true },
  ];
  const bindings: ParameterBinding[] = [
    ...magneticBindings(magnetic).filter((b) => b.kind !== "scale" && b.kind !== "magneticScale"),
    { parameterId: "scaleN", kind: "scale", targetId: structure.id },
    { parameterId: "scaleM", kind: "magneticScale", targetId: magnetic.id },
    { parameterId: "width", kind: "peakWidth", targetId: "pat" },
  ];

  const empty: PowderPattern = { id: "pat", name: "p", xUnit: "twoTheta", radiation: neutron, wavelength: 1.54, points: grid.map((x) => ({ x, yObs: 0 })) };
  const truth = magneticPowderComponents(structure, magnetic, empty, params, bindings);
  const pat: PowderPattern = { ...empty, points: grid.map((x, i) => ({ x, yObs: truth.yCalc[i] ?? 0 })) };

  it("emits magnetic-kind rows only when the magnetic model is passed", () => {
    const nuclearOnly = powderReflectionObsCalc(structure, pat, params, bindings, profile);
    expect(nuclearOnly.some((r) => r.kind === "magnetic")).toBe(false);

    const withMag = powderReflectionObsCalc(structure, pat, params, bindings, profile, magnetic);
    expect(withMag.some((r) => r.kind === "magnetic")).toBe(true);
    // Nuclear rows are unchanged by adding the magnetic component.
    expect(withMag.filter((r) => r.kind === "nuclear").length).toBe(nuclearOnly.length);
  });

  it("recovers I_obs ≈ I_calc for the strongest magnetic satellite (self-consistent pattern)", () => {
    const rows = powderReflectionObsCalc(structure, pat, params, bindings, profile, magnetic);
    const mag = rows.filter((r) => r.kind === "magnetic");
    expect(mag.length).toBeGreaterThan(0);
    const strongest = mag.reduce((a, r) => (r.iCalc > a.iCalc ? r : a), mag[0]!);
    expect(Math.abs(strongest.iObs / strongest.iCalc - 1)).toBeLessThan(0.1);
  });
});

/**
 * χ² attribution: the fit's misfit is shared among the reflections in
 * proportion to their calculated intensity at each point, and the residual's
 * shape under a peak tells an intensity error from a position/shape error.
 */
describe("powderReflectionObsCalc — χ² attribution", () => {
  const structure = exampleStructure();
  const grid = Array.from({ length: 1400 }, (_, i) => 10 + (i * (120 - 10)) / 1399);
  const profile: PowderProfile = { shape: "gaussian" };
  const empty: PowderPattern = {
    id: "pat", name: "p", xUnit: "twoTheta",
    radiation: { kind: "neutron", wavelength: 1.54 }, wavelength: 1.54,
    points: grid.map((x) => ({ x, yObs: 0 })),
  };
  const spec = buildStructureRefinement(structure, empty, {
    scale: 100, backgroundTerms: 2, width: 0.3, refineAdp: false, refinePositions: false,
  });
  const yCalc = powderCurves(structure, empty, spec.params, spec.bindings, profile).yCalc;
  const twoThetaOf = (d: number): number => (2 * Math.asin(Math.min(1, 1.54 / (2 * d))) * 180) / Math.PI;
  const self: PowderPattern = { ...empty, points: grid.map((x, i) => ({ x, yObs: yCalc[i] ?? 0 })) };
  const strongest = powderReflectionObsCalc(structure, self, spec.params, spec.bindings, profile)
    .reduce((a, r) => (r.iCalc > a.iCalc ? r : a));
  const centre = twoThetaOf(strongest.d);

  const attribute = (yObs: number[]): { rows: ReflectionObsCalc[]; total: number } => {
    const pat: PowderPattern = { ...empty, points: grid.map((x, i) => ({ x, yObs: yObs[i]! })) };
    const sigma = yObs.map((y) => Math.sqrt(Math.max(y, 1)));
    const include = grid.map(() => true);
    const rows = powderReflectionObsCalc(structure, pat, spec.params, spec.bindings, profile, null, null, [], "rietveld", { yCalc, sigma, include });
    let total = 0;
    for (let i = 0; i < grid.length; i++) total += ((yObs[i]! - yCalc[i]!) / sigma[i]!) ** 2;
    return { rows, total };
  };

  it("an under-calculated peak carries the most χ² and reads as 'under'", () => {
    const yObs = yCalc.map((c, i) => c * (1 + 0.15 * Math.exp(-0.5 * ((grid[i]! - centre) / 0.2) ** 2)));
    const { rows, total } = attribute(yObs);
    const top = rows.reduce((a, r) => ((r.chi2 ?? 0) > (a.chi2 ?? 0) ? r : a));
    expect(Math.abs(top.d - strongest.d)).toBeLessThan(1e-3);
    expect(top.misfitMean!).toBeGreaterThan(0);
    expect(Math.abs(top.misfitLobe!)).toBeLessThan(Math.abs(top.misfitMean!));
    // Attribution never exceeds the total, and the misfit is under the peaks.
    const attributed = rows.reduce((a, r) => a + (r.chi2 ?? 0), 0);
    expect(attributed).toBeLessThanOrEqual(total * (1 + 1e-9));
    expect(attributed).toBeGreaterThan(0.5 * total);
  });

  it("a shifted pattern reads as a shape (± lobe) misfit", () => {
    const shift = 0.05;
    const at = (x: number): number => {
      const t = ((x - 10) / (120 - 10)) * 1399;
      const i = Math.max(0, Math.min(1398, Math.floor(t)));
      const f = t - i;
      return yCalc[i]! * (1 - f) + yCalc[i + 1]! * f;
    };
    const yObs = grid.map((x) => at(x - shift));
    const { rows } = attribute(yObs);
    const ranked = [...rows].sort((a, b) => (b.chi2 ?? 0) - (a.chi2 ?? 0)).slice(0, 5);
    const shape = ranked.filter((r) => Math.abs(r.misfitLobe!) > Math.abs(r.misfitMean!));
    expect(shape.length).toBeGreaterThanOrEqual(4);
  });

  it("adds no attribution unless asked", () => {
    const rows = powderReflectionObsCalc(structure, self, spec.params, spec.bindings, profile);
    expect(rows.every((r) => r.chi2 === undefined)).toBe(true);
  });
});
