/**
 * Powder atomic refinement workflow: structure + powder pattern + parameters →
 * RefinementProblem, plus obs/calc/difference curves for plotting and export.
 *
 * Handles constant-wavelength data (2θ, d, or Q) with a Caglioti/TCH width and
 * time-of-flight data with the back-to-back-exponential profile. `placePeaks`
 * factors out the abscissa placement + instrument profile so the magnetic path
 * (satellites at G±k) reuses the exact same positioning and resolution.
 *
 * The last section, `powderMeasurement`, is where a pattern is put together:
 * the refinement problem, the drawn curves and the points that count all come
 * from it. `buildPowderProblem` and `powderCurves` are thin callers of it.
 */

import type { StructureModel } from "@/core/crystal/types";
import type { PowderPattern, PowderPoint } from "@/core/diffraction/types";
import { ModelDomainError, type CalculateOptions, type LinearRestraint, type ParameterBinding, type ParameterKind, type RefinementParameter } from "@/core/refinement/types";
import type { RefinementProblem } from "@/core/refinement/engine";
import { weightsFromSigma, applyExclusionMask, fitRangeMask } from "@/core/refinement/factors";
import { curveMisfit, curveSigma, selectPoints, type GivenSigma } from "@/core/refinement/pointSelection";
import { resolveTies, tieDependence } from "@/core/refinement/constraints";
import { applyParameters, type AppliedModel } from "@/core/workflow/apply";
import { withAtomMove } from "@/core/workflow/atomMove";
import { generateReflections, type Reflection } from "@/core/diffraction/reflections";
import { familyMembers, powderPeakIntensities, lorentzPolarization, marchDollaseFamily } from "@/core/diffraction/intensity";
import { correctionsForPattern } from "@/core/diffraction/corrections";
import { friedelPairsDiffer, nuclearStructureFactorPartials } from "@/core/diffraction/structureFactor";
import { braggTheta } from "@/core/crystal/unitCell";
import { dFromTof, secondLine, secondLineTwoTheta } from "@/core/diffraction/instrument";
import { synthesizePattern, cagliotiFwhm, lorentzianFwhm, tchPseudoVoigt, fcjSubPeaks, fcjInAccurateDomain, tofBackToBack, tofLorentzSupport, PEAK_WINDOW_FWHM, type ProfilePeak, type ProfileOptions, type PeakShape } from "@/core/diffraction/profile";
import { evaluateBackground, type BackgroundType } from "@/core/diffraction/background";
import { quarticStrainInvariants, stephensStrainFwhmDeg, stephensStrainFwhmLimitDeg, stephensStrainSigmaTof, isotropicStrainSigmaTof, uniaxialStrainFwhmDeg, type QuarticInvariant } from "@/core/diffraction/anisoStrain";
import { cos2Psi, uniaxialSizeFwhmDeg } from "@/core/diffraction/anisoSize";
import { minMax } from "@/core/math/extent";
import { bandStart } from "@/core/math/bandStart";

/** Inclusive abscissa window that restricts refinement to a sub-range of the
 * pattern. Either bound may be omitted to leave that side unrestricted. */
export interface FitRange {
  readonly min?: number;
  readonly max?: number;
}

/** Powder profile + intensity options for the refinement workflow. */
export interface PowderProfile {
  readonly shape: PeakShape;
  /** Pseudo-Voigt mixing; ignored for Gaussian. */
  readonly eta?: number;
  /** Apply the 2θ Lorentz factor. Default true; false for pre-reduced I(Q). */
  readonly lorentz?: boolean;
  /** Background model. Default Chebyshev. */
  readonly backgroundType?: BackgroundType;
  /**
   * Weigh raw counts by the calculated curve, not the observed counts
   * (pointSelection.ts `curveSigma`): an option the user switches on, off by
   * default. No effect on data that do not read as raw counts.
   */
  readonly calculatedWeights?: boolean;
}

/** The profile's fields alone, of a profile or of a request or spec that carries them: every copy is made here, so no path drops a field. */
export function profileFields(p: PowderProfile): PowderProfile {
  return {
    shape: p.shape,
    ...(p.eta !== undefined ? { eta: p.eta } : {}),
    ...(p.lorentz !== undefined ? { lorentz: p.lorentz } : {}),
    ...(p.backgroundType !== undefined ? { backgroundType: p.backgroundType } : {}),
    ...(p.calculatedWeights !== undefined ? { calculatedWeights: p.calculatedWeights } : {}),
  };
}

/** Convert a d-spacing to the pattern's abscissa unit. Returns NaN if undefined. */
function dToX(pattern: PowderPattern, d: number): number {
  const wl = pattern.wavelength ?? (pattern.radiation.kind !== "neutron-tof" ? pattern.radiation.wavelength : undefined);
  switch (pattern.xUnit) {
    case "twoTheta": {
      if (wl === undefined) return NaN;
      const theta = braggTheta(d, wl);
      return Number.isNaN(theta) ? NaN : (2 * theta * 180) / Math.PI;
    }
    case "dSpacing":
      return d;
    case "q":
      return (2 * Math.PI) / d;
    case "tof":
      return NaN; // not modelled in the minimal engine
  }
}

function dRange(pattern: PowderPattern): { dMin: number; dMax: number } {
  const { min: xMin, max: xMax } = minMax(pattern.points.map((p) => p.x));
  const wl = pattern.wavelength ?? (pattern.radiation.kind !== "neutron-tof" ? pattern.radiation.wavelength : 1.54);
  switch (pattern.xUnit) {
    case "twoTheta": {
      const dAt = (twoThetaDeg: number): number => wl / (2 * Math.sin((twoThetaDeg / 2) * (Math.PI / 180)));
      return { dMin: dAt(xMax), dMax: dAt(xMin) };
    }
    case "dSpacing":
      return { dMin: xMin, dMax: xMax };
    case "q":
      return { dMin: (2 * Math.PI) / xMax, dMax: (2 * Math.PI) / xMin };
    case "tof":
      return { dMin: 0.5, dMax: 5 };
  }
}

/**
 * Smallest d-spacing (Å) of the magnetic satellites on a TOF pattern. Nuclear
 * reflections no longer stop here: they follow the fit window
 * (`reflectionRange`, THY-90). The satellites keep it (the owner's decision of
 * 2026-11-26): at 0.5 Å every ⟨j0⟩ in the table is below 0.025, and three rows
 * grow without bound far below it.
 */
export const TOF_DMIN_FLOOR = 0.5;

/**
 * Smallest d-spacing (Å) of an X-ray reflection list: sin θ/λ = 2.0 Å⁻¹, the
 * end of the range the four-Gaussian form-factor table is valid over (its own
 * file, DABAX f0_InterTables.dat: "only valid in the interval
 * 0 ≤ sin(θ)/λ < 2.0 Å⁻¹").
 */
export const XRAY_FORM_FACTOR_DMIN = 0.25;

/** The d-range covered by a TOF pattern, from its TOF extent and calibration. */
function tofDataDRange(
  pattern: PowderPattern,
  cal: { difC: number; difA: number; difB: number },
  zero: number,
): { dMin: number; dMax: number } {
  const xs = pattern.points.map((p) => p.x);
  const p = { kind: "tof" as const, difC: cal.difC, difA: cal.difA, difB: cal.difB, zero };
  // TOF increases monotonically with d, so min/max TOF map to min/max d.
  const span = minMax(xs);
  const dLo = dFromTof(p, span.min);
  const dHi = dFromTof(p, span.max);
  return { dMin: Math.min(dLo, dHi), dMax: Math.max(dLo, dHi) };
}

/** A width of a TOF peak: the Gaussian variance, the rise, the decay, the Lorentzian FWHM. */
export type TofWidthName = "σ²" | "α" | "β" | "γ";

/**
 * The width that defines no peak at some d: not positive, or (`notFinite`)
 * out of the range the peak function has a finite value in: not a finite
 * number, or so large that the function overflows. γ is named only then.
 */
export interface TofWidthFault {
  readonly which: TofWidthName;
  readonly notFinite?: true;
}

/** σ², α or β that defines no peak: not positive, or not a finite number. */
const noWidth = (v: number): boolean => !(v > 0) || !Number.isFinite(v);

/** Whether the unit-area TOF peak of an instrument file's profile has a finite value at its centre with these widths. */
function tofPeakFinite(alpha: number, beta: number, sig2: number, gamma: number, lorentzForm: "gsas" | "fullprof"): boolean {
  return Number.isFinite(tofBackToBack(0, { alpha, beta, sigma: Math.sqrt(sig2), ...(gamma > 0 ? { gamma, lorentzForm } : {}) }));
}

/**
 * Of widths that are finite numbers and give no finite peak: the one whose
 * value alone keeps the peak from being finite (the first of σ², α, β, γ that,
 * set to a plain value, gives a finite peak; σ² when no single one does).
 */
function tofRangeCulprit(alpha: number, beta: number, sig2: number, gamma: number, lorentzForm: "gsas" | "fullprof"): TofWidthName {
  if (tofPeakFinite(alpha, beta, 1, gamma, lorentzForm)) return "σ²";
  if (tofPeakFinite(1, beta, sig2, gamma, lorentzForm)) return "α";
  if (tofPeakFinite(alpha, 1, sig2, gamma, lorentzForm)) return "β";
  if (gamma > 0 && tofPeakFinite(alpha, beta, sig2, 0, lorentzForm)) return "γ";
  return "σ²";
}

/** The widths of a TOF peak at one d-spacing, when the instrument file gives the profile. */
export interface TofWidths {
  readonly alpha: number;
  readonly beta: number;
  /** Gaussian variance (µs²): the instrument's σ²(d) plus the sample's Gaussian microstrain. */
  readonly sig2: number;
  /** Lorentzian FWHM (µs): the instrument's γ(d) plus the sample's Lorentzian terms; a negative sum counts as none. */
  readonly gamma: number;
  /** That sum as the terms give it, negative or not. */
  readonly gammaAsGiven: number;
  /**
   * Which width defines no peak here; null when all do. σ², α or β that is
   * not positive; any of the four that is out of the peak function's range
   * (`notFinite`; a negative γ counts as none and is no fault).
   */
  readonly invalid: TofWidthName | null;
  /**
   * The width `invalid` names is out of range: not a finite number (the
   * file's terms overflow at this d), or so large that the peak function has
   * no finite value. No peak is defined, as where a width is not positive.
   */
  readonly notFinite?: true;
}

/**
 * α, β, σ² and γ at d from an instrument file's profile and the sample rows
 * beside it, each term as its program defines it (GSAS-II: getTOFalpha,
 * getTOFbeta, getTOFsig, getTOFgamma and GetSampleSigGam; FullProf: LINE 27
 * and LINE 30 of its manual):
 *
 *   α = α₀ + α₁/d        β = β₀ + β₁/d⁴ + β_q/d²
 *   σ² = σ₀² + σ₁²·d² + σ₂²·d⁴ + σ_q²·d  +  (|dT/dd|·ε·d)²
 *   γ = X·d + Y·d² + Z  +  10⁻⁶·difC·d·M  +  10⁻⁴·difC·d²/S
 *
 * Nothing is floored. Where σ², α or β is not positive there is no peak, and
 * `invalid` names the first that fails. Widths the peak function has no
 * finite value for (σ², α, β or γ not a finite number, where the file's terms
 * overflow at this d; or finite and too large to evaluate) give no peak
 * either: `invalid` names the width and `notFinite` says so. Positive, finite
 * widths are checked by evaluating the peak at its centre, which changes no
 * number of a peak that is drawn. A negative γ counts as zero: GSAS-II
 * takes γ below 10⁻⁵ µs as 10⁻⁵ µs; FullProf's manual does not say what it
 * does, and zero is taken here until a FullProf run shows otherwise (the
 * Instrument card says where it happens: tofNegativeLorentzian).
 */
export function tofWidthsAt(applied: AppliedModel, d: number): TofWidths {
  const cal = applied.tof!;
  const tp = applied.tofProfile;
  const file = applied.tofFile!;
  const d2 = d * d;
  const alpha = (tp?.alpha0 ?? 0) + (tp?.alpha1 ?? 0) / d;
  const beta = (tp?.beta0 ?? 0) + (tp?.beta1 ?? 0) / (d2 * d2) + (tp?.betaQ ?? 0) / d2;
  let sig2 = (tp?.sig0 ?? 0) + (tp?.sig1 ?? 0) * d2 + (tp?.sig2 ?? 0) * d2 * d2 + (tp?.sigQ ?? 0) * d;
  if (file.sampleGauss > 0) {
    const s = isotropicStrainSigmaTof(d, cal, file.sampleGauss);
    sig2 += s * s;
  }
  let gamma = file.gamX * d + file.gamY * d2 + file.gamZ;
  if (file.sampleLorentz !== 0) gamma += 1e-6 * cal.difC * d * file.sampleLorentz;
  if (file.sampleSize !== undefined && file.sampleSize > 0) gamma += (1e-4 * cal.difC * d2) / file.sampleSize;
  const gammaAsGiven = gamma;
  if (!(gamma > 0)) gamma = 0;
  let invalid: TofWidthName | null = noWidth(sig2) ? "σ²" : noWidth(alpha) ? "α" : noWidth(beta) ? "β" : !Number.isFinite(gammaAsGiven) ? "γ" : null;
  let notFinite = invalid !== null && !Number.isFinite(invalid === "σ²" ? sig2 : invalid === "α" ? alpha : invalid === "β" ? beta : gammaAsGiven);
  if (invalid === null && !tofPeakFinite(alpha, beta, sig2, gamma, file.lorentzForm)) {
    invalid = tofRangeCulprit(alpha, beta, sig2, gamma, file.lorentzForm);
    notFinite = true;
  }
  return { alpha, beta, sig2, gamma, gammaAsGiven, invalid, ...(notFinite ? { notFinite: true as const } : {}) };
}

