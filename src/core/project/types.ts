/**
 * Project file format (schema v2) — the reproducible, serializable unit of work.
 *
 * A project is one JSON document that captures everything needed to reopen a
 * session where it was left: the crystallographic phases, the observed data,
 * the refinement parameters with their values and fixed/free states, the
 * technique-specific model settings, and the last result.
 *
 * ## Shape
 *
 * ```
 * {
 *   schemaVersion, metadata,
 *   structures: [primary, ...additionalPhases],
 *   workspace:  { technique: "powder" | "singleCrystal" | "pdf", ...technique-specific },
 *   view?:      { step },
 *   history?:   { current, steps, blobs }   — the step tree (history.ts)
 * }
 * ```
 *
 * The **workspace is a tagged union on `technique`**. Exactly one technique's
 * block is present, and each technique owns its own dataset type (a
 * `PowderPattern`, a `SingleCrystalDataset`, a `PdfPattern`), its own model
 * settings, and its own validator (`validate.ts`). A file can therefore never
 * be read as the wrong kind of measurement: the reader dispatches on the tag
 * and refuses anything whose data does not match it. Adding a technique means
 * adding one member to `Workspace`, one validator branch, and one capture /
 * restore pair in the app — nothing shared changes.
 *
 * ## Rules
 *
 * - **Plain JSON, no methods, no typed arrays.** Every referenced type is a
 *   methods-free data object, so the file round-trips losslessly (a test).
 * - **Self-describing.** The full parameter rows and bindings are stored, not
 *   just values by id, so a file is readable on its own. On load the app still
 *   rebuilds the technique's spec from structure + data and overlays the saved
 *   rows by id, so a file written by an older build keeps working when new
 *   parameters appear (they simply start at their defaults).
 * - **References by id.** `structures[0]` is the primary phase — the one a
 *   magnetic model decorates (`MagneticModel.structureId`) and the one the
 *   single-crystal engine refines; the rest are additional phases.
 * - **Timestamps as ISO-8601 strings.**
 * - **Optional means absent.** A field with no value is left out, never
 *   written as `null` (the one exception is `null` inside arrays, which JSON
 *   requires) — keeps files diff-friendly and readers simple.
 *
 * Versioning and migration policy: see `io.ts` and docs/PROJECT_FORMAT.md.
 */

import type { ZeroAdpFix } from "@/core/diagnostics/zeroAdp";
import type { DistanceRestraint, RidingRule, StructureModel } from "@/core/crystal/types";
import type { DistortionModeSet } from "@/core/crystal/distortionModes";
import type { BackgroundType } from "@/core/diffraction/background";
import type { InstrumentParameters } from "@/core/diffraction/instrument";
import type { ExtinctionModel, OmittedMeasurement, PdfPattern, PowderPattern, PowderXUnit, ResolutionRange, ShelxWeighting, SingleCrystalDataset, TofAbscissae, TwinLaw } from "@/core/diffraction/types";
import type { MagneticModel } from "@/core/magnetic/types";
import type { ParameterBinding, RefinementParameter, RefinementResult } from "@/core/refinement/types";
import type { PowderProfile } from "@/core/workflow/powder";
import type { MustrainModel, SampleCorrections, SiteTies } from "@/core/workflow/powderModelOptions";
import type { BoxcarPlan, BoxcarRun, XiLocalChoice } from "@/core/workflow/pdfBoxcar";
import type { JointTwoPhaseFit } from "@/core/workflow/pdfTwoPhaseJoint";
import type { ProjectHistory } from "@/core/project/history";

/** Current schema version. Bump on any breaking change and add a migration. */
export const PROJECT_SCHEMA_VERSION = 2;

/** The measurement techniques a project can hold — the `workspace` tag. */
export type Technique = "powder" | "singleCrystal" | "pdf";
export const TECHNIQUES: readonly Technique[] = ["powder", "singleCrystal", "pdf"];

