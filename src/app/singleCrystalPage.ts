/**
 * The single-crystal page's operations, one implementation for both of its
 * adapters: the workbench (SingleCrystalWorkbench.tsx), which holds the page
 * in React state, and the Agent's headless page (testSupport/agentHeadless.ts),
 * which holds it in a variable. As powderPage.ts for powder.
 *
 * The page is a value (`SingleCrystalPageModel`): what was loaded and the
 * settings that are saved with a project or change the fit. Every change is a
 * function that returns the next value, every derived quantity (the dataset
 * fitted, the structure fitted, the spec, the comparisons) is read from
 * `pageView`, and the fits take the compute client and return what they found.
 * Nothing here touches React.
 */

import { withoutSatelliteFit } from "@/app/reopenSatelliteFit";
import { withoutMergedSatellitesFit } from "@/app/reopenMergedSatellites";
import { freeingUnties, satelliteBatches, withSatelliteBatchDefaults, type SatelliteBatch } from "@/app/satelliteBatchScale";
import { isSatelliteIndex, satellitesKeptText, satellitesLeftOutText, withoutSatellites, withWholeIndices } from "@/core/diffraction/satellites";
import type { PageRadiation, SingleCrystalWorkspace } from "@/core/project/types";
import { afterFile, afterHand, openedOn, readPageRadiation, savedHydrogensIsotropic, savedPageRadiation, wavelengthFor, type FileSays } from "@/app/pageRadiation";
import { restoreMomentBindings, restoreSingleCrystalParameters, singleCrystalWorkspaceFrom, type ModulatedInputs } from "@/app/projectIo";
import { withoutAmplitude } from "@/core/diffraction/scKernel";
import type { AtomSite, DistanceRestraint, RidingRule, StructureModel } from "@/core/crystal/types";
import { isInversion, keepsBatchesApart, type ExtinctionModel, type OmittedMeasurement, type Radiation, type ResolutionRange, type ShelxWeighting, type SingleCrystalDataset, type SingleCrystalReflection, type TwinLaw } from "@/core/diffraction/types";
import type { ReflectionObsCalc } from "@/core/workflow/obsCalc";
import { isMagneticModelParameterKind, type ParameterBinding, type RefinementOptions, type RefinementParameter, type RefinementResult } from "@/core/refinement/types";
import type { ComputeClient } from "@/workers/computeClient";
import { measurementMerge } from "@/core/diffraction/merge";
import { withoutCrossBatchFit } from "@/app/reopenMergedFit";
import { storedFitDistance } from "@/core/refinement/storedFit";
import { loneBatch,
  SINGLE_CRYSTAL_REFINE_OPTIONS, buildSingleCrystalRefinementProblem, buildSingleCrystalSpec, guidedSingleCrystalParams, improper, inResolution, isOmitted, mergedDataset, optimalScale,
  singleCrystalRefinementComparison, withinResolution, withoutOmitted, type SingleCrystalRefinementComparison,
} from "@/core/workflow/singleCrystalRefinement";
import { EXTINCTION_PARAMETER_LABELS, suggestShelxWeighting, type WeightingSuggestion } from "@/core/diffraction/singleCrystalFactors";
import { isHydrogen, withAdpModel as structureWithAdpModel } from "@/core/crystal/adp";
import { ridingRules, type RidingOptions } from "@/core/crystal/riding";
import { inversionText, invertedModel, invertedRiding, invertedTwinFractions } from "@/core/crystal/inversion";
import { resolveTies, withCurrentTies, withEqualTies, withoutEsd, type EqualTieUpdate, patchedRow, withoutTiedEsds } from "@/core/refinement/constraints";
import { keptRow, withValidUserTies } from "@/app/powderSession";
import { dSpacing } from "@/core/crystal/unitCell";
import type { MagneticModel } from "@/core/magnetic/types";
import { applyMagneticMoments, buildMagneticSingleCrystalProblem, magneticRefinementComparison, optimalMagneticScale, type MagneticRefinementComparison } from "@/core/workflow/magnetic";
import type { ModulatedIon } from "@/core/magnetic/magneticSupercell";
import type { MomentDegeneracy } from "@/core/magnetic/canonicalize";
import { magneticSupercellFit, type SupercellFit } from "@/core/workflow/magneticSupercellFit";
import type { Vec3 } from "@/core/math/types";
import { applyParameters } from "@/core/workflow/apply";
import type { ReportInput } from "@/core/export/report";
import { singleCrystalReportInput, type MagneticExploration } from "@/app/reportInputs";
import { singleCrystalValidation } from "@/core/diagnostics/singleCrystalValidation";
import { singleCrystalChecks, type ValidationVerdict } from "@/core/diagnostics/validationChecks";
import { shelxWeights, singleCrystalAgreement } from "@/core/diffraction/singleCrystalFactors";
import { filterRuleText, filterWarningText } from "@/core/diagnostics/filterWarning";
import { nonPositiveDefiniteSites } from "@/core/crystal/adp";
import type { SingleCrystalLiveState } from "@/agent/port";
import type { FitOptions } from "@/app/magneticStep";
import { noiseOf, type MomentFit } from "@/core/magnetic/momentRestarts";

/** The probe the reflections were measured with: a bare reflection file cannot say, so the user picks it. */
export type Probe = "xray" | "neutron" | "neutron-tof";

/** The ADP model switched to on the page, seeded per site from the ADPs as refined then; null keeps the structure's own. */
export interface AdpSwitch {
  readonly model: "isotropic" | "anisotropic";
  readonly seeds: Readonly<Record<string, AtomSite["adp"]>>;
  readonly hydrogensIsotropic: boolean;
}

/** Batches out of the fitted set: each one's scale against the first batch that is in it, and the scale rows gone with them. */
interface BatchesAside {
  readonly against: ReadonlyMap<number, number>;
  readonly rows: readonly RefinementParameter[];
}

export interface SingleCrystalPageModel {
  /** The structure as loaded (a CIF, a SHELX .ins/.res). */
  readonly loaded: StructureModel;
  /** The measurement as loaded. */
  readonly dataset: SingleCrystalDataset;
  /** The model inverted through the origin (invert_structure), in place of the one loaded. */
  readonly inverted: boolean;
  /** The wavelength in place of the file's (wavelengthFor); null: the file's, else 1.54 Å. */
  readonly wavelength: number | null;
  readonly probe: Probe;
  /** The page's own radiation, beside that of the file on it (pageRadiation.ts). */
  readonly own: PageRadiation;
  readonly extinctionModel: ExtinctionModel;
  /** SHELXL's WGHT a b; null for w = 1/σ². */
  readonly weighting: ShelxWeighting | null;
  /** SHELXL's TWIN laws, each with its fraction row; empty when untwinned. */
  readonly twinLaws: readonly TwinLaw[];
  /** The equivalents merged as SHELXL's MERG 2, or every measurement. */
  readonly merged: boolean;
  /** The batches a merge left without reflections, to come back with their scales when it is undone; not saved. */
  readonly batchesAside?: BatchesAside | null;
  readonly adp: AdpSwitch | null;
  /** Riding hydrogens (SHELXL's AFIX); null when every atom refines on its own. */
  readonly riding: readonly RidingRule[] | null;
  /** SHELXL's DFIX and SADI. */
  readonly restraints: readonly DistanceRestraint[];
  readonly params: readonly RefinementParameter[];
  readonly result: RefinementResult | null;
  /** A magnetic model applied from the symmetry analysis, with its moment rows' bindings. */
  readonly magnetic: MagneticModel | null;
  readonly momentBindings: readonly ParameterBinding[];
  /** SHELX's OMIT filter at |Fo² − Fc²|/σ, and GSAS-II's minimum extinction. */
  readonly filter: { readonly on: boolean; readonly cutoffSigma: number; readonly minExtinction: number | null };
  /** Measurements left out by hand (SHELXL's OMIT h k l). */
  readonly omitted: readonly OmittedMeasurement[];
  /** The resolution range fitted (SHELXL's SHEL). */
  readonly resolution: ResolutionRange;
}

/** The compute client's fits the page runs. */
export type SingleCrystalCompute = Pick<ComputeClient, "refineSingleCrystalParallel" | "refineMagneticParallel" | "refineSingleCrystalMultiStart" | "refineMagneticSingleCrystalMultiStart">;

// ── the page as loaded, or as saved ──────────────────────────────────────────

/**
 * The page on a structure and a measurement: a saved workspace's settings when
 * one is reopened, else what the files and a loaded instrument carry.
 */
export function singleCrystalPage(loaded: StructureModel, dataset: SingleCrystalDataset, opts: { readonly instrumentProbe?: "xray" | "neutron" | undefined; readonly fileSays?: FileSays | undefined; readonly restore?: SingleCrystalWorkspace } = {}): SingleCrystalPageModel {
  // Without a fit of other reflections: equivalents merged across batches, or satellites taken for nuclear reflections (the shell has taken it off already, with its note).
  const r = opts.restore ? withoutMergedSatellitesFit([loaded], withoutSatelliteFit([loaded], withoutCrossBatchFit([loaded], opts.restore).workspace).workspace).workspace : undefined;
  const opened = openedOn(dataset, opts.fileSays, opts.instrumentProbe);
  const seed: SingleCrystalPageModel = {
    loaded,
    dataset,
    inverted: r?.inverted ?? false,
    wavelength: r?.wavelength ?? null,
    probe: r?.probe ?? opened.probe,
    own: r ? readPageRadiation(r, r.probe ?? opened.probe) : opened.own,
    extinctionModel: r?.extinctionModel ?? dataset.extinctionModel ?? "shelx",
    weighting: r?.weighting ?? dataset.weighting ?? null,
    twinLaws: r?.twinLaws ?? dataset.twinLaws ?? [],
    merged: r?.merged ?? false,
    adp: r?.adpModel ? { model: r.adpModel, seeds: {}, hydrogensIsotropic: savedHydrogensIsotropic(r) ?? r.probe === "xray" } : null,
    riding: r?.riding ?? (loaded.riding?.length ? loaded.riding : null),
    restraints: r?.restraints ?? loaded.restraints ?? [],
    params: [],
    result: r?.refinement.lastResult ?? null,
    magnetic: r?.magnetic ?? null,
    momentBindings: r ? restoreMomentBindings(r) : [],
    filter: { on: r?.outlierFilter?.on ?? false, cutoffSigma: r?.outlierFilter?.cutoffSigma ?? 6, minExtinction: r?.outlierFilter?.minExtinction ?? null },
    omitted: r?.omitted ?? [],
    resolution: r?.resolution ?? {},
  };
  // Nuclear rows from the fresh spec, with a saved project's state overlaid by id; its moment rows, which no builder regenerates, appended.
  if (!r) return { ...seed, params: pageView(seed).spec.params };
  // A row an earlier version left behind its tie is brought to what the tie gives, which the plot always had (the owner's decision, 2026-12-21).
  const restored = (page: SingleCrystalPageModel): SingleCrystalPageModel => ({ ...page, params: withCurrentTies(restoreSingleCrystalParameters(pageView(page).spec.params, r)) });
  // A version before 2026-12-27 fitted the satellites on X-rays too: the batch that leads without them has a bound row then.
  const lead = inUse(seed) === seed ? Infinity : pageView(seed).measurement.reflections.reduce((n, x) => Math.min(n, x.batch ?? Infinity), Infinity);
  const withThem = r.refinement.bindings.some((b) => b.parameterId === `bscale_${lead}`);
  const as = withThem ? restored({ ...seed, probe: "neutron" }) : null;
  const page = as ? withSatellitesOf(as, { ...as, probe: seed.probe }) : restored(seed);
  return { ...page, result: withoutTiedEsds(seed.result, page.params) };
}