/** The d-range (Å) the pattern's points cover, with the applied calibration on TOF. */
export function dataDRange(pattern: PowderPattern, applied: AppliedModel): { dMin: number; dMax: number } {
  return pattern.xUnit === "tof" && applied.tof !== undefined ? tofDataDRange(pattern, applied.tof, applied.zeroShift) : dRange(pattern);
}

/** d-spacings spread evenly in log d over the data's d-range, for checking a file's widths over the data. */
function tofWidthGrid(pattern: PowderPattern, applied: AppliedModel, n = 512): number[] {
  const { dMin, dMax } = dataDRange(pattern, applied);
  if (!(dMax > dMin)) return [dMin];
  const step = Math.log(dMax / dMin) / (n - 1);
  return Array.from({ length: n }, (_, i) => dMin * Math.exp(i * step));
}

/** A stretch of the data's d-range where an instrument file's profile gives no peak. */
export interface TofWidthProblem {
  /** The width that is not positive there, or out of range. */
  readonly which: TofWidthName;
  /** It is out of the peak function's range there (TofWidths.notFinite). */
  readonly notFinite?: true;
  readonly dMin: number;
  readonly dMax: number;
}

/**
 * Where, over the d-range of the loaded data, an instrument file's profile
 * gives σ² ≤ 0, α ≤ 0 or β ≤ 0, or a width out of the peak function's range
 * (no peak is defined there, and none is drawn).
 * Empty when the file's widths are valid everywhere in the data, when the
 * profile is not an instrument file's, and off time of flight.
 */
export function tofWidthProblems(pattern: PowderPattern, applied: AppliedModel): TofWidthProblem[] {
  if (pattern.xUnit !== "tof" || !applied.tof || !applied.tofFile) return [];
  const grid = tofWidthGrid(pattern, applied);
  const out: TofWidthProblem[] = [];
  let open: { which: TofWidthName; notFinite: boolean; from: number; to: number } | null = null;
  const close = (o: NonNullable<typeof open>): TofWidthProblem => ({ which: o.which, ...(o.notFinite ? { notFinite: true as const } : {}), dMin: o.from, dMax: o.to });
  for (const d of grid) {
    const w = tofWidthsAt(applied, d);
    const which = w.invalid;
    const notFinite = w.notFinite === true;
    if (open && (which !== open.which || notFinite !== open.notFinite)) {
      out.push(close(open));
      open = null;
    }
    if (which) open = { which, notFinite, from: open ? open.from : d, to: d };
  }
  if (open) out.push(close(open));
  return out;
}

/** The stretches of the data's d-range where an instrument file's Lorentzian width comes out negative (and is taken as none). */
export function tofNegativeLorentzian(pattern: PowderPattern, applied: AppliedModel): { dMin: number; dMax: number }[] {
  if (pattern.xUnit !== "tof" || !applied.tof || !applied.tofFile) return [];
  const out: { dMin: number; dMax: number }[] = [];
  let open: { dMin: number; dMax: number } | null = null;
  for (const d of tofWidthGrid(pattern, applied)) {
    const w = tofWidthsAt(applied, d);
    if (w.gammaAsGiven < 0 && !w.invalid) open = { dMin: open ? open.dMin : d, dMax: d };
    else if (open) { out.push(open); open = null; }
  }
  if (open) out.push(open);
  return out;
}

/** The reflections of the applied model that an instrument file's profile gives no peak for, in the data's range. */
export function tofReflectionsLeftOut(pattern: PowderPattern, applied: AppliedModel): { h: number; k: number; l: number; d: number; which: TofWidthName }[] {
  if (pattern.xUnit !== "tof" || !applied.tof || !applied.tofFile) return [];
  const { dMin, dMax } = dataDRange(pattern, applied);
  const out: { h: number; k: number; l: number; d: number; which: TofWidthName }[] = [];
  for (const r of generateReflections(applied.model.cell, applied.model.spaceGroup, dMin, dMax)) {
    const which = tofWidthsAt(applied, r.d).invalid;
    if (which) out.push({ h: r.h, k: r.k, l: r.l, d: r.d, which });
  }
  return out;
}

/**
 * A refinement problem's check on the TOF peak widths (an instrument file's
 * profile, or the page's own refinable one). Built from the problem's starting
 * values; called on every model the fit evaluates.
 *
 * - Where the widths are already invalid at the start, the reflections are
 *   left out (at the short-d end the list stops there, reflectionRange;
 *   elsewhere buildTofFilePeaks leaves them out) and the fit goes on.
 * - A step that makes a width invalid somewhere in the data's d-range where it
 *   was valid at the start is outside the model's domain: the engine rejects
 *   it as it rejects a cell length ≤ 0. The points the fit weighs were chosen
 *   at the start (modelledFitRange), so the list may not shrink under them.
 *
 * It does nothing unless a `tofFileProfile` or `tofProfile` row is free: held,
 * the widths cannot change.
 */
export function createTofWidthGuard(
  pattern: PowderPattern,
  parameters: readonly RefinementParameter[],
  bindings: readonly ParameterBinding[],
  applyAt: (values: Readonly<Record<string, number>>) => AppliedModel,
): (applied: AppliedModel) => void {
  const none = (): void => {};
  if (pattern.xUnit !== "tof") return none;
  const freeIds = new Set(parameters.filter((p) => !p.fixed && !p.expression).map((p) => p.id));
  const freeRows = bindings.filter((b) => (b.kind === "tofFileProfile" || b.kind === "tofProfile") && freeIds.has(b.parameterId));
  if (freeRows.length === 0) return none;
  const start: Record<string, number> = {};
  for (const p of parameters) start[p.id] = p.value;
  const baseline = applyAt(start);
  if (!baseline.tof || (!baseline.tofFile && !baseline.tofProfile)) return none;
  const grid = tofWidthGrid(pattern, baseline);
  const validAtStart = grid.map((d) => tofWidthInvalidAt(baseline, d) === null);
  return (applied) => {
    if (!applied.tof) return;
    for (let i = 0; i < grid.length; i++) {
      if (!validAtStart[i]) continue;
      const fault = tofWidthFaultAt(applied, grid[i]!);
      if (fault) throw new ModelDomainError(`the TOF profile gives ${fault.notFinite ? `no finite peak (${fault.which} out of range)` : `${fault.which} ≤ 0`} at d = ${grid[i]!.toFixed(3)} Å, inside the data's range`);
    }
  };
}

/** TOF peaks from an instrument file's profile: its program's function, no floor (tofWidthsAt). */
function buildTofFilePeaks(
  intensities: readonly { d: number; intensity: number; h?: number; k?: number; l?: number }[],
  applied: AppliedModel,
): ProfilePeak[] {
  const cal = applied.tof!;
  const lorentzForm = applied.tofFile!.lorentzForm;
  const stephens = applied.stephensStrain;
  const invariants = stephens ? strainInvariantsFor(applied) : null;
  const peaks: ProfilePeak[] = [];
  for (const p of intensities) {
    const d = p.d;
    if (d <= 0) continue;
    const w = tofWidthsAt(applied, d);
    // No width, no peak: the reflection is left out, and named where the page reports the file (tofWidthProblems).
    if (w.invalid) continue;
    let sig2 = w.sig2;
    if (stephens && invariants && p.h !== undefined && p.k !== undefined && p.l !== undefined) {
      const sStrain = stephensStrainSigmaTof(p.h, p.k, p.l, applied.model.cell, cal, stephens, invariants);
      if (sStrain > 0) sig2 += sStrain * sStrain;
    }
    const sigma = Math.sqrt(sig2);
    const center = cal.difC * d + cal.difA * d * d + cal.difB / d + applied.zeroShift;
    let support = 2.3548 * sigma + w.gamma + 1 / w.alpha + 1 / w.beta;
    if (w.gamma > 0) {
      // The Lorentzian tail is drawn out to where it holds a negligible share of the peak (tofLorentzSupport),
      // inside the part of the window that is not faded.
      support = Math.max(support, tofLorentzSupport(sigma, w.gamma) / (0.8 * PEAK_WINDOW_FWHM));
      peaks.push({ center, intensity: p.intensity, fwhm: support, tof: { alpha: w.alpha, beta: w.beta, sigma, gamma: w.gamma, lorentzForm } });
    } else {
      peaks.push({ center, intensity: p.intensity, fwhm: support, tof: { alpha: w.alpha, beta: w.beta, sigma } });
    }
  }
  return peaks;
}

/** Back-to-back-exponential TOF peaks: positions from the diffractometer
 *  constants, d-dependent α/β/σ from the profile coefficients. */
function buildTofPeaks(
  intensities: readonly { d: number; intensity: number; h?: number; k?: number; l?: number }[],
  applied: AppliedModel,
): ProfilePeak[] {
  if (applied.tofFile) return buildTofFilePeaks(intensities, applied);
  const cal = applied.tof!;
  const tp = applied.tofProfile;
  // Stephens anisotropic microstrain adds an hkl-dependent Gaussian variance to
  // the TOF peak (in quadrature with the instrument σ²). Cached invariants.
  const stephens = applied.stephensStrain;
  const invariants = stephens ? strainInvariantsFor(applied) : null;
  const peaks: ProfilePeak[] = [];
  for (const p of intensities) {
    const d = p.d;
    if (d <= 0) continue;
    const center = cal.difC * d + cal.difA * d * d + cal.difB / d + applied.zeroShift;
    const alpha = Math.max((tp?.alpha0 ?? 0) + (tp?.alpha1 ?? 0) / d, 1e-6);
    const beta = Math.max((tp?.beta0 ?? 0) + (tp?.beta1 ?? 0) / (d * d * d * d) + (tp?.betaQ ?? 0) / (d * d), 1e-6);
    let sig2 = Math.max((tp?.sig0 ?? 0) + (tp?.sig1 ?? 0) * d * d + (tp?.sig2 ?? 0) * d * d * d * d + (tp?.sigQ ?? 0) * d, 1e-6);
    // Isotropic Mustrain (GSAS-II): a constant Δd/d broadens ∝ d in TOF; add its
    // Gaussian variance in quadrature. σ_T = |dT/dd|·ε·d (see isotropicStrainSigmaTof).
    if (applied.mustrainIso !== undefined && applied.mustrainIso > 0) {
      const sIso = isotropicStrainSigmaTof(d, cal, applied.mustrainIso);
      if (sIso > 0) sig2 += sIso * sIso;
    }
    if (stephens && invariants && p.h !== undefined && p.k !== undefined && p.l !== undefined) {
      const sStrain = stephensStrainSigmaTof(p.h, p.k, p.l, applied.model.cell, cal, stephens, invariants);
      if (sStrain > 0) sig2 += sStrain * sStrain;
    }
    const sigma = Math.sqrt(sig2);
    // Support proxy for the far-peak skip: Gaussian FWHM plus both exponential
    // decay lengths, so the long β tail is not clipped.
    const effFwhm = 2.3548 * sigma + 1 / alpha + 1 / beta;
    peaks.push({ center, intensity: p.intensity, fwhm: effFwhm, tof: { alpha, beta, sigma } });
  }
  return peaks;
}

/** What ends a reflection list at short d. */
export type ShortDStop =
  /** TOF: the fit window's short-d edge less one peak support (the data's end when the window is the whole pattern); SUPPORT_REACH_LIMIT × the edge's d where the support would reach further (ReflectionRange.capped). */
  | "window"
  /** TOF: below this d the peak terms give a non-positive width, so no peak is defined. */
  | "profile"
  /** X-rays: the form-factor table's range ends here (XRAY_FORM_FACTOR_DMIN). */
  | "xray"
  /** Constant wavelength: the data's end, and past it the reflections whose drawn peak reaches in (shortDEnd). A TOF pattern with no calibration: a fixed range. */
  | "data";

