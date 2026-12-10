/**
 * Export ▾ → Plot data on the powder page (app/plotDataPage.ts), on the Mn₃Ga
 * demo pages: one phase, two phases, and a magnetic model.
 *
 * Checked against analytic cases, not against the page's own numbers: a
 * reflection's d against the hexagonal and cubic quadratic forms at the
 * refined cell, its position against Bragg's law at the data's wavelength and
 * refined zero, and the calculated intensities against the area of the
 * calculated pattern over its background.
 */
import { describe, expect, it } from "vitest";
import { mn3gaMagneticSession, mn3gaSession, MAGNETIC_TRUTH } from "@/agent/evals/pages";
import { DEFAULT_INSTRUMENT, type Session } from "@/app/powderSession";
import { pageAxis, powderPageCurves, refinedPhasesOf, weightedR, withPhase } from "@/app/powderPage";
import { tickDRanges } from "@/app/shortD";
import { powderPlotDataOf, powderPlotFile } from "@/app/plotDataPage";
import { knownPhaseStructure } from "@/core/diagnostics/knownPhases";
import { buildMagneticModel } from "@/core/magnetic/momentModel";
import { latticeRepresentatives, magneticSubgroupLattice } from "@/core/magnetic/subgroupLattice";
import { applyMagneticMoments } from "@/core/workflow/magnetic";
import { convertAxisValue } from "@/visualization/axisUnits";
import { MAGNETIC_COLOR, PHASE_COLORS, magneticPhaseTicks, nuclearPhaseTicks, type PhaseTicks } from "@/visualization/reflectionTicks";
import type { PowderPlotData } from "@/core/export/plotData";

type Window = { min: number; max: number } | null;

/** The page's tick rows, built as PowderWorkbench builds them. */
function rowsOf(s: Session, window: Window): PhaseTicks[] {
  const axis = pageAxis(s, DEFAULT_INSTRUMENT);
  const ranges = tickDRanges(s, window)!;
  const refined = refinedPhasesOf(s);
  const toX = (d: number): number => convertAxisValue(d, "dSpacing", s.pattern.xUnit, axis);
  const ids = [s.structure.id, ...s.extraPhases.map((p) => p.id)];
  const rows = refined.map((ph, i) => nuclearPhaseTicks(ph, ranges.nuclear[i]!.dMin, ranges.nuclear[i]!.dMax, toX, { id: ids[i]!, label: ph.name || `phase ${i + 1}`, color: PHASE_COLORS[i % PHASE_COLORS.length]! }));
  if (s.magnetic) {
    const values = Object.fromEntries(s.powderParams.map((p) => [p.id, p.value]));
    rows.push(magneticPhaseTicks(refined[0]!, applyMagneticMoments(s.magnetic, s.powderBindings, values), ranges.magnetic.dMin, ranges.magnetic.dMax, toX, { id: "magnetic", label: "magnetic", color: MAGNETIC_COLOR }));
  }
  return rows;
}

function exported(s: Session, window: Window = null): PowderPlotData {
  const curves = powderPageCurves(s, window).curves;
  return powderPlotDataOf({
    session: s,
    refinedPhases: refinedPhasesOf(s),
    curves,
    rows: rowsOf(s, window),
    inFit: curves.x.map((x) => !window || (x >= window.min && x <= window.max)),
    axis: pageAxis(s, DEFAULT_INSTRUMENT),
    window,
    agreement: { wR: weightedR(s, curves, window), rExp: null, gof: null },
  });
}

const DEG = Math.PI / 180;
/** Bragg's law: 2θ (°) of a d-spacing at a wavelength. */
const bragg = (d: number, wavelength: number): number => (2 * Math.asin(wavelength / (2 * d))) / DEG;
/** 1/d² of a hexagonal cell. */
const hexagonalD = (a: number, c: number, h: number, k: number, l: number): number => 1 / Math.sqrt((4 / 3) * (h * h + h * k + k * k) / (a * a) + (l * l) / (c * c));