/** Human label per technique, for titles and messages. */
export const TECHNIQUE_LABEL: Readonly<Record<Technique, string>> = {
  powder: "Rietveld (powder)",
  singleCrystal: "Single crystal (F²)",
  pdf: "PDF (real space)",
};

/** Provenance metadata, for reproducibility and validation traceability. */
export interface ProjectMetadata {
  readonly title: string;
  /** ISO-8601 timestamps. Stored as strings for JSON portability. */
  readonly createdAt: string;
  readonly modifiedAt: string;
  /** App version that wrote the file, for migration and bug triage. */
  readonly appVersion: string;
  readonly notes?: string;
}

/** An inclusive abscissa window (2θ / TOF / Q / d for powder, r in Å for PDF). */
export interface FitWindow {
  readonly min: number;
  readonly max: number;
}

/**
 * The refinement state every technique carries: the full parameter rows
 * (values, initial values, bounds, fixed/free, esds), the bindings that map
 * them onto the model, and the most recent result if a fit has run.
 */
export interface RefinementState {
  readonly parameters: readonly RefinementParameter[];
  readonly bindings: readonly ParameterBinding[];
  readonly lastResult?: RefinementResult;
}

/** A user-supplied file retained verbatim (instrument / data), for cross-check bundles. */
export interface RawFile {
  readonly name: string;
  readonly text: string;
  /**
   * The bank of a multi-bank file that was read (a GSAS-II `.instprm`'s
   * `#Bank N`, a GSAS histogram's `BANK N`). Absent for a one-bank file and in
   * projects saved before the bank could be chosen.
   */
  readonly bank?: number;
  /**
   * Instrument files only: the file is a default shipped with the app (the id
   * of its row in app/defaultInstruments.ts), not a file the user loaded. The
   * text is stored all the same, so the project needs no bundle to reopen;
   * the field brings back the statement that defaults are in use. Absent for
   * a user's file and in projects saved before defaults existed.
   */
  readonly bundledDefault?: string;
  /**
   * Instrument files only: the data bank this file has no bank for, whose
   * fit the user chose to start from the file's bank `bank` (the Instrument
   * card's "Use bank M's parameters as a starting point"). Refine is held on
   * such a data bank without it. Absent otherwise and in older projects.
   */
  readonly startingPointFor?: number;
  /**
   * Data files of several banks only: a fit window stored per bank, keyed by
   * the bank number ("4"), in the data's native unit. A switch to a bank with
   * a window here sets the page's fit window to it (app/bankKeep.ts); a bank
   * without one gets the whole data, as before. Absent in older projects.
   */
  readonly bankWindows?: Readonly<Record<string, FitWindow>>;
  /**
   * Data files of several banks only: each bank's own scale and background,
   * keyed by the bank number ("4"), stored when the page switches away from
   * that bank (app/bankKeep.ts). A switch back to a bank stored here gives it
   * its own values again; a bank not stored starts them as a fresh load of
   * it would. Absent in older projects and before the first switch.
   */
  readonly bankScaleBackground?: Readonly<Record<string, BankScaleBackground>>;
  /**
   * The reading version of the file's time-of-flight abscissae
   * (parsers/tofBins.ts): how the workspace's `pattern` was read from `text`,
   * and how the file is read again (another bank, another unit).
   * `"binEdges"`: GSAS-II's reading, each value a bin edge and the point at the
   * bin's centre; written by every save since 2026-11-30 whose file was loaded
   * with it. Absent, or `"asWritten"`: the reading before, each value the
   * point's abscissa; a project saved before has no field and opens with this
   * reading. The stored `pattern` is never re-read on opening, so a project
   * keeps its abscissae, and the cell refined on them, whichever it has.
   */
  readonly tofAbscissae?: TofAbscissae;
}

/**
 * One data bank's own scale and background (RawFile.bankScaleBackground): the
 * background's basis and number of terms, and the rows of the Scale and
 * Background groups at their values and free, fixed or tied state, under
 * the ids they had on the phases `phases` (structure ids, the primary first;
 * a multi-phase page prefixes each phase's scale `p{i}_`).
 */
