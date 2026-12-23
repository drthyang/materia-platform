/**
 * Assemble a full powder *structure* refinement: the symmetry-reduced parameter
 * set (scale, background, cell, profile width, per-site ADP, and symmetry-adapted
 * atomic positions), the bindings that map each parameter back onto the model,
 * and a staged plan that unlocks them in the expert order.
 *
 * This is the piece that turns the powder path from "scale + width + cell" into
 * genuine Rietveld structure refinement: atomic coordinates are refined as
 * symmetry-adapted displacement modes (so special-position atoms stay on their
 * sites), and isotropic ADPs damp the high-angle intensities.
 */

import type { AtomSite, StructureModel } from "@/core/crystal/types";
import type { Vec3 } from "@/core/math/types";
import type { PowderPattern } from "@/core/diffraction/types";
import { LORENTZIAN_X_RANGE, LORENTZIAN_Y_RANGE } from "@/core/diffraction/instrument";
import type { LinearRestraint, ParameterBinding, ParameterKind, RefinementParameter } from "@/core/refinement/types";
import type { RefinementOptions } from "@/core/refinement/types";
import { refineStaged, type RefinementStage, type StagedRefinementResult } from "@/core/refinement/staged";
import { buildPowderProblem, type PowderProfile } from "@/core/workflow/powder";
import { independentCellParameters } from "@/core/crystal/cellConstraints";
import { allowedPositionShifts } from "@/core/crystal/siteConstraints";
import { allowedAnisotropicAdpModes } from "@/core/crystal/adpConstraints";
import { siteMultiplicity } from "@/core/crystal/symmetry";
import { sharedUGroups } from "@/core/crystal/riding";
import { quarticStrainInvariants } from "@/core/diffraction/anisoStrain";
import { correctionById, CORRECTION_KINDS, type CorrectionRequest } from "@/core/diffraction/corrections";
import { parseTie, remainderOf } from "@/core/refinement/constraints";
import { isSiteTotal } from "@/core/workflow/powderModelOptions";

export interface StructureRefinementOptions {
  /** Starting scale factor (seed with `optimalScale` for real data). Default 1. */
  readonly scale?: number;
  /** Number of Chebyshev background terms. Default 4; 0 disables background. */
  readonly backgroundTerms?: number;
  /** Starting peak FWHM in the pattern's x-unit. Default 0.1. Used only when
   *  `caglioti` is absent (single-width fallback). */
  readonly width?: number;
  /**
   * Caglioti Gaussian width coefficients (centidegrees², FWHM²: 8 ln 2 times
   * GSAS-II's variance coefficients) for an
   * angle-dependent FWHM² = U·tan²θ + V·tanθ + W. When given (e.g. seeded from a
   * `.instprm` file), U/V/W are refined as instrument parameters and the single
   * `width` is dropped. Only applies to a 2θ pattern.
   */
  readonly caglioti?: { readonly u: number; readonly v: number; readonly w: number };
  /**
   * Lorentzian size–strain coefficients (GSAS-II X,Y) for a Thompson–Cox–Hastings
   * pseudo-Voigt: Γ_L = X/cosθ + Y·tanθ, combined with the Gaussian Caglioti
   * width per peak. When given, X and Y are refined in the profile stage — the
   * peak-shape freedom real synchrotron/CW data needs. Only applies to a 2θ
   * pattern; requires a pseudo-Voigt profile.
   */
  readonly lorentzian?: { readonly x: number; readonly y: number };
  /**
   * Finger–Cox–Jephcoat axial-divergence asymmetry (S/L, H/L). When given, both
   * are refined in the profile stage — essential for the long low-angle tails of
   * high-resolution synchrotron data. Only applies to a 2θ pattern.
   */
  readonly axial?: { readonly sl: number; readonly hl: number };
  /**
   * Time-of-flight calibration + peak-shape seeds. When given (pattern is TOF),
   * the diffractometer constants (difC/difA/difB) are emitted as fixed
   * `tofCalibration` parameters that place the peaks, and the back-to-back-
   * exponential shape coefficients (α/β/σ) as refinable `tofProfile` parameters.
   * Mutually exclusive with `caglioti`/`lorentzian`/`axial` (those are 2θ-only).
   */
  readonly tof?: TofSeed;
  /** Starting zero-point shift in the pattern's x-unit (µs for TOF). Default 0. */
  readonly zero?: number;
  /** Refine the zero-point shift. Default true when `caglioti` or `tof` is set. */
  readonly refineZero?: boolean;
  /**
   * Refine the Caglioti U (tan²θ) term. Default false: over a narrow low-angle
   * range tan²θ is tiny, so U is nearly unconstrained and drifts to unphysical
   * values, trading off against W. Keep it fixed at the instrument value and let
   * V and W absorb sample broadening.
   */
  readonly refineU?: boolean;
  /**
   * Starting isotropic B for every site, in Å² — an explicit override. By
   * default each site's B parameter seeds from the site's own B_iso (like
   * occupancy/cell/position parameters), so a fixed B row reproduces the
   * loaded structure instead of silently rewriting it to a constant.
   */
  readonly startB?: number;
  /** Refine per-site isotropic ADP (B_iso). Default true. */
  readonly refineAdp?: boolean;
  /** Refine symmetry-adapted anisotropic ADP modes for Uani sites. Default follows `refineAdp`. */
  readonly refineAnisotropicAdp?: boolean;
  /** Refine symmetry-adapted atomic positions. Default true. */
  readonly refinePositions?: boolean;
  /** Refine site occupancies. Default false. */
  readonly refineOccupancy?: boolean;
  /**
   * Tie the atomic **position** of atoms sharing one crystallographic site
   * (identical fractional coordinates — a mixed/disordered site, e.g. several
   * 3d cations on one wolframite A site). One symmetry-adapted position mode is
   * emitted per shared site and bound to every member, so they move together and
   * never split. Default true — atoms literally at the same site must stay
   * coincident. Set false to refine each independently (rarely physical).
   */
  readonly tieSharedPositions?: boolean;
  /** As `tieSharedPositions`, for the isotropic/anisotropic **ADP**. Default true. */
  readonly tieSharedAdp?: boolean;
  /**
   * Add an automatic Σ(occupancy) restraint per shared site, holding the total
   * site occupancy at its starting value while the mixing ratio refines (so the
   * disordered fractions can vary without the whole site emptying or over-filling).
   * Only acts on sites with ≥2 members. Default true.
   */
  readonly restrainSharedOccupancy?: boolean;
  /**
   * Make the shared-site Σ(occupancy) restraint target **1** (a fully-occupied
   * mixed site) instead of the starting-model sum. Default false (keep the sum).
   */
  readonly constrainOccupancyToUnity?: boolean;
  /**
   * Hold each shared site's Σ(occupancy) by a hard tie instead of the soft
   * restraint: the last member's row follows the site's total minus the
   * others' (`sharedOccupancyTies`), held fixed, and no Σ restraint is added.
   * The PDF and powder pages' choice. Default false.
   */
  readonly tieSharedOccupancy?: boolean;
  /** With `tieSharedOccupancy`: each shared site's total by its key (first member's label); 1 where absent. */
  readonly occupancyTotals?: Readonly<Record<string, number>>;
  /**
   * Soft linear restraints on occupancies. Use coefficients to express total
   * occupancy, sublattice totals, or charge-balance terms. Targets default to
   * the starting model's weighted sum.
   */
  readonly occupancyRestraints?: readonly OccupancyRestraint[];
  /**
   * Hold the composition: each element on two or more sites keeps its total in
   * the cell (see {@link compositionRestraints}). Default false.
   */
  readonly holdComposition?: boolean;
  /** Max fractional shift of a positional mode from its start. Default 0.2. */
  readonly positionBound?: number;
  /**
   * March–Dollase preferred orientation on one axis (reciprocal-lattice hkl).
   * The ratio r (1 = random) is refined in the corrections stage. Only add this
   * when a systematic hkl-family intensity mismatch justifies it.
   */
  readonly preferredOrientation?: { readonly axis: readonly [number, number, number]; readonly ratio?: number };
  /**
   * Peak corrections to emit (the sample-geometry + intensity family owned by the
   * correction registry): "displacement" (Δ2θ=D·cosθ), "transparency"
   * (Δ2θ=T·sin2θ), "absorption" (Debye–Scherrer μR), "roughness" (Suortti SRA/SRB).
   * Each request enables one correction; `refine` (default true) frees it, and
   * `seeds` overrides the descriptor's default starting values (keyed by kind).
   * Only requests whose geometry matches the pattern are emitted. Adding a new
   * correction to the registry makes it requestable here with no change to this
   * type.
   */
  readonly corrections?: readonly CorrectionRequest[];
  /**
   * Emit Stephens (1999) anisotropic-microstrain S parameters — one per
   * symmetry-allowed quartic invariant of the space group. Seeded at 0 (no
   * anisotropic strain) and refined in the microstructure stage. Only meaningful
   * on a 2θ CW pattern. Off by default.
   */
  readonly stephensStrain?: boolean;
  /**
   * Emit uniaxial (spheroidal) anisotropic-size parameters about a unique
   * reciprocal-lattice axis: perpendicular/parallel Lorentzian coefficients,
   * seeded from the isotropic size (`lorentzian.x`) so it starts isotropic. Only
   * meaningful on a 2θ CW pattern. Off by default.
   */
  readonly uniaxialSize?: { readonly axis: readonly [number, number, number] };
  /**
   * Emit uniaxial anisotropic-microstrain parameters about a unique reciprocal
   * axis: equatorial/axial Lorentzian coefficients (GSAS-II "uniaxial" Mustrain),
   * seeded from the isotropic strain (`lorentzian.y`) so it starts isotropic. 2θ
   * CW only. Off by default.
   */
  readonly uniaxialStrain?: { readonly axis: readonly [number, number, number] };
  /**
   * Emit an isotropic microstrain (GSAS-II Mustrain) parameter for **TOF**, in
   * µstrain (×10⁻⁶), seeded at this value. It carries the ∝d² Gaussian strain
   * term (σ_T = difC·ε·d), so the redundant instrument `sig1` (σ₁²·d², the
   * same functional form) is **not** emitted when this is set — avoiding an exact
   * refinement degeneracy. TOF only; freed in the microstructure stage.
   */
  readonly mustrainIso?: number;
}