describe("plot data of a powder page: one phase", () => {
  const s = mn3gaSession();
  const data = exported(s);
  const phase = data.phases[0]!;
  const r = phase.reflections;
  const n = s.pattern.points.length;

  it("holds the pattern as loaded, point for point", () => {
    expect(data.data.points).toBe(n);
    expect(data.pattern.x).toEqual(s.pattern.points.map((p) => p.x));
    expect(data.pattern.yObs).toEqual(s.pattern.points.map((p) => p.yObs));
    for (const col of [data.pattern.d!, data.pattern.sigma, data.pattern.yCalc, data.pattern.background!, data.pattern.difference, data.pattern.inFit]) expect(col).toHaveLength(n);
    expect(data.axis.unit).toBe("twoTheta");
    expect(data.data.wavelength).toBe(DEFAULT_INSTRUMENT.kind === "constantWavelength" ? DEFAULT_INSTRUMENT.wavelength : NaN);
  });

  it("the whole pattern is the fit range, said as not narrowed", () => {
    expect(data.fitRange.narrowed).toBe(false);
    expect(data.fitRange.min).toBe(s.pattern.points[0]!.x);
    expect(data.fitRange.max).toBe(s.pattern.points[n - 1]!.x);
    expect(data.fitRange.points).toBe(n);
  });

  it("names the phase with its space group and cell", () => {
    expect(data.phases).toHaveLength(1);
    expect(phase.kind).toBe("nuclear");
    expect(phase.spaceGroup).toBe(s.structure.spaceGroup.hermannMauguin);
    expect(phase.cell).toEqual(s.structure.cell);
  });

  it("every reflection's d is the hexagonal cell's, and its position is Bragg's law", () => {
    const { a, c } = s.structure.cell;
    const wavelength = data.data.wavelength!;
    expect(r.h.length).toBeGreaterThan(20);
    for (let i = 0; i < r.h.length; i++) {
      expect(r.d[i]!).toBeCloseTo(hexagonalD(a, c, r.h[i]!, r.k[i]!, r.l[i]!), 6);
      // The file rounds d to 8 figures and the position to 9.
      expect(r.x[i]!).toBeCloseTo(bragg(r.d[i]!, wavelength), 5);
    }
  });

  it("every reflection on the pattern carries its intensities", () => {
    for (let i = 0; i < r.h.length; i++) {
      expect(r.iCalc[i], `${r.h[i]} ${r.k[i]} ${r.l[i]}`).not.toBeNull();
      expect(r.iObs[i]).not.toBeNull();
    }
  });

  it("the calculated intensities add up to the calculated pattern over its background, summed over the points", () => {
    // Two calculations of the same model: the page's curves, and the decomposition the intensities come from.
    const { yCalc, background } = data.pattern;
    let net = 0;
    for (let i = 0; i < n; i++) net += yCalc[i]! - background![i]!;
    const sum = r.iCalc.reduce<number>((t, v) => t + (v ?? 0), 0);
    expect(sum / net).toBeCloseTo(1, 4);
  });
});

describe("plot data of a powder page: a narrowed fit range", () => {
  const s = mn3gaSession();
  const window = { min: 30, max: 80 };
  const data = exported(s, window);

  it("gives the range in 2θ and in d (Bragg's law at its ends), and flags the points in it", () => {
    const wavelength = data.data.wavelength!;
    expect(data.fitRange.narrowed).toBe(true);
    expect(data.fitRange.min).toBe(30);
    expect(data.fitRange.max).toBe(80);
    expect(bragg(data.fitRange.dMax!, wavelength)).toBeCloseTo(30, 5);
    expect(bragg(data.fitRange.dMin!, wavelength)).toBeCloseTo(80, 5);
    const inside = s.pattern.points.filter((p) => p.x >= 30 && p.x <= 80).length;
    expect(data.fitRange.points).toBe(inside);
    expect(data.pattern.inFit.filter(Boolean)).toHaveLength(inside);
    expect(data.pattern.inFit[0]).toBe(false);
  });
});

