/**
 * The PDF page's operations, one implementation for both of its adapters: the
 * workbench (PdfWorkbench.tsx), which holds the page in React state, and the
 * Agent's headless page (testSupport/agentHeadless.ts), which holds it in a
 * variable. As powderPage.ts and singleCrystalPage.ts for the other pages.
 *
 * The page is a value (`PdfPageModel`): what was loaded and the settings that
 * are saved with a project or change the fit. Every change is a function that
 * returns the next value with its parameter rows already rebuilt (no render
 * pairs the old rows with a new spec), every derived quantity (the structure
 * fitted, the spec, the curves, Rw) is read from `pageView`, and the fits take
 * the compute client and return what they found. Nothing here touches React.
 */

import { riderOwnBinding } from "@/app/reopenRidingRows";
import type { PdfJointXi, PdfLocalStructure, PdfWorkspace } from "@/core/project/types";
import { overlaySavedParameters, pdfWorkspaceFrom } from "@/app/projectIo";
import type { AtomSite, StructureModel, SymmetryOperation } from "@/core/crystal/types";
import { withAdpModel as structureWithAdpModel } from "@/core/crystal/adp";
import type { PdfPattern } from "@/core/diffraction/types";
import { isMagneticModelParameterKind, type ParameterBinding, type RefinementOptions, type RefinementParameter, type RefinementResult } from "@/core/refinement/types";
import { yCalcOfResult } from "@/core/refinement/engine";
import { CANCELLED, type ComputeClient } from "@/workers/computeClient";
import { resolveTies, withCurrentTies, withTieValues, esdsForDerived, fittedEsds, withoutMovedEsds, patchedRow } from "@/core/refinement/constraints";
import { siteSumRangeWarnings } from "@/core/workflow/structureRefinement";
import {
  buildMultiPhasePdfSpec, buildPdfSpec, correlatedMotionConflict, multiPhasePdfCurves, optimalPdfScale, pdfCurves, pdfPhaseBindingsFor, zeroAdpWarning,
} from "@/core/workflow/pdf";
import { buildMpdfSpec, mpdfComponents, unsupportedMpdfModel } from "@/core/workflow/mpdf";
import { applyMagneticMoments } from "@/core/workflow/magnetic";
import type { MagneticModel } from "@/core/magnetic/types";
import { reopenOwnModeBasis } from "@/app/pdfModeBasis";
import { buildDistortionModes, buildSymmetryModes, isodistortAmplitudes, positionShiftValuesFor, withDistortionModes, type DistortionModeSet } from "@/core/crystal/distortionModes";
import { decomposeDisplacementRepresentation, type DisplaciveIrrepTerm } from "@/core/crystal/displaciveModes";
import { activateDisplacementMode, fieldSeedAxes, realizeSubgroup, type SubgroupIdentity } from "@/core/crystal/isotropyTree";
import { isotropyField, subgroupOrderParameter } from "@/core/crystal/isotropySubgroups";
import { activateIsotropySubgroup, decentringTerms, lowerToSubgroup } from "@/core/crystal/decentringModes";
import type { IndexSplit } from "@/core/crystal/irreps/isotropy";
import type { FactorGroup } from "@/core/crystal/irreps/factorGroup";
import { realiseChild, type RealisedChild } from "@/core/crystal/irreps/realisation";
import { orderParameterIrreps, supercellModeBasis, type SupercellModeBasis } from "@/core/crystal/irreps/supercellModes";
import { irrepModeSet } from "@/core/crystal/irreps/modeSet";
import { decomposeChild } from "@/core/crystal/irreps/decompose";
import { modeCif, isodistortSymbol } from "@/core/export/modeCif";
import type { ModeCif } from "@/parsers/modeCif";
import { latticeCentring } from "@/core/crystal/standardSetting";
import type { SubgroupNode } from "@/core/crystal/subgroupTree";
import { applyParameters } from "@/core/workflow/apply";
import { boxcarPlanIssue, boxcarRangeIssue, boxcarStepIndex, boxcarTable, boxcarWindows, isLocalStructureChoice, xiLocalChoiceOf, xiLocalPatch, type BoxcarDirection, type BoxcarPlan, type BoxcarRun, type BoxcarSeries, type BoxcarStart, type XiLocalChoice, type XiMethod } from "@/core/workflow/pdfBoxcar";
import type { SequentialResult, SequentialStep } from "@/core/refinement/sequential";
import type { SampleOptions, SampleResult } from "@/core/refinement/bayes/sampler";
import type { ReportCorrelationLength, ReportInput, ReportModes, ReportTwoPhaseXi } from "@/core/export/report";
import { correlationLengthOfFit, freeInstrumentCautions, qbroadRowOf, qdampRowOf, withDataSigma, xiMethodOf, xiStepOf, type XiView } from "@/core/workflow/pdfCorrelationLength";
import { SHARED_KINDS, localModelParameters, twoPhaseCorrelationLength, type TwoPhaseEstimate } from "@/core/workflow/pdfTwoPhaseXi";
import { localStructureParameters, type TwoPhaseLocalModel } from "@/core/workflow/pdfTwoPhaseJoint";
import { jointUncertainty, jointWarningLines, twoPhaseForms } from "@/core/workflow/pdfTwoPhaseJointReading";
import { groupOfOperations, pdfReportInput, withEsds, type MagneticExploration } from "@/app/reportInputs";
import { pdfguiBundle } from "@/core/export/pdfBundle";
import { APP_VERSION } from "@/app/constants";
import { magneticStructureToMcif, structureToCif, type CifRefinementMeta } from "@/core/export/cif";
import { cifSpeciesNote, cifSymbols } from "@/core/export/species";
import type { ZipEntry } from "@/core/export/zip";
import { kLabel } from "@/core/magnetic/kSearch";
import type { Vec3 } from "@/core/math/types";
import { assess_refinement } from "@/mcp/tools";
import { parametersChangedSince } from "@/core/diagnostics/validationChecks";
import type { RefinementAssessment } from "@/core/diagnostics/assessment";
import type { PdfLiveState } from "@/agent/port";

/** The r window the model is computed and fitted in (Å). */
export interface FitWindow {
  readonly min: number;
  readonly max: number;
}

/** The distortion-mode parameterization in force: from a parent CIF, or from a subgroup activation. */
export interface ModesInForce {
  readonly set: DistortionModeSet;
  readonly parentName: string;
  readonly fromActivation?: boolean;
  /**
   * A supercell child (withSupercellChild): its set's structure is in the
   * child's own cell, not the loaded structure's, so its rows share ids with
   * the parent's (cell_a, B_Sr, …) in a different cell, and none but the
   * setting-free ones carry between the two (withSpecChange).
   */
  readonly ownCell?: boolean;
}

/** The spin model handed over from the magnetic page, with its moment rows as handed over. */
export interface SpinModel {
  readonly magnetic: MagneticModel;
  readonly params: readonly RefinementParameter[];
  readonly bindings: readonly ParameterBinding[];
}

/** The ADP model switched to on the page, seeded per site from the ADPs as refined then; null keeps the structure's own. */
export interface AdpSwitch {
  readonly model: "isotropic" | "anisotropic";
  readonly seeds: Readonly<Record<string, AtomSite["adp"]>>;
}

type SamplePdfRequest = Parameters<ComputeClient["samplePdfPosterior"]>[0];
type SampleMpdfRequest = Parameters<ComputeClient["sampleMpdfPosterior"]>[0];
/** The problem a posterior run poses, which Continue poses again. */
export type SampleRequest = SamplePdfRequest | SampleMpdfRequest;

/** A posterior run and the very request it sampled (Continue must re-pose it). */
export interface PosteriorRun {
  readonly result: SampleResult;
  readonly req: SampleRequest;
}

export interface PdfPageModel {
  /** The primary phase as loaded. */
  readonly loaded: StructureModel;
  /** The other phases of a multi-phase G(r) sum. */
  readonly extraPhases: readonly StructureModel[];
  readonly pattern: PdfPattern;
  /** A demo snapshot's converged values (value and initial value) and its window. */
  readonly preset: { readonly values?: Readonly<Record<string, number>>; readonly fitRange?: FitWindow };
  /** Per-coordinate shifts, or symmetry-adapted distortion-mode amplitudes (single phase only). */
  readonly positionMode: "atomic" | "irreps";
  readonly modes: ModesInForce | null;
  readonly adp: AdpSwitch | null;
  readonly spinModel: SpinModel | null;
  readonly params: readonly RefinementParameter[];
  readonly result: RefinementResult | null;
  readonly fitRange: FitWindow;
  /** The window the page opens with (Reset range): a reopened project's, a demo's, or above r_poly up to 30 Å. */
  readonly defaultRange: FitWindow;
  readonly boxcarPlan: BoxcarPlan;
  readonly boxcarRun: BoxcarRun | null;
  readonly sample: PosteriorRun | null;
  /** Each shared site's total occupancy set below 1 (vacancies), by the site's key (its first member's label); absent: 1. */
  readonly siteTotals: Readonly<Record<string, number>>;
  /** The two-phase ξ's separate local structure (e.g. a subgroup CIF), when one was loaded. */
  readonly localStructure: PdfLocalStructure | null;
  /** The last joint two-phase ξ fit ("Refine jointly"). It never writes to `params`. */
  readonly jointXi: PdfJointXi | null;
}

/** The compute client's fits the page runs. */
export type PdfCompute = Pick<
  ComputeClient,
  "refinePdfParallel" | "refineMpdfParallel" | "refinePdfMultiStart" | "refineMpdfMultiStart" | "refinePdfBoxcar" | "samplePdfPosterior" | "sampleMpdfPosterior" | "refinePdfTwoPhase"
>;

/** A refinement's streamed calculated curve, cycle by cycle. */
export type OnLive = (yCalc: number[]) => void;

const DEFAULT_BOXCAR_PLAN: BoxcarPlan = { width: 5, step: 1, direction: "up", randomStart: false, restarts: 4 };

// ── the page as loaded, or as saved ──────────────────────────────────────────

/** The window a page opens with on this data: above the reduction's low-r limit and capped at 30 Å, or the one given (clipped to the data). */
function defaultRangeOf(pattern: PdfPattern, given?: FitWindow): FitWindow {
  const rFirst = pattern.points[0]?.r ?? 0;
  const rLast = pattern.points[pattern.points.length - 1]?.r ?? 1;
  if (given) return { min: Math.max(given.min, rFirst), max: Math.min(given.max, rLast) };
  // Files often carry G(r) to 100 Å, and modeling the whole grid on load would hang the page.
  return { min: Math.min(Math.max(pattern.rpoly ?? 1.5, rFirst), rLast), max: Math.min(rLast, 30) };
}

/**
 * The page on a structure and a G(r): a saved workspace's settings when one
 * is reopened, a demo snapshot's values and window when given, else the
 * spec's rows with the phase scale seeded from the starting model.
 */
export function pdfPage(
  loaded: StructureModel,
  pattern: PdfPattern,
  opts: { readonly extraPhases?: readonly StructureModel[]; readonly preset?: PdfPageModel["preset"]; readonly restore?: PdfWorkspace } = {},
): PdfPageModel {
  // A workspace on an earlier own-mode basis is converted (the shell has done it already, with its note).
  const reopened = opts.restore ? reopenOwnModeBasis([loaded, ...(opts.extraPhases ?? [])], opts.restore) : null;
  if (reopened?.kind === "refused") throw new Error(`This project cannot be reopened: ${reopened.message}.`);
  const r = reopened?.kind === "converted" ? reopened.workspace : opts.restore;
  const dm = r?.distortionModes;
  const sm = r?.spinModel;
  const defaultRange = defaultRangeOf(pattern, r?.fitRange ?? opts.preset?.fitRange);
  const seed: PdfPageModel = {
    loaded,
    extraPhases: opts.extraPhases ?? [],
    pattern,
    preset: opts.preset ?? {},
    positionMode: r?.positionMode ?? "atomic",
    modes: dm ? { set: dm.set, parentName: dm.parentName, ...(dm.fromActivation ? { fromActivation: true } : {}), ...(dm.ownCell ? { ownCell: true } : {}) } : null,
    adp: r?.adpModel ? { model: r.adpModel, seeds: {} } : null,
    spinModel: sm ? { magnetic: sm.magnetic, params: [...sm.parameters], bindings: [...sm.bindings] } : null,
    params: [],
    result: r?.refinement.lastResult ?? null,
    fitRange: defaultRange,
    defaultRange,
    boxcarPlan: planFromFile(r?.boxcar?.plan) ?? DEFAULT_BOXCAR_PLAN,
    boxcarRun: r?.boxcar?.lastRun ?? null,
    sample: null,
    siteTotals: r?.siteTotals ?? {},
    localStructure: r?.localStructure ?? null,
    jointXi: r?.boxcar?.joint ?? null,
  };
  return { ...seed, params: freshRows(seed, r) };
}

/** A saved boxcar plan with its optional fields that a file may hold as null (accepted by the validator) dropped, so they read as absent. */
function planFromFile(plan: BoxcarPlan | undefined): BoxcarPlan | undefined {
  if (!plan) return plan;
  const out: Record<string, unknown> = { ...plan };
  for (const k of Object.keys(out)) if (out[k] === null) delete out[k];
  return out as unknown as BoxcarPlan;
}

/** The page as a project saves it. */
export function workspaceOf(m: PdfPageModel): PdfWorkspace {
  return pdfWorkspaceFrom({
    pattern: m.pattern,
    params: m.params,
    bindings: pageView(m).bindings,
    result: m.result,
    fitRange: m.fitRange,
    positionMode: m.positionMode,
    modes: m.modes,
    spinModel: m.spinModel,
    boxcarPlan: m.boxcarPlan,
    boxcarRun: m.boxcarRun,
    adpModel: m.adp?.model ?? null,
    siteTotals: m.siteTotals,
    jointXi: m.jointXi,
    localStructure: m.localStructure,
  });
}

/**
 * The rows of a page built afresh (on load, new data, new phases): the spec's,
 * the phase scale(s) seeded from the least-squares optimum of the starting
 * model over the default window (exact for one linear scale; split evenly
 * across phases) unless a demo snapshot or a reopened project supplies every
 * scale, then the snapshot's values, then the saved rows.
 */
function freshRows(m: PdfPageModel, restore?: PdfWorkspace): RefinementParameter[] {
  const v = pageView(m);
  const raw = v.spec;
  // A demo's values are keyed by the parent setting's ids: after a subgroup activation colliding ids mean other modes.
  const preset = v.modeSet !== null && m.modes?.fromActivation ? undefined : m.preset.values;
  const savedIds = restore ? new Set(restore.refinement.parameters.map((p) => p.id)) : null;
  const covered = raw.params.every((p) => p.kind !== "pdfScale" || (preset !== undefined && preset[p.id] !== undefined) || (savedIds !== null && savedIds.has(p.id)));
  let params: RefinementParameter[] = [...raw.params];
  if (!covered) {
    const w = m.defaultRange;
    const start = v.multiPhase
      ? multiPhasePdfCurves(v.phases, m.pattern, raw.params, raw.bindings, w)
      : pdfCurves(v.fitStructure, m.pattern, raw.params, raw.bindings, w);
    const inside = (i: number): boolean => start.x[i]! >= w.min && start.x[i]! <= w.max;
    const kappa = optimalPdfScale(start.yObs.filter((_, i) => inside(i)), start.yCalc.filter((_, i) => inside(i))) / (v.multiPhase ? v.phases.length : 1);
    params = params.map((p) => (p.kind === "pdfScale" ? { ...p, value: kappa, initialValue: kappa } : p));
  }
  if (preset) params = params.map((p) => (preset[p.id] !== undefined ? { ...p, value: preset[p.id]!, initialValue: preset[p.id]! } : p));
  // A reopened project's rows are the state being reopened: they win over the seed and the snapshot.
  if (restore) {
    const saved = restore.refinement.parameters;
    params = overlaySavedParameters(params, saved);
    // The spec's ties win over the file: a row the spec ties and the file did not (a shared
    // site's last occupancy, in a project saved before that tie, possibly free) is held at what
    // its tie gives, from the others' saved values.
    const untiedInFile = new Set(saved.filter((p) => !p.expression).map((p) => p.id));
    const newlyTied = new Set(params.filter((p) => p.expression && untiedInFile.has(p.id)).map((p) => p.id));
    if (newlyTied.size > 0) params = withTieValues(params, newlyTied, true);
    // And a row an earlier version left behind its tie is brought to what the tie gives, as on the powder page.
    params = withCurrentTies(params);
  }
  return params;
}

