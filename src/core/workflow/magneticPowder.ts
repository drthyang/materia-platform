/**
 * Magnetic powder refinement (Phase 7): combine nuclear and magnetic Bragg
 * intensities into a single powder profile, keeping the two components
 * separable, and refine moments + scales against an observed pattern.
 *
 * Nuclear and magnetic peaks share the same CW/TOF placement (via powder.ts
 * `buildPeaks`/`placePeaks`) and one shared (GSAS-II) scale. Magnetic peaks are
 * satellites at G±k for a single commensurate k.
 *
 * The magnetic intensity of a line is the powder average: |F_M⊥|² summed over
 * every member of its family, each with its own q̂ (core/magnetic/
 * powderAverage.ts), so every domain of a magnetic group gives the same
 * pattern (THY-58).
 *
 * The satellites are peaks of the same crystallites as the nuclear ones, so
 * they take what the nuclear peaks take: the sample's preferred orientation
 * (each family member its own March–Dollase factor), the Lorentz factor or
 * none (`profile.lorentz`), and — placed with their indices — the
 * hkl-dependent widths (Stephens strain, uniaxial size and strain).
 */

import type { StructureModel } from "@/core/crystal/types";
import type { PowderPattern } from "@/core/diffraction/types";
import type { MagneticModel } from "@/core/magnetic/types";
import type { ParameterBinding, ParameterKind, RefinementParameter } from "@/core/refinement/types";
import type { RefinementProblem } from "@/core/refinement/engine";
import type { ProfilePeak, ProfileOptions } from "@/core/diffraction/profile";
import type { FitRange, PowderProfile } from "@/core/workflow/powder";
import { resolveTies } from "@/core/refinement/constraints";
import { applyParameters } from "@/core/workflow/apply";
import { withAtomMove } from "@/core/workflow/atomMove";
import { applyMagneticMoments } from "@/core/workflow/magnetic";
import { phaseBindingsFor, type PowderPhase } from "@/core/workflow/multiPhase";
import { buildPeaks, createPeakBuilder, createTofWidthGuard, magneticDRange, modelledFitRange, placePeaks, powderWeighting, startValues } from "@/core/workflow/powder";
import { satelliteIntensities } from "@/core/magnetic/powderAverage";
import { commensurateKText, heldK, movingPropagationRow, resolvePropagation, savedKOffModel } from "@/core/magnetic/refinableK";
import { lorentzPolarization } from "@/core/diffraction/intensity";
import { synthesizePattern } from "@/core/diffraction/profile";

export interface MagneticPowderComponents {
  readonly x: number[];
  readonly yObs: number[];
  readonly yNuclear: number[];
  readonly yMagnetic: number[];
  readonly yCalc: number[];
  readonly diff: number[];
}

interface Peaks {
  readonly nuclear: ProfilePeak[];
  readonly magnetic: ProfilePeak[];
}

/** Parameter kinds that change the magnetic satellite intensity list (moments
 *  and everything the nuclear geometry set contains — cell, positions, ADPs
 *  via the Debye–Waller factor, occupancies). The shared scale and the
 *  magneticScale ratio are hoisted out as pure multipliers. */
const MAGNETIC_GEOMETRY_KINDS = new Set<ParameterKind>([
  "cellLength", "cellAngle", "positionShift", "uAniso", "bIso", "occupancy", "poRatio",
  // Every row that moves an atom: a direct coordinate, and a riding group's torsion (its hydrogens).
  "atomX", "atomY", "atomZ", "ridingTorsion",
  "momentMode", "momentX", "momentY", "momentZ",
  // k moves every satellite: re-enumerate positions and |F_M⊥|².
  "propagationK",
]);

/** Kinds held in the first stage of a staged magnetic powder fit. */
const MAGNETIC_STAGE1_HOLD = new Set<ParameterKind>([
  "momentMode", "momentX", "momentY", "momentZ", "propagationK",
  "tofProfile", "mustrainIso", "peakWidth", "profileU", "profileV", "profileW", "profileX", "profileY",
  "tofFileProfile", "tofSampleGauss", "tofSampleLorentz", "tofSampleSize",
]);

