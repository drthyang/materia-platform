/**
 * The Agent port: what a refinement engine publishes so the Agent can read
 * the live analysis and take the same actions the page's own controls take.
 *
 * It follows the engine-exports pattern (app/workbenchEngine.ts): the mounted,
 * active engine writes a fresh port into a shell-owned ref on every render, so
 * a call always runs against the state on screen. The actions are the page's
 * own handlers — the Refine button and the Agent's `refine` are one function
 * — so a Agent action is indistinguishable from a click, and the step history
 * records it the same way (tagged `actor: "agent"` by the shell).
 *
 * The powder, PDF and single-crystal pages publish one.
 */

import type { TofAbscissae } from "@/parsers/tofBins";
import type { MagneticAgentHandle } from "@/agent/magneticPort";
import type { TwoPhaseXiView } from "@/app/pdfPage";
import type { XiMethod } from "@/core/workflow/pdfBoxcar";
import type { MutableRefObject } from "react";
import type { DistanceRestraint, RidingRule, StructureModel } from "@/core/crystal/types";
import type { RidingOptions } from "@/core/crystal/riding";
import type { ExtinctionModel, OmittedMeasurement, PdfPattern, PowderPattern, ResolutionRange, ShelxWeighting, SingleCrystalDataset, SingleCrystalReflection, TwinLaw } from "@/core/diffraction/types";
import type { MergeStatistics } from "@/core/diffraction/merge";
import type { InstrumentConstants, InstrumentParameters } from "@/core/diffraction/instrument";
import type { InstrumentBank } from "@/parsers/instrument";
import type { LinearRestraint, ParameterBinding, RefinementOptions, RefinementParameter, RefinementResult } from "@/core/refinement/types";
import type { EqualTieUpdate } from "@/core/refinement/constraints";
import type { ZeroAdpChoice, ZeroAdpFix, ZeroAdpProposal } from "@/core/diagnostics/zeroAdp";
import type { PowderAgreementSet } from "@/core/diagnostics/powderValidation";
import type { SampleResult } from "@/core/refinement/bayes/sampler";
import type { PowderProfile } from "@/core/workflow/powder";
import type { MagneticModel } from "@/core/magnetic/types";
import type { BackgroundType } from "@/core/diffraction/background";
import type { CorrectionsUpdate, MustrainModel, SampleCorrections, SiteTies } from "@/app/powderSpec";
import type { AxisContext } from "@/visualization/axisUnits";
import type { BoxcarDirectionChoice, BoxcarRun } from "@/core/workflow/pdfBoxcar";
import type { ReportInput } from "@/core/export/report";
import type { ModesInForce } from "@/app/pdfPage";
import type { SubgroupListing } from "@/app/pdfSubgroups";
import type { SubgroupRow } from "@/app/ui/subgroupPicker";
import type { SupercellSpec } from "@/core/crystal/irreps/supercell";

