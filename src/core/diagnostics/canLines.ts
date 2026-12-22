/**
 * Can lines: where a vanadium or aluminium sample can (or a cryostat's
 * aluminium shields) puts Bragg lines on a neutron powder pattern, whether an
 * extra peak the fit does not capture lines up with one, and which of the
 * sample's reflections they sit under.
 *
 * The can phases are data (CAN_PHASES): each names a phase of the known-phase
 * library (knownPhases.ts, room-temperature cells) and, optionally, a table of
 * its thermal expansion. A further can (Cu, steel, Nb) is one more entry.
 *
 * Positions: each can line at d = d₂₉₃ × s, with s a d-scale the user states
 * (default 1). A part that does not sit at the sample position shifts its
 * lines as well; the scale absorbs both. Nothing is fitted or excluded.
 *
 * Widths (the owner's decision, 2026-12-22): the instrument's resolution
 * alone, a well-crystallised can being sharper than the sample: an instrument
 * file's own terms, else the page's profile with the sample's size and
 * microstrain left out (resolutionOnly), measured on the profile itself: the apex and the full width at half maximum, found
 * by bisection on the calculated peak shape, so asymmetric shapes (FCJ, the
 * back-to-back exponentials of time of flight) are measured as drawn.
 *
 * Match: an extra peak (the page's own, found elsewhere) or a sample
 * reflection whose position is within one FWHM (the can line's own) of a can
 * line's apex.
 *
 * Intensities: the can phase's |F|² with the neutron coherent scattering
 * lengths (Al 3.449 fm, V −0.3824 fm) and each metal's own Debye–Waller B at
 * the data file's stated temperature, else 293 K (the owner's decisions,
 * 2026-12-22: the Debye model fitted to Peng et al. 1996, AL_DEBYE), its multiplicity, and the page's
 * Lorentz factor and intensity corrections (placePeaks). Relative within each
 * can phase; across phases, per unit volume of metal (÷ V_cell²), which is
 * what an equal volume of can wall gives. The absolute scale relative to the
 * sample is unknown: it depends on how much can the beam sees.
 */

import { knownPhaseStructure } from "@/core/diagnostics/knownPhases";
import { generateReflections } from "@/core/diffraction/reflections";
import { powderPeakIntensities } from "@/core/diffraction/intensity";
import { synthesizePattern, type ProfileOptions, type ProfilePeak } from "@/core/diffraction/profile";
import type { PowderPattern, Radiation } from "@/core/diffraction/types";
import { cellVolume } from "@/core/crystal/unitCell";
import type { StructureModel } from "@/core/crystal/types";
import { placePeaks, reflectionDRange, type FitRange, type PowderProfile } from "@/core/workflow/powder";
import { centringTranslations } from "@/core/crystal/symmetry";
import { laueRotations } from "@/core/diffraction/merge";
import { applyParameters, type AppliedModel } from "@/core/workflow/apply";
import { phaseBindingsFor } from "@/core/workflow/multiPhase";
import { resolveTies } from "@/core/refinement/constraints";
import type { ParameterBinding, RefinementParameter } from "@/core/refinement/types";

/** One row of a thermal-expansion table: T (K), ΔL/L₂₉₃ (%), α (10⁻⁶ K⁻¹). */
export interface ExpansionPoint {
  readonly T: number;
  readonly dLL: number;
  readonly alpha: number;
}

export interface ExpansionTable {
  /** Where the numbers come from, as the page cites them. */
  readonly source: string;
  /** Ascending in T; ΔL/L is 0 at 293 K. */
  readonly points: readonly ExpansionPoint[];
}

export interface CanPhase {
  /** The known-phase library's name for it (knownPhases.ts). */
  readonly phase: string;
  /** Short label on the plot and in the tables. */
  readonly label: string;
  readonly expansion?: ExpansionTable;
  /** The metal's Debye–Waller B against temperature, as its source tabulates it (the Debye model below is fitted to it). */
  readonly debyeWaller?: DebyeWallerTable;
  /** The metal's thermal motion at the temperature the card uses: the Debye model with a Debye–Waller temperature fitted to the table. */
  readonly debye?: DebyeModel;
}

/** A Debye model of one element's thermal motion: its atomic mass and its Debye–Waller temperature. */
export interface DebyeModel {
  /** Atomic mass (u). */
  readonly mass: number;
  /** The Debye–Waller temperature Θ (K), fitted to `debyeWaller` (least squares in B over every row). */
  readonly theta: number;
}

const PLANCK = 6.62607015e-34;
const BOLTZMANN = 1.380649e-23;
const ATOMIC_MASS = 1.6605390666e-27;

/** The Debye function of the Debye–Waller factor, φ(x) = (1/x)·∫₀ˣ t/(eᵗ − 1) dt, by Simpson's rule (2000 intervals). */
export function debyePhi(x: number): number {
  if (!(x > 0)) return 1;
  const n = 2000;
  const h = x / n;
  let sum = 0;
  for (let i = 0; i <= n; i++) {
    const t = i * h;
    const f = t === 0 ? 1 : t / Math.expm1(t);
    sum += f * (i === 0 || i === n ? 1 : i % 2 === 1 ? 4 : 2);
  }
  return (sum * h) / 3 / x;
}