/**
 * Time-of-flight calibration + peak-shape seed values (GSAS-II convention).
 * difC is the primary diffractometer constant (from calibration, held fixed);
 * the α/β/σ coefficients drive the d-dependent back-to-back-exponential widths.
 */
export interface TofSeed {
  readonly difC: number;
  readonly difA?: number;
  readonly difB?: number;
  /** α = α₀ + α₁/d (rising edge, µs⁻¹). */
  readonly alpha0?: number;
  readonly alpha1?: number;
  /** β = β₀ + β₁/d⁴ + β_q/d² (falling tail, µs⁻¹ — GSAS-II beta-0/-1/-q). */
  readonly beta0?: number;
  readonly beta1?: number;
  readonly betaQ?: number;
  /**
   * σ² = σ₀ + σ₁·d² + σ₂·d⁴ + σ_q·d (Gaussian variance, µs² — GSAS-II
   * sig-0/-1/-2/-q). Individual terms may be negative in a real calibration
   * (e.g. POWGEN sig-0 ≈ −41, sig-1 ≈ −569); only the sum must stay positive.
   */
  readonly sig0?: number;
  readonly sig1?: number;
  readonly sig2?: number;
  readonly sigQ?: number;
  /**
   * The profile as the instrument file gives it. With it, the rows are the
   * file's: only the terms it carries, each of kind `tofFileProfile` (the
   * instrument's own value, which no stage frees), a term it does not carry
   * being absent from its program's function; and the sample's rows beside
   * them. Without it, the seeds above start the app's own refinable profile.
   */
  readonly file?: TofFileProfile;
}

/** A profile term an instrument file can give. */
export type TofFileTerm = "alpha0" | "alpha1" | "beta0" | "beta1" | "betaQ" | "sig0" | "sig1" | "sig2" | "sigQ" | "gamX" | "gamY" | "gamZ";

export interface TofFileProfile {
  /** The terms the file carries. */
  readonly terms: readonly TofFileTerm[];
  /** Lorentzian FWHM γ = gamX·d + gamY·d² + gamZ (µs; GSAS-II's X, Y, Z). */
  readonly gamX?: number;
  readonly gamY?: number;
  readonly gamZ?: number;
  /** The file's program, whose function evaluates the Lorentzian part. */
  readonly lorentzForm: "gsas" | "fullprof";
  /**
   * The sample's rows at the start: the Gaussian microstrain (×10⁻⁶); the
   * Lorentzian microstrain (×10⁻⁶) and size (µm) in GSAS-II's definitions,
   * each a row only when given.
   */
  readonly sample: { readonly gauss: number; readonly lorentz?: number; readonly size?: number };
}

