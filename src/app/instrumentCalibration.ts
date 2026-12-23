/**
 * Calibrating a time-of-flight bank against a line-position standard: the
 * instrument's constants and peak shape refined against a standard whose cell
 * is known, in GSAS-II's calibration convention, so that the instrument file
 * written from the result is what GSAS-II would have refined.
 *
 * The convention (the NOMAD instrument README states it): the standard's
 * sample terms are GSAS-II's new-phase defaults, size 1 µm and Lorentzian
 * microstrain 1000 × 10⁻⁶, held; the instrument's profile is what is left. The
 * cell is the standard's, held: difC and a cubic cell are one factor on every
 * d, exactly correlated, so the two are never free together. The positions are
 * fixed (by symmetry for silicon; a LaB₆ boron x is the caller's).
 *
 * The order, one bank at a time, with the scale and the background free
 * throughout; each step adds its terms to those already free:
 *   1. scale + background
 *   2. difC
 *   3. difC + zero
 *   4. difC + zero + difA, only when the bank's d-range supports difA: the
 *      correlation guard probes the three at the current values first and
 *      keeps difA at its starting value when the data cannot determine it
 *      (`difAGuard`)
 *   5. + α, β₀, β₁
 *   6. + σ₀, σ₁, σ₂
 *   7. + X, Y (the Lorentzian)
 *   8. the standard's U_iso, the instrument held
 * then the instrument's terms (U_iso held) and U_iso (the instrument held)
 * alternate, as the instrument–thermal rule of a sample refinement does, until
 * a cycle moves no term by more than SETTLED_ESD of its esd. The terms the
 * order does not name (difB, β_q, σ_q, Z) stay at the starting file's values.
 *
 * Pure, in the app layer beside the page's spec builder (buildPowderSpec), whose rows it
 * uses: the page's sample refinement is not touched. Nothing here frees a
 * difC in any other fit; buildStructureRefinement still emits it fixed.
 */

import type { StructureModel } from "@/core/crystal/types";
import type { InstrumentParameters } from "@/core/diffraction/instrument";
import type { PowderPattern } from "@/core/diffraction/types";
import type { RefinementParameter, RefinementResult } from "@/core/refinement/types";
import { refine } from "@/core/refinement/engine";
import { ModelDomainError } from "@/core/refinement/types";
import { readCorrelations, type CorrelatedPair } from "@/core/diagnostics/correlationGuard";
import { buildPowderSpec, GSAS2_NEW_PHASE_MUSTRAIN, GSAS2_NEW_PHASE_SIZE, tofFileProfileOf } from "@/app/powderSpec";
import { applyParameters } from "@/core/workflow/apply";
import { resolveTies } from "@/core/refinement/constraints";
import { buildPowderProblem, reflectionDRange, TOF_DMIN_FLOOR, type FitRange } from "@/core/workflow/powder";
import { dFromTof, tofFromD } from "@/core/diffraction/instrument";
import { generateReflections } from "@/core/diffraction/reflections";

export type TofInstrument = Extract<InstrumentParameters, { kind: "tof" }>;

/** The instrument terms a calibration refines, by their GSAS-II `.instprm` names. */
export type CalibratedTerm = "difC" | "Zero" | "difA" | "alpha" | "beta-0" | "beta-1" | "sig-0" | "sig-1" | "sig-2" | "X" | "Y";

/** Row id of each term in the powder spec. */
const ROW: Readonly<Record<CalibratedTerm, string>> = {
  difC: "tof_difC", Zero: "zero", difA: "tof_difA",
  alpha: "tof_alpha1", "beta-0": "tof_beta0", "beta-1": "tof_beta1",
  "sig-0": "tof_sig0", "sig-1": "tof_sig1", "sig-2": "tof_sig2",
  X: "tof_gamX", Y: "tof_gamY",
};

export const CALIBRATED_TERMS: readonly CalibratedTerm[] = ["difC", "Zero", "difA", "alpha", "beta-0", "beta-1", "sig-0", "sig-1", "sig-2", "X", "Y"];

/** A cycle that moves no term by more than this many esds has settled. */
export const SETTLED_ESD = 0.1;
/** At most this many cycles of the blocks after the first pass. */
export const MAX_CYCLES = 20;
/** A bank with fewer of the standard's reflections in its fit range than this is not calibrated. */
export const MIN_REFLECTIONS = 8;
/** A bank whose difC comes out with a relative esd above this is flagged as low-statistics (500 ppm: on the NOMAD 2023A Si data the good banks give 100–200 ppm; a threshold for the owner to confirm). */
export const LOW_STATISTICS_DIFC = 5e-4;

/**
 * A bank whose fit's GoF ends above this is flagged (the owner's decision, 2026-12-22: a poor fit is
 * no calibration). Twelve noise draws of each synthetic bank (Poisson-like noise on the fitted curve)
 * end at GoF 1.01–1.02 (bank 3) and 1.006–1.106 (bank 2); 2 leaves a wide margin for real data's
 * misfit of a standard while catching a fit like 4.4.
 */
export const MAX_CALIBRATION_GOF = 2;
/** A held term whose free value, from one trial step with it freed, lies farther than this many esds from the held one flags the bank (the owner's decision, 2026-12-22). */
export const HELD_FAR_ESD = 3;

/** The zero's limits in a calibration (µs): a starting file can be tens of µs off. */
const ZERO_BOUND = 500;