/** The d-range (Å) a pattern's reflection list covers, and why it ends where it does. */
export interface ReflectionRange {
  readonly dMin: number;
  readonly dMax: number;
  readonly stop: ShortDStop;
  /** With stop "profile": the width that is not positive just below dMin, or out of range there. */
  readonly which?: TofWidthName;
  /** With stop "profile": that width is out of the peak function's range just below dMin (TofWidths.notFinite). */
  readonly notFinite?: true;
  /** Constant wavelength: the lines strictly between these two d are not in the list (longDEnd). Absent when there is no such gap. */
  readonly without?: { readonly from: number; readonly to: number };
  /** The d (Å) of the fit window's short-d edge: the data's own end when the window is the whole pattern. */
  readonly windowD: number;
  /**
   * With stop "profile" or "xray": the points at shorter d than this are not
   * fully modelled and are left out of the fit (modelledFitRange). "profile":
   * dMin itself, since below it no peak is defined to reach the points above.
   * "xray": one peak support above dMin, so that every point kept has the
   * tails of all its lines. Absent when the list reaches the window.
   */
  readonly fittedFrom?: number;
  /**
   * With stop "window": SUPPORT_REACH_LIMIT ended the list, at that fraction
   * of windowD (rounded down on the list's grid): the reflection at the limit
   * itself still reaches the edge with one peak support, so the support
   * would reach further (TofListStart.end "limit"). Absent when the list
   * ends where a support just reaches the edge.
   */
  readonly capped?: true;
}

/** TOF at d with the applied calibration and zero. */
function tofAt(applied: AppliedModel, d: number): number {
  const c = applied.tof!;
  return c.difC * d + c.difA * d * d + c.difB / d + applied.zeroShift;
}

/** d at a TOF with the applied calibration and zero. */
function dAtTof(applied: AppliedModel, t: number): number {
  const c = applied.tof!;
  return dFromTof({ kind: "tof", difC: c.difC, difA: c.difA, difB: c.difB, zero: applied.zeroShift }, t);
}

/** d at a position on a constant-wavelength pattern's axis (NaN where it has none). */
function dAtX(pattern: PowderPattern, x: number): number {
  const wl = pattern.wavelength ?? (pattern.radiation.kind !== "neutron-tof" ? pattern.radiation.wavelength : 1.54);
  switch (pattern.xUnit) {
    case "twoTheta": return wl / (2 * Math.sin((x / 2) * (Math.PI / 180)));
    case "dSpacing": return x;
    case "q": return (2 * Math.PI) / x;
    case "tof": return NaN;
  }
}

/** The d-spacing (Å) at a position on the pattern's axis, with the applied calibration and zero; NaN where it has none. */
export function dAtPosition(pattern: PowderPattern, applied: AppliedModel, x: number): number {
  if (pattern.xUnit === "tof") return applied.tof ? dAtTof(applied, x) : NaN;
  return dAtX(pattern, x - applied.zeroShift);
}

/**
 * The position on the pattern's axis of a d-spacing (Å), with the applied
 * calibration and zero; NaN where it has none. The inverse of `dAtPosition`.
 *
 *   time of flight:       T(d) = difC·d + difA·d² + difB/d + Zero        (µs; `tofAt`)
 *   constant wavelength:  2θ(d) = 2·asin(λ/2d) + zero                    (degrees)
 *   a d or Q axis:        d + zero,  2π/d + zero                         (Å, Å⁻¹)
 *
 * It is the axis position alone: the sample's position corrections
 * (displacement, transparency), which `placePeaks` adds to a peak's centre,
 * are not in it.
 */
function positionAtD(pattern: PowderPattern, applied: AppliedModel, d: number): number {
  if (pattern.xUnit === "tof") return applied.tof ? tofAt(applied, d) : NaN;
  return dToX(pattern, d) + applied.zeroShift;
}

/**
 * The two ends, on the pattern's axis, of the support of one reflection at d:
 * PEAK_WINDOW_FWHM widths each side of every peak placePeaks draws for it
 * (sub-peaks and a Kα₂ line included). Null where no peak is defined.
 */
function supportAt(pattern: PowderPattern, applied: AppliedModel, d: number): { lo: number; hi: number } | null {
  const peaks = placePeaks(pattern, applied, [{ d, intensity: 1 }]);
  if (peaks.length === 0) return null;
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of peaks) {
    lo = Math.min(lo, p.center - PEAK_WINDOW_FWHM * p.fwhm);
    hi = Math.max(hi, p.center + PEAK_WINDOW_FWHM * p.fwhm);
  }
  return Number.isFinite(lo) && Number.isFinite(hi) ? { lo, hi } : null;
}

/**
 * Which TOF peak width is not positive at d, or null when the peak is defined.
 * An instrument file's profile: tofWidthsAt. The page's own refinable profile
 * (no file): the same widths before the 10⁻⁶ floor buildTofPeaks applies, a
 * rise or decay checked only when the model has terms for it, σ² only when it
 * is negative (zero is the limit of a pure exponential pair). A width that is
 * out of range is no width either (tofWidthFaultAt says which case).
 */
export function tofWidthInvalidAt(applied: AppliedModel, d: number): TofWidthName | null {
  return tofWidthFaultAt(applied, d)?.which ?? null;
}

/** tofWidthInvalidAt, with whether the width is out of range (rather than not positive). */
export function tofWidthFaultAt(applied: AppliedModel, d: number): TofWidthFault | null {
  if (!applied.tof) return null;
  if (applied.tofFile) {
    const w = tofWidthsAt(applied, d);
    return w.invalid ? { which: w.invalid, ...(w.notFinite ? { notFinite: true as const } : {}) } : null;
  }
  const tp = applied.tofProfile;
  if (!tp) return null;
  const d2 = d * d;
  let sig2 = tp.sig0 + tp.sig1 * d2 + tp.sig2 * d2 * d2 + tp.sigQ * d;
  if (applied.mustrainIso !== undefined && applied.mustrainIso > 0) {
    const s = isotropicStrainSigmaTof(d, applied.tof, applied.mustrainIso);
    sig2 += s * s;
  }
  const alphaGiven = tp.alpha0 !== 0 || tp.alpha1 !== 0;
  const betaGiven = tp.beta0 !== 0 || tp.beta1 !== 0 || tp.betaQ !== 0;
  const fault = (which: TofWidthName, v: number): TofWidthFault => ({ which, ...(Number.isFinite(v) ? {} : { notFinite: true as const }) });
  if (sig2 < 0 || !Number.isFinite(sig2)) return fault("σ²", sig2);
  const alpha = tp.alpha0 + tp.alpha1 / d;
  if (alphaGiven && noWidth(alpha)) return fault("α", alpha);
  const beta = tp.beta0 + tp.beta1 / (d2 * d2) + tp.betaQ / d2;
  if (betaGiven && noWidth(beta)) return fault("β", beta);
  return null;
}

/**
 * Where the TOF peak terms first define a peak, scanning up from dLo: null
 * when they do at dLo already; else the shortest d above which they do (to
 * 10⁻⁹ relative), and the width that fails just below it. A stretch of
 * invalid widths that does not reach dLo is not this function's business
 * (buildTofFilePeaks leaves those reflections out; tofWidthProblems names them).
 */
function profileValidFrom(applied: AppliedModel, dLo: number, dHi: number): ({ d: number } & TofWidthFault) | null {
  let fault = tofWidthFaultAt(applied, dLo);
  if (!fault || !(dHi > dLo)) return null;
  const n = 512;
  const step = Math.log(dHi / dLo) / (n - 1);
  let bad = dLo;
  let good = NaN;
  for (let i = 1; i < n; i++) {
    const d = dLo * Math.exp(i * step);
    const w = tofWidthFaultAt(applied, d);
    if (!w) {
      good = d;
      break;
    }
    bad = d;
    fault = w;
  }
  if (Number.isNaN(good)) return { d: dHi, ...fault };
  for (let i = 0; i < 60 && good - bad > 1e-9 * good; i++) {
    const mid = 0.5 * (bad + good);
    const w = tofWidthFaultAt(applied, mid);
    if (w) {
      bad = mid;
      fault = w;
    } else {
      good = mid;
    }
  }
  return { d: good, ...fault };
}

/**
 * The reflection list of a TOF pattern reaches no further below the window's
 * edge than this fraction of the edge's d, whatever the peak support says (a
 * decay rate that nears zero makes the support run away, and a support longer
 * than the edge's own time of flight has no d to end at). Reflections below
 * the limit whose support would still reach the edge are not listed; the
 * limit is binding only when the run of reaching reflections that ends at
 * the window goes down to it, so that the reflection at the limit itself
 * still reaches the edge (TofListStart.end "limit").
 */
const SUPPORT_REACH_LIMIT = 0.5;

/**
 * How far above its centre (µs) a reflection at d reaches for the list: one
 * support of its peak, PEAK_WINDOW_FWHM widths of 2.3548σ + γ + 1/α + 1/β.
 * That is the support every TOF peak is drawn with, but for the extension a
 * Lorentzian tail gets (buildTofFilePeaks, tofLorentzSupport), which is left
 * out here. The extension is a drawing range: it keeps the area a listed peak
 * loses under 2×10⁻⁴ and runs to some 2000 Lorentzian widths, at short d more
 * than the whole time of flight, so as a list margin it has no end (the list
 * then started at the window's edge itself, and a reflection there dropped in
 * and out of the model as the cell moved: a step in χ²). A reflection 20
 * widths below the window puts under 1 % of its area into it (the Lorentzian
 * share beyond X is ηΓ/2πX, and Γ is no more than one width), thinly spread.
 * A peak without a Lorentzian width has the reach it had. Null where no peak
 * is defined.
 */
function tofListReach(pattern: PowderPattern, applied: AppliedModel, d: number): number | null {
  let hi = -Infinity;
  for (const p of placePeaks(pattern, applied, [{ d, intensity: 1 }])) {
    const t = p.tof;
    const width = t ? 2.3548 * t.sigma + (t.gamma ?? 0) + 1 / t.alpha + 1 / t.beta : p.fwhm;
    hi = Math.max(hi, p.center + PEAK_WINDOW_FWHM * width);
  }
  return Number.isFinite(hi) ? hi - tofAt(applied, d) : null;
}

/**
 * The list's short-d end on a grid of 10⁻⁴ in ln d, rounded outward (down for
 * a support's reach, up for a validity limit): a width that moves a little
 * (a profile column's finite difference) leaves the same list, so the
 * structure factors stay cached (createPeakBuilder).
 */
const SNAP = 1e-4;
const snapDown = (d: number): number => Math.exp(Math.floor(Math.log(d) / SNAP) * SNAP);
const snapUp = (d: number): number => Math.exp(Math.ceil(Math.log(d) / SNAP) * SNAP);

/** Where a TOF reflection list starts at short d by the support rule alone, before it is rounded onto the list's grid (tofListStart). */
export interface TofListStart {
  /** The shortest d (Å) of the list by the rule: the window edge's d when no reflection at the edge is defined. */
  readonly d: number;
  /** The d (Å) of the fit window's short-d edge. */
  readonly windowD: number;
  /**
   * What ends the list there:
   * - "support": the reflection at d just reaches the edge with one peak support, and the one just below does not;
   * - "limit": d is SUPPORT_REACH_LIMIT × windowD: every reflection from the edge down to half its d reaches the edge,
   *   the one at half its d included (the limit is binding);
   * - "profile": the reflections from the edge down to d all reach it, and just below d the peak terms define no peak;
   * - "edge": the peak terms define no peak at the edge itself, so nothing below it is listed.
   */
  readonly end: "support" | "limit" | "profile" | "edge";
}

/**
 * The short-d start of a TOF reflection list.
 *
 * The rule, in plain words: start at the window's short-d edge and go down in
 * d. Each reflection's own peak support (tofListReach: 20 peak widths) is
 * asked whether it still reaches the edge. The list starts at the last d
 * before the answer is first "no" (or before the peak terms stop defining a
 * peak), and no lower than SUPPORT_REACH_LIMIT × the edge's d. So the list
 * holds the one unbroken run of reaching reflections that ends at the window.
 *
 * With f(d) = TOF(d) + reach(d) − TOF(edge), that is the lower end of the
 * band of f ≥ 0 that contains d_edge, within [0.5·d_edge, d_edge]. It is
 * solved by bracketing and bisection (bandStart: a scan down from the edge on
 * 256 cells in ln d, then bisection to 10⁻⁹ in d), never by an iteration
 * that can stop short: the d returned reaches the edge itself, and the d
 * 10⁻⁹ below it does not.
 *
 * Is f monotonic? TOF(d) + reach(d) rises with d wherever the widths are
 * regular: checked on a 120 000-point grid from d 0.004 Å to the data's end
 * for NOMAD banks 1–4, the POWGEN example and five of the six known-truth
 * profiles. There f has one root and the reaching reflections are one band.
 *
 * It is NOT monotonic just above a d where β passes through zero: 1/β
 * diverges there, so the support does, and by the support alone the
 * reflections just above that d reach any window. They form a second band,
 * below a stretch that does not reach. NOMAD bank 5 has it (β ≤ 0 below
 * 0.2664 Å; TOF + reach falls from there to 0.2837 Å; at its stored window
 * f ≥ 0 from the stop to about 0.269 Å, and again from 0.368 Å up), and so
 * has the sixth known-truth profile, far below its data (β ≤ 0 below
 * 0.0308 Å).
 *
 * That second band is NOT listed (the owner's decision of 2026-11-28). Its
 * peaks are an artifact of the instrument file's β polynomial falling to
 * zero past the range it was fitted on: decay lengths 1/β of 57 to 493 µs
 * for the 47 families of bank 5 at its stored window, against 4.7 µs at the
 * window's edge, an extrapolation and not a measured profile; GSAS-II does
 * not draw them into the window either. The scan goes down from the edge and
 * stops at the first d that does not reach, so it never arrives at that band.
 *
 * Continuity in the window's edge: the band's end moves continuously with
 * the edge while the band that ends at the window stays apart from any
 * other. One step is left, on a profile with the second band: where the two
 * bands merge. On NOMAD bank 5 that is at a window edge of 3276.4 µs, d
 * 0.331 Å. Above it the list starts at the upper band's end (0.284 Å there,
 * the d where TOF + reach is lowest); at and below it every reflection from
 * the β stop to the edge reaches, and the list starts at the stop
 * (0.2664 Å): a step of 6 % in d. The reflections that come in at the step
 * reach the window, so it is the support rule's own, not the solver's (the
 * scan sees the gap between the bands once it is 0.27 % wide in d, 0.1 µs
 * above the merge). Just above the merge the start is continuous but steep,
 * a square root at the minimum of TOF + reach: d ln(start)/d ln(edge) is 17
 * at 0.2 µs above it and under 3 from 10 µs on, as on main. No other bundled
 * profile (NOMAD banks 1–4, POWGEN, the known-truth six over their data)
 * has a step, and their slope stays between 1.0 and 2.2.
 */