/** The powder page as the Agent reads it — one render's state. */
export interface PowderLiveState {
  readonly structure: StructureModel;
  readonly extraPhases: readonly StructureModel[];
  /** Every phase with the current parameter values applied (primary first). */
  readonly refinedPhases: readonly StructureModel[];
  readonly pattern: PowderPattern;
  readonly parameters: readonly RefinementParameter[];
  readonly bindings: readonly ParameterBinding[];
  readonly profile: PowderProfile;
  readonly magnetic: MagneticModel | null;
  /** The last refinement's result; null before the first fit or after a model change. */
  readonly result: RefinementResult | null;
  /** The loaded instrument, or null when the page runs on the default one. */
  readonly instrument: InstrumentParameters | null;
  /**
   * The bank the instrument was read from, of a classic GSAS `.prm` or of any
   * file of which a value could not be read (app/bankChoice.ts:
   * prmInstrumentBank), so that get_state's profile line says what the
   * Instrument card says of it; absent for any other file.
   */
  readonly instrumentPrmBank?: InstrumentBank;
  /** The fit window on the pattern's own axis; null = the whole pattern. */
  readonly fitRange: { readonly min: number; readonly max: number } | null;
  /** The pattern's full extent on its own axis. */
  readonly extent: { readonly min: number; readonly max: number };
  /** A refinement is running: wait for it, or cancel it, before acting. */
  readonly busy: boolean;
  /** A TOF pattern without a TOF profile is shown, not refined. */
  readonly viewOnly: boolean;
  /** Weighted profile R of the curves on screen (fraction), live. */
  readonly wR: number;
  /**
   * The same misfit over the intensity above the background on screen (R_wp′)
   * and the share of wR's denominator above it, over wR's points and weights
   * (app/powderPage.ts pageAgreement): what the header shows beside wR.
   * Absent without a background curve or a calculated pattern.
   */
  readonly agreement?: Pick<PowderAgreementSet, "rwpBkg" | "netToTotal">;
  readonly settings: {
    readonly backgroundTerms: number;
    readonly backgroundType: BackgroundType;
    readonly mustrain: MustrainModel;
    readonly anisotropicAdp: boolean;
    readonly siteTies: SiteTies;
    /** Sample and geometry corrections switched on. */
    readonly corrections: SampleCorrections;
  };
  /** The plotted curves (nuclear + any applied magnetic model), as fitted, with the background when known. */
  readonly curves: { readonly x: readonly number[]; readonly yObs: readonly number[]; readonly yCalc: readonly number[]; readonly yBackground?: readonly number[] };
  /** `curves.x` as d-spacings (Å); null when the axis cannot convert. */
  readonly d: readonly number[] | null;
  /** The page's axis calibration (wavelength, TOF constants), for converting positions between units. */
  readonly axis: AxisContext;
  /** Points the fit uses: not excluded, inside the fit window. */
  readonly observationCount: number;
  /** Where the observed data came from (file name or demo). */
  readonly source: string;
  /** The occupancy restraints the next refinement fits with: the site ties'
   *  shared-site Σ and composition, those over a free occupancy. */
  readonly restraints: readonly LinearRestraint[];
  /** The B-at-0 rule (core/diagnostics/zeroAdp.ts): a proposal for each B the fit left on its lower bound, and the fixes applied. */
  readonly zeroAdp?: { readonly proposals: readonly ZeroAdpProposal[]; readonly applied: readonly ZeroAdpFix[] };
  /**
   * The instrument's standing as the Instrument card states it (app/bankFollow.ts):
   * a default shipped with the app, Refine held on a data bank the instrument
   * file has no bank for, another bank's parameters taken as a starting point,
   * banks of the file that could not be read.
   * Absent when there is nothing to say.
   */
  readonly instrumentNotes?: {
    readonly defaultParameters?: string;
    readonly refineHeld?: string;
    readonly startingPoint?: string;
    readonly banksNotRead?: string;
    /** A term the instrument file gives that the page does not use (a constant-wavelength Lorentzian Z), in the file's own letter and unit. */
    readonly notUsed?: string;
    /** `refineHeld` is a reopened project's hold on saved instrument values its file does not give today (app/savedInstrument.ts). */
    readonly savedValuesRejected?: true;
  };
  /**
   * The files as loaded, with the bank the page reads of each: the data file
   * (every bank of a GSAS histogram) and the instrument file. Absent for a
   * demo or a pattern without a file.
   */
  readonly files?: {
    readonly data?: { readonly name: string; readonly text: string; readonly bank?: number; /** How its time-of-flight values were read (parsers/tofBins.ts): absent, GSAS-II's. */ readonly tofAbscissae?: TofAbscissae };
    readonly instrument?: { readonly name: string; readonly text: string; readonly bank?: number };
  };
  /**
   * The page's reflection list is past the engine's limit (app/reflectionLimit.ts):
   * the page's sentence. No calculated curve; Refine and every fit to the data
   * are refused with it. Absent otherwise.
   */
  readonly reflectionLimit?: string;
}