/** The page as a project saves it; the magnetic dataset and the modulated-moment form are the workbench's. */
export function workspaceOf(m: SingleCrystalPageModel, extra: { readonly magneticDataset?: SingleCrystalDataset | null; readonly modulated: ModulatedInputs }): SingleCrystalWorkspace {
  // The hydrogens' ADP choice goes by the probe it was made on, which a project without it takes for the present one.
  const hydrogens = m.adp?.model === "anisotropic" && m.adp.hydrogensIsotropic !== (m.probe === "xray") ? { hydrogensIsotropic: m.adp.hydrogensIsotropic } : null;
  const radiation = savedPageRadiation(m.own, m.probe, m.wavelength, m.dataset);
  return singleCrystalWorkspaceFrom({
    dataset: m.dataset,
    magneticDataset: extra.magneticDataset ?? null,
    probe: m.probe,
    params: m.params,
    bindings: [...pageView(m).bindings, ...m.momentBindings],
    result: m.result,
    magnetic: m.magnetic,
    filterOn: m.filter.on,
    cutoffSigma: m.filter.cutoffSigma,
    minExtinction: m.filter.minExtinction,
    omitted: m.omitted,
    extinctionModel: m.extinctionModel,
    resolution: m.resolution,
    ...(m.wavelength !== null ? { wavelength: m.wavelength } : {}),
    ...(radiation || hydrogens ? { pageRadiation: { ...radiation, ...hydrogens } } : {}),
    ...(m.riding ? { riding: m.riding } : {}),
    ...(m.weighting ? { weighting: m.weighting } : {}),
    ...(m.twinLaws.length ? { twinLaws: m.twinLaws } : {}),
    ...(m.restraints.length ? { restraints: m.restraints } : {}),
    ...(m.merged ? { merged: m.merged } : {}),
    ...(m.inverted ? { inverted: m.inverted } : {}),
    modulated: extra.modulated,
    adpModel: m.adp?.model ?? null,
  });
}

// ── what the page derives ────────────────────────────────────────────────────

export interface SingleCrystalPageView {
  /** The model inverted through the origin, when it is. */
  readonly inversion: ReturnType<typeof invertedModel> | null;
  /** The structure the page works on: the one loaded, or its inverse. */
  readonly structure: StructureModel;
  /** "the inverted hand of …", when inverted. */
  readonly handText: string | undefined;
  readonly baseWavelength: number;
  readonly radiation: Radiation;
  /** The reflections fitted: the measurement, or its merge. */
  readonly fittedSet: SingleCrystalDataset;
  /** The measurement the fit may take, every equivalent apart: the file's, without its satellites while there is no magnetic model. */
  readonly measurement: SingleCrystalDataset;
  /** How many satellites that leaves out. */
  readonly satellitesInFile: readonly SingleCrystalReflection[];
  readonly satellitesLeftOut: number;
  /** `probedDataset` with the satellites, whether or not they are fitted: what the exports write, and what a moment fit takes. */
  readonly measuredDataset: SingleCrystalDataset;
  /** What the physics runs against: the reflections fitted with the probe, the extinction model, the weights and the twin laws. */
  readonly probedDataset: SingleCrystalDataset;
  /** The structure the fit uses: the ADP model, the riding rules and the restraints applied. */
  readonly fitStructure: StructureModel;
  readonly spec: ReturnType<typeof buildSingleCrystalSpec>;
  readonly bindings: readonly ParameterBinding[];
  /** The structure with the current parameter values applied. */
  readonly refinedStructure: StructureModel;
  /** The comparison over every reflection: the residuals the filter reads. */
  readonly fullComparison: PageComparison;
  readonly omittedDataset: SingleCrystalDataset;
  readonly keptDataset: SingleCrystalDataset;
  /** The reflections the fit runs on: less the omissions, outside the range, and what the filter cuts. */
  readonly activeDataset: SingleCrystalDataset;
  readonly omittedCount: number;
  readonly outsideRange: number;
  readonly excluded: number;
  /** R_int and the redundancy: on the active set, or the measurement as loaded when the fit runs on its merge. */
  readonly merge: ReturnType<typeof measurementMerge>;
  /** The comparison on the reflections fitted, with SHELX's agreement. */
  readonly comparison: PageComparison;
  /** Observed against calculated per reflection; with a magnetic model, the total intensity. */
  readonly obsCalc: readonly ReflectionObsCalc[];
}

/** Observed against calculated, and SHELX's agreement: with a magnetic model, the total intensity, and its two parts. */
type PageComparison = SingleCrystalRefinementComparison & Partial<Pick<MagneticRefinementComparison, "parts">>;

const views = new WeakMap<SingleCrystalPageModel, View>();
let lastView: View | null = null;

/**
 * What the page derives from its model, computed when first read. A quantity
 * whose inputs are the very values of the page viewed last is taken from it,
 * so a change recomputes only what depends on it (as the workbench's
 * `useMemo` chain did).
 */
export function pageView(m: SingleCrystalPageModel): SingleCrystalPageView {
  const model = inUse(m);
  const cached = views.get(model);
  if (cached) return cached;
  const v = new View(model, lastView);
  lastView?.detach();
  lastView = v;
  views.set(model, v);
  return v;
}

const used = new WeakMap<SingleCrystalPageModel, SingleCrystalPageModel>();

/**
 * The page as everything that calculates or counts takes it. X-rays do not see
 * the moments: on them it is the page without its magnetic model, that model's
 * rows and its satellites' omissions, which stay on the page itself for the
 * neutrons.
 */
export function inUse(m: SingleCrystalPageModel): SingleCrystalPageModel {
  if (!m.magnetic || m.probe !== "xray") return m;
  const known = used.get(m);
  if (known) return known;
  const without = { ...m, magnetic: null, momentBindings: [], params: m.params.filter((p) => !isMagneticModelParameterKind(p.kind)), omitted: m.omitted.filter((o) => !isSatelliteIndex(o.h, o.k, o.l)) };
  used.set(m, without);
  return without;
}

/** Said on the page while it keeps a magnetic model it does not use (inUse); null otherwise. */
export function magneticModelIdleText(m: SingleCrystalPageModel): string | null {
  return inUse(m) === m ? null : "The magnetic model is not used with X-rays: it is kept as it is, left out of the calculation, and used again when the page is on neutrons.";
}

const same = (a: readonly unknown[], b: readonly unknown[]): boolean => a.length === b.length && a.every((x, i) => Object.is(x, b[i]));

class View implements SingleCrystalPageView {
  private readonly slots = new Map<string, { readonly deps: readonly unknown[]; readonly value: unknown }>();

  constructor(private readonly m: SingleCrystalPageModel, private base: View | null) {}

  /** This view no longer lends to the next one's predecessor (no chain of views is kept alive). */
  detach(): void {
    this.base = null;
  }

  private memo<T>(key: string, deps: readonly unknown[], make: () => T): T {
    const own = this.slots.get(key);
    if (own) return own.value as T;
    const lent = this.base?.slots.get(key);
    const value = lent && same(lent.deps, deps) ? (lent.value as T) : make();
    this.slots.set(key, { deps, value });
    return value;
  }

  get inversion(): ReturnType<typeof invertedModel> | null {
    const { loaded, inverted } = this.m;
    return this.memo("inversion", [loaded, inverted], () => (inverted ? invertedModel(loaded) : null));
  }

  get structure(): StructureModel {
    return this.inversion?.structure ?? this.m.loaded;
  }

  get handText(): string | undefined {
    const inv = this.inversion;
    return inv ? inversionText(this.m.loaded, inv) : undefined;
  }

  get baseWavelength(): number {
    return wavelengthIn(this.m.dataset, this.m.wavelength);
  }

  get radiation(): Radiation {
    const { probe } = this.m;
    const wl = this.baseWavelength;
    return this.memo("radiation", [probe, wl], () => radiationOf(probe, wl));
  }

  get measurement(): SingleCrystalDataset {
    const { dataset, magnetic } = this.m;
    const nuclearOnly = magnetic === null;
    return this.memo("measurement", [dataset, nuclearOnly], () => (nuclearOnly ? withoutSatellites(withWholeIndices(dataset)) : withWholeIndices(dataset)));
  }

  /** The file's satellites as loaded, whether the fit takes them or not. */
  get satellitesInFile(): readonly SingleCrystalReflection[] {
    const { dataset } = this.m;
    return this.memo("satellitesInFile", [dataset], () => withWholeIndices(dataset).reflections.filter((r) => isSatelliteIndex(r.h, r.k, r.l)));
  }

  get satellitesLeftOut(): number {
    return this.m.dataset.reflections.length - this.measurement.reflections.length;
  }

  /** These measurements, or their merged equivalents. */
  private merged(name: string, data: SingleCrystalDataset): SingleCrystalDataset {
    const { merged } = this.m;
    const ops = this.structure.spaceGroup.operations;
    // Under a magnetic model the satellites stay as measured (mergedDataset's satellitesApart); and always in the set with them
    // ("everySet": the exports, a moment fit, the supercell panel), whose satellites the nuclear fit does not take.
    const apart = this.m.magnetic !== null || name === "everySet";
    return this.memo(name, [data, merged, ops, apart], () => (merged ? mergedDataset(data, ops, { satellitesApart: apart }) : data));
  }

  get fittedSet(): SingleCrystalDataset {
    return this.merged("fittedSet", this.measurement);
  }

  get probedDataset(): SingleCrystalDataset {
    return this.probed("probed", this.fittedSet);
  }

  get measuredDataset(): SingleCrystalDataset {
    if (this.satellitesLeftOut === 0) return this.probedDataset;
    const { dataset } = this.m;
    return this.probed("measured", this.merged("everySet", this.memo("every", [dataset], () => withWholeIndices(dataset))));
  }

  /** The set under the page's radiation, extinction model, weights and twin laws. */
  private probed(name: string, fitted: SingleCrystalDataset): SingleCrystalDataset {
    const { extinctionModel, weighting, twinLaws } = this.m;
    const radiation = this.radiation;
    return this.memo(name, [fitted, radiation, extinctionModel, weighting, twinLaws], () => {
      // The page's weights and twin laws replace any the file carried.
      const { weighting: _w, twinLaws: _t, ...rest } = fitted;
      return { ...rest, radiation, extinctionModel, ...(weighting ? { weighting } : {}), ...(twinLaws.length ? { twinLaws } : {}) };
    });
  }

  get fitStructure(): StructureModel {
    const { adp, riding, restraints } = this.m;
    const structure = this.structure;
    return this.memo("fitStructure", [structure, adp, riding, restraints], () => fitStructureOf(structure, adp, riding, restraints));
  }

  get spec(): ReturnType<typeof buildSingleCrystalSpec> {
    const fit = this.fitStructure;
    // The rows follow the reflections fitted: a batch of satellites alone has no scale while there is no magnetic model (withMagneticModel).
    const probed = this.probedDataset;
    return this.memo("spec", [fit, probed], () => buildSingleCrystalSpec(fit, probed, { extinction: 0 }));
  }