/**
 * B (Å²) of an element in the Debye model at T (K), the model Peng, Ren,
 * Dudarev & Whelan (1996) fit their tables with: B = (6h²/(m·k_B·Θ))·(φ(x)/x
 * + ¼), x = Θ/T (Willis & Pryor, Thermal Vibrations in Crystallography, 1975).
 * Continuous and rising in T; at T → 0 the zero-point motion, 6h²/(4m·k_B·Θ).
 */
export function debyeB(model: DebyeModel, T: number): number {
  const scale = (6 * PLANCK * PLANCK) / (model.mass * ATOMIC_MASS * BOLTZMANN * model.theta);
  if (!(T > 0)) return scale * 0.25 * 1e20;
  const x = model.theta / T;
  return scale * (debyePhi(x) / x + 0.25) * 1e20;
}

/**
 * Al and V: their atomic masses and the Debye–Waller temperatures fitted to
 * every row of Peng et al.'s Table 1 (least squares in B): Al 406.876 K
 * (U = 0.01005 Å² at 293 K), V 344.333 K (U = 0.00733 Å²). Each row's
 * departure from the fit is in docs/reports/2026-11-26-can-lines.md.
 */
export const AL_DEBYE: DebyeModel = { mass: 26.9815384, theta: 406.876 };
export const V_DEBYE: DebyeModel = { mass: 50.9415, theta: 344.333 };

/** A Debye–Waller B (Å²) against temperature (K), as a source tabulates it. */
export interface DebyeWallerTable {
  readonly source: string;
  /** [T (K), B (Å²)], by T. */
  readonly points: readonly (readonly [number, number])[];
}

const PENG_1996 = "Peng, Ren, Dudarev & Whelan, Acta Cryst. A52 (1996) 456, supplementary Table 1 (SUP82472)";

/**
 * Debye–Waller B (Å²) of aluminium (FCC) and vanadium (BCC) from 1 to 900 K
 * and 1 to 1000 K, every row of the source's Table 1 as printed (from the
 * phonon density of states). The table's higher rows are B ∝ T (Al from
 * 100 K, V from 80 K: 0.0266 and 0.0195 Å² per 10 K), and the printed values
 * drop where they begin (Al 0.3374 at 90 K to 0.2666 at 100 K; V 0.2277 at
 * 77 K to 0.1563 at 80 K). The card does not read the table: the Debye model
 * fitted to it (AL_DEBYE, V_DEBYE, the owner's decision of 2026-12-22) is
 * continuous and monotone. At 293 K the table gives Al 0.7806 Å², V 0.5718 Å².
 */
export const AL_DEBYE_WALLER: DebyeWallerTable = {
  source: PENG_1996,
  points: [
    [1, 0.2697], [2, 0.2697], [3, 0.2698], [4, 0.2698], [5, 0.2699], [6, 0.2700], [7, 0.2701], [8, 0.2702],
    [9, 0.2704], [10, 0.2705], [15, 0.2716], [20, 0.2730], [25, 0.2749], [30, 0.2772], [40, 0.2831], [50, 0.2906],
    [60, 0.2998], [65, 0.3050], [70, 0.3107], [75, 0.3167], [77, 0.3193], [80, 0.3232], [85, 0.3301], [90, 0.3374],
    [100, 0.2666], [110, 0.2932], [120, 0.3198], [130, 0.3465], [140, 0.3731], [150, 0.3998], [160, 0.4264], [170, 0.4531],
    [180, 0.4797], [190, 0.5064], [200, 0.5330], [210, 0.5596], [220, 0.5863], [230, 0.6129], [240, 0.6395], [250, 0.6662],
    [260, 0.6928], [270, 0.7194], [280, 0.7460], [290, 0.7727], [293, 0.7806], [295, 0.7860], [300, 0.7993], [310, 0.8259],
    [320, 0.8525], [330, 0.8791], [340, 0.9057], [350, 0.9323], [375, 0.9988], [400, 1.0652], [450, 1.1981], [500, 1.3308],
    [600, 1.5958], [700, 1.8603], [800, 2.1241], [900, 2.3870],
  ],
};
export const V_DEBYE_WALLER: DebyeWallerTable = {
  source: PENG_1996,
  points: [
    [1, 0.1601], [2, 0.1601], [3, 0.1602], [4, 0.1602], [5, 0.1603], [6, 0.1605], [7, 0.1606], [8, 0.1608],
    [9, 0.1610], [10, 0.1612], [15, 0.1626], [20, 0.1646], [25, 0.1672], [30, 0.1703], [40, 0.1783], [50, 0.1886],
    [60, 0.2011], [65, 0.2082], [70, 0.2159], [75, 0.2242], [77, 0.2277], [80, 0.1563], [85, 0.1660], [90, 0.1758],
    [100, 0.1953], [110, 0.2148], [120, 0.2343], [130, 0.2539], [140, 0.2734], [150, 0.2929], [160, 0.3124], [170, 0.3320],
    [180, 0.3515], [190, 0.3710], [200, 0.3905], [210, 0.4100], [220, 0.4295], [230, 0.4490], [240, 0.4685], [250, 0.4880],
    [260, 0.5075], [270, 0.5270], [280, 0.5465], [290, 0.5660], [293, 0.5718], [295, 0.5757], [300, 0.5855], [310, 0.6050],
    [320, 0.6245], [330, 0.6439], [340, 0.6634], [350, 0.6829], [375, 0.7315], [400, 0.7801], [450, 0.8773], [500, 0.9744],
    [600, 1.1681], [700, 1.3612], [800, 1.5536], [900, 1.7451], [1000, 1.9356],
  ],
};