/** A file's instrument rows: label, and limits wide enough for any real file (the function, not a coefficient, must stay positive: tofWidthsAt). */
const TOF_FILE_ROWS: readonly (readonly [TofFileTerm, string, number, number])[] = [
  ["alpha0", "α₀", -100, 1000],
  ["alpha1", "α₁", -1000, 1000],
  ["beta0", "β₀", -10, 100],
  ["beta1", "β₁", -1e8, 1e8],
  ["betaQ", "β_q", -1e8, 1e8],
  ["sig0", "σ₀²", -1e7, 1e7],
  ["sig1", "σ₁²", -1e7, 1e7],
  ["sig2", "σ₂²", -1e7, 1e7],
  ["sigQ", "σ_q²", -1e7, 1e7],
  ["gamX", "X (Lorentzian, ∝ d)", -1e4, 1e4],
  ["gamY", "Y (Lorentzian, ∝ d²)", -1e4, 1e4],
  ["gamZ", "Z (Lorentzian)", -1e4, 1e4],
];

export interface StructureRefinementSpec {
  readonly params: RefinementParameter[];
  readonly bindings: ParameterBinding[];
  readonly restraints: LinearRestraint[];
  /** Expert-order stages for `refineStaged` (cumulative). */
  readonly stages: RefinementStage[];
}

export interface OccupancyRestraint {
  readonly id?: string;
  readonly label?: string;
  readonly sites: readonly {
    readonly label: string;
    /** Defaults to the site's crystallographic multiplicity. */
    readonly coefficient?: number;
  }[];
  /** Defaults to the starting model's weighted occupancy sum. */
  readonly target?: number;
  /** Default 0.02 occupancy units after coefficients. */
  readonly sigma?: number;
}

/**
 * Emit the requested peak corrections' parameters + bindings from the registry.
 * Each request names a descriptor ("displacement", "transparency", "absorption",
 * "roughness"); the descriptor supplies the parameter ids/labels/bounds/seeds and
 * the geometry gate, so adding a correction never touches this function. `refine`
 * (default true) frees the params; `seeds` overrides the descriptor defaults by
 * kind.
 */
function emitCorrections(
  pattern: PowderPattern,
  requests: readonly CorrectionRequest[],
  params: RefinementParameter[],
  bindings: ParameterBinding[],
): void {
  for (const req of requests) {
    const desc = correctionById(req.id);
    if (!desc || !desc.appliesTo(pattern)) continue;
    const fixed = !(req.refine ?? true);
    for (const ps of desc.params) {
      const value = req.seeds?.[ps.kind] ?? ps.seed;
      params.push({
        id: ps.id, label: ps.label, kind: ps.kind, value, initialValue: value, fixed,
        ...(ps.min !== undefined ? { min: ps.min } : {}),
        ...(ps.max !== undefined ? { max: ps.max } : {}),
      });
      bindings.push({ parameterId: ps.id, kind: ps.kind, targetId: pattern.id });
    }
  }
}

/**
 * Build the parameter set, bindings, and staged plan for a powder structure
 * refinement of `structure` against `pattern`. All parameters start `fixed:
 * false`; the staged plan controls the unlock order, so a one-shot `refine` on
 * this set is also valid (it just frees everything at once).
 */
