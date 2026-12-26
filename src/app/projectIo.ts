/**
 * Project save / open — the mapping between the app's live state and the
 * project file's technique workspaces (core/project).
 *
 * Pure functions, no React: each engine calls its `…WorkspaceFrom` to snapshot
 * itself when the user saves, and the shell (or the engine, on a fresh mount)
 * calls the matching restore helper when a file is opened. Keeping both
 * directions in one place, per technique, is what makes the format easy to
 * extend: a new field is added to the type, captured here, restored here, and
 * validated in core/project/validate — four edits, all in named places.
 *
 * Restoring never trusts a file over the running code: the engines rebuild
 * their parameter spec from structure + data exactly as on a normal load, then
 * overlay the saved rows by id (`overlaySavedParameters`). Parameters a newer
 * build added start at their defaults; parameters a file names that the build
 * no longer has are dropped — except the moment rows a magnetic model brought
 * in, which no spec builder can regenerate and which are appended verbatim.
 */

import { APP_VERSION } from "@/app/constants";
import type { Session } from "@/app/powderSession";
import { EMPTY_SOURCE, withSiteSumTies, withValidUserTies } from "@/app/powderSession";
import type { DistanceRestraint, RidingRule, StructureModel } from "@/core/crystal/types";
import type { DistortionModeSet } from "@/core/crystal/distortionModes";
import type { InstrumentParameters } from "@/core/diffraction/instrument";
import type { ExtinctionModel, OmittedMeasurement, PdfPattern, PowderXUnit, ResolutionRange, ShelxWeighting, SingleCrystalDataset, TwinLaw } from "@/core/diffraction/types";
import type { MagneticModel } from "@/core/magnetic/types";
import type { SiteTies } from "@/core/workflow/powderModelOptions";
import { TOF_ABSCISSAE_SAVED_BEFORE, tofAbscissaeOf } from "@/parsers/tofBins";
import {
  PROJECT_SCHEMA_VERSION,
  type AgentRecordFile,
  TECHNIQUE_LABEL,
  type FitWindow,
  type ModulatedHypothesis,
  type PdfPositionMode,
  type PdfWorkspace,
  type PdfJointXi,
  type PdfLocalStructure,
  type PowderWorkspace,
  type ProjectFile,
  type SingleCrystalProbe,
  type SavedCanLines,
  type SingleCrystalWorkspace,
  type Technique,
  type Workspace,
} from "@/core/project/types";
import { isMomentParameterKind, type ParameterBinding, type RefinementParameter, type RefinementResult } from "@/core/refinement/types";
import { isUserTie, withCurrentTies } from "@/core/refinement/constraints";
import { activeZeroAdpFixes } from "@/core/diagnostics/zeroAdp";
import type { ProjectHistory } from "@/core/project/history";
import type { BoxcarPlan, BoxcarRun } from "@/core/workflow/pdfBoxcar";

// ---------------------------------------------------------------------------
// Shared
// ---------------------------------------------------------------------------

/** A deep-enough copy of a parameter row: the engines mutate value/fixed in place. */
function cloneParameter(p: RefinementParameter): RefinementParameter {
  return { ...p };
}

/**
 * Overlay saved parameter rows onto a freshly built spec, by id. The spec
 * decides which parameters exist; the file supplies their state (value,
 * initial value, fixed/free, esd). Saved rows the spec does not know are
 * dropped unless `append` says they must be kept — the moment rows a magnetic
 * model contributed, which only the magnetic page can (re)create.
 */