  get bindings(): readonly ParameterBinding[] {
    return this.spec.bindings;
  }

  get refinedStructure(): StructureModel {
    const { params } = this.m;
    const fit = this.fitStructure;
    const bindings = this.bindings;
    // A tied row at the value its tie gives, as the fit and the plot take it: its own is stale after its leader is edited, or a reset.
    return this.memo("refined", [fit, params, bindings], () => applyParameters(fit, bindings, resolveTies(params, Object.fromEntries(params.map((p) => [p.id, p.value])))).model);
  }

  /** The comparison of these reflections with the page's model: the total intensity when it has a magnetic part. */
  private compared(name: string, data: SingleCrystalDataset): PageComparison {
    const { params, magnetic, momentBindings } = this.m;
    const fit = this.fitStructure;
    const bindings = this.bindings;
    return magnetic
      ? this.memo(name, [fit, data, params, bindings, magnetic, momentBindings], () => magneticRefinementComparison(fit, magnetic, data, params, [...bindings, ...momentBindings]))
      : this.memo(name, [fit, data, params, bindings, null, null], () => singleCrystalRefinementComparison(fit, data, params, bindings));
  }

  get fullComparison(): PageComparison {
    return this.compared("fullComparison", this.probedDataset);
  }

  get omittedDataset(): SingleCrystalDataset {
    const { omitted } = this.m;
    const probed = this.probedDataset;
    return this.memo("omitted", [probed, omitted], () => withoutOmitted(probed, omitted));
  }

  get keptDataset(): SingleCrystalDataset {
    const { resolution } = this.m;
    const omitted = this.omittedDataset;
    const cell = this.structure.cell;
    return this.memo("kept", [omitted, cell, resolution], () => withinResolution(omitted, cell, resolution));
  }

  get activeDataset(): SingleCrystalDataset {
    const { filter, omitted, resolution } = this.m;
    const kept = this.keptDataset;
    if (!filter.on || (filter.cutoffSigma <= 0 && filter.minExtinction === null)) return kept;
    const probed = this.probedDataset;
    const full = this.fullComparison;
    const cell = this.structure.cell;
    return this.memo("active", [probed, kept, omitted, cell, resolution, filter, full], () => ({
      ...probed,
      reflections: probed.reflections.filter((r, i) => {
        if (isOmitted(r, omitted) || !inResolution(r, cell, resolution)) return false;
        const row = full.rows[i];
        return (filter.cutoffSigma <= 0 || Math.abs(row?.deltaOverSigma ?? 0) <= filter.cutoffSigma) && (filter.minExtinction === null || (row?.extinction ?? 1) >= filter.minExtinction);
      }),
    }));
  }

  get omittedCount(): number {
    return this.probedDataset.reflections.length - this.omittedDataset.reflections.length;
  }

  get outsideRange(): number {
    return this.omittedDataset.reflections.length - this.keptDataset.reflections.length;
  }

  get excluded(): number {
    return this.keptDataset.reflections.length - this.activeDataset.reflections.length;
  }

  get merge(): ReturnType<typeof measurementMerge> {
    const source = this.m.merged ? this.measurement : this.activeDataset;
    const ops = this.structure.spaceGroup.operations;
    const apart = keepsBatchesApart(this.probedDataset);
    // Under a magnetic model the satellites are never averaged by the nuclear class: the merge's statistics (R_int, R_σ, redundancy,
    // the counts) are of the nuclear reflections, before merging and after.
    const nuclearOnly = this.m.magnetic !== null;
    return this.memo("merge", [source, ops, nuclearOnly], () =>
      measurementMerge(source.reflections.filter((r) => !nuclearOnly || !isSatelliteIndex(r.h, r.k, r.l)).map((r) => ({ h: r.h, k: r.k, l: r.l, intensity: r.iObs, sigma: r.sigma ?? 0, ...(apart && r.batch !== undefined ? { batch: r.batch } : {}) })), ops),
    );
  }

  get comparison(): PageComparison {
    const cut = (this.m.filter.on && this.excluded > 0) || this.omittedCount > 0 || this.outsideRange > 0;
    return cut ? this.compared("comparison", this.activeDataset) : this.fullComparison;
  }

  get obsCalc(): readonly ReflectionObsCalc[] {
    const cell = this.structure.cell;
    const comparison = this.comparison;
    const apart = keepsBatchesApart(this.probedDataset);
    return this.memo("obsCalc", [cell, comparison, apart], () =>
      comparison.rows.map((r, i) => ({
        kind: comparison.parts && comparison.parts.magnetic[i]! > comparison.parts.nuclear[i]! ? ("magnetic" as const) : ("nuclear" as const),
        h: r.h, k: r.k, l: r.l,
        d: dSpacing(cell, r.h, r.k, r.l),
        iObs: r.foSq, iCalc: r.fcSq,
        // A time-of-flight run is not kept apart.
        ...(apart && r.batch !== undefined ? { batch: r.batch } : {}),
        ...(r.sigma > 0 ? { sigma: r.sigma } : {}),
      })),
    );
  }
}

/** The wavelength of these reflections with one in place of the file's, if any. */
const wavelengthIn = (dataset: SingleCrystalDataset, instead: number | null): number => instead ?? ("wavelength" in dataset.radiation ? dataset.radiation.wavelength : undefined) ?? 1.54;

function radiationOf(probe: Probe, wavelength: number): Radiation {
  if (probe === "neutron-tof") return { kind: "neutron-tof" };
  if (probe === "xray") return { kind: "xray", wavelength, polarization: 0.5 };
  return { kind: "neutron", wavelength };
}

/** The structure the fit uses: the page's ADP model, riding rules and restraints in place of the file's. */
function fitStructureOf(structure: StructureModel, adp: AdpSwitch | null, riding: readonly RidingRule[] | null, restraints: readonly DistanceRestraint[]): StructureModel {
  const withAdp = adp ? structureWithAdpModel({ ...structure, sites: structure.sites.map((site) => ({ ...site, adp: adp.seeds[site.label] ?? site.adp })) }, adp.model, { hydrogensIsotropic: adp.hydrogensIsotropic }) : structure;
  const { riding: _r, restraints: _x, ...rest } = withAdp;
  return { ...rest, ...(riding ? { riding } : {}), ...(restraints.length ? { restraints } : {}) };
}

/** The ADP model of a structure's sites, as the Agent reads it. */
function adpModelOf(s: StructureModel): "isotropic" | "anisotropic" | "mixed" {
  // Hydrogens that stay isotropic under an anisotropic model (X-ray) do not make it mixed.
  const heavy = s.sites.filter((site) => !isHydrogen(site));
  const aniso = heavy.filter((site) => site.adp.kind === "anisotropic").length;
  return aniso === 0 ? (s.sites.some((site) => site.adp.kind === "anisotropic") ? "mixed" : "isotropic") : aniso === heavy.length ? "anisotropic" : "mixed";
}

/** Whether two twin laws are the same matrix. */
function sameTwinLaw(a: TwinLaw | undefined, b: TwinLaw | undefined): boolean {
  return !!a && !!b && a.matrix.every((row, i) => row.every((v, j) => Math.round(v) === Math.round(b.matrix[i]![j]!)));
}

/** The rows a rebuilt spec gives, each keeping its value and state where the old set had it (unless `fresh` says it starts anew); the moment rows kept. */
function rebuiltRows(m: SingleCrystalPageModel, specParams: readonly RefinementParameter[], fresh: (p: RefinementParameter) => boolean = () => false, adjust: (row: RefinementParameter, p: RefinementParameter) => RefinementParameter = (row) => row): RefinementParameter[] {
  const kept = new Map(m.params.map((p) => [p.id, p]));
  const ids = new Set(specParams.map((p) => p.id));
  // Each tied row at its tie's value before a tie whose leader is gone is released at it.
  return withValidUserTies(withCurrentTies([
    ...specParams.map((p) => adjust(keptRow(p, fresh(p) ? undefined : kept.get(p.id)), p)),
    // The scale of a batch the fitted set does not hold now rides along, held (heldBatchRows).
    ...heldBatchRows(m, ids),
    ...m.params.filter((p) => isMagneticModelParameterKind(p.kind)),
  ]));
}

const hasSatellites = (d: SingleCrystalDataset): boolean => d.reflections.some((r) => isSatelliteIndex(r.h, r.k, r.l));

/** The batch a scale row is of. */
const batchOfRow = (id: string): number | null => { const n = /^bscale_(\d+)$/.exec(id); return n ? Number(n[1]) : null; };

/**
 * The scale rows of batches of the file that the fitted set does not hold now
 * (a batch of satellites alone without a magnetic model, of absences alone when
 * merged), against the batch that leads: held and bound to nothing, so that a
 * fit leaves them, a moment fit takes them (heldBatchBindings), and a project
 * keeps them. `specIds` are the rows the fitted set has.
 */
function heldBatchRows(m: SingleCrystalPageModel, specIds: ReadonlySet<string>): RefinementParameter[] {
  const inFile = new Set(m.dataset.reflections.flatMap((r) => (r.batch !== undefined ? [r.batch] : [])));
  return m.params.filter((p) => p.kind === "batchScale" && !specIds.has(p.id) && inFile.has(batchOfRow(p.id) ?? Number.NaN));
}

/** The bindings of the held batch rows, for a fit that takes those batches' reflections: a moment fit, the supercell panel. */
function heldBatchBindings(m: SingleCrystalPageModel, targetId: string): ParameterBinding[] {
  const v = pageView(m);
  return heldBatchRows(m, new Set(v.spec.params.map((p) => p.id))).map((p) => ({ parameterId: p.id, kind: "batchScale", targetId, targetKey: String(batchOfRow(p.id)) }));
}

// ── the changes ──────────────────────────────────────────────────────────────

/** Free or fix rows by id. */
export function withFixed(m: SingleCrystalPageModel, changes: readonly { readonly id: string; readonly fixed: boolean }[]): SingleCrystalPageModel {
  const fixed = new Map(changes.map((c) => [c.id, c.fixed]));
  return { ...m, params: m.params.map((p) => (fixed.has(p.id) ? { ...p, fixed: fixed.get(p.id)! } : p)) };
}

/** One row edited in the parameter panel; the rows tied to it follow. */
export function withParameter(m: SingleCrystalPageModel, id: string, patch: Partial<RefinementParameter>): SingleCrystalPageModel {
  // A value edited, and those that follow it, lose an esd they carried; the fit's, on the page, goes with it (editedSinceFit).
  return { ...m, params: withCurrentTies(m.params.map((p) => (p.id === id ? patchedRow(p, patch) : p))) };
}

/** Values back to their starting values (these ids, or every one), without their esds, every row kept; a tied row goes where its tie does; the last fit cleared when every row is reset (a reset of some rows is an edit of those). Tied rows alone: nothing to reset, and the page is as it was. */
export function withReset(m: SingleCrystalPageModel, ids?: readonly string[]): SingleCrystalPageModel {
  // The rows of a magnetic model that is not in use stay (inUse).
  const kept = new Set(inUse(m) === m ? [] : m.params.filter((p) => isMagneticModelParameterKind(p.kind)));
  const only = ids ? new Set(ids) : null;
  if (only && !m.params.some((p) => only.has(p.id) && !p.expression)) return m;
  return {
    ...m,
    params: withCurrentTies(m.params.map((p) => (kept.has(p) || (only && !only.has(p.id)) ? p : { ...withoutEsd(p), value: p.initialValue }))),
    // A reset of some rows is an edit of those rows: the fit stays, and they and their followers have no esd of it (editedSinceFit).
    ...(only ? {} : { result: null }),
  };
}