export function buildStructureRefinement(
  structure: StructureModel,
  pattern: PowderPattern,
  opts: StructureRefinementOptions = {},
): StructureRefinementSpec {
  const {
    scale = 1,
    backgroundTerms = 4,
    width = 0.1,
    caglioti,
    lorentzian,
    axial,
    tof,
    zero = 0,
    refineZero = caglioti !== undefined || tof !== undefined,
    refineU = false,
    startB,
    refineAdp = true,
    refineAnisotropicAdp = refineAdp,
    refinePositions = true,
    refineOccupancy = false,
    tieSharedPositions = true,
    tieSharedAdp = true,
    restrainSharedOccupancy = true,
    constrainOccupancyToUnity = false,
    tieSharedOccupancy = false,
    occupancyTotals = {},
    occupancyRestraints = [],
    holdComposition = false,
    positionBound = 0.2,
    preferredOrientation,
    corrections = [],
    stephensStrain = false,
    uniaxialSize,
    uniaxialStrain,
    mustrainIso,
  } = opts;

  const params: RefinementParameter[] = [];
  const bindings: ParameterBinding[] = [];
  const restraints: LinearRestraint[] = [];

  // Scale.
  params.push({ id: "scale", label: "scale", kind: "scale", value: scale, initialValue: scale, min: 0, fixed: false });
  bindings.push({ parameterId: "scale", kind: "scale", targetId: pattern.id });

  // Chebyshev background.
  for (let k = 0; k < backgroundTerms; k++) {
    const id = `bkg${k}`;
    const v = k === 0 ? 1 : 0;
    params.push({ id, label: `bkg c${k}`, kind: "background", value: v, initialValue: v, fixed: false });
    bindings.push({ parameterId: id, kind: "background", targetId: pattern.id, targetKey: String(k) });
  }

  // Cell (symmetry-reduced): one parameter per independent lattice parameter.
  for (const spec of independentCellParameters(structure)) {
    params.push({ id: spec.id, label: spec.label, kind: spec.kind, value: spec.value, initialValue: spec.value, fixed: false });
    for (const target of spec.targets) {
      bindings.push({ parameterId: spec.id, kind: spec.kind, targetId: structure.id, targetKey: target });
    }
  }

  // Profile: an angle-dependent Caglioti width (instrument U,V,W) when seeded,
  // otherwise a single FWHM. U,V,W are refined as instrument parameters.
  if (caglioti) {
    const uvw: [string, "profileU" | "profileV" | "profileW", number, boolean][] = [
      ["profU", "profileU", caglioti.u, !refineU],
      ["profV", "profileV", caglioti.v, false],
      ["profW", "profileW", caglioti.w, false],
    ];
    for (const [id, kind, value, fixed] of uvw) {
      params.push({ id, label: id.replace("prof", "prof "), kind, value, initialValue: value, fixed });
      bindings.push({ parameterId: id, kind, targetId: pattern.id });
    }
  } else if (!tof) {
    params.push({ id: "width", label: "peak FWHM", kind: "peakWidth", value: width, initialValue: width, min: 1e-3, fixed: false });
    bindings.push({ parameterId: "width", kind: "peakWidth", targetId: pattern.id });
  }

  // Time-of-flight profile: fixed diffractometer constants (positions) plus the
  // refinable back-to-back-exponential α/β/σ coefficients (peak shape).
  if (tof) {
    const calib: [string, string, number][] = [
      ["difC", "difC", tof.difC],
      ["difA", "difA", tof.difA ?? 0],
      ["difB", "difB", tof.difB ?? 0],
    ];
    for (const [key, label, value] of calib) {
      // difC/difA/difB come from instrument calibration and are held fixed (they
      // correlate strongly with the cell); the cell + Zero absorb sample offsets.
      params.push({ id: `tof_${key}`, label: `TOF ${label}`, kind: "tofCalibration", value, initialValue: value, fixed: true });
      bindings.push({ parameterId: `tof_${key}`, kind: "tofCalibration", targetId: pattern.id, targetKey: key });
    }
    const prof: [string, string, number, number, number][] = tof.file ? [] : [
      // id, label, value, min, max
      ["alpha0", "α₀", tof.alpha0 ?? 0, 0, 10],
      ["alpha1", "α₁", tof.alpha1 ?? 1, 0, 200],
      ["beta0", "β₀", tof.beta0 ?? 0.03, 1e-4, 10],
      ["beta1", "β₁", tof.beta1 ?? 0, -1e8, 1e8],
      ["betaQ", "β_q", tof.betaQ ?? 0, -10, 10],
      ["sig0", "σ₀²", tof.sig0 ?? 0, -1e7, 1e7],
      // σ₁²·d² is the isotropic-strain variance. When an isotropic Mustrain is
      // emitted it carries that term (physical µstrain), so σ₁² is dropped here
      // to keep the two from being an exactly-degenerate free pair.
      ...(mustrainIso === undefined ? [["sig1", "σ₁²", tof.sig1 ?? 200, -1e7, 1e7]] as [string, string, number, number, number][] : []),
      ["sig2", "σ₂²", tof.sig2 ?? 0, -1e7, 1e7],
      ["sigQ", "σ_q²", tof.sigQ ?? 0, -1e7, 1e7],
    ];
    for (const [key, label, value, min, max] of prof) {
      params.push({ id: `tof_${key}`, label: `TOF ${label}`, kind: "tofProfile", value, initialValue: value, min, max, fixed: false });
      bindings.push({ parameterId: `tof_${key}`, kind: "tofProfile", targetId: pattern.id, targetKey: key });
    }
    if (tof.file) {
      const file = tof.file;
      const given = new Set(file.terms);
      for (const [key, label, min, max] of TOF_FILE_ROWS) {
        if (!given.has(key)) continue;
        const value = (key === "gamX" ? file.gamX : key === "gamY" ? file.gamY : key === "gamZ" ? file.gamZ : tof[key]) ?? 0;
        params.push({ id: `tof_${key}`, label: `TOF ${label}`, kind: "tofFileProfile", value, initialValue: value, min, max, fixed: false });
        bindings.push({ parameterId: `tof_${key}`, kind: "tofFileProfile", targetId: pattern.id, targetKey: key, tofLorentzForm: file.lorentzForm });
      }
      // The sample's share of the peak shape, added to the instrument's terms.
      const sample: [string, "tofSampleGauss" | "tofSampleLorentz" | "tofSampleSize", string, number | undefined, number, number][] = [
        ["tofSampleGauss", "tofSampleGauss", "mustrain, Gaussian (×10⁻⁶)", file.sample.gauss, 0, 1e5],
        ["tofSampleLorentz", "tofSampleLorentz", "mustrain, Lorentzian (×10⁻⁶)", file.sample.lorentz, 0, 1e5],
        ["tofSampleSize", "tofSampleSize", "size (µm)", file.sample.size, 1e-3, 1e3],
      ];
      for (const [id, kind, label, value, min, max] of sample) {
        if (value === undefined) continue;
        // The Gaussian microstrain widens every peak in proportion to d, exactly as σ₁² does: its variance is
        // (difC·ε)²·d². It is not a row to free with the rest, and the page never has the two free together
        // (powderPage.withFixed).
        params.push({ id, label, kind, value, initialValue: value, min, max, fixed: kind === "tofSampleGauss" });
        bindings.push({ parameterId: id, kind, targetId: pattern.id, tofLorentzForm: file.lorentzForm });
      }
    }
  }

  // Lorentzian size–strain (TCH pseudo-Voigt): X (size, 1/cosθ) ≥ 0; Y (strain,
  // tanθ) may be negative. Refined in the profile stage; combined with the
  // Gaussian per peak via the Thompson–Cox–Hastings mixing.
  if (lorentzian) {
    // These are the *sample* Lorentzian terms: X = crystallite size (Scherrer,
    // 1/cosθ), Y = isotropic microstrain (Mustrain, tanθ). Labelled and grouped
    // as microstructure (like GSAS-II's Size/Mustrain sample parameters), not as
    // instrument profile — the instrument's contribution is the U/V/W resolution.
    const xy: [string, "profileX" | "profileY", string, number, readonly [number, number]][] = [
      ["profX", "profileX", "size (Lorentzian X)", lorentzian.x, LORENTZIAN_X_RANGE],
      ["profY", "profileY", "mustrain (Lorentzian Y)", lorentzian.y, LORENTZIAN_Y_RANGE],
    ];
    for (const [id, kind, label, value, [min, max]] of xy) {
      params.push({ id, label, kind, value, initialValue: value, min, max, fixed: false });
      bindings.push({ parameterId: id, kind, targetId: pattern.id });
    }
  }

  // Finger–Cox–Jephcoat axial-divergence asymmetry (S/L, H/L), both refined.
  if (axial) {
    const shl: [string, "asymSL" | "asymHL", number][] = [
      ["asymSL", "asymSL", axial.sl],
      ["asymHL", "asymHL", axial.hl],
    ];
    for (const [id, kind, value] of shl) {
      params.push({ id, label: id === "asymSL" ? "S/L" : "H/L", kind, value, initialValue: value, min: 0, max: 0.2, fixed: false });
      bindings.push({ parameterId: id, kind, targetId: pattern.id });
    }
  }

  // Zero-point shift (instrument). Degrees for 2θ (±0.5°); µs for TOF (±50 µs).
  if (refineZero) {
    const zBound = tof ? 50 : 0.5;
    params.push({ id: "zero", label: "zero shift", kind: "zeroShift", value: zero, initialValue: zero, min: -zBound, max: zBound, fixed: false });
    bindings.push({ parameterId: "zero", kind: "zeroShift", targetId: pattern.id });
  }

  // Peak corrections (sample-geometry displacement/transparency, Debye–Scherrer
  // absorption, Suortti roughness) — emitted from the registry. Each request's
  // descriptor supplies the parameter ids, labels, bounds, seeds and geometry
  // gate, so this stays one loop no matter how many corrections exist.
  emitCorrections(pattern, corrections, params, bindings);

  // Riding hydrogens (crystal/riding.ts) follow their parents and carry no B, U
  // or position row of their own, as on the single-crystal page (the owner's
  // decision, 2026-12-22): a hydrogen whose position refines ("free") keeps its
  // position rows; hydrogens that share one refined U_iso have one B row.
  const riding = new Set(structure.riding?.map((r) => r.site) ?? []);
  const placed = new Set(structure.riding?.filter((r) => r.geometry !== "free").map((r) => r.site) ?? []);
  const adpSites = structure.sites.filter((s) => !riding.has(s.label));
  const positionSites = structure.sites.filter((s) => !placed.has(s.label));

  // Per-site ADP. Isotropic sites refine B_iso; anisotropic sites refine the
  // symmetry-adapted U tensor modes allowed by site symmetry.
  if (refineAdp) {
    for (const g of siteGroups(adpSites, tieSharedAdp)) {
      if (g.rep.adp.kind !== "isotropic") continue;
      const id = `B_${g.key}`;
      const b0 = startB ?? g.rep.adp.bIso;
      params.push({ id, label: `${groupLabel(g)} B`, kind: "bIso", value: b0, initialValue: b0, min: 0, max: 10, fixed: false });
      for (const m of g.members) {
        if (m.adp.kind === "isotropic") bindings.push({ parameterId: id, kind: "bIso", targetId: structure.id, targetKey: m.label });
      }
    }
  }
  // Hydrogens whose U_iso refines in common (SHELXL's free variable on the U
  // column): one B for each group, over its isotropic members (an anisotropic
  // one rides on its parent: applyRiding), starting at their mean.
  if (refineAdp) {
    for (const group of sharedBGroups(structure)) {
      const b0 = startB ?? group.iso.reduce((t, x) => t + x.b, 0) / group.iso.length;
      params.push({ id: group.id, label: group.label, kind: "bIso", value: b0, initialValue: b0, min: 0, max: 20, fixed: false });
      for (const { label } of group.iso) bindings.push({ parameterId: group.id, kind: "bIso", targetId: structure.id, targetKey: label });
    }
  }
  if (refineAnisotropicAdp) {
    for (const g of siteGroups(adpSites, tieSharedAdp)) {
      if (g.rep.adp.kind !== "anisotropic") continue;
      const allowed = allowedAnisotropicAdpModes(structure.spaceGroup.operations, g.rep.position, g.rep.adp.uAniso, structure.cell);
      allowed.modes.forEach((mode, i) => {
        const id = `U_${g.key}_${i}`;
        const abs = Math.abs(mode.coefficient);
        const span = Math.max(0.02, abs * 4);
        params.push({
          id,
          label: `${groupLabel(g)} ${mode.label}`,
          kind: "uAniso",
          value: mode.coefficient,
          initialValue: mode.coefficient,
          min: mode.diagonal ? 0 : mode.coefficient - span,
          max: mode.diagonal ? Math.max(0.2, mode.coefficient + span) : mode.coefficient + span,
          fixed: false,
        });
        for (const m of g.members) {
          if (m.adp.kind === "anisotropic") bindings.push({ parameterId: id, kind: "uAniso", targetId: structure.id, targetKey: m.label, uBasis: mode.basis });
        }
      });
    }
  }

  // Symmetry-adapted atomic positions. A parameter per free displacement mode,
  // starting at 0 (no shift from the model position). Fully fixed sites (e.g.
  // the origin) emit nothing.
  if (refinePositions) {
    for (const g of siteGroups(positionSites, tieSharedPositions)) {
      const { basis } = allowedPositionShifts(structure.spaceGroup.operations, g.rep.position);
      basis.forEach((axis, i) => {
        const id = `pos_${g.key}_${i}`;
        // Label by the direction the mode moves: "x"/"y"/"z" for a general site,
        // or the coupled combination for a special site (e.g. "x+y+z" at (x,x,x)).
        const label = `${groupLabel(g)} ${describePositionMode(axis)}`;
        params.push({ id, label, kind: "positionShift", value: 0, initialValue: 0, min: -positionBound, max: positionBound, fixed: false });
        for (const m of g.members) bindings.push({ parameterId: id, kind: "positionShift", targetId: structure.id, targetKey: m.label, axis });
      });
    }
  }

  // Occupancies (optional; off by default — correlates strongly with scale/ADP).
  if (refineOccupancy) {
    // A shared site's last occupancy follows its total minus the others', held (it never refines itself).
    const ties = new Map(tieSharedOccupancy ? sharedOccupancyTies(structure.sites, occupancyTotals).map((t) => [t.id, t] as const) : []);
    for (const site of structure.sites) {
      const id = `occ_${site.label}`;
      const tie = ties.get(id);
      params.push(tie
        ? { id, label: `${site.label} occ`, kind: "occupancy", value: tie.value, initialValue: tie.value, min: 0, max: 1, fixed: true, expression: tie.expression }
        : { id, label: `${site.label} occ`, kind: "occupancy", value: site.occupancy, initialValue: site.occupancy, min: 0, max: 1, fixed: false });
      bindings.push({ parameterId: id, kind: "occupancy", targetId: structure.id, targetKey: site.label });
    }
    restraints.push(...buildOccupancyRestraints(structure, occupancyRestraints));
    if (restrainSharedOccupancy && !tieSharedOccupancy) restraints.push(...sharedOccupancyRestraints(structure.sites, constrainOccupancyToUnity));
    if (holdComposition) restraints.push(...compositionRestraints(structure));
  }

  // Preferred orientation (March–Dollase) stays on its own path (it is baked into
  // the cached |F|²·m·Lp unit intensity, not a per-peak factor). Cylinder
  // absorption is a registry correction, emitted above via `emitCorrections`.
  if (preferredOrientation) {
    params.push({ id: "po", label: "MD ratio", kind: "poRatio", value: preferredOrientation.ratio ?? 1, initialValue: preferredOrientation.ratio ?? 1, min: 0.2, max: 5, fixed: false });
    bindings.push({ parameterId: "po", kind: "poRatio", targetId: pattern.id, axis: [...preferredOrientation.axis] });
  }

  // Anisotropic microstrain (Stephens): one S parameter per symmetry-allowed
  // quartic invariant, seeded at 0 (isotropic) and freed in the microstructure stage.
  if (stephensStrain) {
    const invariants = quarticStrainInvariants(structure.spaceGroup.operations);
    invariants.forEach((inv, i) => {
      params.push({ id: `stephens_${i}`, label: `strain ${inv.label}`, kind: "stephensStrain", value: 0, initialValue: 0, fixed: false });
      bindings.push({ parameterId: `stephens_${i}`, kind: "stephensStrain", targetId: pattern.id, targetKey: String(i) });
    });
  }

  // Uniaxial anisotropic size: perpendicular + parallel Lorentzian coefficients
  // about the given axis, seeded from the isotropic size so it starts isotropic.
  if (uniaxialSize) {
    const seed = lorentzian?.x ?? 1;
    params.push({ id: "sizePerp", label: "size X⊥", kind: "anisoSizePerp", value: seed, initialValue: seed, min: 0, max: 100, fixed: false });
    bindings.push({ parameterId: "sizePerp", kind: "anisoSizePerp", targetId: pattern.id });
    params.push({ id: "sizePar", label: "size X∥", kind: "anisoSizePar", value: seed, initialValue: seed, min: 0, max: 100, fixed: false });
    bindings.push({ parameterId: "sizePar", kind: "anisoSizePar", targetId: pattern.id, axis: [...uniaxialSize.axis] });
  }

  // Uniaxial anisotropic microstrain (GSAS-II "uniaxial" Mustrain): equatorial +
  // axial Lorentzian coefficients about the axis, seeded from the isotropic strain.
  if (uniaxialStrain) {
    const seed = lorentzian?.y ?? 0;
    params.push({ id: "mustrainPerp", label: "mustrain Y⊥", kind: "mustrainPerp", value: seed, initialValue: seed, min: 0, max: 200, fixed: false });
    bindings.push({ parameterId: "mustrainPerp", kind: "mustrainPerp", targetId: pattern.id });
    params.push({ id: "mustrainPar", label: "mustrain Y∥", kind: "mustrainPar", value: seed, initialValue: seed, min: 0, max: 200, fixed: false });
    bindings.push({ parameterId: "mustrainPar", kind: "mustrainPar", targetId: pattern.id, axis: [...uniaxialStrain.axis] });
  }

  // Isotropic microstrain (GSAS-II Mustrain) for TOF: a single µstrain (×10⁻⁶)
  // sample parameter carrying the ∝d² Gaussian strain term. Seeded from the
  // instrument resolution (so the initial peak widths are unchanged) and freed
  // in the microstructure stage; the readout deconvolutes the seed.
  if (mustrainIso !== undefined) {
    params.push({ id: "mustrainIso", label: "mustrain (×10⁻⁶)", kind: "mustrainIso", value: mustrainIso, initialValue: mustrainIso, min: 0, max: 1e5, fixed: false });
    bindings.push({ parameterId: "mustrainIso", kind: "mustrainIso", targetId: pattern.id });
  }

  return { params, bindings, restraints, stages: defaultStages() };
}

