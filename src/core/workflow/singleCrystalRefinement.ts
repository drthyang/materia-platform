/**
 * Single-crystal **F² structure refinement** — the integrated-Bragg counterpart
 * of the powder `structureRefinement`, assembled from the *same* symmetry-
 * constraint layer (symmetry-adapted position and ADP modes, occupancy) so a
 * special-position atom is reduced identically whichever data type refines it.
 * What differs is the observable: one F² per reflection, with (optionally)
 * secondary extinction, and SHELX F² agreement factors (R1, wR2, GooF) instead
 * of a profile wR.
 *
 *   Fc²(hkl) = k · y_ext(Fc²) · |F(hkl)|²
 *
 * The reflection files hold Fo² as data reduction leaves them — Lorentz,
 * polarization and absorption already corrected: SHELX HKLF 4 and .fcf,
 * FullProf .int, the SNS TOPAZ .hkl. SHELXL, Jana, FullProf and GSAS-II fit
 * them so, and so does this model: SHELXL's own Fc² in a LIST 4 .fcf is |F|²
 * on the absolute scale, with no angle factor (multiplying the model by
 * 1/sin2θ again, as this module once did, bent its fall-off with angle by up to
 * a factor of 15 for Mo data, for the scale and the ADPs to absorb).
 *
 * The **unit cell is input, not a parameter.** Integrated intensities carry no
 * information about peak positions; the cell enters |F|² only through the weak
 * Q-dependence of form factors and displacement factors, fully correlated with
 * scale and ADPs. Every single-crystal program treats it so — SHELXL's
 * CELL/ZERR lines (esds propagate into geometry, the cell itself never
 * varies), Jana's cell refinement living under the *powder* profile options,
 * FullProf's "codewords for cell constants must be equal to zero if there is no
 * powder profile", GSAS-II computing cell derivatives only on the powder path.
 * The spec therefore emits no lattice rows: the cell comes from indexing and is
 * shown on the Structure card as fixed input.
 *
 * Parameter-freeing convention matches the powder path: scale (and extinction,
 * when present) refine on the first "Refine"; structural rows (positions, ADP,
 * occupancy) start **fixed** and are freed per row or by the staged sequence, in
 * the expert order scale → ADP → positions.
 */

import { isSatelliteIndex, wholeIndices } from "@/core/diffraction/satellites";
import type { AtomSite, RidingRule, StructureModel, SymmetryOperation, UnitCell } from "@/core/crystal/types";
import { isCentrosymmetric, mergeEquivalents } from "@/core/diffraction/merge";
import { fractionalDistance, isReflectionAbsent } from "@/core/crystal/symmetry";
import { isInversion, type OmittedMeasurement, type ResolutionRange, type SingleCrystalDataset, type SingleCrystalReflection, type TwinLaw } from "@/core/diffraction/types";
import type { LargeAtomMove, ParameterBinding, ParameterKind, RefinementOptions, RefinementParameter, RefinementResult } from "@/core/refinement/types";
import { refine, type RefinementProblem } from "@/core/refinement/engine";
import { allowedPositionShifts } from "@/core/crystal/siteConstraints";
import { allowedAnisotropicAdpModes } from "@/core/crystal/adpConstraints";
import { weightsFromSigma } from "@/core/refinement/factors";
import { resolveTies, tieDependence } from "@/core/refinement/constraints";
import { applyParameters } from "@/core/workflow/apply";
import { withAtomMove } from "@/core/workflow/atomMove";
import { scPlan, scStructureFactors, type ScDerivative, type ScKernelResult, type ScPlan } from "@/core/diffraction/scKernel";
import {
  EXTINCTION_PARAMETER_LABELS,
  extinctionFactorFor,
  shelxWeights,
  singleCrystalAgreement,
  type SingleCrystalAgreement,
} from "@/core/diffraction/singleCrystalFactors";
import { cellVolume, dSpacing } from "@/core/crystal/unitCell";
import { EIGHT_PI_SQUARED, uEquivalent } from "@/core/crystal/adp";
import { AFIX, isRotating, ridingDependence, sharedUGroups, torsionDerivatives } from "@/core/crystal/riding";
import { pairGeometry, restraintRows, restraintValues } from "@/core/crystal/restraints";
import { floatingOrigins, originCoordinate, ORIGIN_RESTRAINT_SIGMA } from "@/core/crystal/polarOrigin";
import { parsonsQuotients, type ParsonsEstimate } from "@/core/diagnostics/absoluteStructure";
import { mulVec } from "@/core/math/mat3";
import type { Mat3, Vec3 } from "@/core/math/types";

/** Structural kinds held fixed on load; freed via the table or staged sequence. */
const STRUCTURAL_KINDS: ReadonlySet<ParameterKind> = new Set<ParameterKind>([
  "positionShift", "bIso", "uAniso", "occupancy",
]);

export interface SingleCrystalSpec {
  readonly params: RefinementParameter[];
  readonly bindings: ParameterBinding[];
}

export interface SingleCrystalSpecOptions {
  /** Starting overall scale (applied to F²). Default 1. */
  readonly scale?: number;
  /** Refine symmetry-adapted atomic positions. Default true. */
  readonly refinePositions?: boolean;
  /** Refine per-site ADP (isotropic B or symmetry-adapted anisotropic U). Default true. */
  readonly refineAdp?: boolean;
  /** An occupancy row for every site, not only the partial and disordered ones. Default false (correlates with scale/ADP). */
  readonly refineOccupancy?: boolean;
  /** Starting fractions of the dataset's twin laws, in order (default 0.1 each). */
  readonly twinFractions?: readonly number[];
  /** Include a secondary-extinction parameter (SHELXL EXTI). Default 0 = none. */
  readonly extinction?: number;
  /** Tie atoms sharing one crystallographic site (disorder). Default true. */
  readonly tieSharedSites?: boolean;
  /** Max fractional shift of a positional mode from its start. Default 0.2. */
  readonly positionBound?: number;
  /** Starting isotropic B for isotropic sites (Å²). Default 0.5. */
  readonly startB?: number;
  /** A scale row per batch after the first, fixed, when the reflections carry two or more batches. Default true. */
  readonly batchScales?: boolean;
}

/** Group atoms sharing a fractional position (periodic per-component). */
function groupSites(sites: readonly AtomSite[], tie: boolean): { key: string; rep: AtomSite; members: AtomSite[] }[] {
  if (!tie) return sites.map((s) => ({ key: s.label, rep: s, members: [s] }));
  const groups: { key: string; rep: AtomSite; members: AtomSite[] }[] = [];
  for (const s of sites) {
    const g = groups.find((grp) => {
      const p = grp.rep.position;
      for (let i = 0; i < 3; i++) {
        if (fractionalDistance(p[i]!, s.position[i]!) > 1e-3) return false;
      }
      return true;
    });
    if (g) g.members.push(s);
    else groups.push({ key: s.label, rep: s, members: [s] });
  }
  return groups;
}

const groupLabel = (g: { rep: AtomSite; members: AtomSite[] }): string =>
  g.members.length > 1 ? `${g.rep.label}+${g.members.length - 1}` : g.rep.label;

