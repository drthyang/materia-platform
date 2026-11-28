import { describe, it, expect } from "vitest";
import type { PowderPattern } from "@/core/diffraction/types";
import type { RefinementParameter } from "@/core/refinement/types";
import { parseCif } from "@/parsers/cif";
import { parseGsasHistogramPattern } from "@/parsers/gsasHistogram";
import { parseInstrumentFile } from "@/parsers/instrument";
import { buildPowderSpec } from "@/app/powderSpec";
import { loadedSession } from "@/app/powderSession";
import { appliedPhases } from "@/app/shortD";
import { gata4se8NomadExample } from "@/examples/gata4se8Nomad";
import { applyParameters, type AppliedModel } from "@/core/workflow/apply";
import { resolveTies } from "@/core/refinement/constraints";
import { generateReflections } from "@/core/diffraction/reflections";
import { PEAK_WINDOW_FWHM } from "@/core/diffraction/profile";
import { placePeaks, reflectionRange, startValues, tofListStart, tofWidthInvalidAt } from "@/core/workflow/powder";

/**
 * The short-d start of a time-of-flight reflection list: going down in d from
 * the fit window's edge, the last d before a reflection's own peak support
 * first fails to reach the edge. It is solved by bracketing and bisection
 * (tofListStart, core/math/bandStart.ts).
 *
 * Before, a 20-step fixed-point iteration looked for it. On a broad profile
 * (a support above about 0.35 of the flight time) it did not converge, and
 * the list then started at the lowest d the iteration had tried, below the
 * real one: a longer list than the rule asks for, and a list end that jumped
 * as the window's edge moved across the convergence threshold.
 *
 * Where the reaching reflections form two bands (NOMAD bank 5: 1/β diverges
 * just above the d where β ≤ 0), the list holds the band that ends at the
 * window and not the lower one (the owner's decision of 2026-11-28: those
 * peaks are an extrapolation of the file's β, not a measured profile).
 *
 * Everything here is checked against the rule written out independently:
 * reach(d) = centre + 20 × (2.3548σ + γ + 1/α + 1/β), from placePeaks.
 */

/** Where one support of a reflection at d ends (µs), or null where the profile defines no peak. */
function reachEnd(pattern: PowderPattern, applied: AppliedModel, d: number): number | null {
  if (tofWidthInvalidAt(applied, d) !== null) return null;
  const p = placePeaks(pattern, applied, [{ d, intensity: 1 }])[0];
  if (!p) return null;
  const t = p.tof!;
  return p.center + PEAK_WINDOW_FWHM * (2.3548 * t.sigma + (t.gamma ?? 0) + 1 / t.alpha + 1 / t.beta);
}

const SNAP = 1e-4;

/**
 * The rule, checked at one window edge with no reference to how the list was solved:
 * - the list's end reaches the edge (tight: no undershoot);
 * - every d from the list's end up to the edge reaches it (the list is one unbroken band that ends at the window);
 * - a list that stops on the profile below the edge does so only where the first defined reflection reaches the edge;
 * - `oneBand` (a profile whose reaching reflections form a single band): nothing between the limit (0.5 × the edge's d)
 *   and the list's end reaches the edge, so no reaching reflection at all is left out.
 */