/**
 * Stage 1 of a staged magnetic powder fit: scale + background only — the
 * moments, k, profile and microstructure are held. k in particular must not
 * move against a poor moment/scale start: it would chase intensity, not peak
 * positions.
 */
export function magneticStage1Parameters(params: readonly RefinementParameter[]): RefinementParameter[] {
  return params.map((p) => (MAGNETIC_STAGE1_HOLD.has(p.kind) ? { ...p, fixed: true } : { ...p }));
}

/** Binding kinds that drive the magnetic component. They always belong to the
 *  magnetic (primary) phase but target the derived `<structure.id>-mag` model
 *  id, so routing by `targetId` alone would drop them. */
const MAGNETIC_BINDING_KINDS = new Set<ParameterKind>([
  "momentMode", "momentX", "momentY", "momentZ", "magneticScale", "propagationK",
]);

/**
 * The bindings that act on the magnetic (primary) phase of a multi-phase
 * refinement: its own nuclear bindings plus the shared instrument rows (as
 * `phaseBindingsFor` routes them) plus every magnetic binding. Applying the
 * full multi-phase set unrouted would cross-apply the other phases' cells,
 * scale, and same-labelled atoms onto the primary — an impurity phase's cell
 * silently hijacking the magnetic model's indexing.
 */
export function magneticPhaseBindings(
  bindings: readonly ParameterBinding[],
  phaseId: string,
): ParameterBinding[] {
  const keep = new Set<ParameterBinding>(phaseBindingsFor(bindings, phaseId));
  return bindings.filter((b) => keep.has(b) || MAGNETIC_BINDING_KINDS.has(b.kind));
}

/**
 * Combined nuclear + magnetic peak builder with single-entry geometry caches
 * (see createPeakBuilder in workflow/powder.ts). The nuclear |F|² list is
 * reused whenever no nuclear-geometry parameter moved — including across every
 * MOMENT derivative column — and the magnetic |F_M⊥|² satellite list is reused
 * across every profile/scale/background/zero column. Exact by construction:
 * both lists cache at unit scale and multiply the current (shared × magnetic)
 * scale on retrieval, with the source multiplication ordered to match.
 */
function createCombinedPeakBuilder(
  structure: StructureModel,
  magnetic: MagneticModel,
  pattern: PowderPattern,
  bindings: readonly ParameterBinding[],
  applyLorentz = true,
  fitRange?: FitRange,
): (values: Readonly<Record<string, number>>) => Peaks {
  // The nuclear list follows the fit window (reflectionRange); the satellites keep their own range (magneticDRange).
  const nuclearFor = createPeakBuilder(pattern, bindings, applyLorentz, fitRange);
  const magGeomIds = [...new Set(bindings.filter((b) => MAGNETIC_GEOMETRY_KINDS.has(b.kind)).map((b) => b.parameterId))];
  const magScaleBinding = bindings.find((b) => b.kind === "magneticScale");
  let lastKey: string | null = null;
  let unitMagIntensities: MagneticLineIntensity[] = [];

  return (values) => {
    const applied = applyParameters(structure, bindings, values);

    // Nuclear peaks: reuse the full CW/TOF placement (Caglioti/TCH/FCJ 2θ width
    // or the TOF back-to-back-exponential shape), so magnetic data of either
    // kind fits.
    const nuclear = nuclearFor(applied, values);

    // Shared (GSAS-II) scale: the nuclear histogram scale multiplies the
    // magnetic intensity too. An optional `magneticScale` binding is a
    // dimensionless ratio on top (default 1 = fully shared). No explicit
    // V_mag/V_nuc factor is needed: the propagation-vector (k) formalism keeps
    // moments on the nuclear cell.
    const magFactor = magScaleBinding ? values[magScaleBinding.parameterId] ?? 1 : 1;
    const magScale = applied.scale * magFactor;

    const { dMin, dMax } = magneticDRange(pattern, applied);
    let key = `${dMin}|${dMax}`;
    for (const id of magGeomIds) key += `|${values[id]}`;
    if (key !== lastKey) {
      const appliedMag = applyMagneticMoments(magnetic, bindings, values, applied.model.cell);
      unitMagIntensities = unitMagneticIntensities(applied, appliedMag, pattern, applyLorentz);
      lastKey = key;
    }
    const magIntensities = magScale === 1
      ? unitMagIntensities
      : unitMagIntensities.map((q) => ({ ...q, intensity: q.intensity * magScale }));
    const magneticPeaks = placePeaks(pattern, applied, magIntensities);
    return { nuclear, magnetic: magneticPeaks };
  };
}