/** The temperature the cans' thermal motion is taken at when the data file states none (K): the library cells' room temperature. */
export const ROOM_TEMPERATURE = 293;

/** B (Å²) at T (K): linear between the table's rows; its first row below them, its last above. */
export function debyeWallerB(table: DebyeWallerTable, T: number): number {
  const pts = table.points;
  if (!(T > pts[0]![0])) return pts[0]![1];
  const last = pts[pts.length - 1]!;
  if (T >= last[0]) return last[1];
  let i = 0;
  while (T > pts[i + 1]![0]) i++;
  const [[t0, b0], [t1, b1]] = [pts[i]!, pts[i + 1]!];
  return b0 + ((b1 - b0) * (T - t0)) / (t1 - t0);
}

/**
 * Recommended values of the thermal linear expansion, ΔL/L₀ (%, L₀ at 293 K)
 * and α (10⁻⁶ K⁻¹), from Y. S. Touloukian, R. K. Kirby, R. E. Taylor and
 * P. D. Desai, Thermophysical Properties of Matter, Vol. 12: Thermal Expansion,
 * Metallic Elements and Alloys (IFI/Plenum, New York, 1975):
 *  - aluminium, Figure and Table No. 1R (p. 2): accurate to ±3 %;
 *  - vanadium, Figure and Table No. 60R (p. 373): ±10 % below 293 K (the
 *    values below 293 K marked provisional), ±5 % above.
 * Copied from the tables as printed (DTIC AD-A129115). For aluminium the
 * contraction agrees with Corruccini and Gniewek, NBS Monograph 29 (1961),
 * Table 2.1, to 0.002 % at 100 and 200 K (0.370 and 0.201 % there).
 */
const TPRC_VOL12 = "Touloukian, Kirby, Taylor & Desai, Thermophysical Properties of Matter vol. 12 (1975)";

export const AL_EXPANSION: ExpansionTable = {
  source: `${TPRC_VOL12}, Table 1R`,
  points: [
    { T: 5, dLL: -0.418, alpha: 0.001 },
    { T: 50, dLL: -0.413, alpha: 3.9 },
    { T: 100, dLL: -0.371, alpha: 12.2 },
    { T: 200, dLL: -0.203, alpha: 20.3 },
    { T: 293, dLL: 0, alpha: 23.1 },
    { T: 400, dLL: 0.259, alpha: 25.1 },
    { T: 500, dLL: 0.514, alpha: 26.4 },
    { T: 600, dLL: 0.787, alpha: 28.4 },
    { T: 700, dLL: 1.084, alpha: 30.9 },
    { T: 800, dLL: 1.408, alpha: 34.0 },
    { T: 900, dLL: 1.764, alpha: 37.4 },
  ],
};

export const V_EXPANSION: ExpansionTable = {
  source: `${TPRC_VOL12}, Table 60R`,
  points: [
    { T: 5, dLL: -0.155, alpha: 0.02 },
    { T: 25, dLL: -0.155, alpha: 0.2 },
    { T: 50, dLL: -0.153, alpha: 1.3 },
    { T: 100, dLL: -0.136, alpha: 5.1 },
    { T: 200, dLL: -0.072, alpha: 7.1 },
    { T: 293, dLL: 0, alpha: 8.4 },
    { T: 400, dLL: 0.102, alpha: 9.6 },
    { T: 500, dLL: 0.2, alpha: 9.9 },
    { T: 600, dLL: 0.3, alpha: 10.2 },
    { T: 700, dLL: 0.405, alpha: 10.5 },
    { T: 800, dLL: 0.512, alpha: 10.9 },
    { T: 900, dLL: 0.622, alpha: 11.2 },
    { T: 1000, dLL: 0.737, alpha: 11.6 },
    { T: 1200, dLL: 0.978, alpha: 12.5 },
    { T: 1400, dLL: 1.239, alpha: 13.6 },
    { T: 1600, dLL: 1.521, alpha: 14.7 },
    { T: 1800, dLL: 1.828, alpha: 16.0 },
    { T: 2000, dLL: 2.16, alpha: 17.2 },
  ],
};

export { CAN_SCALE_RANGE, canScaleAccepted } from "@/core/diagnostics/canScale";

/** The cans shown, in this order. A further can is one more entry (its phase in the known-phase library). */
export const CAN_PHASES: readonly CanPhase[] = [
  { phase: "V", label: "V can", expansion: V_EXPANSION, debyeWaller: V_DEBYE_WALLER, debye: V_DEBYE },
  { phase: "Al", label: "Al can", expansion: AL_EXPANSION, debyeWaller: AL_DEBYE_WALLER, debye: AL_DEBYE },
];

/**
 * a(T)/a(293 K) from an expansion table: 1 + ΔL/L₀ at T, interpolated as a
 * cubic Hermite between the table's rows with α as the slope (dΔL/L₀/dT = α,
 * to the 10⁻⁵ of α the difference between L₀ and L(T) makes), the slopes
 * limited where needed so the curve never turns back between two rows (flat
 * between two equal rows, as V's at 5 and 25 K are). Null outside
 * the table's range: no value is extrapolated. Below the table's first row
 * (5 K) the contraction no longer changes, and its value there is taken.
 *
 * The library cells are room-temperature cells, taken as 293 K: the 5 K
 * between 293 and 298 K moves Al's d by 1·10⁻⁴, V's by 4·10⁻⁵.
 */