/**
 * Run a staged powder structure refinement end to end: build the powder problem
 * from the current parameters each stage, unlock in the expert order, and return
 * the converged parameters (with esds) plus per-stage results.
 */
export function refinePowderStructure(
  structure: StructureModel,
  pattern: PowderPattern,
  spec: StructureRefinementSpec,
  profile: PowderProfile = { shape: "gaussian" },
  options: Partial<RefinementOptions> = {},
): StagedRefinementResult {
  const buildProblem = (params: readonly RefinementParameter[]) =>
    buildPowderProblem(structure, pattern, params, spec.bindings, profile, spec.restraints);
  return refineStaged(spec.params, buildProblem, spec.stages, options);
}

function buildOccupancyRestraints(
  structure: StructureModel,
  specs: readonly OccupancyRestraint[],
): LinearRestraint[] {
  const byLabel = new Map(structure.sites.map((s) => [s.label, s]));
  return specs.map((spec, idx) => {
    const terms = spec.sites.map((siteSpec) => {
      const site = byLabel.get(siteSpec.label);
      if (!site) throw new Error(`Unknown occupancy restraint site: ${siteSpec.label}`);
      const coefficient = siteSpec.coefficient ?? site.multiplicity ?? siteMultiplicity(structure.spaceGroup.operations, site.position);
      return { parameterId: `occ_${site.label}`, coefficient };
    });
    const target = spec.target ?? terms.reduce((acc, term) => {
      const label = term.parameterId.slice("occ_".length);
      return acc + term.coefficient * (byLabel.get(label)?.occupancy ?? 0);
    }, 0);
    return {
      id: spec.id ?? `occ_restraint_${idx}`,
      label: spec.label ?? `occupancy restraint ${idx + 1}`,
      target,
      sigma: spec.sigma ?? 0.02,
      terms,
    };
  });
}