/**
 * Unit-scale magnetic satellite intensities at G ± k (single k), including the
 * pure (000)±k satellite and nuclear-extinct parents — see the shared
 * enumerator (core/magnetic/satellites) for the positions. Each line's
 * intensity is |F_M⊥|² summed over its family's members (the powder average,
 * core/magnetic/powderAverage.ts); |F_M|² evaluated at the non-integer
 * satellite indices carries the k-phase, and decides what is absent.
 *
 *   I_mag(line) = Lp(d) · Σ_{Q ∈ family} P_MD(α_Q) · |F_M⊥(Q)|²
 *
 * Symbols → code: Lp `lp` (`lorentzPolarization`, or 1 when the pattern is
 * already Lorentz-corrected: `applyLorentz` false, as for the nuclear peaks);
 * P_MD the March–Dollase factor of the sample's texture `applied.po`, per
 * member; the sum `s.squared` (fm²). Each line keeps its satellite index
 * (h, k, l, not integers), which `placePeaks` reads for the hkl-dependent
 * widths.
 */
interface MagneticLineIntensity {
  readonly d: number;
  readonly intensity: number;
  readonly h: number;
  readonly k: number;
  readonly l: number;
}

function unitMagneticIntensities(
  applied: ReturnType<typeof applyParameters>,
  appliedMag: MagneticModel,
  pattern: PowderPattern,
  applyLorentz = true,
): MagneticLineIntensity[] {
  const { dMin, dMax } = magneticDRange(pattern, applied);
  return satelliteIntensities(applied.model, appliedMag, dMin, dMax, applied.po)
    .map((s) => {
      const lp = applyLorentz ? lorentzPolarization(pattern.radiation, s.d) : 1;
      return { d: s.d, intensity: lp * s.squared, h: s.h, k: s.k, l: s.l };
    });
}

/**
 * Just the magnetic satellite component of the pattern (no background, no
 * nuclear synthesis) — for display paths that overlay it on separately
 * computed nuclear curves (e.g. the multi-phase plot), where the full
 * `magneticPowderComponents` would redo all the nuclear work. `extraPhases`
 * only decides binding routing: with impurity phases present, the primary must
 * see only its own + shared + magnetic bindings.
 */
export function magneticComponentCurve(
  structure: StructureModel,
  magnetic: MagneticModel,
  pattern: PowderPattern,
  parameters: readonly RefinementParameter[],
  bindings: readonly ParameterBinding[],
  profile: PowderProfile = { shape: "gaussian" },
  extraPhases: readonly PowderPhase[] = [],
): number[] {
  const values: Record<string, number> = {};
  for (const p of parameters) values[p.id] = p.value;
  const resolved = resolveTies(parameters, values);
  const primaryBindings = extraPhases.length > 0 ? magneticPhaseBindings(bindings, structure.id) : bindings;
  const applied = applyParameters(structure, primaryBindings, resolved);
  const appliedMag = applyMagneticMoments(magnetic, primaryBindings, resolved, applied.model.cell);
  const magScaleBinding = primaryBindings.find((b) => b.kind === "magneticScale");
  const magFactor = magScaleBinding ? resolved[magScaleBinding.parameterId] ?? 1 : 1;
  const magScale = applied.scale * magFactor;
  const intensities = unitMagneticIntensities(applied, appliedMag, pattern, profile.lorentz ?? true)
    .map((q) => ({ ...q, intensity: q.intensity * magScale }));
  const peaks = placePeaks(pattern, applied, intensities);
  const xValues = pattern.points.map((p) => p.x);
  return Array.from(synthesizePattern(xValues, peaks, {
    shape: profile.shape,
    ...(profile.eta !== undefined ? { eta: profile.eta } : {}),
  }));
}