export function expansionScale(table: ExpansionTable, T: number): number | null {
  const pts = table.points;
  if (!Number.isFinite(T) || pts.length === 0) return null;
  const first = pts[0]!;
  const last = pts[pts.length - 1]!;
  if (T < 0 || T > last.T) return null;
  if (T <= first.T) return 1 + first.dLL / 100;
  let i = 0;
  while (i < pts.length - 2 && T > pts[i + 1]!.T) i++;
  const a = pts[i]!;
  const b = pts[i + 1]!;
  const h = b.T - a.T;
  const t = (T - a.T) / h;
  const t2 = t * t;
  const t3 = t2 * t;
  // Slopes in % per K: α·10⁻⁶ K⁻¹ × 100, limited as Fritsch & Carlson (1980) do so the curve
  // never turns back between two rows (from 5 to 50 K the α of the rows would make Al dip): none
  // between two equal rows, none against the rows' own direction, and no more than 3× the secant.
  let ma = a.alpha * 1e-4;
  let mb = b.alpha * 1e-4;
  const secant = (b.dLL - a.dLL) / h;
  if (secant === 0) {
    ma = 0;
    mb = 0;
  } else {
    if (ma / secant < 0) ma = 0;
    if (mb / secant < 0) mb = 0;
    const p = ma / secant;
    const q = mb / secant;
    const norm = p * p + q * q;
    if (norm > 9) {
      const tau = 3 / Math.sqrt(norm);
      ma *= tau;
      mb *= tau;
    }
  }
  const dLL = (2 * t3 - 3 * t2 + 1) * a.dLL + (t3 - 2 * t2 + t) * h * ma + (-2 * t3 + 3 * t2) * b.dLL + (t3 - t2) * h * mb;
  return 1 + dLL / 100;
}

/** The page the lines are placed on: its pattern, its model with the current values, its profile. */
export interface CanLineContext {
  readonly pattern: PowderPattern;
  /** The primary phase with the page's values applied: calibration, zero, profile widths, corrections. */
  readonly applied: AppliedModel;
  readonly options: ProfileOptions;
  readonly applyLorentz: boolean;
  /** The page's fit window (the pattern's x unit), when one is set: the lines are read within it. */
  readonly window?: FitRange;
  /**
   * The model the can lines are drawn with: the page's, with the sample's own
   * size and microstrain left out, and with the instrument file's resolution
   * in place of the page's profile when a file is loaded (the owner's decision,
   * 2026-12-22: a well-crystallised can is sharper than the sample). Absent:
   * the page's model as it is. `applied` stays the page's, for the sample's own
   * reflections.
   */
  readonly canApplied?: AppliedModel;
  /** Where the can lines' widths come from, as the card says it. Absent with `canApplied`. */
  readonly widthSource?: WidthSource;
  /** The temperature (K) the cans' thermal motion is taken at: the data file's stated one, else ROOM_TEMPERATURE. */
  readonly temperature?: number;
}

/**
 * Where the can lines' widths come from: the instrument file's resolution
 * (with its Lorentzian, or its U, V, W alone where the file gives none, as a
 * constant-wavelength `.irf` read before task 045); or, with no file, the
 * page's profile as it is, the sample's broadening included (the owner's
 * decision, 2026-12-22): an upper bound on the can's width.
 */
export type WidthSource = "instrument file" | "instrument file, no Lorentzian" | "page profile" | "page profile, file without a profile";

/** The instrument's resolution terms, as an instrument file gives them (the page's model built from the file's own values). */
export type ResolutionWidths = Pick<AppliedModel, "peakWidth" | "caglioti" | "lorentzian" | "axial" | "tofProfile" | "tofFile">;

/**
 * The model the can lines are drawn with. With an instrument file's resolution
 * (the owner's decision, 2026-12-22): its terms in place of the page's profile,
 * the sample's own size and microstrain left out (the isotropic microstrain,
 * the Stephens and uniaxial terms, a TOF file's sample terms); GSAS-II's
 * Caglioti U, V, W, its Lorentzian X, Y and the FCJ asymmetry are instrument
 * terms (an `.instprm` holds them), as are the TOF α, β, σ and γ terms.
 * Without a file the page's model as it is: its widths hold the sample's
 * broadening (the CW Lorentzian X, Y; on time of flight the microstrain, which
 * there also holds the instrument's σ₁), so they are an upper bound.
 */
export function resolutionOnly(applied: AppliedModel, file?: ResolutionWidths | null): { readonly applied: AppliedModel; readonly source: WidthSource } {
  if (!file) return { applied, source: "page profile" };
  const { stephensStrain: _s, uniaxialSize: _u, uniaxialStrain: _v, mustrainIso: _m, caglioti: _c, lorentzian: _l, axial: _a, tofProfile: _p, tofFile: _f, ...rest } = applied;
  const instrumentFile = file.tofFile ? (({ sampleSize: _size, ...f }) => ({ ...f, sampleGauss: 0, sampleLorentz: 0 }))(file.tofFile) : undefined;
  return {
    applied: {
      ...rest,
      peakWidth: file.peakWidth,
      ...(file.caglioti ? { caglioti: file.caglioti } : {}),
      ...(file.lorentzian ? { lorentzian: file.lorentzian } : {}),
      ...(file.axial ? { axial: file.axial } : {}),
      ...(file.tofProfile ? { tofProfile: file.tofProfile } : {}),
      ...(instrumentFile ? { tofFile: instrumentFile } : {}),
    },
    source: file.caglioti && !file.lorentzian ? "instrument file, no Lorentzian" : "instrument file",
  };
}