/**
 * Every site's ADP model: one B per site, or the symmetry-allowed U tensor,
 * seeded from the ADPs as refined so far; the new rows enter fixed, the other
 * rows keep their values and choices. The same model is no change.
 */
export function withAdpModel(m: SingleCrystalPageModel, anisotropic: boolean): SingleCrystalPageModel {
  const v = pageView(m);
  const model = anisotropic ? "anisotropic" : "isotropic";
  if (model === adpModelOf(v.fitStructure)) return m;
  // On X-ray data the hydrogens stay isotropic; neutrons see them as well as any atom.
  const adp: AdpSwitch = { model, seeds: Object.fromEntries(v.refinedStructure.sites.map((site) => [site.label, site.adp])), hydrogensIsotropic: m.probe === "xray" };
  const fresh = buildSingleCrystalSpec(fitStructureOf(v.structure, adp, m.riding, m.restraints), v.probedDataset, { extinction: 0 }).params;
  // The new ADP rows start (and reset) at the refined values, their ties gone.
  return { ...m, adp, params: rebuiltRows(m, fresh, (p) => p.kind === "bIso" || p.kind === "uAniso"), result: null };
}

/**
 * Another probe or wavelength, set by hand. The scale restarts from its best
 * value under the new physics and the last fit is cleared (atRadiation).
 * Throws the reason when an element has no value for the probe.
 */
export function withRadiation(m: SingleCrystalPageModel, update: { readonly probe?: Probe; readonly wavelength?: number }): SingleCrystalPageModel {
  const probe = update.probe ?? m.probe;
  if (probe === m.probe && (update.wavelength ?? pageView(m).baseWavelength) === pageView(m).baseWavelength) return m;
  const why = radiationRefusal(m.loaded, probe);
  if (why) throw new Error(why);
  return atRadiation(m, afterHand(m.own, probe, m.dataset, update), probe);
}

/** Why these atoms cannot be calculated with a probe: an element or isotope the tables do not have; null: they can. */
export function radiationRefusal(structure: StructureModel, probe: Probe): string | null {
  const missing = withoutAmplitude(structure, radiationOf(probe, 1));
  if (missing.length === 0) return null;
  const [what, use] = probe === "xray" ? ["X-ray form factor", "X-rays"] : ["neutron scattering length", "neutrons"];
  return `MATERIA has no ${what} for ${missing.join(", ")}, so ${use} cannot be used for this structure. Nothing on the page was changed`;
}

/** Why another reflection file cannot go on the page (radiationRefusal), asked before anything changes. */
export function fileRefusal(m: SingleCrystalPageModel, dataset: SingleCrystalDataset, says?: FileSays, instrument?: "xray" | "neutron"): string | null {
  return radiationRefusal(m.loaded, afterFile(m.own, dataset, says, instrument).probe);
}

/** The page at the radiation this comes to, its satellites in the fit or out of it as its magnetic model is; `was`: what it had, when its reflections have changed since. */
function atRadiation(m: SingleCrystalPageModel, own: PageRadiation, probe: Probe, was: Radiation = pageView(m).radiation): SingleCrystalPageModel {
  const next = withSatellitesOf(m, { ...m, own, probe, wavelength: wavelengthFor(own, probe, m.dataset) });
  const now = pageView(next).radiation;
  if (now.kind === was.kind && ("wavelength" in now ? now.wavelength : null) === ("wavelength" in was ? was.wavelength : null)) return next;
  return { ...withBestScale(next), result: null };
}

/**
 * A free overall scale at its best value for the model as it is: over what the
 * omissions and the range leave, then over what the filter leaves at that
 * value. The filter judges by the scale: at the one of the radiation before it
 * would cut what fits, down to every reflection. A few grossly wrong
 * measurements can pull the first value far off; where the filter leaves less
 * than half at it, the middle ratio of observed to calculated is the first
 * value if the filter leaves more there. A held scale stays.
 */
function withBestScale(m: SingleCrystalPageModel): SingleCrystalPageModel {
  const free = (p: RefinementParameter): boolean => p.kind === "scale" && !p.fixed && !p.expression;
  const row = m.params.find(free);
  if (!row) return m;
  const { magnetic, momentBindings, params } = inUse(m);
  const { fitStructure, bindings, keptDataset } = pageView(m);
  const at = (k: number | null): SingleCrystalPageModel => (k === null ? m : { ...m, params: withCurrentTies(m.params.map((p) => (free(p) ? { ...p, value: k } : p))) });
  const over = (data: SingleCrystalDataset): SingleCrystalPageModel =>
    at(magnetic ? optimalMagneticScale(fitStructure, magnetic, data, params, [...bindings, ...momentBindings]) : optimalScale(fitStructure, data, params, bindings));
  const left = (page: SingleCrystalPageModel): SingleCrystalDataset => pageView(page).activeDataset;
  let first = over(keptDataset);
  if (!m.filter.on) return first;
  if (left(first).reflections.length < keptDataset.reflections.length / 2) {
    const middle = middleRatio(first);
    const other = middle > 0 ? at(middle * first.params.find((p) => p.id === row.id)!.value) : first;
    if (left(other).reflections.length > left(first).reflections.length) first = other;
  }
  return left(first).reflections.length > 0 ? over(left(first)) : first;
}

/** The median of observed over calculated intensity in the fit, weak reflections (calculated below a tenth of the mean) aside; 0 without any. */
function middleRatio(m: SingleCrystalPageModel): number {
  const { probedDataset, keptDataset, fullComparison } = pageView(m);
  const kept = new Set(keptDataset.reflections);
  const rows = probedDataset.reflections.flatMap((r, i) => (kept.has(r) ? [{ iObs: r.iObs, calc: fullComparison.rows[i]!.fcSq }] : []));
  const mean = rows.reduce((sum, r) => sum + r.calc, 0) / rows.length;
  const ratios = rows.filter((r) => r.calc > 0 && r.calc >= 0.1 * mean).map((r) => r.iObs / r.calc).sort((a, b) => a - b);
  return ratios[Math.floor(ratios.length / 2)] ?? 0;
}

/**
 * The hydrogens ride on their parents (rules set from the structure as
 * refined now), or refine on their own again; their own rows leave the fit
 * (or come back, fixed, at the loaded positions). `message`: hydrogens left
 * out, or why nothing changed.
 */
export function withRiding(m: SingleCrystalPageModel, on: boolean, options?: RidingOptions): { readonly model: SingleCrystalPageModel; readonly message: string | null } {
  const v = pageView(m);
  const rules = on ? ridingRules({ ...v.refinedStructure, riding: [] }, options) : null;
  if (rules && rules.rules.length === 0) return { model: m, message: "no hydrogen is bonded to an atom of this model" };
  const riding = rules ? rules.rules : null;
  const fresh = buildSingleCrystalSpec(fitStructureOf(v.structure, m.adp, riding, m.restraints), v.probedDataset, { extinction: 0 }).params;
  return {
    model: { ...m, riding, params: rebuiltRows(m, fresh), result: null },
    message: rules && rules.unbonded.length ? `not riding (no parent in bonding distance): ${rules.unbonded.join(", ")}` : null,
  };
}

/** SHELXL's weighting scheme; null (or 0 0) for w = 1/σ². The fit's weights change, so the last fit is cleared. */
export function withWeighting(m: SingleCrystalPageModel, next: ShelxWeighting | null): SingleCrystalPageModel {
  const weighting = next && (next.a > 0 || next.b > 0) ? { a: next.a, b: next.b } : null;
  if (weighting?.a === m.weighting?.a && weighting?.b === m.weighting?.b) return m;
  return { ...m, weighting, result: null };
}

/**
 * The twin laws (SHELXL's TWIN): each brings its fraction row (BASF; the
 * Flack x for the inversion twin). A law that stays where it was keeps its
 * fraction and its free or fixed state; a new one starts at 0.1. The last fit
 * is cleared.
 */
export function withTwinLaws(m: SingleCrystalPageModel, next: readonly TwinLaw[]): SingleCrystalPageModel {
  const v = pageView(m);
  const { twinLaws: _, ...rest } = v.probedDataset;
  const fresh = buildSingleCrystalSpec(v.fitStructure, next.length ? { ...rest, twinLaws: next } : rest, { extinction: 0 }).params;
  const stays = (id: string): boolean => {
    const i = Number(/^twin_(\d+)$/.exec(id)?.[1] ?? 0) - 1;
    return i >= 0 && sameTwinLaw(m.twinLaws[i], next[i]);
  };
  return { ...m, twinLaws: next, params: rebuiltRows(m, fresh, (p) => p.kind === "twinFraction" && !stays(p.id)), result: null };
}

/**
 * Ties: rows held to a leader's value, a disorder's second occupancy to one
 * minus the first, or released at the value the tie gave. The last fit stays,
 * without the esds these rows had of their own.
 */
export function withParameterTies(m: SingleCrystalPageModel, update: EqualTieUpdate): SingleCrystalPageModel {
  const params = withCurrentTies(withValidUserTies(withEqualTies(withCurrentTies(m.params), update)));
  return { ...m, params, result: withoutTiedEsds(m.result, params, update.release) };
}

/**
 * The model inverted through the origin, as SHELXL's MOVE 1 1 1 −1 with the
 * space group changed to its enantiomorph: the positions as refined go to
 * s − x (their shifts change sign), the riding groups are placed afresh, the
 * restraints follow their atoms' images, and a twin with both hands keeps its
 * fit (each domain takes the place of its inverse). Called again, it returns
 * to the hand as loaded. The last fit is cleared. Throws with a magnetic model
 * applied, or for a centrosymmetric group.
 */
export function withHand(m: SingleCrystalPageModel): { readonly model: SingleCrystalPageModel; readonly text: string } {
  if (m.magnetic) throw new Error("a magnetic model is applied: invert the structure before applying it");
  const v = pageView(m);
  // One transform both ways, the one that takes the model as loaded to its inverse: the round trip is exact.
  const forward = invertedModel(m.loaded);
  const total = forward.shift.map((x, i) => x + forward.translation[i]!) as unknown as typeof forward.shift;
  const flip = invertedModel(v.fitStructure, { total });
  const riding = m.riding ? invertedRiding(m.riding, invertedModel(v.refinedStructure, { total }).structure) : null;
  const nextFit = { ...flip.structure, ...(riding ? { riding } : {}) };
  const fresh = buildSingleCrystalSpec(nextFit, v.probedDataset, { extinction: 0 }).params;
  const old = new Map(m.params.map((p) => [p.id, p]));
  const lawOf = (id: string): number => Number(v.bindings.find((b) => b.parameterId === id && b.kind === "twinFraction")?.targetKey ?? 0) - 1;
  const fractions = m.twinLaws.map((_, i) => m.params.find((p) => p.kind === "twinFraction" && lawOf(p.id) === i)?.value ?? 0);
  const twins = invertedTwinFractions(m.twinLaws, fractions);
  const params = rebuiltRows(m, fresh, () => false, (row, p) => {
    // A shift moves the inverted site the other way; a torsion and a twin fraction take their new values.
    if (p.kind === "positionShift") return { ...row, value: -(old.get(p.id)?.value ?? 0) };
    if (p.kind === "ridingTorsion") return { ...row, value: p.value, initialValue: p.value };
    if (p.kind === "twinFraction") return { ...row, value: twins[lawOf(p.id)] ?? row.value };
    return row;
  });
  return {
    model: { ...m, riding, restraints: flip.structure.restraints ?? [], inverted: !m.inverted, params, result: null },
    text: m.inverted ? "back to the model as loaded" : inversionText(m.loaded, forward),
  };
}

