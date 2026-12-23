/**
 * Magnetic single-crystal refinement workflow (Phases 6): combine nuclear and
 * magnetic Bragg intensities, keep the two contributions separately visible, and
 * refine magnetic moment components and scales.
 *
 * For unpolarized neutrons the nuclear–magnetic interference term vanishes, and
 * both parts are one measurement, on one scale:
 *
 *   I(h) = k·k_b · Σ_m w_m · ( y_m·|F_N(R_m·h)|² + |F_M⊥(R_m·h)|² )
 *
 * The nuclear part is the nuclear-only fit's own (singleCrystalRefinement.ts):
 * the refined positions, ADPs and occupancies, the batch scale k_b, the twin
 * domains at their fractions w_m, the extinction y_m; so are the weights and
 * the restraints. The magnetic part takes the same refined atoms, k, k_b and
 * w_m, and no extinction. A `magneticScale` row takes the place of k on the
 * magnetic part: tied to the nuclear scale it changes nothing, free it is a
 * relative weight. Without one the magnetic part is on the nuclear scale.
 *
 * Symbols → code (`magneticTotal`): k `applied.scale`; k_b `batch[i]`; w_m
 * `fractions[m]`; R_m·h `domains[m].at`; |F_M⊥|² `fm(…).squared` (fm²).
 */

import type { StructureModel, UnitCell } from "@/core/crystal/types";
import { momentAlongAxes } from "@/core/magnetic/moment";
import type { SingleCrystalDataset } from "@/core/diffraction/types";
import { momentBindingKey, type MagneticModel, type MagneticMoment } from "@/core/magnetic/types";
import type { Vec3 } from "@/core/math/types";
import type { ParameterBinding, RefinementOptions, RefinementParameter, RefinementResult } from "@/core/refinement/types";
import type { RefinementProblem } from "@/core/refinement/engine";
import { isSatelliteIndex } from "@/core/diffraction/satellites";
import { magneticStructureFactorEvaluator } from "@/core/magnetic/structureFactor";
import { movingPropagationRow, resolvePropagation } from "@/core/magnetic/refinableK";
import { buildSingleCrystalRefinementProblem, domainIndices, nuclearIntensities, optimalScale, refineReweighted, scatters, singleCrystalRefinementComparison, withFitWeights, type ScIntensityState, type SingleCrystalRefinementComparison } from "@/core/workflow/singleCrystalRefinement";

/**
 * Apply moment-mode / momentX/Y/Z parameter values onto a magnetic model's
 * moments. A `momentMode` binding with `momentPart: "sin"` drives the site's
 * sine (quadrature) amplitude — the imaginary part of its Fourier coefficient
 * for a two-arm propagation vector — instead of the cosine amplitude.
 *
 * `propagationK` bindings write the refined propagation vector (absolute
 * components, so re-applying onto an already-refined model is idempotent);
 * every consumer that applies moments through here sees the refined k.
 */
export function applyMagneticMoments(
  magnetic: MagneticModel,
  bindings: readonly ParameterBinding[],
  values: Readonly<Record<string, number>>,
  cell?: UnitCell,
): MagneticModel {
  const moments: MagneticMoment[] = magnetic.moments.map((m) => ({
    ...m,
    components: [...m.components] as Vec3,
    ...(m.sinComponents ? { sinComponents: [...m.sinComponents] as Vec3 } : {}),
  }));
  // Keyed by the binding key (site label + split-orbit suffix): a magnetic
  // subgroup that splits a site's crystallographic orbit yields several moment
  // entries per site label, each addressed independently.
  const byKey = new Map(moments.map((m) => [momentBindingKey(m), m]));

  // Symmetry-mode bindings define the moment fully, so zero any driven site
  // first, then accumulate the bound modes. The cosine and sine parts are
  // zeroed independently: a model with only cosine bindings keeps a stored
  // sine amplitude untouched (and vice versa).
  const drivenCos = new Set<string>();
  const drivenSin = new Set<string>();
  for (const b of bindings) {
    if (b.kind !== "momentMode" || !b.targetKey) continue;
    (b.momentPart === "sin" ? drivenSin : drivenCos).add(b.targetKey);
  }
  // A mode row is along the crystal axes. A moment given in Cartesian components that the rows drive is taken along the axes: with the
  // cell (the cell of the structure at these values), exactly, every part of it, so a part no row drives is the same vector; without
  // one, where the rows drive every part it has, it is rebuilt along the axes and said so; otherwise it cannot be read, and is refused.
  for (const key of new Set([...drivenCos, ...drivenSin])) {
    const m = byKey.get(key);
    if (!m || m.frame !== "cartesian") continue;
    if (cell) {
      Object.assign(m, { frame: "crystallographic" }, momentAlongAxes(cell, m));
      continue;
    }
    const kept = !drivenCos.has(key) ? m.components : !drivenSin.has(key) ? m.sinComponents : undefined;
    if (kept?.some((c) => c !== 0)) throw new Error(`The moment of ${key} is in Cartesian components, and the magnetic modes, along the crystal axes, drive only part of it: give the moments along the crystal axes.`);
    (m as { frame: MagneticMoment["frame"] }).frame = "crystallographic";
  }
  for (const key of drivenCos) {
    const m = byKey.get(key);
    if (m) (m.components as [number, number, number]) = [0, 0, 0];
  }
  for (const key of drivenSin) {
    const m = byKey.get(key);
    if (m) (m as { sinComponents?: Vec3 }).sinComponents = [0, 0, 0];
  }

  for (const binding of bindings) {
    const v = values[binding.parameterId];
    if (v === undefined || !binding.targetKey) continue;
    const moment = byKey.get(binding.targetKey);
    if (!moment) continue;
    if (binding.kind === "momentMode" && binding.momentBasis) {
      const target = binding.momentPart === "sin"
        ? ((moment as { sinComponents?: Vec3 }).sinComponents ??= [0, 0, 0])
        : moment.components;
      const c = target as [number, number, number];
      c[0] += v * binding.momentBasis[0]!;
      c[1] += v * binding.momentBasis[1]!;
      c[2] += v * binding.momentBasis[2]!;
    } else if (binding.kind === "momentX" || binding.kind === "momentY" || binding.kind === "momentZ") {
      const idx = binding.kind === "momentX" ? 0 : binding.kind === "momentY" ? 1 : 2;
      (moment.components as [number, number, number])[idx] = v;
    }
  }
  const k0 = magnetic.propagation[0];
  const k = k0 ? resolvePropagation(k0, bindings, values) : null;
  return k ? { ...magnetic, moments, propagation: [k, ...magnetic.propagation.slice(1)] } : { ...magnetic, moments };
}