export interface BankScaleBackground {
  /** Absent: Chebyshev, as `PowderProfile.backgroundType`. */
  readonly backgroundType?: BackgroundType;
  readonly backgroundTerms: number;
  readonly phases: readonly string[];
  readonly rows: readonly RefinementParameter[];
}

// ---------------------------------------------------------------------------
// Powder (Rietveld)
// ---------------------------------------------------------------------------

export interface PowderWorkspace {
  readonly technique: "powder";
  readonly pattern: PowderPattern;
  /** The instrument the profile was seeded from — the default when none was loaded. */
  readonly instrument: InstrumentParameters;
  /** Whether `instrument` came from a user file (vs. the built-in default). */
  readonly instrumentLoaded: boolean;
  /** Peak-shape / Lorentz / background-basis settings. */
  readonly profile: PowderProfile;
  /** Number of background coefficients in the model. */
  readonly backgroundTerms: number;
  /** Shared-site position / ADP / occupancy ties (disorder). */
  readonly siteTies: SiteTies;
  /** Refine anisotropic (U tensor) rather than isotropic (B_iso) ADPs. */
  readonly anisotropicAdp?: boolean;
  /** Sample microstrain model. Absent ⇒ isotropic. */
  readonly mustrain?: MustrainModel;
  /** Sample and geometry corrections switched on. Absent ⇒ none. */
  readonly corrections?: SampleCorrections;
  /** A reference calc/background overlay for a view-only pattern (GSAS-II CSV). */
  readonly overlay?: { readonly calc: readonly number[]; readonly background: readonly number[] };
  /** Provenance of the observed data (file name or the demo marker). */
  readonly source: string;
  readonly rawInstrument?: RawFile;
  readonly rawData?: RawFile;
  /**
   * The magnetic model applied to the primary phase, if any. Its moment
   * parameters and bindings live inside `refinement` alongside the nuclear
   * ones (that is how the powder engine holds them).
   */
  readonly magnetic?: MagneticModel;
  readonly refinement: RefinementState;
  /** Refinement window in the pattern's native unit. Absent ⇒ the whole pattern. */
  readonly fitRange?: FitWindow;
  /** Display-only x-axis unit chosen by the user. Absent ⇒ the native unit. */
  readonly displayUnit?: PowderXUnit;
  /** Residual peaks the user added by hand on the magnetic page (d-spacings, Å). */
  readonly manualPeaks?: readonly number[];
  /**
   * The Can lines view (neutron data): the plot toggle and each can's d-scale,
   * by the known-phase library's name ("V", "Al"). Display only: nothing is
   * fitted. Absent ⇒ off, every scale 1 (files written before it open so).
   */
  readonly canLines?: SavedCanLines;
  /**
   * The B-at-0 proposals the user applied (core/diagnostics/zeroAdp.ts): why a
   * B row is tied or held. The tie or value itself is in `refinement`, as any
   * other; a record its row no longer carries is ignored. Absent ⇒ none.
   */
  readonly zeroAdpFixes?: readonly ZeroAdpFix[];
}

/** The Can lines view as a project keeps it. */
export interface SavedCanLines {
  readonly on: boolean;
  /** d-scales other than 1, by can phase; a can not listed is at 1. */
  readonly scales?: Readonly<Record<string, number>>;
}

// ---------------------------------------------------------------------------
// Single crystal (integrated intensities)
// ---------------------------------------------------------------------------

/** Probe the reflections were measured with (the file cannot carry it). */
export type SingleCrystalProbe = "xray" | "neutron" | "neutron-tof";
export const SINGLE_CRYSTAL_PROBES: readonly SingleCrystalProbe[] = ["xray", "neutron", "neutron-tof"];

/**
 * The single-k magnetic-supercell hypothesis (the "modulated moments" panel):
 * the user's inputs, kept as the strings they typed so fractions like "1/4"
 * reopen exactly. The refinement result is deterministic from these plus the
 * data and is re-run rather than stored.
 */