/** Describe a positional mode by the axes it drives (e.g. "x", "x+y+z"). */
function describeMode(axis: readonly number[]): string {
  const names = ["x", "y", "z"];
  const parts = axis
    .map((c, i) => ({ c, i }))
    .filter((o) => Math.abs(o.c) > 1e-6)
    .map(({ c, i }, idx) => `${c < 0 ? "−" : idx === 0 ? "" : "+"}${names[i]}`);
  return parts.join("") || "·";
}

/** A twin law of determinant −1: its domain is of the other hand. */
export function improper(m: readonly (readonly number[])[]): boolean {
  const det = m[0]![0]! * (m[1]![1]! * m[2]![2]! - m[1]![2]! * m[2]![1]!) - m[0]![1]! * (m[1]![0]! * m[2]![2]! - m[1]![2]! * m[2]![0]!) + m[0]![2]! * (m[1]![0]! * m[2]![1]! - m[1]![1]! * m[2]![0]!);
  return det < 0;
}

/**
 * Assemble the full symmetry-allowed single-crystal refinement parameter set.
 * Scale (and extinction) start free; structural rows start fixed, mirroring the
 * powder-spec convention so the first "Refine" is a safe scale-only fit.
 */
export function buildSingleCrystalSpec(
  structure: StructureModel,
  dataset: SingleCrystalDataset,
  opts: SingleCrystalSpecOptions = {},
): SingleCrystalSpec {
  const {
    scale = 1,
    refinePositions = true,
    refineAdp = true,
    refineOccupancy = false,
    extinction = 0,
    tieSharedSites = true,
    positionBound = 0.2,
    startB,
  } = opts;

  const params: RefinementParameter[] = [];
  const bindings: ParameterBinding[] = [];

  // Overall scale (on F²) — free on load.
  params.push({ id: "scale", label: "scale k = OSF²", kind: "scale", value: scale, initialValue: scale, min: 0, fixed: false });
  bindings.push({ parameterId: "scale", kind: "scale", targetId: dataset.id });

  // Secondary extinction (SHELXL EXTI) — free on load when present; held at 0 against a
  // refinement's listing, whose Fo² have that refinement's extinction divided out (LIST 4).
  if (extinction > 0 || opts.extinction !== undefined) {
    params.push({ id: "extinction", label: EXTINCTION_PARAMETER_LABELS[dataset.extinctionModel ?? "shelx"], kind: "extinction", value: extinction, initialValue: extinction, min: 0, max: 100, fixed: dataset.origin === "refinement-listing" });
    bindings.push({ parameterId: "extinction", kind: "extinction", targetId: dataset.id });
  }

  // Batch scales (SHELX's batch scale factors): one row per batch after the
  // first, relative to it, fixed on load — the data reduction normally scales
  // the batches, and freeing them is a decision the residuals by batch support.
  if (opts.batchScales ?? true) {
    const batches = [...new Set(dataset.reflections.flatMap((r) => (r.batch !== undefined ? [r.batch] : [])))].sort((a, b) => a - b);
    for (const b of batches.slice(1)) {
      const id = `bscale_${b}`;
      params.push({ id, label: `batch ${b} scale`, kind: "batchScale", value: 1, initialValue: 1, min: 0.2, max: 5, fixed: true });
      bindings.push({ parameterId: id, kind: "batchScale", targetId: dataset.id, targetKey: String(b) });
    }
  }

  // Twin domains (SHELXL's TWIN/BASF): one fraction per law beyond the first
  // domain, free — the law is a decision already made. For the inversion twin
  // it is the Flack parameter.
  const laws = dataset.twinLaws ?? [];
  laws.forEach((law, i) => {
    const id = `twin_${i + 1}`;
    const start = opts.twinFractions?.[i] ?? 0.1;
    // Alone, the inversion's fraction is the Flack x; beside a merohedral law, each domain of the inverted hand holds part of it.
    const label = laws.length === 1 && isInversion(law) ? "inversion twin fraction (Flack x)" : `twin domain ${i + 2} fraction (BASF ${i + 1})${improper(law.matrix) ? ", inverted hand" : ""}`;
    // Refined free of [0, 1], as SHELXL refines BASF and the Flack x: a value a
    // little outside it is what the data say (flackReading reads it), and a
    // bound at 0 would report it as 0 at bound. ±0.5 beyond keeps a divergent
    // fit from running away.
    params.push({ id, label, kind: "twinFraction", value: start, initialValue: start, min: -0.5, max: 1.5, fixed: false });
    bindings.push({ parameterId: id, kind: "twinFraction", targetId: dataset.id, targetKey: String(i + 1) });
  });

  // No cell rows — see the module comment: the cell is fixed input from
  // indexing, as in every single-crystal refinement program. (A project saved
  // by an earlier build that still carried fixed cell rows reopens cleanly: the
  // restore overlays saved rows onto this spec by id and drops the rest.)

  // Riding hydrogens follow their parents and carry no parameter of their own,
  // but a rotating group's torsion; one whose position refines ("free") has
  // its position rows, its U still riding.
  const riding = new Set(structure.riding?.map((r) => r.site) ?? []);
  const placed = new Set(structure.riding?.filter((r) => r.geometry !== "free").map((r) => r.site) ?? []);
  const groups = groupSites(structure.sites.filter((site) => !riding.has(site.label)), tieSharedSites);
  const positionGroups = groupSites(structure.sites.filter((site) => !placed.has(site.label)), tieSharedSites);

  // Per-site ADP: isotropic B or symmetry-adapted anisotropic U modes.
  if (refineAdp) {
    for (const g of groups) {
      if (g.rep.adp.kind === "isotropic") {
        const id = `B_${g.key}`;
        const b0 = startB ?? (g.rep.adp.kind === "isotropic" ? g.rep.adp.bIso : 0.5);
        params.push({ id, label: `${groupLabel(g)} B`, kind: "bIso", value: b0, initialValue: b0, min: 0, max: 10, fixed: true });
        for (const m of g.members) if (m.adp.kind === "isotropic") bindings.push({ parameterId: id, kind: "bIso", targetId: structure.id, targetKey: m.label });
      } else {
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
            fixed: true,
          });
          for (const m of g.members) if (m.adp.kind === "anisotropic") bindings.push({ parameterId: id, kind: "uAniso", targetId: structure.id, targetKey: m.label, uBasis: mode.basis });
        });
      }
    }
  }

  // Hydrogens whose U_iso refines in common (SHELXL's free variable on the U
  // column, as 21.0): one B for each group, starting at their mean.
  if (refineAdp) {
    for (const [key, labels] of sharedUGroups(structure.riding ?? [])) {
      const bs = labels.flatMap((label) => {
        const adp = structure.sites.find((site) => site.label === label)?.adp;
        return adp?.kind === "isotropic" ? [adp.bIso] : [];
      });
      const b0 = bs.length ? bs.reduce((t, b) => t + b, 0) / bs.length : startB ?? 4;
      const id = `B_shared_${key}`;
      params.push({ id, label: `${labels[0]}${labels.length > 1 ? `…${labels[labels.length - 1]}` : ""} shared B (${labels.length} H)`, kind: "bIso", value: b0, initialValue: b0, min: 0, max: 20, fixed: true });
      for (const label of labels) bindings.push({ parameterId: id, kind: "bIso", targetId: structure.id, targetKey: label });
    }
  }

  // Symmetry-adapted positions: one parameter per free displacement mode.
  if (refinePositions) {
    for (const g of positionGroups) {
      const { basis } = allowedPositionShifts(structure.spaceGroup.operations, g.rep.position);
      basis.forEach((axis, i) => {
        const id = `pos_${g.key}_${i}`;
        params.push({ id, label: `${groupLabel(g)} ${describeMode(axis)}`, kind: "positionShift", value: 0, initialValue: 0, min: -positionBound, max: positionBound, fixed: true });
        for (const m of g.members) bindings.push({ parameterId: id, kind: "positionShift", targetId: structure.id, targetKey: m.label, axis });
      });
    }
    // A rotating group's torsion about its axis (SHELXL's AFIX 137 and 147), in degrees.
    const rotating = new Map<string, RidingRule>();
    for (const r of structure.riding ?? []) if (isRotating(r) && !rotating.has(r.parent)) rotating.set(r.parent, r);
    for (const [parent, r] of rotating) {
      const id = `rot_${parent}`;
      const t = r.torsion ?? 0;
      params.push({ id, label: `${parent} ${r.geometry === "methyl" ? "methyl" : "hydroxyl"} torsion (AFIX ${AFIX[r.geometry]})`, kind: "ridingTorsion", value: t, initialValue: t, maxShift: 30, fixed: true });
      bindings.push({ parameterId: id, kind: "ridingTorsion", targetId: structure.id, targetKey: parent });
    }
  }

  // Occupancies: a row, fixed, for each partial or disordered site — the
  // alternatives of a disorder refine tied to add up to one (SHELXL's 21 and
  // −21) — or for every site with `refineOccupancy`. A riding hydrogen has none.
  for (const site of structure.sites) {
    if (riding.has(site.label) || !(refineOccupancy || site.occupancy < 1 - 1e-6 || site.disorder)) continue;
    const id = `occ_${site.label}`;
    params.push({ id, label: `${site.label} occ`, kind: "occupancy", value: site.occupancy, initialValue: site.occupancy, min: 0, max: 1, fixed: true });
    bindings.push({ parameterId: id, kind: "occupancy", targetId: structure.id, targetKey: site.label });
  }

  // Auto-estimate the overall scale so the initial |F|² match is sensible: the
  // least-squares optimum k = Σ(Fo²·Fc²)/Σ(Fc²)² evaluated at k = 1 (I_calc is
  // linear in the scale, so one pass is exact). Without this, heavy-atom |F_calc|²
  // dwarfs small integrated intensities and the starting R-factors are absurd.
  if (opts.scale === undefined) {
    const scaleParam = params.find((p) => p.id === "scale");
    if (scaleParam) {
      scaleParam.value = 1;
      const cmp = singleCrystalRefinementComparison(structure, dataset, params, bindings);
      let num = 0;
      let den = 0;
      for (const r of cmp.rows) { num += r.foSq * r.fcSq; den += r.fcSq * r.fcSq; }
      if (den > 0 && num > 0) {
        scaleParam.value = num / den;
        scaleParam.initialValue = num / den;
      }
    }
  }

  return { params, bindings };
}