export function tofListStart(pattern: PowderPattern, applied: AppliedModel, window?: FitRange): TofListStart {
  const xs = minMax(pattern.points.map((p) => p.x));
  const xEdge = Math.min(Math.max(window?.min ?? xs.min, xs.min), xs.max);
  const windowD = dAtTof(applied, xEdge);
  if (tofWidthInvalidAt(applied, windowD) !== null) return { d: windowD, windowD, end: "edge" };
  // f(d): how far past the edge one support of a reflection at d reaches (µs); null where no peak is defined. An
  // instrument file's profile places no peak there (tofListReach is null); the page's own profile places one with
  // floored widths, so its validity is asked first.
  const f = (d: number): number | null => {
    if (!applied.tofFile && tofWidthInvalidAt(applied, d) !== null) return null;
    const reach = tofListReach(pattern, applied, d);
    return reach === null ? null : tofAt(applied, d) + reach - xEdge;
  };
  const start = bandStart(f, SUPPORT_REACH_LIMIT * windowD, windowD);
  // No band: the edge's own reflection does not reach the edge by round-off alone (its reach is positive). The list starts at the edge.
  if (!start) return { d: windowD, windowD, end: "support" };
  return { d: start.x, windowD, end: start.below === "lo" ? "limit" : start.below === "undefined" ? "profile" : "support" };
}

/**
 * A TOF pattern's list: the unbroken run of reflections whose peak support
 * reaches the window's short-d edge, down from the edge (tofListStart),
 * stopped earlier where the peak terms give no peak. The start is rounded onto the list's grid (SNAP): down
 * for a support's reach, up for a profile stop, so a reflection within 10⁻⁴
 * in d above a profile stop is not listed, as it never was.
 */
function tofReflectionRange(pattern: PowderPattern, applied: AppliedModel, window?: FitRange): ReflectionRange {
  const data = tofDataDRange(pattern, applied.tof!, applied.zeroShift);
  const start = tofListStart(pattern, applied, window);
  const windowD = start.windowD;
  const dList = snapDown(start.d);
  // Where the profile gives no peak at the list's start (the start is a limit of the profile's validity, or the edge
  // itself lies below it): the list starts at the first d that has one, and the points below it are left out.
  const valid = profileValidFrom(applied, dList, data.dMax);
  if (valid) {
    const from = snapUp(valid.d);
    return { dMin: from, dMax: data.dMax, stop: "profile", which: valid.which, windowD, fittedFrom: from, ...(valid.notFinite ? { notFinite: true as const } : {}) };
  }
  // The limit ends the list (TofListStart.end "limit"): said on the page (app/shortD.ts), no number follows it.
  return { dMin: dList, dMax: data.dMax, stop: "window", windowD, ...(start.end === "limit" ? { capped: true as const } : {}) };
}

/**
 * The most a 2θ peak's width at d can exceed the one supportAt reads (degrees),
 * whatever the reflection's direction: the anisotropic size and strain widths
 * forEachLine adds for its h k l. A combined width grows by no more than the
 * widths added to its two parts.
 */
function directionalWidthLimit(pattern: PowderPattern, applied: AppliedModel, d: number): number {
  const { stephensStrain, uniaxialSize, uniaxialStrain, lorentzian } = applied;
  if (pattern.xUnit !== "twoTheta" || pattern.radiation.kind === "neutron-tof") return 0;
  if (!stephensStrain && !uniaxialSize && !uniaxialStrain) return 0;
  const theta = braggTheta(d, pattern.radiation.wavelength);
  const center = lineCenter(correctionsForPattern(pattern, applied.corrections), applied, dToX(pattern, d));
  let width = stephensStrain ? stephensStrainFwhmLimitDeg(theta, applied.model.cell, stephensStrain, strainInvariantsFor(applied)) : 0;
  if (uniaxialSize) width += Math.max(uniaxialSize.xPerp, uniaxialSize.xPar, 0) / (100 * Math.cos(theta));
  if (uniaxialStrain && lorentzian) {
    // As drawn: put on at the Bragg angle, and the isotropic strain taken off at the line's shifted position.
    const isotropic = lorentzian.y * Math.tan((center / 2) * (Math.PI / 180));
    width += Math.max(Math.max(uniaxialStrain.yPerp, uniaxialStrain.yPar, 0) * Math.tan(theta) - isotropic, 0) / 100;
  }
  return width;
}

/** Cells of the scan for an end of a constant-wavelength list, for each factor 2 in d: 1.1 % in d. At the short-d end a gap it steps over adds reflections, it drops none; at the long-d end it can step over a stretch narrower than a cell that just reaches, where the peak has faded to nothing, or one near 180° where only the Kα₂ line reaches (docs/LIMITATIONS.md). */
const EDGE_SCAN_CELLS = 64;

/** The highest 2θ (degrees) at which a line outside the data is added (the owner's rule of 2026-12-26): near 180° the width formulas grow without limit. */
const ADDED_LINE_MAX_TWO_THETA = 170;

/**
 * d (Å) of the reflection whose Bragg angle is ADDED_LINE_MAX_TWO_THETA at the
 * pattern's wavelength, whatever its axis; 0 where it has none. The Bragg angle
 * of the main line, without the zero shift and the sample's position
 * corrections: the data's end is read as a d the same way (dRange), so the
 * list does not follow a refined shift, and a doublet, which takes the width
 * of its first line, is drawn whole or not at all.
 */
function addedLineDMin(pattern: PowderPattern): number {
  const wl = pattern.wavelength ?? (pattern.radiation.kind !== "neutron-tof" ? pattern.radiation.wavelength : 0);
  // The margin covers rounding: the line at the limit itself counts.
  return (wl / (2 * Math.sin((ADDED_LINE_MAX_TWO_THETA / 2) * (Math.PI / 180)))) * (1 - 1e-9);
}

/** The shortest d (Å) at which a line outside the data is added: 2θ = 170° (addedLineDMin), and 0.25 Å for X-rays. */
const addedLinesFrom = (pattern: PowderPattern): number =>
  Math.max(pattern.radiation.kind === "xray" ? XRAY_FORM_FACTOR_DMIN : 0, addedLineDMin(pattern));

/**
 * The short-d end of a constant-wavelength list, by the rule of tofListStart:
 * from the data's edge down in d, the one unbroken run of reflections whose
 * own peak support still reaches the data, no lower than SUPPORT_REACH_LIMIT ×
 * the edge's d (nor than 0.25 Å for X-rays), rounded onto the list's grid;
 * never above the edge itself, `dataDMin`, nor past 2θ = 170° (addedLineDMin).
 */
function shortDEnd(pattern: PowderPattern, applied: AppliedModel, dataDMin: number): number {
  const { min: xMin, max: xMax } = minMax(pattern.points.map((p) => p.x));
  const floor = addedLinesFrom(pattern);
  if (floor >= dataDMin) return dataDMin;
  // How far one support of a reflection at d reaches into the data, on the pattern's axis; null where no peak is defined.
  const f = (d: number): number | null => {
    const s = supportAt(pattern, applied, d);
    if (!s) return null;
    const more = PEAK_WINDOW_FWHM * directionalWidthLimit(pattern, applied, d);
    return (pattern.xUnit === "dSpacing" ? s.hi - xMin : xMax - s.lo) + more;
  };
  const start = bandStart(f, Math.max(SUPPORT_REACH_LIMIT * dataDMin, floor), dataDMin, { cells: EDGE_SCAN_CELLS });
  return start ? Math.min(dataDMin, Math.max(snapDown(start.x), floor)) : dataDMin;
}

/**
 * The long-d end of a constant-wavelength list: the longest d whose drawn peak
 * still reaches the data, rounded up onto the list's grid; the data's own end,
 * `dataDMax`, when none past it does. Scanned from the longest cell axis (no
 * line has a longer d) down, so a line that reaches over others that do not is
 * in the list too; a list this side of the data is short. The lines past the
 * data below addedLinesFrom are not added: `without` leaves them out where a
 * line beyond them is listed.
 */
function longDEnd(pattern: PowderPattern, applied: AppliedModel, dataDMax: number): Pick<ReflectionRange, "dMax" | "without"> {
  const { a, b, c } = applied.model.cell;
  // The margin covers rounding.
  const longest = Math.max(a, b, c) * (1 + 1e-6);
  const from = Math.max(dataDMax, addedLinesFrom(pattern));
  if (!(longest > from)) return { dMax: dataDMax };
  const { min: xMin, max: xMax } = minMax(pattern.points.map((p) => p.x));
  // How far the support of a line at d stays short of the data, on the pattern's axis; null where no peak is defined.
  // The asymmetry's tail lies on the other side of the line, so the line itself is asked.
  const short = (d: number): number | null => {
    let gap = Infinity;
    forEachLine(pattern, applied, [{ d, intensity: 1 }], (center, _intensity, fwhm) => {
      const half = PEAK_WINDOW_FWHM * fwhm;
      gap = Math.min(gap, pattern.xUnit === "dSpacing" ? center - half - xMax : xMin - center - half);
    });
    return Number.isFinite(gap) ? gap - PEAK_WINDOW_FWHM * directionalWidthLimit(pattern, applied, d) : null;
  };
  const start = bandStart(short, from, longest, { cells: Math.ceil(EDGE_SCAN_CELLS * Math.max(Math.log2(longest / from), 1)) });
  if (start?.below === "lo") return { dMax: dataDMax };
  const dMax = start ? Math.min(snapUp(start.x), longest) : longest;
  return { dMax, ...(from > dataDMax ? { without: { from: dataDMax, to: from } } : {}) };
}

/**
 * The d-range a constant-wavelength pattern's points cover. Points at or below
 * 0 (2θ, Q) have no d, so the range is open at long d; no 2θ lies past 180°
 * (d = λ/2). dRange folds back there.
 */
function dataRangeUnfolded(pattern: PowderPattern): { dMin: number; dMax: number } {
  const data = dRange(pattern);
  if (pattern.xUnit !== "twoTheta" && pattern.xUnit !== "q") return data;
  const { min: xMin, max: xMax } = minMax(pattern.points.map((p) => p.x));
  const dMax = xMin > 0 ? data.dMax : Infinity;
  return { dMin: pattern.xUnit === "twoTheta" && xMax > 180 ? dAtX(pattern, 180) : data.dMin, dMax };
}

/** Whether the X-ray limit ends a constant-wavelength list inside the data's d-range. */
const xrayLimited = (pattern: PowderPattern, data: { dMin: number; dMax: number }): boolean =>
  pattern.radiation.kind === "xray" && data.dMin < XRAY_FORM_FACTOR_DMIN && data.dMax > XRAY_FORM_FACTOR_DMIN;

/**
 * The reflection list's d-range (THY-90, the owner's rule of 2026-11-26).
 *
 * - Time of flight: below the fit window's short-d edge, every reflection
 *   whose own peak support still reaches the edge, in one unbroken run down
 *   from it (tofListStart; the lines just outside the window are drawn, so
 *   every point in it has all its lines; the support is 20 peak widths,
 *   tofListReach, and a Lorentzian's far tail does not lengthen it; the
 *   reflections just above a d where β falls to zero, whose support runs
 *   away, are a separate band and are not counted), never lower than half
 *   the edge's d (SUPPORT_REACH_LIMIT),
 *   stopped earlier only where the peak terms define no peak (a non-positive
 *   σ², α or β below some d: an instrument file's polynomials extrapolated
 *   past the range they were fitted on). No window: the whole pattern.
 * - Constant wavelength: the data's range, and past each end of it the
 *   reflections whose drawn peak reaches in (longDEnd, shortDEnd), none past
 *   2θ = 170°, and for X-rays none below d = 0.25 Å (XRAY_FORM_FACTOR_DMIN).
 *   Read the lines with reflectionsOf: the list can have a gap (`without`).
 *
 * Points the list does not reach are left out of the fit (modelledFitRange).
 */