// ── what the page derives ────────────────────────────────────────────────────

export interface PdfPageView {
  readonly multiPhase: boolean;
  /** The magnetic term exists for single-phase neutron data only. */
  readonly magneticCapable: boolean;
  /** Why the spin model is held out of the fit (an incommensurate k), when it is. */
  readonly spinBlockedReason: string | null;
  /** The spin model in the fit, or null. */
  readonly spinFit: SpinModel | null;
  /** The distortion modes from the structure's own space group (single phase). */
  readonly symModes: DistortionModeSet | null;
  /** The mode set in force, when positions refine as mode amplitudes. */
  readonly modeSet: DistortionModeSet | null;
  /** The structure the primary phase fits: the parent setting in irreps mode, with the ADP switch applied. */
  readonly fitStructure: StructureModel;
  readonly adpModel: "isotropic" | "anisotropic" | "mixed";
  readonly phases: readonly { readonly structure: StructureModel; readonly id: string }[];
  /** The spec's rows, bindings and restraints. */
  readonly spec: ReturnType<typeof buildPdfSpec>;
  readonly bindings: readonly ParameterBinding[];
  /** The primary phase's bindings (all of them on a single-phase page). */
  readonly primaryBindings: readonly ParameterBinding[];
  /** Every phase with the current values applied (primary first). */
  readonly refinedPhases: readonly StructureModel[];
  /** The spin model with the current moment values. */
  readonly refinedMagnetic: MagneticModel | null;
  /** The mPDF total and its nuclear and magnetic parts, with a spin model in the fit. */
  readonly mpdfCurves: ReturnType<typeof mpdfComponents> | null;
  readonly curves: { readonly x: number[]; readonly yObs: number[]; readonly yCalc: number[]; readonly diff: number[] };
  /** Rw over G(r) inside the window: √(Σ(o−c)²/Σo²), uniform weights, a relative indicator. */
  readonly rw: number;
  readonly observationCount: number;
  readonly motionConflict: string | null;
  readonly adpWarning: string | null;
  readonly radiationWarning: string | null;
}

/** The distortion modes from a structure's own space group, built once per structure. */
const ownModes = new WeakMap<StructureModel, DistortionModeSet>();
function symModesOf(structure: StructureModel): DistortionModeSet {
  let set = ownModes.get(structure);
  if (!set) ownModes.set(structure, (set = buildSymmetryModes(structure)));
  return set;
}

/** The mode set in force, when positions refine as mode amplitudes (single phase): the one built from a parent or an activation, else the structure's own. */
function modeSetOf(m: PdfPageModel): DistortionModeSet | null {
  if (m.extraPhases.length > 0 || m.positionMode !== "irreps") return null;
  if (m.modes) return m.modes.set;
  // An empty set (every site pinned by symmetry) cannot replace the position rows: atomic it stays.
  const own = symModesOf(m.loaded);
  return own.modes.length > 0 ? own : null;
}

/** The spin model in the fit: single-phase neutron data, and a model the spin field can represent (an incommensurate k is held out, not fitted approximately). */
function spinFitOf(m: PdfPageModel): SpinModel | null {
  const capable = m.extraPhases.length === 0 && m.pattern.scatteringType === "neutron";
  return capable && m.spinModel && !unsupportedMpdfModel(m.spinModel.magnetic) ? m.spinModel : null;
}

const views = new WeakMap<PdfPageModel, View>();
let lastView: View | null = null;

/**
 * What the page derives from its model, computed when first read. A quantity
 * whose inputs are the very values of the page viewed last is taken from it,
 * so a change recomputes only what depends on it.
 */
export function pageView(m: PdfPageModel): PdfPageView {
  const cached = views.get(m);
  if (cached) return cached;
  const v = new View(m, lastView);
  lastView?.detach();
  lastView = v;
  views.set(m, v);
  return v;
}

const same = (a: readonly unknown[], b: readonly unknown[]): boolean => a.length === b.length && a.every((x, i) => Object.is(x, b[i]));

/** The page's spec on a fit structure: the rows and bindings of its phases, spin model, site totals and mode set. */
function specFor(m: PdfPageModel, fit: StructureModel, set: DistortionModeSet | null, spin: SpinModel | null, multi: boolean): ReturnType<typeof buildPdfSpec> {
  const { extraPhases, pattern, siteTotals: totals } = m;
  const ties = Object.keys(totals).length > 0 ? { totals } : {};
  const base = multi
    ? buildMultiPhasePdfSpec([fit, ...extraPhases], pattern, ties)
    : spin
      // The magnetic build's rows join the nuclear ones.
      ? buildMpdfSpec(fit, pattern, { magnetic: spin.magnetic, params: [...spin.params], bindings: [...spin.bindings] }, ties)
      : buildPdfSpec(fit, pattern, ties);
  // Mode amplitudes in place of the per-coordinate position rows; a mode's binding on a riding hydrogen's position goes
  // (its position follows its parent), and a mode that moved riding hydrogens alone goes with it (task 036, round 2).
  if (!set) return base;
  const modes = withDistortionModes({ params: base.params, bindings: base.bindings }, set);
  const isOwn = riderOwnBinding([fit, ...extraPhases]);
  const bindings = modes.bindings.filter((b) => !isOwn(b));
  const bound = new Set(bindings.map((b) => b.parameterId));
  const lostAll = new Set(modes.bindings.filter(isOwn).map((b) => b.parameterId).filter((id) => !bound.has(id)));
  return { ...base, params: modes.params.filter((p) => !lostAll.has(p.id)), bindings };
}

/** The fit structure of a page: the loaded one (parentized under a mode set), in the ADP model switched to, over the seeds given. */
function fitStructureFor(base: StructureModel, adp: PdfPageModel["adp"], seeds: Readonly<Record<string, AtomSite["adp"]>>): StructureModel {
  return adp ? structureWithAdpModel({ ...base, sites: base.sites.map((site) => ({ ...site, adp: seeds[site.label] ?? site.adp })) }, adp.model) : base;
}

class View implements PdfPageView {
  private readonly slots = new Map<string, { readonly deps: readonly unknown[]; readonly value: unknown }>();

  constructor(private readonly m: PdfPageModel, private base: View | null) {}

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

  get multiPhase(): boolean {
    return this.m.extraPhases.length > 0;
  }

  get magneticCapable(): boolean {
    return !this.multiPhase && this.m.pattern.scatteringType === "neutron";
  }

  get spinBlockedReason(): string | null {
    const { spinModel } = this.m;
    return spinModel ? unsupportedMpdfModel(spinModel.magnetic) : null;
  }

  get spinFit(): SpinModel | null {
    return spinFitOf(this.m);
  }

  get symModes(): DistortionModeSet | null {
    return this.multiPhase ? null : symModesOf(this.m.loaded);
  }

  get modeSet(): DistortionModeSet | null {
    return modeSetOf(this.m);
  }

  get fitStructure(): StructureModel {
    const { loaded, adp } = this.m;
    const set = this.modeSet;
    // The mode parameters are anchored on the parentized structure.
    const base = set ? set.parentized : loaded;
    return this.memo("fitStructure", [base, adp], () => fitStructureFor(base, adp, adp?.seeds ?? {}));
  }

  get adpModel(): "isotropic" | "anisotropic" | "mixed" {
    const kinds = new Set(this.fitStructure.sites.map((site) => site.adp.kind));
    return kinds.size === 1 ? [...kinds][0]! : "mixed";
  }

  get phases(): readonly { readonly structure: StructureModel; readonly id: string }[] {
    const fit = this.fitStructure;
    const { extraPhases } = this.m;
    return this.memo("phases", [fit, extraPhases], () => [{ structure: fit, id: fit.id }, ...extraPhases.map((s) => ({ structure: s, id: s.id }))]);
  }

  get spec(): ReturnType<typeof buildPdfSpec> {
    const { extraPhases, pattern } = this.m;
    const fit = this.fitStructure;
    const set = this.modeSet;
    const spin = this.spinFit;
    const multi = this.multiPhase;
    const totals = this.m.siteTotals;
    return this.memo("spec", [fit, set, extraPhases, pattern, spin, totals], () => specFor(this.m, fit, set, spin, multi));
  }

  get bindings(): readonly ParameterBinding[] {
    return this.spec.bindings;
  }

  get primaryBindings(): readonly ParameterBinding[] {
    const bindings = this.bindings;
    return this.multiPhase ? this.memo("primaryBindings", [bindings, this.fitStructure.id], () => pdfPhaseBindingsFor(bindings, this.fitStructure.id)) : bindings;
  }

  get refinedPhases(): readonly StructureModel[] {
    const { params } = this.m;
    const phases = this.phases;
    const bindings = this.bindings;
    const multi = this.multiPhase;
    return this.memo("refinedPhases", [phases, params, bindings], () => {
      const values = valuesOf(params);
      return phases.map((ph) => applyParameters(ph.structure, multi ? pdfPhaseBindingsFor(bindings, ph.id) : bindings, values).model);
    });
  }

  get refinedMagnetic(): MagneticModel | null {
    const spin = this.spinFit;
    if (!spin) return null;
    const { params } = this.m;
    const bindings = this.bindings;
    return this.memo("refinedMagnetic", [spin, params, bindings], () => applyMagneticMoments(spin.magnetic, bindings, valuesOf(params), this.refinedPhases[0]!.cell));
  }

  get mpdfCurves(): ReturnType<typeof mpdfComponents> | null {
    const spin = this.spinFit;
    if (!spin) return null;
    const { pattern, params, fitRange } = this.m;
    const fit = this.fitStructure;
    const bindings = this.bindings;
    return this.memo("mpdfCurves", [spin, fit, pattern, params, bindings, fitRange], () => mpdfComponents(fit, spin.magnetic, pattern, params, bindings, fitRange));
  }

  get curves(): { readonly x: number[]; readonly yObs: number[]; readonly yCalc: number[]; readonly diff: number[] } {
    // With a spin model the fit is the mPDF co-refinement, so the curves include the magnetic term.
    const mpdf = this.mpdfCurves;
    if (mpdf) return this.memo("curves", [mpdf], () => ({ x: mpdf.x, yObs: mpdf.yObs, yCalc: mpdf.yCalc, diff: mpdf.diff }));
    const { pattern, params, fitRange } = this.m;
    const bindings = this.bindings;
    if (this.multiPhase) {
      const phases = this.phases;
      return this.memo("curves", [null, phases, pattern, params, bindings, fitRange], () => multiPhasePdfCurves(phases, pattern, params, bindings, fitRange));
    }
    const fit = this.fitStructure;
    // The page still stands where its fit ended: the curve is the fit's own, not computed again.
    const fitted = fittedCurve(this.m);
    return this.memo("curves", [null, fit, pattern, params, bindings, fitRange, fitted], () => {
      if (!fitted) return pdfCurves(fit, pattern, params, bindings, fitRange);
      const yObs = pattern.points.map((p) => p.gObs);
      return { x: pattern.points.map((p) => p.r), yObs, yCalc: Array.from(fitted), diff: yObs.map((o, i) => o - fitted[i]!) };
    });
  }

  get rw(): number {
    return rwOf(this.curves, this.m.fitRange);
  }

  get observationCount(): number {
    const { fitRange } = this.m;
    return this.curves.x.filter((r) => r >= fitRange.min && r <= fitRange.max).length;
  }

  get motionConflict(): string | null {
    const { params } = this.m;
    return this.memo("motionConflict", [params], () => correlatedMotionConflict(params));
  }

  get adpWarning(): string | null {
    // A CIF with no U column loads every site at B = 0, which wrecks a real-space fit silently.
    const phases = this.phases;
    return this.memo("adpWarning", [phases], () => zeroAdpWarning(phases.map((p) => p.structure)));
  }

  get radiationWarning(): string | null {
    return this.m.pattern.radiationAssumed
      ? "The data file names no radiation, so it is read as X-ray data. Neutrons weight the pairs differently (Mn, Ti, V, Li and H scatter with negative lengths): confirm the radiation before reading the fit."
      : null;
  }
}

function valuesOf(params: readonly RefinementParameter[]): Record<string, number> {
  const values: Record<string, number> = {};
  for (const p of params) values[p.id] = p.value;
  return values;
}

/** Rw over G(r) inside the window, from these curves (the workbench's live curve too). */
export function rwOf(curves: { readonly x: readonly number[]; readonly yObs: readonly number[]; readonly yCalc: readonly number[] }, fitRange: FitWindow): number {
  let num = 0;
  let den = 0;
  for (let i = 0; i < curves.x.length; i++) {
    const r = curves.x[i]!;
    if (r < fitRange.min || r > fitRange.max) continue;
    const d = curves.yObs[i]! - curves.yCalc[i]!;
    num += d * d;
    den += curves.yObs[i]! * curves.yObs[i]!;
  }
  return den > 0 ? Math.sqrt(num / den) : NaN;
}

/**
 * What the spec depends on, by identity: a fit, scan or posterior run that
 * lands after any of these changed belongs to another parameter set and is
 * dropped (`landsOn`).
 */
export type SpecKey = readonly unknown[];

export function specKeyOf(m: PdfPageModel): SpecKey {
  return [m.loaded, m.extraPhases.length > 0 ? m.extraPhases : null, m.pattern, modeSetOf(m), m.adp, spinFitOf(m), m.siteTotals];
}

/** Whether something computed on the page with this key may land on this page. */
export function landsOn(m: PdfPageModel, key: SpecKey): boolean {
  return same(specKeyOf(m), key);
}

// ── the rows across a change of the spec ─────────────────────────────────────

/**
 * Kinds whose ids do not depend on the setting: an activation carries only
 * these (cell rows and U modes of another setting share ids with different
 * meanings). The mPDF envelope rows are problem-level too; the moment ids are not.
 */
const SETTING_FREE = new Set([
  "pdfScale", "qdamp", "qbroad", "delta1", "delta2", "sratio", "rcut", "spdiameter", "occupancy", "scale",
  "mpdfOrdScale", "mpdfParaScale", "mpdfPsigma", "corrLength",
]);

/**
 * The next page after a change of its spec on the same structure and data
 * (the position parameterization, the mode set, the ADP model, the spin
 * model): the rows the new spec gives, each keeping its value and free choice
 * by id; under another position parameterization the positions re-seeded
 * exactly from the current geometry (an interpolation onto the new position
 * rows, not a fit; the same position rows carry by id), unless `kick` keeps
 * the spec's own seeds (an activation's starting kick, which also carries
 * only the setting-free kinds); so too when the fit moves between a supercell
 * child and the parent (✕ clear, the Positions toggle), whose cells differ;
 * a new spin model's moment rows as handed over.
 * The last fit, the posterior and the boxcar scan belong to the old rows and
 * are cleared.
 */