/**
 * A single-crystal refinement has converged, by the crystallographic
 * convention, when every shift is below a fraction of its esd — not when χ²
 * stops falling: with a GooF of 2–3 a shift of most of an esd changes χ² by
 * less than the engine's relative tolerance. Sapphire with 31 batch scales
 * stopped after 7 cycles with its extinction still moving by 0.79 esd, and
 * needed 21 to settle below 0.05 (the scale moving by an esd on the way). So
 * the page refines until every shift is below 0.05 esd, up to 50 cycles.
 */
export const SINGLE_CRYSTAL_REFINE_OPTIONS = { maxIterations: 50, convergenceTolerance: 1e-12, shiftTolerance: 0.05, analyticDerivatives: true } as const;

/** Whether a measurement is one of those left out by hand: the same indices, and the same batch when the omission names one. */
export function isOmitted(r: Pick<SingleCrystalReflection, "h" | "k" | "l" | "batch">, omitted: readonly OmittedMeasurement[]): boolean {
  return omitted.some((o) => o.h === r.h && o.k === r.k && o.l === r.l && (o.batch === undefined || o.batch === r.batch));
}

/**
 * The measurement merged as SHELXL's MERG 2 merges it before it refines: each
 * set of equivalents becomes one reflection, their mean weighted by 1/σ², its
 * σ the larger of the propagated one and the spread. In a non-centrosymmetric
 * group the Friedel opposites stay apart — their difference is the anomalous
 * signal an absolute structure rests on — and in a centrosymmetric one they
 * merge with the rest. The systematic absences are left out, as SHELXL leaves
 * them out of the refinement (the data reading still sees them). Equivalents
 * merge within a batch only, and each keeps its batch where the file has two or
 * more: their scales are the refinement's to find. Each measurement's own
 * wavelength does not survive a merge.
 */
/** The one batch number every reflection carries, if they all carry the same one. */
export function loneBatch(reflections: readonly { readonly batch?: number }[]): number | undefined {
  const batches = new Set(reflections.map((r) => r.batch));
  return batches.size === 1 ? [...batches][0] : undefined;
}

export function mergedDataset(dataset: SingleCrystalDataset, operations: readonly SymmetryOperation[], opts: { readonly satellitesApart?: boolean } = {}): SingleCrystalDataset {
  // Under a magnetic model the satellites stay as measured: the nuclear Laue class and absences are not the magnetic ones (one equivalent
  // of a satellite can differ from another under the model, and a satellite at an index the nuclear group forbids is measured).
  if (opts.satellitesApart && dataset.reflections.some((r) => isSatelliteIndex(r.h, r.k, r.l))) {
    const satellites = dataset.reflections.filter((r) => isSatelliteIndex(r.h, r.k, r.l));
    const nuclearRows = dataset.reflections.filter((r) => !isSatelliteIndex(r.h, r.k, r.l));
    const nuclear = mergedDataset({ ...dataset, reflections: nuclearRows }, operations);
    // The merge keeps batch labels where its reflections hold two batches or more: nuclear reflections of one batch, beside satellites
    // of another, keep theirs, which their scale row needs.
    const lone = loneBatch(nuclearRows);
    const labelled = lone === undefined ? nuclear.reflections : nuclear.reflections.map((r) => (r.batch === undefined ? { ...r, batch: lone } : r));
    return { ...nuclear, reflections: [...labelled, ...satellites], merged: { ...nuclear.merged!, from: dataset.reflections.length, satellites: satellites.length } };
  }
  const centric = isCentrosymmetric(operations);
  const merged = mergeEquivalents(dataset.reflections.map((r) => ({ h: r.h, k: r.k, l: r.l, intensity: r.iObs, sigma: r.sigma ?? 0, ...(r.batch !== undefined ? { batch: r.batch } : {}) })), operations, { friedel: centric });
  const allowed = merged.reflections.filter((r) => !isReflectionAbsent(operations, r.h, r.k, r.l));
  return {
    ...dataset,
    reflections: allowed.map((r) => ({ h: r.h, k: r.k, l: r.l, iObs: r.intensity, ...(r.sigma > 0 ? { sigma: r.sigma } : {}), ...(r.batch !== undefined ? { batch: r.batch } : {}) })),
    merged: {
      from: dataset.reflections.length,
      friedelApart: !centric,
      absences: merged.reflections.length - allowed.length,
      absentMeasurements: dataset.reflections.filter((r) => isReflectionAbsent(operations, r.h, r.k, r.l)).length,
    },
  };
}