export function reflectionRange(pattern: PowderPattern, applied: AppliedModel, window?: FitRange): ReflectionRange {
  if (pattern.xUnit === "tof" && applied.tof !== undefined && pattern.points.length > 0) return tofReflectionRange(pattern, applied, window);
  if (pattern.xUnit === "tof" || pattern.points.length === 0) {
    const data = dRange(pattern);
    return { ...data, stop: "data", windowD: data.dMin };
  }
  const data = dataRangeUnfolded(pattern);
  const long = longDEnd(pattern, applied, data.dMax);
  if (xrayLimited(pattern, data)) {
    const s = supportAt(pattern, applied, XRAY_FORM_FACTOR_DMIN);
    // The long-d end of the support: low 2θ or low Q, high d on a d axis.
    const reach = s ? dAtX(pattern, (pattern.xUnit === "dSpacing" ? s.hi : s.lo) - applied.zeroShift) : XRAY_FORM_FACTOR_DMIN;
    const fittedFrom = Number.isFinite(reach) && reach > XRAY_FORM_FACTOR_DMIN ? reach : XRAY_FORM_FACTOR_DMIN;
    return { dMin: XRAY_FORM_FACTOR_DMIN, ...long, stop: "xray", windowD: data.dMin, fittedFrom };
  }
  return { dMin: shortDEnd(pattern, applied, data.dMin), ...long, stop: "data", windowD: data.dMin };
}

/** The d-range of a list, with the gap a constant-wavelength one can have (ReflectionRange.without). */
export type ReflectionDRange = Pick<ReflectionRange, "dMin" | "dMax" | "without">;

/** The reflection list's d-range (reflectionRange without the reasons). */
export function reflectionDRange(pattern: PowderPattern, applied: AppliedModel, window?: FitRange): ReflectionDRange {
  const r = reflectionRange(pattern, applied, window);
  return { dMin: r.dMin, dMax: r.dMax, ...(r.without ? { without: r.without } : {}) };
}

/** The nuclear reflections of the applied model in a list's range, less those in its gap; the limit on the list's size counts these alone. */
export function reflectionsOf(applied: AppliedModel, range: ReflectionDRange): Reflection[] {
  return generateReflections(applied.model.cell, applied.model.spaceGroup, range.dMin, range.dMax, range.without ? { without: range.without } : {});
}

/**
 * The d-range the page and the tools list reflections over (tick marks,
 * reflection table, counts). Time of flight: the list drawn. Constant
 * wavelength: the data's own range, without the reflections outside it that
 * reflectionRange adds for their drawn peaks.
 */
export function listedDRange(pattern: PowderPattern, applied: AppliedModel, window?: FitRange): { dMin: number; dMax: number } {
  if (pattern.xUnit === "tof") return reflectionDRange(pattern, applied, window);
  const data = dataRangeUnfolded(pattern);
  return xrayLimited(pattern, data) ? { dMin: XRAY_FORM_FACTOR_DMIN, dMax: data.dMax } : data;
}

/**
 * The magnetic satellites' d-range: the data's range, floored at
 * TOF_DMIN_FLOOR on time of flight, as before THY-90 (the owner's decision:
 * no magnetic number moves).
 */
export function magneticDRange(pattern: PowderPattern, applied: AppliedModel): { dMin: number; dMax: number } {
  if (pattern.xUnit !== "tof" || applied.tof === undefined) return dRange(pattern);
  const data = tofDataDRange(pattern, applied.tof, applied.zeroShift);
  return { dMin: Math.max(data.dMin, TOF_DMIN_FLOOR), dMax: data.dMax };
}

/**
 * The fit window the points are weighted in: the window asked for, narrowed
 * where a phase's reflection list stops short of it (a validity limit), so
 * that no point is fitted where the model draws nothing. The narrowest over
 * the phases given (each phase's own applied model). Undefined bounds are
 * the pattern's own ends, as in FitRange.
 */
export function modelledFitRange(pattern: PowderPattern, applied: readonly AppliedModel[], window?: FitRange): FitRange | undefined {
  let from = -Infinity;
  for (const a of applied) {
    const r = reflectionRange(pattern, a, window);
    if (r.fittedFrom !== undefined && r.fittedFrom > from) from = r.fittedFrom;
  }
  if (!(from > 0) || applied.length === 0) return window;
  // The cut on the pattern's own axis (positionAtD, with the first phase's calibration and zero).
  const cut = positionAtD(pattern, applied[0]!, from);
  if (!Number.isFinite(cut)) return window;
  // Short d is low TOF and low d, high 2θ and high Q.
  if (pattern.xUnit === "tof" || pattern.xUnit === "dSpacing") return { ...(window ?? {}), min: Math.max(window?.min ?? -Infinity, cut) };
  return { ...(window ?? {}), max: Math.min(window?.max ?? Infinity, cut) };
}

export function buildPeaks(pattern: PowderPattern, applied: AppliedModel, applyLorentz = true, window?: FitRange): ProfilePeak[] {
  const reflections = reflectionsOf(applied, reflectionDRange(pattern, applied, window));
  const intensities = powderPeakIntensities(applied.model, pattern.radiation, reflections, applied.scale, applied.po, applyLorentz);
  return placePeaks(pattern, applied, intensities);
}

/**
 * Parameter kinds whose value changes the reflection intensity list
 * (d-spacings, |F|², multiplicity, LP, March–Dollase). Everything else —
 * scale (hoisted out as a pure multiplier), background, zero shift, all
 * profile widths/shapes, absorption, microstructure broadening — only affects
 * peak PLACEMENT or synthesis, which stay cheap and uncached.
 */
const GEOMETRY_BINDING_KINDS = new Set<ParameterKind>([
  "cellLength", "cellAngle", "positionShift", "uAniso", "bIso", "occupancy", "poRatio",
  // Every row that moves an atom: a direct coordinate, and a riding group's torsion (its hydrogens).
  "atomX", "atomY", "atomZ", "ridingTorsion",
]);

/**
 * A peak builder with a single-entry geometry cache, for use inside a
 * refinement problem's `calculate` closure. The expensive stage — structure
 * factors over every reflection — is reused whenever no geometry parameter
 * moved since the previous evaluation. During a Levenberg–Marquardt iteration
 * that is every scale/background (linear) column, every profile/zero column,
 * and every synthesis-only trial, which dominate the Jacobian; geometry
 * columns necessarily recompute.
 *
 * EXACT by construction, not approximate: intensities are cached at unit
 * scale and multiplied by the current scale on retrieval, which is
 * bit-identical to a direct computation because `powderPeakIntensities`
 * multiplies scale last. The cache key is the exact string form of every
 * geometry-bound parameter value plus the reflection d-window (which for TOF
 * depends on the calibration and zero shift).
 */
/** Precomputed |F_N|² for a d-window, injected to skip the CPU structure-factor
 *  sum (the GPU evaluator's seam). */
export interface InjectedStructureFactors {
  readonly f2: Float64Array;
  readonly dMin: number;
  readonly dMax: number;
}

export function createPeakBuilder(
  pattern: PowderPattern,
  bindings: readonly ParameterBinding[],
  applyLorentz = true,
  window?: FitRange,
): (applied: AppliedModel, resolved: Readonly<Record<string, number>>, injected?: InjectedStructureFactors) => ProfilePeak[] {
  const geomIds = [...new Set(bindings.filter((b) => GEOMETRY_BINDING_KINDS.has(b.kind)).map((b) => b.parameterId))];
  let lastKey: string | null = null;
  let unitIntensities: ReturnType<typeof powderPeakIntensities> = [];

  return (applied, resolved, injected) => {
    const range = reflectionDRange(pattern, applied, window);
    // The list's gap, where it has one, follows from the data alone: the two ends name the list.
    const { dMin, dMax } = range;
    let unit: ReturnType<typeof powderPeakIntensities>;
    // Injected |F|² path (GPU evaluator): recompute the unit intensities from the
    // supplied structure factors — same intensity assembly, |F|² sourced off-core.
    // Only when the d-window matches; the geometry cache is left untouched so a
    // later CPU-sum call still recomputes. `powderPeakIntensities` re-checks the
    // reflection count and silently falls back to the CPU sum on any mismatch.
    if (injected && injected.dMin === dMin && injected.dMax === dMax) {
      const reflections = reflectionsOf(applied, range);
      unit = powderPeakIntensities(applied.model, pattern.radiation, reflections, 1, applied.po, applyLorentz, injected.f2);
    } else {
      let key = `${dMin}|${dMax}`;
      for (const id of geomIds) key += `|${resolved[id]}`;
      if (key !== lastKey) {
        const reflections = reflectionsOf(applied, range);
        unitIntensities = powderPeakIntensities(applied.model, pattern.radiation, reflections, 1, applied.po, applyLorentz);
        lastKey = key;
      }
      unit = unitIntensities;
    }
    const s = applied.scale;
    const intensities = s === 1 ? unit : unit.map((q) => ({ ...q, intensity: q.intensity * s }));
    return placePeaks(pattern, applied, intensities);
  };
}

/**
 * Place pre-computed {d, intensity} peaks at the pattern's abscissa with the
 * instrument profile: CW Caglioti/TCH-pseudo-Voigt width, Finger–Cox–Jephcoat
 * axial asymmetry and cylinder absorption on a 2θ pattern, or the TOF
 * back-to-back-exponential shape. Shared by the nuclear peaks and the magnetic
 * satellites so both get identical positioning + resolution.
 */
/** Cache the (space-group-determined) Stephens invariants by operation list. */
const invariantCache = new WeakMap<object, QuarticInvariant[]>();
function strainInvariantsFor(applied: AppliedModel): QuarticInvariant[] {
  const ops = applied.model.spaceGroup.operations;
  let inv = invariantCache.get(ops);
  if (!inv) {
    inv = quarticStrainInvariants(ops);
    invariantCache.set(ops, inv);
  }
  return inv;
}

export function placePeaks(
  pattern: PowderPattern,
  applied: AppliedModel,
  intensities: readonly { d: number; intensity: number; h?: number; k?: number; l?: number }[],
): ProfilePeak[] {
  const isTof = pattern.xUnit === "tof" && applied.tof !== undefined;
  if (isTof) return buildTofPeaks(intensities, applied);
  // Finger–Cox–Jephcoat axial-divergence asymmetry: each peak is expanded into a
  // set of shifted sub-peaks with a low-angle tail (2θ patterns only).
  const useFcj = applied.axial !== undefined && pattern.xUnit === "twoTheta";
  const peaks: ProfilePeak[] = [];
  forEachLine(pattern, applied, intensities, (center, intensity, fwhm, eta, second) => {
    if (useFcj) {
      for (const sub of fcjSubPeaks(center, applied.axial!, fwhm)) peaks.push(profilePeak(sub.center, intensity * sub.weight, fwhm, eta, second));
    } else {
      peaks.push(profilePeak(center, intensity, fwhm, eta, second));
    }
  });
  return peaks;
}

/**
 * How many of `lines` (reflections by their d, with h k l where the width
 * depends on them) are drawn with the axial asymmetry on and lie outside
 * the domain its accuracy is stated for (profile.ts fcjInAccurateDomain:
 * 2θ < 90°, R ≤ 256 Γ, S/L and H/L ≤ 0.2, tan 2θ ≥ S/L + H/L), each line at
 * the centre and width placePeaks draws it with. A line at 2θ ≥ 90°, where
 * no tail is drawn, is outside. Counted: the lines inside the data and
 * inside `window` when one is given; a reflection once (by its Kα₁ line, and
 * once however many sub-families a uniaxial width splits it into). 0 with
 * the asymmetry off, or on another axis than 2θ.
 */
export function asymmetryOutsideDomain(
  pattern: PowderPattern,
  applied: AppliedModel,
  lines: readonly { d: number; h?: number; k?: number; l?: number }[],
  window?: FitRange,
): number {
  if (applied.axial === undefined || pattern.xUnit !== "twoTheta" || pattern.points.length === 0) return 0;
  const data = minMax(pattern.points.map((p) => p.x));
  const lo = Math.max(data.min, window?.min ?? -Infinity);
  const hi = Math.min(data.max, window?.max ?? Infinity);
  const outside = new Set<number>();
  forEachLine(pattern, applied, lines.map((l) => ({ ...l, intensity: 1 })), (center, _intensity, fwhm, _eta, second, index) => {
    if (second || center < lo || center > hi) return;
    if (!fcjInAccurateDomain(center, applied.axial!, fwhm)) outside.add(index);
  });
  return outside.size;
}

/**
 * Where a line of Bragg position `bragg` is drawn: the position corrections
 * (displacement D·cosθ, transparency T·sin2θ) at the Bragg angle, then the
 * zero shift. Accumulated then added once (not folded into a single
 * expression) to keep the exact float arithmetic of the pre-registry code.
 */