function withSpecChange(m: PdfPageModel, change: Partial<Pick<PdfPageModel, "positionMode" | "modes" | "adp" | "spinModel" | "siteTotals">>, how: { readonly kick?: boolean } = {}): PdfPageModel {
  // A change the spec does not see (the mode toggle on a multi-phase page, a spin model on X-ray data) keeps the rows and the fit.
  if (landsOn({ ...m, ...change }, specKeyOf(m))) return { ...m, ...change };
  const draft: PdfPageModel = { ...m, ...change, result: null, sample: null, boxcarRun: null };
  const prev = pageView(m);
  const next = pageView(draft);
  const spinChanged = next.spinFit !== prev.spinFit;
  const before = new Map(m.params.map((p) => [p.id, p]));
  // Into or out of a supercell child's own cell: the geometry and the cell's rows do not carry, as on an activation.
  const fresh = how.kick === true || ownCellFit(m) !== ownCellFit(draft);
  // The same position rows before and after (the ADP model, the spin model or a site total changed, not the
  // position parameterization): they carry by id as every other row does. Solving for them again left round-off
  // (1e-15 Å) in the rows that were exactly 0, and put their free choice back to the spec's default.
  const samePositions = draft.positionMode === m.positionMode && modeSetOf(draft) === modeSetOf(m);
  // Positions re-seed on a single-phase page; a multi-phase page has no other parameterization, so its rows carry by id.
  const realized = fresh || prev.multiPhase || samePositions ? null : applyParameters(prev.fitStructure, prev.bindings, valuesOf(m.params)).model;
  const posSeed = realized ? positionShiftValuesFor(next.fitStructure, next.bindings, realized) : null;
  const params = next.spec.params.map((p) => {
    if (p.kind === "positionShift" && posSeed) {
      const v = posSeed[p.id] ?? 0;
      // Rows carrying a real displacement enter free (they hold the fit); the rest keep the spec's default.
      return { ...p, value: v, fixed: Math.abs(v) > 1e-8 ? false : p.fixed };
    }
    if (p.kind === "positionShift" && fresh) return p;
    if (fresh && !SETTING_FREE.has(p.kind)) return p;
    // A new spin model's moment rows replace the old ones: moment ids repeat across magnetic groups.
    if (spinChanged && isMagneticModelParameterKind(p.kind)) return p;
    const old = before.get(p.id);
    return old ? { ...p, value: old.value, fixed: old.fixed } : p;
  });
  // A shared site's last occupancy follows the kept others (and a new total).
  return { ...draft, params: withCurrentTies(params) };
}

/** The supercell child the page fits (ModesInForce.ownCell, its modes refining); null while the fit is in the loaded structure's cell. */
function ownCellFit(m: PdfPageModel): DistortionModeSet | null {
  return m.modes?.ownCell && modeSetOf(m) !== null ? m.modes.set : null;
}

// ── the changes ──────────────────────────────────────────────────────────────

/** Free or fix rows by id. */
export function withFixed(m: PdfPageModel, changes: readonly { readonly id: string; readonly fixed: boolean }[]): PdfPageModel {
  const fixed = new Map(changes.map((c) => [c.id, c.fixed]));
  return { ...m, params: m.params.map((p) => (fixed.has(p.id) ? { ...p, fixed: fixed.get(p.id)! } : p)) };
}

/** One row edited in the parameter panel; the rows tied to it follow. */
export function withParameter(m: PdfPageModel, id: string, patch: Partial<RefinementParameter>): PdfPageModel {
  // A value edited, and those that follow it, lose an esd they carried; the fit's, on the page, goes with it (editedSinceFit).
  return { ...m, params: withCurrentTies(m.params.map((p) => (p.id === id ? patchedRow(p, patch) : p))) };
}

/**
 * One shared site's total occupancy (by its key, the first member's label): 1
 * clears it, below 1 leaves vacancies. The spec changes (the last occupancy's
 * tie), so the last fit is cleared; every row keeps its value and the last
 * occupancy follows the new total.
 */
export function withSiteTotal(m: PdfPageModel, key: string, total: number): PdfPageModel {
  const { [key]: _old, ...rest } = m.siteTotals;
  return withSpecChange(m, { siteTotals: total === 1 ? rest : { ...rest, [key]: total } });
}

/** Values back to their starting values (these ids, or every one), every row and free choice kept; the last fit cleared when every row is reset (a reset of some rows is an edit of those). */
export function withReset(m: PdfPageModel, ids?: readonly string[]): PdfPageModel {
  const only = ids ? new Set(ids) : null;
  // A reset of some rows is an edit of those rows: the fit stays, and they and their followers have no esd of it (editedSinceFit).
  return { ...m, params: withoutMovedEsds(m.params, withCurrentTies(m.params.map((p) => (only && !only.has(p.id) ? p : { ...p, value: p.initialValue })))), ...(only ? {} : { result: null }) };
}

/** The fit window; null restores the page's default. */
export function withFitRange(m: PdfPageModel, range: FitWindow | null): PdfPageModel {
  return { ...m, fitRange: range ? { min: range.min, max: range.max } : m.defaultRange };
}

/**
 * The primary phase's ADP model: one U per site, or the symmetry-allowed
 * tensor, seeded from the ADPs as refined so far; the new rows enter fixed.
 * The same model is no change.
 */
export function withAdpModel(m: PdfPageModel, anisotropic: boolean): PdfPageModel {
  const v = pageView(m);
  const model = anisotropic ? "anisotropic" : "isotropic";
  if (model === v.adpModel) return m;
  const refined = applyParameters(v.fitStructure, v.primaryBindings, valuesOf(m.params)).model;
  return withSpecChange(m, { adp: { model, seeds: Object.fromEntries(refined.sites.map((site) => [site.label, site.adp])) } });
}

/** Positions as per-coordinate shifts or as mode amplitudes; the geometry carries over exactly. */
export function withPositionMode(m: PdfPageModel, mode: "atomic" | "irreps"): PdfPageModel {
  if (mode === m.positionMode) return m;
  return withSpecChange(m, { positionMode: mode });
}

/** Back to the parent's per-coordinate positions: the mode set in force dropped (✕ clear). */
export function withoutModes(m: PdfPageModel): PdfPageModel {
  if (m.modes === null && m.positionMode === "atomic") return m;
  return withSpecChange(m, { modes: null, positionMode: "atomic" });
}

/**
 * The structure decomposed against a high-symmetry parent into refinable
 * distortion-mode amplitudes, seeded to reproduce it exactly (the curve does
 * not move). The loaded structure is the child, in its own cell: a supercell
 * of the parent or the parent's cell. decomposeChild finds the basis and
 * origin and splits the distortion into the parent's irreps, site by site
 * (subgroup engine phase 4); where it cannot pair the two (a site missing, a
 * setting it does not reach), the same-lattice pairing of buildDistortionModes
 * is used as before. `message`: why nothing changed, or what the set holds.
 */
export function withParentModes(m: PdfPageModel, parent: StructureModel, parentName: string): { readonly model: PdfPageModel; readonly message: string } {
  let reason: string;
  try {
    const d = decomposeChild(parent, m.loaded);
    if (d.set.modes.length > 0) {
      const set = d.set;
      const cells = set.amplitudeCells!;
      const irreps = [...new Set(set.modes.filter((mode) => Math.abs(mode.observedAmplitude) > 1e-5).map((mode) => mode.irrep!.label))];
      const total = isodistortAmplitudes(set.totalAmplitude, cells);
      return {
        model: withSpecChange(m, { modes: { set, parentName }, positionMode: "irreps" }),
        message: `${set.modes.length} mode(s) by parent irrep${irreps.length > 0 ? ` (${irreps.join(", ")} carry the distortion)` : ""}, total |A| = ${set.totalAmplitude.toFixed(4)} Å (A_s ${total.as.toFixed(4)}, A_p ${total.ap.toFixed(4)}) · ${formatChildBasis(d.basis, d.origin)}${d.unpaired.length ? ` · unpaired: ${d.unpaired.join(", ")}` : ""}`,
      };
    }
    reason = "no displacement the child's sites allow";
  } catch (e) {
    reason = e instanceof Error ? e.message : String(e);
  }
  const set = buildDistortionModes(parent, m.loaded);
  if (set.modes.length === 0) return { model: m, message: `no child site could be paired with the parent structure — check that both CIFs share the same lattice/setting (by parent irrep: ${reason})` };
  return {
    model: withSpecChange(m, { modes: { set, parentName }, positionMode: "irreps" }),
    message: `${set.modes.length} mode(s), total |A| = ${set.totalAmplitude.toFixed(4)} Å${set.unpaired.length ? ` · unpaired: ${set.unpaired.join(", ")}` : ""} · paired on the same lattice (not by parent irrep: ${reason})`,
  };
}

/**
 * The modes of an ISODISTORT mode CIF (parsers/modeCif.ts) in force: the
 * file's child, its modes and amplitudes as the file gives them. Where the
 * loaded structure is the file's parent (its space group), the child is fitted
 * in its own cell, as an activated supercell child is, and ✕ clear returns to
 * the parent. Where the loaded structure is the file's child (its group and
 * sites), the modes are refined on it, as a decomposition is. Anything else is
 * refused with the reason; so is a multi-phase page.
 */
export function withModeCif(m: PdfPageModel, parsed: ModeCif, fileName: string): { readonly model: PdfPageModel; readonly label: string; readonly message: string } {
  const child = parsed.structure;
  const name = child.spaceGroup.hermannMauguin ?? "child";
  const label = `${name}${child.spaceGroup.number !== undefined ? ` #${child.spaceGroup.number}` : ""} (mode CIF)`;
  if (m.extraPhases.length > 0) return { model: m, label, message: `${label}: a mode CIF is refined on a single-phase page` };
  const set = parsed.set;
  const ignored = parsed.ignored.length > 0 ? ` · not read: its ${parsed.ignored.join(", ")} modes` : "";
  const total = isodistortAmplitudes(set.totalAmplitude, set.amplitudeCells ?? { child: 1, parent: 1 });
  const summary = `${set.modes.length} mode(s) from ${fileName} (${parsed.materia ? "MATERIA" : "ISODISTORT"}), total |A| = ${set.totalAmplitude.toFixed(4)} Å (A_s ${total.as.toFixed(4)}, A_p ${total.ap.toFixed(4)})${ignored}`;
  const loaded = m.loaded;
  const sameGroup = (number: number | undefined, symbol: string | undefined, sg: StructureModel["spaceGroup"]): boolean =>
    (number !== undefined && sg.number === number) || (symbol !== undefined && isodistortSymbol(symbol) === isodistortSymbol(sg.hermannMauguin));
  // The loaded structure is the file's parent: the child in its own cell.
  if (sameGroup(parsed.parentNumber, parsed.parentSymbol, loaded.spaceGroup)) {
    const ownId = (x: StructureModel): StructureModel => ({ ...x, id: loaded.id });
    const inForce: DistortionModeSet = {
      ...set,
      parentized: ownId(set.parentized),
      bindings: set.bindings.map((b) => ({ ...b, targetId: loaded.id })),
    };
    return {
      model: withSpecChange(m, { modes: { set: inForce, parentName: label, fromActivation: true, ownCell: true }, positionMode: "irreps" }, { kick: true }),
      label,
      message: `${summary} · the child fitted in its own cell, ✕ clear returns to ${loaded.spaceGroup.hermannMauguin ?? "the parent"}`,
    };
  }
  // The loaded structure is the file's child: the modes on it.
  const labels = new Map(loaded.sites.map((x) => [x.label, x] as const));
  if (sameGroup(child.spaceGroup.number, child.spaceGroup.hermannMauguin, loaded.spaceGroup) && child.sites.every((x) => labels.get(x.label)?.element === x.element)) {
    const refOf = new Map(set.parentized.sites.map((x) => [x.label, x.position] as const));
    const inForce: DistortionModeSet = {
      ...set,
      parentized: { ...loaded, sites: loaded.sites.map((x) => (refOf.has(x.label) ? { ...x, position: refOf.get(x.label)! } : x)) },
      bindings: set.bindings.map((b) => ({ ...b, targetId: loaded.id })),
    };
    return { model: withSpecChange(m, { modes: { set: inForce, parentName: label }, positionMode: "irreps" }), label, message: `${summary} · on the loaded structure` };
  }
  const parentName = `${parsed.parentSymbol ?? "?"}${parsed.parentNumber !== undefined ? ` #${parsed.parentNumber}` : ""}`;
  return { model: m, label, message: `${fileName}: its parent is ${parentName} and its child ${name}; the loaded structure is neither (${loaded.spaceGroup.hermannMauguin ?? "?"}). Load one of them first.` };
}

/**
 * The mode set in force as an ISODISTORT mode CIF (export/modeCif.ts): the
 * child at the current values (cell, ADPs, positions), its modes, amplitudes
 * and free state. Null when the set is not one by parent irrep (the
 * structure's own modes, a same-lattice pairing) or positions refine per
 * coordinate.
 */
export function modeCifOf(m: PdfPageModel): { readonly fileName: string; readonly text: string } | null {
  const v = pageView(m);
  const set = v.modeSet;
  if (!set || !set.parent || set.modes.length === 0 || set.modes.some((mode) => !mode.irrep)) return null;
  const values = valuesOf(m.params);
  const child = applyParameters(v.fitStructure, v.bindings, values).model;
  const free = Object.fromEntries(m.params.map((p) => [p.id, !p.fixed]));
  const base = (child.name || "child").replace(/[^A-Za-z0-9_-]+/g, "_");
  return { fileName: `${base}_modes.cif`, text: modeCif({ set, child, values, free, version: APP_VERSION, xray: m.pattern.scatteringType === "xray" }) };
}

/** The child basis in words: "a′ = −a+c, b′ = −a−c, c′ = −2b, origin (0, 0, ½)". */
function formatChildBasis(P: readonly (readonly number[])[], p: readonly number[]): string {
  const axis = (j: number): string => {
    let out = "";
    ["a", "b", "c"].forEach((name, i) => {
      const x = Math.round(P[i]![j]! * 12) / 12;
      if (x === 0) return;
      const mag = Math.abs(x) === 1 ? "" : fraction(Math.abs(x));
      out += `${x < 0 ? "−" : out === "" ? "" : "+"}${mag}${name}`;
    });
    return out || "0";
  };
  return `a′ = ${axis(0)}, b′ = ${axis(1)}, c′ = ${axis(2)}, origin (${p.map((x) => fraction(x)).join(", ")})`;
}

function fraction(x: number): string {
  for (const d of [1, 2, 3, 4, 6, 8, 12, 24]) {
    const n = Math.round(x * d);
    if (Math.abs(x * d - n) < 1e-9) return d === 1 ? String(n) : `${n}/${d}`;
  }
  return x.toFixed(4);
}

/** The starting amplitude of an activated mode (Å, whole cell): a polar mode's χ² is stationary at 0. */
export const ACTIVATION_KICK = 0.05;

/**
 * The mode set with its activated (seeded) mode free at the starting kick, on
 * both routes that lower the symmetry; null when no mode is active (a seed of
 * pure rigid translation is projected away). The kick is targeted by the
 * active mode's id, never by index.
 */
function kicked(set: DistortionModeSet): DistortionModeSet | null {
  const activeId = set.modes.find((mode) => mode.active)?.id;
  if (activeId === undefined) return null;
  return { ...set, parameters: set.parameters.map((p) => (p.id === activeId ? { ...p, value: ACTIVATION_KICK, initialValue: ACTIVATION_KICK, fixed: false } : p)) };
}

/**
 * The mode set with several modes kicked: the order parameter of a supercell
 * child, the modes of the irreps that together lower the parent to it. Each
 * is free at ACTIVATION_KICK·w_k/|w| with fixed, distinct weights w_k, so the
 * kick totals ACTIVATION_KICK and no special combination keeps a higher
 * symmetry; one mode alone gets ACTIVATION_KICK.
 */
function kickedModes(set: DistortionModeSet, ids: readonly string[]): DistortionModeSet {
  const w = ids.map((_, k) => 1 + 0.5 * Math.sin(1.7 * (k + 1) + 0.3));
  const n = Math.hypot(...w);
  const value = new Map(ids.map((id, k) => [id, (ACTIVATION_KICK * w[k]!) / n] as const));
  return {
    ...set,
    modes: set.modes.map((mode) => (value.has(mode.id) ? { ...mode, active: true } : mode)),
    parameters: set.parameters.map((p) => (value.has(p.id) ? { ...p, value: value.get(p.id)!, initialValue: value.get(p.id)!, fixed: false } : p)),
  };
}

/**
 * A chosen subgroup: the child realized (Wyckoff orbits split) from the
 * current refined geometry, with every distortion it permits as an amplitude;
 * the setting-free rows carry over. `label` names it.
 *
 * At the parent's geometry χ² is invariant under the parent group, so its
 * derivative along every symmetry-breaking mode is exactly zero, and a mode
 * started at 0 never moves. As on the irrep route (withActivatedMode), the
 * order parameter that lowers the parent to this subgroup — a field with
 * exactly its symmetry, from the primary irrep or, when no single irrep
 * reaches it, the fewest irreps coupled (subgroupOrderParameter) — leads the
 * mode set, free, at the ACTIVATION_KICK starting amplitude. The other modes
 * start at 0, fixed; once the kick has broken the symmetry they are no longer
 * stationary, so freeing them later lets them move. With no such field (the
 * subgroup differs from the parent in its metric only) nothing is kicked.
 */