function expectTheRule(pattern: PowderPattern, applied: AppliedModel, edge: number, label: string, oneBand = true): { dMin: number; stop: string } {
  const r = reflectionRange(pattern, applied, { min: edge });
  const reaches = (d: number): boolean => {
    const end = reachEnd(pattern, applied, d);
    return end !== null && end >= edge;
  };
  const limit = 0.5 * r.windowD;
  if (r.stop === "window") {
    // The end is rounded down on the 10⁻⁴ grid in ln d: the reflection one grid step above it reaches the edge.
    expect(reaches(r.dMin * Math.exp(SNAP)), `${label}: the reflection at the list's end reaches the edge`).toBe(true);
    // Above the limit, the reflection one grid step below the end does not (at the limit, the limit ends the list).
    if (r.dMin > limit) expect(reaches(r.dMin * Math.exp(-SNAP)), `${label}: the reflection just below the list's end does not reach`).toBe(false);
    else expect(r.dMin, `${label}: no lower than the limit`).toBeGreaterThan(limit * Math.exp(-SNAP));
  } else if (r.stop === "profile" && r.dMin < r.windowD) {
    // A profile stop below the edge: the reflections just above the stop reach the edge (else the list would start higher).
    expect(reaches(r.dMin), `${label}: the first defined reflection reaches the edge`).toBe(true);
    expect(tofWidthInvalidAt(applied, r.dMin * Math.exp(-2 * SNAP)), `${label}: no peak just below the stop`).not.toBeNull();
  }
  // One unbroken band: every d from the list's end (one grid step in) to the edge reaches it.
  if (r.dMin < r.windowD) {
    const lowest = r.dMin * Math.exp(SNAP);
    for (let k = 0; k <= 400; k++) {
      const d = lowest * Math.pow(r.windowD / lowest, k / 400);
      if (d > r.windowD * (1 - 1e-12)) break;
      expect(reaches(d), `${label}: a reflection at d ${d.toFixed(5)} Å, between the list's end ${r.dMin.toFixed(5)} Å and the edge, does not reach the edge`).toBe(true);
    }
  }
  // One band in all: no reflection the list leaves out, from the limit up, reaches the edge.
  if (oneBand) {
    const from = Math.max(limit, 1e-6);
    for (let k = 0; k < 400; k++) {
      const d = from * Math.pow(r.dMin / from, k / 400);
      if (!(d < r.dMin * Math.exp(-SNAP))) break;
      expect(reaches(d), `${label}: a reflection at d ${d.toFixed(5)} Å, below the list's end ${r.dMin.toFixed(5)} Å, reaches the edge`).toBe(false);
    }
  }
  return { dMin: r.dMin, stop: r.stop };
}

// ---- An invented silicon bank with a broad profile: the iteration's non-converged case, with a known root. ----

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
const DIFC = 9000;

/**
 * Silicon on a bank with TOF = 9000·d and a Gaussian width σ = 9000·ε·d (the isotropic microstrain row, ε): one
 * support is the fraction s = 20·2.3548·ε of the flight time at every d, plus 20·(1/α + 1/β) = 0.4 µs + 0.4 µs·d.
 */
function broadBank(s: number, change: (p: RefinementParameter) => RefinementParameter = (p) => p) {
  const structure = parseCif(SI, "si");
  const points = [];
  for (let t = DIFC * 0.25; t <= DIFC * 3.3; t *= 1.0009) points.push({ x: t, yObs: 100, sigma: 10 });
  const pattern = { id: "si-tof", name: "si-tof", xUnit: "tof", radiation: { kind: "neutron-tof" }, points } as PowderPattern;
  const spec = buildPowderSpec(structure, pattern, { kind: "tof", difC: DIFC, alpha: 50, beta0: 50, beta1: 0 }, true, 2);
  const microstrain = (1e6 * s) / (PEAK_WINDOW_FWHM * 2.3548);
  const params = spec.params.map((p) => (p.id === "mustrainIso" ? { ...p, value: microstrain, initialValue: microstrain } : p)).map(change);
  const applied = applyParameters(structure, spec.bindings, resolveTies(params, startValues(params)));
  return { pattern, applied };
}