/** A set of atom sites treated as one crystallographic site for tying. */
interface SiteGroup {
  readonly key: string;
  readonly rep: AtomSite;
  readonly members: readonly AtomSite[];
}

/** True if two fractional positions coincide (periodic, per-component). */
function positionsCoincide(a: Vec3, b: Vec3, tol = 1e-3): boolean {
  for (let i = 0; i < 3; i++) {
    let d = Math.abs(a[i]! - b[i]!);
    d = Math.min(d, 1 - d); // wrap across the cell boundary
    if (d > tol) return false;
  }
  return true;
}

/**
 * Group atom sites that share a fractional position — a mixed/disordered
 * crystallographic site (e.g. several 3d cations on one wolframite A site).
 * With `tie = false` every site is its own group (independent parameters). The
 * group key is the first member's label, so ordered structures keep their
 * original parameter ids.
 */
export function siteGroups(sites: readonly AtomSite[], tie = true): SiteGroup[] {
  if (!tie) return sites.map((s) => ({ key: s.label, rep: s, members: [s] }));
  const groups: { key: string; rep: AtomSite; members: AtomSite[] }[] = [];
  for (const s of sites) {
    const g = groups.find((grp) => positionsCoincide(grp.rep.position, s.position));
    if (g) g.members.push(s);
    else groups.push({ key: s.label, rep: s, members: [s] });
  }
  return groups;
}