export function withSubgroup(m: PdfPageModel, node: SubgroupNode): { readonly model: PdfPageModel; readonly label: string; readonly message: string } {
  const name = node.identity.hermannMauguin ?? node.identity.pointGroup ?? "subgroup";
  const label = node.identity.number !== undefined ? `${name} #${node.identity.number}` : `${name} (index ${node.index})`;
  const v = pageView(m);
  const refined = applyParameters(v.fitStructure, v.bindings, valuesOf(m.params)).model;
  const child = realizeSubgroup(refined, node.operations, node.identity);
  let order: ReturnType<typeof subgroupOrderParameter> = null;
  let orderFailed: string | null = null;
  try {
    order = subgroupOrderParameter(refined, node.operations);
  } catch (e) {
    orderFailed = e instanceof Error ? e.message : String(e);
  }
  const seeds = order ? [{ axes: fieldSeedAxes(child, order.field), label: `${order.irreps.join(" + ")} → ${name}` }] : [];
  const built = buildSymmetryModes(child, { seeds });
  if (built.modes.length === 0) return { model: m, label, message: `${label}: this subgroup leaves every site symmetry-pinned — no refinable distortion modes` };
  const set = kicked(built);
  const sites = `${child.sites.length} child site(s) · ${built.modes.length} distortion mode(s)`;
  return {
    model: withSpecChange(m, { modes: { set: set ?? built, parentName: label, fromActivation: true }, positionMode: "irreps" }, { kick: true }),
    label,
    message: set && order
      ? `lowered to ${label}: ${sites} · the order parameter (${order.irreps.join(" + ")}) free from ${ACTIVATION_KICK} Å${order.reachesTarget ? "" : " (the displacements allowed keep a higher symmetry; the rest is the cell's)"} — free the other rows to refine them (Positions group)`
      : orderFailed
        ? `lowered to ${label}: ${sites} — the order parameter could not be built (${orderFailed}), so the modes start at 0 and a symmetry-breaking one cannot leave it`
        : `lowered to ${label}: ${sites} — no displacement breaks the parent's symmetry here (only the cell can), so the modes start at 0; free the rows to refine (Positions group)`,
  };
}

/**
 * One symmetry-breaking mode activated from the current refined geometry: the
 * isotropy subgroup's child realized, the activated field the leading free
 * amplitude with a small starting kick (±a are inversion domains with the
 * same G(r), so a gradient fit could never leave 0); the setting-free rows
 * carry over. `sub` is one of the irrep's isotropy subgroups (its operations
 * in the parent's cell, isotropySubgroups.ts): the field is built again on the
 * refined geometry, a generic optic field of the irrep that the subgroup fixes.
 */