export interface MagneticReflectionCalc {
  readonly h: number;
  readonly k: number;
  readonly l: number;
  readonly iObs: number;
  readonly sigma?: number;
  readonly iNuclear: number;
  readonly iMagnetic: number;
  readonly iTotal: number;
}

/** The two parts of every reflection's calculated intensity at one state of the nuclear calculation. */
type MagneticParts = (state: ScIntensityState) => { readonly nuclear: Float64Array; readonly magnetic: Float64Array };

function magneticParts(magnetic: MagneticModel, dataset: SingleCrystalDataset, bindings: readonly ParameterBinding[]): MagneticParts {
  const hkl = dataset.reflections.map((r): Vec3 => [r.h, r.k, r.l]);
  // A satellite H + k carries a non-integer index: it has NO nuclear term
  // (the nuclear lattice scatters only at integer H), so what the nuclear
  // calculation returns there is not one.
  const satellite = hkl.map(([h, k, l]) => isSatelliteIndex(h, k, l));
  const domains = [dataset.reflections, ...(dataset.twinLaws ?? []).map((law) => domainIndices(law, dataset.reflections))].map((at) => ({ at, has: scatters(at, dataset.reflections) }));
  const ownScale = bindings.filter((b) => b.kind === "magneticScale").map((b) => b.parameterId);
  return ({ nuclear, applied, values, batch, domains: fractions }) => {
    // The magnetic atoms where, and as large, as the nuclear part has them.
    const fm = magneticStructureFactorEvaluator(applied.model, applyMagneticMoments(magnetic, bindings, values, applied.model.cell));
    const scale = ownScale.some((id) => values[id] !== undefined) ? applied.magneticScale : applied.scale;
    const iM = new Float64Array(hkl.length);
    domains.forEach(({ at, has }, m) => {
      const w = fractions[m]!;
      if (w === 0) return;
      at.forEach(({ h, k, l }, i) => { if (has[i]) iM[i]! += scale * batch[i]! * w * fm(h, k, l).squared; });
    });
    return { nuclear: nuclear.map((v, i) => (satellite[i] ? 0 : v)), magnetic: iM };
  };
}

/** The total as the single-crystal fit takes it (ScTotal). */
function magneticTotal(magnetic: MagneticModel, dataset: SingleCrystalDataset, bindings: readonly ParameterBinding[]): (state: ScIntensityState) => Float64Array {
  const parts = magneticParts(magnetic, dataset, bindings);
  return (state) => {
    const { nuclear, magnetic: iM } = parts(state);
    return nuclear.map((v, i) => v + iM[i]!);
  };
}

/**
 * The single-crystal F² problem of the nuclear and the magnetic part together:
 * the nuclear-only problem (its reflections, weights, restraints, held origin)
 * with the magnetic intensity added to the model. With every moment at zero it
 * is that problem, bit for bit.
 */