/** The distance restraints, replaced as a whole: they change what the fit minimizes, so the last fit is cleared. */
export function withRestraints(m: SingleCrystalPageModel, next: readonly DistanceRestraint[]): SingleCrystalPageModel {
  return { ...m, restraints: next, result: null };
}

/**
 * The merged equivalents (SHELXL's MERG 2, within a batch) or every
 * measurement. The rows keep their values and states, a batch's scale too: when
 * the first batch holds absences alone, which a merge leaves out, the next one
 * leads, on the overall scale, and gives the lead back when the merge is
 * undone. The omissions (which named the other set's reflections) are cleared, and so is
 * the last fit.
 */
export function withMerged(m: SingleCrystalPageModel, on: boolean): SingleCrystalPageModel {
  if (on === m.merged) return m;
  const v = pageView(m);
  const set = on ? mergedDataset(v.measurement, v.structure.spaceGroup.operations, { satellitesApart: inUse(m).magnetic !== null }) : v.measurement;
  const fresh = buildSingleCrystalSpec(v.fitStructure, { ...v.probedDataset, reflections: set.reflections }, { extinction: 0 }).params;
  const { params, aside } = withBatchesOf(m, rebuiltRows(m, fresh), batchesNamed(v.fittedSet, v.measurement), batchesNamed(set, v.measurement));
  return { ...m, merged: on, params, omitted: [], result: null, batchesAside: aside };
}

/**
 * A fitted set's reflections with their batches, for the batch rows' bookkeeping: a merge of reflections all of one batch gives them
 * no number (as #275 merges a file of one batch), so a merged set without one takes that batch from the measurement it came from.
 * The fit itself is not given these numbers: a lone batch has no scale row of its own.
 */
function batchesNamed(set: SingleCrystalDataset, measurement: SingleCrystalDataset): readonly SingleCrystalReflection[] {
  if (!set.merged || set.reflections.some((r) => r.batch !== undefined)) return set.reflections;
  const lone = loneBatch(measurement.reflections);
  return lone === undefined ? set.reflections : set.reflections.map((r) => ({ ...r, batch: lone }));
}

/**
 * The scale rows for a fitted set with other batches in it: every batch keeps
 * its own scale k·k_b, k the overall one and k_b its row (1 for the first batch,
 * which has none).
 */
function withBatchesOf(m: SingleCrystalPageModel, rows: readonly RefinementParameter[], before: readonly SingleCrystalReflection[], after: readonly SingleCrystalReflection[]): { readonly params: readonly RefinementParameter[]; readonly aside: BatchesAside | null } {
  const batchesOf = (rs: readonly SingleCrystalReflection[]): number[] => [...new Set(rs.flatMap((r) => (r.batch !== undefined ? [r.batch] : [])))].sort((a, b) => a - b);
  const [was, now] = [batchesOf(before), batchesOf(after)];
  const held = m.batchesAside ?? null;
  if (was.join() === now.join() || was.length === 0 || now.length === 0) return { params: rows, aside: held };
  const id = (b: number): string => `bscale_${b}`;
  const old = new Map(m.params.map((p) => [p.id, p]));
  // Each batch's scale against the first one before: the held rows of batches not fitted then (a saved project keeps them), those set aside in this session, the rows of those fitted.
  const heldRows = m.params.filter((p) => p.kind === "batchScale" && !was.includes(batchOfRow(p.id) ?? Number.NaN));
  const against = new Map<number, number>([...heldRows.map((p) => [batchOfRow(p.id)!, p.value] as const), ...(held?.against ?? []), ...was.map((b) => [b, old.get(id(b))?.value ?? 1] as const)]);
  const lead = against.get(now[0]!) ?? 1;
  // A row's own state (free or held) as it was while its batch was fitted: what this session set aside wins over the held row.
  const saved = new Map([...m.params.filter((p) => p.kind === "batchScale"), ...(held?.rows ?? [])].map((p) => [p.id, p]));
  const inFile = new Set(m.dataset.reflections.flatMap((r) => (r.batch !== undefined ? [r.batch] : [])));
  const gone = [...against.keys()].filter((b) => !now.includes(b));
  const params = rows.flatMap((p) => {
    if (p.expression) return [p];
    if (p.kind === "scale" || p.kind === "magneticScale") return [{ ...p, value: p.value * lead }];
    const b = p.kind === "batchScale" ? batchOfRow(p.id) : null;
    // A batch not fitted now: held below.
    if (b !== null && gone.includes(b)) return [];
    if (b === null || !now.includes(b)) return [p];
    // The batch that leads now has no row: the overall scale is its.
    if (b === now[0]) return [];
    const kept = saved.get(p.id);
    // Its scale against the batch that leads now, where it is known; free or held as it was.
    return [{ ...p, ...(kept ? { fixed: kept.fixed } : {}), value: against.has(b) ? against.get(b)! / lead : p.value }];
  });
  const template = (b: number): RefinementParameter => ({ id: id(b), label: `batch ${b} scale`, kind: "batchScale", value: 1, initialValue: 1, min: 0.2, max: 5, fixed: true });
  const heldNow = gone.filter((b) => inFile.has(b)).map((b): RefinementParameter => {
    const { esd: _e, expression: _x, group: _g, ...row } = old.get(id(b)) ?? template(b);
    return { ...row, value: against.get(b)! / lead, fixed: true };
  });
  // What this session remembers of the rows that are no longer fitted (held now, or the batch that leads): whether they were free.
  const remembered = [...saved.values()].filter((p) => !params.some((q) => q.id === p.id));
  return { params: [...params, ...heldNow], aside: gone.length || remembered.length ? { against: new Map(gone.map((b) => [b, against.get(b)! / lead])), rows: remembered } : null };
}

/** Another extinction model: its parameter is another quantity, so it restarts at 0 (none), as on load. */
export function withExtinctionModel(m: SingleCrystalPageModel, model: ExtinctionModel): SingleCrystalPageModel {
  if (model === m.extinctionModel) return m;
  return {
    ...m,
    extinctionModel: model,
    params: withCurrentTies(m.params.map((p) => (p.kind === "extinction" ? { ...p, label: EXTINCTION_PARAMETER_LABELS[model], value: 0, initialValue: 0 } : p))),
    result: null,
  };
}

/** The resolution range fitted; a limit given as null opens that end, one not given stays. */
export function withResolution(m: SingleCrystalPageModel, update: { readonly dMin?: number | null; readonly dMax?: number | null }): SingleCrystalPageModel {
  const end = (next: number | null | undefined, was: number | undefined): number | undefined => (next === undefined ? was : next ?? undefined);
  const dMin = end(update.dMin, m.resolution.dMin);
  const dMax = end(update.dMax, m.resolution.dMax);
  return { ...m, resolution: { ...(dMin !== undefined ? { dMin } : {}), ...(dMax !== undefined ? { dMax } : {}) } };
}

/** The measurements left out by hand, replaced as a whole; those of a magnetic model that is not in use stay (inUse). */
export function withOmitted(m: SingleCrystalPageModel, next: readonly OmittedMeasurement[]): SingleCrystalPageModel {
  const shown = inUse(m).omitted;
  return { ...m, omitted: shown === m.omitted ? next : [...next, ...m.omitted.filter((o) => !shown.includes(o))] };
}

/** The OMIT filter: on or off, its cutoff in σ, and its extinction cut (null removes it). */
export function withOutlierFilter(m: SingleCrystalPageModel, update: { readonly on?: boolean; readonly cutoffSigma?: number; readonly minExtinction?: number | null }): SingleCrystalPageModel {
  return {
    ...m,
    filter: {
      on: update.on ?? m.filter.on,
      cutoffSigma: update.cutoffSigma ?? m.filter.cutoffSigma,
      minExtinction: update.minExtinction === undefined ? m.filter.minExtinction : update.minExtinction,
    },
  };
}

/**
 * A magnetic model from the symmetry step, or none: its bindings kept and its
 * moment rows (free as the step's fit frees them: magneticStep.ts, handoff)
 * put in place of any earlier magnetic rows, so the fit and the parameter
 * panel carry them with the nuclear ones. A file with satellites is fitted
 * with them under a model and without them under none: the last fit, of the
 * other set, goes when a model comes or goes.
 */
export function withMagneticModel(m: SingleCrystalPageModel, magnetic: MagneticModel | null, momentParams: readonly RefinementParameter[] = [], momentBindings: readonly ParameterBinding[] = []): SingleCrystalPageModel {
  const next: SingleCrystalPageModel = {
    ...m,
    magnetic,
    momentBindings: magnetic ? momentBindings : [],
    // The whole magnetic model is replaced — k rows included, never orphaned.
    params: withCurrentTies([...m.params.filter((p) => !isMagneticModelParameterKind(p.kind)), ...(magnetic ? momentParams : [])]),
  };
  // Without a model the satellites leave the fit, and with them their omissions (as another set's omissions go when the merge or the data change).
  if (magnetic === null && m.magnetic && hasSatellites(m.dataset)) Object.assign(next, { omitted: m.omitted.filter((o) => !isSatelliteIndex(o.h, o.k, o.l)) });
  const moved = withSatellitesOf(m, next);
  return moved === next ? next : { ...moved, result: null };
}

/** Without what the page keeps of other reflections than these, which it fits: a row that rides along for the batch that leads, and a value or state set aside where a row says one now. */
function withBatchRowsAsTheyStand(m: SingleCrystalPageModel, fitted: readonly SingleCrystalReflection[]): SingleCrystalPageModel {
  const batches = new Set(fitted.flatMap((r) => (r.batch !== undefined ? [r.batch] : [])));
  const lead = [...batches].reduce((a, b) => Math.min(a, b), Infinity);
  const params = m.params.filter((p) => p.id !== `bscale_${lead}`);
  const aside = m.batchesAside;
  return { ...m, params, batchesAside: aside ? { against: new Map([...aside.against].filter(([b]) => !params.some((p) => p.id === `bscale_${b}`))), rows: aside.rows.filter((p) => !batches.has(batchOfRow(p.id) ?? Number.NaN)) } : null };
}

/**
 * `next`, the page `m` after a change that may bring its file's satellites into
 * the fit or take them out (a magnetic model applied or removed, or in use no
 * more: inUse), with the scale rows of the batches fitted then. A batch of
 * satellites alone comes and goes with them: its scale is set aside while it is
 * not fitted, and the next batch leads.
 */