describe("plot data of a powder page: two phases", () => {
  const caf2 = knownPhaseStructure("CaF₂")!;
  const s = withPhase(mn3gaSession(), caf2, DEFAULT_INSTRUMENT);
  const data = exported(s);

  it("lists each phase's own reflections", () => {
    expect(data.phases.map((p) => p.id)).toEqual([s.structure.id, caf2.id]);
    expect(data.phases[1]!.spaceGroup).toBe(caf2.spaceGroup.hermannMauguin);
    const r = data.phases[1]!.reflections;
    const a = data.phases[1]!.cell!.a;
    expect(a).toBe(caf2.cell.a);
    expect(r.h.length).toBeGreaterThan(5);
    for (let i = 0; i < r.h.length; i++) {
      // Cubic: d = a / √(h² + k² + l²).
      expect(r.d[i]!).toBeCloseTo(a / Math.hypot(r.h[i]!, r.k[i]!, r.l[i]!), 6);
      expect(r.iCalc[i], `CaF2 ${r.h[i]} ${r.k[i]} ${r.l[i]}`).not.toBeNull();
    }
    // Fluorite is F-centred: h, k, l all even or all odd.
    expect(r.h.every((h, i) => (Math.abs(h) % 2 === Math.abs(r.k[i]!) % 2) && (Math.abs(h) % 2 === Math.abs(r.l[i]!) % 2))).toBe(true);
  });
});

describe("plot data of a powder page: a magnetic model", () => {
  const s0 = mn3gaMagneticSession();
  const reps = latticeRepresentatives(magneticSubgroupLattice(s0.structure.spaceGroup.operations, MAGNETIC_TRUTH.k));
  const truth = reps[Number(MAGNETIC_TRUTH.id.slice(1)) - 1]!;
  const built = buildMagneticModel(s0.structure, MAGNETIC_TRUTH.k, ["Mn1"], [...truth.candidate.operations], { moment: 2, tieSameSite: true, tieEqualMagnitude: false, flippedUnits: [] });
  const magnetic = applyMagneticMoments(built.magnetic, built.bindings, Object.fromEntries(built.params.map((p) => [p.id, MAGNETIC_TRUTH.moment])));
  const s: Session = { ...s0, magnetic };
  const data = exported(s);

  it("adds the magnetic reflections as a row of their own, at l = n + ½, with their intensities", () => {
    expect(data.phases.map((p) => p.kind)).toEqual(["nuclear", "magnetic"]);
    const m = data.phases[1]!;
    expect(m.id).toBe("magnetic");
    expect(m.cell).toBeUndefined();
    const r = m.reflections;
    expect(r.h.length).toBeGreaterThan(3);
    const { a, c } = s.structure.cell;
    for (let i = 0; i < r.h.length; i++) {
      expect(Math.abs(r.l[i]! % 1)).toBeCloseTo(0.5, 9);
      expect(r.d[i]!).toBeCloseTo(hexagonalD(a, c, r.h[i]!, r.k[i]!, r.l[i]!), 6);
    }
    // (1 0 ½), the first satellite, is the strongest line of this model.
    expect([r.h[0], r.k[0], r.l[0]]).toEqual([1, 0, 0.5]);
    const strongest = Math.max(...r.iCalc.map((v) => v ?? 0));
    expect(r.iCalc[0]).toBe(strongest);
    // A satellite the pattern does not show (under 10⁻⁴ of the strongest) is ticked but carries no intensity.
    const without = r.iCalc.filter((v) => v === null).length;
    expect(without).toBeGreaterThan(0);
    expect(without).toBeLessThan(r.h.length / 4);
    for (const v of r.iCalc) if (v !== null) expect(v).toBeGreaterThan(1e-4 * strongest);
  });
});

describe("plot data of a powder page: the download", () => {
  it("is JSON named after the data", () => {
    const s = mn3gaSession();
    const curves = powderPageCurves(s, null).curves;
    const file = powderPlotFile({ session: s, refinedPhases: refinedPhasesOf(s), curves, rows: rowsOf(s, null), inFit: curves.x.map(() => true), axis: pageAxis(s, DEFAULT_INSTRUMENT), window: null, agreement: { wR: null, rExp: null, gof: null } });
    expect(file.name).toMatch(/_plot\.json$/);
    expect(JSON.parse(file.text).format).toBe("materia-plot-data");
  });
});