export function buildMagneticSingleCrystalProblem(
  structure: StructureModel,
  magnetic: MagneticModel,
  dataset: SingleCrystalDataset,
  parameters: readonly RefinementParameter[],
  bindings: readonly ParameterBinding[],
): RefinementProblem {
  // The satellite indices H ± k are read from the reflection file, so k is
  // fixed by the data here: a moved k would leave every satellite row off its
  // arm and silently zero its magnetic intensity.
  // A free k row, or one tied to a free row, is refused by name.
  const moving = movingPropagationRow(parameters, bindings);
  if (moving) {
    throw new Error(moving.by === moving.row
      ? "Single-crystal refinement keeps k fixed — satellite indices come from the reflection file."
      : `Single-crystal refinement keeps k fixed, and ${moving.row.label} is tied to ${moving.by.label}, which is free: hold ${moving.by.label} or remove the tie. Satellite indices come from the reflection file.`);
  }
  return buildSingleCrystalRefinementProblem(structure, dataset, parameters, bindings, magneticTotal(magnetic, dataset, bindings));
}

/** The dataset with its scheme's weights fixed at the total Fc² these parameters give (`withFitWeights` of the nuclear-only fit): for starts compared by χ². */
export function withMagneticFitWeights(
  structure: StructureModel,
  magnetic: MagneticModel,
  dataset: SingleCrystalDataset,
  parameters: readonly RefinementParameter[],
  bindings: readonly ParameterBinding[],
): SingleCrystalDataset {
  return withFitWeights(structure, dataset, parameters, bindings, magneticTotal(magnetic, dataset, bindings));
}

/** The nuclear + magnetic refinement weighted as the nuclear-only one is: under a weighting scheme, by the fit's own total Fc² (`refineSingleCrystal`). */
export function refineMagneticSingleCrystal(
  structure: StructureModel,
  magnetic: MagneticModel,
  dataset: SingleCrystalDataset,
  parameters: readonly RefinementParameter[],
  bindings: readonly ParameterBinding[],
  options: Partial<RefinementOptions> = {},
): RefinementResult {
  return refineReweighted((start) => buildMagneticSingleCrystalProblem(structure, magnetic, dataset, start, bindings), dataset, parameters, options);
}

/** Per-reflection nuclear / magnetic / total intensities for the current model. */
export function magneticComparison(
  structure: StructureModel,
  magnetic: MagneticModel,
  dataset: SingleCrystalDataset,
  parameters: readonly RefinementParameter[],
  bindings: readonly ParameterBinding[],
): MagneticReflectionCalc[] {
  const { nuclear, magnetic: iM } = magneticParts(magnetic, dataset, bindings)(nuclearIntensities(structure, dataset, parameters, bindings));
  return dataset.reflections.map((r, i) => ({
    h: r.h,
    k: r.k,
    l: r.l,
    iObs: r.iObs,
    ...(r.sigma !== undefined ? { sigma: r.sigma } : {}),
    iNuclear: nuclear[i]!,
    iMagnetic: iM[i]!,
    iTotal: nuclear[i]! + iM[i]!,
  }));
}

/** The overall scale that best fits Fo² with the nuclear and the magnetic part together (`optimalScale` of the nuclear-only page). */
export function optimalMagneticScale(structure: StructureModel, magnetic: MagneticModel, dataset: SingleCrystalDataset, parameters: readonly RefinementParameter[], bindings: readonly ParameterBinding[]): number | null {
  return optimalScale(structure, dataset, parameters, bindings, magneticTotal(magnetic, dataset, bindings));
}

export interface MagneticRefinementComparison extends SingleCrystalRefinementComparison {
  /** The nuclear and the magnetic part of each row's Fc². */
  readonly parts: { readonly nuclear: Float64Array; readonly magnetic: Float64Array };
}

/**
 * The nuclear-only comparison (`singleCrystalRefinementComparison`: the rows,
 * R1, wR2, GooF) on the total intensity, which is what the joint fit minimises.
 * Every reflection fitted counts, a satellite as a nuclear one; a satellite has
 * no nuclear part, so its extinction factor is 1.
 */
export function magneticRefinementComparison(
  structure: StructureModel,
  magnetic: MagneticModel,
  dataset: SingleCrystalDataset,
  parameters: readonly RefinementParameter[],
  bindings: readonly ParameterBinding[],
): MagneticRefinementComparison {
  const partsOf = magneticParts(magnetic, dataset, bindings);
  let parts: MagneticRefinementComparison["parts"] = { nuclear: new Float64Array(0), magnetic: new Float64Array(0) };
  const { rows, agreement } = singleCrystalRefinementComparison(structure, dataset, parameters, bindings, undefined, (state) => {
    parts = partsOf(state);
    return parts.nuclear.map((v, i) => v + parts.magnetic[i]!);
  });
  return { rows: rows.map((r) => (isSatelliteIndex(r.h, r.k, r.l) ? { ...r, extinction: 1 } : r)), agreement, parts };
}