/** Parameter label for a group: "Co1" alone, or "Co1+5" for a shared site. */
function groupLabel(g: SiteGroup): string {
  return g.members.length > 1 ? `${g.rep.label}+${g.members.length - 1}` : g.rep.label;
}

/**
 * Automatic Σ(occupancy) restraint per shared site: holds the total site
 * occupancy so the disordered mixing ratio can refine without the site emptying
 * or over-filling. Coefficient 1 per member (fractional occupancies of one site
 * sum directly); only sites with ≥2 members get one.
 *
 * `toUnity` sets the target to exactly **1** (a fully-occupied mixed site — the
 * common physical case) instead of the starting-model sum.
 */
export function sharedOccupancyRestraints(sites: readonly AtomSite[], toUnity = false): LinearRestraint[] {
  const out: LinearRestraint[] = [];
  for (const g of siteGroups(sites, true)) {
    if (g.members.length < 2) continue;
    const startSum = g.members.reduce((acc, m) => acc + m.occupancy, 0);
    out.push({
      id: `occ_sum_${g.key}`,
      label: `Σ occ @ ${g.rep.label} site${toUnity ? " = 1" : ""}`,
      target: toUnity ? 1 : startSum,
      sigma: 0.01,
      terms: g.members.map((m) => ({ parameterId: `occ_${m.label}`, coefficient: 1 })),
    });
  }
  return out;
}

/**
 * The hard form of the shared-site Σ (the PDF and powder pages'): on each site
 * with ≥ 2 members the last member's occupancy follows the site's total minus
 * the others' (`remainderOf`: the complement for two, SHELXL's 21/−21), so the
 * site's occupancies sum to exactly that total and the others refine. The
 * totals are by the site's key (its first member's label, as `B_<key>` and
 * `pos_<key>_i`), 1 where none is set: a total below 1 leaves vacancies. Each
 * tied row's id, its expression and the value the tie gives at the starting
 * occupancies.
 */
export function sharedOccupancyTies(sites: readonly AtomSite[], totals: Readonly<Record<string, number>> = {}): { readonly id: string; readonly expression: string; readonly value: number }[] {
  const out: { id: string; expression: string; value: number }[] = [];
  for (const g of siteGroups(sites, true)) {
    if (g.members.length < 2) continue;
    const others = g.members.slice(0, -1);
    const total = totals[g.key] ?? 1;
    out.push({
      id: `occ_${g.members[g.members.length - 1]!.label}`,
      expression: remainderOf(others.map((m) => `occ_${m.label}`), total),
      value: total - others.reduce((acc, m) => acc + m.occupancy, 0),
    });
  }
  return out;
}

/** The sites shared by two or more atoms: each one's key (its first member's label, the key `sharedOccupancyTies` reads its total by) and its members' labels. */
export function sharedSites(sites: readonly AtomSite[]): { readonly key: string; readonly labels: readonly string[] }[] {
  return siteGroups(sites, true).filter((g) => g.members.length > 1).map((g) => ({ key: g.key, labels: g.members.map((m) => m.label) }));
}

/**
 * The shared sites' occupancy constraints, read off the rows: each occupancy
 * row that follows a total minus other occupancies (`sharedOccupancyTies`),
 * with the rows it follows and the total they sum to with it.
 */
export function siteSumConstraints(params: readonly RefinementParameter[]): { readonly follower: string; readonly leaders: readonly string[]; readonly total: number }[] {
  const kind = new Map(params.map((p) => [p.id, p.kind] as const));
  const out: { follower: string; leaders: string[]; total: number }[] = [];
  for (const p of params) {
    if (p.kind !== "occupancy" || !p.expression) continue;
    let tie: ReturnType<typeof parseTie>;
    try {
      tie = parseTie(p.expression);
    } catch {
      continue;
    }
    if (tie.kind === "norm" || tie.factor !== -1 || !isSiteTotal(tie.constant)) continue;
    const leaders = tie.kind === "linear" ? [tie.refId] : [...tie.refIds];
    if (leaders.every((id) => kind.get(id) === "occupancy")) out.push({ follower: p.id, leaders, total: tie.constant });
  }
  return out;
}

/** Below this past a bound a tied occupancy is round-off, not out of range. */
const RANGE_SLACK = 1e-9;

/**
 * Each shared site's last occupancy that has left [0, 1] (its total minus the
 * others' is negative, or above 1), in words: the tie never clamps it, so the
 * model holds a negative or overfull occupancy. Empty when every one is in range.
 */