/** The context the can lines themselves are read in: their model. */
const canContext = (ctx: CanLineContext): CanLineContext => (ctx.canApplied ? { ...ctx, applied: ctx.canApplied } : ctx);

/** What a page holds that the lines are placed with. */
export interface CanLinePage {
  readonly structure: StructureModel;
  readonly extraPhases: readonly StructureModel[];
  readonly pattern: PowderPattern;
  readonly parameters: readonly RefinementParameter[];
  readonly bindings: readonly ParameterBinding[];
  readonly profile: PowderProfile;
  /** The page's fit window, when one is set. */
  readonly window?: FitRange | null;
  /** The temperature the data file states (K), if it states one. */
  readonly temperature?: number | null;
  /** The instrument file's resolution, when the page's instrument comes from a file (given the page's model, for its single width); null where the file gives none. */
  readonly resolution?: ((applied: AppliedModel) => ResolutionWidths | null) | null;
}

/**
 * The page's context for the can lines: its primary phase with the current
 * values applied (calibration, zero, widths, corrections), its profile and
 * Lorentz setting. Null off neutron data, and on time of flight without a
 * calibration and its back-to-back-exponential profile (no peak is placed).
 */
export function canLineContext(page: CanLinePage): CanLineContext | null {
  if (!isNeutron(page.pattern.radiation)) return null;
  const values: Record<string, number> = {};
  for (const p of page.parameters) values[p.id] = p.value;
  const resolved = resolveTies(page.parameters, values);
  const bindings = page.extraPhases.length > 0 ? phaseBindingsFor(page.bindings, page.structure.id) : page.bindings;
  const applied = applyParameters(page.structure, bindings, resolved);
  if (page.pattern.xUnit === "tof" && (!applied.tof || page.profile.shape !== "tof")) return null;
  return {
    pattern: page.pattern,
    applied,
    options: { shape: page.profile.shape, ...(page.profile.eta !== undefined ? { eta: page.profile.eta } : {}) },
    applyLorentz: page.profile.lorentz ?? true,
    ...(page.window ? { window: page.window } : {}),
    temperature: page.temperature ?? ROOM_TEMPERATURE,
    // A loaded file that gives no profile (a WAVE-only .irf, a .instprm without U): the page's profile, said so.
    ...((resolution) => (({ applied: canApplied, source }) => ({ canApplied, widthSource: page.resolution && !resolution ? "page profile, file without a profile" as const : source }))(resolutionOnly(applied, resolution)))(page.resolution?.(applied) ?? null),
  };
}

/** Neutron data only: constant wavelength or time of flight. */
export function isNeutron(radiation: Radiation): boolean {
  return radiation.kind === "neutron" || radiation.kind === "neutron-tof";
}

/** A line's apex and FWHM on the pattern's abscissa. */
export interface LineProfile {
  readonly x: number;
  readonly fwhm: number;
}

function peaksAt(ctx: CanLineContext, d: number, intensity = 1): ProfilePeak[] {
  return placePeaks(ctx.pattern, ctx.applied, [{ d, intensity }]).filter((p) => !p.secondLine);
}

/**
 * The page's profile of a line at d (no hkl: the isotropic part): its apex
 * and FWHM in the pattern's x unit, measured on the shape as the page draws it.
 * Null where the page places no peak (no calibration, no width defined).
 */