export interface TofCalibrationInput {
  /** The standard at its cell (standardStructure). */
  readonly structure: StructureModel;
  /** One bank's pattern. */
  readonly pattern: PowderPattern;
  /** The starting instrument for this bank: a GSAS-II `.instprm` bank (its profile terms are needed). */
  readonly start: TofInstrument;
  /** The fit window asked for; its low end is raised to calibrationWindow's when that is higher. */
  readonly fitRange?: FitRange;
  /** Chebyshev background terms (GSAS-II's calibrations use 6). */
  readonly backgroundTerms?: number;
  /**
   * How the correlation guard reads difC, the zero and difA among themselves.
   * "determined" (default): as one curve, TOF(d) = Zero + difC·d + difA·d², whose
   * coefficients trade off by construction while the curve is determined (as the
   * page reads U, V, W): held only when the data cannot determine one at all (a
   * null direction). "pairwise": any pair at |ρ| ≥ CORRELATION_LIMIT holds the
   * later one; on the NOMAD silicon data it holds difA in every bank (ρ −0.96 to
   * −0.98) and leaves difC tens of esd off on synthetic data. Every other pair
   * is guarded pairwise either way.
   */
  readonly difAGuard?: "pairwise" | "determined";
  /** Terms held at their starting value whatever the order says (e.g. a term the user keeps). */
  readonly hold?: readonly CalibratedTerm[];
  /**
   * How difC, the zero and difA are found (the owner's decision D-40, 2026-12-22). "peaks" (default):
   * GSAS-II's route (Operations/Calibrate): each isolated peak of the standard fitted for its position,
   * then difC, Zero and difA by weighted least squares of those positions against the standard's d, the
   * profile terms after with the three held; the positions fitted again with the profile so found. "pattern":
   * the whole-pattern fit of round 1, the three freed in blocks with the profile.
   */
  readonly route?: "peaks" | "pattern";
}

export interface CalibrationStep {
  /** "difC", "difC + zero", "α, β₀, β₁", … */
  readonly name: string;
  readonly cycle: number;
  readonly free: readonly string[];
  readonly status: RefinementResult["status"];
  readonly wR: number;
  readonly gof: number;
  /** The largest |shift| / esd over the step's own terms. */
  readonly maxShiftEsd: number;
  /** Pairs of the step's free rows (background excluded) at |ρ| ≥ 0.8. */
  readonly correlations: readonly { readonly a: string; readonly b: string; readonly coefficient: number }[];
}

export interface TofCalibrationResult {
  /** "calibrated", or "uncovered" (too few of the standard's reflections: nothing refined). */
  readonly status: "calibrated" | "uncovered";
  /** The bank's instrument with the calibrated terms (profileProgram "gsas"). */
  readonly instrument: TofInstrument;
  /** Each calibrated term's value and esd (conditional on the other blocks held, as refined). */
  readonly terms: Readonly<Partial<Record<CalibratedTerm, { readonly value: number; readonly esd: number; readonly start: number; readonly refined: boolean }>>>;
  /** The standard's U_iso per site (Å²) with esd. */
  readonly uiso: Readonly<Record<string, { readonly value: number; readonly esd: number }>>;
  readonly difA: { readonly refined: boolean };
  /** The terms the correlation guard (or a bound) kept at the file's value, and why; `bound` when the term, refined, ran to its bound: the bank is then not clean (the owner's decision, 2026-12-22). */
  readonly guardStops: readonly { readonly term: string; readonly why: string; readonly bound?: true }[];
  /** False when, at the end, a calibration or profile term still correlates at |ρ| ≥ CORRELATION_LIMIT with another free one. */
  readonly separable: boolean;
  /** Those pairs, by `.instprm` name. */
  readonly finalCorrelations: readonly { readonly a: string; readonly b: string; readonly coefficient: number }[];
  readonly steps: readonly CalibrationStep[];
  readonly settled: boolean;
  readonly reflections: number;
  /** The fit window used (calibrationWindow). */
  readonly window: CalibrationWindow;
  readonly wR: number;
  readonly gof: number;
  /** Plain statements for the user: a bank not calibrated, low statistics, difA held. */
  readonly flags: readonly string[];
  /** The final rows (for a plot or a report). */
  readonly parameters: readonly RefinementParameter[];
  /** The calculated pattern at the final rows, point by point (empty when not calibrated). */
  readonly yCalc: readonly number[];
}

const B_PER_U = 8 * Math.PI * Math.PI;