/** What the powder page lets the Agent do. Each call is the page's own handler. */
export interface PowderAgentPort {
  readonly technique: "powder";
  readonly state: () => PowderLiveState;
  /** Free or fix parameters by id (the parameter panel's check boxes). */
  readonly setFixed: (changes: readonly { readonly id: string; readonly fixed: boolean }[]) => void;
  readonly setBackgroundTerms: (n: number) => void;
  readonly setBackgroundType: (type: BackgroundType) => void;
  readonly setMustrain: (model: MustrainModel) => void;
  readonly setAnisotropicAdp: (on: boolean) => void;
  /** The Shared site settings: the check boxes (tie position, tie ADP, hold composition) and the sites' totals. */
  readonly setSiteTies: (update: Partial<SiteTies>) => void;
  /** The profile group's corrections boxes (asymmetry, texture axis, displacement, …). */
  readonly setCorrections?: (update: CorrectionsUpdate) => void;
  /** Let two sites exchange their atoms (antisite disorder): each element added
   *  on the other site at occupancy 0 (each site's occupancies summing to its total), with hold composition on. */
  readonly addAntisite?: (siteA: string, siteB: string) => void;
  /** Add a further phase to the model (Add CIF… with a structure in hand): its scale and cell refine with the others. */
  readonly addPhase?: (structure: StructureModel) => void;
  /** Tie parameters of one kind to one refined value (the leader first), or release such ties. */
  readonly setParameterTies?: (update: EqualTieUpdate) => void;
  /** Apply B-at-0 options (the notice's Apply): each row's chosen tie or held value and who chose it, recorded as a step. */
  readonly applyZeroAdp?: (choices: readonly ZeroAdpChoice[]) => void;
  /** Sample the Bayesian posterior of the free parameters (the Posterior view's Sample / Continue). */
  readonly samplePosterior?: PosteriorSampler;
  /** An X-ray instrument's constants the fit cannot determine: the polarization
   *  fraction and the Kα₂/Kα₁ ratio (the instrument and the pattern's radiation). */
  readonly setInstrumentConstants?: (update: InstrumentConstants) => void;
  /** The fit window on the pattern's own axis; null restores the whole pattern. */
  readonly setFitRange: (range: { readonly min: number; readonly max: number } | null) => void;
  /** Mark these residual peaks on the plot (▽ with a guide line); cleared by
   *  the user or the next refinement. A view change only: no history step. */
  readonly showPeaks: (peaks: readonly { readonly d: number; readonly height: number; readonly near?: string }[]) => void;
  /** The Refine button: a flat refinement of the freed parameters. Resolves to
   *  why it did not finish ("cancelled", "failed: …"), or null when it did. */
  readonly refine: () => Promise<string | null>;
  /** The Prefit / Escape-minimum button (prefit with no fit yet, escape after). */
  readonly thorough: () => Promise<string | null>;
  /** The Refine button's fit of the free set with these options, its result
   *  returned and never applied: with no iterations, the covariance at the
   *  current values (the correlation check, correlationCheck.ts). */
  readonly probe: (options: Partial<RefinementOptions>) => Promise<RefinementResult>;
  readonly cancel: () => void;
  /** Parameters back to their starting values: these ids, or every one. */
  readonly reset: (ids?: readonly string[]) => void;
  /** The page's report of what is on screen (Export ▾ → Report): the engine's numbers, ready to render. */
  readonly reportInput?: () => ReportInput;
  /** The magnetic analysis step's controls (agent/magneticPort.ts); null while it has none. */
  readonly magnetic?: () => MagneticAgentHandle | null;
  /** Show a step of the page: 0 the refinement, 1 the magnetic analysis. */
  readonly openStep?: (step: 0 | 1) => void;
}