export function profileAt(ctx: CanLineContext, d: number): LineProfile | null {
  const peaks = peaksAt(ctx, d);
  if (peaks.length === 0) return null;
  const opts: ProfileOptions = { shape: ctx.options.shape, ...(ctx.options.eta !== undefined ? { eta: ctx.options.eta } : {}) };
  const f = (x: number): number => synthesizePattern([x], peaks, opts)[0]!;
  let lo = Infinity;
  let hi = -Infinity;
  let width = 0;
  for (const p of peaks) {
    lo = Math.min(lo, p.center);
    hi = Math.max(hi, p.center);
    width = Math.max(width, p.fwhm);
  }
  if (!(width > 0) || !Number.isFinite(lo)) return null;
  const a = lo - 4 * width;
  const b = hi + 4 * width;
  const n = 801;
  const step = (b - a) / (n - 1);
  const grid = Array.from({ length: n }, (_, i) => a + i * step);
  const y = synthesizePattern(grid, peaks, opts);
  let k = 0;
  for (let i = 1; i < n; i++) if (y[i]! > y[k]!) k = i;
  if (!(y[k]! > 0) || k === 0 || k === n - 1) return null;
  // The apex: where the slope changes sign, bisected between the grid's neighbours of the highest
  // point. The slope's sign is read from a symmetric difference over a span far below the width,
  // which places the apex to ~10⁻¹² of the width (a search on the values themselves stops at √ε).
  const h = step * 1e-3;
  const rising = (x: number): boolean => f(x + h) > f(x - h);
  let l = grid[k - 1]!;
  let r = grid[k + 1]!;
  for (let it = 0; it < 100 && r - l > 4 * Number.EPSILON * Math.max(1, Math.abs(r)); it++) {
    const m = (l + r) / 2;
    if (rising(m)) l = m;
    else r = m;
  }
  const apex = (l + r) / 2;
  const half = f(apex) / 2;
  // Each half-maximum crossing: bracketed on the grid, then bisected.
  const crossing = (dir: -1 | 1): number | null => {
    let i = k;
    while (i > 0 && i < n - 1 && y[i]! > half) i += dir;
    if (y[i]! > half) return null;
    // The grid point next to it on the apex side is still above half (or is the apex's own neighbour).
    let inside = dir < 0 ? Math.min(grid[i + 1]!, apex) : Math.max(grid[i - 1]!, apex);
    if (f(inside) <= half) inside = apex;
    let outside = grid[i]!;
    for (let it = 0; it < 100 && Math.abs(outside - inside) > 1e-13 * Math.max(1, Math.abs(apex)); it++) {
      const m = (inside + outside) / 2;
      if (f(m) > half) inside = m;
      else outside = m;
    }
    return (inside + outside) / 2;
  };
  const left = crossing(-1);
  const right = crossing(1);
  if (left === null || right === null) return null;
  return { x: apex, fwhm: right - left };
}

/** A can line in the data's range. */
export interface CanLine {
  readonly phase: string;
  readonly label: string;
  readonly hkl: string;
  /** d at the stated scale (Å). */
  readonly d: number;
  /** d of the room-temperature cell (Å). */
  readonly d293: number;
  readonly x: number;
  readonly fwhm: number;
  /** Integrated intensity per unit cell as the page computes it (multiplicity, |F|², Lorentz, corrections); arbitrary units. */
  readonly intensity: number;
  /** Integrated intensity relative to the phase's strongest line in the range. */
  readonly relative: number;
  /** Per unit volume of metal, relative to the strongest line of every can shown. */
  readonly height: number;
}

export interface CanPhaseLines {
  readonly can: CanPhase;
  readonly scale: number;
  readonly lines: readonly CanLine[];
  /** The strongest line's integrated intensity per unit volume of metal (relative to nothing: to compare phases). */
  readonly perVolume: number;
}

const structures = new Map<string, StructureModel | null>();
function structureOf(name: string): StructureModel | null {
  if (!structures.has(name)) structures.set(name, knownPhaseStructure(name));
  return structures.get(name)!;
}

/** "1 1 1" → "111" when every index is one digit and none is negative; "8 2 2/6 6 0" → "822/660". */
export function compactHkl(hkl: string): string {
  return hkl.split("/").map((one) => {
    const parts = one.trim().split(/\s+/);
    return parts.every((p) => /^\d$/.test(p)) ? parts.join("") : parts.join(" ");
  }).join("/");
}

/**
 * Every can phase's lines in the data's d-range at its scale (scales[phase],
 * default 1): positions, the page's FWHM there, and intensities (see the module
 * header). A phase the library does not hold is left out.
 */