export function overlaySavedParameters(
  spec: readonly RefinementParameter[],
  saved: readonly RefinementParameter[],
  append: (p: RefinementParameter) => boolean = () => false,
): RefinementParameter[] {
  const byId = new Map(saved.map((p) => [p.id, p]));
  const specIds = new Set(spec.map((p) => p.id));
  const restored = spec.map((p) => {
    const s = byId.get(p.id);
    if (!s) return cloneParameter(p);
    const { esd: _esd, ...rest } = p;
    // A tie the user made rides along (the spec only builds its own).
    const tie = isUserTie(s) && !p.expression ? { expression: s.expression!, group: s.group! } : {};
    return { ...rest, value: s.value, initialValue: s.initialValue, fixed: s.fixed, ...(s.esd !== undefined ? { esd: s.esd } : {}), ...tie };
  });
  for (const s of saved) if (!specIds.has(s.id) && append(s)) restored.push(cloneParameter(s));
  return withValidUserTies(restored);
}

/** The file's metadata title when the user has not named the project. */
export function defaultProjectTitle(structure: StructureModel, technique: Technique): string {
  return `${structure.name || structure.id} · ${TECHNIQUE_LABEL[technique]}`;
}

export interface ProjectEnvelope {
  readonly structures: readonly StructureModel[];
  readonly workspace: Workspace;
  readonly title: string;
  /** Kept from the file the session was opened from, so re-saving preserves it. */
  readonly createdAt?: string;
  readonly notes?: string;
  /** Active page (0 nuclear / 1 magnetic). */
  readonly step?: number;
  /** The step history, when the session has one. */
  readonly history?: ProjectHistory;
  /** The in-app Agent's records (agent/method.ts). */
  readonly agentRecords?: readonly AgentRecordFile[];
}

/** Wrap a workspace into a complete, timestamped project file. */
export function projectFileFor(env: ProjectEnvelope): ProjectFile {
  const now = new Date().toISOString();
  return {
    schemaVersion: PROJECT_SCHEMA_VERSION,
    metadata: {
      title: env.title,
      createdAt: env.createdAt ?? now,
      modifiedAt: now,
      appVersion: APP_VERSION,
      ...(env.notes !== undefined ? { notes: env.notes } : {}),
    },
    structures: env.structures,
    workspace: env.workspace,
    ...(env.step !== undefined ? { view: { step: env.step } } : {}),
    ...(env.history ? { history: env.history } : {}),
    ...(env.agentRecords && env.agentRecords.length > 0 ? { agent: { records: env.agentRecords } } : {}),
  };
}

// ---------------------------------------------------------------------------
// Powder
// ---------------------------------------------------------------------------

/** The powder engine's private view state that travels with the session. */
export interface PowderViewState {
  readonly fitRange: FitWindow | null;
  readonly displayUnit: PowderXUnit | null;
  readonly manualPeakD: readonly number[];
  /** The Can lines view; absent: off, every scale 1. */
  readonly canLines?: SavedCanLines;
}

/** The Can lines view as saved: omitted while it is at its defaults (off, every scale 1), scales of 1 left out. */
function savedCanLines(v: SavedCanLines | undefined): SavedCanLines | undefined {
  if (!v) return undefined;
  const scales = Object.fromEntries(Object.entries(v.scales ?? {}).filter(([, s]) => s !== 1));
  if (!v.on && Object.keys(scales).length === 0) return undefined;
  return { on: v.on, ...(Object.keys(scales).length > 0 ? { scales } : {}) };
}

/**
 * The data file's record as a project file holds it. The reading of its
 * time-of-flight abscissae (parsers/tofBins.ts) is written when it is
 * GSAS-II's, `"binEdges"`, and left out when it is the reading before
 * 2026-11-30, as the projects saved before then have it: an old project saved
 * again keeps its record, and its step history's copies of it, unchanged.
 */
function savedRawData(raw: NonNullable<Session["rawData"]>): NonNullable<Session["rawData"]> {
  const { tofAbscissae: _reading, ...rest } = raw;
  return tofAbscissaeOf(raw) === "binEdges" ? { ...rest, tofAbscissae: "binEdges" } : rest;
}