export interface ModulatedHypothesis {
  readonly k: readonly [string, string, string];
  readonly ions: Readonly<Record<string, {
    readonly on: boolean;
    readonly direction: readonly [string, string, string];
    readonly phase: string;
  }>>;
  readonly moment: number;
  readonly seed: number;
  readonly restarts: number;
}

/** The radiation of the page itself, for a reflection file that says nothing (app/pageRadiation.ts). */
export interface PageRadiation {
  readonly probe: SingleCrystalProbe;
  /** Set by hand, by a loaded instrument, or by the file the page was opened on. */
  readonly from: "user" | "instrument" | "file";
  /** The wavelength of the X-ray file the page was opened on (Å). */
  readonly wavelength?: number;
  /** The wavelength typed on the page for each probe (Å); time of flight counts as neutrons. */
  readonly typed: { readonly xray?: number; readonly neutron?: number };
  /** The file on the page gives a wavelength: with its probe, before a typed one ("first"); or alone, before the page's own. */
  readonly fileWavelength?: "first" | "given";
}

export interface SingleCrystalWorkspace {
  readonly technique: "singleCrystal";
  /** The nuclear reflection set, as loaded (radiation as the file gave it). */
  readonly dataset: SingleCrystalDataset;
  /** Companion magnetic reflection set for joint co-refinement, if loaded. */
  readonly magneticDataset?: SingleCrystalDataset;
  /** The user's probe choice, which overrides the dataset's radiation kind. */
  readonly probe: SingleCrystalProbe;
  /**
   * Nuclear parameters plus any applied moment rows; bindings likewise (the
   * moment bindings are the ones whose kind is a moment kind).
   */
  readonly refinement: RefinementState;
  /** Magnetic model applied from the symmetry analysis, if any. */
  readonly magnetic?: MagneticModel;
  /** SHELX-style OMIT filter on |Fo²−Fc²|/σ. Absent ⇒ off. */
  readonly outlierFilter?: { readonly on: boolean; readonly cutoffSigma: number; readonly minExtinction?: number };
  /** Single measurements left out by hand (SHELXL's OMIT h k l). Absent ⇒ none. */
  readonly omitted?: readonly OmittedMeasurement[];
  /** The extinction model; absent ⇒ SHELXL's EXTI. */
  readonly extinctionModel?: ExtinctionModel;
  /** The resolution range fitted (SHELXL's SHEL); absent ⇒ every reflection. */
  readonly resolution?: ResolutionRange;
  /** The wavelength set on the page (Å), in place of the file's; absent ⇒ the file's, or 1.54 Å. */
  readonly wavelength?: number;
  /**
   * The page's own radiation, beside that of the file on it, and whether an anisotropic model keeps the hydrogens isotropic.
   * Absent ⇒ told by `probe`, `wavelength` and `dataset`; hydrogens isotropic on X-rays.
   */
  readonly pageRadiation?: Partial<PageRadiation> & { readonly hydrogensIsotropic?: boolean };
  /** Hydrogens riding on their parents; absent ⇒ none. */
  readonly riding?: readonly RidingRule[];
  /** SHELXL's weighting scheme (WGHT a b); absent ⇒ w = 1/σ². */
  readonly weighting?: ShelxWeighting;
  /** Twin laws (SHELXL's TWIN); absent ⇒ untwinned. */
  readonly twinLaws?: readonly TwinLaw[];
  /** Distance restraints (SHELXL's DFIX and SADI); absent ⇒ none. */
  readonly restraints?: readonly DistanceRestraint[];
  /** The fit runs on the merged equivalents (SHELXL's MERG 2); absent ⇒ every measurement. */
  readonly merged?: boolean;
  readonly modulated?: ModulatedHypothesis;
  /** The ADP model switched to on the page; absent ⇒ the CIF's. */
  readonly adpModel?: "isotropic" | "anisotropic";
  /** The model inverted through the origin (the other hand; the space group to its enantiomorph where it has one); absent ⇒ as loaded. */
  readonly inverted?: boolean;
}