export function withActivatedMode(m: PdfPageModel, term: DisplaciveIrrepTerm, sub: { readonly identity: SubgroupIdentity; readonly operations: readonly SymmetryOperation[] }): { readonly model: PdfPageModel; readonly label: string; readonly message: string } {
  const subName = sub.identity.hermannMauguin ?? sub.identity.pointGroup ?? "subgroup";
  const label = `${term.irrep.label} → ${subName}`;
  const v = pageView(m);
  // From the refined geometry, not the loaded CIF: the child spec then self-seeds the refined values in its own setting.
  const refined = applyParameters(v.fitStructure, v.bindings, valuesOf(m.params)).model;
  // The field again on the refined anchor (the atoms moved with the fit): the irrep by its label, then its field the subgroup fixes.
  const termNow = decomposeDisplacementRepresentation(refined).terms.find((t) => t.irrep.label === term.irrep.label && !t.trivial);
  if (!termNow) {
    // A decentring irrep (X, H, …): its isotropy subgroup realized in the parent's cell, the child's modes per parent irrep.
    const x = decentringTerms(refined).find((t) => t.term.irrep.label === term.irrep.label);
    const act = x ? activateIsotropySubgroup(refined, x.term, sub.operations, label, x.star.label) : null;
    if (!act) return { model: m, label, message: `activation failed: ${label} not found on the refined structure (did the fit lower the effective symmetry?)` };
    const set = kicked(act.modeSet);
    if (!set) return { model: m, label, message: `activation of ${label} produced no refinable mode — nothing to do` };
    return {
      model: withSpecChange(m, { modes: { set, parentName: label, fromActivation: true }, positionMode: "irreps" }, { kick: true }),
      label,
      message: `activated ${label}${act.identity.number !== undefined ? ` (#${act.identity.number})` : ""} in the parent's cell: ${act.child.sites.length} child site(s) · ${set.modes.length} modes by parent irrep · the order parameter free from ${ACTIVATION_KICK} Å`,
    };
  }
  const fieldNow = termNow ? isotropyField(refined, termNow, sub.operations) : null;
  if (!fieldNow) return { model: m, label, message: `activation failed: ${label} not found on the refined structure (did the fit lower the effective symmetry?)` };
  const act = activateDisplacementMode(refined, fieldNow, label);
  // A purely acoustic field is projected away: nothing to kick.
  const set = kicked(act.modeSet);
  if (!set) return { model: m, label, message: `activation of ${label} produced no refinable mode (the field is pure rigid translation) — nothing to do` };
  return {
    model: withSpecChange(m, { modes: { set, parentName: label, fromActivation: true }, positionMode: "irreps" }, { kick: true }),
    label,
    message: `activated ${label}${sub.identity.number !== undefined ? ` (#${sub.identity.number})` : ""}: ${act.child.sites.length} child site(s) · starting amplitude ${ACTIVATION_KICK} Å`,
  };
}

/** A subgroup of the same-cell lattice that is not a t-subgroup: a decentring k-subgroup or a general one. */
export interface SameCellChoice {
  readonly operations: readonly SymmetryOperation[];
  readonly identity: SubgroupIdentity;
  readonly index: IndexSplit;
}

/**
 * A k- or general subgroup picked from the same-cell lattice: the child
 * realized in the parent's conventional cell from the current refined
 * geometry (orbits split), its modes per parent irrep, and the order parameter
 * that lowers the parent to it — from the Γ and decentring irreps, the fewest
 * that reach it — leading, free from the ACTIVATION_KICK; the other modes
 * start at 0, fixed. As withSubgroup does for a t-subgroup.
 */
export function withSameCellSubgroup(m: PdfPageModel, node: SameCellChoice): { readonly model: PdfPageModel; readonly label: string; readonly message: string } {
  const name = node.identity.hermannMauguin ?? node.identity.pointGroup ?? "subgroup";
  const label = node.identity.number !== undefined ? `${name} #${node.identity.number}` : `${name} (index ${node.index.t * node.index.k})`;
  const v = pageView(m);
  const refined = applyParameters(v.fitStructure, v.bindings, valuesOf(m.params)).model;
  let lowered: ReturnType<typeof lowerToSubgroup>;
  try {
    lowered = lowerToSubgroup(refined, node.operations, node.identity, name);
  } catch (e) {
    return { model: m, label, message: `${label}: ${e instanceof Error ? e.message : String(e)}` };
  }
  const built = lowered.modeSet;
  if (built.modes.length === 0) return { model: m, label, message: `${label}: this subgroup leaves every site symmetry-pinned — no refinable distortion modes` };
  const set = lowered.order ? kicked(built) : null;
  const sites = `${lowered.child.sites.length} child site(s) · ${built.modes.length} modes by parent irrep`;
  return {
    model: withSpecChange(m, { modes: { set: set ?? built, parentName: label, fromActivation: true }, positionMode: "irreps" }, { kick: true }),
    label,
    message: set && lowered.order
      ? `lowered to ${label} in the parent's cell: ${sites} · the order parameter (${lowered.order.irreps.join(" + ")}) free from ${ACTIVATION_KICK} Å${lowered.order.reachesTarget ? "" : " (the displacements allowed keep a higher symmetry)"} — free the other rows to refine them (Positions group)`
      : `lowered to ${label} in the parent's cell: ${sites} — no displacement breaks the parent's symmetry here, so the modes start at 0`,
  };
}

/** A cell-multiplying child picked in the supercell view: its elements of the factor group the view built, and its name. */
export interface SupercellChoice {
  readonly group: FactorGroup;
  readonly elements: readonly number[];
  readonly identity: SubgroupIdentity;
  /** The irrep the child was activated from (the irreps view), by its characters on the group's elements: the order parameter, when its modes reach the child. */
  readonly primary?: readonly number[];
  /** The coupled irreps a By subgroup row names (by their characters): the order parameter, when their modes together reach the child and no fewer irreps do. */
  readonly coupled?: readonly (readonly number[])[];
}

/**
 * A cell-multiplying child from the supercell view (subgroup engine phases 3
 * and 4): the child realised in its own cell from the current refined
 * geometry (realisation.ts: the standard setting's cell and operations, every
 * orbit split), refined as an ordinary structure there, so the G(r) and its
 * pairs are the supercell's. Its positions refine as its displacive modes by
 * parent irrep (supercellModes.ts), labelled with the irrep and the parent
 * site. χ² is stationary at the parent's geometry, so the order parameter is
 * kicked: the modes of the fewest irreps that together lower the parent to
 * the child (the irrep it was activated from, when it reaches the child),
 * free from ACTIVATION_KICK in all; the others start at 0, fixed. The
 * setting-free rows carry over; the cell and ADP rows are the child's.
 */
export function withSupercellChild(m: PdfPageModel, choice: SupercellChoice): { readonly model: PdfPageModel; readonly label: string; readonly message: string } {
  const { identity } = choice;
  const name = identity.hermannMauguin ?? identity.pointGroup ?? "subgroup";
  const label = identity.number !== undefined ? `${name} #${identity.number}` : `${name} (index ${identity.index})`;
  if (m.extraPhases.length > 0) return { model: m, label, message: `${label}: a supercell child is refined on a single-phase page` };
  const v = pageView(m);
  const refined = applyParameters(v.fitStructure, v.bindings, valuesOf(m.params)).model;
  let realised: RealisedChild;
  let basis: SupercellModeBasis;
  try {
    realised = realiseChild(refined, choice.group, choice.elements, identity);
    basis = supercellModeBasis(refined, choice.group, choice.elements, realised, { arms: "bound" });
  } catch (e) {
    return { model: m, label, message: `${label}: ${e instanceof Error ? e.message : String(e)}` };
  }
  if (basis.modes.length === 0) return { model: m, label, message: `${label}: every site of the child is symmetry-pinned — no refinable displacement` };
  // The order parameter: the fewest irreps that reach the child; failing that, every symmetry-breaking one.
  const order = orderParameterIrreps(basis, choice.primary, choice.coupled);
  const breaking = basis.irreps.map((ir, i) => ({ ir, i })).filter(({ ir }) => ir.direction !== undefined).map(({ i }) => i);
  const kickedIrreps = order ?? breaking;
  const kicked = basis.modes.map((mode, i) => ({ mode, i })).filter(({ mode }) => kickedIrreps.includes(mode.irrep)).map(({ i }) => i);
  const built = irrepModeSet(refined, realised, basis, { first: kicked });
  const ids = built.modes.filter((mode) => kicked.some((i) => basis.modes[i]!.label === mode.label)).map((mode) => mode.id);
  const set = ids.length > 0 ? kickedModes(built, ids) : null;
  const dropped = realised.dropped.length > 0 ? ` (not carried: ${realised.dropped.join(", ")})` : "";
  const irreps = new Set(basis.modes.map((mode) => mode.irrep)).size;
  const sites = `${realised.structure.sites.length} child site(s), ${realised.atoms.length} atoms in the cell (×${+realised.volumeRatio.toFixed(4)} the parent's) · ${built.modes.length} mode(s) in ${irreps} parent irrep(s)`;
  const named = kickedIrreps.map((i) => basis.irreps[i]!.label).join(" + ");
  return {
    model: withSpecChange(m, { modes: { set: set ?? built, parentName: label, fromActivation: true, ownCell: true }, positionMode: "irreps" }, { kick: true }),
    label,
    message: set
      ? `realised ${label} in its own cell: ${sites} · the order parameter (${named}${order ? "" : ": no three irreps reach the child, so every symmetry-breaking one"}) free from ${ACTIVATION_KICK} Å — free the other rows to refine them (Positions group)${dropped}`
      : `realised ${label} in its own cell: ${sites} — no displacement breaks the parent's symmetry here (only the cell can), so the modes start at 0${dropped}`,
  };
}

/** The mode amplitudes for the report: MATERIA's A and ISODISTORT's A_s and A_p. */
function reportModesOf(m: PdfPageModel, v: ReturnType<typeof pageView>): ReportModes | null {
  const set = v.modeSet;
  if (!set || m.positionMode !== "irreps") return null;
  const own = latticeCentring(set.parentized.spaceGroup.operations).length;
  const cells = set.amplitudeCells ?? { child: own, parent: own };
  return {
    against: m.modes?.parentName ?? m.loaded.spaceGroup.hermannMauguin ?? "the loaded group",
    cells,
    rows: set.modes.map((mode) => {
      const a = m.params.find((p) => p.id === mode.id)?.value ?? 0;
      const esd = fittedEsds(m.params, m.result)[mode.id];
      const { as, ap } = isodistortAmplitudes(a, cells);
      return { label: mode.label, a, ...(esd !== undefined ? { esd } : {}), as, ap };
    }),
  };
}

/**
 * A spin model from the magnetic page, replaced wholesale (never merged): its
 * moment rows join the fit as handed over (none for a preview, which shows the
 * model's own moments), or null to remove it. A model the spin field cannot
 * represent (an incommensurate k) is refused: `message` says why.
 */
export function withSpinModel(m: PdfPageModel, spin: SpinModel | null): { readonly model: PdfPageModel; readonly message: string | null } {
  const unsupported = spin ? unsupportedMpdfModel(spin.magnetic) : null;
  if (unsupported) return { model: m, message: unsupported };
  return { model: withSpecChange(m, { spinModel: spin }), message: null };
}

/**
 * Another structure loaded on the same data: the rows built afresh, and the
 * mode set, the ADP switch, the spin model, the last fit, the posterior and
 * the scan go with the old structure. A reopened project's window gives way
 * to the page's own default. A demo's converged values go too: they are the
 * demo structure's, and by id they would land on the new model's rows (its
 * cubic cell_a on a hexagonal cell). The demo's window is the data's and stays.
 */
export function withLoadedStructure(m: PdfPageModel, loaded: StructureModel): PdfPageModel {
  if (loaded === m.loaded) return m;
  const { values: _demoValues, ...preset } = m.preset;
  return rebuilt({ ...m, loaded, preset, modes: null, adp: null, spinModel: null });
}

/** Phases added or removed (a multi-phase G(r) sum): the rows built afresh, the scale split across the phases. */
export function withExtraPhases(m: PdfPageModel, extraPhases: readonly StructureModel[]): PdfPageModel {
  if (extraPhases === m.extraPhases || (extraPhases.length === 0 && m.extraPhases.length === 0)) return m;
  return rebuilt({ ...m, extraPhases }, false);
}

/** Another G(r) on the same page (it is keyed on the data's id): the rows built afresh, the default window the new data's. */
export function withPattern(m: PdfPageModel, pattern: PdfPattern): PdfPageModel {
  if (pattern === m.pattern) return m;
  return rebuilt({ ...m, pattern });
}

/** A page whose rows are built afresh; on another structure or data the default window is the page's own again, and the window follows it if it moved. */
function rebuilt(m: PdfPageModel, newDefault = true): PdfPageModel {
  const defaultRange = newDefault ? defaultRangeOf(m.pattern, m.preset.fitRange) : m.defaultRange;
  const moved = defaultRange.min !== m.defaultRange.min || defaultRange.max !== m.defaultRange.max;
  const next: PdfPageModel = { ...m, defaultRange, fitRange: moved ? defaultRange : m.fitRange, params: [], result: null, sample: null, boxcarRun: null, boxcarPlan: boxcarSettingsOnly(m.boxcarPlan), localStructure: null, jointXi: null };
  return { ...next, params: freshRows(next) };
}

/** The boxcar plan without the tab's range, starting point and ξ estimate: all
 *  belong to the data and rows they were set on, so new data or a new structure
 *  drops them (the tab then follows the fit window and the fit again), as it
 *  drops the local structure and the joint ξ fit. */
function boxcarSettingsOnly(plan: BoxcarPlan): BoxcarPlan {
  const { range: _range, start: _start, xi: _xi, xiLocal: _xiLocal, xiLocalSource: _xiLocalSource, ...rest } = plan;
  return rest;
}

/** The boxcar plan, edited in the Boxcar view. */
export function withBoxcarPlan(m: PdfPageModel, patch: Partial<BoxcarPlan>): PdfPageModel {
  return { ...m, boxcarPlan: { ...m.boxcarPlan, ...patch } };
}

// ── the Boxcar tab's own range and starting point ───────────────────────────
// The tab is an analysis of its own: it scans its own r bounds, and starts
// from the current fit with any edits made on the tab. Nothing here writes to
// the main page's rows, fit window or last fit.

/** The r span the G(r) covers (Å) — the tab's bounds must lie on it. */
export function boxcarDataRange(m: PdfPageModel): FitWindow {
  const pts = m.pattern.points;
  return { min: pts[0]?.r ?? 0, max: pts[pts.length - 1]?.r ?? 0 };
}

/** The tab's r bounds: its own once set (edited or scanned), else the fit window. */
export function boxcarRangeOf(m: PdfPageModel): FitWindow {
  return m.boxcarPlan.range ?? m.fitRange;
}

/** One bound (or both) of the tab's range edited; the other keeps its value. From here on the range is the tab's own. */
export function withBoxcarRange(m: PdfPageModel, patch: Partial<FitWindow>): PdfPageModel {
  const r = boxcarRangeOf(m);
  return withBoxcarPlan(m, { range: { min: patch.min ?? r.min, max: patch.max ?? r.max } });
}

/** The tab's range set to the page's current fit window ("Use fit range"). */
export function withBoxcarRangeFromFit(m: PdfPageModel): PdfPageModel {
  return withBoxcarPlan(m, { range: { min: m.fitRange.min, max: m.fitRange.max } });
}

/** One row of the tab's starting point: the value and free flag the scan starts from, beside the main page's. */
export interface BoxcarStartRow {
  readonly id: string;
  readonly label: string;
  readonly kind: RefinementParameter["kind"];
  /** What the first box starts from. */
  readonly value: number;
  /** Whether the scan refines this row. */
  readonly free: boolean;
  /** The main page's current value and free flag. */
  readonly fitValue: number;
  readonly fitFree: boolean;
  readonly min?: number;
  readonly max?: number;
}

/** The rows a scan can refine (constrained rows follow their expression), each with the tab's edits applied. */
export function boxcarStartRows(m: PdfPageModel): BoxcarStartRow[] {
  const start = m.boxcarPlan.start;
  return m.params
    .filter((p) => !p.expression)
    .map((p) => ({
      id: p.id,
      label: p.label,
      kind: p.kind,
      value: start?.values?.[p.id] ?? p.value,
      free: start?.free?.[p.id] ?? !p.fixed,
      fitValue: p.value,
      fitFree: !p.fixed,
      ...(p.min !== undefined ? { min: p.min } : {}),
      ...(p.max !== undefined ? { max: p.max } : {}),
    }));
}

/** Whether the scan starts exactly from the current fit (no edit on the tab differs from it). */
export function boxcarStartIsCurrent(m: PdfPageModel): boolean {
  return boxcarStartRows(m).every((r) => r.value === r.fitValue && r.free === r.fitFree);
}

/**
 * One row of the starting point edited on the tab. An edit that lands back on
 * the main page's value (or free flag) is dropped rather than stored, so the
 * row follows the fit again.
 */
export function withBoxcarStart(m: PdfPageModel, id: string, patch: { readonly free?: boolean; readonly value?: number }): PdfPageModel {
  const row = m.params.find((p) => p.id === id && !p.expression);
  if (!row) return m;
  const free = { ...(m.boxcarPlan.start?.free ?? {}) };
  const values = { ...(m.boxcarPlan.start?.values ?? {}) };
  if (patch.free !== undefined) {
    if (patch.free === !row.fixed) delete free[id];
    else free[id] = patch.free;
  }
  if (patch.value !== undefined && Number.isFinite(patch.value)) {
    if (patch.value === row.value) delete values[id];
    else values[id] = patch.value;
  }
  const start: BoxcarStart = { ...(Object.keys(free).length ? { free } : {}), ...(Object.keys(values).length ? { values } : {}) };
  const { start: _old, ...rest } = m.boxcarPlan;
  return { ...m, boxcarPlan: Object.keys(start).length ? { ...rest, start } : rest };
}

/** "Reset to current fit": the tab's edits dropped, the scan starting from the main page's values and free flags again. */
export function withBoxcarStartReset(m: PdfPageModel): PdfPageModel {
  if (!m.boxcarPlan.start) return m;
  const { start: _start, ...rest } = m.boxcarPlan;
  return { ...m, boxcarPlan: rest };
}

/** Why the tab's scan cannot run, as one plain line: its bounds first, then the boxes between them — or null. */
export function boxcarTabIssue(m: PdfPageModel): string | null {
  const range = boxcarRangeOf(m);
  return boxcarRangeIssue(range, boxcarDataRange(m)) ?? boxcarPlanIssue({ range, width: m.boxcarPlan.width, step: m.boxcarPlan.step }, "range");
}

/** The scan the tab's Run button starts: the tab's plan, on its own range, from its starting point. */
export function boxcarTabScanPlan(m: PdfPageModel): BoxcarScanPlan {
  const rows = boxcarStartRows(m);
  const range = boxcarRangeOf(m);
  const p = m.boxcarPlan;
  return {
    width: p.width,
    step: p.step,
    direction: p.direction,
    randomStart: p.randomStart,
    restarts: p.restarts,
    range: { min: range.min, max: range.max },
    free: rows.filter((r) => r.free).map((r) => r.id),
    startValues: Object.fromEntries(rows.filter((r) => r.value !== r.fitValue).map((r) => [r.id, r.value])),
  };
}

// ── the correlation length (the Boxcar tab's ξ view) ─────────────────────────
// No refinement: the misfit the current fit leaves, integrated box by box on
// the tab's plan, and the exponential decay fitted to it (pdfCorrelationLength.ts).

/** The plan an estimate is made on: the tab's range and width and the ξ view's step, unless given. */
export interface XiPlan {
  readonly range?: FitWindow;
  readonly width?: number;
  readonly step?: number;
  /** The reading: the two-phase fit or the misfit's decay (absent: the tab's). */
  readonly method?: XiMethod;
  /** The two-phase fit's local box (absent: the tab's, else the lowest-r box of the first pass). */
  readonly local?: XiLocalChoice;
}

/** ξ from the misfit of the fit on screen, on the tab's plan (or the one given), with the fit's Q_damp envelope inside the model. */
export function correlationLengthOf(m: PdfPageModel, plan: XiPlan = {}): XiView {
  const range = plan.range ?? boxcarRangeOf(m);
  const qdamp = qdampRowOf(m.params);
  const qbroad = qbroadRowOf(m.params);
  return correlationLengthOfFit(
    { curves: withDataSigma(pageView(m).curves, m.pattern), fitRange: m.fitRange, refined: m.result !== null, edited: m.result !== null && parametersChangedSince(m.result, m.params), ...(qdamp ? { qdamp } : {}), ...(qbroad ? { qbroad } : {}) },
    { range: { min: range.min, max: range.max }, width: plan.width ?? m.boxcarPlan.width, step: plan.step ?? xiStepOf(m.boxcarPlan), ...(m.pattern.qmax !== undefined ? { qmax: m.pattern.qmax } : {}) },
  );
}

/** Why the ξ view's boxes cannot be laid out, as one plain line: the tab's bounds, then the boxes on the view's step — or null. */
export function xiTabIssue(m: PdfPageModel): string | null {
  const range = boxcarRangeOf(m);
  return boxcarRangeIssue(range, boxcarDataRange(m)) ?? boxcarPlanIssue({ range, width: m.boxcarPlan.width, step: xiStepOf(m.boxcarPlan) }, "range");
}

/** Make the estimate the tab's: this range and width become the tab's, this step the ξ view's, and the report carries ξ. */
export function withCorrelationLength(m: PdfPageModel, plan: XiPlan = {}): PdfPageModel {
  return withBoxcarPlan(m, {
    ...(plan.width !== undefined ? { width: plan.width } : {}),
    ...(plan.step !== undefined ? { xiStep: plan.step } : {}),
    ...(plan.range ? { range: { min: plan.range.min, max: plan.range.max } } : {}),
    ...(plan.method ? { xiMethod: plan.method } : {}),
    ...(plan.local ? xiLocalPatch(plan.local) : {}),
    xi: true,
  });
}

/** ξ as the report carries it, when it was estimated on the tab by the misfit's decay. */
function reportXiOf(m: PdfPageModel): ReportCorrelationLength | null {
  if (!m.boxcarPlan.xi || xiMethodOf(m.boxcarPlan) !== "misfit") return null;
  const view = correlationLengthOf(m);
  const e = view.estimate;
  const range = boxcarRangeOf(m);
  return {
    width: m.boxcarPlan.width,
    step: xiStepOf(m.boxcarPlan),
    range: [range.min, range.max],
    boxes: e?.boxes.length ?? 0,
    fit: e?.fit
      ? {
          xi: e.fit.xi,
          amplitude: e.fit.amplitude,
          floor: e.fit.floor,
          ...(e.fit.envelope ? { damped: e.fit.envelope.damped } : {}),
          esd: { ...e.fit.esd, ...(e.fit.envelope ? { damped: e.fit.envelope.dampedEsd } : {}) },
        }
      : null,
    issue: view.blocked ?? e?.issue ?? null,
    warnings: [...view.notes, ...(e?.warnings ?? [])],
    qdamp: e?.envelope.qdamp ?? null,
    plain: e?.plain ?? null,
  };
}

// ── the two-phase crossover fit (the ξ view's default reading) ───────────────
// No refinement either: the average model is the fit on screen, the local model
// the structural values one box of the last scan refined, and ξ the length
// over which G(r) crosses from the one to the other (pdfTwoPhaseXi.ts).

/** One box of the last scan, as a local model the two-phase fit can take. */
export interface LocalBox {
  readonly seriesIndex: number;
  readonly direction: BoxcarDirection;
  /** The box's index in the run's ascending window list. */
  readonly window: number;
  readonly min: number;
  readonly max: number;
  /** The box's own Rw (fraction), when its fit gave one. */
  readonly rw: number | null;
}

/** Every box of the last scan holding a usable fit, pass by pass, ascending in r. */
export function localBoxesOf(m: PdfPageModel): LocalBox[] {
  const run = m.boxcarRun;
  if (!run) return [];
  const out: LocalBox[] = [];
  run.series.forEach((s, si) => {
    run.windows.forEach((w, wi) => {
      const k = boxcarStepIndex(s.direction, wi, run.windows.length, s.result.steps.length);
      const step = k >= 0 ? s.result.steps[k] : undefined;
      if (!step || step.result.status === "failed" || step.result.status === "diverged") return;
      out.push({ seriesIndex: si, direction: s.direction, window: wi, min: w.min, max: w.max, rw: step.result.agreement.rWeighted ?? null });
    });
  });
  return out;
}

/** The local box asked for, else the tab's, else the lowest-r box of the first pass. */
function localBoxOf(m: PdfPageModel, boxes: readonly LocalBox[], pick?: XiLocalChoice): LocalBox | null {
  const asked = pick ?? xiLocalChoiceOf(m.boxcarPlan);
  const want = asked && !isLocalStructureChoice(asked) ? asked : undefined;
  return (want ? boxes.find((b) => b.direction === want.direction && b.window === want.window) : undefined) ?? boxes[0] ?? null;
}

/** Whether the two-phase fit takes the page's local structure (asked for, and loaded) rather than a box of the scan. */
function usesLocalStructure(m: PdfPageModel, pick?: XiLocalChoice): m is PdfPageModel & { readonly localStructure: PdfLocalStructure } {
  return m.localStructure !== null && isLocalStructureChoice(pick ?? xiLocalChoiceOf(m.boxcarPlan));
}

/** The page's local structure as the ξ view shows it: its name, and the box its rows were refined over (null: as loaded) with that fit's Rw. */
export interface LocalStructureInfo {
  readonly name: string;
  readonly window: FitWindow | null;
  readonly rw: number | null;
  /** The box "Fit local structure" refines it over: the lowest box of the tab's plan. */
  readonly fitWindow: FitWindow;
}

/** The two-phase estimate on a page, or why none can be made; with the box the local model came from and the boxes it could. */
export interface TwoPhaseXiView {
  readonly estimate: TwoPhaseEstimate | null;
  readonly blocked: string | null;
  readonly notes: readonly string[];
  /** The box of the scan the local model came from; null with the local structure. */
  readonly local: LocalBox | null;
  readonly boxes: readonly LocalBox[];
  /** Where G_loc comes from: a box of the scan, or the page's local structure. */
  readonly source: "box" | "structure";
  /** The page's local structure, when one is loaded (whichever the source). */
  readonly localStructure: LocalStructureInfo | null;
}

/** The box "Fit local structure" refines over: the lowest box of the tab's plan (its range and width). */
export function localStructureWindow(m: PdfPageModel): FitWindow {
  const range = boxcarRangeOf(m);
  return { min: range.min, max: Math.min(range.max, range.min + m.boxcarPlan.width) };
}

function localStructureInfo(m: PdfPageModel): LocalStructureInfo | null {
  const ls = m.localStructure;
  return ls ? { name: ls.name, window: ls.window ?? null, rw: ls.rw ?? null, fitWindow: localStructureWindow(m) } : null;
}

/**
 * The local model G_loc is computed from: the page's local structure (its
 * structural rows, the fit's scale, instrument and correlated-motion rows), or
 * the fit's own rows with one box's structural values. Null without either.
 */
function localModelOf(m: PdfPageModel, pick?: XiLocalChoice): { readonly model: TwoPhaseLocalModel; readonly window: FitWindow; readonly choice: XiLocalChoice } | null {
  if (usesLocalStructure(m, pick)) {
    const ls = m.localStructure;
    return {
      model: { structure: ls.structure, parameters: localStructureParameters(m.params, ls.parameters), bindings: ls.bindings },
      window: ls.window ?? localStructureWindow(m),
      choice: { source: "structure" },
    };
  }
  const run = m.boxcarRun;
  const local = localBoxOf(m, localBoxesOf(m), pick);
  if (!run || !local) return null;
  const series = run.series[local.seriesIndex]!;
  const step = series.result.steps[boxcarStepIndex(series.direction, local.window, run.windows.length, series.result.steps.length)]!;
  const v = pageView(m);
  // The rows the joint fit may free with "free" are the ones the box refined (the scan's free set), never the
  // shared ones; the average's own flags say what the average fit refined, not the box (as the MCP tool's `local.free`).
  const boxFree = new Set(run.freeIds);
  return {
    model: { structure: v.fitStructure, parameters: localModelParameters(m.params, step.result.parameters).map((p) => ({ ...p, fixed: SHARED_KINDS.has(p.kind) || !boxFree.has(p.id) })), bindings: v.bindings },
    window: { min: local.min, max: local.max },
    choice: { direction: local.direction, window: local.window },
  };
}

/**
 * ξ from the two-phase crossover fit on the tab's plan: the fit on screen is
 * the average model; the local one is the page's local structure when it is
 * chosen, else a box of the last scan — its structural values (positions or
 * modes, cell, ADPs, occupancies) with the fit's scale, instrument and
 * correlated-motion terms. Both are calculated over the fit window.
 */
export function twoPhaseXiOf(m: PdfPageModel, plan: XiPlan = {}): TwoPhaseXiView {
  const boxes = localBoxesOf(m);
  const structure = usesLocalStructure(m, plan.local);
  const local = structure ? null : localBoxOf(m, boxes, plan.local);
  const base = { local, boxes, source: structure ? ("structure" as const) : ("box" as const), localStructure: localStructureInfo(m) };
  const none = (blocked: string): TwoPhaseXiView => ({ estimate: null, blocked, notes: [], ...base });
  if (m.result === null) return none("Refine the average model over the whole window first: the two-phase fit takes G_avg from that fit.");
  const v = pageView(m);
  if (v.multiPhase || v.spinFit) return none("The two-phase fit reads a single-phase nuclear G(r): this page sums phases or fits a spin model.");
  if (!structure) {
    if (!m.boxcarRun) return none("Refine per box first: the local model is one box's refined values — the lowest-r box unless you pick another. A box wide enough to hold the local structure, 5–10 Å, works best.");
    if (!local) return none("The last scan holds no box with a usable fit to take the local model from: run Refine per box again.");
  }
  const range = plan.range ?? boxcarRangeOf(m);
  const w = m.fitRange;
  if (range.min < w.min - 1e-6 || range.max > w.max + 1e-6) {
    return none(`The two-phase fit compares the models' G(r), calculated only inside the fit window (${String(+w.min.toFixed(3))}–${String(+w.max.toFixed(3))} Å): set the range inside it.`);
  }
  const lm = localModelOf(m, plan.local)!;
  const loc = pdfCurves(lm.model.structure, m.pattern, lm.model.parameters, lm.model.bindings, m.fitRange);
  const cur = v.curves;
  const estimate = twoPhaseCorrelationLength(
    { x: cur.x, yObs: cur.yObs, yAvg: cur.yCalc, yLoc: loc.yCalc },
    {
      range: { min: range.min, max: range.max },
      local: { min: lm.window.min, max: lm.window.max },
      width: plan.width ?? m.boxcarPlan.width,
      step: plan.step ?? xiStepOf(m.boxcarPlan),
      ...(m.pattern.qmax !== undefined ? { qmax: m.pattern.qmax } : {}),
    },
  );
  const qdamp = qdampRowOf(m.params);
  const qbroad = qbroadRowOf(m.params);
  const notes = [
    ...(parametersChangedSince(m.result, m.params) ? ["The rows have changed since the last refinement: G_avg is the values on screen, not a converged fit."] : []),
    ...(structure && !m.localStructure!.window ? ["The local structure's rows are the CIF's: Fit local structure refines them over the lowest box."] : []),
    ...freeInstrumentCautions("twoPhase", { ...(qdamp ? { qdamp } : {}), ...(qbroad ? { qbroad } : {}) }),
  ];
  return { estimate, blocked: null, notes, ...base };
}

// ── the separate local structure and the joint fit ───────────────────────────
// A CIF loaded as the two-phase fit's local model (a subgroup of the average,
// say), fitted over the lowest box; and the joint fit, which refines the
// average model's free rows with ξ and a (pdfTwoPhaseJoint.ts). Neither writes
// to the page's rows, fit window or last fit.

/** A structure's PDF rows as the page builds its own: the scale seeded by least squares over the fit window. */
function seededRows(structure: StructureModel, m: PdfPageModel): { readonly params: RefinementParameter[]; readonly bindings: ParameterBinding[] } {
  const spec = buildPdfSpec(structure, m.pattern);
  const w = m.fitRange;
  const start = pdfCurves(structure, m.pattern, spec.params, spec.bindings, w);
  const inside = (i: number): boolean => start.x[i]! >= w.min && start.x[i]! <= w.max;
  const kappa = optimalPdfScale(start.yObs.filter((_, i) => inside(i)), start.yCalc.filter((_, i) => inside(i)));
  return { params: spec.params.map((p) => (p.kind === "pdfScale" ? { ...p, value: kappa, initialValue: kappa } : p)), bindings: spec.bindings };
}

/**
 * A CIF loaded as the two-phase fit's local structure, and chosen as its local
 * model. Its rows are built as the page builds its own; a structure loaded
 * before is replaced. The joint fit's last result stays, marked as from before.
 */
export function withLocalStructure(m: PdfPageModel, structure: StructureModel, name: string): PdfPageModel {
  const rows = seededRows(structure, m);
  return {
    ...m,
    localStructure: { name, structure, parameters: rows.params, bindings: rows.bindings },
    boxcarPlan: { ...m.boxcarPlan, xiLocalSource: "structure" },
  };
}

/** The rows "Fit local structure" frees besides the scale: the cell, the positions and the ADPs (occupancies stay as loaded). */
const LOCAL_FIT_KINDS: ReadonlySet<string> = new Set(["pdfScale", "cellLength", "cellAngle", "atomX", "atomY", "atomZ", "positionShift", "bIso", "uAniso"]);

/**
 * The local structure's rows as "Fit local structure" starts them: its scale,
 * cell, positions and ADPs free (rows tied by symmetry follow their
 * expression), every other row held; its instrument and correlated-motion rows
 * at the fit's values.
 */
function localFitRows(m: PdfPageModel, ls: PdfLocalStructure): RefinementParameter[] {
  const sharedOf = new Map<string, RefinementParameter>();
  for (const p of m.params) if (SHARED_KINDS.has(p.kind) && p.kind !== "pdfScale" && p.kind !== "scale" && !sharedOf.has(p.kind)) sharedOf.set(p.kind, p);
  return ls.parameters.map((p) => {
    const shared = sharedOf.get(p.kind);
    if (shared) return { ...p, value: shared.value, fixed: true };
    return p.expression ? { ...p } : { ...p, fixed: !LOCAL_FIT_KINDS.has(p.kind) };
  });
}

/** What "Fit local structure" found, to land on the page it ran on (`withLocalStructureFit`). */
export interface LocalStructureFit {
  readonly structure: StructureModel;
  readonly parameters: readonly RefinementParameter[];
  readonly window: FitWindow;
  readonly rw: number | null;
  /** Free rows that ended where they started: a symmetric start can be a stationary point. */
  readonly unmoved: readonly string[];
}

/** Why "Fit local structure" cannot run, or null. */
export function localStructureFitIssue(m: PdfPageModel): string | null {
  if (!m.localStructure) return "Load a local structure first.";
  if (pageView(m).multiPhase || m.spinModel) return "The two-phase fit reads a single-phase nuclear G(r).";
  return xiTabIssue(m);
}

/**
 * "Fit local structure": the local structure's scale, cell, positions and ADPs
 * refined over the lowest box of the tab's plan, its instrument and
 * correlated-motion rows held at the fit's values. Throws CANCELLED or the
 * engine's error.
 */
export async function pdfLocalStructureFit(client: PdfCompute, m: PdfPageModel): Promise<LocalStructureFit> {
  const issue = localStructureFitIssue(m);
  if (issue) throw new Error(issue);
  const ls = m.localStructure!;
  const window = localStructureWindow(m);
  const start = localFitRows(m, ls);
  const spec = buildPdfSpec(ls.structure, m.pattern);
  const res = await client.refinePdfParallel({ structure: ls.structure, pattern: m.pattern, parameters: start, bindings: [...ls.bindings], restraints: spec.restraints, fitRange: window, options: { maxIterations: 30 } });
  const parameters = start.map((p) => ({ ...p, value: res.parameters[p.id] ?? p.value }));
  const unmoved = start.filter((p) => !p.fixed && !p.expression && (p.kind === "atomX" || p.kind === "atomY" || p.kind === "atomZ" || p.kind === "positionShift") && Object.is(res.parameters[p.id] ?? p.value, p.value)).map((p) => p.label);
  return { structure: ls.structure, parameters, window, rw: res.agreement.rWeighted ?? null, unmoved };
}

/** The local structure's fitted rows on the page, when it still holds that structure. */
export function withLocalStructureFit(m: PdfPageModel, f: LocalStructureFit): PdfPageModel {
  const ls = m.localStructure;
  if (!ls || ls.structure !== f.structure) return m;
  return { ...m, localStructure: { ...ls, parameters: f.parameters, window: f.window, ...(f.rw !== null ? { rw: f.rw } : {}) } };
}

/** The joint fit's local rows: refined too (the default, as pdfTwoPhaseJoint's and the MCP tool's), or held. */
export function jointRowsOf(m: PdfPageModel): "hold" | "free" {
  return m.boxcarPlan.xiJointRows ?? "free";
}

/** JSON with every object's keys sorted, so equal data give one string however it was built or reopened. */
function canonicalJson(v: unknown): string {
  return JSON.stringify(v, (_k, x: unknown) =>
    x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.keys(x as object).sort().map((k) => [k, (x as Record<string, unknown>)[k]])) : x);
}

/** A 53-bit FNV-1a-style fingerprint of a string, as hex (two 32-bit lanes). */
function fingerprint(s: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
  }
  return `${h1.toString(16).padStart(8, "0")}${(h2 & 0x1fffff).toString(16).padStart(6, "0")}`;
}