/** The dataset without the measurements left out by hand. */
export function withoutOmitted(dataset: SingleCrystalDataset, omitted: readonly OmittedMeasurement[]): SingleCrystalDataset {
  return omitted.length === 0 ? dataset : { ...dataset, reflections: dataset.reflections.filter((r) => !isOmitted(r, omitted)) };
}

/** Whether a reflection lies in the resolution range (SHELXL's SHEL), its d from the cell. */
export function inResolution(r: Pick<SingleCrystalReflection, "h" | "k" | "l">, cell: UnitCell, range: ResolutionRange): boolean {
  if (range.dMin === undefined && range.dMax === undefined) return true;
  const d = dSpacing(cell, r.h, r.k, r.l);
  return (range.dMin === undefined || d >= range.dMin) && (range.dMax === undefined || d <= range.dMax);
}

/** The dataset limited to the resolution range. */
export function withinResolution(dataset: SingleCrystalDataset, cell: UnitCell, range: ResolutionRange): SingleCrystalDataset {
  return range.dMin === undefined && range.dMax === undefined ? dataset : { ...dataset, reflections: dataset.reflections.filter((r) => inResolution(r, cell, range)) };
}

/**
 * The overall scale that best fits Fo² with every other parameter as it is:
 * k = Σw·Fo²·c / Σw·c², c the calculated F² at k = 1, w = 1/σ². What the scale
 * should restart from when the physics changes under it (another probe or
 * wavelength), so the fit on screen is not a stale scale's. `total`: the
 * calculated Fc² of a fit that has more than the nuclear part, as the fit takes it.
 */
export function optimalScale(structure: StructureModel, dataset: SingleCrystalDataset, parameters: readonly RefinementParameter[], bindings: readonly ParameterBinding[], total?: ScTotal): number | null {
  const scaleIds = new Set(bindings.filter((b) => b.kind === "scale").map((b) => b.parameterId));
  const unit = parameters.map((p) => (scaleIds.has(p.id) ? { ...p, value: 1 } : p));
  const values: Record<string, number> = {};
  for (const p of unit) values[p.id] = p.value;
  const c = fcSquared(scPlans(structure, dataset), structure, dataset, bindings, resolveTies(unit, values), total).fc2;
  let num = 0;
  let den = 0;
  dataset.reflections.forEach((r, i) => {
    const w = r.sigma && r.sigma > 0 ? 1 / (r.sigma * r.sigma) : 1;
    num += w * r.iObs * c[i]!;
    den += w * c[i]! * c[i]!;
  });
  return den > 0 && num > 0 ? num / den : null;
}

/** Which structural rows the staged sequence unlocks (occupancies excluded; a tied row stays held). */
export function guidedSingleCrystalParams(params: readonly RefinementParameter[]): RefinementParameter[] {
  const unlock: ReadonlySet<ParameterKind> = new Set<ParameterKind>([...STRUCTURAL_KINDS].filter((k) => k !== "occupancy"));
  return params.map((p) => (unlock.has(p.kind) ? { ...p, fixed: !!p.expression } : { ...p }));
}

/** The plans of a fit: the reflections as indexed, and for each twin law the indices of the reflection that overlaps them, h′ = R·h. */
export interface ScPlans {
  readonly components: readonly ScPlan[];
  /** Per domain, `scatters` of each reflection. */
  readonly scatters: readonly (readonly boolean[])[];
}

type Indices = Pick<SingleCrystalReflection, "h" | "k" | "l">;

/**
 * Whether these are a lattice point's indices, to the round-off of a law in a
 * supercell (10⁻¹³ or so). No looser: where a law mixes axes of 11 and 12 cells
 * a point between the nodes is 1/132 from one.
 */
const onLattice = (r: Indices): boolean => [r.h, r.k, r.l].every((x) => Math.abs(x - Math.round(x)) < 1e-6);

/** One twin domain's indices of every reflection, h′ = R·h; a lattice point's as the integers they are (D·R·D⁻¹·h gives 14.999999999999998, which the plan's integer arrays would cut to 14). */
export function domainIndices({ matrix: R }: TwinLaw, reflections: readonly Indices[]): Indices[] {
  return reflections.map((measured) => {
    const r = wholeIndices(measured);
    const at = {
      h: R[0][0] * r.h + R[0][1] * r.k + R[0][2] * r.l,
      k: R[1][0] * r.h + R[1][1] * r.k + R[1][2] * r.l,
      l: R[2][0] * r.h + R[2][1] * r.k + R[2][2] * r.l,
    };
    return onLattice(at) ? { h: Math.round(at.h), k: Math.round(at.k), l: Math.round(at.l) } : at;
  });
}

/**
 * Whether a twin domain has a lattice point where a reflection was measured. A
 * law of the crystal's own lattice (every law the page takes, a 3×3 of
 * integers) has one for each. Carried to a magnetic supercell it can take a
 * satellite between the points (magneticSupercellFit.ts): the domain's
 * structure factor there is a sum over a cell that does not repeat, and means
 * nothing. A reflection that has fractional indices itself (a satellite in the
 * base cell) is its caller's to judge.
 */
export function scatters(indices: readonly Indices[], reflections: readonly Indices[]): boolean[] {
  return indices.map((at, i) => onLattice(at) || !onLattice(reflections[i]!));
}

export function scPlans(structure: StructureModel, dataset: SingleCrystalDataset): ScPlans {
  const base = scPlan(structure, dataset.radiation, dataset.reflections);
  const indices = (dataset.twinLaws ?? []).map((law) => domainIndices(law, dataset.reflections));
  return {
    components: [base, ...indices.map((at) => scPlan(structure, dataset.radiation, at))],
    scatters: [dataset.reflections.map(() => true), ...indices.map((at) => scatters(at, dataset.reflections))],
  };
}

/** One twin domain's share of every reflection: its fraction, |F|², y, the gain that turns ∂|F|² into ∂Fc², and the kernel's F and ∂F. */
interface ScComponent {
  readonly w: number;
  readonly f2: Float64Array;
  readonly y: Float64Array;
  readonly gain: Float64Array | null;
  readonly kernel: ScKernelResult;
}

/**
 * Fc² = k·k_b·Σ_m w_m·y_m·|F(R_m·h)|² for every reflection from the kernel's
 * F — one domain, or each twin domain at its fraction (the first at 1 − Σ of
 * the others), each extinguished on its own intensity — with what the
 * analytic Jacobian needs per domain: |F|², y, and g = k·k_b·(y + |F|²·∂y/∂|F|²),
 * the factor that turns ∂|F|²/∂p into ∂Fc²/∂p. ∂y/∂|F|² is taken numerically on
 * the scalar extinction function (cheap, and the same function the fit uses).
 * `y` is the first domain's, for display.
 */