/** The PDF page as the Agent reads it — one render's state. */
export interface PdfLiveState {
  /** The phases as fitted (primary first; in irreps mode the parent setting). */
  readonly phases: readonly StructureModel[];
  /** Every phase with the current parameter values applied (primary first). */
  readonly refinedPhases: readonly StructureModel[];
  readonly pattern: PdfPattern;
  readonly parameters: readonly RefinementParameter[];
  readonly bindings: readonly ParameterBinding[];
  /** The last refinement's result; null before the first fit or after a model change. */
  readonly result: RefinementResult | null;
  /** The fit window over r (Å). The PDF page always fits a window. */
  readonly fitRange: { readonly min: number; readonly max: number };
  /** The window the page opens with (Reset range). */
  readonly defaultRange: { readonly min: number; readonly max: number };
  /** The data's full r extent (Å). */
  readonly extent: { readonly min: number; readonly max: number };
  /** A refinement, scan or posterior run is going: wait for it, or cancel it, before acting. */
  readonly busy: boolean;
  /** Rw over G(r) inside the window (fraction), live. Uniform weights: relative only. */
  readonly rw: number;
  /** The plotted curves (with any applied spin model), as fitted. */
  readonly curves: { readonly x: readonly number[]; readonly yObs: readonly number[]; readonly yCalc: readonly number[] };
  /** Points inside the fit window. */
  readonly observationCount: number;
  /** "atomic" (constrained coordinates) or "irreps" (symmetry-mode amplitudes). */
  readonly positionMode: "atomic" | "irreps";
  /** The primary phase's ADP model as fitted: one U per site, the tensor, or both on different sites. */
  readonly adpModel: "isotropic" | "anisotropic" | "mixed";
  /** A spin model is part of the fit (mPDF co-refinement). */
  readonly spinModel: boolean;
  /** The page's own warnings (correlated-motion conflict, zero ADPs). */
  readonly warnings: readonly string[];
  readonly source: string;
  /** The restraints the fit runs with (a shared site's Σ occupancy is not one: its last occupancy row follows one minus the others'). */
  readonly restraints: readonly LinearRestraint[];
  /** The primary phase as loaded: the parent the Subgroups view lowers. */
  readonly loaded: StructureModel;
  /** The subgroup or mode set in force (the Subgroups view's banner); null at the loaded structure's own symmetry. */
  readonly modes: ModesInForce | null;
}

/** The PDF page's Subgroups view, for the Agent (app/pdfSubgroups.ts). */
export interface PdfSubgroupsHandle {
  /** The loaded structure's subgroups that fit `bound`, as the view lists them; the larger cells waited on for a while. Throws for a bound the search refuses. */
  readonly list: (bound: SupercellSpec) => Promise<SubgroupListing>;
  /** The supercell the view shows now; null while it is closed. */
  readonly bound: () => SupercellSpec | null;
  /** Activate on a row of the `bound` listing, as the view's: the same child, modes and History step. Null once done, else why nothing changed. */
  readonly activate: (row: SubgroupRow, bound: SupercellSpec) => string | null;
  /** The view's ✕ clear: back to the parent. */
  readonly clear: () => void;
}

/** What the PDF page lets the Agent do. Each call is the page's own handler. */
export interface PdfAgentPort {
  readonly technique: "pdf";
  readonly state: () => PdfLiveState;
  /** Free or fix parameters by id (the parameter panel's check boxes). */
  readonly setFixed: (changes: readonly { readonly id: string; readonly fixed: boolean }[]) => void;
  /** The ADPs group's "anisotropic (U tensor)" box: the primary phase's ADP model. */
  readonly setAdpModel: (anisotropic: boolean) => void;
  /** The fit window over r (Å); null restores the page's default window. */
  readonly setFitRange: (range: { readonly min: number; readonly max: number } | null) => void;
  /** The Refine button. Resolves to why it did not finish, or null when it did. */
  readonly refine: () => Promise<string | null>;
  /** The Prefit / Escape-minimum button (prefit with no fit yet, escape after). */
  readonly thorough: () => Promise<string | null>;
  /** The Refine button's fit with these options, returned and never applied (see PowderAgentPort). */
  readonly probe: (options: Partial<RefinementOptions>) => Promise<RefinementResult>;
  /** The Boxcar view's scan with this plan (it becomes the panel's plan, and the
   *  view opens): the free set — or the plan's own `free` ids — refined in each
   *  box across the fit window. The parameter rows are left as they are. Null
   *  when it was cancelled or failed. */
  readonly boxcar: (plan: { readonly width: number; readonly step: number; readonly direction: BoxcarDirectionChoice; readonly bonds?: readonly string[]; readonly free?: readonly string[]; readonly restarts?: number }) => Promise<BoxcarRun | null>;
  /** The Boxcar view's Correlation length: this range and width become the
   *  tab's, this step the view's own, and the view opens on the estimate (no
   *  refinement); the report then carries ξ. */
  readonly showCorrelationLength?: (plan: { readonly range: { readonly min: number; readonly max: number }; readonly width: number; readonly step: number; readonly method?: XiMethod }) => void;
  /** The two-phase ξ on this plan, read without changing the page: the fit on
   *  screen as the average model, the tab's local box of the last scan as the
   *  local one (pdfPage.twoPhaseXiOf). */
  readonly twoPhaseXi?: (plan: { readonly range: { readonly min: number; readonly max: number }; readonly width: number; readonly step: number }) => TwoPhaseXiView;
  /** Sample the Bayesian posterior of the free parameters (the Posterior tab's Sample / Continue). */
  readonly samplePosterior?: PosteriorSampler;
  /** The page's report of what is on screen (Export ▾ → Report): the engine's numbers, ready to render. */
  readonly reportInput?: () => ReportInput;
  readonly cancel: () => void;
  /** Parameters back to their starting values: these ids, or every one. */
  readonly reset: (ids?: readonly string[]) => void;
  /** The Subgroups view: its listing, its supercell, Activate and ✕ clear. */
  readonly subgroups?: PdfSubgroupsHandle;
}