/** Calibrate one TOF bank (see the module comment for the order). */
export function calibrateTofBank(input: TofCalibrationInput): TofCalibrationResult {
  const { structure, pattern, start } = input;
  if (!tofFileProfileOf(start)) throw new Error("The starting instrument gives no TOF profile (alpha, beta-0, sig-1): a GSAS-II .instprm bank is needed");
  const spec = buildPowderSpec(structure, pattern, start, true, input.backgroundTerms ?? 6);
  const held = new Set(input.hold ?? []);
  let params: RefinementParameter[] = spec.params.map((p) => {
    const q: RefinementParameter = { ...p, fixed: p.kind !== "scale" && p.kind !== "background" };
    return p.kind === "zeroShift" ? { ...q, min: -ZERO_BOUND, max: ZERO_BOUND } : q;
  });
  const has = (id: string): boolean => params.some((p) => p.id === id);
  // The held sample terms are GSAS-II's: check them, they are the convention.
  for (const [id, want] of [["tofSampleLorentz", GSAS2_NEW_PHASE_MUSTRAIN], ["tofSampleSize", GSAS2_NEW_PHASE_SIZE], ["tofSampleGauss", 0]] as const) {
    const p = params.find((q) => q.id === id);
    if (!p || p.value !== want || !p.fixed) throw new Error(`calibration: the sample row ${id} must be held at ${want}`);
  }
  if (params.some((p) => p.kind === "cellLength" && !p.fixed)) throw new Error("calibration: the cell is never free with difC");

  const startValue: Record<string, number> = Object.fromEntries(params.map((p) => [p.id, p.value]));
  /** A starting value as a line states it: to 10 figures (1.43, not 1.4300000000000002). */
  const shown = (v: number): number => Number(v.toPrecision(10));
  const window = calibrationWindow(pattern, start, input.fitRange);
  const reflections = countReflections(structure, pattern, params, spec.bindings, window);
  const steps: CalibrationStep[] = [];
  const guardStops: { term: string; why: string; bound?: true }[] = [];
  const esd: Record<string, number> = {};
  const flags: string[] = [];

  const run = (name: string, cycle: number, ids: readonly string[], probe = false): RefinementResult => {
    const free = new Set(ids.filter(has));
    const rows = params.map((p) => ({ ...p, fixed: !(p.kind === "scale" || p.kind === "background" || free.has(p.id)) }));
    const before = Object.fromEntries(rows.map((p) => [p.id, p.value]));
    let result: RefinementResult;
    try {
      result = refine(buildPowderProblem(structure, pattern, rows, spec.bindings, spec.profile, [], window),
        probe ? { maxIterations: 0, correlationThreshold: 0.5, maxReportedCorrelations: 64 } : { maxIterations: 40, correlationThreshold: 0.8, maxReportedCorrelations: 64 });
    } catch (e) {
      // A step the profile cannot take (σ² ≤ 0 inside the window): nothing moves, the step is failed.
      if (!(e instanceof ModelDomainError)) throw e;
      if (!probe) steps.push({ name, cycle, free: [...free], status: "failed", wR: NaN, gof: NaN, maxShiftEsd: 0, correlations: [] });
      return { status: "failed", parameters: {}, esd: {}, agreement: {} as RefinementResult["agreement"], history: [], message: e.message };
    }
    if (probe) return result;
    params = rows.map((p) => (result.parameters[p.id] !== undefined ? { ...p, value: result.parameters[p.id]!, esd: result.esd[p.id] ?? 0 } : p));
    let maxShiftEsd = 0;
    for (const id of free) {
      const e = result.esd[id] ?? 0;
      esd[id] = e;
      if (e > 0) maxShiftEsd = Math.max(maxShiftEsd, Math.abs((result.parameters[id] ?? before[id]!) - before[id]!) / e);
    }
    const kind = new Map(params.map((p) => [p.id, p.kind]));
    const correlations = (result.diagnostics?.highCorrelations ?? [])
      .filter((c) => kind.get(c.parameterIdA) !== "background" && kind.get(c.parameterIdB) !== "background" && Math.abs(c.coefficient) >= 0.8)
      .map((c) => ({ a: c.parameterIdA, b: c.parameterIdB, coefficient: c.coefficient }));
    steps.push({
      name, cycle, free: [...free], status: result.status,
      wR: 100 * (result.agreement.rWeighted ?? NaN), gof: result.agreement.goodnessOfFit ?? NaN, maxShiftEsd, correlations,
    });
    return result;
  };
  /** One refinement of these terms from the current values that changes nothing here: what the data want of them. */
  const trialFree = (ids: readonly string[]): RefinementResult | null => {
    const free = new Set(ids.filter(has));
    const trialRows = params.map((p) => ({ ...p, fixed: !(p.kind === "scale" || p.kind === "background" || free.has(p.id)) }));
    try {
      const r = refine(buildPowderProblem(structure, pattern, trialRows, spec.bindings, spec.profile, [], window), { maxIterations: 40 });
      return r.status === "failed" ? null : r;
    } catch (e) {
      if (e instanceof ModelDomainError) return null;
      throw e;
    }
  };
  const rows = (terms: readonly CalibratedTerm[]): string[] => terms.filter((t) => !held.has(t)).map((t) => ROW[t]).filter(has);
  const uisoRows = params.filter((p) => p.kind === "bIso").map((p) => p.id);

  if (reflections < MIN_REFLECTIONS) {
    flags.push(`Not calibrated: the fit range holds ${reflections} of the standard's reflections, fewer than ${MIN_REFLECTIONS}.`);
    return {
      status: "uncovered", instrument: start, terms: {}, uiso: {}, difA: { refined: false }, steps, settled: false,
      reflections, window, wR: NaN, gof: NaN, flags, parameters: params, guardStops, separable: false, finalCorrelations: [], yCalc: [],
    };
  }

  // The correlation guard, as the page's: a probe of the free set at the current values, read
  // with readCorrelations (the TOF peak-shape terms among themselves are listed, not stopped).
  // "determined": difC, the zero and difA are one curve, TOF(d), exempt among themselves.
  const oneCurve = new Set([ROW.difC, ROW.Zero, ROW.difA]);
  const guardPairs = (ids: readonly string[]): { pairs: readonly CorrelatedPair[]; undetermined: readonly string[] } => {
    const probe = run("probe", 0, ids, true);
    // A probe the profile cannot be evaluated at tells nothing: every candidate counts as undetermined.
    if (probe.status === "failed" && Object.keys(probe.parameters).length === 0) return { pairs: [], undetermined: [...ids] };
    const rowsNow = params.map((p) => ({ ...p, fixed: !(p.kind === "scale" || p.kind === "background" || ids.includes(p.id)) }));
    const check = readCorrelations(probe, rowsNow);
    const pairs = check.correlated.filter((c) => (input.difAGuard ?? "determined") === "pairwise" || !(oneCurve.has(c.a) && oneCurve.has(c.b)));
    return { pairs, undetermined: check.undetermined };
  };
  const instrumentRows: string[] = [];
  // Add a block to the free terms; a term the guard stops is held at the file's value: the one this
  // order frees later of each correlated pair, and any the data cannot determine at all.
  const addBlock = (name: string, added: readonly string[]): void => {
    if (added.length === 0) return;
    const candidate = [...instrumentRows, ...added];
    const { pairs, undetermined } = guardPairs(candidate);
    const order = (id: string): number => candidate.indexOf(id);
    const hold = new Map<string, string>();
    for (const id of added) if (undetermined.includes(id)) hold.set(id, `${termOf(id)} held at ${shown(startValue[id]!)}: the bank's data cannot determine it with the other free terms.`);
    for (const c of pairs) {
      const later = order(c.a) > order(c.b) ? c.a : c.b;
      const other = later === c.a ? c.b : c.a;
      if (hold.has(later) || hold.has(other)) continue;
      hold.set(later, `${termOf(later)} held at ${shown(startValue[later]!)}: over this bank's d-range it correlates with ${termOf(other)} at ${c.coefficient.toFixed(3)}.`);
    }
    // A term freed earlier that the guard now stops goes back to the file's value, held.
    for (const id of hold.keys()) {
      if (added.includes(id)) continue;
      instrumentRows.splice(instrumentRows.indexOf(id), 1);
      params = params.map((p) => (p.id === id ? { ...p, value: startValue[id]! } : p));
    }
    for (const [id, why] of hold) {
      flags.push(why);
      guardStops.push({ term: termOf(id), why });
    }
    const kept = added.filter((id) => !hold.has(id));
    if (kept.length === 0) return;
    const before = params;
    const base = [...instrumentRows];
    instrumentRows.push(...kept);
    // runHolding holds (and names) a term that runs to its bound.
    if (runHolding(name, 0)) return;
    const survived = kept.filter((id) => instrumentRows.includes(id));
    params = before;
    instrumentRows.splice(0, instrumentRows.length, ...base);
    for (const id of survived) {
      const why = `${termOf(id)} held at ${shown(startValue[id]!)}: refined with ${name.replace(/^\+ /, "")}, the profile left its valid range (${steps[steps.length - 1]?.name ?? ""} failed).`;
      flags.push(why);
      guardStops.push({ term: termOf(id), why });
    }
  };
  // A term that ends on its bound is one the bank does not determine (a rise time far shorter
  // than the Gaussian width, say): back to the step's start, the term held at the starting file's value,
  // named, and the bank not clean (the owner's decision of 2026-12-22: a railed term is not a calibration).
  const runHolding = (name: string, cycle: number): boolean => {
    for (;;) {
      const saved = params;
      const result = run(name, cycle, instrumentRows);
      if (result.status === "failed" && result.message !== undefined && Object.keys(result.parameters).length === 0) return false;
      const railed = (result.diagnostics?.atBounds ?? []).map((b) => b.parameterId).filter((id) => instrumentRows.includes(id));
      if (railed.length === 0) return true;
      steps.pop();
      // Back to the values before the step (a valid profile), the railed terms at the starting file's values, held.
      params = saved.map((p) => (railed.includes(p.id) ? { ...p, value: startValue[p.id]! } : p));
      for (const id of railed) {
        instrumentRows.splice(instrumentRows.indexOf(id), 1);
        const why = `${termOf(id)} held at ${shown(startValue[id]!)}: refined, it ran to its bound (the bank does not determine it).`;
        flags.push(why);
        guardStops.push({ term: termOf(id), why, bound: true });
      }
    }
  };

  /** Run each path from the same state; keep the one whose last step fits best (lowest wR, same window and data). */
  const bestOf = (paths: readonly (() => void)[]): void => {
    const saved = { params, rows: [...instrumentRows], steps: steps.length, flags: flags.length, stops: guardStops.length, esd: { ...esd } };
    let best: { wR: number; state: { params: RefinementParameter[]; rows: string[]; steps: CalibrationStep[]; flags: string[]; stops: { term: string; why: string; bound?: true }[]; esd: Record<string, number> } } | null = null;
    for (const path of paths) {
      params = saved.params;
      instrumentRows.splice(0, instrumentRows.length, ...saved.rows);
      steps.length = saved.steps; flags.length = saved.flags; guardStops.length = saved.stops;
      for (const k of Object.keys(esd)) delete esd[k];
      Object.assign(esd, saved.esd);
      path();
      const wR = steps.length > saved.steps ? steps[steps.length - 1]!.wR : Infinity;
      if (!best || wR < best.wR) {
        best = { wR, state: { params, rows: [...instrumentRows], steps: steps.slice(saved.steps), flags: flags.slice(saved.flags), stops: guardStops.slice(saved.stops), esd: { ...esd } } };
      }
    }
    const b = best!.state;
    params = b.params;
    instrumentRows.splice(0, instrumentRows.length, ...b.rows);
    steps.length = saved.steps; steps.push(...b.steps);
    flags.length = saved.flags; flags.push(...b.flags);
    guardStops.length = saved.stops; guardStops.push(...b.stops);
    for (const k of Object.keys(esd)) delete esd[k];
    Object.assign(esd, b.esd);
  };

  // 1–4: scale + background; then difC, the zero and difA: from the peaks' positions (GSAS-II's route), or freed in
  // blocks in the whole-pattern fit.
  run("scale + background", 0, []);
  const route = input.route ?? "peaks";
  /** The calibration terms the peaks' positions gave (route "peaks"), with their esds in `esd`. */
  const fromPositions = new Set<string>();
  /** The instrument as the rows now hold it. */
  const instrumentNow = (): TofInstrument => {
    const v = (t: CalibratedTerm): number | undefined => (has(ROW[t]) ? params.find((p) => p.id === ROW[t])!.value : undefined);
    const pick = (t: CalibratedTerm, key: keyof TofInstrument): Partial<TofInstrument> => (v(t) !== undefined ? { [key]: v(t) } as Partial<TofInstrument> : {});
    return { ...start, ...pick("difC", "difC"), ...pick("Zero", "zero"), ...pick("difA", "difA"), ...pick("alpha", "alpha"), ...pick("beta-0", "beta0"), ...pick("beta-1", "beta1"), ...pick("sig-0", "sig0"), ...pick("sig-1", "sig1"), ...pick("sig-2", "sig2"), ...pick("X", "gamX"), ...pick("Y", "gamY") } as TofInstrument;
  };
  /**
   * GSAS-II's route: each isolated reflection of the standard (no other within three peak widths, its window inside the
   * fit range), searched for near its predicted position and fitted alone in a window of ±3 widths, its position (the
   * zero shift that places it), intensity, Gaussian width and local background free, its rise and decay the profile's; then TOF = Zero + difC·d + difA·d² (+ difB/d, the file's) by weighted least
   * squares of the positions against the standard's d, the esds from that fit's covariance (scaled up by √χ²ν where
   * above 1). difA where six positions or more allow it, the zero with three or more, difC always.
   */
  const fitPositions = (cycle: number): number => {
    const inst = instrumentNow();
    const valuesNow = Object.fromEntries(params.map((p) => [p.id, p.value]));
    const applied = applyParameters(structure, spec.bindings, resolveTies(params, valuesNow));
    const ds = [...new Set(generateReflections(applied.model.cell, applied.model.spaceGroup, window.dMin * 0.98, window.dMax * 1.02).map((r) => Number(r.d.toFixed(6))))].sort((a, b) => a - b);
    const at = ds.map((d) => ({ d, tof: tofFromD(inst, d), w: tofFwhm(inst, d) }));
    const zeroId = ROW.Zero, sigId = ROW["sig-0"];
    const background = params.filter((p) => p.kind === "background").slice(0, 2).map((p) => p.id);
    const points: { d: number; tof: number; esd: number }[] = [];
    at.forEach((pk, i) => {
      const half = 3 * pk.w;
      const crowded = at.some((o, j) => j !== i && Math.abs(o.tof - pk.tof) < 3 * Math.max(o.w, pk.w));
      if (crowded || pk.tof - half < window.min || pk.tof + half > window.max) return;
      // The peak searched for first, as GSAS-II's peak pick does: the data's highest point within reach of the predicted
      // position (the starting file can be several widths off on a high-resolution bank), short of a neighbour.
      const gap = Math.min(...at.filter((_, j) => j !== i).map((o) => Math.abs(o.tof - pk.tof)));
      const reach = Math.min(5 * pk.w + 1e-3 * pk.tof, 0.5 * gap);
      let top = -Infinity, found = pk.tof;
      for (const q of pattern.points) if (Math.abs(q.x - pk.tof) <= reach && q.yObs > top) { top = q.yObs; found = q.x; }
      const centre = found;
      if (centre - half < window.min || centre + half > window.max) return;
      const free = new Set([zeroId, sigId, ...background].filter(has));
      const startZero = (inst.zero ?? 0) + (centre - pk.tof);
      const rowsHere = params.map((p) => ({ ...p, ...(p.id === zeroId ? { value: startZero } : {}), fixed: !(p.kind === "scale" || free.has(p.id)) }));
      let r: RefinementResult;
      try {
        r = refine(buildPowderProblem(structure, pattern, rowsHere, spec.bindings, spec.profile, [], { min: centre - half, max: centre + half }), { maxIterations: 40 });
      } catch (e) {
        if (e instanceof ModelDomainError) return;
        throw e;
      }
      const z = r.parameters[zeroId], e = r.esd[zeroId];
      if (r.status === "failed" || z === undefined || !(e !== undefined && e > 0) || !Number.isFinite(z)) return;
      points.push({ d: pk.d, tof: tofFromD({ ...inst, zero: z }, pk.d), esd: e });
      if (process.env.PEAK_DEBUG) console.log(`PEAKPT d ${pk.d} pred ${pk.tof.toFixed(2)} found ${centre.toFixed(2)} fit ${tofFromD({ ...inst, zero: z }, pk.d).toFixed(3)} ± ${e.toPrecision(2)} w ${pk.w.toFixed(2)} status ${r.status}`);
    });
    const difB = start.difB ?? 0;
    const terms: CalibratedTerm[] = points.length >= 6 ? ["Zero", "difC", "difA"] : points.length >= 3 ? ["Zero", "difC"] : points.length >= 1 ? ["difC"] : [];
    if (terms.length === 0) return 0;
    const fixedPart = (d: number): number => difB / d + (terms.includes("Zero") ? 0 : inst.zero ?? 0) + (terms.includes("difA") ? 0 : (inst.difA ?? 0) * d * d);
    const col = (t: CalibratedTerm, d: number): number => (t === "Zero" ? 1 : t === "difC" ? d : d * d);
    const n = terms.length;
    const ata = Array.from({ length: n }, () => new Array<number>(n).fill(0));
    const atb = new Array<number>(n).fill(0);
    for (const q of points) {
      const w = 1 / (q.esd * q.esd);
      const y = q.tof - fixedPart(q.d);
      for (let a = 0; a < n; a++) {
        atb[a]! += w * col(terms[a]!, q.d) * y;
        for (let b = 0; b < n; b++) ata[a]![b]! += w * col(terms[a]!, q.d) * col(terms[b]!, q.d);
      }
    }
    const inv = invertSymmetric(ata);
    if (!inv) return 0;
    const x = inv.map((row) => row.reduce((t, v, b) => t + v * atb[b]!, 0));
    let chi2 = 0;
    for (const q of points) {
      const pred = fixedPart(q.d) + terms.reduce((t, term, a) => t + x[a]! * col(term, q.d), 0);
      chi2 += ((q.tof - pred) / q.esd) ** 2;
    }
    const scale = points.length > n ? Math.max(1, chi2 / (points.length - n)) : 1;
    terms.forEach((t, a) => {
      if (!has(ROW[t])) return;
      params = params.map((p) => (p.id === ROW[t] ? { ...p, value: x[a]! } : p));
      esd[ROW[t]] = Math.sqrt(inv[a]![a]! * scale);
      fromPositions.add(ROW[t]);
    });
    steps.push({ name: `peak positions → ${terms.join(", ")} (${points.length} peaks)`, cycle, free: terms.map((t) => ROW[t]), status: "converged", wR: steps[steps.length - 1]?.wR ?? NaN, gof: Math.sqrt(chi2 / Math.max(1, points.length - n)), maxShiftEsd: 0, correlations: [] });
    return points.length;
  };
  // Both routes start from the whole-pattern blocks: the peaks' shapes (rise, decay, widths) come from that first pass,
  // and the peaks' positions, fitted with them, then give difC, the zero and difA (route "peaks").
  addBlock("difC", rows(["difC"]));
  addBlock("difC + zero", rows(["Zero"]));
  addBlock("difC + zero + difA", rows(["difA"]));
  const difARefined = instrumentRows.includes(ROW.difA) || fromPositions.has(ROW.difA);
  // 5–7: the profile, each block added to the terms already free.
  // The rise and the decay: freed together (the brief's order), and again with the decay first and
  // the rise after it; the first pass that fits better at its end is kept. On a bank whose rise time
  // is far below the Gaussian width the joint step can fall into a false minimum (synthetic Si on a
  // low-resolution bank: β₀ collapsed to 0 and difC moved 19 esd, at a GoF of 1.05 against 1.00).
  // The rest of the first pass (5–8) runs both ways and the one that fits better at its end is kept.
  const rest = (): void => {
    addBlock("+ σ₀, σ₁, σ₂", rows(["sig-0", "sig-1", "sig-2"]));
    addBlock("+ X, Y", rows(["X", "Y"]));
    // 8: the standard's U_iso with the instrument held.
    if (uisoRows.length > 0) run("U_iso (instrument held)", 0, uisoRows);
  };
  bestOf([
    () => { addBlock("+ α, β₀, β₁", rows(["alpha", "beta-0", "beta-1"])); rest(); },
    () => { addBlock("+ β₀, β₁", rows(["beta-0", "beta-1"])); addBlock("+ α", rows(["alpha"])); rest(); },
  ]);
  // GSAS-II's route: the peaks' positions with the profile now found, difC, the zero and difA from them and held; the
  // profile refined again with them held; and the positions once more.
  if (route === "peaks") {
    for (const id of [ROW.difC, ROW.Zero, ROW.difA]) if (instrumentRows.includes(id)) instrumentRows.splice(instrumentRows.indexOf(id), 1);
    for (let pass = 0; pass < 2; pass++) {
      fitPositions(pass);
      run("scale + background (the positions' calibration)", pass, []);
      if (!runHolding("profile (difC, zero, difA held at the positions')", pass)) break;
    }
    fitPositions(2);
    run("scale + background (the positions' calibration)", 2, []);
  }
  // Then the instrument's terms and U_iso alternate.
  let settled = false;
  for (let cycle = 1; cycle <= MAX_CYCLES && !settled; cycle++) {
    if (!runHolding("instrument (U_iso held)", cycle)) {
      flags.push("Stopped: a refinement of the instrument's terms left the profile's valid range (σ² ≤ 0 inside the window).");
      break;
    }
    let worst = steps[steps.length - 1]!.maxShiftEsd;
    if (uisoRows.length > 0) {
      run("U_iso (instrument held)", cycle, uisoRows);
      worst = Math.max(worst, steps[steps.length - 1]!.maxShiftEsd);
    }
    settled = worst <= SETTLED_ESD;
  }
  // The final check: the guard on the whole free instrument set at the end. A pair that correlates there has the one
  // freed later held at the starting file's value and named, as during the pass (round 1, item 3), and the instrument
  // refined again without it; a pair still left after that is flagged.
  for (let round = 0; round < 3; round++) {
    const pairs = guardPairs(instrumentRows).pairs.filter((c) => !(oneCurve.has(c.a) && oneCurve.has(c.b)));
    if (pairs.length === 0) break;
    const order = (id: string): number => instrumentRows.indexOf(id);
    const hold = new Map<string, string>();
    for (const c of pairs) {
      const later = order(c.a) > order(c.b) ? c.a : c.b;
      const other = later === c.a ? c.b : c.a;
      if (hold.has(later) || hold.has(other)) continue;
      hold.set(later, `${termOf(later)} held at ${shown(startValue[later]!)}: at the end it correlates with ${termOf(other)} at ${c.coefficient.toFixed(3)}; this bank does not tell them apart.`);
    }
    for (const [id, why] of hold) {
      instrumentRows.splice(instrumentRows.indexOf(id), 1);
      params = params.map((p) => (p.id === id ? { ...p, value: startValue[id]! } : p));
      flags.push(why);
      guardStops.push({ term: termOf(id), why });
    }
    if (!runHolding("instrument (after the final hold)", MAX_CYCLES + 1 + round)) break;
  }
  const finalPairs = guardPairs(instrumentRows).pairs.map((c) => ({ a: termOf(c.a), b: termOf(c.b), coefficient: c.coefficient }));
  for (const c of finalPairs) flags.push(`Not separable: at the end ${c.a} and ${c.b} correlate at ${c.coefficient.toFixed(3)}; this bank does not tell them apart.`);
  if (!settled) flags.push(`Not settled: after ${MAX_CYCLES} cycles a block still moves by more than ${SETTLED_ESD} esd.`);

  // Every esd from one joint step over all the fitted terms (the owner's decision, 2026-12-22): each includes its
  // correlations with the other blocks, where the blocks' own steps gave esds conditional on the others held.
  const jointIds = [...instrumentRows, ...uisoRows];
  const joint = jointIds.length > 0 ? run("joint esds (every fitted term)", MAX_CYCLES + 9, jointIds, true) : null;
  if (joint && Object.keys(joint.esd).length > 0) for (const id of jointIds) if ((joint.esd[id] ?? 0) > 0) esd[id] = joint.esd[id]!;

  // A held term far from what the data want: one trial step with it freed beside the others; its free value more than
  // HELD_FAR_ESD esd from the held one flags the bank (the owner's decision, 2026-12-22). A term the data cannot
  // determine at all (no esd from the trial) is not judged so.
  const heldFar: string[] = [];
  const judged = [...guardStops.map((g) => g.term), ...[...held].map((t) => t as string)].filter((t, i, all) => all.indexOf(t) === i);
  for (const term of judged) {
    const g = { term };
    const id = ROW[g.term as CalibratedTerm];
    if (!id || !has(id) || instrumentRows.includes(id)) continue;
    const trial = trialFree([...instrumentRows, id]);
    const v = trial?.parameters[id];
    const e = trial?.esd[id];
    if (v === undefined || e === undefined || !(e > 0) || !Number.isFinite(v)) continue;
    const held = params.find((p) => p.id === id)!.value;
    const off = Math.abs(v - held) / e;
    if (off > HELD_FAR_ESD) heldFar.push(`Held far from the data: ${g.term} is held at ${shown(held)}, and freed in one trial step the data put it at ${shown(v)} ± ${Number(e.toPrecision(2))}, ${off.toFixed(1)} esd away.`);
  }
  flags.push(...heldFar);

  const value = (id: string): number => params.find((p) => p.id === id)!.value;
  const terms: Partial<Record<CalibratedTerm, { value: number; esd: number; start: number; refined: boolean }>> = {};
  for (const t of CALIBRATED_TERMS) {
    if (!has(ROW[t])) continue;
    const refined = instrumentRows.includes(ROW[t]) || fromPositions.has(ROW[t]);
    terms[t] = { value: value(ROW[t]), esd: refined ? esd[ROW[t]] ?? 0 : 0, start: startValue[ROW[t]]!, refined };
  }
  const difC = terms.difC!;
  // A bank whose data determine none of difC, the zero and difA calibrates nothing (a blank bank: round 1, item 1).
  if (!(["difC", "Zero", "difA"] as const).some((t) => terms[t]?.refined)) flags.push("Not determined: the data determine none of difC, Zero and difA; each is the starting file's.");
  if (difC.esd / difC.value > LOW_STATISTICS_DIFC) flags.push(`Low statistics: difC's relative esd ${(1e6 * difC.esd / difC.value).toFixed(0)} ppm is above ${(1e6 * LOW_STATISTICS_DIFC).toFixed(0)} ppm.`);
  const uiso: Record<string, { value: number; esd: number }> = {};
  for (const p of params.filter((q) => q.kind === "bIso")) uiso[p.label.replace(/ B$/, "")] = { value: p.value / B_PER_U, esd: (esd[p.id] ?? 0) / B_PER_U };
  const last = [...steps].reverse().find((q) => Number.isFinite(q.wR) && q.name !== "joint esds (every fitted term)") ?? steps[steps.length - 1]!;
  // A poor fit is no calibration (the owner's decision, 2026-12-22).
  if (Number.isFinite(last.gof) && last.gof > MAX_CALIBRATION_GOF) flags.push(`Poor fit: GoF ${last.gof.toFixed(2)} (wR ${last.wR.toFixed(1)} %) is above ${MAX_CALIBRATION_GOF}.`);
  const instrument: TofInstrument = {
    ...start,
    difC: difC.value,
    ...(terms.difA ? { difA: terms.difA.value } : {}),
    ...(terms.Zero ? { zero: terms.Zero.value } : {}),
    ...(terms.alpha ? { alpha: terms.alpha.value } : {}),
    ...(terms["beta-0"] ? { beta0: terms["beta-0"].value } : {}),
    ...(terms["beta-1"] ? { beta1: terms["beta-1"].value } : {}),
    ...(terms["sig-0"] ? { sig0: terms["sig-0"].value } : {}),
    ...(terms["sig-1"] ? { sig1: terms["sig-1"].value } : {}),
    ...(terms["sig-2"] ? { sig2: terms["sig-2"].value } : {}),
    ...(terms.X ? { gamX: terms.X.value } : {}),
    ...(terms.Y ? { gamY: terms.Y.value } : {}),
    profileProgram: "gsas",
  };
  return {
    status: "calibrated", instrument, terms, uiso, difA: { refined: difARefined }, guardStops, separable: finalPairs.length === 0, finalCorrelations: finalPairs,
    steps, settled, reflections, window, wR: last.wR, gof: last.gof, flags, parameters: params,
    yCalc: [...buildPowderProblem(structure, pattern, params, spec.bindings, spec.profile).calculate(Object.fromEntries(params.map((p) => [p.id, p.value])))],
  };
}