/** The data file's record from a project file: without a stated reading, the one before 2026-11-30 (`savedRawData`). */
function openedRawData(raw: NonNullable<PowderWorkspace["rawData"]>): NonNullable<Session["rawData"]> {
  return { ...raw, tofAbscissae: raw.tofAbscissae ?? TOF_ABSCISSAE_SAVED_BEFORE };
}

export function powderWorkspaceFrom(
  session: Session,
  result: RefinementResult | null,
  instrument: InstrumentParameters,
  instrumentLoaded: boolean,
  view: PowderViewState,
): PowderWorkspace {
  return {
    technique: "powder",
    pattern: session.pattern,
    instrument,
    instrumentLoaded,
    profile: session.powderProfile,
    backgroundTerms: session.backgroundTerms,
    siteTies: session.siteTies,
    ...(session.anisotropicAdp !== undefined ? { anisotropicAdp: session.anisotropicAdp } : {}),
    ...(session.mustrain !== undefined ? { mustrain: session.mustrain } : {}),
    ...(session.corrections && Object.keys(session.corrections).length > 0 ? { corrections: session.corrections } : {}),
    ...(session.powderOverlay ? { overlay: session.powderOverlay } : {}),
    source: session.powderSource,
    ...(session.rawInstrument ? { rawInstrument: session.rawInstrument } : {}),
    ...(session.rawData ? { rawData: savedRawData(session.rawData) } : {}),
    ...(session.magnetic ? { magnetic: session.magnetic } : {}),
    refinement: {
      parameters: session.powderParams.map(cloneParameter),
      bindings: [...session.powderBindings],
      ...(result ? { lastResult: result } : {}),
    },
    ...(view.fitRange ? { fitRange: view.fitRange } : {}),
    ...(view.displayUnit ? { displayUnit: view.displayUnit } : {}),
    ...(view.manualPeakD.length > 0 ? { manualPeaks: [...view.manualPeakD] } : {}),
    ...(savedCanLines(view.canLines) ? { canLines: savedCanLines(view.canLines)! } : {}),
    // Only the fixes the rows still carry: an overridden one is not saved as the rule's.
    ...(session.zeroAdpFixes && session.zeroAdpFixes.length > 0 && activeZeroAdpFixes(session.powderParams, session.zeroAdpFixes).length > 0
      ? { zeroAdpFixes: activeZeroAdpFixes(session.powderParams, session.zeroAdpFixes).map((f) => ({ ...f })) }
      : {}),
  };
}

/** Site ties as saved, less the `occupancyToUnity` a file saved before the shared-site tie may carry (the Σ is a site's total now). */
function withoutUnity(ties: SiteTies): SiteTies {
  const { occupancyToUnity: _u, ...rest } = ties as SiteTies & { readonly occupancyToUnity?: boolean };
  return rest;
}

export interface RestoredPowder {
  readonly session: Session;
  readonly instrument: InstrumentParameters;
  readonly instrumentLoaded: boolean;
  readonly result: RefinementResult | null;
  readonly view: PowderViewState;
}

/**
 * Rebuild the shell's powder session from a workspace. The saved parameter
 * rows and bindings ARE the session's (the powder engine holds them as state,
 * not as a memo), so they are taken as saved; the engine's own controls
 * rebuild the spec from them on the next change, preserving values by id.
 */