export function canLines(page: CanLineContext, scales: Readonly<Record<string, number>> = {}, cans: readonly CanPhase[] = CAN_PHASES): CanPhaseLines[] {
  const ctx = canContext(page);
  const { dMin, dMax } = canDRange(ctx);
  if (!(dMax > dMin)) return [];
  // Before any list is made: a can whose lines in the range are past what the page draws stops here (a list of 10⁵ reflections took
  // seconds, on every recompute).
  // Where the reflections alone are too many to list in time (the estimate from the cell, over [dMin, dMax]) it stops at once;
  // otherwise the lines are counted exactly below.
  for (const can of cans) {
    const model = structureOf(can.phase);
    const s = scales[can.phase] ?? 1;
    if (!model || !(s > 0)) continue;
    const about = estimatedReflections(model, dMin / s, dMax / s);
    if (about > MAX_LISTED_REFLECTIONS) throw new CanLinesTooManyError(can.phase, about, false);
  }
  const raw: { can: CanPhase; scale: number; lines: Omit<CanLine, "intensity" | "relative" | "height">[]; I: number[]; volume2: number }[] = [];
  for (const can of cans) {
    const model = structureOf(can.phase);
    if (!model) continue;
    const s = scales[can.phase] ?? 1;
    if (!(s > 0)) continue;
    const reflections = generateReflections(model.cell, model.spaceGroup, dMin / s, dMax / s).map((r) => ({ ...r, d: r.d * s }));
    // The lines the card would draw, counted exactly (reflections at one d are one line), before any is profiled.
    const ds = reflections.map((r) => r.d).sort((a, b) => b - a);
    const lineCount = ds.filter((d, i) => i === 0 || Math.abs(ds[i - 1]! - d) > 1e-9 * d).length;
    if (lineCount > MAX_CAN_LINES) throw new CanLinesTooManyError(can.phase, lineCount, true);
    const intensities = powderPeakIntensities(thermal(model, can, ctx.temperature), ctx.pattern.radiation, reflections, 1, undefined, ctx.applyLorentz);
    const lines: Omit<CanLine, "intensity" | "relative" | "height">[] = [];
    const I: number[] = [];
    // The line at each d: its profile measured once (the costly part), the reflections at that d joined into it.
    const at = new Map<number, number | null>();
    const byD = [...reflections.keys()].sort((a, b) => reflections[b]!.d - reflections[a]!.d);
    let last = -1;
    for (const i of byD) {
      const r = reflections[i]!;
      // Reflections at one d (Al 5 1 1 and 3 3 3) are one line: both indices named, the intensities summed.
      const same = last >= 0 && Math.abs(lines[last]!.d - r.d) <= 1e-9 * r.d ? last : -1;
      // The page's intensity corrections (absorption, roughness) as placePeaks applies them.
      const placed = (): number => peaksAt(ctx, r.d, intensities[i]!.intensity).reduce((a, p) => a + p.intensity, 0);
      const hkl = `${r.h} ${r.k} ${r.l}`;
      if (same >= 0) {
        lines[same] = { ...lines[same]!, hkl: `${lines[same]!.hkl}/${hkl}` };
        I[same] = I[same]! + placed();
        continue;
      }
      if (at.get(r.d) === null) continue;
      const prof = profileAt(ctx, r.d);
      at.set(r.d, prof ? lines.length : null);
      if (!prof) continue;
      lines.push({ phase: can.phase, label: can.label, hkl, d: r.d, d293: r.d / s, x: prof.x, fwhm: prof.fwhm });
      I.push(placed());
      last = lines.length - 1;
    }
    const v = cellVolume(model.cell) * s * s * s;
    raw.push({ can, scale: s, lines, I, volume2: v * v });
  }
  let top = 0;
  for (const p of raw) for (const I of p.I) top = Math.max(top, I / p.volume2);
  return raw.map((p) => {
    const max = p.I.reduce((m, v) => Math.max(m, v), 0);
    return {
      can: p.can,
      scale: p.scale,
      perVolume: max / p.volume2,
      lines: p.lines
        .map((l, i) => ({ ...l, intensity: p.I[i]!, relative: max > 0 ? p.I[i]! / max : 0, height: top > 0 ? p.I[i]! / p.volume2 / top : 0 }))
        .sort((a, b) => b.d - a.d),
    };
  });
}

/** A can's model with its own thermal motion at T (the Debye model fitted to its table), or the library's U where it has none. */
function thermal(model: StructureModel, can: CanPhase, T: number | undefined): StructureModel {
  if (!can.debye) return model;
  const bIso = debyeB(can.debye, T ?? ROOM_TEMPERATURE);
  return { ...model, sites: model.sites.map((site) => ({ ...site, adp: { kind: "isotropic" as const, bIso } })) };
}

/** The most lines of one can the card draws: past it the page could not draw them (and their list alone takes seconds). */
export const MAX_CAN_LINES = 1000;
/**
 * The most reflections of one can, by the estimate, the card lists to count
 * its lines (about half a second; a list of 10⁵ took seconds). A cubic
 * metal's lines are far fewer than its reflections (Al from 0.075 Å: 974
 * lines, 4008 reflections), so the lines are counted, not estimated.
 */
export const MAX_LISTED_REFLECTIONS = 10000;

/**
 * A can's lines in the range are past what the page draws: `exact`, `about`
 * lines counted; else `about` reflections by the estimate, too many to list.
 */
export class CanLinesTooManyError extends Error {
  constructor(readonly phase: string, readonly about: number, readonly exact: boolean) {
    super(exact ? `${phase}: ${about} lines in the range, more than the ${MAX_CAN_LINES} the card draws` : `${phase}: about ${Math.round(about)} reflections in the range, too many to list`);
  }
}

/** The d-range the lines are read in: the data's, within the page's fit window when one is set. */
export function canDRange(ctx: CanLineContext): { readonly dMin: number; readonly dMax: number } {
  const w = ctx.window;
  if (!w || (w.min === undefined && w.max === undefined)) return reflectionDRange(ctx.pattern, ctx.applied);
  const points = ctx.pattern.points.filter((p) => (w.min === undefined || p.x >= w.min) && (w.max === undefined || p.x <= w.max));
  if (points.length === 0) return { dMin: 1, dMax: 0 };
  return reflectionDRange({ ...ctx.pattern, points }, ctx.applied);
}

/**
 * About how many reflections a structure has with dMin ≤ d ≤ dMax: the
 * reciprocal lattice points in the shell between the spheres of radius 1/dMax
 * and 1/dMin, (4π/3)·V·(1/dMin³ − 1/dMax³), over the centring's lattice points
 * and the Laue class's order. It runs low by up to about 20 % near 1000 (the
 * special reflections), so it only stops a count far past the limit.
 */
export function estimatedReflections(model: StructureModel, dMin: number, dMax = Infinity): number {
  const ops = model.spaceGroup.operations;
  const centring = centringTranslations(ops).length + 1;
  const laue = laueRotations(ops).length;
  return ((4 * Math.PI) / 3) * cellVolume(model.cell) * (dMin ** -3 - dMax ** -3) / (centring * laue);
}

/** A sample reflection as the tick rows give it. */
export interface SampleReflection {
  readonly d: number;
  readonly hkl: string;
  /** Its phase's label. */
  readonly phase: string;
}