function scIntensities(
  plans: ScPlans,
  applied: ReturnType<typeof applyParameters>,
  dataset: SingleCrystalDataset,
  derivatives: readonly ScDerivative[] = [],
  withGain = false,
): { fc2: Float64Array; y: Float64Array; batch: Float64Array; components: ScComponent[] } {
  const model = applied.model;
  const base = plans.components[0]!;
  const n = base.n;
  const volume = cellVolume(model.cell);
  const x = applied.extinction;
  const fractions = plans.components.slice(1).map((_, m) => applied.twinFractions?.get(m + 1) ?? 0);
  const weights = [1 - fractions.reduce((a, b) => a + b, 0), ...fractions];
  const batch = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const r = dataset.reflections[i]!;
    batch[i] = r.batch !== undefined ? applied.batchScales?.get(r.batch) ?? 1 : 1;
  }
  const fc2 = new Float64Array(n);
  const components = plans.components.map((plan, c): ScComponent => {
    const kernel = scStructureFactors(plan, model, derivatives);
    const f2 = new Float64Array(n);
    const y = new Float64Array(n);
    const gain = withGain ? new Float64Array(n) : null;
    const w = weights[c]!;
    const has = plans.scatters[c]!;
    for (let i = 0; i < n; i++) {
      if (!has[i]) {
        y[i] = 1;
        continue;
      }
      const r = dataset.reflections[i]!;
      const fsq = kernel.re[i]! * kernel.re[i]! + kernel.im[i]! * kernel.im[i]!;
      const d = 1 / (2 * Math.sqrt(plan.s2[i]!));
      const yOf = (value: number): number => extinctionFactorFor(dataset.extinctionModel, x, value, dataset.radiation, d, volume, r);
      const yi = x > 0 ? yOf(fsq) : 1;
      const kb = applied.scale * batch[i]!;
      f2[i] = fsq;
      y[i] = yi;
      fc2[i]! += w * kb * yi * fsq;
      if (gain) {
        let dy = 0;
        if (x > 0 && fsq > 0) {
          const step = 1e-5 * fsq;
          dy = (yOf(fsq + step) - yOf(fsq - step)) / (2 * step);
        }
        gain[i] = kb * (yi + fsq * dy);
      }
    }
    return { w, f2, y, gain, kernel };
  });
  return { fc2, y: components[0]!.y, batch, components };
}

/** What a calculation of every reflection's nuclear Fc² leaves for a part added to it: the applied model, the batch scales and each domain's fraction (the first at 1 − Σ of the others). */
export interface ScIntensityState {
  /** k·k_b·Σ_m w_m·y_m·|F_N(R_m·h)|² per reflection. */
  readonly nuclear: Float64Array;
  readonly applied: ReturnType<typeof applyParameters>;
  /** The values it was applied at, ties resolved. */
  readonly values: Readonly<Record<string, number>>;
  /** k_b per reflection. */
  readonly batch: Float64Array;
  /** w_m per domain. */
  readonly domains: readonly number[];
}

/**
 * The calculated Fc² of a fit that has more than the nuclear part: given the
 * nuclear Fc² of the same model, the total per reflection. The magnetic fit
 * adds |F_M⊥|² this way (core/workflow/magnetic.ts), so its nuclear part, its
 * weights and its restraints are this module's own.
 */
export type ScTotal = (state: ScIntensityState) => Float64Array;

/** The Fc² at these (tie-resolved) values: the nuclear part, or the total of `total`. */
function fcSquared(plans: ScPlans, structure: StructureModel, dataset: SingleCrystalDataset, bindings: readonly ParameterBinding[], values: Readonly<Record<string, number>>, total?: ScTotal): { readonly fc2: Float64Array; readonly applied: ReturnType<typeof applyParameters> } {
  const applied = applyParameters(structure, bindings, values);
  const at = scIntensities(plans, applied, dataset);
  return { fc2: total ? total({ nuclear: at.fc2, applied, values, batch: at.batch, domains: at.components.map((c) => c.w) }) : at.fc2, applied };
}

/** The nuclear part of every reflection's Fc² at the parameters' values, as the nuclear-only fit calculates it, with what a part added to it needs. */
export function nuclearIntensities(structure: StructureModel, dataset: SingleCrystalDataset, parameters: readonly RefinementParameter[], bindings: readonly ParameterBinding[]): ScIntensityState {
  let state: ScIntensityState | undefined;
  fcSquared(scPlans(structure, dataset), structure, dataset, bindings, resolveTies(parameters, Object.fromEntries(parameters.map((p) => [p.id, p.value]))), (s) => {
    state = s;
    return s.nuclear;
  });
  return state!;
}

/** Whether the dataset's weighting scheme is more than 1/σ². */
export const weighted = (dataset: SingleCrystalDataset): boolean => !!dataset.weighting && (dataset.weighting.a > 0 || dataset.weighting.b > 0);

/**
 * The σ a fit weights by under the dataset's weighting scheme, √(σ² + (aP)² +
 * bP) with P = (max(Fo², 0) + 2Fc²)/3 from the Fc² these parameters give (the
 * total of `total`); null when the scheme is 1/σ².
 */
export function schemeSigma(structure: StructureModel, dataset: SingleCrystalDataset, parameters: readonly RefinementParameter[], bindings: readonly ParameterBinding[], total?: ScTotal): number[] | null {
  if (!weighted(dataset)) return null;
  const { a, b } = dataset.weighting!;
  const values: Record<string, number> = {};
  for (const p of parameters) values[p.id] = p.value;
  const { fc2, applied } = fcSquared(scPlans(structure, dataset), structure, dataset, bindings, resolveTies(parameters, values), total);
  // WGHT's b is on the absolute scale: on these data, scale·b (see shelxWeights).
  return dataset.reflections.map((r, i) => {
    const p = (Math.max(r.iObs, 0) + 2 * Math.max(fc2[i]!, 0)) / 3;
    const s = r.sigma ?? 0;
    return Math.sqrt(s * s + (a * p) ** 2 + b * applied.scale * p);
  });
}

/** The dataset with its scheme's weights fixed at the Fc² these parameters give (unchanged without a scheme): for fits whose χ² are compared, such as the starts of a multi-start. */
export function withFitWeights(structure: StructureModel, dataset: SingleCrystalDataset, parameters: readonly RefinementParameter[], bindings: readonly ParameterBinding[], total?: ScTotal): SingleCrystalDataset {
  const fitSigma = schemeSigma(structure, dataset, parameters, bindings, total);
  return fitSigma ? { ...dataset, fitSigma } : dataset;
}

/**
 * A single-crystal refinement weighted as SHELXL weights it. Under a weighting
 * scheme the weights depend on Fc², which SHELXL recomputes every cycle: the
 * fit is refined again with the weights of its own result until no parameter
 * moves by more than 5 % of its esd (at most four times more). With w = 1/σ²,
 * or weights fixed on the dataset, it is one refinement.
 */
export function refineSingleCrystal(
  structure: StructureModel,
  dataset: SingleCrystalDataset,
  parameters: readonly RefinementParameter[],
  bindings: readonly ParameterBinding[],
  options: Partial<RefinementOptions> = {},
): RefinementResult {
  return refineReweighted((start) => buildSingleCrystalRefinementProblem(structure, dataset, start, bindings), dataset, parameters, options);
}