// ---------------------------------------------------------------------------
// Pair distribution function (real space)
// ---------------------------------------------------------------------------

export type PdfPositionMode = "atomic" | "irreps";
export const PDF_POSITION_MODES: readonly PdfPositionMode[] = ["atomic", "irreps"];

export interface PdfWorkspace {
  readonly technique: "pdf";
  readonly pattern: PdfPattern;
  readonly refinement: RefinementState;
  /** The r window the model is computed and fitted in (Å). */
  readonly fitRange: FitWindow;
  /** Per-coordinate shifts ("atomic") or symmetry-adapted mode amplitudes ("irreps"). */
  readonly positionMode: PdfPositionMode;
  /**
   * The primary phase's ADP model, when the user chose one: one U per site or
   * the tensor. Absent: the structure's own (a CIF's U_aniso loads anisotropic).
   */
  readonly adpModel?: "isotropic" | "anisotropic";
  /**
   * Each shared site's total occupancy, by the site's key (its first member's
   * label), where the user set one below 1 (vacancies); absent: 1. The site's
   * last occupancy follows the total minus the others'.
   */
  readonly siteTotals?: Readonly<Record<string, number>>;
  /**
   * The distortion-mode parameterization in force, when one was built from a
   * parent CIF or a subgroup activation. It cannot be regenerated from the
   * child structure alone, so the whole set is stored.
   */
  readonly distortionModes?: {
    readonly set: DistortionModeSet;
    readonly parentName: string;
    readonly fromActivation?: boolean;
    /** A supercell child: the set's structure is in the child's own cell, not the loaded structure's. */
    readonly ownCell?: boolean;
  };
  /**
   * The spin model handed over from the magnetic page (mPDF co-refinement):
   * the model plus the moment rows and bindings as handed over. The refined
   * moment values are the ones in `refinement.parameters`.
   */
  readonly spinModel?: {
    readonly magnetic: MagneticModel;
    readonly parameters: readonly RefinementParameter[];
    readonly bindings: readonly ParameterBinding[];
  };
  /** The boxcar (sliding r-window) plan, and the last scan if one was run. */
  readonly boxcar?: {
    readonly plan: BoxcarPlan;
    readonly lastRun?: BoxcarRun;
    /** The last joint two-phase ξ fit ("Refine jointly"), when one was run. */
    readonly joint?: PdfJointXi;
  };
  /**
   * A separate local structure for the two-phase ξ (e.g. a subgroup CIF): its
   * structure, rows and bindings, and the box its rows were refined over
   * ("Fit local structure"); absent `window`: the rows as loaded.
   */
  readonly localStructure?: PdfLocalStructure;
}

/** The two-phase ξ's separate local structure, as a project saves it. */
export interface PdfLocalStructure {
  /** The name it was loaded under (the CIF's, else the file's). */
  readonly name: string;
  readonly structure: StructureModel;
  readonly parameters: readonly RefinementParameter[];
  readonly bindings: readonly ParameterBinding[];
  /** The box (Å) its rows were refined over, and that fit's Rw (fraction); absent: not fitted. */
  readonly window?: { readonly min: number; readonly max: number };
  readonly rw?: number;
}

/**
 * The joint two-phase ξ fit (pdfTwoPhaseJoint.ts): both forms' results, the
 * plan it ran on, and the rows it started from. It never writes to the page's
 * rows; `basis` says whether it still describes the page.
 */