type Bounds = readonly [number | null, number | null];
const boundsOfRow = (p: RefinementParameter): Bounds => [p.min ?? null, p.max ?? null];

/** Per spec (a page's, by identity): each row's bounds as that spec gives them, and as the spec of the same page reopened does. */
const specBounds = new WeakMap<object, ReadonlyMap<string, { readonly own: Bounds; readonly reopened: Bounds }>>();

/**
 * A row's bounds as a reopened page holds them. The spec builds a tensor
 * row's bounds around the fit structure's own U, and an ADP-model switch seeds
 * that structure from the ADPs refined then; the seeds are not saved, so the
 * reopened page builds the same row's bounds around the loaded structure's U
 * (restore takes bounds from the spec, never from the file). A row still on
 * its spec's bounds is therefore read at the bounds the unseeded spec gives,
 * the same before and after a reopen; a row whose bounds were set otherwise
 * (the Agent's route) keeps its own.
 */
function reopenedBounds(m: PdfPageModel): (p: RefinementParameter) => Bounds {
  const v = pageView(m);
  const adp = m.adp;
  if (!adp || Object.keys(adp.seeds).length === 0) return boundsOfRow;
  let map = specBounds.get(v.spec);
  if (!map) {
    const set = v.modeSet;
    const unseeded = new Map(specFor(m, fitStructureFor(set ? set.parentized : m.loaded, adp, {}), set, v.spinFit, v.multiPhase).params.map((p) => [p.id, boundsOfRow(p)]));
    map = new Map(v.spec.params.map((p) => [p.id, { own: boundsOfRow(p), reopened: unseeded.get(p.id) ?? boundsOfRow(p) }]));
    specBounds.set(v.spec, map);
  }
  const known = map;
  return (p) => {
    const b = boundsOfRow(p);
    const s = known.get(p.id);
    return s && Object.is(b[0], s.own[0]) && Object.is(b[1], s.own[1]) ? s.reopened : b;
  };
}

/**
 * A model's rows as the fit reads them besides their values: fixed, tie,
 * linear, and the bounds of the rows it can move (a fixed or tied row's bounds
 * are not read), as `bounds` gives them.
 */
const rowShape = (rows: readonly RefinementParameter[], bounds: (p: RefinementParameter) => Bounds = boundsOfRow) =>
  rows.map((p) => [p.id, p.fixed, p.expression ?? null, ...(p.fixed || p.expression ? [null, null] : bounds(p)), p.linear ?? false]);

/**
 * A structure as a fit computes it: its rows (ties resolved) applied over it.
 * What the rows set replaces whatever the structure held there (an ADP switch
 * seeds the structure from the refined ADPs, a reopened project does not), so
 * this, not the raw structure, is what a fingerprint must see.
 */
function effectiveStructure(structure: StructureModel, rows: readonly RefinementParameter[], bindings: readonly ParameterBinding[]): StructureModel {
  return applyParameters(structure, bindings, resolveTies(rows, valuesOf(rows))).model;
}

/**
 * What a joint fit runs on: every row's value of the average and of the local
 * model as the core takes it, which are free, the box the local model was
 * refined over (none for a local structure as loaded: the box width then only
 * says where "Fit local structure" would refine it), and
 * fingerprints of the rest the fit reads that the app can change without
 * clearing the result (the effective structures, ties, bounds, bindings,
 * restraints). Of the bounds, those of the rows the fit can move, each as a
 * reopened page holds it (`reopenedBounds`): the page's own rows, and a box's
 * local model, which is those rows with the box's values.
 */
function jointBasis(m: PdfPageModel, lm: NonNullable<ReturnType<typeof localModelOf>>): PdfJointXi["basis"] {
  const freeOf = (rows: readonly RefinementParameter[]): string[] => rows.filter((p) => !p.fixed && !p.expression).map((p) => p.id);
  const v = pageView(m);
  const bounds = reopenedBounds(m);
  return {
    average: Object.fromEntries(m.params.map((p) => [p.id, p.value])),
    local: Object.fromEntries(lm.model.parameters.map((p) => [p.id, p.value])),
    averageFree: freeOf(m.params),
    localFree: freeOf(lm.model.parameters),
    // A local structure left as loaded was refined over no box, and the joint request reads none: no window to compare.
    ...(isLocalStructureChoice(lm.choice) && !m.localStructure?.window ? {} : { localWindow: { min: lm.window.min, max: lm.window.max } }),
    averageModel: fingerprint(canonicalJson({ structure: effectiveStructure(v.fitStructure, m.params, v.bindings), rows: rowShape(m.params, bounds), bindings: v.bindings, restraints: v.spec.restraints })),
    localModel: fingerprint(canonicalJson({ structure: effectiveStructure(lm.model.structure, lm.model.parameters, lm.model.bindings), rows: rowShape(lm.model.parameters, isLocalStructureChoice(lm.choice) ? boundsOfRow : bounds), bindings: lm.model.bindings })),
  };
}

/** The basis a joint fit on this page would run on now, or null without a local model. */
export function jointBasisOf(m: PdfPageModel): PdfJointXi["basis"] | null {
  const lm = localModelOf(m);
  return lm ? jointBasis(m, lm) : null;
}

const sameValues = (a: Readonly<Record<string, number>> | undefined, b: Readonly<Record<string, number>> | undefined): boolean => {
  if (!a || !b) return a === b;
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => Object.is(a[k], b[k]));
};

// A field a project file holds as null (the validator accepts null for an optional field) counts as absent, and
// an absent field as not matching: the result is taken as from before.
// Free sets as sets: their order says nothing about the fit.
const sameIds = (a: readonly string[] | null | undefined, b: readonly string[] | null | undefined): boolean => {
  if (a == null || b == null) return false;
  const sa = new Set(a);
  const sb = new Set(b);
  return sa.size === sb.size && [...sa].every((id) => sb.has(id));
};

/** Whether a joint fit ran on exactly this basis (a result saved without a field, or with it null, is taken as from before). */
function sameBasis(a: PdfJointXi["basis"], b: PdfJointXi["basis"]): boolean {
  const wa = a.localWindow;
  const wb = b.localWindow;
  return a.average != null && sameValues(a.average, b.average) && a.local != null && sameValues(a.local, b.local)
    && sameIds(a.averageFree, b.averageFree) && sameIds(a.localFree, b.localFree)
    // The page's basis (b) has no window for a local structure as loaded: the stored one must have none either (not null).
    && (wb == null ? wa === undefined : wa != null && wa.min === wb.min && wa.max === wb.max)
    && a.averageModel != null && a.averageModel === b.averageModel && a.localModel != null && a.localModel === b.localModel;
}

const sameChoice = (a: XiLocalChoice, b: XiLocalChoice): boolean =>
  isLocalStructureChoice(a) || isLocalStructureChoice(b) ? isLocalStructureChoice(a) && isLocalStructureChoice(b) : a.direction === b.direction && a.window === b.window;

/** The joint fit as the ξ view shows it: the last result, whether it still describes the page, and why a new one cannot run. */
export interface JointXiView {
  readonly run: PdfJointXi | null;
  /** The last result was made on the page as it is: the same local model (its values, free rows and window), range, rows, free flags and hold/free, with the last fit it started from still standing. */
  readonly current: boolean;
  /** Why "Refine jointly" cannot run now, or null. */
  readonly blocked: string | null;
  /** The hold/free control's value. */
  readonly localRows: "hold" | "free";
}