/** `refineSingleCrystal`'s refinement of any problem on these reflections: `problemAt` builds it, weighted at the Fc² of the parameters it is given. */
export function refineReweighted(
  problemAt: (start: readonly RefinementParameter[]) => RefinementProblem,
  dataset: SingleCrystalDataset,
  parameters: readonly RefinementParameter[],
  options: Partial<RefinementOptions> = {},
): RefinementResult {
  let result = refine(problemAt(parameters), options);
  if (!weighted(dataset) || dataset.fitSigma) return result;
  let history = [...result.history];
  // The far atom moves of every pass, each with its pass (1 the first): the last pass's own say nothing of an earlier one's (THY-128).
  const movesOf = (r: RefinementResult, pass: number): LargeAtomMove[] => (r.diagnostics?.largeAtomMoves ?? []).map((m) => ({ ...m, pass }));
  let moves = movesOf(result, 1);
  let passes = 0;
  for (; passes < 4 && (result.status === "converged" || result.status === "maxIterations"); passes++) {
    const start = parameters.map((p) => ({ ...p, value: result.parameters[p.id] ?? p.value }));
    const again = refine(problemAt(start), options);
    history = [...history, ...again.history];
    moves = [...moves, ...movesOf(again, passes + 2)];
    const moved = Math.max(0, ...parameters.filter((p) => !p.fixed && !p.expression).map((p) => {
      const e = again.esd[p.id];
      return e && e > 0 ? Math.abs((again.parameters[p.id] ?? p.value) - (result.parameters[p.id] ?? p.value)) / e : 0;
    }));
    result = again;
    if (moved < 0.05) {
      passes++;
      break;
    }
  }
  // The message counts every cycle, as `history` does, not the last pass's alone.
  const how = result.status === "converged" ? "converged" : `stopped (${result.status})`;
  // A pass is named only where more than one ran.
  if (passes === 0) moves = moves.map(({ pass: _p, ...m }) => m);
  const diagnostics = result.diagnostics ? (moves.length > 0 ? { ...result.diagnostics, largeAtomMoves: moves } : (({ largeAtomMoves: _m, ...rest }) => rest)(result.diagnostics)) : result.diagnostics;
  const out = { ...result, history, ...(diagnostics ? { diagnostics } : {}), message: `${how} after ${history.length} iteration(s), the weights re-evaluated at the fit's own Fc² ${passes} time${passes === 1 ? "" : "s"}` };
  return out;
}

/**
 * Build a single-crystal F² refinement problem: observations are the measured
 * Fo², the model returns k·y·|F|², weights are 1/σ²(Fo²) — or, under SHELXL's
 * WGHT a b, 1/[σ² + (aP)² + bP] with P from the Fc² of the parameters the
 * problem starts from (refineSingleCrystal re-weights as the fit moves). The
 * structure factors come from the
 * kernel (scKernel.ts), and the Jacobian's columns for the scale, the batch
 * scales, the extinction and every structural parameter are analytic: one
 * kernel pass yields them all, where finite differences cost two evaluations
 * per parameter. With `total` (a magnetic part beside the nuclear one) the
 * model is that total and the columns are finite differences: the analytic ones
 * are the nuclear part's alone.
 */