/** The fit window starts this many peak widths (FWHM at its lowest modelled d) above that d. */
export const SUPPORT_FWHM = 4;

/** A calibration's fit window (µs) and the d-spacings at its ends (Å). */
export interface CalibrationWindow {
  readonly min: number;
  readonly max: number;
  readonly dMin: number;
  readonly dMax: number;
}

/**
 * The fit window of a calibration. Its low end is the requested one or, when higher, the
 * lowest d the pattern is modelled at (the data's first point, and never below
 * TOF_DMIN_FLOOR: no reflection is calculated below it) plus SUPPORT_FWHM peak widths, so that
 * no point in the window takes intensity from a reflection that is not calculated.
 */
export function calibrationWindow(pattern: PowderPattern, start: TofInstrument, fitRange?: FitRange): CalibrationWindow {
  const xs = pattern.points.map((p) => p.x);
  const lo = Math.min(...xs), hi = Math.max(...xs);
  const dLowest = Math.max(dFromTof(start, lo), TOF_DMIN_FLOOR);
  const floor = tofFromD(start, dLowest) + SUPPORT_FWHM * tofFwhm(start, dLowest);
  const min = Math.max(fitRange?.min ?? lo, floor, lo);
  const max = Math.min(fitRange?.max ?? hi, hi);
  return { min, max, dMin: dFromTof(start, min), dMax: dFromTof(start, max) };
}