export function sessionFromPowderWorkspace(ws: PowderWorkspace, structures: readonly StructureModel[], keepPowderRows = false): RestoredPowder {
  const structure = structures[0];
  if (!structure) throw new Error("project has no primary phase");
  const rows = ws.refinement.parameters.map(cloneParameter);
  const session: Session = {
    structure,
    extraPhases: structures.slice(1),
    pattern: ws.pattern,
    // Keep a mistaken group's rows with its saved fit. Otherwise add missing site ties and update tied values.
    powderParams: keepPowderRows ? rows : withCurrentTies(withSiteSumTies(rows, structures, ws.siteTies)),
    powderBindings: [...ws.refinement.bindings],
    powderProfile: ws.profile,
    backgroundTerms: ws.backgroundTerms,
    siteTies: withoutUnity(ws.siteTies),
    ...(ws.anisotropicAdp !== undefined ? { anisotropicAdp: ws.anisotropicAdp } : {}),
    ...(ws.mustrain !== undefined ? { mustrain: ws.mustrain } : {}),
    ...(ws.corrections ? { corrections: ws.corrections } : {}),
    ...(ws.overlay ? { powderOverlay: { calc: [...ws.overlay.calc], background: [...ws.overlay.background] } } : {}),
    // A hand-edited source equal to the landing marker would hide the loaded
    // data behind the empty state; fall back to the pattern's name.
    powderSource: ws.source === EMPTY_SOURCE ? ws.pattern.name || "project" : ws.source,
    ...(ws.rawInstrument ? { rawInstrument: ws.rawInstrument } : {}),
    ...(ws.rawData ? { rawData: openedRawData(ws.rawData) } : {}),
    ...(ws.magnetic ? { magnetic: ws.magnetic } : {}),
    ...(ws.zeroAdpFixes && ws.zeroAdpFixes.length > 0 ? { zeroAdpFixes: ws.zeroAdpFixes.map((f) => ({ ...f })) } : {}),
  };
  return {
    session,
    instrument: ws.instrument,
    instrumentLoaded: ws.instrumentLoaded,
    result: ws.refinement.lastResult ?? null,
    view: {
      fitRange: ws.fitRange ?? null,
      displayUnit: ws.displayUnit ?? null,
      manualPeakD: [...(ws.manualPeaks ?? [])],
      ...(ws.canLines ? { canLines: { on: ws.canLines.on, ...(ws.canLines.scales ? { scales: { ...ws.canLines.scales } } : {}) } } : {}),
    },
  };
}

// ---------------------------------------------------------------------------
// Single crystal
// ---------------------------------------------------------------------------

/** The single-crystal page's modulated-moment panel inputs, as the page holds them. */
export interface ModulatedInputs {
  readonly kText: readonly [string, string, string];
  readonly ionState: Readonly<Record<string, { readonly on: boolean; readonly dir: readonly [string, string, string]; readonly phase: string }>>;
  readonly moment: number;
  readonly seed: number;
  readonly restarts: number;
}

/** The panel as a new page has it: no propagation vector until one is typed or the magnetic file gives it. */
export const NEW_MODULATED: ModulatedInputs = { kText: ["", "", ""], ionState: {}, moment: 1, seed: 1, restarts: 8 };

export interface SingleCrystalSnapshot {
  readonly dataset: SingleCrystalDataset;
  readonly magneticDataset: SingleCrystalDataset | null;
  readonly probe: SingleCrystalProbe;
  readonly params: readonly RefinementParameter[];
  /** Spec bindings plus the applied moment bindings. */
  readonly bindings: readonly ParameterBinding[];
  readonly result: RefinementResult | null;
  readonly magnetic: MagneticModel | null;
  readonly filterOn: boolean;
  readonly cutoffSigma: number;
  /** The filter's extinction cut: reflections with y below it left out; absent ⇒ none. */
  readonly minExtinction?: number | null;
  /** Measurements left out by hand (SHELXL's OMIT h k l). */
  readonly omitted?: readonly OmittedMeasurement[];
  readonly extinctionModel?: ExtinctionModel;
  readonly resolution?: ResolutionRange;
  /** The wavelength set on the page, in place of the file's. */
  readonly wavelength?: number;
  /** What the page had before a CIF that names its radiation set it. */
  readonly beforeNamed?: SingleCrystalWorkspace["beforeNamed"];
  readonly riding?: readonly RidingRule[];
  readonly weighting?: ShelxWeighting;
  readonly twinLaws?: readonly TwinLaw[];
  readonly restraints?: readonly DistanceRestraint[];
  readonly merged?: boolean;
  /** The model inverted through the origin (invert_structure). */
  readonly inverted?: boolean;
  readonly modulated: ModulatedInputs;
  readonly adpModel?: "isotropic" | "anisotropic" | null;
}