function withSatellitesOf(m: SingleCrystalPageModel, next: SingleCrystalPageModel): SingleCrystalPageModel {
  if ((inUse(m).magnetic === null) === (inUse(next).magnetic === null) || !hasSatellites(m.dataset)) return next;
  const [was, now] = [pageView(m), pageView(next)];
  const [before, after] = [batchesNamed(was.fittedSet, was.measurement), batchesNamed(now.fittedSet, now.measurement)];
  const from = next.probe === m.probe ? next : withBatchRowsAsTheyStand(next, before);
  const { params, aside } = withBatchesOf(from, rebuiltRows(from, now.spec.params), before, after);
  // A batch of satellites alone that the page did not have a row for starts held (satelliteBatchScale.ts); a row it had, or set aside, stays as it was.
  const known = new Set([...m.params, ...(m.batchesAside?.rows ?? [])].map((p) => p.id));
  const moved = { ...next, params, batchesAside: aside };
  // Under another radiation the filter judges by a scale not yet worked out: the default is by the reflections before it.
  return withSatelliteDefaults(moved, known, next.probe === m.probe ? undefined : pageView(moved).keptDataset);
}

/**
 * Another structure loaded on the same measurement: the rows become the new
 * spec's, and the last fit, the ADP switch, the hand, the riding rules, the
 * restraints and the magnetic model go with the old structure (the page keeps
 * what belongs to the data: the probe, the weights, the twin laws, the merge,
 * the filter, the omissions and the range).
 */
export function withLoadedStructure(m: SingleCrystalPageModel, loaded: StructureModel): SingleCrystalPageModel {
  if (loaded === m.loaded) return m;
  // The new structure's own riding rules and restraints, as on load.
  // The magnetic model goes, and with it the satellites' omissions (as when the model is removed: withMagneticModel).
  const next = { ...m, loaded, adp: null, inverted: false, riding: loaded.riding?.length ? loaded.riding : null, restraints: loaded.restraints ?? [], result: null, magnetic: null, momentBindings: [], omitted: m.omitted.filter((o) => !isSatelliteIndex(o.h, o.k, o.l)) };
  return { ...next, params: pageView(next).spec.params };
}

/**
 * Another reflection file on the same structure (the page stays open: it is
 * keyed on the structure's dataset id): the rows follow the new reflections
 * (a batch's scale comes or goes) keeping their values, and the omissions,
 * which named the old file's measurements, and the last fit are cleared.
 * The new file's radiation is decided with the page's own (pageRadiation.ts).
 */
export function withDataset(m: SingleCrystalPageModel, dataset: SingleCrystalDataset, says?: FileSays, instrument?: "xray" | "neutron"): SingleCrystalPageModel {
  if (dataset === m.dataset) return m;
  const { own, probe } = afterFile(m.own, dataset, says, instrument);
  // The rows follow the new reflections with the magnetic model in use, if it is before or after: a model that comes back does so on the reflections it was left on.
  const before = inUse(m) !== m && probe !== "xray" ? atRadiation(m, own, probe) : m;
  return atRadiation(withReflections(before, dataset), own, probe, pageView(m).radiation);
}

/** Another set of reflections at the page's radiation. */
function withReflections(m: SingleCrystalPageModel, dataset: SingleCrystalDataset): SingleCrystalPageModel {
  const next = { ...m, dataset, omitted: [], result: null };
  // A batch that holds satellites alone in the new file, and did not before, starts held (satelliteBatchScale.ts).
  const before = pageView(m).activeDataset.reflections;
  const known = new Set(m.params.filter((p) => p.kind === "batchScale" && before.some((r) => `bscale_${r.batch}` === p.id) && before.filter((r) => `bscale_${r.batch}` === p.id).every((r) => isSatelliteIndex(r.h, r.k, r.l))).map((p) => p.id));
  return withSatelliteDefaults({ ...next, params: rebuiltRows(next, pageView(next).spec.params) }, known);
}

/** The scheme SHELXL would suggest for the model as refined now (WGHT's b on the absolute scale). */
export function suggestedWeighting(m: SingleCrystalPageModel): WeightingSuggestion {
  const rows = pageView(m).comparison.rows;
  return suggestShelxWeighting(rows.map((r) => r.foSq), rows.map((r) => r.fcSq), rows.map((r) => r.sigma), inUse(m).params.filter((p) => !p.fixed && !p.expression).length, 10, m.params.find((p) => p.kind === "scale")?.value ?? 1);
}

// ── what the filter leaves ───────────────────────────────────────────────────

/** Why no fit can start, or null when there are reflections to fit. */
export function nothingToFit(m: SingleCrystalPageModel): string | null {
  const v = pageView(m);
  if (v.activeDataset.reflections.length > 0) return null;
  const n = v.satellitesLeftOut;
  if (v.fittedSet.reflections.length === 0 && n > 0) return `There is nothing nuclear to fit: ${n === 1 ? "the one reflection is a satellite (its indices are not whole numbers), which needs" : `all ${n} reflections are satellites (their indices are not whole numbers), which need`} a magnetic model.`;
  return filterWarning(m) ?? `There is no reflection to fit: the omissions and the resolution range leave out all ${v.probedDataset.reflections.length}.`;
}

/** What to know of a filter that cuts much of the measurement against the model as it is (`filterWarningText`), or null. */
export function filterWarning(m: SingleCrystalPageModel): string | null {
  const v = pageView(m);
  if (!m.filter.on) return null;
  const satellites = (d: SingleCrystalDataset): number => (inUse(m).magnetic ? d.reflections.filter((r) => isSatelliteIndex(r.h, r.k, r.l)).length : 0);
  const [of, kept] = [satellites(v.keptDataset), satellites(v.activeDataset)];
  return filterWarningText({ all: v.keptDataset.reflections.length, cut: v.excluded, satellites: of, cutSatellites: of - kept });
}

/** Of the reflections the magnetic step's Refine moments fits (`momentDataset`), those the refinement page leaves out, by reason: its filter's cut for a misfit, or a satellite while the page has no magnetic model. */
function momentCuts(m: SingleCrystalPageModel): { readonly fitted: number; readonly misfit: number; readonly satellites: number } {
  const v = pageView(m);
  const { reflections } = momentDataset(m);
  const nuclear = v.satellitesLeftOut > 0 ? reflections.filter((r) => !isSatelliteIndex(r.h, r.k, r.l)) : reflections;
  // The extinction cut is the same on both: what is left between them is the misfit's.
  return { fitted: reflections.length, misfit: nuclear.length - v.activeDataset.reflections.length, satellites: reflections.length - nuclear.length };
}

/** What the magnetic step's Refine moments fits, where the refinement page's filter would leave some of it out; null where it would not. */
export function momentFitNote(m: SingleCrystalPageModel): string | null {
  const { fitted, misfit, satellites } = momentCuts(m);
  if (fitted === 0) return nothingToFit(m);
  if (misfit + satellites === 0) return null;
  const extinguished = pageView(m).keptDataset.reflections.length - (fitted - satellites);
  return [
    `Refine moments and the ranking of the groups fit ${fitted} reflections.`,
    ...(misfit ? [`Among them are ${misfit} that the refinement page's filter leaves out for their misfit: it judges by the model without the moments being fitted, so that cut is not applied here, and a bad measurement among them counts.`] : []),
    ...(satellites ? [`Among them ${satellites === 1 ? "is 1 satellite" : `are ${satellites} satellites`}, which the refinement page leaves out while it has no magnetic model.`] : []),
    ...(extinguished ? [`${extinguished} ${extinguished === 1 ? "is" : "are"} left out here too, for ${extinguished === 1 ? "its" : "their"} extinction.`] : []),
  ].join(" ");
}

/** For the CIF of a page with a magnetic model, which the file does not hold: what its statistics are of. */
export function magneticCifNote(m: SingleCrystalPageModel): string | null {
  if (!inUse(m).magnetic) return null;
  const { reflections } = pageView(m).activeDataset;
  const satellites = reflections.filter((r) => isSatelliteIndex(r.h, r.k, r.l)).length;
  return `The refinement includes a magnetic model that this file does not contain. The R factors, the goodness of fit and the numbers of reflections and parameters are those of the nuclear and magnetic model together, over ${reflections.length} reflections${satellites ? `, ${satellites} of them magnetic satellites` : ""}.`;
}

/** Throws the reason when there is no reflection to fit, before the engine meets an empty problem. */
function refuseNothing(m: SingleCrystalPageModel): void {
  const why = nothingToFit(m);
  if (why) throw new Error(why);
}

// ── the fits ─────────────────────────────────────────────────────────────────

/** What a refinement found, to put on the page that ran it (`withFit`). */
export interface SingleCrystalFit {
  readonly params: readonly RefinementParameter[];
  readonly result: RefinementResult;
  readonly magnetic: MagneticModel | null;
  /** The History step's label. */
  readonly label: string;
}

/**
 * The Refine button (`guided`: the guided refine, which frees the rows it
 * stages): the fit on the reflections fitted, nuclear and moments together
 * when a magnetic model is applied. Throws CANCELLED or the engine's error.
 */
export async function singleCrystalFit(client: SingleCrystalCompute, m: SingleCrystalPageModel, guided = false): Promise<SingleCrystalFit> {
  const held = new Set(guided ? satelliteBatchScales(m).flatMap((b) => b.rowIds) : []);
  refuseNothing(m);
  const v = pageView(m);
  const { params, magnetic, momentBindings } = inUse(m);
  const start = guided ? guidedSingleCrystalParams(params) : [...params];
  const res = magnetic
    ? await client.refineMagneticParallel({ structure: v.fitStructure, magnetic, dataset: v.activeDataset, parameters: start, bindings: [...v.bindings, ...momentBindings], options: SINGLE_CRYSTAL_REFINE_OPTIONS })
    : await client.refineSingleCrystalParallel({ structure: v.fitStructure, dataset: v.activeDataset, parameters: start, bindings: [...v.bindings], options: SINGLE_CRYSTAL_REFINE_OPTIONS });
  // Refine structure marks the rows free as main does, but for the held scale that alone ties a satellites batch's moment (satelliteBatchScale.ts).
  const fitted = new Map(start.map((p) => [p.id, { ...p, value: res.parameters[p.id] ?? p.value, ...(guided && !held.has(p.id) ? { fixed: false } : {}) }]));
  return {
    params: m.params.map((p) => fitted.get(p.id) ?? p),
    result: withSetNote(m, res),
    magnetic: magnetic ? applyMagneticMoments(magnetic, momentBindings, res.parameters, v.fitStructure.cell) : null,
    label: guided ? "Guided refine" : magnetic ? "Refine nuclear + magnetic" : "Refine",
  };
}

/** The result with a note of the satellites its fit did not take, which travels with it into the assessment, the CIF and a saved project. */
function withSetNote(m: SingleCrystalPageModel, result: RefinementResult): RefinementResult {
  const n = pageView(m).satellitesLeftOut;
  return n > 0 ? { ...result, methodNote: satellitesLeftOutText(n) } : result;
}

/**
 * How far a stored fit's agreement factors are from those of its parameters on
 * the reflections this page fits (`storedFitDistance`): 0 when it was run on
 * them, as the page now reads the file and its settings.
 */