function lineCenter(corr: ReturnType<typeof correctionsForPattern>, applied: AppliedModel, bragg: number): number {
  let x = bragg;
  if (corr.anyPositional) {
    let shift = 0;
    for (const c of corr.positional) shift += c.positionShift!(applied.corrections, bragg);
    x += shift;
  }
  return x + applied.zeroShift;
}

/**
 * placePeaks on a 2θ, Q or d axis, before any asymmetry: `emit` once for each
 * line drawn, with its centre, intensity, FWHM and η, whether it is the Kα₂
 * line, and the index in `intensities` of the reflection it belongs to.
 */
function forEachLine(
  pattern: PowderPattern,
  applied: AppliedModel,
  intensities: readonly { d: number; intensity: number; h?: number; k?: number; l?: number }[],
  emit: (center: number, intensity: number, fwhm: number, eta: number | undefined, second: boolean, index: number) => void,
): void {
  const constWidth = Math.max(applied.peakWidth, 1e-4);
  // Angle-dependent Caglioti width only makes sense on a 2θ abscissa (the form
  // is defined in 2θ). GSAS-II gives U,V,W in centidegrees², so the FWHM comes
  // out in centidegrees — divide by 100 to reach the pattern's degree unit.
  const useCaglioti = applied.caglioti !== undefined && pattern.xUnit === "twoTheta";
  // Thompson–Cox–Hastings: an independent Lorentzian size–strain width (GSAS-II
  // X,Y, also centidegrees) combined with the Gaussian per peak into a per-peak
  // FWHM and η. This is the peak-shape model real synchrotron/CW data needs.
  const useTch = applied.lorentzian !== undefined && pattern.xUnit === "twoTheta";
  // Sample-geometry + intensity corrections (displacement, transparency,
  // absorption, roughness) come from the registry: position shifts accumulate,
  // intensity factors multiply — in registry order, identity values are exact
  // no-ops, so an unused correction leaves the pattern bit-identical.
  const corr = correctionsForPattern(pattern, applied.corrections);
  // Anisotropic microstructure (2θ CW only). Stephens strain adds to the Gaussian
  // width (variance add); uniaxial size adds to the Lorentzian (breadth add).
  const isCW = pattern.xUnit === "twoTheta" && pattern.radiation.kind !== "neutron-tof";
  const wavelength = pattern.radiation.kind !== "neutron-tof" ? pattern.radiation.wavelength : NaN;
  const useStephens = isCW && applied.stephensStrain !== undefined;
  const useUniaxial = isCW && applied.uniaxialSize !== undefined;
  const useUniaxialStrain = isCW && applied.uniaxialStrain !== undefined && applied.lorentzian !== undefined;
  // A Lorentzian component is part of the MODEL whenever TCH or an anisotropic
  // size/strain term is configured — even at peaks where it evaluates to zero
  // (X refined to its 0 bound, or cos²ψ nulling the uniaxial term). Gating the
  // TCH combination on the value instead made the peak shape discontinuous
  // there: Γ_L → 0 flipped a peak from the TCH η → 0 (pure Gaussian) to the
  // global fallback η = 0.5 (half Lorentzian), and the optimizer walked into a
  // false basin (the local X-ray benchmark: wR more than doubled).
  const useLorentzModel = useTch || useUniaxial || useUniaxialStrain;
  const invariants = useStephens ? strainInvariantsFor(applied) : null;
  // A lab tube's Kα₂: each reflection again at λ₂, ratio × the intensity.
  const line2 = secondLine(pattern);

  let index = -1;
  for (const p of intensities) {
    index++;
    const bragg = dToX(pattern, p.d);
    if (Number.isNaN(bragg)) continue;
    const center = lineCenter(corr, applied, bragg);
    let gaussianFwhm = useCaglioti ? cagliotiFwhm(center, applied.caglioti!) / 100 : constWidth;
    const hasHkl = p.h !== undefined && p.k !== undefined && p.l !== undefined;
    // Stephens anisotropic strain → extra Gaussian width, added in quadrature.
    if (useStephens && hasHkl && invariants) {
      const gStrain = stephensStrainFwhmDeg(p.h!, p.k!, p.l!, applied.model.cell, wavelength, applied.stephensStrain!, invariants);
      if (gStrain > 0) gaussianFwhm = Math.sqrt(gaussianFwhm * gaussianFwhm + gStrain * gStrain);
    }
    const isotropicGammaL = useTch ? lorentzianFwhm(center, applied.lorentzian!) / 100 : 0;
    // Intensity corrections that scale a peak (registry order: absorption then
    // roughness); each returns 1 at identity, so multiplying is a no-op when off.
    let intensity = p.intensity;
    for (const c of corr.intensity) intensity *= c.intensityFactor!(applied.corrections, center);
    // One peak of the line: the members of its family that make the angle of
    // (h, k, l) with the uniaxial axis, `share` of the family (1 = all of it).
    const place = (h: number | undefined, k: number | undefined, l: number | undefined, share: number): void => {
      // Uniaxial anisotropic size → extra Lorentzian breadth (added to isotropic X,Y).
      let gammaL = isotropicGammaL;
      if (useUniaxial && hasHkl) {
        gammaL += uniaxialSizeFwhmDeg(h!, k!, l!, applied.model.cell, wavelength, applied.uniaxialSize!);
      }
      // Uniaxial anisotropic microstrain → replaces the isotropic Y·tanθ Lorentzian
      // strain with a direction-dependent one (net-zero at the isotropic seed).
      if (useUniaxialStrain && hasHkl) {
        const isoStrain = (applied.lorentzian!.y * Math.tan((center / 2) * (Math.PI / 180))) / 100;
        gammaL += uniaxialStrainFwhmDeg(h!, k!, l!, applied.model.cell, wavelength, applied.uniaxialStrain!) - isoStrain;
      }
      let fwhm: number;
      let eta: number | undefined;
      if (useLorentzModel || gammaL > 0) {
        const tch = tchPseudoVoigt(gaussianFwhm, gammaL);
        fwhm = Math.max(tch.fwhm, 1e-4);
        eta = tch.eta;
      } else {
        fwhm = Math.max(gaussianFwhm, 1e-4);
      }
      const part = share === 1 ? intensity : intensity * share;
      emit(center, part, fwhm, eta, false, index);
      // Kα₂ with Kα₁'s width, shape and corrections, as GSAS-II draws it: over
      // the ≤ 0.5° that separates the lines, the widths differ by far less than
      // they are known.
      if (line2) {
        const bragg2 = secondLineTwoTheta(bragg, line2.lambdaRatio);
        if (!Number.isNaN(bragg2)) emit(lineCenter(corr, applied, bragg2), part * line2.ratio, fwhm, eta, true, index);
      }
    };
    const subFamilies = hasHkl && (useUniaxial || useUniaxialStrain)
      ? uniaxialSubFamilies(applied, p.h!, p.k!, p.l!, useUniaxial, useUniaxialStrain)
      : null;
    if (subFamilies) for (const sub of subFamilies) place(sub.h, sub.k, sub.l, sub.share);
    else place(p.h, p.k, p.l, 1);
  }
}

/**
 * A powder line's family split by its members' angle ψ to the uniaxial axis,
 * or null when they all make the same one (then the line is one peak, at its
 * representative, as it always was).
 *
 * A uniaxial width depends on cos²ψ between the reflection and the axis
 * (anisoSize.ts, anisoStrain.ts). The members of a family share |cosψ| only
 * when the Laue group leaves the axis on itself: c in a tetragonal, hexagonal
 * or trigonal (hexagonal axes) cell, any axis of an orthorhombic one. A cubic
 * family does not: of {100}'s six members two lie along [001] and four across
 * it. The line is then the superposition of its sub-families, each with its
 * own width and its share of the intensity — not six members at the width of
 * the list's representative (1 0 0), across the axis, which left X_∥ with no
 * effect on {100}, {110}, {200}, {210}, ….
 *
 *   I(line) → Σ_sub (n_sub/m) · I(line) · profile(Γ(cos²ψ_sub))
 *
 * Symbols → code: m `members.length`; n_sub `count`; n_sub/m `share`; cos²ψ
 * to the size and the strain axis, to 10⁻⁶, the sub-family's key. Integer
 * indices only: a magnetic satellite keeps the width of its own index.
 */
function uniaxialSubFamilies(
  applied: AppliedModel,
  h: number,
  k: number,
  l: number,
  size: boolean,
  strain: boolean,
): { h: number; k: number; l: number; share: number }[] | null {
  if (!Number.isInteger(h) || !Number.isInteger(k) || !Number.isInteger(l)) return null;
  const members = familyMembers(applied.model.spaceGroup, h, k, l);
  if (members.length <= 1) return null;
  const cell = applied.model.cell;
  // A width with equal coefficients along and across its axis does not depend on the angle: nothing to split by.
  const sizeAxis = size && applied.uniaxialSize!.xPar !== applied.uniaxialSize!.xPerp ? applied.uniaxialSize!.axis : null;
  const strainAxis = strain && applied.uniaxialStrain!.yPar !== applied.uniaxialStrain!.yPerp ? applied.uniaxialStrain!.axis : null;
  if (!sizeAxis && !strainAxis) return null;
  const subs = new Map<string, { h: number; k: number; l: number; count: number }>();
  for (const [mh, mk, ml] of members) {
    const key = `${sizeAxis ? Math.round(cos2Psi(cell, mh, mk, ml, sizeAxis) * 1e6) : ""}|${strainAxis ? Math.round(cos2Psi(cell, mh, mk, ml, strainAxis) * 1e6) : ""}`;
    const sub = subs.get(key);
    if (sub) sub.count++;
    else subs.set(key, { h: mh, k: mk, l: ml, count: 1 });
  }
  if (subs.size <= 1) return null;
  return [...subs.values()].map((sub) => ({ h: sub.h, k: sub.k, l: sub.l, share: sub.count / members.length }));
}

function profilePeak(center: number, intensity: number, fwhm: number, eta: number | undefined, second: boolean): ProfilePeak {
  if (second) return eta !== undefined ? { center, intensity, fwhm, eta, secondLine: true } : { center, intensity, fwhm, secondLine: true };
  return eta !== undefined ? { center, intensity, fwhm, eta } : { center, intensity, fwhm };
}

/**
 * Per-reflection structure-factor breakdown at the current model, plus the
 * intensity prefactor (multiplicity·Lp·PO·scale — everything the forward model
 * multiplies onto |F|²). Computed ONCE per analytic-column request and shared by
 * every occupancy/B_iso column, so freeing several such parameters costs a
 * single structure-factor pass rather than one per column. The prefactor is
 * rebuilt from the very helpers `powderPeakIntensities` uses, so the analytic
 * columns are consistent with the forward model by construction.
 */
interface DerivativeReflection {
  readonly d: number;
  readonly h: number;
  readonly k: number;
  readonly l: number;
  readonly prefactor: number;
  readonly partials: ReturnType<typeof nuclearStructureFactorPartials>;
  /** The same at (−h −k −l), where the Friedel pair differs: the line's |F|² is then the pair's mean (structureFactor.ts `powderStructureFactorSquared`), and so is its derivative. */
  readonly mate?: ReturnType<typeof nuclearStructureFactorPartials>;
}

function derivativeReflections(applied: AppliedModel, pattern: PowderPattern, applyLorentz: boolean, window?: FitRange): DerivativeReflection[] {
  const reflections = reflectionsOf(applied, reflectionDRange(pattern, applied, window));
  const radiation = pattern.radiation;
  const friedelDiffer = friedelPairsDiffer(applied.model, radiation);
  return reflections.map((r) => {
    const lp = applyLorentz ? lorentzPolarization(radiation, r.d) : 1;
    const poFactor = applied.po ? marchDollaseFamily(applied.model.cell, applied.model.spaceGroup, applied.po.axis, r.h, r.k, r.l, applied.po.ratio) : 1;
    return {
      d: r.d, h: r.h, k: r.k, l: r.l,
      prefactor: r.multiplicity * lp * poFactor * applied.scale,
      partials: nuclearStructureFactorPartials(applied.model, radiation, r.h, r.k, r.l),
      ...(friedelDiffer ? { mate: nuclearStructureFactorPartials(applied.model, radiation, -r.h, -r.k, -r.l) } : {}),
    };
  });
}

/**
 * ∂(integrated intensity)/∂p per reflection for one occupancy or isotropic
 * B_iso parameter, derived from the shared per-reflection breakdown (roadmap
 * F1.1). Positions and widths do not depend on occupancy or B_iso, so the caller
 * spreads these derivative intensities with the ordinary profile to get
 * ∂yCalc/∂p.
 */