/** One reflection as the single-crystal page compares it: observed and calculated F², σ, and (Fo² − Fc²)/σ. */
export interface SingleCrystalRow {
  readonly h: number;
  readonly k: number;
  readonly l: number;
  readonly foSq: number;
  readonly fcSq: number;
  readonly sigma: number;
  readonly deltaOverSigma: number;
  /** Under a weighting scheme, (Fo² − Fc²) in the scheme's esd √(σ² + (aP)² + bP), as SHELXL lists its most disagreeable reflections. */
  readonly deltaOverEsd?: number;
  /** The extinction factor y in Fc² (absent or 1 without extinction). */
  readonly extinction?: number;
  /** The batch (run, orientation) and wavelength it was measured at, when the file gives them. */
  readonly batch?: number;
  readonly wavelength?: number;
}

/** The single-crystal page as the Agent reads it — one render's state. */
export interface SingleCrystalLiveState {
  /** The structure as loaded (with the page's ADP model applied). */
  readonly structure: StructureModel;
  /** The structure with the current parameter values applied. */
  readonly refinedStructure: StructureModel;
  /** The reflections in the file (before the OMIT filter), with the probe's radiation. */
  readonly dataset: SingleCrystalDataset;
  /** Reflections in the file, before the filter. */
  readonly totalReflections: number;
  /** The satellites (indices that are not whole) left out while there is no magnetic model; 0 with one, or without any. */
  readonly satellitesLeftOut: number;
  /** The file's satellites as loaded (indices in the nuclear cell), in the fit or not: what the per-reflection tools say is in the data. */
  readonly satellitesInFile: readonly SingleCrystalReflection[];
  /** Merged under a magnetic model: the satellites kept as measured, with both counts; null when none. */
  readonly satellitesKept: string | null;
  /** Those reflections as Refine moments takes them: merged, when the page merges the equivalents, before the omissions and the resolution range. */
  readonly satellitesMomentSet: number;
  /** Under a magnetic model, each batch of satellites alone: the row that ties its scale to the first nuclear batch's, whether it refines, and the warning (one line, and why). */
  readonly satelliteBatchScales: readonly { readonly rowIds: readonly string[]; readonly free: boolean; readonly line: string; readonly details: string }[];
  /** Whether freeing these rows leaves the moment undetermined, where the rows tie it now (satelliteBatchScale.ts): the user's to approve. */
  readonly satelliteUnties: (ids: readonly string[]) => boolean;
  /** Of `satellitesMomentSet`, how many the magnetic page's Refine moments fits: the omissions and the resolution range leave out the rest. */
  readonly satellitesMomentFit: number;
  /** The measurement as loaded, every equivalent apart, without those: what the data reading reads when the fit runs on the merged set. */
  readonly measurement: readonly SingleCrystalReflection[];
  /** A SHELX .ins/.res loaded as the structure: what it instructs a refinement to do (TWIN, BASF, EXTI, WGHT, the hydrogens' U), in a few lines. */
  readonly structureFile?: readonly string[];
  /** The model inverted from the one loaded (invert_structure), in words; absent: the hand as loaded. */
  readonly inverted?: string;
  /** The model as loaded, while the page works on its inverse: the analysis (its stages, exceptions and notes) stays keyed by it. */
  readonly loadedAs?: { readonly name: string; readonly spaceGroup: { readonly hermannMauguin?: string; readonly number?: number } };
  readonly probe: "xray" | "neutron" | "neutron-tof";
  readonly parameters: readonly RefinementParameter[];
  readonly bindings: readonly ParameterBinding[];
  /** The last refinement's result; null before the first fit or after a model change. */
  readonly result: RefinementResult | null;
  readonly busy: boolean;
  /** SHELX agreement of the curves on screen: R1 (Fo² > 2σ), wR2 and GooF over every reflection fitted. */
  readonly agreement: { readonly r1: number; readonly wr2: number; readonly goof: number; readonly observed: number; readonly total: number };
  /** The Laue-class merge of the fitted reflections: R_int, R_σ, redundancy. */
  readonly merge: MergeStatistics;
  /** Observed and calculated per reflection fitted (the filter applied). */
  readonly rows: readonly SingleCrystalRow[];
  /** Every reflection in the file against the current model (with a magnetic model, the nuclear and magnetic intensity together), the ones the filter leaves out too. */
  readonly allRows: readonly SingleCrystalRow[];
  /** The SHELX-style OMIT filter: reflections beyond `cutoffSigma` left out while on (`excluded`: how many, the omitted ones apart). */
  readonly outlierFilter: { readonly on: boolean; readonly cutoffSigma: number; readonly excluded: number; readonly minExtinction?: number; /** What it cuts too much of, or null. */ readonly warning?: string; /** What the magnetic page's Refine moments fits, when this page leaves some of it out: how many, those the filter cuts here for their misfit, and the satellites left out here without a magnetic model. */ readonly moments?: { readonly fitted: number; readonly misfit: number; readonly satellites: number } };
  /** Single measurements left out by hand (SHELXL's OMIT h k l), whatever the filter. */
  readonly omitted: readonly OmittedMeasurement[];
  /** The hydrogens riding on their parents (none: every atom refines on its own). */
  readonly riding: readonly RidingRule[];
  /** SHELXL's weighting scheme (WGHT a b); null: w = 1/σ². */
  readonly weighting: ShelxWeighting | null;
  /** Twin laws beyond the first domain (SHELXL's TWIN); empty: untwinned. */
  readonly twinLaws: readonly TwinLaw[];
  /** Distance restraints (SHELXL's DFIX and SADI) the fit carries beside the data. */
  readonly distanceRestraints: readonly DistanceRestraint[];
  /** The resolution range fitted (SHELXL's SHEL), and how many measurements lie outside it. */
  readonly resolution: ResolutionRange & { readonly excluded: number };
  /** The extinction model the fit applies (SHELXL's EXTI unless switched). */
  readonly extinctionModel: ExtinctionModel;
  /** The ADP model as fitted: one B per site, the tensor, or both on different sites. */
  readonly adpModel: "isotropic" | "anisotropic" | "mixed";
  /** A magnetic model is applied (nuclear + magnetic refined together). */
  readonly magnetic: boolean;
  /** Reflections fitted (after the filter). */
  readonly observationCount: number;
  readonly source: string;
  readonly restraints: readonly LinearRestraint[];
}