export function storedFitDistanceOn(m: SingleCrystalPageModel, result: RefinementResult, opts: { readonly fewerToo?: boolean; readonly exact?: boolean } = {}): number {
  const at = { ...m, params: m.params.map((p) => ({ ...p, value: result.parameters[p.id] ?? p.value })) };
  const v = pageView(at);
  const { magnetic, params, momentBindings } = inUse(at);
  const bindings = [...v.bindings, ...momentBindings];
  const problem = magnetic ? buildMagneticSingleCrystalProblem(v.fitStructure, magnetic, v.activeDataset, params, bindings) : buildSingleCrystalRefinementProblem(v.fitStructure, v.activeDataset, params, bindings);
  return v.activeDataset.reflections.length === 0 ? Infinity : storedFitDistance(problem, result, opts);
}

/** A refinement's outcome on the page. */
export function withFit(m: SingleCrystalPageModel, f: SingleCrystalFit): SingleCrystalPageModel {
  return { ...m, params: f.params, result: f.result, magnetic: f.magnetic ?? m.magnetic };
}

export interface SingleCrystalThorough {
  readonly mode: "prefit" | "escape";
  /** The values found, for every row the page has when it lands (`withThorough`). */
  readonly values: Readonly<Record<string, number>>;
  readonly result: RefinementResult;
  readonly magnetic: MagneticModel | null;
  /** What the search found, in words, beside the refine buttons. */
  readonly note: string;
  readonly label: string;
}

/**
 * The local-minimum-resistant fit: one baseline plus perturbed restarts,
 * keeping the lowest χ². With no fit yet it is the Prefit (a broad cold-start
 * search); after one, the Escape minimum (a lighter nudge). An F² surface
 * traps LM readily (a positional mode driven onto its bound, an atom settled
 * in a neighbour's basin), and the esd- and value-relative kicks vanish for a
 * mode at 0, so the kicks carry a floor in the parameter's own units. With a
 * magnetic model applied the search is the magnetic one: the nuclear scaffold
 * frozen, the moments searched, then one joint fit.
 */
export async function singleCrystalThorough(client: SingleCrystalCompute, m: SingleCrystalPageModel): Promise<SingleCrystalThorough> {
  refuseNothing(m);
  const v = pageView(m);
  const { params, magnetic, momentBindings } = inUse(m);
  const mode: "prefit" | "escape" = m.result ? "escape" : "prefit";
  const wide = mode === "prefit";
  let ms;
  if (magnetic) {
    ms = await client.refineMagneticSingleCrystalMultiStart(
      { structure: v.fitStructure, magnetic, dataset: v.activeDataset, parameters: [...params], bindings: [...v.bindings, ...momentBindings] },
      wide ? { restarts: 12 } : { restarts: 6, escapeSigma: 3 },
      { maxIterations: 25 },
    );
  } else {
    // Kick floors: 0.15 in fractional coordinates (~0.9 Å in a 6 Å cell) for a
    // positional mode, with 50 iterations per start — a seed sweep on a
    // synthetic bound-trapped start recovered 8/10 so, 2–5/10 with 25
    // iterations, and fewer with the 0.05 or 0.2 floor — and a basin-sized step
    // for the displacement parameters.
    const minKick = (p: RefinementParameter): number | undefined => {
      switch (p.kind) {
        case "positionShift": return 0.15;
        case "bIso": return wide ? 1 : 0.5;
        case "uAniso": return wide ? 0.01 : 0.005;
        case "occupancy": return wide ? 0.2 : 0.1;
        case "extinction": return 0.01;
        default: return undefined; // scale: the esd-relative kick is right
      }
    };
    ms = await client.refineSingleCrystalMultiStart(
      { structure: v.fitStructure, dataset: v.activeDataset, parameters: [...params], bindings: [...v.bindings], options: { maxIterations: 50, analyticDerivatives: true } },
      wide ? { restarts: 12, escapeSigma: 4, relFraction: 0.5, minKick } : { restarts: 6, escapeSigma: 2, relFraction: 0.5, minKick },
    );
  }
  const wr = (100 * (ms.final.agreement.rWeighted ?? 0)).toFixed(2);
  const starts = ms.restartsRun + 1;
  const note = wide
    ? (ms.improved
        ? `Prefit found a lower minimum (restart ${ms.bestStartIndex} of ${ms.restartsRun}) — wR2 ${wr}%, best of ${starts} starts. Refine to polish.`
        : `Prefit: the starting model was already best of ${starts} starts — wR2 ${wr}%. Refine to polish.`)
    : (ms.improved
        ? `Escaped a local minimum (restart ${ms.bestStartIndex} of ${ms.restartsRun}) — wR2 ${wr}%, best of ${starts} starts.`
        : `Already at the best minimum — the baseline beat all ${starts} starts, wR2 ${wr}%.`);
  return {
    mode,
    values: ms.final.parameters,
    result: withSetNote(m, ms.final),
    magnetic: magnetic ? applyMagneticMoments(magnetic, momentBindings, ms.final.parameters, v.fitStructure.cell) : null,
    note,
    label: wide ? "Prefit" : "Escape minimum",
  };
}

/** A multi-start's outcome on the page as it is when the search lands. */
export function withThorough(m: SingleCrystalPageModel, t: SingleCrystalThorough): SingleCrystalPageModel {
  // A tie made while it searched holds, over what its row was found at.
  const params = withCurrentTies(m.params.map((p) => ({ ...p, value: t.values[p.id] ?? p.value })));
  return { ...m, params, result: withoutTiedEsds(t.result, params), magnetic: t.magnetic ?? m.magnetic };
}

/**
 * The Refine button's fit with these options, returned and never applied.
 * `cut.minExtinction`: on the reflections fitted less those whose extinction
 * factor y (at the current model) is below it — the extinction test, the
 * page's own filter untouched.
 */
export function singleCrystalProbe(client: SingleCrystalCompute, m: SingleCrystalPageModel, options: Partial<RefinementOptions>, cut?: { readonly minExtinction: number }): Promise<RefinementResult> {
  const v = pageView(m);
  const yOf = cut ? new Map(v.probedDataset.reflections.map((r, i) => [r, v.fullComparison.rows[i]?.extinction ?? 1] as const)) : null;
  const data = yOf && cut ? { ...v.activeDataset, reflections: v.activeDataset.reflections.filter((r) => (yOf.get(r) ?? 1) >= cut.minExtinction) } : v.activeDataset;
  if (data.reflections.length === 0) return Promise.reject(new Error(nothingToFit(m) ?? `Every reflection fitted has an extinction factor below ${cut!.minExtinction}: none is left to fit without them.`));
  const { params, magnetic, momentBindings } = inUse(m);
  return magnetic
    ? client.refineMagneticParallel({ structure: v.fitStructure, magnetic, dataset: data, parameters: [...params], bindings: [...v.bindings, ...momentBindings], options })
    : client.refineSingleCrystalParallel({ structure: v.fitStructure, dataset: data, parameters: [...params], bindings: [...v.bindings], options: { analyticDerivatives: true, ...options } });
}

/**
 * What the moment fit runs on: the reflections kept, less those the filter cuts
 * for their extinction. Its σ cut reads the misfit of the model on the page,
 * which has not the moments being fitted: it would leave out the reflections
 * they show in.
 */
function momentDataset(m: SingleCrystalPageModel): SingleCrystalDataset {
  const v = pageView(m);
  const least = m.filter.on ? m.filter.minExtinction : null;
  if (v.satellitesLeftOut > 0) {
    // No model on the page yet, and one is being fitted here: with the satellites, in the file's order.
    const every = withinResolution(withoutOmitted(v.measuredDataset, m.omitted), v.structure.cell, m.resolution);
    if (least === null) return every;
    const key = (r: SingleCrystalReflection): string => [r.h, r.k, r.l, r.batch, r.wavelength, r.twoTheta, r.tbar, r.iObs].join(",");
    const y = new Map(v.probedDataset.reflections.map((r, i) => [key(r), v.fullComparison.rows[i]?.extinction ?? 1] as const));
    return { ...every, reflections: every.reflections.filter((r) => isSatelliteIndex(r.h, r.k, r.l) || (y.get(key(r)) ?? 1) >= least) };
  }
  if (least === null) return v.keptDataset;
  const kept = new Set(v.keptDataset.reflections);
  return { ...v.keptDataset, reflections: v.probedDataset.reflections.filter((r, i) => kept.has(r) && (isSatelliteIndex(r.h, r.k, r.l) || (v.fullComparison.rows[i]?.extinction ?? 1) >= least)) };
}

/**
 * The symmetry step's moment fit on this dataset's F², the nuclear model held:
 * a seeded moment multi-start (8 restarts, or `options.restarts`: the
 * ranking's starts ask for none), then a final fit and the ±m
 * canonicalization. One scale: nuclear and magnetic Bragg peaks are the same
 * measurement, so the magnetic scale is tied to the nuclear one, which also
 * pins |m| uniquely.
 */
export async function momentFit(client: SingleCrystalCompute, m: SingleCrystalPageModel, magnetic: MagneticModel, momentParams: readonly RefinementParameter[], momentBindings: readonly ParameterBinding[], options: FitOptions = {}): Promise<MomentFit> {
  const v = pageView(m);
  const dataset = momentDataset(m);
  if (dataset.reflections.length === 0) refuseNothing(m);
  // At k = 0 (options.freeScale) the scale refines with the moments; the magnetic scale follows it.
  const nuclearFixed = m.params.map((p) => ({ ...p, fixed: !(options.freeScale && p.kind === "scale" && !p.expression) }));
  const nuclearScale = m.params.find((p) => p.kind === "scale")?.value ?? 1;
  const scaleTie: RefinementParameter = { id: "magScale", label: "magnetic scale (= nuclear)", kind: "magneticScale", value: nuclearScale, initialValue: nuclearScale, fixed: true, expression: "= scale" };
  const scaleTieBinding: ParameterBinding = { parameterId: "magScale", kind: "magneticScale", targetId: dataset.id };
  const ms = await client.refineMagneticSingleCrystalMultiStart(
    { structure: v.fitStructure, magnetic, dataset, parameters: [...nuclearFixed, scaleTie, ...momentParams], bindings: [...v.bindings, ...heldBatchBindings(m, dataset.id), scaleTieBinding, ...momentBindings] },
    { restarts: options.restarts ?? 8 }, { maxIterations: 20 },
  );
  const values: Record<string, number> = {};
  for (const p of momentParams) values[p.id] = ms.final.parameters[p.id] ?? p.value;
  return { values, agreement: ms.final.agreement.rWeighted ?? null, ...noiseOf(ms.final) };
}

// ── what the page shows the Agent and the report ─────────────────────────────

/** What the supercell panel asks: a commensurate k, the ions that carry a modulated moment, and where the search starts. */
export interface SupercellHypothesis {
  readonly k: Vec3;
  readonly ions: readonly ModulatedIon[];
  /** The amplitude each starts from (µB). */
  readonly moment: number;
  readonly restarts: number;
  readonly seed: number;
}

/** The supercell panel's problem: the page's nuclear model as refined, held, and the satellites, in the magnetic supercell. */
export function magneticSupercellOf(m: SingleCrystalPageModel, satellites: SingleCrystalDataset, { k, ions, moment }: Pick<SupercellHypothesis, "k" | "ions" | "moment">): SupercellFit {
  const v = pageView(m);
  return magneticSupercellFit({ structure: v.refinedStructure, nuclear: v.measuredDataset, magnetic: satellites, k, ions, moment, parameters: m.params, bindings: [...v.bindings, ...heldBatchBindings(m, v.measuredDataset.id)] });
}