/**
 * A TOF peak's full width at half maximum (µs), from a GSAS-II file's terms with GSAS-II's
 * new-phase sample broadening: the Gaussian and Lorentzian widths combined in quadrature, plus
 * the rise and decay lengths (ln 2/α, ln 2/β). An upper estimate, for the window only.
 */
export function tofFwhm(p: TofInstrument, d: number): number {
  const sig2 = (p.sig0 ?? 0) + (p.sig1 ?? 0) * d * d + (p.sig2 ?? 0) * d ** 4 + (p.sigQ ?? 0) * d;
  const gamma = (p.gamX ?? 0) * d + (p.gamY ?? 0) * d * d + (p.gamZ ?? 0)
    + 1e-6 * p.difC * d * GSAS2_NEW_PHASE_MUSTRAIN + 1e-4 * p.difC * d * d / GSAS2_NEW_PHASE_SIZE;
  const alpha = (p.alpha ?? 0) / d;
  const beta = (p.beta0 ?? 0) + (p.beta1 ?? 0) / d ** 4 + (p.betaQ ?? 0) / (d * d);
  const core = Math.hypot(2 * Math.sqrt(2 * Math.LN2) * Math.sqrt(Math.max(sig2, 0)), Math.max(gamma, 0));
  return core + (alpha > 0 ? Math.LN2 / alpha : 0) + (beta > 0 ? Math.LN2 / beta : 0);
}