export function siteSumRangeWarnings(params: readonly RefinementParameter[]): string[] {
  const value = new Map(params.map((p) => [p.id, p.value] as const));
  return siteSumConstraints(params).flatMap((c) => {
    const v = value.get(c.follower)!;
    if (v >= -RANGE_SLACK && v <= 1 + RANGE_SLACK) return [];
    return [`${c.follower} = ${v.toFixed(4)} is outside [0, 1]: it follows ${c.total} − (${c.leaders.join(" + ")}), and the others ${v < 0 ? `sum to more than the site's total ${c.total}` : "sum to less than 0"}. The tie does not clamp it: fix some of them, refine fewer, or check the model.`];
  });
}

/**
 * Hold the composition: each element on two or more sites keeps its total in
 * the cell, Σ multiplicity × occupancy over its sites, at the starting model's
 * value. Atoms can then exchange between sites (anti-site disorder, spinel
 * inversion) while the formula stays; with the shared-site Σ restraints, a
 * pair of mixed sites is left one exchange fraction. Each restraint's σ is 0.01
 * occupancy on its largest site, as stiff as the shared-site Σ.
 */
export function compositionRestraints(structure: StructureModel): LinearRestraint[] {
  const bySpecies = new Map<string, { site: AtomSite; multiplicity: number }[]>();
  for (const site of structure.sites) {
    const species = site.isotope !== undefined ? `${site.isotope}${site.element}` : site.element;
    const multiplicity = site.multiplicity ?? siteMultiplicity(structure.spaceGroup.operations, site.position);
    bySpecies.set(species, [...(bySpecies.get(species) ?? []), { site, multiplicity }]);
  }
  const out: LinearRestraint[] = [];
  for (const [species, members] of bySpecies) {
    if (members.length < 2) continue;
    const total = members.reduce((acc, m) => acc + m.multiplicity * m.site.occupancy, 0);
    out.push({
      id: `comp_${species}`,
      label: `Σ ${species} in cell = ${total.toFixed(2)}`,
      target: total,
      sigma: 0.01 * Math.max(...members.map((m) => m.multiplicity)),
      terms: members.map((m) => ({ parameterId: `occ_${m.site.label}`, coefficient: m.multiplicity })),
    });
  }
  return out;
}

/**
 * The occupancy restraints a structure's site ties ask for on the powder page:
 * with `composition`, the composition. A shared site's Σ is not one: its last
 * occupancy follows the site's total by a tie (`tieSharedOccupancy`).
 */
export function siteTieRestraints(structure: StructureModel, ties: { readonly composition?: boolean }): LinearRestraint[] {
  return [
    ...(ties.composition ? compositionRestraints(structure) : []),
  ];
}

/**
 * Human label for a positional displacement mode: which fractional coordinates
 * move and in what proportion. A general position gives pure "x"/"y"/"z"; a
 * special position gives the coupled combination the site symmetry allows, e.g.
 * "x+y+z" for a body-diagonal (x,x,x) site or "x+2y" for a (x,2x,z)-type site.
 */
export function describePositionMode(axis: readonly [number, number, number]): string {
  const names = ["x", "y", "z"];
  const nz = axis.map((c, i) => ({ c, i })).filter((o) => Math.abs(o.c) > 1e-6);
  if (nz.length === 0) return "·";
  const minAbs = Math.min(...nz.map((o) => Math.abs(o.c)));
  return nz
    .map(({ c, i }, idx) => {
      const k = Math.round((c / minAbs) * 100) / 100;
      const mag = Math.abs(k);
      const coeff = Math.abs(mag - 1) < 1e-6 ? "" : Number.isInteger(mag) ? String(mag) : mag.toFixed(2);
      const sign = k < 0 ? "−" : idx === 0 ? "" : "+";
      return `${sign}${coeff}${names[i]}`;
    })
    .join("");
}

const byKind = (...kinds: RefinementParameter["kind"][]): ((p: RefinementParameter) => boolean) => {
  const set = new Set(kinds);
  return (p) => set.has(p.kind);
};

/** One stage's name and the parameter kinds it unlocks — a serializable form of
 *  the stage plan (predicates are not structured-clone-safe for the worker). */
export interface StageKinds {
  readonly name: string;
  readonly kinds: readonly ParameterKind[];
}

/**
 * Expert unlock order. Cumulative: each stage adds its group to the free set and
 * co-refines with everything freed before it. Strong, near-linear parameters
 * (scale, background) go first so later gradients are trustworthy; correlated,
 * weakly-acting parameters (ADP, positions, occupancy) go last.
 */
export const DEFAULT_STAGE_KINDS: readonly StageKinds[] = [
  { name: "scale", kinds: ["scale"] },
  { name: "background", kinds: ["background"] },
  { name: "cell", kinds: ["cellLength", "cellAngle"] },
  // `mustrainIso` (isotropic TOF Mustrain) carries the instrument σ₁² term it
  // replaced — a ∝d² Gaussian width — so it must co-refine with the other TOF
  // width coefficients here, not be frozen until the microstructure stage. This
  // mirrors the CW isotropic Mustrain (profileY), which is also a "Microstructure"
  // parameter refined in this profile stage; only the *anisotropic* microstrain
  // (Stephens / uniaxial Y⊥,Y∥) belongs to the later microstructure stage.
  // Where the instrument file gives the TOF profile its rows are `tofFileProfile`,
  // which no stage frees: the sample's two Lorentzian terms take the stage instead
  // (the sample's Gaussian microstrain, `tofSampleGauss`, is freed by hand).
  { name: "profile", kinds: ["peakWidth", "profileU", "profileV", "profileW", "profileX", "profileY", "asymSL", "asymHL", "zeroShift", "tofCalibration", "tofProfile", "mustrainIso", "tofSampleLorentz", "tofSampleSize"] },
  { name: "ADP", kinds: ["bIso", "uAniso"] },
  { name: "positions", kinds: ["positionShift"] },
  { name: "occupancy", kinds: ["occupancy"] },
  { name: "microstructure", kinds: ["stephensStrain", "anisoSizePerp", "anisoSizePar", "mustrainPerp", "mustrainPar"] },
  { name: "corrections", kinds: ["poRatio", ...CORRECTION_KINDS] },
];

/** Reconstruct predicate stages from the serializable kind-group plan. */
export function stagesFromKindGroups(groups: readonly StageKinds[]): RefinementStage[] {
  return groups.map((g) => ({ name: g.name, select: byKind(...g.kinds) }));
}

function defaultStages(): RefinementStage[] {
  return stagesFromKindGroups(DEFAULT_STAGE_KINDS);
}

/**
 * The groups of riding hydrogens that share one refined U_iso (SHELXL's free
 * variable on the U column), each with its row's id and label: its isotropic
 * members (with their B), the row bound to them; an anisotropic member rides on
 * its parent (applyRiding) and the label says so ("H1B…H1C shared B (2 H; H1A,
 * anisotropic, rides on C1)"). A group with no isotropic member has no row.
 */
export function sharedBGroups(structure: StructureModel): { readonly key: string; readonly id: string; readonly label: string; readonly iso: readonly { readonly label: string; readonly b: number }[] }[] {
  const rules = structure.riding ?? [];
  return [...sharedUGroups(rules)].flatMap(([key, labels]) => {
    const iso: { label: string; b: number }[] = [];
    const aniso: string[] = [];
    for (const label of labels) {
      const adp = structure.sites.find((site) => site.label === label)?.adp;
      if (adp?.kind === "isotropic") iso.push({ label, b: adp.bIso });
      else if (adp) aniso.push(`${label}, anisotropic, rides on ${rules.find((r) => r.site === label)?.parent ?? "its parent"}`);
    }
    if (iso.length === 0) return [];
    const names = `${iso[0]!.label}${iso.length > 1 ? `…${iso[iso.length - 1]!.label}` : ""}`;
    return [{ key, id: `B_shared_${key}`, label: `${names} shared B (${iso.length} H${aniso.length ? `; ${aniso.join("; ")}` : ""})`, iso }];
  });
}