function nuclearDerivativeIntensities(
  reflections: readonly DerivativeReflection[],
  kind: "occupancy" | "bIso",
  siteWeights: ReadonlyMap<string, number>,
): { d: number; intensity: number; h: number; k: number; l: number }[] {
  const dF2Of = ({ f, s, perSite }: ReturnType<typeof nuclearStructureFactorPartials>): number => {
    // A parameter bound to several symmetry-equivalent sites (a shared-B ADP
    // group) moves them together, so ∂|F|²/∂p sums the per-site contributions,
    // each times how far the site's value moves with p (1 for its own sites,
    // uFactor for the hydrogens riding on them).
    let dF2 = 0;
    for (const site of perSite) {
      const weight = siteWeights.get(site.label);
      if (weight === undefined) continue;
      // Re(conj(F)·unitSite), with unitSite = ∂F/∂occ (occupancy pulled out).
      const reDot = f.re * site.unitSite.re + f.im * site.unitSite.im;
      // ∂|F|²/∂occ = 2·Re(conj F·unitSite);  ∂F/∂B = −s²·occ·unitSite (isotropic)
      // ⇒ ∂|F|²/∂B = −2·s²·occ·Re(conj F·unitSite). Anisotropic sites ignore B_iso
      // (apply.ts leaves them untouched), so they contribute zero — matching FD.
      dF2 += weight * (kind === "occupancy" ? 2 * reDot : site.isotropic ? -2 * s * s * site.occupancy * reDot : 0);
    }
    return dF2;
  };
  return reflections.map((r) => {
    // Where the Friedel pair differs the line's |F|² is the pair's mean, and its derivative the mean of the two.
    const dF2 = r.mate ? 0.5 * (dF2Of(r.partials) + dF2Of(r.mate)) : dF2Of(r.partials);
    return { d: r.d, intensity: r.prefactor * dF2, h: r.h, k: r.k, l: r.l };
  });
}

/**
 * The weights of a powder pattern's points, as every powder problem fits them
 * (single-phase, multi-phase, nuclear + magnetic): 1/σ², with σ = √y_obs where
 * the file gives none (1 at a count ≤ 0), and zero on the points
 * core/refinement/pointSelection.ts leaves out (a GSAS export's constant −3
 * outside its fit range, zeros that cannot be counts) and outside the fit
 * range. The page's wR and point count (powderPage.ts `weightedR`,
 * `observationsIn`) select the same points.
 */
export function powderPointWeights(pattern: PowderPattern, fitRange?: FitRange): Float64Array {
  return powderCurveWeights(pattern.points.map((p) => p.x), pattern.points.map((p) => p.yObs), pattern.points, fitRange);
}

/** The same weights for curves held as separate arrays, with the file's errors when aligned. */
export function powderCurveWeights(x: readonly number[], yObs: readonly number[], points: readonly GivenSigma[] | null, fitRange?: FitRange): Float64Array {
  const { sigma, excluded } = selectPoints(yObs, points);
  const weights = applyExclusionMask(weightsFromSigma(sigma), excluded);
  return applyExclusionMask(weights, fitRangeMask(x, fitRange));
}

/** Why the pattern is not raw counts at every point (pointSelection.ts `notRawCounts`), or undefined when it is: the only data `calculatedWeights` can weigh by the curve. */
export function notRawCounts(pattern: PowderPattern): string | undefined {
  return selectPoints(pattern.points.map((p) => p.yObs), pattern.points).notRawCounts;
}

/** The reason `calculatedWeights` is refused on these data, after `who`; every surface that is asked for it throws this. */
export function requireRawCounts(who: string, pattern: PowderPattern): void {
  const why = notRawCounts(pattern);
  if (why !== undefined) throw new Error(`${who} for raw counts (whole numbers with no σ, or with σ = √y at every point); this pattern is not: ${why}`);
}

/**
 * The weights of a powder problem of `length` observations, the pattern's points
 * first and the restraint rows (`tail`, each with its own weight) after them: by the observed
 * values and, for raw counts with the profile's `calculatedWeights` on, by a
 * calculated curve too (`weightsAt`: pointSelection.ts `curveSigma`), on the
 * same points, with what such a fit minimises (`misfitAt`). One recipe for every powder problem.
 */
export function powderWeighting(pattern: PowderPattern, fitRange: FitRange | undefined, profile: Pick<PowderProfile, "calculatedWeights">, tail: readonly { readonly target: number; readonly weight: number }[] = []): Pick<RefinementProblem, "weights" | "weightsAt" | "misfitAt"> {
  const n = pattern.points.length;
  const observed = powderPointWeights(pattern, fitRange);
  const whole = (points: Float64Array): Float64Array => {
    if (tail.length === 0) return points;
    const out = new Float64Array(n + tail.length);
    out.set(points, 0);
    out.set(tail.map((r) => r.weight), n);
    return out;
  };
  const weights = whole(observed);
  if (!profile.calculatedWeights) return { weights };
  const yObs = pattern.points.map((p) => p.yObs);
  const selection = selectPoints(yObs, pattern.points);
  if (selection.notRawCounts !== undefined) return { weights };
  const included = Array.from(observed, (w) => w > 0);
  return {
    weights,
    weightsAt: (yCalc) => whole(weightsFromSigma(curveSigma(selection, yObs, yCalc, true)).map((w, i) => (included[i] ? w : 0))),
    misfitAt: (yCalc) => tail.reduce((sum, r, i) => sum + r.weight * (r.target - yCalc[n + i]!) ** 2, curveMisfit(selection, yObs, yCalc, included)),
  };
}

/** Every parameter at its current value (id → value). */
export function startValues(parameters: readonly RefinementParameter[]): Record<string, number> {
  const values: Record<string, number> = {};
  for (const p of parameters) values[p.id] = p.value;
  return values;
}

// ── The powder pattern of a measurement ─────────────────────────────────────

/** One crystal phase of a measurement: its structure, and the rows' bindings that act on it. */
export interface MeasuredPhase {
  readonly structure: StructureModel;
  /**
   * The bindings that act on this phase. The caller routes them, as before
   * this module: a single phase takes every binding as given; each of several
   * takes its own and the shared instrument rows (multiPhase.ts
   * `phaseBindingsFor`).
   */
  readonly bindings: readonly ParameterBinding[];
}

/** What a powder measurement is made of. */
export interface PowderMeasurementSpec {
  /** The pattern: its points x_i, y_obs,i and σ_i, its axis and its radiation. */
  readonly pattern: PowderPattern;
  /** The phases that scatter into it, the primary first. Their peaks are summed in this order. */
  readonly phases: readonly MeasuredPhase[];
  /** The rows. Their values are the measurement's starting values. */
  readonly parameters: readonly RefinementParameter[];
  /** The peak shape, the Lorentz factor and the background basis. Default: Gaussian peaks. */
  readonly profile?: PowderProfile;
  /** Restraints: pseudo-observations after the pattern's points, each with its own weight 1/σ². */
  readonly restraints?: readonly LinearRestraint[];
  /** The fit window asked for, on the pattern's axis. Absent: the whole pattern. */
  readonly window?: FitRange;
  /**
   * Offer the closed-form occupancy and B_iso Jacobian columns (one phase, no
   * restraints). Only the single-phase builder asks for them: the multi-phase
   * and the magnetic problems differentiate every row by finite differences,
   * and the two Jacobians give a fit different last digits. Kept as it was.
   */
  readonly analyticColumns?: boolean;
}

/** The points of a pattern that count, at one set of values. */
export interface ScoredPoints {
  /**
   * The window the points are weighted in: the fit window asked for, narrowed
   * where a phase's reflection list stops short of it (`modelledFitRange`).
   * Undefined: the whole pattern. A missing bound is the pattern's own end.
   */
  readonly window: FitRange | undefined;
  /**
   * w_i = 1/σ_i² for every point of the pattern (`powderPointWeights`): σ_i
   * from the file, or √y_obs,i where the file gives none (1 at y_obs ≤ 0);
   * zero on a point left out (pointSelection.ts) and outside `window`. A point counts when its
   * weight is positive. With `calculatedWeights` on, the fit of raw counts weighs the
   * same points by its calculated curve (`problem.weightsAt`).
   */
  readonly weights: Float64Array;
}

/**
 * One powder pattern of a measurement: what is fitted, what is drawn and which points count.
 *
 * `values`, wherever it is an argument, is every row's value by its id, as
 * `problem.calculate` takes them. A row left out is not filled in from the
 * spec's rows (a tied row is the exception: its value is worked out from the
 * rows its tie names). `startValues(parameters)`, with the changed values
 * written over it, is the usual argument.
 */
export interface PowderMeasurement {
  /**
   * The refinement problem. Its weights are `scored` at the starting values; raw counts have `weightsAt` too with `calculatedWeights` on, on the same points.
   * Its `calculate` is the pattern `curvesAt` draws, with two things of the
   * fit's own: it first runs the check on the TOF peak widths
   * (`createTofWidthGuard`), so it throws where a step leaves the model's
   * domain; and it takes the GPU evaluator's |F|² when it is given them
   * (`CalculateOptions.structureFactors`). The restraint rows follow the
   * pattern's points. Built when first read.
   */
  readonly problem: RefinementProblem;
  /**
   * The calculated pattern at `values`, with the observed points, the
   * background alone and the difference y_obs − y_calc. It is the fitted
   * pattern: the same synthesis as `problem.calculate(values)`, bit for bit,
   * when both sum the structure factors on the CPU. They part in two cases,
   * both `calculate`'s: given the GPU evaluator's |F|² (single precision) it
   * returns the pattern of those, which this never takes; and where the
   * width check rejects the values it throws, while this still draws.
   */
  curvesAt(values: Readonly<Record<string, number>>): PowderCurves;
  /**
   * The points that count at `values`. The reflection list's validity limits
   * can depend on the values (a TOF profile row), so the caller says which it
   * means: the fit takes them at its starting values (`problem.weights`).
   */
  scored(values: Readonly<Record<string, number>>): ScoredPoints;
  /** The d-spacing (Å) at a position on the pattern's axis, with the first phase's calibration and zero at `values` (`dAtPosition`). */
  dAt(x: number, values: Readonly<Record<string, number>>): number;
  /** The position on the pattern's axis of a d-spacing (Å), the inverse of `dAt` (`positionAtD`). */
  xAt(d: number, values: Readonly<Record<string, number>>): number;
  /**
   * The background: its basis, and the interval [x_min, x_max] the basis is
   * defined on (the Chebyshev t = −1 at x_min, +1 at x_max). The interval is
   * the smallest and the largest x of all of the pattern's points, inside the
   * fit window or not (core/diffraction/background.ts).
   */
  readonly background: { readonly basis: BackgroundType; readonly domain: { readonly min: number; readonly max: number } };
}

/**
 * The closed-form Jacobian columns of one phase (roadmap F1.1), for the
 * coupling-free nuclear structural kinds: site occupancy and isotropic B_iso,
 * whose derivative flows purely through |F|² (peak centers and widths are
 * unaffected). A column is the peaks-only synthesis of ∂I/∂p, as long as the
 * pattern, so it is offered only without restraints, and only for a parameter
 * driven by a single such binding: that makes the target site unambiguous and
 * mirrors apply's last-write-wins site assignment exactly. Every other
 * parameter returns null and stays on the finite-difference path.
 */
function occupancyAndBIsoColumns(
  phase: MeasuredPhase,
  pattern: PowderPattern,
  parameters: readonly RefinementParameter[],
  profile: PowderProfile,
  applyLorentz: boolean,
  xValues: readonly number[],
  window: FitRange | undefined,
): NonNullable<RefinementProblem["analyticColumns"]> {
  const { structure, bindings } = phase;
  return (freeParams, freeValues) => {
    const values: Record<string, number> = {};
    for (const p of parameters) values[p.id] = p.value;
    for (let j = 0; j < freeParams.length; j++) values[freeParams[j]!.id] = freeValues[j]!;
    const resolved = resolveTies(parameters, values);
    const applied = applyParameters(structure, bindings, resolved);
    const opts: ProfileOptions = {
      shape: profile.shape,
      ...(profile.eta !== undefined ? { eta: profile.eta } : {}),
      ...(profile.backgroundType !== undefined ? { backgroundType: profile.backgroundType } : {}),
      // Background is independent of occupancy/B_iso, so it is deliberately
      // omitted here: the derivative is the peaks-only synthesis.
    };
    // Decide which columns are analytic before touching structure factors,
    // so a request with no occupancy/B_iso free skips the whole pass.
    // A parameter another one follows (a tie "= p"), directly or through
    // other tied rows, moves the follower's sites too, which its own bindings do not name: finite differences,
    // which see the tie through calculate().
    const { followers: followed } = tieDependence(parameters);
    const kindOf = (p: RefinementParameter): "occupancy" | "bIso" | null => {
      if (followed.has(p.id)) return null;
      const bs = bindings.filter((b) => b.parameterId === p.id);
      if (bs.length === 0) return null;
      // Analytic only when every binding is the same coupling-free kind on a
      // named site (e.g. a shared-B ADP group); mixed/other kinds → FD.
      const kind = bs[0]!.kind;
      if (kind !== "occupancy" && kind !== "bIso") return null;
      return bs.every((b) => b.kind === kind && b.targetKey) ? kind : null;
    };
    // The riding hydrogens: a parent's B_iso moves theirs (uFactor·B, apply.ts writes B only onto an isotropic
    // parent), and a B_iso row on such a hydrogen moves nothing (its B is its parent's): finite differences.
    const riders = applied.ridingU ?? new Map<string, readonly { readonly site: string; readonly uFactor: number }[]>();
    const ridingU = new Set([...riders.values()].flatMap((rs) => rs.map((r) => r.site)));
    const isotropic = new Set(applied.model.sites.filter((s) => s.adp.kind === "isotropic").map((s) => s.label));
    const weightsOf = (p: RefinementParameter, kind: "occupancy" | "bIso"): Map<string, number> | null => {
      const weights = new Map<string, number>();
      const add = (label: string, w: number): void => void weights.set(label, (weights.get(label) ?? 0) + w);
      for (const b of bindings) {
        if (b.parameterId !== p.id) continue;
        const label = b.targetKey!;
        if (kind === "occupancy") { add(label, 1); continue; }
        if (ridingU.has(label)) return null;
        add(label, 1);
        if (isotropic.has(label)) for (const r of riders.get(label) ?? []) add(r.site, r.uFactor);
      }
      return weights;
    };
    const named = freeParams.map(kindOf);
    const siteWeights = freeParams.map((p, i) => (named[i] ? weightsOf(p, named[i]!) : null));
    const kinds = named.map((k, i) => (siteWeights[i] ? k : null));
    if (kinds.every((k) => k === null)) return kinds.map(() => null);
    // One structure-factor pass shared by every analytic column.
    const refl = derivativeReflections(applied, pattern, applyLorentz, window);
    return kinds.map((kind, i) => {
      if (!kind) return null;
      const derivPeaks = nuclearDerivativeIntensities(refl, kind, siteWeights[i]!);
      return synthesizePattern(xValues, placePeaks(pattern, applied, derivPeaks), opts);
    });
  };
}