export interface PdfJointXi {
  /** The local structure's rows held at their values or refined too. */
  readonly localRows: "hold" | "free";
  /** The r span fitted (Å). */
  readonly range: { readonly min: number; readonly max: number };
  /** The local model it ran with. */
  readonly local: XiLocalChoice;
  /**
   * What it ran on, so the page can tell when it no longer describes it: every
   * row's value of the average model and of the local model (the local
   * structure's, or the fit's rows with the box's values), which of them were
   * free, and the box the local model was refined over (`localWindow`; absent
   * for a local structure left as loaded).
   */
  readonly basis: {
    readonly average: Readonly<Record<string, number>>;
    readonly local?: Readonly<Record<string, number>>;
    readonly averageFree?: readonly string[];
    readonly localFree?: readonly string[];
    readonly localWindow?: { readonly min: number; readonly max: number };
    /**
     * Fingerprints of what else the fit read that the app can change without
     * clearing the result: the average's fit structure, its rows' fixed flags,
     * ties and bounds, its bindings and restraints; the local model's
     * structure, rows (the same) and bindings.
     */
    readonly averageModel?: string;
    readonly localModel?: string;
  };
  readonly exp: JointTwoPhaseFit | null;
  readonly sphere: JointTwoPhaseFit | null;
}

// ---------------------------------------------------------------------------
// The file
// ---------------------------------------------------------------------------

export type Workspace = PowderWorkspace | SingleCrystalWorkspace | PdfWorkspace;

/** UI hints. Optional and ignorable — nothing scientific lives here. */
export interface ProjectView {
  /** Active page: 0 = nuclear refinement, 1 = magnetic analysis. */
  readonly step?: number;
}

/**
 * The in-app Agent's record of one analysis (agent/method.ts): the cell
 * check's outcome, the symmetry review's, the method's rules the user lifted
 * and why, the method's stages a refinement has covered, and the Agent's
 * notes. Keyed by the analysis (page, data, phases). Optional, and ignored by
 * builds without the Agent.
 */
export interface AgentRecordFile {
  readonly key: string;
  /** The cell check at the start (check_cell_symmetry): advisory, never a gate. */
  readonly cellCheck?: { readonly passed: boolean; readonly at: number; readonly summary: string };
  /** The last read of the data's ends (check_fit_range): what it found and the window it proposed. */
  readonly rangeCheck?: { readonly at: number; readonly summary: string };
  /** The last read of a single-crystal data set (reflection_statistics): its quality in a line. */
  readonly dataCheck?: { readonly at: number; readonly summary: string };
  /** The symmetry review at the end of the method (review_symmetry). */
  readonly symmetryReviewed?: { readonly at: number; readonly summary: string };
  /**
   * The agreement on screen before the Agent's first refinement of this
   * analysis (fractions: wR, Rw or wR2, and R1 on the single-crystal page),
   * so the report says where the fit started.
   */
  readonly start?: { readonly at: number; readonly agreement: number; readonly r1?: number };
  /** The fit's diagnoses (diagnose_fit), each with the History step it read; the latest per step, oldest first. */
  readonly diagnoses?: readonly { readonly at: number; readonly step?: string; readonly summary: string }[];
  readonly exceptions: readonly { readonly rule: "bare-occupancy" | "instrument-with-thermal" | "instrument-with-positions" | "broadening-alone"; readonly reason: string; readonly at: number }[];
  /**
   * Single-crystal measurements the user chose to keep in the fit though they
   * read as failed (keep_reflections, always their decision): "h,k,l,batch",
   * with their reason.
   */
  readonly kept?: readonly { readonly measurement: string; readonly reason: string; readonly at: number }[];
  readonly stagesDone: readonly string[];
  readonly notes: readonly { readonly text: string; readonly at: number }[];
}

/** The complete state of a session. */
export interface ProjectFile {
  readonly schemaVersion: number;
  readonly metadata: ProjectMetadata;
  /** Crystallographic phases; `[0]` is the primary phase. */
  readonly structures: readonly StructureModel[];
  readonly workspace: Workspace;
  readonly view?: ProjectView;
  /**
   * The step history (core/project/history.ts): a tree of snapshots of this
   * session. Optional — older files have none, and older builds ignore it.
   */
  readonly history?: ProjectHistory;
  /** The in-app Agent's records, one per analysis it worked on. */
  readonly agent?: { readonly records: readonly AgentRecordFile[] };
}

// Re-exported for call sites that narrow on the dataset types.
export type { SingleCrystalDataset, PowderPattern, PdfPattern };