/** The joint fit on a page (the two-step view it starts from, when already made). */
export function jointXiOf(m: PdfPageModel, two: TwoPhaseXiView = twoPhaseXiOf(m)): JointXiView {
  const run = m.jointXi;
  const lm = localModelOf(m);
  const range = boxcarRangeOf(m);
  // The two-step reading it starts from must stand too (the last fit cleared, by a Reset say, blocks it): one state for both rows.
  const current = run !== null && lm !== null && two.blocked === null
    && sameChoice(run.local, lm.choice)
    && run.localRows === jointRowsOf(m)
    && run.range.min === range.min && run.range.max === range.max
    && sameBasis(run.basis, jointBasis(m, lm));
  const blocked = two.blocked ?? two.estimate?.issue ?? (two.estimate?.fits ? null : "The two-step fit gives no crossover to start from.");
  return { run, current, blocked, localRows: jointRowsOf(m) };
}

/** Text for one CSV comment line: line breaks (and the blanks around them) become one space, so no stored string can start a record of its own. */
export function csvCommentText(s: string): string {
  return s.replace(/\s*[\r\n\u2028\u2029]+\s*/g, " ");
}

/** The joint fit as the two-phase CSV's header comments carry it: each form's length with its esd and intervals, or "not determined" with none, and each warning. */
export function jointCsvComments(run: PdfJointXi): string[] {
  const num = (x: number | null): string | null => (x !== null && Number.isFinite(x) ? String(x) : null);
  const line = (sym: string, f: NonNullable<PdfJointXi["exp"]>): string => {
    const u = jointUncertainty(f);
    const value = !u.determined
      ? `${sym} ${f.length} A not determined (no esd or interval)`
      : u.esd === null
        ? `${sym} ${f.length} A (no esd)`
        : `${sym} ${f.length} A (esd ${u.esd}${u.interval ? `; 1-sigma ${u.interval.lo}-${u.interval.hi}` : ""}${u.interval95 ? `; 95% ${u.interval95.lo}-${u.interval95.hi}` : ""})`;
    return `# joint (the fit's free rows refined with ${sym} and a; local rows ${run.localRows === "free" ? "refined" : "held"}): ${value}, a ${f.amplitude}, Rw ${num(f.rw) ?? "none"}, ${csvCommentText(f.status)}`;
  };
  const warn = (sym: string, f: PdfJointXi["exp"]): string[] => (f?.warnings ?? []).map((w) => `# joint warning (${sym}): ${csvCommentText(w)}`);
  return [...(run.exp ? [line("xi", run.exp)] : []), ...(run.sphere ? [line("d", run.sphere)] : []), ...warn("xi", run.exp), ...warn("d", run.sphere)];
}

/** What "Refine jointly" found, to land on the page it ran on (`withJointXi`). */
export interface JointXiOutcome {
  readonly joint: PdfJointXi;
  readonly key: SpecKey;
}

/**
 * "Refine jointly": the average model's free rows, ξ (or d) and a refined
 * together for each form, from the two-step fit's crossover (its length, or
 * the interval's lower end when it has no upper one, and its a). The forms run
 * one after the other in the worker. Throws CANCELLED or the engine's error.
 */
export async function pdfJointXi(client: PdfCompute, m: PdfPageModel): Promise<JointXiOutcome> {
  const two = twoPhaseXiOf(m);
  const fits = two.estimate?.fits;
  const lm = localModelOf(m);
  if (!fits || !lm) throw new Error(jointXiOf(m, two).blocked ?? "The two-step fit gives no crossover to start from.");
  const v = pageView(m);
  const range = boxcarRangeOf(m);
  const localRows = jointRowsOf(m);
  const startOf = (f: NonNullable<TwoPhaseEstimate["fits"]>["exp"]) => ({ length: f.unbounded || f.interval.hi === null ? f.interval.lo : f.length, amplitude: f.amplitude });
  const [exp, sphere] = await client.refinePdfTwoPhase({
    average: { structure: v.fitStructure, pattern: m.pattern, parameters: [...m.params], bindings: [...v.bindings], restraints: v.spec.restraints },
    local: lm.model,
    range: { min: range.min, max: range.max },
    fits: [{ form: "exp", start: startOf(fits.exp) }, { form: "sphere", start: startOf(fits.sphere) }],
    localRows,
  });
  return {
    joint: { localRows, range: { min: range.min, max: range.max }, local: lm.choice, basis: jointBasis(m, lm), exp: exp ?? null, sphere: sphere ?? null },
    key: specKeyOf(m),
  };
}

/** The joint fit's result kept on the page it ran on (nothing when the spec changed meanwhile); the rows are untouched. */
export function withJointXi(m: PdfPageModel, out: JointXiOutcome): PdfPageModel {
  if (!landsOn(m, out.key)) return m;
  return { ...m, jointXi: out.joint };
}

/** The two-phase ξ as the report carries it, when it was estimated on the tab: the two-step reading, and the joint fit when it describes the page. */
function reportTwoPhaseOf(m: PdfPageModel): ReportTwoPhaseXi | null {
  if (!m.boxcarPlan.xi || xiMethodOf(m.boxcarPlan) !== "twoPhase") return null;
  const view = twoPhaseXiOf(m);
  const e = view.estimate;
  const range = boxcarRangeOf(m);
  const crossing = (f: NonNullable<TwoPhaseEstimate["fits"]>["exp"]) => ({ length: f.length, lo: f.interval.lo, hi: f.interval.hi, amplitude: f.amplitude, unbounded: f.unbounded });
  const joint = jointXiOf(m, view);
  const jointRow = (f: PdfJointXi["exp"]) => {
    if (!f) return null;
    const u = jointUncertainty(f);
    return { length: f.length, esd: u.esd ?? NaN, lo: u.interval?.lo ?? NaN, hi: u.interval?.hi ?? NaN, lo95: u.interval95?.lo ?? NaN, hi95: u.interval95?.hi ?? NaN, amplitude: f.amplitude, rw: f.rw ?? NaN, status: f.status, determined: u.determined };
  };
  const localWindow = view.source === "structure" ? (view.localStructure?.window ?? view.localStructure?.fitWindow ?? null) : view.local;
  // The joint fits' Δχ² only with the joint row the report carries.
  const forms = view.blocked ? null : twoPhaseForms(e, joint.run && joint.current ? joint.run : null);
  return {
    range: [range.min, range.max],
    local: localWindow ? [localWindow.min, localWindow.max] : null,
    exp: e?.fits ? crossing(e.fits.exp) : null,
    sphere: e?.fits ? crossing(e.fits.sphere) : null,
    gate: e?.gate?.fraction ?? null,
    issue: view.blocked ?? e?.issue ?? null,
    warnings: [...view.notes, ...(e?.warnings ?? [])],
    intervalNote: e?.intervalNote ?? "",
    ...(view.source === "structure" && view.localStructure ? { localStructure: view.localStructure.name, localStructureFitted: view.localStructure.window !== null } : {}),
    ...(forms ? { forms } : {}),
    ...(joint.run && joint.current
      ? { joint: { localRows: joint.run.localRows, exp: jointRow(joint.run.exp), sphere: jointRow(joint.run.sphere), warnings: jointWarningLines(joint.run.exp, joint.run.sphere) } }
      : {}),
  };
}

/**
 * One box's refined values on the rows (an explicit act: a scan never moves
 * them). The last fit is cleared rather than set to the box's: its esds belong
 * to a narrow window, and the page reads `result` as the whole window's fit.
 */
export function withBoxcarStep(m: PdfPageModel, seriesIndex: number, windowIndex: number): { readonly model: PdfPageModel; readonly center: number; readonly note: string } | null {
  const run = m.boxcarRun;
  const series = run?.series[seriesIndex];
  const w = run?.windows[windowIndex];
  if (!run || !series || !w) return null;
  const si = boxcarStepIndex(series.direction, windowIndex, run.windows.length, series.result.steps.length);
  const step = si >= 0 ? series.result.steps[si] : undefined;
  if (!step) return null;
  return {
    model: { ...m, params: withoutMovedEsds(m.params, m.params.map((p) => ({ ...p, value: step.result.parameters[p.id] ?? p.value }))), result: null },
    center: w.center,
    note: `adopted the ${w.center.toFixed(2)} Å box's values from the ${series.direction === "up" ? "low → high r" : "high → low r"} pass (${w.min.toFixed(2)}–${w.max.toFixed(2)} Å, Rw ${(100 * (step.result.agreement.rWeighted ?? 0)).toFixed(2)}%) — the fit window is unchanged; refine to get esds for the full window`,
  };
}

// ── the fits ─────────────────────────────────────────────────────────────────

/** The request the Refine button, Prefit and the probe share. */
function refineRequest(m: PdfPageModel, start: readonly RefinementParameter[], options: Partial<RefinementOptions>) {
  const v = pageView(m);
  return { structure: v.fitStructure, pattern: m.pattern, parameters: [...start], bindings: [...v.bindings], restraints: v.spec.restraints, fitRange: m.fitRange, options };
}

/** The page a single-phase nuclear fit ran on: its spec and window, by the result it returned. */
const fitRanOn = new WeakMap<RefinementResult, { readonly key: SpecKey; readonly min: number; readonly max: number }>();

/**
 * The calculated curve the page's fit ended on (engine `yCalcOfResult`), when
 * the page still stands exactly there: the spec and window the fit ran on,
 * and every row at the value the fit returned (`Object.is`: a fixed row
 * edited since, or a value typed back to within rounding, is another point).
 * `pdfCurves` there is that curve bit for bit, so it is not evaluated again
 * (a whole pair sum, on the page's own thread). Null in every other case — a
 * result read from a project, a multi-start's, a page edited since — and the
 * curve is computed.
 */
function fittedCurve(m: PdfPageModel): Float64Array | null {
  const result = m.result;
  const ran = result ? fitRanOn.get(result) : undefined;
  const yCalc = result ? yCalcOfResult(result) : undefined;
  if (!result || !ran || !yCalc || yCalc.length !== m.pattern.points.length) return null;
  if (!landsOn(m, ran.key) || ran.min !== m.fitRange.min || ran.max !== m.fitRange.max) return null;
  return m.params.every((p) => Object.is(result.parameters[p.id], p.value)) ? yCalc : null;
}

/** What a fit found, to land on the page it ran on (`withFit`). */
export interface PdfFit {
  readonly values: Readonly<Record<string, number>>;
  readonly result: RefinementResult;
  /** The History step's label. */
  readonly label: string;
  readonly key: SpecKey;
}

/** The Refine button: nuclear G(r), the sum of the phases, or nuclear + magnetic with a spin model. Throws CANCELLED or the engine's error. */
export async function pdfFit(client: PdfCompute, m: PdfPageModel, onLive?: OnLive): Promise<PdfFit> {
  const v = pageView(m);
  const req = refineRequest(m, m.params, { maxIterations: 30 });
  const res = v.spinFit
    ? await client.refineMpdfParallel({ ...req, magnetic: v.spinFit.magnetic }, onLive)
    : await client.refinePdfParallel({ ...req, ...(v.multiPhase ? { extraPhases: [...m.extraPhases] } : {}) }, onLive);
  if (!v.spinFit && !v.multiPhase) fitRanOn.set(res, { key: specKeyOf(m), min: m.fitRange.min, max: m.fitRange.max });
  return { values: res.parameters, result: res, label: v.spinFit ? "Refine nuclear + magnetic G(r)" : "Refine", key: specKeyOf(m) };
}

/**
 * The multi-start (one engine, two faces): with no fit yet the wide Prefit,
 * after one a lighter Escape minimum; the lowest χ² of the baseline and the
 * restarts is kept. With a spin model it is the magnetic one (the nuclear
 * scaffold frozen, the moments searched, one joint fit, the ±m twin
 * canonicalized). `summary`: what it found, for the status line.
 */
export async function pdfThorough(client: PdfCompute, m: PdfPageModel, onLive?: OnLive): Promise<PdfFit & { readonly summary: string }> {
  const v = pageView(m);
  const escape = m.result !== null;
  const req = refineRequest(m, m.params, { maxIterations: 25 });
  const restarts = escape ? { restarts: 4, escapeSigma: 2 } : { restarts: 8 };
  const ms = v.spinFit
    ? await client.refineMpdfMultiStart({ ...req, magnetic: v.spinFit.magnetic }, restarts, onLive)
    : await client.refinePdfMultiStart({ ...req, ...(v.multiPhase ? { extraPhases: [...m.extraPhases] } : {}) }, restarts, onLive);
  return {
    values: ms.final.parameters,
    result: ms.final,
    label: escape ? "Escape minimum" : "Prefit",
    key: specKeyOf(m),
    summary: `${escape ? "escape" : "prefit"}: best of ${ms.restartsRun + 1} starts${ms.bestStartIndex > 0 ? ` (restart ${ms.bestStartIndex} won)` : " (baseline held)"} · Rw ${(100 * (ms.final.agreement.rWeighted ?? 0)).toFixed(2)}%`,
  };
}

/** A fit's values on the rows of the page as it is when the fit lands, and its result; nothing when the spec changed meanwhile. */
export function withFit(m: PdfPageModel, f: PdfFit): PdfPageModel {
  if (!landsOn(m, f.key)) return m;
  return { ...m, params: m.params.map((p) => ({ ...p, value: f.values[p.id] ?? p.value })), result: f.result };
}

/** The Refine button's fit with these options, returned and never applied. */
export function pdfProbe(client: PdfCompute, m: PdfPageModel, options: Partial<RefinementOptions>): Promise<RefinementResult> {
  const v = pageView(m);
  const req = refineRequest(m, m.params, options);
  return v.spinFit
    ? client.refineMpdfParallel({ ...req, magnetic: v.spinFit.magnetic })
    : client.refinePdfParallel({ ...req, ...(v.multiPhase ? { extraPhases: [...m.extraPhases] } : {}) });
}

/**
 * The magnetic page's moment fit against this G(r): only the moments move —
 * the nuclear scaffold and the mPDF envelope rows (the ordered scale is
 * degenerate with |m|) are frozen — from a few seeded restarts, since m = 0 is
 * a stationary point (d(r) is quadratic in the moments). The ranking keeps
 * them in each of its starts (magneticStep.ts, nestedStarts).
 */
export async function momentFit(client: PdfCompute, m: PdfPageModel, magnetic: MagneticModel, momentParams: readonly RefinementParameter[], momentBindings: readonly ParameterBinding[]): Promise<{ readonly values: Record<string, number>; readonly agreement: number | null }> {
  const v = pageView(m);
  const nuclearFixed = m.params.filter((p) => !isMagneticModelParameterKind(p.kind)).map((p) => ({ ...p, fixed: true }));
  // The applied model's k rows would write its k onto every candidate.
  const nuclearBindings = v.bindings.filter((b) => !isMagneticModelParameterKind(b.kind));
  const ms = await client.refineMpdfMultiStart(
    { structure: v.fitStructure, magnetic, pattern: m.pattern, parameters: [...nuclearFixed, ...momentParams], bindings: [...nuclearBindings, ...momentBindings], fitRange: m.fitRange, options: { maxIterations: 20 } },
    { restarts: 3 },
  );
  const values: Record<string, number> = {};
  for (const p of momentParams) values[p.id] = ms.final.parameters[p.id] ?? p.value;
  return { values, agreement: ms.final.agreement.rWeighted ?? null };
}

/** A boxcar plan as the Agent (or the Boxcar view) runs it: the panel's plan, with the Agent's own free set and bonds. */
export interface BoxcarScanPlan {
  readonly width: number;
  readonly step: number;
  readonly direction: BoxcarPlan["direction"];
  readonly randomStart: boolean;
  readonly restarts: number;
  readonly bonds?: readonly string[];
  readonly free?: readonly string[];
  /** The r span to scan; absent → the page's fit window (the Agent's scan). */
  readonly range?: FitWindow;
  /** Starting values by row id, over the rows' own (the Boxcar tab's edits). */
  readonly startValues?: Readonly<Record<string, number>>;
}