describe("the start of a TOF reflection list is the true root, converged or not", () => {
  // With a support that is the fraction s of the flight time, the root of TOF(d)·(1 + s) = TOF(edge) is at
  // d_edge/(1 + s) (to 10⁻⁴, for the 1/α + 1/β part). The fixed-point iteration contracts by s a step: 20 steps bring
  // it within 10⁻⁹ only for s below 0.35.
  const root = (s: number): number => 1 / (1 + s);

  it("a narrow profile (s = 0.03, the iteration converged): the list ends at the root, as before", () => {
    const { pattern, applied } = broadBank(0.03);
    const edge = DIFC * 1.0;
    const start = tofListStart(pattern, applied, { min: edge });
    expect(start.end).toBe("support");
    expect(start.d / start.windowD).toBeCloseTo(root(0.03), 3);
    expect(reachEnd(pattern, applied, start.d)!).toBeGreaterThanOrEqual(edge);
    expect(reachEnd(pattern, applied, start.d * (1 - 1e-8))!).toBeLessThan(edge);
    expectTheRule(pattern, applied, edge, "s 0.03");
  });

  it("a broad profile (s from 0.4 to 0.95, the iteration did not converge in 20 steps): the list ends at the root, not below it", () => {
    for (const s of [0.4, 0.5, 0.62, 0.76, 0.95]) {
      const { pattern, applied } = broadBank(s);
      for (const dEdge of [0.6, 1.0, 2.0]) {
        const edge = DIFC * dEdge;
        const start = tofListStart(pattern, applied, { min: edge });
        expect(start.end).toBe("support");
        expect(start.windowD).toBeCloseTo(dEdge, 9);
        // The root, to the solver's tolerance: the reflection there reaches the edge, the one 10⁻⁸ below does not.
        expect(reachEnd(pattern, applied, start.d)!).toBeGreaterThanOrEqual(edge);
        expect(reachEnd(pattern, applied, start.d * (1 - 1e-8))!).toBeLessThan(edge);
        expect(start.d / start.windowD).toBeCloseTo(root(s), 3);
        // The list: the root rounded down on the 10⁻⁴ grid in ln d. The old rule's list started at the iteration's lowest
        // iterate, d_edge·(1 − s): at s = 0.5 that is 0.500 × the edge's d against the root's 0.667.
        const r = reflectionRange(pattern, applied, { min: edge });
        expect(r.stop).toBe("window");
        expect(r.dMin).toBeLessThanOrEqual(start.d);
        expect(r.dMin).toBeGreaterThan(start.d * Math.exp(-SNAP));
        expect(r.dMin / r.windowD).toBeGreaterThan(root(s) * (1 - 3e-4));
        expectTheRule(pattern, applied, edge, `s ${s}, edge ${dEdge} Å`);
      }
    }
  });

  it("the limit ends the list only where the reflection at half the edge's d still reaches the edge", () => {
    // s = 0.95: the root is at 0.513 × the edge's d, above the limit. The old rule's iterate went to 0.05 × and the list fell to the limit.
    const below = broadBank(0.95);
    const a = tofListStart(below.pattern, below.applied, { min: DIFC * 1.0 });
    expect(a.end).toBe("support");
    expect(a.d).toBeGreaterThan(0.5 * a.windowD);
    expect(reachEnd(below.pattern, below.applied, 0.5 * a.windowD)!).toBeLessThan(DIFC * 1.0);
    // s = 1.2: one support at half the edge's d is 0.6 of the edge's flight time, so that reflection reaches 0.5 + 0.6 = 1.1 × the edge. The limit is binding.
    const above = broadBank(1.2);
    const b = tofListStart(above.pattern, above.applied, { min: DIFC * 1.0 });
    expect(b.end).toBe("limit");
    expect(b.d).toBe(0.5 * b.windowD);
    expect(reachEnd(above.pattern, above.applied, b.d)!).toBeGreaterThanOrEqual(DIFC * 1.0);
    const r = reflectionRange(above.pattern, above.applied, { min: DIFC * 1.0 });
    expect(r.stop).toBe("window");
    expect(r.dMin).toBeLessThanOrEqual(0.5 * r.windowD);
    expect(r.dMin).toBeGreaterThan(0.5 * r.windowD * Math.exp(-SNAP));
    // A constant width longer than the edge's flight time (σ₀² = 4·10⁴ µs²: 20 widths are 9400 µs at every d): binding as well.
    const flat = broadBank(0.03, (p) => (p.id === "tof_sig0" ? { ...p, value: 4e4, initialValue: 4e4 } : p));
    expect(tofListStart(flat.pattern, flat.applied).end).toBe("limit");
  });

  it("the list's end moves continuously with the profile's width across the old convergence threshold", () => {
    // s from 0.2 to 0.95 at a fixed edge, through 0.35 where the iteration stopped converging.
    let previous = NaN;
    for (let s = 0.2; s <= 0.95; s *= 1.01) {
      const { pattern, applied } = broadBank(s);
      const r = reflectionRange(pattern, applied, { min: DIFC * 1.0 });
      const ratio = r.dMin / r.windowD;
      expect(Math.abs(ratio - root(s))).toBeLessThan(3e-4);
      if (!Number.isNaN(previous)) expect(Math.abs(ratio - previous)).toBeLessThan(6e-3);
      previous = ratio;
    }
  });
});

// ---- The published NOMAD data, each bank with its own instrument entry (fresh rows). ----