/** What the single-crystal page lets the Agent do. Each call is the page's own handler. */
export interface SingleCrystalAgentPort {
  readonly technique: "singleCrystal";
  readonly state: () => SingleCrystalLiveState;
  /** Free or fix parameters by id (the parameter panel's check boxes). */
  readonly setFixed: (changes: readonly { readonly id: string; readonly fixed: boolean }[]) => void;
  /** The ADP model: every site's B iso, or the U tensor (seeded from the refined B). */
  readonly setAdpModel: (anisotropic: boolean) => void;
  /** The extinction model; its parameter restarts at 0. */
  readonly setExtinctionModel: (model: ExtinctionModel) => void;
  /** Riding hydrogens on (rules set from the structure as refined now) or off; resolves to a note on hydrogens left out, or null. */
  readonly setRiding: (on: boolean, options?: RidingOptions) => string | null;
  /** SHELXL's weighting scheme; null for w = 1/σ². */
  readonly setWeighting: (next: ShelxWeighting | null) => void;
  /** The twin laws (each brings its fraction row, free at 0.1); empty for an untwinned crystal. */
  readonly setTwinLaws: (laws: readonly TwinLaw[]) => void;
  /** Ties the user makes: rows held to a leader's value, a disorder's second occupancy to one minus the first; or released. */
  readonly setParameterTies: (update: EqualTieUpdate) => void;
  /** The distance restraints, replaced as a whole; the last fit is cleared. */
  readonly setDistanceRestraints: (next: readonly DistanceRestraint[]) => void;
  /** The model inverted through the origin (or back to the hand as loaded); resolves to what was done, in words. Throws for a centrosymmetric group. */
  readonly invertStructure: () => string;
  /** Fit the equivalents merged as SHELXL's MERG 2 (Friedel opposites apart in a non-centrosymmetric group), or every measurement; the omissions and the last fit are cleared. */
  readonly setMerged: (on: boolean) => void;
  /** The probe and the wavelength (constant wavelength only); the scale restarts from its best value, the last fit is cleared. */
  readonly setRadiation: (update: { readonly probe?: "xray" | "neutron" | "neutron-tof"; readonly wavelength?: number }) => void;
  /** The measurements left out by hand, replaced as a whole. */
  readonly setOmitted: (omitted: readonly OmittedMeasurement[]) => void;
  /** The resolution range fitted; null opens that end. */
  readonly setResolution: (update: { readonly dMin?: number | null; readonly dMax?: number | null }) => void;
  /** The OMIT filter: on/off and its cutoff in σ. */
  readonly setOutlierFilter: (update: { readonly on?: boolean; readonly cutoffSigma?: number; readonly minExtinction?: number | null }) => void;
  /** The Refine button. Resolves to why it did not finish, or null when it did. */
  readonly refine: () => Promise<string | null>;
  /** The Prefit / Escape-minimum button (multi-start). */
  readonly thorough: () => Promise<string | null>;
  /**
   * The Refine button's fit with these options, returned and never applied
   * (see PowderAgentPort). `cut.minExtinction`: on the data fitted less the
   * reflections whose extinction factor y (at the current model) is below it —
   * the extinction test without touching the page's filter.
   */
  readonly probe: (options: Partial<RefinementOptions>, cut?: { readonly minExtinction: number }) => Promise<RefinementResult>;
  /** The page's report of what is on screen (Export ▾ → Report): the engine's numbers, ready to render. */
  readonly reportInput?: () => ReportInput;
  readonly cancel: () => void;
  /** Parameters back to their starting values: these ids, or every one. */
  readonly reset: (ids?: readonly string[]) => void;
}

/** Any engine's port, told apart by `technique`. */
export type AgentPort = PowderAgentPort | PdfAgentPort | SingleCrystalAgentPort;

/** Any page's live state. */
export type LiveState = PowderLiveState | PdfLiveState | SingleCrystalLiveState;

/** The shell-owned ref an engine publishes its port into (null when unmounted or inactive). */
export type AgentPortRef = MutableRefObject<AgentPort | null>;

export type { InstrumentConstants } from "@/core/diffraction/instrument";

/**
 * A page's posterior sampler: `continue` resumes the last run's chain (the
 * same problem), else a fresh run starts at the current values; `steps` per
 * call. Resolves to the run, or to why it did not run or finish.
 */
export type PosteriorSampler = (options: { readonly continue: boolean; readonly steps: number }) => Promise<SampleResult | string>;