/** The `.instprm` name of a row id, for the user. */
function termOf(id: string | undefined): string {
  return (Object.entries(ROW).find(([, row]) => row === id)?.[0]) ?? id ?? "another term";
}

/** The standard's reflections inside the fit range. */
function countReflections(structure: StructureModel, pattern: PowderPattern, params: readonly RefinementParameter[], bindings: Parameters<typeof applyParameters>[1], fitRange?: FitRange): number {
  const values = Object.fromEntries(params.map((p) => [p.id, p.value]));
  const applied = applyParameters(structure, bindings, resolveTies(params, values));
  const windowed: PowderPattern = fitRange ? { ...pattern, points: pattern.points.filter((p) => (fitRange.min === undefined || p.x >= fitRange.min) && (fitRange.max === undefined || p.x <= fitRange.max)) } : pattern;
  if (windowed.points.length === 0) return 0;
  const { dMin, dMax } = reflectionDRange(windowed, applied);
  // Distinct d-spacings: reflections that coincide (3 3 3 and 5 1 1) are one line.
  const ds = new Set(generateReflections(applied.model.cell, applied.model.spaceGroup, dMin, dMax).map((r) => r.d.toFixed(5)));
  return ds.size;
}

/** The inverse of a small symmetric positive matrix (Gauss–Jordan), or null when singular. */
function invertSymmetric(m: readonly (readonly number[])[]): number[][] | null {
  const n = m.length;
  const a = m.map((row, i) => [...row, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(a[r]![c]!) > Math.abs(a[piv]![c]!)) piv = r;
    if (!(Math.abs(a[piv]![c]!) > 1e-300)) return null;
    [a[c], a[piv]] = [a[piv]!, a[c]!];
    const d = a[c]![c]!;
    for (let k = 0; k < 2 * n; k++) a[c]![k]! /= d;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = a[r]![c]!;
      if (f !== 0) for (let k = 0; k < 2 * n; k++) a[r]![k]! -= f * a[c]![k]!;
    }
  }
  return a.map((row) => row.slice(n));
}