function buildCombinedPeaks(
  structure: StructureModel,
  magnetic: MagneticModel,
  pattern: PowderPattern,
  values: Readonly<Record<string, number>>,
  bindings: readonly ParameterBinding[],
  applyLorentz = true,
): Peaks {
  return createCombinedPeakBuilder(structure, magnetic, pattern, bindings, applyLorentz)(values);
}

export function buildMagneticPowderProblem(
  structure: StructureModel,
  magnetic: MagneticModel,
  pattern: PowderPattern,
  parameters: readonly RefinementParameter[],
  bindings: readonly ParameterBinding[],
  profile: PowderProfile = { shape: "gaussian" },
  fitRange?: FitRange,
  extraPhases: readonly PowderPhase[] = [],
): RefinementProblem {
  // A commensurate k is held, never refined (the owner's decision, 2026-12-22): a k row the fit would move is refused by name.
  // The model's k decides (a saved row off its fraction is refused until restored: savedKOffModel); else the k the rows give.
  const moving = movingPropagationRow(parameters, bindings);
  const k = magnetic.propagation[0];
  const held = moving && k ? commensurateKText(heldK(magnetic, parameters, bindings) ?? k) ?? commensurateKText(resolvePropagation(k, bindings, resolveTies(parameters, startValues(parameters))) ?? k) : null;
  if (moving && held) {
    const off = savedKOffModel(magnetic, parameters, bindings);
    const restore = off ? ` ${off.line} ${off.label} first.` : "";
    throw new Error(moving.by === moving.row
      ? `${moving.row.label} is free, but ${held}. Hold it.${restore}`
      : `${moving.row.label} is tied to ${moving.by.label}, which is free, but ${held}. Hold ${moving.by.label} or remove the tie.${restore}`);
  }
  const xValues = pattern.points.map((p) => p.x);
  const observations = Float64Array.from(pattern.points.map((p) => p.yObs));
  // The pattern's points weighted as in the single-phase nuclear problem: none
  // on an excluded plateau or outside the fit range, so the nuclear + magnetic
  // co-refinement optimizes the points the page scores.
  // No point is fitted where a phase's nuclear list stops short of it (a validity limit, reflectionRange).
  const primary = extraPhases.length > 0 ? magneticPhaseBindings(bindings, structure.id) : bindings;
  const start = resolveTies(parameters, startValues(parameters));
  const startApplied = [applyParameters(structure, primary, start), ...extraPhases.map((phase) => applyParameters(phase.structure, phaseBindingsFor(bindings, phase.id), start))];
  const weighting = powderWeighting(pattern, modelledFitRange(pattern, startApplied, fitRange), profile);

  // Multi-phase: the magnetic (primary) phase sees only its own + shared +
  // magnetic bindings, and each extra phase contributes its nuclear peaks
  // through its own routed bindings — same per-phase caching as
  // buildMultiPhasePowderProblem, so an impurity phase's parameters can never
  // cross-apply onto the magnetic phase's model.
  const applyLorentz = profile.lorentz ?? true;
  const primaryBindings = extraPhases.length > 0 ? magneticPhaseBindings(bindings, structure.id) : bindings;
  const combinedFor = createCombinedPeakBuilder(structure, magnetic, pattern, primaryBindings, applyLorentz, fitRange);
  const extraBuilders = extraPhases.map((phase) => {
    const phaseBindings = phaseBindingsFor(bindings, phase.id);
    return { phase, phaseBindings, peaksFor: createPeakBuilder(pattern, phaseBindings, applyLorentz, fitRange) };
  });

  const widthGuard = createTofWidthGuard(pattern, parameters, primaryBindings, (v) => applyParameters(structure, primaryBindings, resolveTies(parameters, v)));

  const calculate = (values: Readonly<Record<string, number>>): Float64Array => {
    const resolved = resolveTies(parameters, values);
    const applied = applyParameters(structure, primaryBindings, resolved);
    widthGuard(applied);
    const { nuclear, magnetic: magPeaks } = combinedFor(resolved);
    const allPeaks: ProfilePeak[] = [...nuclear, ...magPeaks];
    for (const b of extraBuilders) {
      const appliedExtra = applyParameters(b.phase.structure, b.phaseBindings, resolved);
      for (const p of b.peaksFor(appliedExtra, resolved)) allPeaks.push(p);
    }
    const opts: ProfileOptions = {
      shape: profile.shape,
      ...(profile.eta !== undefined ? { eta: profile.eta } : {}),
      ...(applied.background.length ? { background: applied.background } : {}),
      ...(profile.backgroundType !== undefined ? { backgroundType: profile.backgroundType } : {}),
    };
    return synthesizePattern(xValues, allPeaks, opts);
  };
  return {
    parameters, observations, ...weighting, calculate,
    ...withAtomMove([{ structure, bindings: primary }, ...extraPhases.map((phase) => ({ structure: phase.structure, bindings: phaseBindingsFor(bindings, phase.id) }))], parameters),
  };
}