export interface SupercellMoments {
  /** Each ion's amplitude (µB), by its site. */
  readonly amplitudes: readonly { readonly site: string; readonly amp: number }[];
  readonly multiplicity: readonly [number, number, number];
  readonly atoms: number;
  readonly result: RefinementResult;
  readonly degeneracies: readonly MomentDegeneracy[];
}

/**
 * The supercell panel's fit: the moments searched from seeded starts, then
 * refined with the scale. Under a weighting scheme the starts are compared on
 * one set of weights, and the best one is refined again with the weights of
 * its own Fc², as the page's Refine does.
 */
export async function supercellMoments(client: SingleCrystalCompute, m: SingleCrystalPageModel, satellites: SingleCrystalDataset, hypothesis: SupercellHypothesis): Promise<SupercellMoments> {
  const fit = magneticSupercellOf(m, satellites, hypothesis);
  const { expansion, magnetic, dataset } = fit;
  const problem = { structure: expansion.structure, magnetic, dataset, bindings: [...fit.bindings] };
  const options = { maxIterations: 30 };
  const search = await client.refineMagneticSingleCrystalMultiStart({ ...problem, parameters: [...fit.parameters] }, { restarts: hypothesis.restarts, seed: hypothesis.seed }, options);
  const result = dataset.weighting
    ? await client.refineMagneticParallel({ ...problem, parameters: fit.parameters.map((p) => ({ ...p, value: search.final.parameters[p.id] ?? p.value })), options })
    : search.final;
  return {
    amplitudes: hypothesis.ions.map((ion, i) => ({ site: ion.site, amp: Math.abs(result.parameters[fit.amplitudes[i]!]!) })),
    multiplicity: expansion.supercell.multiplicity,
    atoms: expansion.structure.sites.length,
    result,
    degeneracies: search.degeneracies,
  };
}

/** Under a magnetic model, each batch of satellites alone in the reflections the fit takes, when none holds both, with the rows that tie its scale to the first nuclear batch's, and the warning (satelliteBatchScale.ts). None without a model. */
export function satelliteBatchScales(m: SingleCrystalPageModel): SatelliteBatch[] {
  return inUse(m).magnetic ? satelliteBatches(pageView(m).activeDataset, m.params) : [];
}

/** Such a batch new to the page held at its default (withSatelliteBatchDefaults); `known`: rows the page had already, which stay. */
function withSatelliteDefaults(m: SingleCrystalPageModel, known: ReadonlySet<string>, reflections = pageView(m).activeDataset): SingleCrystalPageModel {
  if (!inUse(m).magnetic) return m;
  const params = withSatelliteBatchDefaults(m.params, reflections, known);
  return params.every((p, i) => p === m.params[i]) ? m : { ...m, params };
}

/** The page as the Agent reads it (agent/port.ts). */
export function liveStateOf(m: SingleCrystalPageModel, extra: { readonly busy: boolean; readonly structureFile?: readonly string[] }): SingleCrystalLiveState {
  const v = pageView(m);
  const warning = filterWarning(m);
  const moments = momentCuts(m);
  const { params, magnetic, momentBindings, omitted } = inUse(m);
  return {
    structure: v.fitStructure,
    refinedStructure: v.refinedStructure,
    dataset: v.probedDataset,
    totalReflections: m.dataset.reflections.length,
    measurement: v.measurement.reflections,
    satellitesLeftOut: v.satellitesLeftOut,
    satellitesInFile: v.satellitesInFile,
    satellitesKept: satellitesKeptText(v.fittedSet.merged, v.fittedSet.reflections.length),
    satelliteBatchScales: satelliteBatchScales(m).map(({ rowIds, free, line, details }) => ({ rowIds, free, line, details })),
    satelliteUnties: (ids) => !!magnetic && freeingUnties(v.activeDataset, m.params, ids),
    satellitesMomentSet: v.measuredDataset.reflections.filter((r) => isSatelliteIndex(r.h, r.k, r.l)).length,
    satellitesMomentFit: moments.satellites,
    ...(extra.structureFile ? { structureFile: extra.structureFile } : {}),
    ...(v.handText ? { inverted: v.handText, loadedAs: m.loaded } : {}),
    probe: m.probe,
    wavelengthOn: (probe) => wavelengthIn(m.dataset, wavelengthFor(m.own, probe, m.dataset)),
    parameters: params,
    bindings: [...v.bindings, ...momentBindings],
    result: m.result,
    busy: extra.busy,
    agreement: v.comparison.agreement,
    merge: v.merge.statistics,
    rows: v.comparison.rows,
    allRows: v.fullComparison.rows,
    outlierFilter: { on: m.filter.on, cutoffSigma: m.filter.cutoffSigma, excluded: v.excluded, ...(m.filter.minExtinction !== null ? { minExtinction: m.filter.minExtinction } : {}), ...(warning ? { warning } : {}), ...(m.probe !== "xray" && moments.misfit + moments.satellites > 0 ? { moments } : {}) },
    omitted,
    resolution: { ...m.resolution, excluded: v.outsideRange },
    riding: m.riding ?? [],
    weighting: m.weighting,
    twinLaws: m.twinLaws,
    distanceRestraints: m.restraints,
    extinctionModel: m.extinctionModel,
    adpModel: adpModelOf(v.fitStructure),
    magnetic: magnetic !== null,
    observationCount: v.activeDataset.reflections.length,
    source: m.dataset.name,
    restraints: [],
  };
}

/** The statistics the Validation view reads (SingleCrystalValidation.tsx), built the same way: null with no reflection on screen. */
export function pageValidationOf(m: SingleCrystalPageModel): ReturnType<typeof singleCrystalValidation> | null {
  const v = pageView(m);
  const rows = v.obsCalc;
  if (rows.length === 0) return null;
  const nParams = inUse(m).params.filter((p) => !p.fixed && !p.expression).length;
  const structure = v.refinedStructure;
  return singleCrystalValidation({
    rows: rows.map((r) => ({ h: r.h, k: r.k, l: r.l, foSq: r.iObs, fcSq: r.iCalc, ...(r.sigma !== undefined ? { sigma: r.sigma } : {}), ...(r.batch !== undefined ? { batch: r.batch } : {}) })),
    cell: structure.cell, spaceGroup: structure.spaceGroup, nParams,
    // Under a magnetic model each shell's R_int is of its nuclear reflections, as the Validation view gives it.
    rIntNuclearOnly: inUse(m).magnetic !== null,
    // Merged, each shell's R_int reads the measurement as loaded, as the overall R_int and the Copilot do.
    ...(m.merged ? { measurement: measurementForShells(v.measurement) } : {}),
  });
}

/** The measurement as loaded, for the R_int of each shell of a merged fit. */
export function measurementForShells(measurement: SingleCrystalDataset): { h: number; k: number; l: number; intensity: number; sigma: number; batch?: number }[] {
  return measurement.reflections.map((r) => ({ h: r.h, k: r.k, l: r.l, intensity: r.iObs, sigma: r.sigma ?? 0, ...(r.batch !== undefined ? { batch: r.batch } : {}) }));
}

/**
 * The Validation view's checks of the fit on screen (SingleCrystalValidation.tsx),
 * built the same way: the SHELX agreement and the statistics over the
 * reflections shown, the σ filter's omissions, the ADPs' definiteness.
 */
export function validationVerdictOf(m: SingleCrystalPageModel): ValidationVerdict | null {
  const v = pageView(m);
  const rows = v.obsCalc;
  if (rows.length === 0) return null;
  const nParams = inUse(m).params.filter((p) => !p.fixed && !p.expression).length;
  const fo = rows.map((r) => r.iObs);
  const fc = rows.map((r) => r.iCalc);
  const sg = rows.map((r) => r.sigma ?? 0);
  const ag = singleCrystalAgreement(fo, fc, sg, shelxWeights(fo, fc, sg), nParams);
  const structure = v.refinedStructure;
  const validation = pageValidationOf(m)!;
  return singleCrystalChecks({
    validation, goof: ag.goof, result: m.result, parameters: inUse(m).params,
    nonPositiveDefinite: nonPositiveDefiniteSites(structure),
    xray: v.activeDataset.radiation.kind === "xray",
    omitted: m.filter.on ? { count: v.excluded, rule: filterRuleText(m.filter) } : undefined,
    schemeInUse: m.weighting !== null,
  });
}

/** The page's report (Export ▾ → Report): data and merge statistics, the F figure, the agreement, the refined structure, the magnetic model. */
export function reportInputOf(m: SingleCrystalPageModel, extra: { readonly explored?: MagneticExploration | null; readonly structureFile?: readonly string[]; readonly structureFileName?: string } = {}): ReportInput {
  const v = pageView(m);
  const { params, magnetic, momentBindings, omitted } = inUse(m);
  return singleCrystalReportInput({
    structure: v.refinedStructure,
    base: v.fitStructure,
    params,
    bindings: [...v.bindings, ...momentBindings],
    result: m.result,
    dataset: v.activeDataset,
    totalReflections: m.dataset.reflections.length,
    satellitesLeftOut: v.satellitesLeftOut,
    ...(magnetic && v.measurement.reflections.some((r) => isSatelliteIndex(r.h, r.k, r.l)) ? { mergeSatellitesBeside: v.measurement.reflections.filter((r) => isSatelliteIndex(r.h, r.k, r.l)).length } : {}),
    ...(satellitesKeptText(v.fittedSet.merged, v.fittedSet.reflections.length) ? { satellitesKept: satellitesKeptText(v.fittedSet.merged, v.fittedSet.reflections.length)! } : {}),
    satelliteBatches: satelliteBatchScales(m).map(({ line, details }) => ({ line, details })),
    excluded: v.excluded,
    filterOn: m.filter.on,
    cutoffSigma: m.filter.cutoffSigma,
    minExtinction: m.filter.minExtinction,
    omitted,
    resolution: { ...m.resolution, excluded: v.outsideRange },
    agreement: v.comparison.agreement,
    merge: v.merge.statistics,
    points: v.obsCalc.map((r) => ({ obs: r.iObs, calc: r.iCalc, ...(r.kind === "magnetic" ? { magnetic: true } : {}) })),
    // The moments the fit calculates: the model with its moment rows at their values, along the axes of the cell.
    magnetic: magnetic ? applyMagneticMoments(magnetic, momentBindings, resolveTies(params, Object.fromEntries(params.map((p) => [p.id, p.value]))), v.fitStructure.cell) : null,
    // The magnetic page's candidate is not told in the place of a model the page has and does not use.
    explored: magnetic === m.magnetic ? extra.explored ?? null : null,
    ...(v.handText ? { inverted: v.handText } : {}),
    ...(extra.structureFile?.length ? { structureFile: extra.structureFile, ...(extra.structureFileName ? { structureFileName: extra.structureFileName } : {}) } : {}),
    verdict: validationVerdictOf(m),
  });
}

/** A twin law in the History's words. */
export function twinStepLabel(next: readonly TwinLaw[]): string {
  return next.length === 0 ? "Untwinned" : next.length === 1 && isInversion(next[0]!) ? "Inversion twin" : next.length > 1 && next.some((law) => improper(law.matrix)) ? `Twin law with the inversion (${next.length + 1} domains)` : `${next.length} twin law${next.length === 1 ? "" : "s"}`;
}