const nomad = gata4se8NomadExample();
function nomadBank(bank: number): { pattern: PowderPattern; applied: AppliedModel; window: { min: number; max: number } } {
  const pattern = parseGsasHistogramPattern(nomad.rawData.text, "p", `bank ${bank}`, { radiation: { kind: "neutron-tof" }, bank });
  const instrument = parseInstrumentFile(nomad.rawInstrument.text).banks.find((b) => b.bank === bank)!.parameters;
  const session = loadedSession(nomad.structure, pattern, instrument, [], undefined, nomad.backgroundTerms, nomad.backgroundType);
  return { pattern, applied: appliedPhases(session)[0]!, window: nomad.rawData.bankWindows[String(bank)]! };
}

/** Window edges spread evenly in ln TOF over the first nine tenths (in ln TOF) of the pattern. */
function edgesOf(pattern: PowderPattern, n: number): number[] {
  const x0 = pattern.points[0]!.x, x1 = pattern.points[pattern.points.length - 1]!.x;
  return Array.from({ length: n + 1 }, (_, k) => x0 * Math.pow(x1 / x0, (0.9 * k) / n));
}

describe("NOMAD banks 1–5: the list's end under a sweep of the window's edge", () => {
  for (const bank of [1, 2, 3, 4]) {
    it(`bank ${bank}: the rule holds at every edge, and the list's end has no jump`, () => {
      const { pattern, applied, window } = nomadBank(bank);
      const edges = edgesOf(pattern, 300);
      let previous: { dMin: number; edge: number } | null = null;
      for (const edge of edges) {
        const now = expectTheRule(pattern, applied, edge, `bank ${bank}, edge ${edge.toFixed(1)} µs`);
        if (previous) {
          // d ln(list end)/d ln(edge) stays below 3 (it is 1 to 2.2 on these banks); the grid's rounding adds 10⁻⁴ a side.
          // The old rule stepped by 0.24 (bank 2), 0.12 (bank 3) and 0.04 (bank 4) in ln d between two edges 0.7 % apart.
          const step = Math.abs(Math.log(now.dMin / previous.dMin));
          expect(step, `bank ${bank}: the list's end from edge ${previous.edge.toFixed(1)} to ${edge.toFixed(1)} µs`).toBeLessThan(3 * Math.log(edge / previous.edge) + 2 * SNAP);
        }
        previous = { dMin: now.dMin, edge };
      }
      expectTheRule(pattern, applied, window.min, `bank ${bank}, its stored window`);
    });
  }

  it("bank 1 and bank 3 at their stored windows: the list ends one support below the edge, above the profile's stop", () => {
    // The old iteration did not converge here; its lowest iterate lay below the profile's stop, and the list ran down to the stop.
    for (const [bank, stop, from, to] of [[1, 0.4413, 0.575, 0.585], [3, 0.2694, 0.289, 0.293]] as const) {
      const { pattern, applied, window } = nomadBank(bank);
      const r = reflectionRange(pattern, applied, window);
      expect(r.stop, `bank ${bank}`).toBe("window");
      expect(r.dMin, `bank ${bank}`).toBeGreaterThan(from);
      expect(r.dMin, `bank ${bank}`).toBeLessThan(to);
      expect(r.dMin, `bank ${bank}`).toBeGreaterThan(stop);
      expect(r.fittedFrom).toBeUndefined();
      expect(tofListStart(pattern, applied, window).end).toBe("support");
    }
  });

  it("bank 2 across a window edge of d 0.673 Å (the old threshold): the list ends at the root, 0.68 × the edge's d, on both sides", () => {
    const { pattern, applied } = nomadBank(2);
    const c = applied.tof!;
    // Two edges 0.9 % apart. The old rule gave 0.681 × the edge's d at the first and 0.534 × at the second: a step of 0.24 in ln d.
    const ratios = [0.670, 0.676].map((d) => {
      const r = reflectionRange(pattern, applied, { min: c.difC * d + c.difA * d * d + c.difB / d + applied.zeroShift });
      expect(r.windowD).toBeCloseTo(d, 6);
      expect(r.stop).toBe("window");
      return r.dMin / r.windowD;
    });
    expect(ratios[0]!).toBeGreaterThan(0.675);
    expect(ratios[0]!).toBeLessThan(0.685);
    expect(ratios[1]!).toBeGreaterThan(0.675);
    expect(Math.abs(ratios[1]! - ratios[0]!)).toBeLessThan(1e-3);
  });

  it("bank 2's whole pattern: the limit is binding (the reflection at half the edge's d reaches the edge)", () => {
    const { pattern, applied } = nomadBank(2);
    const start = tofListStart(pattern, applied);
    expect(start.end).toBe("limit");
    expect(reachEnd(pattern, applied, 0.5 * start.windowD)!).toBeGreaterThanOrEqual(pattern.points[0]!.x);
    // At its stored window the root lies above the limit.
    expect(tofListStart(pattern, applied, nomadBank(2).window).end).toBe("support");
  });

  describe("bank 5: β ≤ 0 below d 0.2664 Å, and 1/β diverges just above it", () => {
    const { pattern, applied, window } = nomadBank(5);
    const edge = window.min;
    const reaches = (d: number): boolean => {
      const end = reachEnd(pattern, applied, d);
      return end !== null && end >= edge;
    };

    it("at its stored window the reaching reflections form two bands, and the list holds the one that ends at the window", () => {
      expect(edge).toBe(4000);
      // The bands: from the profile's stop to about 0.269 Å, and from 0.368 Å to the edge (0.404 Å). Between them nothing reaches.
      expect(reaches(0.26645)).toBe(true);
      expect(reaches(0.2690)).toBe(true);
      expect(reaches(0.2700)).toBe(false);
      expect(reaches(0.3200)).toBe(false);
      expect(reaches(0.3670)).toBe(false);
      expect(reaches(0.3685)).toBe(true);
      expect(tofWidthInvalidAt(applied, 0.2663)).toBe("β");
      const start = tofListStart(pattern, applied, window);
      expect(start.end).toBe("support");
      expect(start.d).toBeGreaterThan(0.3675);
      expect(start.d).toBeLessThan(0.3685);
      // The upper band's own end, to the solver's tolerance.
      expect(reaches(start.d)).toBe(true);
      expect(reaches(start.d * (1 - 1e-8))).toBe(false);
      const r = reflectionRange(pattern, applied, window);
      expect(r.stop).toBe("window");
      expect(r.dMin).toBeCloseTo(0.3678, 4);
      expect(r.fittedFrom).toBeUndefined();
      expect(generateReflections(applied.model.cell, applied.model.spaceGroup, r.dMin, r.dMax).length).toBe(633);
      // The whole pattern's list still runs to the profile's stop, as it always did.
      const whole = reflectionRange(pattern, applied);
      expect(whole.stop).toBe("profile");
      expect(whole.which).toBe("β");
      expect(whole.dMin).toBeGreaterThan(0.2663);
      expect(whole.dMin).toBeLessThan(0.2665);
      expectTheRule(pattern, applied, edge, "bank 5, its stored window", false);
    });

    it("every reflection of the band that ends at the window is listed; the lower band's are not (the owner's decision)", () => {
      const r = reflectionRange(pattern, applied, window);
      const list = generateReflections(applied.model.cell, applied.model.spaceGroup, r.dMin, r.dMax);
      const all = generateReflections(applied.model.cell, applied.model.spaceGroup, 0.2, r.dMax);
      // The reflections between half the edge's d and the edge whose support reaches the edge: 196.
      const reaching = all.filter((q) => q.d >= 0.5 * r.windowD && q.d <= r.windowD && reaches(q.d));
      expect(reaching.length).toBe(196);
      const listed = new Set(list.map((q) => `${q.h} ${q.k} ${q.l}`));
      const missing = reaching.filter((q) => !listed.has(`${q.h} ${q.k} ${q.l}`));
      // The upper band (0.368 Å up): none missing.
      expect(missing.filter((q) => q.d > 0.30).map((q) => `${q.h} ${q.k} ${q.l} (${q.d.toFixed(4)} Å)`)).toEqual([]);
      expect(reaching.filter((q) => q.d > 0.30).length).toBe(149);
      // The lower band, just above the β stop: 47 families from 0.2667 to 0.2692 Å, by the support alone reaching the
      // window with 1/β above 50 µs (4.7 µs at the window's edge). Not listed.
      expect(missing.length).toBe(47);
      expect(Math.min(...missing.map((q) => q.d))).toBeGreaterThan(0.2664);
      expect(Math.max(...missing.map((q) => q.d))).toBeLessThan(0.2693);
      const decay = (d: number): number => 1 / placePeaks(pattern, applied, [{ d, intensity: 1 }])[0]!.tof!.beta;
      for (const q of missing) expect(decay(q.d)).toBeGreaterThan(50);
      expect(decay(r.windowD)).toBeLessThan(5);
    });

    it("under the sweep the rule holds at every edge; the list's end steps once, at the edge (d 0.331 Å) where the two bands merge", () => {
      // A step is told by its size, not by a slope: the merge moves the list's end by 6.4 % in d at once (0.2664 →
      // 0.2841 Å), whatever the sweep's spacing. Just above the merge the end is continuous but steep (a square root at
      // the minimum of TOF + reach: slope 17 at 0.2 µs above it, under 3 from 10 µs on), and moves 2.6 % over the 25 µs
      // of one sweep interval at most. So: a jump above 4 % is a step; the pair right after it may move by up to 4 %;
      // every other pair keeps the slope bound of the other banks.
      const STEP = 0.04;
      const edges = edgesOf(pattern, 300);
      const steps: { from: number; to: number; edge: number; windowD: number }[] = [];
      let previous: { dMin: number; edge: number } | null = null;
      let afterStep = false;
      for (const e of edges) {
        const now = expectTheRule(pattern, applied, e, `bank 5, edge ${e.toFixed(1)} µs`, false);
        if (previous) {
          const jump = Math.abs(Math.log(now.dMin / previous.dMin));
          if (jump > STEP) {
            steps.push({ from: previous.dMin, to: now.dMin, edge: e, windowD: reflectionRange(pattern, applied, { min: e }).windowD });
            afterStep = true;
          } else {
            const bound = afterStep ? STEP : 3 * Math.log(e / previous.edge) + 2 * SNAP;
            expect(jump, `bank 5: the list's end from edge ${previous.edge.toFixed(1)} to ${e.toFixed(1)} µs`).toBeLessThan(bound);
            afterStep = false;
          }
        }
        previous = { dMin: now.dMin, edge: e };
      }
      expect(steps.length).toBe(1);
      const step = steps[0]!;
      // Below that edge every reflection from the β stop to the edge reaches it: one band, and the list starts at the stop.
      expect(step.from).toBeGreaterThan(0.2663);
      expect(step.from).toBeLessThan(0.2665);
      // Above it the bands are apart, and the list starts at the upper band's end: near the d where TOF + reach is lowest (0.2837 Å).
      expect(step.to).toBeGreaterThan(0.280);
      expect(step.to).toBeLessThan(0.292);
      expect(step.windowD).toBeGreaterThan(0.328);
      expect(step.windowD).toBeLessThan(0.335);
      // The step is 6 to 9 % in d (6.4 % at the merge itself, and the steep stretch above it within the same interval).
      expect(Math.log(step.to / step.from)).toBeLessThan(0.09);
    });

    it("the same step on a sweep 20 times finer across the merge (3250 to 3330 µs, 1.3 µs apart): one jump of 6.4 %, nothing else above 1 %", () => {
      let previous = NaN;
      const jumps: number[] = [];
      let largestOther = 0;
      for (let k = 0; k <= 60; k++) {
        const e = 3250 + (80 * k) / 60;
        const dMin = reflectionRange(pattern, applied, { min: e }).dMin;
        if (!Number.isNaN(previous)) {
          const jump = Math.abs(Math.log(dMin / previous));
          if (jump > 0.04) jumps.push(jump);
          else largestOther = Math.max(largestOther, jump);
        }
        previous = dMin;
      }
      expect(jumps.length).toBe(1);
      expect(jumps[0]!).toBeGreaterThan(0.063);
      expect(jumps[0]!).toBeLessThan(0.070);
      expect(largestOther).toBeLessThan(0.01);
    });

    it("the limit is not binding on bank 5 where half the edge's d falls inside the lower band: the list ends at the upper band", () => {
      // For window edges from d 0.53275 to 0.53535 Å half the edge's d lies in the lower band. At 0.534 Å it is 0.267 Å, and the
      // reflection there reaches the edge by its support.
      // The band that ends at the window stops at 0.92 × the edge all the same, and the end is "support", not "limit".
      const c = applied.tof!;
      const d = 0.534;
      const e = c.difC * d + c.difA * d * d + c.difB / d + applied.zeroShift;
      const half = reachEnd(pattern, applied, 0.5 * d);
      expect(half !== null && half >= e).toBe(true);
      const start = tofListStart(pattern, applied, { min: e });
      expect(start.end).toBe("support");
      expect(start.d / start.windowD).toBeGreaterThan(0.9);
    });
  });
});