/** Observed / nuclear / magnetic / total / difference curves for the current model. */
export function magneticPowderComponents(
  structure: StructureModel,
  magnetic: MagneticModel,
  pattern: PowderPattern,
  parameters: readonly RefinementParameter[],
  bindings: readonly ParameterBinding[],
  profile: PowderProfile = { shape: "gaussian" },
  extraPhases: readonly PowderPhase[] = [],
): MagneticPowderComponents {
  const values: Record<string, number> = {};
  for (const p of parameters) values[p.id] = p.value;
  const resolved = resolveTies(parameters, values);
  const xValues = pattern.points.map((p) => p.x);
  // The profile buildMagneticPowderProblem fits — η, the Lorentz factor on
  // every phase, the background basis — so yCalc is the pattern it fitted.
  const applyLorentz = profile.lorentz ?? true;
  const primaryBindings = extraPhases.length > 0 ? magneticPhaseBindings(bindings, structure.id) : bindings;
  const applied = applyParameters(structure, primaryBindings, resolved);
  const { nuclear, magnetic: magPeaks } = buildCombinedPeaks(structure, magnetic, pattern, resolved, primaryBindings, applyLorentz);
  const nuclearPeaks: ProfilePeak[] = [...nuclear];
  for (const phase of extraPhases) {
    const appliedExtra = applyParameters(phase.structure, phaseBindingsFor(bindings, phase.id), resolved);
    for (const p of buildPeaks(pattern, appliedExtra, applyLorentz)) nuclearPeaks.push(p);
  }
  const peakOpts: ProfileOptions = {
    shape: profile.shape,
    ...(profile.eta !== undefined ? { eta: profile.eta } : {}),
  };
  const bkgOpts: ProfileOptions = {
    ...peakOpts,
    ...(applied.background.length ? { background: applied.background } : {}),
    ...(profile.backgroundType !== undefined ? { backgroundType: profile.backgroundType } : {}),
  };
  const yNuclear = Array.from(synthesizePattern(xValues, nuclearPeaks, bkgOpts));
  const yMagnetic = Array.from(synthesizePattern(xValues, magPeaks, peakOpts));
  const yObs = pattern.points.map((p) => p.yObs);
  const yCalc = yNuclear.map((n, i) => n + (yMagnetic[i] ?? 0));
  return {
    x: [...xValues],
    yObs,
    yNuclear,
    yMagnetic,
    yCalc,
    diff: yObs.map((o, i) => o - (yCalc[i] ?? 0)),
  };
}