export function buildSingleCrystalRefinementProblem(
  structure: StructureModel,
  dataset: SingleCrystalDataset,
  parameters: readonly RefinementParameter[],
  bindings: readonly ParameterBinding[],
  total?: ScTotal,
): RefinementProblem {
  // The distance restraints (SHELXL's DFIX and SADI): rows after the data, each held at its target with weight 1/σ².
  const restrained = restraintRows(structure.restraints ?? []);
  // A polar group's floating origin, held as SHELXL holds it: the weighted mean coordinate along each polar direction stays where it starts.
  const origins = floatingOrigins(structure, parameters, bindings);
  const nData = dataset.reflections.length;
  const nRestraints = restrained.rows.length;
  const observations = Float64Array.from([...dataset.reflections.map((r) => r.iObs), ...restrained.rows.map((r) => r.target), ...origins.map((o) => originCoordinate(o, structure))]);
  // Under a weighting scheme the weights follow Fc²: from the dataset's, or from the Fc² these parameters give.
  const fitSigma = dataset.fitSigma?.length === dataset.reflections.length ? dataset.fitSigma : schemeSigma(structure, dataset, parameters, bindings, total);
  const weights = Float64Array.from([
    ...weightsFromSigma(fitSigma ?? dataset.reflections.map((r) => r.sigma)),
    ...restrained.rows.map((r) => 1 / (r.sigma * r.sigma)),
    ...origins.map(() => 1 / (ORIGIN_RESTRAINT_SIGMA * ORIGIN_RESTRAINT_SIGMA)),
  ]);
  // Without a part beside the nuclear one a satellite has none to fit.
  if (!total) dataset.reflections.forEach((r, i) => { if (isSatelliteIndex(r.h, r.k, r.l)) weights[i] = 0; });
  const plans = scPlans(structure, dataset);
  const plan = plans.components[0]!;
  const siteIndex = new Map(structure.sites.map((site, j) => [site.label, j]));
  // The hydrogens riding on each site: they move with its position and their U_iso follows its U_eq.
  const ridersOf = new Map<string, NonNullable<StructureModel["riding"]>[number][]>();
  for (const rule of structure.riding ?? []) ridersOf.set(rule.parent, [...(ridersOf.get(rule.parent) ?? []), rule]);

  const appliedAt = (values: Readonly<Record<string, number>>): ReturnType<typeof applyParameters> =>
    applyParameters(structure, bindings, resolveTies(parameters, values));

  const calculate = (values: Readonly<Record<string, number>>): Float64Array => {
    const { fc2, applied } = fcSquared(plans, structure, dataset, bindings, resolveTies(parameters, values), total);
    if (nRestraints === 0 && origins.length === 0) return fc2;
    const out = new Float64Array(nData + nRestraints + origins.length);
    out.set(fc2);
    if (nRestraints) out.set(restraintValues(applied.model, restrained.pairs, restrained.rows), nData);
    origins.forEach((o, k) => { out[nData + nRestraints + k] = originCoordinate(o, applied.model); });
    return out;
  };

  // The rows a parameter carries by linear ties ("= f·p + c": the complement of
  // a disorder's occupancy, an ADP held equal to another's), directly or through
  // other tied rows: their bindings move with it, f times. A parameter that a sum
  // or a magnitude tie is on the way from is left to finite differences, which
  // see it through calculate().
  const { followers: followersOf } = tieDependence(parameters);

  const analyticColumns = (freeParams: readonly RefinementParameter[], freeValues: readonly number[]): (Float64Array | null)[] => {
    const values: Record<string, number> = {};
    for (const p of parameters) values[p.id] = p.value;
    for (let j = 0; j < freeParams.length; j++) values[freeParams[j]!.id] = freeValues[j]!;
    const applied = appliedAt(values);
    // The riding hydrogens each atom's move carries, with ∂x_H/∂x_atom at these values.
    const movers = new Map<string, { h: number; jacobian: Mat3 }[]>();
    for (const dep of ridingDependence(applied.model)) {
      const h = siteIndex.get(dep.site);
      if (h === undefined) continue;
      for (const on of dep.on) movers.set(on.label, [...(movers.get(on.label) ?? []), { h, jacobian: on.jacobian }]);
    }
    const moversOf = (label: string): { h: number; jacobian: Mat3 }[] => movers.get(label) ?? [];
    // Each rotating group's hydrogens, with ∂x_H/∂torsion at these values.
    const turned = torsionDerivatives(applied.model);
    // Each free parameter's kernel derivatives (one per binding), or why it has none.
    const requests: ScDerivative[] = [];
    const columnPlans = freeParams.map((p): { kind: "structural"; at: number[] } | { kind: "scale" } | { kind: "extinction" } | { kind: "batch"; batch: number } | { kind: "twin"; law: number } | null => {
      const own = bindings.filter((b) => b.parameterId === p.id);
      if (own.length === 0) return null;
      const followers = followersOf.get(p.id) ?? [];
      if (followers.some((f) => f.through !== "linear")) return null;
      if (followers.length === 0) {
        if (own.every((b) => b.kind === "scale")) return { kind: "scale" };
        if (own.every((b) => b.kind === "extinction")) return { kind: "extinction" };
        if (own.length === 1 && own[0]!.kind === "batchScale" && own[0]!.targetKey !== undefined) return { kind: "batch", batch: Number(own[0]!.targetKey) };
        if (own.length === 1 && own[0]!.kind === "twinFraction" && own[0]!.targetKey !== undefined) return { kind: "twin", law: Number(own[0]!.targetKey) };
      }
      // Its own bindings, and its followers' at their factor.
      const bs = [...own.map((b) => ({ b, f: 1 })), ...followers.flatMap(({ id, factor }) => bindings.filter((b) => b.parameterId === id).map((b) => ({ b, f: factor })))];
      const at: number[] = [];
      for (const { b, f } of bs) {
        const site = b.targetKey !== undefined ? siteIndex.get(b.targetKey) : undefined;
        if (site === undefined) return null;
        const scaled = f === 1 ? {} : { scale: f };
        // A group's torsion moves its hydrogens about the axis.
        if (b.kind === "ridingTorsion") {
          for (const t of turned.get(b.targetKey!) ?? []) {
            const h = siteIndex.get(t.site);
            if (h === undefined) continue;
            at.push(requests.length);
            requests.push({ kind: "position", site: h, axis: [t.axis[0], t.axis[1], t.axis[2]], ...scaled });
          }
          continue;
        }
        let d: ScDerivative | null = null;
        if (b.kind === "positionShift" && b.axis) d = { kind: "position", site, axis: b.axis as [number, number, number], ...scaled };
        else if (b.kind === "uAniso" && b.uBasis) d = { kind: "uMode", site, basis: b.uBasis as [number, number, number, number, number, number], ...scaled };
        else if (b.kind === "bIso") d = { kind: "bIso", site, ...scaled };
        else if (b.kind === "occupancy") d = { kind: "occupancy", site, ...scaled };
        if (!d) return null;
        at.push(requests.length);
        requests.push(d);
        // The riding hydrogens it moves: x_H follows the atoms that place it (∂x_H/∂x·axis, from the
        // geometry at these values); B_H = 8π²·f·U_eq of the parent, linear in each U mode (f·B for an isotropic parent).
        if (d.kind === "position") {
          for (const dep of moversOf(b.targetKey!)) {
            const v = mulVec(dep.jacobian, d.axis as Vec3);
            at.push(requests.length);
            requests.push({ kind: "position", site: dep.h, axis: [v[0], v[1], v[2]], ...scaled });
          }
        }
        for (const rider of ridersOf.get(b.targetKey!) ?? []) {
          const h = siteIndex.get(rider.site);
          if (h === undefined || rider.uShared !== undefined) continue;
          let extra: ScDerivative | null = null;
          if (d.kind === "uMode") extra = { kind: "bIso", site: h, scale: f * EIGHT_PI_SQUARED * rider.uFactor * uEquivalent(d.basis, structure.cell) };
          else if (d.kind === "bIso") extra = { kind: "bIso", site: h, scale: f * rider.uFactor };
          if (!extra) continue;
          at.push(requests.length);
          requests.push(extra);
        }
      }
      return { kind: "structural", at };
    });
    if (columnPlans.every((pl) => pl === null)) return columnPlans.map(() => null);
    const out = scIntensities(plans, applied, dataset, requests, true);
    const comps = out.components;
    const n = plan.n;
    // The restrained distances' gradients at these values: a column's position moves change them.
    const geometry = restrained.rows.length ? pairGeometry(applied.model, restrained.pairs) : [];
    return columnPlans.map((pl): Float64Array | null => {
      if (!pl) return null;
      const col = new Float64Array(n + nRestraints + origins.length);
      // The floating origins' coordinates move with every position the column moves, by each site's weight.
      if (pl.kind === "structural" && origins.length) {
        for (const r of pl.at) {
          const q = requests[r]!;
          if (q.kind !== "position") continue;
          const label = structure.sites[q.site]?.label;
          origins.forEach((o, k) => {
            const w = label !== undefined ? o.weights.get(label) : undefined;
            if (w !== undefined) col[n + nRestraints + k]! += w * (q.scale ?? 1) * (o.dual[0] * q.axis[0] + o.dual[1] * q.axis[1] + o.dual[2] * q.axis[2]);
          });
        }
      }
      if (pl.kind === "structural" && restrained.rows.length) {
        const dd = new Float64Array(restrained.pairs.length);
        for (const r of pl.at) {
          const q = requests[r]!;
          if (q.kind !== "position") continue;
          const f = q.scale ?? 1;
          geometry.forEach((g, k) => {
            if (g.from === q.site) dd[k]! += f * (g.gradFrom[0] * q.axis[0] + g.gradFrom[1] * q.axis[1] + g.gradFrom[2] * q.axis[2]);
            if (g.to === q.site) dd[k]! += f * (g.gradTo[0] * q.axis[0] + g.gradTo[1] * q.axis[1] + g.gradTo[2] * q.axis[2]);
          });
        }
        restrained.rows.forEach((row, i) => {
          col[n + i] = row.terms.reduce((t, x) => t + x.coefficient * dd[x.pair]!, 0);
        });
      }
      if (pl.kind === "scale") {
        for (const c of comps) for (let i = 0; i < n; i++) col[i]! += c.w * out.batch[i]! * c.y[i]! * c.f2[i]!;
      } else if (pl.kind === "batch") {
        for (const c of comps) for (let i = 0; i < n; i++) if (dataset.reflections[i]!.batch === pl.batch) col[i]! += c.w * applied.scale * c.y[i]! * c.f2[i]!;
      } else if (pl.kind === "twin") {
        // ∂Fc²/∂k_m: the domain's intensity against the first domain's, which gives up what it takes.
        const m = comps[pl.law];
        if (!m) return null;
        const first = comps[0]!;
        for (let i = 0; i < n; i++) col[i] = applied.scale * out.batch[i]! * (m.y[i]! * m.f2[i]! - first.y[i]! * first.f2[i]!);
      } else if (pl.kind === "extinction") {
        const x = applied.extinction;
        const volume = cellVolume(applied.model.cell);
        const step = Math.max(1e-6 * x, 1e-10);
        for (const c of comps) {
          for (let i = 0; i < n; i++) {
            const r = dataset.reflections[i]!;
            const d = 1 / (2 * Math.sqrt(plan.s2[i]!));
            const yAt = (v: number): number => (v > 0 ? extinctionFactorFor(dataset.extinctionModel, v, c.f2[i]!, dataset.radiation, d, volume, r) : 1);
            const dy = x > 10 * step ? (yAt(x + step) - yAt(x - step)) / (2 * step) : (yAt(x + step) - yAt(x)) / step;
            col[i]! += c.w * applied.scale * out.batch[i]! * c.f2[i]! * dy;
          }
        }
      } else {
        for (const c of comps) {
          const { kernel, gain } = c;
          for (let i = 0; i < n; i++) {
            let dF2 = 0;
            for (const r of pl.at) dF2 += 2 * (kernel.re[i]! * kernel.dRe[r]![i]! + kernel.im[i]! * kernel.dIm[r]![i]!);
            col[i]! += c.w * gain![i]! * dF2;
          }
        }
      }
      return col;
    });
  };

  // A twin with both hands: the Flack x is what the inverted domains hold together, and the first
  // domain what every law leaves; their esds come from the covariance, the fractions trading as they do.
  const laws = dataset.twinLaws ?? [];
  const fractionIds = laws.map((_, i) => parameters.find((p) => p.kind === "twinFraction" && bindings.some((b) => b.parameterId === p.id && b.targetKey === String(i + 1)))?.id);
  const combinations = laws.length > 1 && fractionIds.every((id) => id !== undefined)
    ? [
        ...(laws.some((law) => improper(law.matrix)) ? [{ id: "flack", terms: laws.flatMap((law, i) => (improper(law.matrix) ? [{ id: fractionIds[i]!, coefficient: 1 }] : [])) }] : []),
        { id: "twin_first", terms: fractionIds.map((id) => ({ id: id!, coefficient: -1 })) },
      ]
    : [];
  return { parameters, observations, weights, dataLength: nData, calculate, ...(total ? {} : { analyticColumns }), ...(combinations.length ? { combinations } : {}), ...withAtomMove([{ structure, bindings }], parameters) };
}