export interface SampleOverlap {
  readonly line: CanLine;
  readonly reflection: SampleReflection;
  /** |x_sample − x_can| / FWHM at the can line. */
  readonly separation: number;
}

/** Within one FWHM: the overlap rule. */
export const OVERLAP_FWHM = 1;
/** Within one FWHM, as the page says it (the coordinator's decision, 2026-12-22): 1.004 FWHM is not. */
const within = (sep: number): boolean => sep <= OVERLAP_FWHM;

/** The strongest can lines first (per volume of metal, across the cans), then the closest. */
const byStrength = (a: { line: CanLine; separation: number }, b: { line: CanLine; separation: number }): number =>
  b.line.height - a.line.height || b.line.d - a.line.d || a.separation - b.separation;

/**
 * Every sample reflection within one FWHM of a can line (the can line's own
 * FWHM: the instrument file's resolution, or the page's profile without one):
 * the strongest can lines first, the closest first on each.
 */
export function canOverlaps(ctx: CanLineContext, phases: readonly CanPhaseLines[], reflections: readonly SampleReflection[]): SampleOverlap[] {
  const sample: SampleOverlap[] = [];
  const byD = [...reflections].sort((a, b) => a.d - b.d);
  const apex = new Map<SampleReflection, number | null>();
  const apexOf = (r: SampleReflection): number | null => {
    if (!apex.has(r)) apex.set(r, profileAt(ctx, r.d)?.x ?? null);
    return apex.get(r)!;
  };
  for (const phase of phases) {
    for (const line of phase.lines) {
      // The FWHM in d, from the local slope of x(d), to pick the candidates.
      const p1 = peaksAt(canContext(ctx), line.d)[0];
      const p2 = peaksAt(canContext(ctx), line.d * (1 + 1e-5))[0];
      const slope = p1 && p2 ? Math.abs(p2.center - p1.center) / (line.d * 1e-5) : NaN;
      const fwhmD = slope > 0 ? line.fwhm / slope : NaN;
      if (!Number.isFinite(fwhmD)) continue;
      for (const r of byD) {
        if (r.d < line.d - 3 * fwhmD) continue;
        if (r.d > line.d + 3 * fwhmD) break;
        const x = apexOf(r);
        if (x === null) continue;
        const separation = Math.abs(x - line.x) / line.fwhm;
        if (within(separation)) sample.push({ line, reflection: r, separation });
      }
    }
  }
  return sample.sort(byStrength);
}

/** An extra peak: intensity the model does not capture, at `x` on the pattern's abscissa (and its d). */
export interface ExtraPeak {
  readonly x: number;
  readonly d: number;
}

/** An extra peak, and the can line it lines up with (the closest within one FWHM), if any. */
export interface ExtraPeakMatch<P extends ExtraPeak = ExtraPeak> {
  readonly peak: P;
  readonly line: CanLine | null;
  /** |x_peak − x_can| / FWHM at the can line; null without a line. */
  readonly separation: number | null;
}

/**
 * Each extra peak against the can lines at their d-scales: the can line whose
 * apex is closest in FWHM of the can line's own width (the instrument file's
 * resolution, or the page's profile without one), when within one FWHM. In
 * the peaks' order.
 */
export function matchExtraPeaks<P extends ExtraPeak>(phases: readonly CanPhaseLines[], peaks: readonly P[]): ExtraPeakMatch<P>[] {
  return peaks.map((peak) => {
    let best: { line: CanLine; separation: number } | null = null;
    for (const phase of phases) {
      for (const line of phase.lines) {
        const separation = Math.abs(peak.x - line.x) / line.fwhm;
        if (within(separation) && (!best || separation < best.separation)) best = { line, separation };
      }
    }
    return { peak, line: best?.line ?? null, separation: best?.separation ?? null };
  });
}

/** How far a scale moves a phase's strongest line: in FWHM at that line, from its room-temperature place. */
export interface ScaleShift {
  readonly hkl: string;
  readonly d: number;
  /** Signed: (x at the scale − x at s = 1) / FWHM. */
  readonly fwhm: number;
}

/** The shift a d-scale makes at the phase's strongest line in the range (the line one would see). */
export function scaleShift(ctx: CanLineContext, phase: CanPhaseLines, scale: number): ScaleShift | null {
  const strongest = phase.lines.reduce<CanLine | null>((m, l) => (!m || l.relative > m.relative ? l : m), null);
  if (!strongest) return null;
  const at1 = profileAt(canContext(ctx), strongest.d293);
  const atS = profileAt(canContext(ctx), strongest.d293 * scale);
  if (!at1 || !atS) return null;
  return { hkl: strongest.hkl, d: strongest.d293 * scale, fwhm: (atS.x - at1.x) / at1.fwhm };
}

/** The plain reading of a sample reflection under a can line; `phase` false leaves the phase's name out (a one-phase page). */
export function sampleReading(o: SampleOverlap, { phase = true }: { readonly phase?: boolean } = {}): string {
  const where = o.separation <= 0.5 ? "sits under" : "overlaps";
  const of = phase ? `${o.reflection.phase}, ` : "";
  return `The ${o.line.phase} ${compactHkl(o.line.hkl)} line at ${o.line.d.toFixed(3)} Å ${where} the sample's ${compactHkl(o.reflection.hkl)} (${of}${o.reflection.d.toFixed(3)} Å): its intensity may include the can.`;
}