/** The plan the Agent asks a scan for (PdfAgentPort's `boxcar`). */
export interface AgentBoxcarPlan {
  readonly width: number;
  readonly step: number;
  readonly direction: BoxcarPlan["direction"];
  readonly bonds?: readonly string[];
  readonly free?: readonly string[];
  /** Perturbed starts per box beyond the seeded one; none unless the Agent asks. */
  readonly restarts?: number;
}

/**
 * The Agent's scan on the panel's plan: its box, direction and restarts
 * (the seeded start alone unless it asks, whatever the panel's tick; the
 * panel's count kept when it asks for none), and its own bonds and free set.
 * The panel then shows this plan.
 */
export function agentBoxcarPlan(panel: BoxcarPlan, agent: AgentBoxcarPlan): BoxcarScanPlan {
  const restarts = agent.restarts ?? 0;
  return {
    width: agent.width,
    step: agent.step,
    direction: agent.direction,
    randomStart: restarts > 0,
    restarts: restarts > 0 ? restarts : panel.restarts,
    ...(agent.bonds ? { bonds: agent.bonds } : {}),
    ...(agent.free ? { free: agent.free } : {}),
  };
}

/** How a scan went: complete, or stopped with the boxes already fitted kept (`partial`). */
export interface BoxcarOutcome {
  readonly run: BoxcarRun | null;
  readonly key: SpecKey;
  /** Null when the scan finished; why it stopped otherwise. */
  readonly stopped: null | "cancelled" | { readonly failed: string };
}

/**
 * The boxcar scan: a fixed-width box slid across the fit window (or the
 * plan's own range, the Boxcar tab's), refined at
 * each position from the previous box's values (every box refines the free
 * set inside its own window, the page's window untouched); "both" is two
 * passes over the same boxes from the same model. The rows are left as they
 * are. `onRun` sees the run as it grows, box by box. A cancelled or failed
 * scan resolves to the boxes already fitted, marked partial.
 */
export async function pdfBoxcar(client: PdfCompute, m: PdfPageModel, plan: BoxcarScanPlan, hooks: { readonly onRun?: (run: BoxcarRun) => void; readonly onProgress?: (done: number, total: number) => void } = {}): Promise<BoxcarOutcome> {
  const v = pageView(m);
  const key = specKeyOf(m);
  const span = plan.range ?? m.fitRange;
  const opts = { range: { min: span.min, max: span.max }, width: plan.width, step: plan.step };
  const issue = boxcarPlanIssue(opts);
  if (issue) throw new Error(issue);
  const windows = boxcarWindows(opts);
  if (windows.length === 0) return { run: null, key, stopped: null };
  const restarts = plan.randomStart ? plan.restarts : 0;
  // The Agent may name the scan's own free set; the panel's free flags stay as they are.
  const own = plan.free ? new Set(plan.free) : null;
  // The Boxcar tab may start its rows from its own values. Either way the scan
  // works on copies: the page's rows are never touched.
  const startAt = plan.startValues ?? {};
  const scanParams = m.params.map((p) => {
    if (p.expression) return p;
    const value = startAt[p.id];
    if (!own && value === undefined) return p;
    return { ...p, ...(own ? { fixed: !own.has(p.id) } : {}), ...(value !== undefined && Number.isFinite(value) ? { value } : {}) };
  });
  const freeIds = scanParams.filter((p) => !p.fixed && !p.expression).map((p) => p.id);
  const directions: BoxcarDirection[] = plan.direction === "both" ? ["up", "down"] : [plan.direction];
  const base = { windows, width: plan.width, restarts, freeIds, ...(plan.bonds?.length ? { bondSites: [...plan.bonds] } : {}) };
  const total = windows.length * directions.length;
  const evolutionOf = (steps: readonly SequentialStep[]): SequentialResult["evolution"] =>
    scanParams.map((p) => ({ parameterId: p.id, values: steps.map((s) => s.result.parameters[p.id]), esd: steps.map((s) => s.result.esd[p.id]) }));
  const done: BoxcarSeries[] = [];
  let streaming: SequentialStep[] = [];
  const runOf = (inFlight: BoxcarDirection | null, partial: boolean): BoxcarRun | null => {
    const series = [...done, ...(inFlight !== null && streaming.length > 0 ? [{ direction: inFlight, result: { steps: [...streaming], evolution: evolutionOf(streaming) } }] : [])];
    return series.length ? { ...base, series, ...(partial ? { partial: true } : {}) } : null;
  };
  hooks.onProgress?.(0, total);
  try {
    for (const direction of directions) {
      streaming = [];
      const ordered = direction === "up" ? windows : [...windows].reverse();
      const before = done.reduce((n, d) => n + d.result.steps.length, 0);
      const res = await client.refinePdfBoxcar(
        { structure: v.fitStructure, pattern: m.pattern, parameters: [...scanParams], bindings: [...v.bindings], restraints: v.spec.restraints, options: { maxIterations: 20 }, ...(v.spinFit ? {} : v.multiPhase ? { extraPhases: [...m.extraPhases] } : {}) },
        ordered,
        {
          ...(v.spinFit ? { magnetic: v.spinFit.magnetic } : {}),
          ...(restarts > 0 ? { restarts } : {}),
          onStep: (step, index) => {
            streaming.push(step);
            hooks.onProgress?.(before + index + 1, total);
            const run = runOf(direction, true);
            if (run) hooks.onRun?.(run);
          },
        },
      );
      done.push({ direction, result: res });
      streaming = [];
    }
    const run = runOf(null, false);
    if (run) hooks.onRun?.(run);
    return { run, key, stopped: null };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    // A stopped scan still fitted boxes: keep them, the whole run marked partial.
    const run = runOf(directions[done.length] ?? null, true);
    if (run) hooks.onRun?.(run);
    return { run, key, stopped: msg.includes(CANCELLED) ? "cancelled" : { failed: msg } };
  }
}

/** A scan (or the part of one that ran) on the page it ran on; nothing when the spec changed meanwhile. */
export function withBoxcarRun(m: PdfPageModel, run: BoxcarRun | null, key: SpecKey): PdfPageModel {
  return landsOn(m, key) ? { ...m, boxcarRun: run } : m;
}

/** What a boxcar scan says, for the status line. */
export function boxcarSummary(m: PdfPageModel, run: BoxcarRun, direction: BoxcarPlan["direction"]): string {
  const bad = run.series.reduce((n, d) => n + d.result.steps.filter((s) => !s.carried).length, 0);
  const last = run.windows.at(-1);
  // The first box sits flush with the scanned span's lower end (the fit window's for the Agent's scan, the tab's own range for the tab's).
  return `${run.windows.length} boxes of ${run.width} Å across ${(run.windows[0]?.min ?? m.fitRange.min).toFixed(2)}–${(last?.max ?? m.fitRange.max).toFixed(2)} Å` +
    `${run.series.length > 1 || direction === "both" ? " · both directions" : ` · ${direction === "down" ? "high → low r" : "low → high r"}`}` +
    `${run.restarts > 0 ? ` · best of ${run.restarts + 1} starts per box` : ""}` +
    `${bad > 0 ? ` · ${bad} box(es) diverged and were not carried forward` : ""}`;
}

/** Ensemble steps per posterior run or Continue (each one proposal per walker). */
export const SAMPLE_STEPS = 400;

/**
 * The Bayesian posterior of the free parameters. A fresh run poses the
 * current problem (seeded at the refined values, the LM esds as the esdRatio
 * reference); Continue poses the run's own request again with its resume
 * token, so the chain keeps targeting the same posterior. mPDF has no analytic
 * gradient: the sampler is the gradient-free ensemble either way.
 */
export async function pdfPosterior(client: PdfCompute, m: PdfPageModel, continueRun: boolean, steps = SAMPLE_STEPS, onStep?: (step: number, total: number) => void, signal?: AbortSignal): Promise<{ readonly sample: PosteriorRun; readonly key: SpecKey }> {
  const v = pageView(m);
  const key = specKeyOf(m);
  const prior = continueRun ? m.sample : null;
  const req: SampleRequest = prior
    ? prior.req
    : {
        structure: v.fitStructure,
        ...(v.spinFit ? { magnetic: v.spinFit.magnetic } : v.multiPhase ? { extraPhases: [...m.extraPhases] } : {}),
        pattern: m.pattern,
        parameters: [...m.params],
        bindings: [...v.bindings],
        restraints: v.spec.restraints,
        fitRange: m.fitRange,
      };
  const total = (prior ? prior.result.resume.stepIndex : 0) + steps;
  const options: SampleOptions = {
    nSteps: steps,
    seed: 0xbae5,
    ...(prior ? { init: prior.result.resume } : {}),
    ...(m.result?.esd ? { linearizedEsd: m.result.esd } : {}),
    ...(onStep ? { onStep: (s: number) => onStep(s, total) } : {}),
    // Stop: the run ends on its last whole step and comes back marked `stopped`.
    ...(signal ? { signal } : {}),
  };
  const result = "magnetic" in req ? await client.sampleMpdfPosterior(req, options) : await client.samplePdfPosterior(req, options);
  return { sample: { result, req }, key };
}

/** A posterior run on the page it sampled; nothing when the spec changed meanwhile. */
export function withPosterior(m: PdfPageModel, sample: PosteriorRun, key: SpecKey): PdfPageModel {
  return landsOn(m, key) ? { ...m, sample } : m;
}

// ── what the page shows the Agent and the report ─────────────────────────────

/** The page as the Agent reads it (agent/port.ts). */
export function liveStateOf(m: PdfPageModel, extra: { readonly busy: boolean; readonly rw?: number }): PdfLiveState {
  const v = pageView(m);
  const ext = { min: m.pattern.points[0]?.r ?? 0, max: m.pattern.points[m.pattern.points.length - 1]?.r ?? 1 };
  return {
    phases: v.phases.map((ph) => ph.structure),
    refinedPhases: v.refinedPhases,
    pattern: m.pattern,
    parameters: m.params,
    bindings: v.bindings,
    result: m.result,
    fitRange: { min: m.fitRange.min, max: m.fitRange.max },
    defaultRange: { min: m.defaultRange.min, max: m.defaultRange.max },
    extent: ext,
    busy: extra.busy,
    rw: extra.rw ?? v.rw,
    curves: v.curves,
    observationCount: v.observationCount,
    positionMode: m.positionMode,
    adpModel: v.adpModel,
    spinModel: v.spinFit !== null,
    warnings: [v.radiationWarning, v.motionConflict, v.adpWarning].filter((w): w is string => w !== null),
    source: m.pattern.name,
    restraints: v.spec.restraints,
    loaded: m.loaded,
    modes: m.modes,
  };
}

/** The page's report (Export ▾ → Report): every phase as refined, the agreement, the spin model, the last boxcar scan, ξ once estimated. */
export function reportInputOf(m: PdfPageModel, extra: { readonly explored?: MagneticExploration | null; readonly rw?: number } = {}): ReportInput {
  const v = pageView(m);
  return pdfReportInput({
    phases: v.refinedPhases,
    params: m.params,
    bindings: v.bindings,
    result: m.result,
    pattern: m.pattern,
    rw: extra.rw ?? v.rw,
    fitRange: m.fitRange,
    curves: v.curves,
    positionMode: m.positionMode,
    spinModel: v.spinFit ? v.refinedMagnetic ?? v.spinFit.magnetic : null,
    explored: extra.explored ?? null,
    ...(v.motionConflict || v.radiationWarning || siteSumRangeWarnings(m.params).length > 0 ? { warnings: [v.motionConflict, v.radiationWarning, ...siteSumRangeWarnings(m.params)].filter((w): w is string => w !== null) } : {}),
    boxcar: m.boxcarRun ? boxcarTable(m.boxcarRun, v.fitStructure, v.primaryBindings, m.params) : null,
    correlationLength: reportXiOf(m),
    twoPhaseXi: reportTwoPhaseOf(m),
    modes: reportModesOf(m, v),
    // assess_refinement in real space, as the Agent reads it (pdfTools.ts): only off a result that describes the values.
    ...findingsOf(m, v),
  });
}

/** The assessment of the fit on screen for the report, and whether a result describes it. */
function findingsOf(m: PdfPageModel, v: ReturnType<typeof pageView>): { findings: RefinementAssessment | null; current: boolean } {
  const current = m.result !== null && !parametersChangedSince(m.result, m.params);
  if (!m.result || !current) return { findings: null, current };
  try {
    return { findings: assess_refinement({ result: m.result, parameters: [...m.params], observationCount: v.observationCount, mode: "pdf", restraints: v.spec.restraints }), current };
  } catch {
    return { findings: null, current };
  }
}

/**
 * One phase's CIF, by its place among the phases: the phase as refined, with
 * the esds of its own rows; with `magnetic` (the spin-fit phase alone has one)
 * an mCIF, since a plain CIF cannot hold the moments. `note`: what the file
 * cannot hold of the sites' isotopes and charges, or null.
 */
export function phaseCifOf(m: PdfPageModel, index: number, refinement: CifRefinementMeta, magnetic?: MagneticModel | null): { readonly name: string; readonly text: string; readonly note: string | null } {
  const v = pageView(m);
  const target = v.refinedPhases[index]!;
  const id = v.phases[index]!.id;
  // A tied row (a shared site's last occupancy) carries its tie's esd, as the report does; a row edited since the fit
  // NaN, so that the CIF gives it, and what it computes from it, none.
  const esds = esdsForDerived(m.params, m.result);
  const params = m.params.map((p) => {
    const esd = esds[p.id] ?? p.esd;
    return esd !== undefined ? { ...p, esd } : { ...p };
  });
  // The phase's own rows: another phase's cell and sites are bound by the same names.
  const opts = { params, bindings: v.multiPhase ? pdfPhaseBindingsFor(v.bindings, id) : [...v.bindings], refinement };
  const moments = magnetic && magnetic.moments.length > 0 ? magnetic : null;
  const xray = m.pattern.scatteringType === "xray";
  const name = `${target.name || id}_${moments ? "mpdf.mcif" : "pdf.cif"}`;
  return {
    name,
    text: moments ? magneticStructureToMcif(target, moments, opts) : structureToCif(target, { ...opts, xray }),
    note: cifSpeciesNote(name, target, cifSymbols(!moments && xray)),
  };
}

/**
 * The page's PDFgui / diffpy-CMI bundle (Export ▾): the fit as PDFfit2 takes
 * it (core/export/pdfBundle.ts) — every phase as fitted, with the bindings
 * that move it; the rows at their values, with the last refinement's esds
 * while it describes them; the window; MATERIA's curve, and its nuclear part
 * with a spin model in the fit; and that spin model as an mCIF for diffpy.mpdf.
 */
export function pdfguiBundleOf(m: PdfPageModel, extra: { readonly rw?: number } = {}): ZipEntry[] {
  const v = pageView(m);
  const current = m.result !== null && !parametersChangedSince(m.result, m.params);
  const params = withEsds(m.params, current ? m.result : null);
  const spin = v.spinFit ? v.refinedMagnetic ?? v.spinFit.magnetic : null;
  const primary = v.refinedPhases[0]!;
  const magnetic = spin
    ? (() => {
        const group = groupOfOperations(primary, spin);
        return {
          description: `${group.symbol.replace(/'/g, "′")}${group.numbers ? ` (${group.numbers})` : ""}, k = ${kLabel((spin.propagation[0] ?? [0, 0, 0]) as Vec3)}`,
          mcif: { name: `${primary.name || primary.id}_mpdf.mcif`, text: magneticStructureToMcif(primary, spin, { params, bindings: [...v.primaryBindings] }) },
        };
      })()
    : null;
  return pdfguiBundle({
    name: m.loaded.name || m.loaded.id,
    phases: v.phases,
    params,
    bindings: v.bindings,
    restraints: v.spec.restraints,
    pattern: m.pattern,
    fitRange: m.fitRange,
    refinedPhases: v.refinedPhases,
    rw: extra.rw ?? v.rw,
    calc: v.curves.yCalc,
    ...(v.mpdfCurves ? { calcNuclear: v.mpdfCurves.yNuclear } : {}),
    magnetic,
    current,
    positionMode: m.positionMode,
    appVersion: APP_VERSION,
  });
}