export interface SingleCrystalRefinementComparison {
  readonly rows: {
    readonly h: number; readonly k: number; readonly l: number;
    readonly foSq: number; readonly fcSq: number; readonly sigma: number;
    /** Standardized residual (Fo²−Fc²)/σ — flags outliers. */
    readonly deltaOverSigma: number;
    /** Under a weighting scheme, (Fo²−Fc²)·√w: the residual in the scheme's esd, as SHELXL lists its most disagreeable reflections. */
    readonly deltaOverEsd?: number;
    /** The extinction factor y in Fc² (1 without extinction). */
    readonly extinction: number;
    /** The batch and wavelength it was measured at, when the file gives them. */
    readonly batch?: number;
    readonly wavelength?: number;
  }[];
  readonly agreement: SingleCrystalAgreement;
}

/**
 * Parsons' x for the model as fitted (see absoluteStructure.ts), on the
 * reflections given: the Fc² of the same crystal with no inverted domain —
 * each inverted domain's fraction folded onto its proper counterpart (−M onto
 * M; the inversion onto the first domain), so a merohedral twin keeps its
 * mixing. Null for a centrosymmetric group or when no Bijvoet pair was
 * measured both ways.
 */
export function parsonsOfModel(
  structure: StructureModel,
  dataset: SingleCrystalDataset,
  parameters: readonly RefinementParameter[],
  bindings: readonly ParameterBinding[],
): ParsonsEstimate | null {
  if (isCentrosymmetric(structure.spaceGroup.operations)) return null;
  const laws = dataset.twinLaws ?? [];
  const fractionOf = (i: number): RefinementParameter | undefined => parameters.find((p) => p.kind === "twinFraction" && bindings.some((b) => b.parameterId === p.id && b.targetKey === String(i + 1)));
  const sameMatrix = (a: Mat3, b: Mat3): boolean => a.every((row, r) => row.every((v, c) => Math.round(v) === Math.round(b[r]![c]!)));
  const values = new Map<string, number>();
  laws.forEach((law, i) => {
    const p = fractionOf(i);
    if (!p || !improper(law.matrix)) return;
    // The proper domain this one inverts: −M among the laws (the first domain, for the inversion, takes it by itself).
    const partner = laws.findIndex((other) => sameMatrix(other.matrix, law.matrix.map((row) => row.map((v) => -v)) as unknown as Mat3));
    const q = partner >= 0 ? fractionOf(partner) : undefined;
    if (q) values.set(q.id, (values.get(q.id) ?? q.value) + p.value);
    values.set(p.id, 0);
  });
  const params = values.size ? parameters.map((p): RefinementParameter => {
    const v = values.get(p.id);
    if (v === undefined) return p;
    const { expression: _, ...rest } = p;
    return { ...rest, value: v };
  }) : parameters;
  const rows = singleCrystalRefinementComparison(structure, dataset, params, bindings).rows;
  return parsonsQuotients(rows, structure.spaceGroup.operations);
}

/**
 * Observed/calculated comparison with SHELX F² agreement (R1, wR2, GooF) for the
 * current parameter values. wR2 and GooF are weighted by the dataset's scheme
 * (SHELXL's WGHT, P from these Fc²; 1/σ² without one), or by `weightAB`.
 */
export function singleCrystalRefinementComparison(
  structure: StructureModel,
  dataset: SingleCrystalDataset,
  parameters: readonly RefinementParameter[],
  bindings: readonly ParameterBinding[],
  weightAB: { readonly a?: number; readonly b?: number } = dataset.weighting ?? {},
  /** The calculated Fc² of a fit that has more than the nuclear part, as the fit takes it. */
  total?: ScTotal,
): SingleCrystalRefinementComparison {
  const values: Record<string, number> = {};
  for (const p of parameters) values[p.id] = p.value;
  const resolved = resolveTies(parameters, values);
  const applied = applyParameters(structure, bindings, resolved);
  const computed = scIntensities(scPlans(structure, dataset), applied, dataset);
  const calculated = total ? total({ nuclear: computed.fc2, applied, values: resolved, batch: computed.batch, domains: computed.components.map((c) => c.w) }) : computed.fc2;

  const foSq: number[] = [];
  const fcSq: number[] = [];
  const sigma: number[] = [];
  const rows: SingleCrystalRefinementComparison["rows"] = [];
  dataset.reflections.forEach((r, i) => {
    const fc2 = calculated[i]!;
    const s = r.sigma ?? 0;
    foSq.push(r.iObs);
    fcSq.push(fc2);
    sigma.push(s);
    rows.push({
      h: r.h, k: r.k, l: r.l, foSq: r.iObs, fcSq: fc2, sigma: s,
      deltaOverSigma: s > 0 ? (r.iObs - fc2) / s : 0,
      extinction: computed.y[i]!,
      ...(r.batch !== undefined ? { batch: r.batch } : {}),
      ...(r.wavelength !== undefined ? { wavelength: r.wavelength } : {}),
    });
  });

  const nFree = parameters.filter((p) => !p.fixed && !p.expression).length;
  const weights = shelxWeights(foSq, fcSq, sigma, weightAB.a ?? 0, weightAB.b ?? 0, applied.scale);
  // A nuclear comparison is over the whole indices: a satellite is shown at Fc² = 0 and counts in no statistic.
  const counted = (values: readonly number[] | Float64Array): number[] => Array.from(values).filter((_, i) => !isSatelliteIndex(rows[i]!.h, rows[i]!.k, rows[i]!.l));
  const agreement = total || !rows.some((r) => isSatelliteIndex(r.h, r.k, r.l))
    ? singleCrystalAgreement(foSq, fcSq, sigma, weights, nFree)
    : singleCrystalAgreement(counted(foSq), counted(fcSq), counted(sigma), Float64Array.from(counted(weights)), nFree);
  const scheme = (weightAB.a ?? 0) > 0 || (weightAB.b ?? 0) > 0;
  return { rows: scheme ? rows.map((r, i) => ({ ...r, deltaOverEsd: (r.foSq - r.fcSq) * Math.sqrt(weights[i]!) })) : rows, agreement };
}