const PROBES: readonly unknown[] = ["xray", "neutron", "neutron-tof"] satisfies readonly SingleCrystalProbe[];

/** The entry `beforeNamed` with its usable fields alone, for writing and reading; nothing when none is left. */
export function savedBeforeNamed(v: unknown): Pick<SingleCrystalWorkspace, "beforeNamed"> {
  if (typeof v !== "object" || v === null) return {};
  const { probe, wavelength } = v as { probe?: unknown; wavelength?: unknown };
  const known = {
    ...(probe === null || PROBES.includes(probe) ? { probe: probe as SingleCrystalProbe | null } : {}),
    ...(wavelength === null || (typeof wavelength === "number" && Number.isFinite(wavelength) && wavelength > 0) ? { wavelength } : {}),
  };
  return Object.keys(known).length > 0 ? { beforeNamed: known } : {};
}

export function singleCrystalWorkspaceFrom(s: SingleCrystalSnapshot): SingleCrystalWorkspace {
  return {
    technique: "singleCrystal",
    dataset: s.dataset,
    ...(s.magneticDataset ? { magneticDataset: s.magneticDataset } : {}),
    probe: s.probe,
    refinement: {
      parameters: s.params.map(cloneParameter),
      bindings: [...s.bindings],
      ...(s.result ? { lastResult: s.result } : {}),
    },
    ...(s.magnetic ? { magnetic: s.magnetic } : {}),
    outlierFilter: { on: s.filterOn, cutoffSigma: s.cutoffSigma, ...(s.minExtinction ? { minExtinction: s.minExtinction } : {}) },
    ...(s.omitted && s.omitted.length > 0 ? { omitted: s.omitted.map((o) => ({ ...o })) } : {}),
    ...(s.extinctionModel && s.extinctionModel !== "shelx" ? { extinctionModel: s.extinctionModel } : {}),
    ...(s.resolution && (s.resolution.dMin !== undefined || s.resolution.dMax !== undefined) ? { resolution: { ...s.resolution } } : {}),
    ...(s.wavelength !== undefined ? { wavelength: s.wavelength } : {}),
    ...savedBeforeNamed(s.beforeNamed),
    ...(s.riding && s.riding.length > 0 ? { riding: s.riding.map((r) => ({ ...r })) } : {}),
    ...(s.weighting && (s.weighting.a > 0 || s.weighting.b > 0) ? { weighting: { a: s.weighting.a, b: s.weighting.b } } : {}),
    ...(s.twinLaws && s.twinLaws.length > 0 ? { twinLaws: s.twinLaws.map((l) => ({ matrix: l.matrix })) } : {}),
    ...(s.restraints && s.restraints.length > 0 ? { restraints: s.restraints.map((r) => ({ ...r, pairs: r.pairs.map((x) => ({ ...x })) })) } : {}),
    ...(s.merged ? { merged: true } : {}),
    ...(s.inverted ? { inverted: true } : {}),
    modulated: modulatedHypothesisFrom(s.modulated),
    ...(s.adpModel ? { adpModel: s.adpModel } : {}),
  };
}

export function modulatedHypothesisFrom(m: ModulatedInputs): ModulatedHypothesis {
  return {
    k: [...m.kText] as [string, string, string],
    ions: Object.fromEntries(
      Object.entries(m.ionState).map(([label, ion]) => [label, { on: ion.on, direction: [...ion.dir] as [string, string, string], phase: ion.phase }]),
    ),
    moment: m.moment,
    seed: m.seed,
    restarts: m.restarts,
  };
}

export function modulatedInputsFrom(h: ModulatedHypothesis): ModulatedInputs {
  return {
    kText: [...h.k] as [string, string, string],
    ionState: Object.fromEntries(
      Object.entries(h.ions).map(([label, ion]) => [label, { on: ion.on, dir: [...ion.direction] as [string, string, string], phase: ion.phase }]),
    ),
    moment: h.moment,
    seed: h.seed,
    restarts: h.restarts,
  };
}