/**
 * ONE POWDER PATTERN OF A MEASUREMENT: the pattern that is fitted, the curves
 * that are drawn and the points that count, put together in one place.
 *
 * The calculated pattern, at every point x_i of the pattern:
 *
 *   y_calc(x_i) = b(x_i) + Σ_phases Σ_hkl I_hkl · Φ_hkl(x_i − x_hkl)
 *
 * - b(x): the background, in the basis `background.basis` on the interval
 *   `background.domain` (core/diffraction/background.ts). Its coefficients
 *   are shared rows: every phase's model carries the same ones.
 * - I_hkl: the integrated intensity of a reflection, scale·m·Lp·P·|F|²
 *   (core/diffraction/intensity.ts `powderPeakIntensities`).
 * - Φ_hkl: the peak profile, of unit area, at the reflection's position x_hkl
 *   on the pattern's axis (`placePeaks`; core/diffraction/profile.ts).
 * - Each phase's list of hkl follows the fit window (`reflectionRange`).
 * - It is one synthesis (`synthesizePattern`) of all the peaks on the
 *   background, the phases in the order given. The order is part of the
 *   result: a floating-point sum depends on it in the last bit.
 *
 * Units: x in the pattern's own unit (2θ in degrees, time of flight in µs, d
 * in Å or Q in Å⁻¹); y_calc, b and I·Φ in the units of y_obs (counts).
 *
 * The points that count (`scored`): w_i = 1/σ_i², and w_i = 0 on a point left
 * out (core/refinement/pointSelection.ts) and outside the scored window, which is the fit window narrowed
 * where a phase's reflection list stops short of it: no point is fitted where
 * the model draws nothing. The agreement factors over those points are
 * core/refinement/factors.ts's (R_wp = √[Σ w (y_obs − y_calc)² / Σ w·y_obs²];
 * Toby, Powder Diffr. 21 (2006) 67).
 *
 * The same closure draws the curves and feeds the fit, so the pattern drawn
 * at a set of values is the pattern fitted there, and `problem.weights` are
 * the weights `scored` gives at the starting values. (The fit adds two things
 * of its own, the width check and the GPU evaluator's structure factors:
 * `PowderMeasurement.problem`.)
 *
 * The weights and the width check are made with `problem`, when it is first
 * read: a reader that only draws does not pay for them.
 */
/**
 * A pattern's abscissa, one array per list of points. The unit profiles of
 * Lorentzian TOF peaks are kept per abscissa array (synthesizePattern), so two
 * measurements of the same points must be given the same array to share them:
 * the page draws its curves from a new measurement at every edit, and each one
 * computed every profile again (0.3 s for the window's list and 0.5 s for the
 * whole pattern's on the NOMAD example). A profile is keyed by every number it
 * depends on, so a shared one is the one that would be computed, bit for bit.
 * Points are never changed in place; another list has its own array.
 *
 * Only the latest list's array is remembered, and only while the list lives:
 * the profiles live as long as the array, up to 96 MB, and the step History
 * keeps every earlier session with its own points. Remembering them all kept
 * 40–80 MB for each pattern the History held (five: 239 MB).
 */
const abscissae = new WeakMap<readonly PowderPoint[], readonly number[]>();
let latestPoints: WeakRef<readonly PowderPoint[]> | null = null;
function abscissaOf(pattern: PowderPattern): readonly number[] {
  const points = pattern.points;
  let x = abscissae.get(points);
  if (x) return x;
  const earlier = latestPoints?.deref();
  if (earlier) abscissae.delete(earlier);
  abscissae.set(points, (x = points.map((p) => p.x)));
  latestPoints = new WeakRef(points);
  return x;
}

export function powderMeasurement(spec: PowderMeasurementSpec): PowderMeasurement {
  const { pattern, phases, parameters } = spec;
  const profile: PowderProfile = spec.profile ?? { shape: "gaussian" };
  const restraints = spec.restraints ?? [];
  const window = spec.window;
  const applyLorentz = profile.lorentz ?? true;
  const xValues = abscissaOf(pattern);
  const background = { basis: profile.backgroundType ?? "chebyshev", domain: minMax(xValues) } as const;
  // The instrument's rows are shared, so the first phase's model carries the calibration, the zero and the profile.
  const first = phases[0];
  // Per-phase cached peak builders (createPeakBuilder): a phase's structure factors are reused while none of ITS
  // geometry rows moved, so a derivative column for one phase's cell leaves the other phases' peaks cached.
  const builders = phases.map((phase) => ({ phase, peaksFor: createPeakBuilder(pattern, phase.bindings, applyLorentz, window) }));

  const synthesisOptions = (coefficients: readonly number[]): ProfileOptions => ({
    shape: profile.shape,
    ...(profile.eta !== undefined ? { eta: profile.eta } : {}),
    ...(profile.backgroundType !== undefined ? { backgroundType: profile.backgroundType } : {}),
    ...(coefficients.length ? { background: coefficients } : {}),
  });

  /**
   * The calculated pattern at resolved values, and the background coefficients it stands on (those of the last phase
   * that carries any: the rows are shared, so every phase carries the same). `guard` is the fit's check on the TOF
   * peak widths, run on the first phase's model; `injected` the GPU evaluator's |F|², which only a measurement of
   * one phase takes (workers/gpuPowderEvaluator.ts batches one phase).
   */
  const patternAt = (
    resolved: Readonly<Record<string, number>>,
    guard?: (applied: AppliedModel) => void,
    injected?: InjectedStructureFactors,
  ): { yCalc: Float64Array; coefficients: readonly number[] } => {
    let peaks: ProfilePeak[] = [];
    let coefficients: readonly number[] = [];
    for (let i = 0; i < builders.length; i++) {
      const { phase, peaksFor } = builders[i]!;
      const applied = applyParameters(phase.structure, phase.bindings, resolved);
      if (i === 0 && guard) guard(applied);
      if (builders.length === 1) peaks = peaksFor(applied, resolved, injected);
      else for (const peak of peaksFor(applied, resolved)) peaks.push(peak);
      if (applied.background.length) coefficients = applied.background;
    }
    return { yCalc: synthesizePattern(xValues, peaks, synthesisOptions(coefficients)), coefficients };
  };

  const scored = (values: Readonly<Record<string, number>>): ScoredPoints => {
    const resolved = resolveTies(parameters, values);
    const applied = phases.map((phase) => applyParameters(phase.structure, phase.bindings, resolved));
    const scoredWindow = modelledFitRange(pattern, applied, window);
    return { window: scoredWindow, weights: powderPointWeights(pattern, scoredWindow) };
  };

  const buildProblem = (): RefinementProblem => {
    const dataLength = xValues.length;
    const observations = Float64Array.from([...pattern.points.map((p) => p.yObs), ...restraints.map((r) => r.target)]);
    // The points are chosen once, at the starting values; the width guard keeps the list from shrinking under them.
    const weighting = powderWeighting(pattern, scored(startValues(parameters)).window, profile, restraints.map((r) => {
      const sigma = Math.max(r.sigma, 1e-12);
      return { target: r.target, weight: 1 / (sigma * sigma) };
    }));
    const widthGuard = first
      ? createTofWidthGuard(pattern, parameters, first.bindings, (v) => applyParameters(first.structure, first.bindings, resolveTies(parameters, v)))
      : undefined;

    const calculate = (values: Readonly<Record<string, number>>, options?: CalculateOptions): Float64Array => {
      const resolved = resolveTies(parameters, values);
      const { yCalc } = patternAt(resolved, widthGuard, options?.structureFactors);
      if (restraints.length === 0) return yCalc;
      // A restraint's row: the value of its linear combination of the rows, Σ c_k·p_k, against its target.
      const withRestraints = new Float64Array(yCalc.length + restraints.length);
      withRestraints.set(yCalc, 0);
      for (let i = 0; i < restraints.length; i++) {
        const restraint = restraints[i]!;
        let value = 0;
        for (const term of restraint.terms) value += term.coefficient * (resolved[term.parameterId] ?? 0);
        withRestraints[yCalc.length + i] = value;
      }
      return withRestraints;
    };

    const analyticColumns = spec.analyticColumns && first && phases.length === 1 && restraints.length === 0
      ? occupancyAndBIsoColumns(first, pattern, parameters, profile, applyLorentz, xValues, window)
      : undefined;

    return { parameters, observations, ...weighting, dataLength, calculate, ...(analyticColumns ? { analyticColumns } : {}), ...withAtomMove(phases, parameters) };
  };

  const curvesAt = (values: Readonly<Record<string, number>>): PowderCurves => {
    const { yCalc, coefficients } = patternAt(resolveTies(parameters, values));
    const yObs = pattern.points.map((p) => p.yObs);
    const yBackground = xValues.map((x) => evaluateBackground(x, coefficients, background.basis, background.domain.min, background.domain.max));
    const diff = yObs.map((o, i) => o - (yCalc[i] ?? 0));
    return { x: [...xValues], yObs, yCalc: Array.from(yCalc), yBackground, diff };
  };

  const firstAt = (values: Readonly<Record<string, number>>): AppliedModel => {
    if (!first) throw new Error("powderMeasurement: a measurement with no phase has no calibration to convert d with");
    return applyParameters(first.structure, first.bindings, resolveTies(parameters, values));
  };

  let problem: RefinementProblem | null = null;
  return {
    get problem(): RefinementProblem {
      return (problem ??= buildProblem());
    },
    curvesAt,
    scored,
    dAt: (x, values) => dAtPosition(pattern, firstAt(values), x),
    xAt: (d, values) => positionAtD(pattern, firstAt(values), d),
    background,
  };
}

/**
 * The refinement problem of one phase on one pattern: `powderMeasurement`'s,
 * with every binding acting on the structure as given and the closed-form
 * occupancy and B_iso columns offered.
 */
export function buildPowderProblem(
  structure: StructureModel,
  pattern: PowderPattern,
  parameters: readonly RefinementParameter[],
  bindings: readonly ParameterBinding[],
  profile: PowderProfile = { shape: "gaussian" },
  restraints: readonly LinearRestraint[] = [],
  fitRange?: FitRange,
): RefinementProblem {
  return powderMeasurement({ pattern, phases: [{ structure, bindings }], parameters, profile, restraints, ...(fitRange ? { window: fitRange } : {}), analyticColumns: true }).problem;
}

export interface PowderCurves {
  readonly x: number[];
  readonly yObs: number[];
  readonly yCalc: number[];
  readonly yBackground?: number[];
  readonly diff: number[];
}

/**
 * Observed / calculated / difference curves for the current parameters: the
 * measurement's pattern at the rows' own values (`powderMeasurement.curvesAt`).
 * The list follows the window as the fit's does, so the curve drawn is the one fitted.
 */
export function powderCurves(
  structure: StructureModel,
  pattern: PowderPattern,
  parameters: readonly RefinementParameter[],
  bindings: readonly ParameterBinding[],
  profile: PowderProfile = { shape: "gaussian" },
  fitRange?: FitRange,
): PowderCurves {
  return powderMeasurement({ pattern, phases: [{ structure, bindings }], parameters, profile, ...(fitRange ? { window: fitRange } : {}) }).curvesAt(startValues(parameters));
}