/** Nuclear rows from the fresh spec with saved state; saved moment rows appended. */
export function restoreSingleCrystalParameters(spec: readonly RefinementParameter[], ws: SingleCrystalWorkspace): RefinementParameter[] {
  // A batch's scale held while the fitted set does not hold it (a batch of satellites alone without a magnetic model) is kept too.
  const batches = new Set(ws.dataset.reflections.flatMap((r) => (r.batch !== undefined ? [`bscale_${r.batch}`] : [])));
  return overlaySavedParameters(spec, ws.refinement.parameters, (p) => (ws.magnetic !== undefined && isMomentParameterKind(p.kind)) || (p.kind === "batchScale" && p.fixed && batches.has(p.id)));
}

/** The applied moment bindings a saved single-crystal workspace carries. */
export function restoreMomentBindings(ws: SingleCrystalWorkspace): ParameterBinding[] {
  return ws.magnetic ? ws.refinement.bindings.filter((b) => isMomentParameterKind(b.kind)) : [];
}

// ---------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------

export interface PdfSnapshot {
  readonly pattern: PdfPattern;
  readonly params: readonly RefinementParameter[];
  readonly bindings: readonly ParameterBinding[];
  readonly result: RefinementResult | null;
  readonly fitRange: FitWindow;
  readonly positionMode: PdfPositionMode;
  readonly modes: { readonly set: DistortionModeSet; readonly parentName: string; readonly fromActivation?: boolean; readonly ownCell?: boolean } | null;
  readonly spinModel: {
    readonly magnetic: MagneticModel;
    readonly params: readonly RefinementParameter[];
    readonly bindings: readonly ParameterBinding[];
  } | null;
  readonly boxcarPlan: BoxcarPlan;
  readonly boxcarRun: BoxcarRun | null;
  /** The last joint two-phase ξ fit, and the two-phase fit's separate local structure. */
  readonly jointXi?: PdfJointXi | null;
  readonly localStructure?: PdfLocalStructure | null;
  /** The ADP model chosen on the page; null keeps the structure's own. */
  readonly adpModel?: "isotropic" | "anisotropic" | null;
  /** The shared sites' totals set below 1, by site key. */
  readonly siteTotals?: Readonly<Record<string, number>>;
}

export function pdfWorkspaceFrom(s: PdfSnapshot): PdfWorkspace {
  return {
    technique: "pdf",
    pattern: s.pattern,
    refinement: {
      parameters: s.params.map(cloneParameter),
      bindings: [...s.bindings],
      ...(s.result ? { lastResult: s.result } : {}),
    },
    fitRange: s.fitRange,
    positionMode: s.positionMode,
    ...(s.modes
      ? { distortionModes: { set: s.modes.set, parentName: s.modes.parentName, ...(s.modes.fromActivation ? { fromActivation: true } : {}), ...(s.modes.ownCell ? { ownCell: true } : {}) } }
      : {}),
    ...(s.spinModel
      ? { spinModel: { magnetic: s.spinModel.magnetic, parameters: s.spinModel.params.map(cloneParameter), bindings: [...s.spinModel.bindings] } }
      : {}),
    boxcar: { plan: s.boxcarPlan, ...(s.boxcarRun ? { lastRun: s.boxcarRun } : {}), ...(s.jointXi ? { joint: s.jointXi } : {}) },
    ...(s.localStructure
      ? { localStructure: { ...s.localStructure, parameters: s.localStructure.parameters.map(cloneParameter), bindings: [...s.localStructure.bindings] } }
      : {}),
    ...(s.adpModel ? { adpModel: s.adpModel } : {}),
    ...(s.siteTotals && Object.keys(s.siteTotals).length > 0 ? { siteTotals: s.siteTotals } : {}),
  };
}
