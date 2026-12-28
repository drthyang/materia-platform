/**
 * Powder (Rietveld) refinement engine page — a peer of SingleCrystalWorkbench
 * and PdfWorkbench behind the WorkbenchEngine contract. Owns all powder view
 * state (fit range, display unit, plot mode, highlight, live refinement
 * preview), the powder exports, and both step pages (setup & refinement ·
 * magnetic symmetry analysis); the fits it runs are the page's own
 * (powderPage.ts: powderFit, thoroughFit, posteriorRun).
 *
 * The page itself (session, instrument, last result) lives in the app shell
 * and is passed down with its setter; the engine's controls change it through
 * the page's functions (powderPage.ts: `changed`, `withFit` and the with*
 * controls), which clear the result when a change makes it out of date.
 *
 * Per the WorkbenchEngine boundary (see workbenchEngine.ts), the quality panel
 * and every agreement factor here are the powder community's own: Rwp over the
 * profile, GoF = wR/R_exp (Toby 2006) — nothing is shared with the
 * single-crystal engine's R1/wR2/GooF.
 */

import { bundleSpeciesNotes, cifSpeciesNote, cifSymbols } from "@/core/export/species";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { downloadText, downloadBlob } from "@/app/download";
import { guardExport, runExport } from "@/app/exportGuard";
import type { HistoryBinding } from "@/app/historyBinding";
import { sameKey, sayNotKept, useStillHere, type NoticeSetter } from "@/app/lateFit";
import { refinementBundle, type RefinementBundleOptions } from "@/core/export/bundle";
import { zipStore } from "@/core/export/zip";
import type { StructureModel } from "@/core/crystal/types";
import type { PowderPattern, PowderXUnit } from "@/core/diffraction/types";
import type { DetectedFormat, DetectionSource } from "@/parsers/detectFormat";
import type { LinearRestraint, RefinementOptions, RefinementParameter, RefinementResult, ParameterBinding } from "@/core/refinement/types";
import { cellVolume } from "@/core/crystal/unitCell";
import { notRawCounts, type PowderProfile } from "@/core/workflow/powder";
import { magneticComponentCurve } from "@/core/workflow/magneticPowder";
import { pageInstrument } from "@/core/workflow/backgroundDefaults";
import { type EqualTieUpdate, fittedEsds, esdsForDerived, shownEsds, withEsds } from "@/core/refinement/constraints";
import type { BackgroundType } from "@/core/diffraction/background";
import { extractSizeStrain } from "@/core/diffraction/microstructure";
import { PEAK_CORRECTION_IDS, type CorrectionsUpdate, type SiteTies, type MustrainModel, type SampleCorrections, type PeakCorrectionId } from "@/app/powderSpec";
import { sharedSites, siteGroups, siteSumRangeWarnings } from "@/core/workflow/structureRefinement";
import { SiteTotals } from "@/app/ui/SiteTotals";
import { powderPatternCsv } from "@/core/export/exporters";
import { powderPlotFile } from "@/app/plotDataPage";
import { powderWorkspaceFrom, type PowderViewState } from "@/app/projectIo";
import { structureToCif, magneticStructureToMcif, type CifRefinementMeta } from "@/core/export/cif";
import { motifChoice } from "@/app/forMotif";
import { momentModelPropagation } from "@/core/magnetic/momentModel";
import { savedKOffModel } from "@/core/magnetic/refinableK";
import { reportHtml, type ReportInput } from "@/core/export/report";
import { powderReportInput, reportFileName, type MagneticExploration } from "@/app/reportInputs";
import { powderJudgment } from "@/app/reportJudgment";
import { isMagneticModelParameterKind, isMomentParameterKind } from "@/core/refinement/types";
import type { ComputeClient } from "@/workers/computeClient";
import { CANCELLED } from "@/workers/computeClient";
import { gpuServesPowderPattern } from "@/workers/gpuScope";
import { runLock } from "@/app/ui/runLock";
import type { PowderProgress } from "@/workers/runPowder";
import { formatWt, fractionsOf } from "@/core/diagnostics/phaseFractions";
import { PosteriorPanel } from "@/app/ui/PosteriorPanel";
import type { SampleOptions, SampleResult } from "@/core/refinement/bayes/sampler";
import { KSearchPanel, type MagneticPatternView } from "@/components/KSearchPanel";
import { MOMENT_ROUNDS_STEP } from "@/app/magneticStep";
import { momentsOnlyEsdOptions, reRefinedRows } from "@/core/magnetic/momentsFit";
import type { DemoEntry, DemoId } from "@/app/demos";
import { useOnChange } from "@/app/useOnChange";
import { powderReflectionObsCalc, type ReflectionObsCalc } from "@/core/workflow/obsCalc";
import { PowderValidationView } from "@/app/ui/PowderValidation";
import type { EvidenceSection, ValidationAction } from "@/app/ui/fitCauses";
import { parametersChangedSince } from "@/core/diagnostics/validationChecks";
import type { JudgedPage } from "@/app/powderJudgment";
import type { PowderLiveState } from "@/agent/port";
import { stagesCovered, stagesOnPath } from "@/agent/method";
import type { ProjectHistory } from "@/core/project/history";
import type { MagneticModel } from "@/core/magnetic/types";
import {
  tofCalibrationOf,
  availableDisplayUnits,
  convertAxisArray,
  convertAxisValue,
  convertInterval,
  axisLabel,
  axisShortLabel,
  type AxisContext,
  type DisplayUnit,
} from "@/visualization/axisUnits";
import {
  nuclearPhaseTicks,
  magneticPhaseTicks,
  PHASE_COLORS,
  MAGNETIC_COLOR,
  type PhaseTicks,
} from "@/visualization/reflectionTicks";
import { SummaryCards, type SummaryCardData } from "@/app/ui/SummaryCards";
import { InfoBadge } from "@/app/ui/InfoBadge";
import { WeightsSwitch } from "@/app/ui/WeightsSwitch";
import { WorkbenchPlot, type FitRangeSelection } from "@/app/ui/WorkbenchPlot";
import { CanLinesSection, CanLinesToggle, CanScaleRow, useCanLines } from "@/app/ui/CanLines";
import { observedOnlyCurves, pageReflectionLimit, reflectionLimitSentence } from "@/app/reflectionLimit";
import { ParameterPanel } from "@/app/ui/ParameterPanel";
import { fileProfileCardNote, tofNegativeGammaNote, tofWidthCardNote, prmWarningLine } from "@/app/tofWidthNote";
import { calNumber } from "@/app/calibrationText";
import { MICROSTRAIN_TITLE_CW, MICROSTRAIN_TITLE_TOF } from "@/app/microstructureText";
import { pageLeftOut, scoredWindow, shortDNote, shortDReading, tickDRanges } from "@/app/shortD";
import { defaultInstrumentInUse, defaultInstrumentOffer, defaultOfferDetail, defaultOfferLabel, defaultUncovered, instrumentCardChip } from "@/app/defaultInstruments";
import { tofAbscissaeOf } from "@/parsers/tofBins";
import { bankAdvice, currentDataBank, currentInstrumentBank, dataBankOptions, dataBankRef, dataBanksOf, instrumentBankOptions, instrumentFileOf, prmInstrumentBank, unreadBanksNote, unusedNote, type BankOption } from "@/app/bankChoice";
import { agentInstrumentNotes, bankCoverage, bundleInstrumentNote, holdNote, overrideLabel, startingPointWarning } from "@/app/bankFollow";
import { savedInstrumentRejected } from "@/app/savedInstrument";
import type { InstrumentNote } from "@/app/ui/PowderValidation";
import { color as theme, card as themeCard, uppercaseLabel as themeLabel, mono as themeMono, fz, toolbarBtn, resetRangeBtn, space, cardHeadRow, cardHeadLead, cardHeadLabel, plotToolbar } from "@/app/theme";
import { SegmentedToggle } from "@/app/ui/SegmentedToggle";
import { curveSigma, excludedPointMask, selectPoints } from "@/core/refinement/pointSelection";
import { offsetNote } from "@/core/diagnostics/powderValidation";
import { secondLine, type InstrumentConstants, type InstrumentParameters } from "@/core/diffraction/instrument";
import { type Session, SYNTHETIC_SOURCE, EMPTY_SOURCE } from "@/app/powderSession";
import {
  BACKGROUND_TERMS, backgroundTermsEntry, withHeldModelK, curvesGoodnessOfFit, extentOf, pageAgreement, hasTensorAdp, magneticApplied as magneticAppliedOn, magneticProfileOf, momentRowsFree as momentRowsFreeOn, observationsIn, posteriorRun, powderFit as powderFitOn,
  liveMagneticOf, powderMomentEntries, powderPageCurves, refinedPhasesOf, restraintRequest, thoroughFit, weightedR as weightedROf, withAnisotropicAdp, withAntisitePair, withBackgroundTerms,
  withBackgroundType, withCalculatedWeights, withCorrections, withMagneticModelRows, withMagneticPreview, withMomentRoundRows, withMustrain, withPageParameterTies, withReset, withSiteTies, withSiteTotal, withParameter, pageAxis, powderMomentFit, residualPeaksOf, magneticModelSummary,
  changed, snapshotHolds, specInstrumentOf, withFit, withFixed, withZeroAdpApplied, withZeroAdpPruned, withZeroAdpReleased, zeroAdpOf, type FittedMoments, type PowderPage, type PowderPageModel,
} from "@/app/powderPage";
import { zeroAdpStepLabel, type ZeroAdpChoice, type ZeroAdpFix, type ZeroAdpProposal } from "@/core/diagnostics/zeroAdp";
import { ZeroAdpNotice } from "@/app/ui/ZeroAdpNotice";
import type { EngineExportsRef } from "@/app/workbenchEngine";
import type { AgentLink } from "@/agent/link";
import type { MagneticAgentHandle } from "@/agent/magneticPort";

// Lazy so three.js (~550 kB) only loads when the user opens the 3D view.
const StructureView = lazy(() => import("@/app/ui/StructureView").then((m) => ({ default: m.StructureView })));
// Type-only — erased at build, so it does not pull the viewer out of its chunk.
import type { StructureExport } from "@/app/ui/StructureView";

const UNIT_LABEL: Record<string, string> = { twoTheta: "2θ", q: "Q (Å⁻¹)", dSpacing: "d (Å)", tof: "TOF (µs)" };
/** How the x-unit was decided, for the Data card. The wording is the evidence,
 *  not the resolver's internal name: what the user would check next if the unit
 *  looked wrong. */
const DETECTION_LABEL: Record<DetectionSource, string> = {
  override: "set by you",
  header: "from the file header",
  instrument: "from the instrument file",
  filename: "from the file name",
  heuristic: "guessed from the value range",
};

export interface PowderWorkbenchProps {
  /** The powder page (powderPage.ts): the session, the instrument and the last fit's result, which the shell holds. */
  page: PowderPage;
  setPage: Dispatch<SetStateAction<PowderPage>>;
  /** The user has loaded their own primary CIF (Structure card offers "Add CIF…"). */
  ownStructure: boolean;
  /** Shared compute worker — refinement runs off the main thread. */
  client: ComputeClient;
  /** False while the single-crystal engine is on screen: this engine stays
   *  mounted (all state survives mode switches) but hides its pages. */
  active: boolean;
  /** Active workflow step (0 = refinement, 1 = magnetic symmetry analysis). */
  step: number;
  onStep: (i: number) => void;
  setMessage: (text: string) => void;
  /** Show a line in the shell's notice bar: something the person must see (an export that stopped). The page's own text, not the Agent's. */
  onNotice?: NoticeSetter;
  /** Shell-owned ref this engine publishes its header exports into. */
  exportsRef: EngineExportsRef;
  onLoadData: (file: File) => void;
  onLoadCif: (file: File) => void;
  /** Another structure file in place of the loaded one, as one History step (the Structure card's "Replace CIF…"). */
  onReplaceCif?: (file: File) => void;
  onAddPhase: (file: File) => void;
  /** Add a further phase from a structure in hand (the Agent's add_known_phase). */
  onAddStructure?: (structure: StructureModel) => void;
  onRemovePhase: (id: string) => void;
  onClearStructures: () => void;
  /** How the loaded powder file was classified (null when the reader knew its
   *  own format, or nothing was auto-detected). Shown on the Data card. */
  detection?: DetectedFormat | null;
  /** Re-read the loaded file under an explicit x-unit. Absent when the file's
   *  text is no longer held (a demo, or a restored project). */
  onOverrideXUnit?: (unit: PowderXUnit) => void;
  onLoadInstrument: (file: File) => void;
  /** Read another bank of the loaded multi-bank data file (the Data card's chooser). */
  onDataBank?: (bank: number) => void;
  /** Apply another bank of the loaded multi-bank instrument file (the Instrument card's chooser). */
  onInstrumentBank?: (bank: number) => void;
  /** Load a default instrument file shipped with the app, by its id (the Instrument card's offer; app/defaultInstruments.ts). */
  onUseDefaultInstrument?: (id: string) => void;
  /** Take the held instrument bank's parameters as a starting point for a data bank the file has no bank for (app/bankFollow.ts). */
  onStartingPoint?: (bank: number) => void;
  /** The instrument just switched bank with the data (app/bankFollow.ts): the line and the rows to mark, until the next action. */
  bankFollow?: { readonly note: string; readonly rows: ReadonlySet<string> } | null;
  /** The data bank just switched with the refinement values kept (app/bankKeep.ts): the Data card's line, until the next action. */
  bankKept?: string | null;
  /** Set an X-ray instrument's polarization and Kα₂ ratio (the shell owns the instrument). */
  onInstrumentConstants?: (update: InstrumentConstants) => void;
  /** Load a bundled demo (from the empty-state prompt). */
  onLoadDemo?: (kind: DemoId) => void;
  /** The demos on offer — the shell filters out local-data ones it cannot serve. */
  demos?: readonly DemoEntry[];
  /** Open a saved project (from the empty-state prompt). */
  onOpenProject?: (file: File) => void;
  /** Engine-private view state to restore after a project open. The shell
   *  restores the session itself; this is applied once per `token`, after the
   *  pattern-change resets have run, so the restored window and unit win. */
  viewRestore?: PowderViewState & { readonly token: number };
  /** The shell's GPU-acceleration preference (the header's GPU chip). When off,
   *  the fit never requests the WebGPU |F|² kernel and stays on the exact f64
   *  CPU path. Default true — the kernel applies to the flat single-phase
   *  nuclear fit only, and the client falls back to the CPU pool otherwise. */
  useGpu?: boolean;
  /** The shell's step history: recorded at this page's refinements and model changes. */
  stepHistory?: HistoryBinding;
  /** Where this engine publishes its Agent port (agent/port.ts) while active. */
  agentLink?: AgentLink;
}

/** What a fit is given, by identity (lateFit.ts). */
const fitKeyOf = (s: Session): readonly unknown[] => [s.structure, s.extraPhases, s.pattern, s.powderBindings, s.powderProfile, s.magnetic];

/** Ensemble steps per posterior run or continue (each one proposal per walker). */
const SAMPLE_STEPS = 400;

/** No occupancy restraints: one array, so the Validation view's readings of the page are not recomputed every render. */
const NO_RESTRAINTS: readonly LinearRestraint[] = [];

export function PowderWorkbench({
  page, setPage, ownStructure,
  client, active, step, onStep, setMessage, onNotice, exportsRef,
  onLoadData, onLoadCif, onReplaceCif, onAddPhase, onAddStructure, onRemovePhase, onClearStructures, detection, onOverrideXUnit,
  onLoadInstrument, onDataBank, onInstrumentBank, onUseDefaultInstrument, onStartingPoint, bankFollow = null, bankKept = null, onInstrumentConstants, onLoadDemo, demos = [],
  onOpenProject, viewRestore, useGpu = true,
  stepHistory, agentLink,
}: PowderWorkbenchProps): JSX.Element {
  const { session, result: powderResult, instrument, instrumentLoaded } = page;
  /** An edit of rows (a value, a free state): the last fit's result stays on the page. */
  const editRows = (f: (s: Session) => Session): void => setPage((p) => ({ ...p, session: f(p.session) }));
  /** A change of the model or a setting, the rows built with the page's instrument: the last fit's result goes (powderPage.ts, changed). */
  const change = (f: (s: Session, instrument: InstrumentParameters) => Session): void => setPage((p) => changed(p, f(p.session, specInstrumentOf(p))));
  const [busy, setBusy] = useState(false);
  // Incremented by the toolbar "⊡ Fit range" button; the plot zooms onto the
  // active fit window when it changes.
  const [focusFitToken, setFocusFitToken] = useState(0);
  // Bumped by a worst-peak "view →" in the Validation view to zoom the pattern
  // onto the highlighted reflection's peak.
  const [focusPeakToken, setFocusPeakToken] = useState(0);
  // "Open this spot" from the Validation view's residual strip (display-unit x).
  const [focusPoint, setFocusPoint] = useState<{ x: number; token: number } | null>(null);
  // The Validation view's "Open …" on a cause: the parameter group to bring into view (nothing is freed).
  const [revealGroup, setRevealGroup] = useState<{ group: string; token: number } | null>(null);
  // The Validation view's evidence sections the user opened, kept across a switch of view.
  const [validationOpen, setValidationOpen] = useState<ReadonlySet<EvidenceSection>>(new Set());
  // Optional refinement window; null = fit the full pattern. Reset when the
  // observed pattern changes (see effect below).
  const [fitRange, setFitRange] = useState<FitRangeSelection | null>(null);
  // Display-only x-axis unit; null = the pattern's native unit. Reset on load.
  const [displayUnit, setDisplayUnit] = useState<DisplayUnit | null>(null);
  const [plotMode, setPlotMode] = useState<"curves" | "structure" | "validation" | "posterior">("curves");
  // Bayesian posterior sampling state: the last run's result plus a rerun
  // closure capturing the EXACT request it sampled — Continue must re-pose the
  // identical problem or the chain's resume token would silently target a
  // different posterior.
  const [sample, setSample] = useState<{
    result: SampleResult;
    rerun: (options: SampleOptions) => Promise<SampleResult>;
  } | null>(null);
  const [sampleBusy, setSampleBusy] = useState(false);
  const [sampleProgress, setSampleProgress] = useState<{ step: number; total: number } | null>(null);
  // Refinement and sampling never run together (runLock.ts).
  const lock = runLock({ refining: busy, sampling: sampleBusy });
  // The running posterior's Stop (stopSample); null while none runs.
  const sampleStop = useRef<AbortController | null>(null);
  // A sampler still running when the page unmounts stops with it.
  useEffect(() => () => sampleStop.current?.abort(), []);
  // Reflection clicked in the F_obs/F_calc plot, spotlighted in the pattern
  // plot; null = nothing highlighted.
  const [highlight, setHighlight] = useState<{ hkl: string; kind: "nuclear" | "magnetic"; phaseId?: string } | null>(null);
  // Residual peaks the Agent found (find_unexplained_peaks), marked on the
  // plot until the user clears them or the next refinement changes the residual.
  const [agentPeaks, setAgentPeaks] = useState<readonly { d: number; height: number; near?: string }[] | null>(null);
  useEffect(() => setAgentPeaks(null), [powderResult]);
  // Which phase the 3D model shows (0 = primary structure, 1.. = extra phases).
  const [viewPhaseIdx, setViewPhaseIdx] = useState(0);

  // Live per-cycle refinement preview: the worker streams the calculated curve
  // each accepted cycle. We hold the latest in a ref and flush to a render tick
  // at most every ~60 ms so fast cycles don't thrash the plot — the curve
  // animates toward convergence without flicker. (A time throttle rather than
  // requestAnimationFrame, which doesn't fire in a backgrounded/headless tab.)
  const stillHere = useStillHere([active, ...fitKeyOf(session)]);
  /** The fit on the page, unless a file queued before it (and not rendered yet, so `stillHere` cannot see it) has changed what it is given. */
  const land = (result: RefinementResult): void => setPage((p) => (sameKey(fitKeyOf(p.session), fitKeyOf(session)) ? withFit(p, result) : p));
  const livePreview = useRef<{ yCalc: number[]; rWeighted: number; stillHere: () => boolean } | null>(null);
  const lastFlush = useRef(0);
  const [liveTick, setLiveTick] = useState(0);
  const onPowderProgress = (yCalc: number[], rWeighted: number): void => {
    livePreview.current = { yCalc, rWeighted, stillHere };
    const now = performance.now();
    if (now - lastFlush.current < 60) return;
    lastFlush.current = now;
    setLiveTick((t) => t + 1);
  };

  const { structure, pattern, powderParams, powderSource } = session;
  // A NEW structure (CIF load, demo switch) remounts the magnetic page so its
  // exploration state — k, framework, group pick, amplitude edits — starts
  // clean for the new material instead of carrying over (a k = ½ chosen for
  // one compound is meaningless for the next, and would enumerate the wrong
  // lattice). Keyed on a counter rather than the structure id, which is often
  // the same string ("loaded") from one CIF to the next.
  const [structureGeneration, setStructureGeneration] = useState(0);
  useOnChange(structure, () => setStructureGeneration((g) => g + 1));
  // Clean, data-less start: the workbench renders its chrome (the Structure/Data/
  // Instrument cards + Load buttons) with an empty-state where the plot goes.
  const hasContent = powderSource !== EMPTY_SOURCE;
  // A data bank the instrument file has no bank for (app/bankFollow.ts): Refine is held with the reason, until the
  // user loads that bank's file or takes the held bank's parameters as a starting point, which then stands as a warning.
  const instCoverage = useMemo(
    () => (hasContent ? bankCoverage(session, instrument, instrumentLoaded) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the two files are what it reads of the session
    [hasContent, session.rawData, session.rawInstrument, instrument, instrumentLoaded],
  );
  // A reopened project whose saved instrument values its file does not give today (app/savedInstrument.ts): every fit is
  // held with the reason until the user loads the instrument file again. Nothing is read again or changed for them.
  const instRejected = useMemo(
    () => (hasContent ? savedInstrumentRejected(session.rawInstrument, instrument, instrumentLoaded) : null),
    [hasContent, session.rawInstrument, instrument, instrumentLoaded],
  );
  const instHold = instCoverage && !instCoverage.startingPoint && !instRejected ? holdNote(instCoverage.uncovered) : null;
  // The override's chooser: the bank the user picked for this data bank, else the closest by difC.
  const [startPick, setStartPick] = useState<{ readonly dataBank: number; readonly bank: number } | null>(null);
  const startBank = !instHold || !instCoverage ? null
    : startPick && startPick.dataBank === instCoverage.uncovered.dataBank && instHold.banks.some((b) => b.bank === startPick.bank) ? startPick.bank
      : instHold.closest?.bank ?? null;
  const instStartingPoint = instCoverage?.startingPoint ? startingPointWarning(instCoverage.uncovered) : null;
  const rawDataText = session.rawData?.text;
  // The banks as the page reads the file (its reading of TOF abscissae), so the chooser's point counts and spans are the page's.
  const rawDataReading = tofAbscissaeOf(session.rawData);
  const dataBanks = useMemo(() => dataBanksOf(rawDataText, rawDataReading), [rawDataText, rawDataReading]);
  const dataBankChoices = useMemo(() => dataBankOptions(dataBanks), [dataBanks]);
  const dataBank = currentDataBank(dataBanks, session.rawData);
  // A reflection list past the engine's limit (app/reflectionLimit.ts: another bank's calibration on short-TOF
  // data, a large cell): the plot and the Validation view say so in one sentence, and Refine is held with it.
  // The lists are the ones the curves read, over the same window, so nothing below calculates past the limit.
  const reflectionOver = useMemo(
    () => (hasContent ? pageReflectionLimit(session, fitRange) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the window's ends stand for fitRange
    [hasContent, session, fitRange?.min, fitRange?.max],
  );
  // The residual peaks are read off the whole pattern's curves, kept inside the window (powderPage.ts residualPeaksOf).
  const wholeOver = useMemo(
    () => (!hasContent ? null : fitRange ? pageReflectionLimit(session, null) : reflectionOver),
    [hasContent, session, fitRange, reflectionOver],
  );
  const limitLine = reflectionOver
    ? reflectionLimitSentence(reflectionOver, { dataBank: dataBankChoices && dataBank ? dataBank.bankNumber : null, uncovered: !!instCoverage })
    : null;
  /** Why Refine (and the posterior, the moments fit) cannot run now, or null. */
  const heldLine = limitLine ?? instRejected?.line ?? instHold?.line ?? null;
  // Data loaded before a structure: the placeholder model (no atoms).
  const noStructure = session.structure.sites.length === 0;
  // The view state a History step records (projectWorkspace, below). The
  // resets and the restore below write it at once, so a step recorded in the
  // commit where the pattern and a restored window land together (a bank
  // switch to a bank whose window the file stores) holds that window, not
  // the one the state still had.
  // Manually added residual peaks (below).
  const [manualPeakD, setManualPeakD] = useState<number[]>([]);
  const stepView = useRef<{ fitRange: FitRangeSelection | null; displayUnit: DisplayUnit | null; manualPeakD: readonly number[] }>({ fitRange: null, displayUnit: null, manualPeakD: [] });
  useEffect(() => {
    stepView.current = { fitRange, displayUnit, manualPeakD };
  });
  // A freshly-loaded pattern is a new object; drop the window and axis choice.
  useEffect(() => {
    setFitRange(null);
    setDisplayUnit(null);
    stepView.current = { ...stepView.current, fitRange: null, displayUnit: null };
  }, [pattern]);
  // A new problem (structure/data/phases/magnetic model) invalidates a sampled
  // posterior: its free-parameter ids and resume token belong to the old one.
  useEffect(() => {
    setSample(null);
  }, [structure, pattern, session.extraPhases, session.magnetic]);
  const powderIsTof = pattern.xUnit === "tof";
  // A TOF pattern refines only when a back-to-back-exponential profile was built
  // (i.e. a TOF calibration was available). A GSAS overlay or an uncalibrated TOF
  // pattern keeps the shape at "gaussian" and stays view-only.
  const tofViewOnly = powderIsTof && session.powderProfile.shape !== "tof";
  const pBindings = session.powderBindings;
  // The occupancy restraints the site ties ask for, with every nuclear refinement
  // (the magnetic path takes none).
  const restraintReq = useMemo(() => restraintRequest(session), [session]);
  // A magnetic model on the session is part of the CALCULATED pattern, whether or
  // not its moments are refinable — the plot below draws nuclear + magnetic, so
  // every fit path has to score against that same model or the wR it reports
  // would belong to a model nobody is looking at. With moment rows this is the
  // nuclear + magnetic co-refinement; without them ("Show on refinement pattern"
  // applies a model but no rows) the moments are held and the nuclear set refines
  // against nuclear + magnetic.
  const magneticApplied = magneticAppliedOn(session);
  // The applied magnetic model at the CURRENT row values — moments and k. The
  // session model changes only after a refinement, so a Reset or a typed value
  // would otherwise leave the satellite ticks, 3D arrows and mCIF at the last
  // refined k while the calculated curve already moved. Re-applying onto the
  // refined model is idempotent (moment modes and k rows are absolute).
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the model, its rows and their values are what it reads
  const liveMagnetic = useMemo(() => liveMagneticOf(session), [session.magnetic, powderParams, pBindings]);
  // A project saved before k was held, its k row off the model's fraction: said in the Propagation vector group, with one click to restore it.
  const savedKOff = useMemo(() => savedKOffModel(session.magnetic ?? null, powderParams, pBindings), [session.magnetic, powderParams, pBindings]);
  /** Moment rows are present, i.e. the moments themselves are being refined. */
  const momentRowsFree = (): boolean => momentRowsFreeOn(session);

  // Every phase's structure with the CURRENT parameter values applied (lattice,
  // positions, occupancies, ADPs) — the refined cell each phase's Bragg ticks,
  // 3D view, and magnetic analysis should track. In multi-phase mode each phase's
  // structural bindings are routed by `targetId` (as `multiPhaseCurves` does);
  // applying the whole set to one structure would cross-apply the phases' cells.
  // Keyed on the parameter values, not the rows: freeing or fixing a parameter
  // leaves the refined structure (and what depends on it, such as the magnetic
  // step's ranked groups) as it was.
  const paramValuesKey = powderParams.map((p) => `${p.id}=${p.value}`).join(";");
  const refinedPhases = useMemo(
    () => refinedPhasesOf(session),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the values key stands for powderParams
    [structure, session.extraPhases, paramValuesKey, pBindings],
  );
  const refinedStructure = refinedPhases[0]!;
  // The B-at-0 rule: proposals for the B's the fit on the page left on their bound, and the fixes in force.
  const zeroAdp = useMemo(() => zeroAdpOf({ session, result: powderResult }), [session, powderResult]);

  // The profile shape the magnetic component is synthesized with (the
  // background basis is the nuclear curve's business).
  const magneticProfile = useMemo(
    () => magneticProfileOf(session),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the shape and eta are all it reads
    [session.powderProfile.shape, session.powderProfile.eta],
  );
  const phaseList = useMemo(() => session.extraPhases.map((s) => ({ structure: s, id: s.id })), [session.extraPhases]);

  // NUCLEAR curves — every phase's profile, no magnetic term. The magnetic
  // page draws its candidate on top of these (nuclear + candidate), so an
  // already-applied model must not be baked in here.
  // What the page plots and scores (powderPage.ts): the NUCLEAR curves (every
  // phase's profile, no magnetic term: the magnetic page draws its candidate on
  // top of these), and those plus the APPLIED magnetic model's contribution.
  // The reflection lists follow the fit window, as the fit's do (core/workflow/powder.ts reflectionRange).
  const pageCurves = useMemo(
    () => (reflectionOver ? observedOnlyCurves(session.pattern) : powderPageCurves(session, fitRange)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the window's ends stand for fitRange
    [reflectionOver, session, fitRange?.min, fitRange?.max],
  );
  const nuclearCurves = pageCurves.nuclear;

  // The MAGNETIC contribution of a model (satellites at G ± k, or the k = 0
  // intensity on the nuclear peaks) with the nuclear model at its current
  // values. `magneticComponentCurve` routes bindings per phase so impurity
  // cells never graft onto the primary, and re-applies the nuclear values onto
  // the base structure. Moment rows of a previously applied model are dropped:
  // the model passed in carries its own moments.
  const magneticComponentFor = useCallback(
    (magnetic: MagneticModel): number[] =>
      magneticComponentCurve(
        structure, magnetic, pattern,
        powderParams.filter((p) => !isMagneticModelParameterKind(p.kind)),
        pBindings.filter((b) => !isMagneticModelParameterKind(b.kind)),
        magneticProfile, phaseList,
      ),
    [structure, pattern, powderParams, pBindings, magneticProfile, phaseList],
  );

  const curves = pageCurves.curves;
  // Full pattern extent; the plot handles default to this until the user drags.
  const weightsRefused = useMemo(() => notRawCounts(pattern), [pattern]);
  const patternExtent = useMemo<FitRangeSelection>(() => extentOf(curves.x), [curves.x]);
  const effectiveFitRange = fitRange ?? patternExtent;
  const fitRangeActive =
    fitRange !== null && (fitRange.min > patternExtent.min || fitRange.max < patternExtent.max);

  // Display-axis unit conversion (view only — data/refinement stay native).
  // The refined zero (none when the model has no zero row: the instrument's own then stands): d read off the data is d with the zero taken out.
  const zeroShift = powderParams.find((p) => p.kind === "zeroShift")?.value;
  // The refined TOF calibration too: a d read off the plot sits where the refinement puts the reflections.
  const { difC, difA, difB } = tofCalibrationOf(powderParams);
  const axisCtx = useMemo(
    () => pageAxis(session, instrumentLoaded ? instrument : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- of the session it reads the pattern, the zero and the TOF constants
    [pattern, instrument, instrumentLoaded, zeroShift, difC, difA, difB],
  );

  // A disordered site (≥2 atoms sharing a position) enables the tie controls.
  const hasSharedSite = useMemo(
    () => siteGroups(structure.sites, true).some((g) => g.members.length > 1),
    [structure],
  );
  // Every phase's shared sites, for their totals (one per site key), and a last occupancy gone outside [0, 1].
  const sharedSiteList = useMemo(() => {
    const seen = new Set<string>();
    return [session.structure, ...session.extraPhases].flatMap((ph) => sharedSites(ph.sites)).filter((site) => !seen.has(site.key) && (seen.add(site.key), true));
  }, [session.structure, session.extraPhases]);
  const occupancyWarnings = useMemo(() => siteSumRangeWarnings(powderParams), [powderParams]);
  const displayUnits = useMemo(() => availableDisplayUnits(axisCtx), [axisCtx]);
  const effectiveUnit: DisplayUnit = displayUnit ?? pattern.xUnit;
  const displayCurves = useMemo(
    () => (effectiveUnit === pattern.xUnit ? curves : { ...curves, x: convertAxisArray(curves.x, pattern.xUnit, effectiveUnit, axisCtx) }),
    [curves, effectiveUnit, pattern.xUnit, axisCtx],
  );
  const displayNuclearCurves = useMemo(
    () => (effectiveUnit === pattern.xUnit ? nuclearCurves : { ...nuclearCurves, x: convertAxisArray(nuclearCurves.x, pattern.xUnit, effectiveUnit, axisCtx) }),
    [nuclearCurves, effectiveUnit, pattern.xUnit, axisCtx],
  );
  // During a refinement, overlay the live per-cycle calculated curve (streamed
  // from the worker) onto the plot so it animates toward convergence.
  const plotCurves = useMemo(() => {
    const lp = livePreview.current;
    if (!busy || !lp?.stillHere() || lp.yCalc.length !== displayCurves.yObs.length) return displayCurves;
    return { ...displayCurves, yCalc: lp.yCalc, diff: displayCurves.yObs.map((o, i) => o - (lp.yCalc[i] ?? 0)) };
    // `liveTick` is deliberately not read in the body, so the rule calls it
    // unnecessary. It is not: the live curve lives in a ref the worker
    // mutates between renders, and the throttled tick is the only thing that
    // makes this memo re-read it. Dropping it freezes the plot mid-refinement.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- tick-gated ref read
  }, [displayCurves, busy, liveTick]);
  const displayXLabel = axisLabel(effectiveUnit);
  // The plot keeps its zoom until the dataset or the x unit changes — not when a
  // refinement moves a converted axis (a refined zero or difC in a d display).
  const plotViewKey = useMemo(() => ({ pattern, unit: effectiveUnit }), [pattern, effectiveUnit]);
  // For the Validation view: native x → display x, every point's d-spacing
  // (when the axis converts), and the points the fit uses — the same selection
  // as `weightedR` below (masked plateau, TOF calc > 0, the fit range).
  const toDisplayX = useCallback(
    (xv: number): number => (effectiveUnit === pattern.xUnit ? xv : convertAxisValue(xv, pattern.xUnit, effectiveUnit, axisCtx)),
    [effectiveUnit, pattern.xUnit, axisCtx],
  );
  // The Agent's unexplained peaks on the plot's axis (strongest first, as found).
  const agentPeakMarks = useMemo(
    () => (agentPeaks ?? [])
      .map((p) => ({ x: convertAxisValue(p.d, "dSpacing", effectiveUnit, axisCtx), d: p.d, ...(p.near ? { near: p.near } : {}) }))
      .filter((p) => Number.isFinite(p.x)),
    [agentPeaks, effectiveUnit, axisCtx],
  );
  const curvesD = useMemo(
    () => (!displayUnits.includes("dSpacing") ? undefined : pattern.xUnit === "dSpacing" ? curves.x : convertAxisArray(curves.x, pattern.xUnit, "dSpacing", axisCtx)),
    [curves.x, pattern.xUnit, axisCtx, displayUnits],
  );
  const validationInclude = useMemo(() => {
    const excluded = excludedPointMask(curves.yObs, pattern.points);
    // The window the list reaches (app/shortD.ts), as wR counts it.
    const scored = scoredWindow(session, fitRangeActive ? fitRange : null);
    return curves.x.map((xv, i) =>
      !excluded[i] &&
      !(powderIsTof && (curves.yCalc[i] ?? 0) <= 0) &&
      !(scored && (xv < scored.min || xv > scored.max)));
  }, [curves, pattern, powderIsTof, fitRangeActive, fitRange, session]);
  // Fit-range handles live in display space; convert to/from the native window.
  const displayFitRange = useMemo(
    () => convertInterval(effectiveFitRange, pattern.xUnit, effectiveUnit, axisCtx),
    [effectiveFitRange, pattern.xUnit, effectiveUnit, axisCtx],
  );
  const setFitRangeFromDisplay = useCallback(
    (r: FitRangeSelection): void => setFitRange(convertInterval(r, effectiveUnit, pattern.xUnit, axisCtx)),
    [effectiveUnit, pattern.xUnit, axisCtx],
  );

  // Bragg reflection ticks (in the current display unit). Nuclear phase always;
  // a magnetic row appears when the session carries a magnetic model. The d-range
  // is floored so very-high-Q (tiny-d) reflections don't explode the tick count.
  // Each row over the range its reflections are calculated (app/shortD.ts tickDRanges): the nuclear lists follow the window.
  const tickRanges = useMemo(
    () => tickDRanges(session, fitRangeActive ? fitRange : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the window's ends stand for fitRange
    [session, fitRangeActive, fitRange?.min, fitRange?.max],
  );
  const phaseTicks = useMemo(() => {
    if (reflectionOver) return [];
    const dA = convertAxisValue(patternExtent.min, pattern.xUnit, "dSpacing", axisCtx);
    const dB = convertAxisValue(patternExtent.max, pattern.xUnit, "dSpacing", axisCtx);
    if (!Number.isFinite(dA) || !Number.isFinite(dB)) return [];
    // A TOF page with no calibration of its own (view only) converts with the overlay's: the old floor there.
    const fallback = { dMin: Math.max(Math.min(dA, dB), 0.4), dMax: Math.max(dA, dB) };
    const rangeOf = (i: number): { dMin: number; dMax: number } => tickRanges?.nuclear[i] ?? fallback;
    const { dMin, dMax } = rangeOf(0);
    const toX = (d: number): number => convertAxisValue(d, "dSpacing", effectiveUnit, axisCtx);
    // Use the *refined* cell of each phase so the ticks track the calculated
    // pattern after a refinement (the base structures keep their loaded cells).
    const base = refinedPhases[0] ?? structure;
    const phases = [
      // id = structure.id so it matches the F_obs/F_calc decomposition's phaseId
      // (obsCalc tags the primary phase with structure.id), keeping the two plots'
      // click-to-spotlight in sync per phase. Use the *refined* cell (`base`) so
      // the ticks track the calculated pattern after a refinement.
      nuclearPhaseTicks(base, dMin, dMax, toX, { id: structure.id, label: structure.name || "nuclear", color: PHASE_COLORS[0] }),
    ];
    // One Bragg-tick row per additional crystallographic phase, coloured distinctly.
    session.extraPhases.forEach((ph, i) => {
      const r = rangeOf(i + 1);
      phases.push(nuclearPhaseTicks(refinedPhases[i + 1] ?? ph, r.dMin, r.dMax, toX, { id: ph.id, label: ph.name || `phase ${i + 2}`, color: PHASE_COLORS[(i + 1) % PHASE_COLORS.length]! }));
    });
    if (liveMagnetic) {
      const m = tickRanges?.magnetic ?? fallback;
      phases.push(magneticPhaseTicks(base, liveMagnetic, m.dMin, m.dMax, toX, { id: "magnetic", label: "magnetic", color: MAGNETIC_COLOR }));
    }
    return phases;
  }, [reflectionOver, refinedPhases, structure, session.extraPhases, liveMagnetic, patternExtent, pattern.xUnit, effectiveUnit, axisCtx, tickRanges]);
  // Can lines (neutron data): the V and Al can's ticks beside the phase ticks, the extra peaks that line up
  // with them, and the Validation view's card. The page is read as the Validation view reads it (QualityPanel).
  const canJudged = useMemo<JudgedPage>(() => ({
    structure, extraPhases: session.extraPhases, refinedPhases, pattern, parameters: powderParams, bindings: pBindings, profile: session.powderProfile,
    magnetic: session.magnetic ?? null, result: powderResult, fitRange: fitRangeActive ? { min: fitRange!.min, max: fitRange!.max } : null,
    curves, d: curvesD ?? null, axis: axisCtx, observationCount: observationsIn(curves, fitRangeActive ? fitRange : null, session),
    restraints: restraintReq.restraints ?? NO_RESTRAINTS, zeroAdp,
    settings: { backgroundTerms: session.backgroundTerms, backgroundType: session.powderProfile.backgroundType ?? "chebyshev" },
  }), [structure, session, refinedPhases, pattern, powderParams, pBindings, powderResult, fitRangeActive, fitRange, curves, curvesD, axisCtx, restraintReq, zeroAdp]);
  const can = useCanLines({
    structure, extraPhases: session.extraPhases, pattern, parameters: powderParams, bindings: pBindings, profile: session.powderProfile,
    judged: canJudged, rawText: session.rawData?.text, displayUnit: effectiveUnit, axis: axisCtx, wanted: plotMode === "validation",
    window: fitRangeActive ? fitRange : null, instrumentFile: instrumentLoaded && session.rawInstrument ? instrument : null,
  });
  const restoreCanLines = can.restore;

  // Manually added residual peaks (clicked on the magnetic page's pattern):
  // stored as d-spacings; height/significance are sampled from the residual at
  // the nearest data point so a hand-picked peak carries the same quantitative
  // columns as a detected one (the state is declared above, with the step view). Dropped when the observed pattern changes.
  useEffect(() => {
    setManualPeakD([]);
    stepView.current = { ...stepView.current, manualPeakD: [] };
  }, [pattern]);
  // Project open: declared AFTER the pattern-change resets (fit range, display
  // unit, manual peaks) so that in the commit where the pattern and the restore
  // token change together, the restored view state is what remains.
  useEffect(() => {
    if (!viewRestore) return;
    setFitRange(viewRestore.fitRange);
    setDisplayUnit(viewRestore.displayUnit);
    setManualPeakD([...viewRestore.manualPeakD]);
    stepView.current = { fitRange: viewRestore.fitRange, displayUnit: viewRestore.displayUnit, manualPeakD: [...viewRestore.manualPeakD] };
    restoreCanLines(viewRestore.canLines);
  }, [viewRestore, restoreCanLines]);
  const addManualPeak = useCallback((d: number): void => {
    if (!Number.isFinite(d) || d <= 0) return;
    setManualPeakD((list) => (list.some((v) => Math.abs(v - d) < 0.005) ? list : [...list, d]));
  }, []);
  const removeManualPeak = useCallback((d: number): void => {
    setManualPeakD((list) => list.filter((v) => Math.abs(v - d) > 1e-9));
  }, []);
  // Detected + manual residual peaks, each annotated with any nuclear reflection
  // of any phase beside it (powderPage.ts): the k-panel flags those and leaves
  // them out of the search by default; manual picks are included regardless.
  const residualPeaks = useMemo(
    () => (wholeOver ? [] : residualPeaksOf(session, instrumentLoaded ? instrument : undefined, manualPeakD, { window: fitRange })),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the window's ends stand for fitRange
    [wholeOver, session, instrument, instrumentLoaded, manualPeakD, fitRange?.min, fitRange?.max],
  );
  // With a magnetic model applied, the same peaks against the nuclear model
  // alone: the k-search can be re-run as if the model were removed (THY-45).
  const nuclearResidualPeaks = useMemo(
    () => (magneticApplied && !wholeOver ? residualPeaksOf(session, instrumentLoaded ? instrument : undefined, manualPeakD, { nuclearOnly: true, window: fitRange }) : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the window's ends stand for fitRange
    [magneticApplied, wholeOver, session, instrument, instrumentLoaded, manualPeakD, fitRange?.min, fitRange?.max],
  );
  // The applied model's k and group, for the Structure card's chip and the magnetic page.
  const magneticSummary = useMemo(() => magneticModelSummary(session, liveMagnetic), [session, liveMagnetic]);

  // Refined moment entries (per site / split orbit) for the 3D structure view.
  const sessionMoments = useMemo(
    // The cell drawn: the refined one, which the 3D view draws the atoms in.
    () => (liveMagnetic ? powderMomentEntries(liveMagnetic, refinedStructure) : undefined),
    [liveMagnetic, refinedStructure.cell],
  );

  function patchPowder(id: string, patch: Partial<RefinementParameter>): void {
    editRows((s) => withZeroAdpPruned(withParameter(s, id, patch)));
  }

  /** A saved k row off its model's commensurate k (savedKOffModel): back to the model's fraction, held, in one edit. */
  function restoreModelK(off: NonNullable<ReturnType<typeof savedKOffModel>>): void {
    editRows((s) => withHeldModelK(s, off));
    stepHistory?.requestStep("settings", off.label);
  }

  /** Hand the magnetic model + moment parameters to the refinement page: add the
   *  (freed) moment-mode params + bindings to the powder set and switch to the
   *  Refinement tab, where "Refine" now fits nuclear + magnetic together. */
  function continueRefinementWithMagnetic(
    magnetic: MagneticModel,
    momentParams: readonly RefinementParameter[],
    momentBindings: readonly ParameterBinding[],
  ): void {
    change((s) => withMagneticModelRows(s, magnetic, momentParams, momentBindings));
    onStep(0);
    const nMoment = momentParams.filter((p) => isMomentParameterKind(p.kind)).length;
    const nK = momentParams.filter((p) => p.kind === "propagationK" && !p.expression).length;
    const kNote = nK > 0 ? ` and ${nK} k component${nK === 1 ? "" : "s"} (Propagation vector group)` : "";
    setMessage(`Magnetic model passed to the refinement page — ${nMoment} moment parameter${nMoment === 1 ? "" : "s"} added (Magnetic group)${kNote}. Click Refine to fit nuclear + magnetic together.`);
    stepHistory?.requestStep("magnetic", "Magnetic model added to the refinement");
  }

  /** The page as its fits see it (powderPage.ts): the session, the instrument its rows are built with, the active window, the last result. */
  const pageModel = (): PowderPageModel => ({
    session,
    instrument: specInstrument,
    fitRange: fitRangeActive ? { min: fitRange!.min, max: fitRange!.max } : null,
    result: powderResult,
  });
  const specInstrument = specInstrumentOf(page);

  /** Change the smooth-background basis (reinterprets the same coefficients). */
  function setBackgroundType(backgroundType: BackgroundType): void {
    change((s) => withBackgroundType(s, backgroundType));
  }

  /** Change the number of background coefficients (rebuilds the spec, keeping
   *  every other parameter's value/free state and the chosen background type). */
  function setBackgroundTerms(n: number): void {
    change((s, inst) => withBackgroundTerms(s, n, inst));
  }

  /**
   * Antisite disorder between two sites: each element added on the other site
   * at occupancy 0, sharing its host's position and ADP (each site's
   * occupancies summing to its total), with hold composition on. Rebuilds the spec; every existing row keeps its value
   * and state, the new occupancy rows come in fixed.
   */
  function addAntisite(siteA: string, siteB: string): void {
    change((s, inst) => withAntisitePair(s, siteA, siteB, inst));
    stepHistory?.requestStep("settings", `Antisite ${siteA} ⇄ ${siteB}`);
  }

  /**
   * Tie parameters of one kind to one refined value (equal ADPs, equal
   * occupancies): the followers take the leader's value and follow it. Or
   * release such ties (the rows come back fixed at their value).
   */
  function setParameterTies(update: EqualTieUpdate): void {
    // The fit stays: a follower takes its leader's value and esd (withPageParameterTies), as on the single-crystal page.
    setPage((p) => withPageParameterTies(p, update));
    const label = update.equal
      ? `Tie ${update.equal.slice(1).join(", ")} = ${update.equal[0]}`
      : `Release ${(update.release ?? []).join(", ")}`;
    stepHistory?.requestStep("settings", label);
  }

  /**
   * The B-at-0 rule (core/diagnostics/zeroAdp.ts): apply the proposals for
   * these rows — rule A's tie, rule B's held value — as one History step, or
   * release a fix (the row free again). Never applied without the notice's
   * click or the Agent's approved card.
   */
  function applyZeroAdp(choices: readonly ZeroAdpChoice[]): void {
    const chosen = choices.flatMap((c) => {
      const p = zeroAdp.proposals.find((z) => z.parameterId === c.parameterId);
      return p && p.options[c.option] ? [{ p, i: c.option, c }] : [];
    });
    if (chosen.length === 0) return;
    change((s) => chosen.reduce((acc, { p, i, c }) => withZeroAdpApplied(acc, p, i, { ...(c.chosenBy ? { chosenBy: c.chosenBy } : {}), ...(c.reason ? { reason: c.reason } : {}) }), s));
    stepHistory?.requestStep("settings", chosen.map(({ p, i, c }) => zeroAdpStepLabel(p, i, c.chosenBy)).join("; "));
    setMessage(`${chosen.map(({ p, i }) => `${p.atom}: ${p.options[i]!.rule === "A" ? `tied to ${p.options[i]!.leader}` : "held at the starting structure's value"}`).join("; ")} (the B-at-0 rule). Refine next; Release (or ⌘Z) undoes it.`);
  }
  function releaseZeroAdp(id: string): void {
    change((s) => withZeroAdpReleased(s, id));
    stepHistory?.requestStep("settings", `B at 0: released ${id}`);
  }

  /** Toggle tying position/ADP across shared (disordered) sites; rebuilds the spec. */
  function setSiteTies(update: Partial<SiteTies>): void {
    change((s, inst) => withSiteTies(s, update, inst));
  }

  /**
   * Set the sample microstrain (Mustrain) model: isotropic (Lorentzian Y only),
   * uniaxial (equatorial/axial Y about the c-axis), or generalized (Stephens
   * S-parameters). Rebuilds the spec — the new rows seed at the current isotropic
   * strain and are fixed on load (free the Microstructure group to refine them).
   */
  function setMustrain(model: MustrainModel): void {
    change((s, inst) => withMustrain(s, model, inst));
    setMessage(model === "isotropic"
      ? "Microstrain: isotropic (Lorentzian Y). Refine the profile to fit; the microstrain readout shows its value."
      : model === "uniaxial"
        ? "Microstrain: uniaxial — equatorial/axial Y about the c-axis added, seeded from the isotropic value. Free the Microstructure rows to refine them."
        : "Microstrain: generalized (Stephens) — one S-parameter per symmetry-allowed quartic invariant, seeded at zero. Free the Microstructure rows to refine them.");
  }

  /** Weigh raw counts by the calculated curve, or (off, the default) by the observed counts. */
  function setCalculatedWeights(on: boolean): void {
    change((s) => withCalculatedWeights(s, on));
    stepHistory?.requestStep("settings", on ? "Weights from the calculated curve" : "Weights from the observed counts");
  }

  /**
   * Switch sample and geometry corrections on or off (peak asymmetry,
   * preferred orientation, displacement, transparency, absorption,
   * roughness). Rebuilds the spec: the rows a correction adds come in fixed at
   * their seeds, every other row keeps its value and state.
   */
  function setCorrections(update: CorrectionsUpdate): void {
    change((s, inst) => withCorrections(s, update, inst));
    stepHistory?.requestStep("settings", "Corrections changed");
  }

  /**
   * Switch the ADP model between isotropic (B_iso) and anisotropic (U tensor)
   * and rebuild the spec. Promotion seeds each site's spherical U from its
   * *current* (refined) B_iso — so an isotropic fit is the starting point for
   * the anisotropic one — then the symmetry-allowed U modes refine. Non-ADP
   * parameter values (scale, cell, positions, background, profile) are carried
   * over unchanged; only the ADP rows are reseeded.
   */
  function setAnisotropicAdp(on: boolean): void {
    change((s, inst) => withAnisotropicAdp(s, on, inst));
    setMessage(on
      ? "Switched to anisotropic ADPs — each site's U tensor (symmetry-allowed modes) seeded from its B_iso. Free the ADP rows to refine them."
      : "Switched to isotropic ADPs (B_iso).");
  }

  /** Reset every powder parameter to its initial value and clear the result. */
  function resetPowderParams(ids?: readonly string[]): void {
    const only = ids ? new Set(ids) : null;
    // A reset of some rows is an edit of those rows: the fit stays, and they and their followers have no esd of it (editedSinceFit).
    if (only) editRows((s) => withReset(s, ids));
    else change((s) => withReset(s, ids));
    setMessage(only ? `Reset ${[...only].join(", ")} to the starting value${only.size === 1 ? "" : "s"}.` : "Parameters reset to initial values.");
    stepHistory?.requestStep("edit", only ? `Reset ${[...only].join(", ")}` : "Reset to starting values");
  }

  /**
   * The Refine button's fit of the current free set: with an applied magnetic
   * model, nuclear + magnetic on the shared scale; otherwise the nuclear
   * pattern (multi-phase when there are extra phases). Applies nothing — the
   * caller does, or (the Agent's correlation probe) only reads it.
   */
  function powderFit(options: Partial<RefinementOptions>, gpu = false, onProgress?: PowderProgress): Promise<RefinementResult> {
    return powderFitOn(client, pageModel(), options, gpu, onProgress);
  }

  /** Flat co-refinement of the currently-freed parameters. Resolves to why it
   *  did not finish (cancelled, failed), or null when it did. */
  async function runPowder(): Promise<string | null> {
    // A data bank the instrument file has no bank for: held until the user chooses (app/bankFollow.ts); a list past the limit.
    if (heldLine) return heldLine;
    // The starting point (freed parameters, edited values, settings) is a step
    // of its own, so going back lands before this refinement, not after it.
    stepHistory?.recordNow("edit");
    setBusy(true);
    try {
      // Magnetic-aware branch: an applied magnetic model joins the calculated
      // pattern, with the Jacobian parallelized over the evaluator-worker pool
      // (falls back to an in-thread solve when workers are unavailable). With
      // moment rows this refines nuclear + moments together (shared scale); with
      // a previewed model and no rows the moments are held and only the nuclear
      // set moves — either way the fit is scored against what the plot shows.
      if (magneticApplied) {
        await new Promise((r) => setTimeout(r, 30)); // let the busy state paint
        const coRefined = momentRowsFree();
        // Magnetic rows alone free (the moments, and k): the nuclear model is held, and the moment esds carry the
        // uncertainty of the scale and the background (core/magnetic/momentsFit.ts, momentsOnlyEsdOptions).
        const momentsOnly = "esdWith" in momentsOnlyEsdOptions(session.powderParams);
        const result = await powderFit({ maxIterations: 20 });
        if (!stillHere()) return sayNotKept(onNotice);
        land(result);
        const wR = `wR = ${(100 * (result.agreement.rWeighted ?? 0)).toFixed(2)}%`;
        setMessage(
          momentsOnly
            ? `Moments refinement ${result.status} (nuclear model held): ${wR}.${result.diagnostics?.esdIncludes?.length ? " The moment esds include the scale and the background." : result.diagnostics?.esdWithFailed ? " The moment esds are of the moments alone: the data do not separate them from the scale and the background." : ""}`
            : `${coRefined ? "Nuclear + magnetic" : "Nuclear (magnetic model held)"} refinement ${result.status}: ${wR}.`,
        );
        stepHistory?.requestStep("refine", coRefined ? "Refine nuclear + magnetic" : "Refine (magnetic model held)");
        return null;
      }
      // The WebGPU structure-factor kernel accelerates only the flat single-phase
      // nuclear-powder Jacobian; the client itself gates on that + WebGPU support
      // and falls back to the CPU pool otherwise, so requesting it here is safe.
      // `useGpu` is the header chip's preference: off means this fit never asks
      // for the kernel and stays on the exact f64 CPU path.
      const gpuActive = useGpu && gpuServesPowderPattern(session.pattern) && session.extraPhases.length === 0 && !session.magnetic
        && typeof navigator !== "undefined" && !!(navigator as Navigator & { gpu?: unknown }).gpu;
      // Parallel-Jacobian path for the flat single-phase case; the client
      // falls back to the single-worker path for multi-phase requests.
      const result = await powderFit({ maxIterations: 20 }, useGpu, onPowderProgress);
      if (!stillHere()) return sayNotKept(onNotice);
      land(result);
      setMessage(`Powder refinement ${result.status}: wR = ${(100 * (result.agreement.rWeighted ?? 0)).toFixed(2)}%${gpuActive ? " · GPU |F|²" : ""}.`);
      stepHistory?.requestStep("refine", "Refine");
      return null;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setMessage(msg === CANCELLED ? "Refinement cancelled." : `Powder refinement failed: ${msg}`);
      return msg === CANCELLED ? "cancelled" : `failed: ${msg}`;
    } finally {
      livePreview.current = null;
      setBusy(false);
    }
  }

  /**
   * Sample the Bayesian posterior of the currently-free parameters (ensemble
   * MCMC over the worker pool), seeded at the present values — refine first.
   * Mirrors runPowder's magnetic-aware routing: nuclear-only problems go
   * through the powder spec, nuclear+magnetic co-refinement through the
   * magneticPowder spec. Continue re-runs the stored closure with the resume
   * token, so the chain keeps targeting the identical posterior.
   */
  async function runSample(continueRun: boolean, steps = SAMPLE_STEPS): Promise<SampleResult | string> {
    // A data bank the instrument file has no bank for: held as Refine is (app/bankFollow.ts); a list past the limit.
    if (heldLine) return heldLine;
    setSampleBusy(true);
    const prior = continueRun ? sample : null;
    const total = (prior ? prior.result.resume.stepIndex : 0) + steps;
    setSampleProgress({ step: prior ? prior.result.resume.stepIndex : 0, total });
    const stop = new AbortController();
    sampleStop.current = stop;
    try {
      // A continued run keeps its first run's problem and esds (the stored
      // closure), with this call's steps and progress.
      const options: SampleOptions = {
        nSteps: steps,
        seed: 0xbae5,
        ...(prior ? { init: prior.result.resume } : {}),
        ...(powderResult?.esd ? { linearizedEsd: powderResult.esd } : {}),
        onStep: (step: number) => {
          if (!stop.signal.aborted && (step % 5 === 0 || step === total)) setSampleProgress({ step, total });
        },
        // Stop: the run ends on its last whole step and comes back marked `stopped`.
        signal: stop.signal,
      };
      // The page's problem as it stands: the window, every phase, the restraints, an applied magnetic model (powderPage.ts).
      const rerun = prior ? prior.rerun : posteriorRun(client, pageModel());
      const res = await rerun(options);
      if (!stillHere()) return sayNotKept(onNotice);
      setSample({ result: res, rerun });
      if (res.stopped) {
        // The partial run stays on the Posterior tab, labelled; the Agent reads
        // it as the cancelled run it is (its text is frozen), never as a posterior.
        setMessage(`Posterior stopped early: ${res.diagnostics.nSamples} of ${res.stopped.plannedSamples} samples.`);
        return "cancelled";
      }
      setMessage(
        `Posterior ${prior ? "continued" : "sampled"} (${res.status}): R̂max ${res.diagnostics.maxRHat.toFixed(3)} · ESSmin ${Math.round(res.diagnostics.minEss)} · ${res.diagnostics.nSamples} samples.`,
      );
      return res;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setMessage(msg === CANCELLED ? "Posterior sampling cancelled." : `Posterior sampling failed: ${msg}`);
      return msg === CANCELLED ? "cancelled" : `failed: ${msg}`;
    } finally {
      if (sampleStop.current === stop) sampleStop.current = null;
      setSampleProgress(null);
      setSampleBusy(false);
    }
  }

  /** Stop the running posterior: it ends on its last whole step, the partial chains kept and labelled. */
  function stopSample(): void {
    sampleStop.current?.abort();
  }

  /**
   * Thorough refine — the robust, local-minimum-resistant path, in two stages:
   *  1. Le Bail cell pre-fit (single-phase): refine the cell against peak
   *     positions with free intensities, so a wrong starting cell can't trap the
   *     structural solve. Only the cell is seeded back.
   *  2. Multi-start: one baseline fit plus perturbed restarts, keeping the
   *     lowest-χ² result.
   * With an applied magnetic model the search runs over the moment subspace
   * instead, so the Le Bail stage is nuclear only. The fit itself is
   * thoroughFit (powderPage.ts), the Agent's headless page's too. Resolves to
   * why it did not finish, or null when it did.
   */
  async function runThorough(): Promise<string | null> {
    if (heldLine) return heldLine;
    // One engine, two faces: with no fit yet it's a "Prefit" (broad cold-start
    // search + Le Bail); once a fit exists it's a light "Escape min" nudge.
    const mode: "prefit" | "escape" = powderResult ? "escape" : "prefit";
    stepHistory?.recordNow("edit");
    setBusy(true);
    try {
      // With a magnetic model applied the search runs over the moment subspace
      // (GAP #1): the nuclear scaffold frozen, the moment modes searched from
      // several seeded starts, then one joint LM.
      if (magneticApplied) await new Promise((r) => setTimeout(r, 30)); // let the busy state paint
      const out = await thoroughFit(client, pageModel(), onPowderProgress, async (stage) => {
        setMessage(stage);
        await new Promise((r) => setTimeout(r, 0)); // let the message paint
      });
      if (!stillHere()) return sayNotKept(onNotice);
      land(out.result);
      setMessage(out.message);
      stepHistory?.requestStep("refine", out.magnetic ? (mode === "prefit" ? "Magnetic prefit" : "Magnetic escape minimum") : mode === "prefit" ? "Prefit" : "Escape minimum");
      return null;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setMessage(msg === CANCELLED ? "Refinement cancelled." : `${mode === "prefit" ? "Prefit" : "Escape min"} failed: ${msg}`);
      return msg === CANCELLED ? "cancelled" : `failed: ${msg}`;
    } finally {
      livePreview.current = null;
      setBusy(false);
    }
  }

  /** Abort the running refinement (worker path); the awaited promise rejects as
   *  cancelled, so runPowder's finally clears the busy state. */
  function cancelPowder(): void {
    client.cancel();
  }

  // The true weighted R_wp with the engine's definition and point selection
  // (powderPage.ts), so it matches the refinement result at convergence and
  // stays live as parameters are edited.
  const activeWindow = fitRangeActive ? { min: fitRange!.min, max: fitRange!.max } : null;
  const weightedR = (c: { x: number[]; yObs: number[]; yCalc: number[] }): number => weightedROf(session, c, activeWindow);
  // Where the reflection list stops at short d and why, the points it leaves out of the fit, and a trim worth making (app/shortD.ts).
  const shortD = useMemo(
    () => (tofViewOnly || reflectionOver ? null : shortDNote(shortDReading(session, activeWindow))),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the window's ends stand for activeWindow
    [session, tofViewOnly, reflectionOver, activeWindow?.min, activeWindow?.max],
  );
  // The points of the window left out of the fit whatever the model: a masked stretch, zeros that cannot be counts.
  const leftOut = useMemo(
    () => (reflectionOver ? null : pageLeftOut(session, activeWindow)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the window's ends stand for activeWindow
    [session, reflectionOver, activeWindow?.min, activeWindow?.max],
  );
  // The page's single wR readout.
  const wRpct = reflectionOver ? "" : (100 * weightedR(curves)).toFixed(2);
  // The nuclear-only agreement the magnetic page compares its candidates against.
  const nuclearWr = pattern.points.length > 0 && !reflectionOver ? weightedR(nuclearCurves) : null;

  // wR (live during a refinement) and GoF for the plot-header readouts. GoF is
  // the live wR over R_exp (Toby 2006); R_exp only exists after a refinement.
  const liveWr = busy && livePreview.current?.stillHere() ? (100 * livePreview.current.rWeighted).toFixed(2) : wRpct;
  const rExp = powderResult?.agreement.rExpected;
  const liveGof = rExp && rExp > 0 && !reflectionOver ? Number(liveWr) / (100 * rExp) : null;
  const refinedGof = powderResult ? (powderResult.agreement.goodnessOfFit ?? null) : null;
  // With no refinement describing the values on screen (a demo opened on its
  // converged snapshot, a model just loaded, values edited since the last
  // fit), the GoF of the curves on screen, as wR is: the card's header and the
  // Validation view's verdict then read the same number, and never a stale one.
  const resultDescribesRows = powderResult !== null && !parametersChangedSince(powderResult, powderParams);
  const curvesGof = useMemo(
    () => (resultDescribesRows || reflectionOver || pattern.points.length === 0 ? null : curvesGoodnessOfFit(session, curves, activeWindow)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the window's ends stand for activeWindow
    [resultDescribesRows, reflectionOver, session, curves, activeWindow?.min, activeWindow?.max],
  );
  const shownGof = (resultDescribesRows ? refinedGof : null) ?? curvesGof;
  // R_wp′ beside wR: the same misfit over the intensity above the background on screen, over wR's points and
  // weights (powderPage.ts pageAgreement). A background or an offset far above the peaks makes wR small whatever
  // the fit; this figure and the GoF do not move with it. The curves wait for a running fit's result, so it does too.
  const agreement = useMemo(
    () => (reflectionOver || pattern.points.length === 0 ? null : pageAgreement(session, curves, activeWindow)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the window's ends stand for activeWindow
    [reflectionOver, pattern.points.length, session, curves, activeWindow?.min, activeWindow?.max],
  );
  const rwpPrime = busy ? "…" : agreement?.rwpBkg !== undefined ? `${(100 * agreement.rwpBkg).toFixed(2)}%` : "—";
  const backgroundFitted = powderResult !== null || snapshotHolds(page);
  const rwpPrimeFigure = (
    <span
      data-testid="rwp-bkg-sub"
      style={{ color: theme.secondary }}
      title={`Background-subtracted weighted R: wR's misfit over Σw(y_obs − y_bkg)², the intensity above the background on screen${backgroundFitted ? "" : " (the background as estimated from the data: not refined yet)"}. A background far above the peaks lowers wR and leaves this figure and the GoF alone.`}
    >
      Rwp′ <b style={{ color: qualityInk(liveGof ?? curvesGof) }}>{rwpPrime}</b>
    </span>
  );
  // The background carries wR's denominator (core/diagnostics/powderValidation.ts offsetNote): said under the header.
  const wrOffsetNote = !busy && agreement ? offsetNote(agreement) : null;
  const gofTitle = resultDescribesRows && refinedGof !== null
    ? "Goodness of fit = wR/R_exp at the last refinement; ≈1 = consistent with the data uncertainties"
    : "Goodness of fit = wR/R_exp of the curves on screen (no refinement describes these values yet); ≈1 = consistent with the data uncertainties";

  // Pattern preview for the Magnetic tab — the SAME view as the refinement
  // plot: refined curves in the current display unit, the fit-range window,
  // the axis-unit toggle, and every crystallographic phase's Bragg-tick row
  // (so an impurity peak indexes against its own phase, not a bogus G ± k of
  // the primary). The k-search page adds its satellite / allowed / residual
  // rows on top via `dToX`. (Declared after the wR/GoF readouts it embeds.)
  const magneticPatternView = useMemo<MagneticPatternView | undefined>(() => {
    if (reflectionOver || pattern.points.length === 0 || !displayUnits.includes("dSpacing")) return undefined;
    const dA = convertAxisValue(patternExtent.min, pattern.xUnit, "dSpacing", axisCtx);
    const dB = convertAxisValue(patternExtent.max, pattern.xUnit, "dSpacing", axisCtx);
    if (!Number.isFinite(dA) || !Number.isFinite(dB)) return undefined;
    return {
      // Nuclear only: the magnetic page adds the candidate it is judging.
      curves: displayNuclearCurves,
      magneticComponent: magneticComponentFor,
      xLabel: displayXLabel,
      dToX: (d: number): number => convertAxisValue(d, "dSpacing", effectiveUnit, axisCtx),
      xToD: (x: number): number => convertAxisValue(x, effectiveUnit, "dSpacing", axisCtx),
      // The magnetic page keeps its rows from 0.4 Å (THY-90 changed no magnetic range).
      dRange: { min: Math.max(Math.min(dA, dB), 0.4), max: Math.max(dA, dB) },
      nuclearTicks: phaseTicks.filter((p) => p.kind === "nuclear"),
      fitRange: displayFitRange,
      ...(tofViewOnly ? {} : { onFitRangeChange: setFitRangeFromDisplay }),
      unitToggle: <AxisUnitToggle units={displayUnits} value={effectiveUnit} onChange={setDisplayUnit} />,
    };
  }, [reflectionOver, pattern.points.length, pattern.xUnit, displayUnits, displayNuclearCurves, magneticComponentFor, displayXLabel, phaseTicks, displayFitRange, setFitRangeFromDisplay, tofViewOnly, effectiveUnit, axisCtx, patternExtent]);

  // The magnetic page's moments fit (powderPage.ts): the nuclear model held, as
  // the page refines (its profile, every phase, the window), off the main
  // thread; a view-only TOF page, which the worker does not refine, in this one.
  const powderMagneticFit = useMemo(
    () => powderMomentFit(tofViewOnly ? null : client, session, activeWindow),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the window's ends stand for activeWindow
    [client, session, tofViewOnly, activeWindow?.min, activeWindow?.max],
  );

  // The rows a moments fit's rounds refine beside the moments (the scale and the background), as the page holds them:
  // the step knows by them whether the page still carries what its last fit handed back.
  const momentRoundRows = useMemo(() => reRefinedRows(session.powderParams), [session]);
  // The session as it stands when a fit ends, whatever render its callback was made in.
  const sessionNow = useRef(session);
  sessionNow.current = session;

  /** A moments fit's rounds re-refined the scale and the background with the magnetic model: the page takes them, as one History step. */
  const takeMomentRoundRows = useCallback((held: Readonly<Record<string, number>>, fitted: FittedMoments): void => {
    // Nothing to take (a fit run again at its end, no model shown): no change of the page, no History step.
    if (withMomentRoundRows(sessionNow.current, held, fitted) === sessionNow.current) return;
    change((s) => withMomentRoundRows(s, held, fitted));
    stepHistory?.requestStep("magnetic", MOMENT_ROUNDS_STEP);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- change and the History binding are the page's own
  }, [stepHistory]);

  /** "Show on refinement pattern": put a candidate model on the session WITHOUT
   *  its parameter rows — the refinement page then plots nuclear + this model
   *  and refines the nuclear set against it, with the moments HELD at the values
   *  previewed here; Continue is what adds the moment rows and frees them. Rows a
   *  previous Continue left behind are dropped so they cannot drive a model they
   *  do not belong to. */
  function applyMagneticPreview(mag: MagneticModel | null): void {
    change((s) => withMagneticPreview(s, mag));
    stepHistory?.requestStep("magnetic", mag ? "Magnetic model shown on the pattern" : "Magnetic model removed");
  }

  // The magnetic pattern card's live toolbar pieces, passed OUTSIDE the memoized
  // view object: the wR chip changes every live-refinement flush (~60 ms), and
  // baking it into `magneticPatternView` would re-mint the view identity each
  // tick — cascading into the k-panel's satellite-tick recomputation. Same
  // toolbar vocabulary as the refinement plot; one shared focus token, so either
  // page's "optimize view" zooms both plots onto the fit range.
  const magneticQuality = (
    <span style={{ display: "flex", gap: 14, fontFamily: themeMono, fontSize: 12.5 }}>
      <span style={{ color: theme.secondary }} title="Weighted profile R for the current parameters, colored by wR/R_exp (Toby 2006)">
        wR <b style={{ color: qualityInk(liveGof ?? curvesGof) }}>{reflectionOver ? "—" : `${liveWr}%`}</b>
      </span>
      {rwpPrimeFigure}
      <span style={{ color: theme.secondary }} title={gofTitle}>
        GoF <b style={{ color: qualityInk(shownGof) }}>{shownGof !== null ? shownGof.toFixed(2) : "—"}</b>
      </span>
    </span>
  );
  const magneticFitChip = fitRangeActive && !tofViewOnly
    ? {
        label: `${displayFitRange.min.toFixed(2)}–${displayFitRange.max.toFixed(2)} ${axisShortLabel(effectiveUnit)}`,
        onReset: () => setFitRange(null),
      }
    : undefined;

  function exportCsv(): void {
    downloadText(`${pattern.id}.csv`, powderPatternCsv(curves), "text/csv");
  }

  // Export ▾ → Plot data: the fit as it stands on the page, for an outside
  // plotting program (app/plotDataPage.ts). The data's own unit, whatever the
  // display is switched to; the tick rows are the page's, moved to that unit.
  function exportPlotData(): void {
    const file = powderPlotFile({
      session,
      refinedPhases,
      curves,
      rows: phaseTicks,
      inFit: validationInclude,
      axis: axisCtx,
      window: activeWindow,
      agreement: { wR: reflectionOver ? null : weightedR(curves), rExp: rExp ?? null, gof: shownGof },
    });
    downloadText(file.name, file.text, "application/json");
  }

  // Refined CIF / mCIF (M5): esds merged from the last result and agreement
  // recorded. mCIF when a magnetic model with moments is present, plain CIF
  // otherwise.
  //
  // `target` MUST be a phase with the parameters already applied (refinedPhases),
  // never the session's starting `structure`: structureToCif reads coordinates
  // and cell straight off the model and takes the parameters only for their
  // esds, so passing the starting model writes pre-refinement values annotated
  // with post-refinement uncertainties.
  // The page's wR and GoF have the weights of the calculated curve: every file that states them, or the data's σ, says so.
  const byCurve = !!session.powderProfile.calculatedWeights && weightsRefused === undefined;
  function exportPhaseCif(target: StructureModel, withMoments: boolean): void {
    // A tied row (a shared site's last occupancy) carries its tie's esd, as the report does; a row edited since the fit
    // NaN, so that the CIF gives it, and what it computes from it, none.
    const esds = esdsForDerived(powderParams, powderResult);
    const withEsd = powderParams.map((p) => {
      const e = esds[p.id];
      return e !== undefined ? { ...p, esd: e } : { ...p };
    });
    const s = powderResult?.agreement.goodnessOfFit;
    const refinement: CifRefinementMeta | undefined = powderResult && wRpct !== ""
      ? { rwp: Number(wRpct), ...(s !== undefined ? { gof: s } : {}), nParam: withEsd.filter((p) => !p.fixed && !p.expression).length, ...(byCurve ? { calculatedWeights: true as const } : {}) }
      : undefined;
    // Route the bindings by phase exactly as `refinedPhases` does: in a
    // multi-phase session two phases can carry the same site label, so the
    // unfiltered set would attach another phase's esds to this one's sites.
    const bindings = session.extraPhases.length > 0 ? pBindings.filter((b) => b.targetId === target.id) : pBindings;
    const opts = { params: withEsd, bindings, ...(refinement ? { refinement } : {}) };
    const mag = liveMagnetic;
    const moments = withMoments && mag && mag.moments.length > 0 ? mag : null;
    const xray = !moments && pattern.radiation.kind === "xray";
    const file = `${target.id}.${moments ? "mcif" : "cif"}`;
    downloadText(file, moments ? magneticStructureToMcif(target, moments, opts) : structureToCif(target, { ...opts, xray }), "chemical/x-cif");
    const note = cifSpeciesNote(file, target, cifSymbols(xray));
    if (note) onNotice?.(note);
  }

  // Header exports write the primary phase (the moments belong to it): the
  // nuclear CIF in its space group, and — with a magnetic model on the session —
  // the mCIF in the magnetic space group of the magnetic cell as well.
  function exportCif(): void {
    exportPhaseCif(refinedStructure, false);
  }
  function exportMcif(): void {
    exportPhaseCif(refinedStructure, true);
  }
  // Export ▾ → For a MOTIF figure…: the mCIF with moments on, else the CIF (primary phase; forMotif.ts).
  function motifState(): ReturnType<typeof motifChoice> {
    const mag = liveMagnetic;
    const magnetic = !!mag && mag.moments.length > 0;
    const k = mag?.propagation[0] ?? [0, 0, 0];
    return motifChoice({
      magnetic,
      modeChild: false,
      phases: 1 + session.extraPhases.length,
      incommensurate: magnetic && momentModelPropagation(refinedStructure, k).kind === "incommensurate",
    });
  }
  function exportForMotif(): void {
    if (motifState().kind === "mcif") exportMcif();
    else exportCif();
  }

  // The 3D card's own download: whichever phase the viewer is showing, so a
  // multi-phase session can export the secondary phase the header never offers.
  // Only the primary phase carries the magnetic model, so only it writes mCIF.
  function viewerCifExport(target: StructureModel, isPrimary: boolean): StructureExport {
    const magnetic = isPrimary && !!session.magnetic && session.magnetic.moments.length > 0;
    const name = target.name || target.id;
    return {
      label: magnetic ? "mCIF" : "CIF",
      title: magnetic
        ? `Download ${name} as mCIF — refined cell and sites (with esds) plus the magnetic moment loop`
        : `Download ${name} as CIF — refined cell and sites, with esds`,
      run: guardExport(() => exportPhaseCif(target, isPrimary), reportExportStopped),
    };
  }

  // The header's Export menu and the Validation view's actions both come here, for both programs. An exporter
  // that refuses the model (a GSAS-II sample term that is not a finite number; a FullProf space group with no
  // symbol) throws: the person is told in the notice bar, where the click would otherwise do nothing.
  function exportBundle(target: "fullprof" | "gsas2"): void {
    runExport(() => writeBundle(target), reportExportStopped);
  }
  /** A refused export, said where the person looks: the page's status line and the shell's notice bar. */
  function reportExportStopped(text: string): void {
    setMessage(text);
    onNotice?.(text);
  }

  // A one-click cross-check bundle (.zip) for an established package: the refined
  // model + data (+ instrument + build script), assembled and zipped in-browser.
  function writeBundle(target: "fullprof" | "gsas2"): void {
    // A reopened project's saved instrument values that its file does not give today are not written out as a
    // calibration: refinementBundle refuses them itself (core/diffraction/instrumentAgainstFile.ts), for every caller.
    // As the page's CIF: a tied row carries its tie's esd, and a row edited since the fit NaN, so that it, and what it moves, are written without one.
    const withEsd = withEsds(powderParams, powderResult);
    const s = powderResult?.agreement.goodnessOfFit;
    const refinement: CifRefinementMeta | undefined = powderResult && wRpct !== ""
      ? { rwp: Number(wRpct), ...(s !== undefined ? { gof: s } : {}), nParam: withEsd.filter((p) => !p.fixed && !p.expression).length, ...(byCurve ? { calculatedWeights: true as const } : {}) }
      : undefined;
    const opts: RefinementBundleOptions = {
      name: structure.name || structure.id,
      params: withEsd,
      bindings: pBindings,
      otherPhaseIds: session.extraPhases.map((ph) => ph.id),
      // Every phase, the background basis and the fit range travel too, so the
      // other program starts from the whole refined model, not just phase 0.
      phases: session.extraPhases,
      ...(session.powderProfile.backgroundType !== undefined ? { backgroundType: session.powderProfile.backgroundType } : {}),
      ...(byCurve ? { calculatedWeights: true } : {}),
      ...(fitRangeActive ? { fitRange: { min: fitRange!.min, max: fitRange!.max } } : {}),
      ...(instrumentLoaded ? { instrument } : {}),
      ...(refinement ? { refinement } : {}),
      // The user's original files, retained verbatim on load — bundled as-is so
      // the instrument (whose model is lossy) and data are exactly what they gave.
      ...(session.rawInstrument ? { rawInstrument: session.rawInstrument } : {}),
      // A default shipped with the app is not the user's calibration: the README says so.
      // Another bank's parameters as a starting point: the README says that too.
      ...(bundleInstrumentNote(session.rawInstrument, instrumentLoaded, instCoverage) ? { instrumentNote: bundleInstrumentNote(session.rawInstrument, instrumentLoaded, instCoverage)! } : {}),
      ...(session.rawData ? { rawData: session.rawData } : {}),
    };
    // The refined values are applied inside: `structure` is the model as loaded.
    const entries = refinementBundle(target, structure, pattern, opts);
    const base = (structure.name || structure.id).replace(/[^A-Za-z0-9._-]+/g, "_");
    downloadBlob(`${base}_${target}.zip`, zipStore(entries), "application/zip");
    const notes = bundleSpeciesNotes(target, [structure, ...session.extraPhases], pattern.radiation);
    if (notes.length > 0) onNotice?.(notes.join(" "));
  }

  // The magnetic page's current candidate, for the report — published by
  // KSearchPanel; null when nothing is selected there or the page is closed.
  const exploredMagnetic = useRef<MagneticExploration | null>(null);
  // The magnetic page's controls for the Agent, published by KSearchPanel.
  const magneticHandle = useRef<MagneticAgentHandle | null>(null);
  const publishExploration = useCallback((m: MagneticExploration | null): void => {
    exploredMagnetic.current = m;
  }, []);

  // The page as the Agent's tools read it (agent/port.ts PowderLiveState): the
  // Agent port's state, and what the report's judgment reads (reportJudgment.ts).
  const liveState = (): PowderLiveState => {
    const observations = observationsIn(curves, activeWindow, session);
    return {
      structure,
      extraPhases: session.extraPhases,
      refinedPhases,
      pattern,
      parameters: powderParams,
      bindings: pBindings,
      profile: session.powderProfile,
      // The model at the rows' current values: the one the calculated pattern uses.
      magnetic: liveMagnetic ?? null,
      result: powderResult,
      instrument: instrumentLoaded ? instrument : null,
      ...(() => {
        // A classic GSAS .prm's bank, or one of which a value could not be read, for get_state's profile line (app/bankChoice.ts).
        const prm = instrumentLoaded ? prmInstrumentBank(session.rawInstrument, instrument) : null;
        return prm ? { instrumentPrmBank: prm } : {};
      })(),
      fitRange: fitRangeActive ? { min: fitRange!.min, max: fitRange!.max } : null,
      extent: { min: patternExtent.min, max: patternExtent.max },
      busy,
      viewOnly: tofViewOnly,
      wR: weightedR(curves),
      ...(agreement ? { agreement } : {}),
      settings: {
        backgroundTerms: session.backgroundTerms,
        backgroundType: session.powderProfile.backgroundType ?? "chebyshev",
        mustrain: session.mustrain ?? "isotropic",
        anisotropicAdp: hasTensorAdp(session.structure),
        siteTies: session.siteTies,
        corrections: session.corrections ?? {},
        ...(session.powderProfile.calculatedWeights ? { calculatedWeights: true as const } : {}),
      },
      curves,
      d: displayUnits.includes("dSpacing")
        ? (pattern.xUnit === "dSpacing" ? curves.x : convertAxisArray(curves.x, pattern.xUnit, "dSpacing", axisCtx))
        : null,
      observationCount: observations,
      axis: axisCtx,
      source: session.rawData?.name ?? powderSource,
      restraints: restraintReq.restraints ?? [],
      zeroAdp,
      ...(() => {
        const notes = agentInstrumentNotes(session.rawInstrument, instrumentLoaded, instCoverage, instrument);
        return notes ? { instrumentNotes: notes } : {};
      })(),
      ...(limitLine ? { reflectionLimit: limitLine } : {}),
    };
  };

  // Self-contained HTML report of the whole study (Export ▾ → Report): data
  // and model, the fit as plotted (display unit, ticks, window), agreement,
  // the refined phases with esds, the magnetic structure (applied model, or
  // the candidate under exploration, labelled), every parameter, diagnostics.
  function reportInputNow(): ReportInput {
    return powderReportInput({
      session,
      refinedPhases,
      params: powderParams,
      bindings: pBindings,
      result: powderResult,
      instrument,
      instrumentLoaded,
      wR: weightedR(curves),
      ...(agreement ? { agreement } : {}),
      rExp: rExp ?? null,
      gof: refinedGof,
      curves: displayCurves,
      xLabel: displayXLabel,
      ticks: phaseTicks.map((t) => ({ label: t.label, color: t.color, x: t.ticks.map((tk) => tk.x) })),
      fitRange: fitRangeActive ? displayFitRange : null,
      pointsInWindow: observationsIn(curves, activeWindow, session),
      pointsLeftOut: leftOut,
      tofViewOnly,
      explored: exploredMagnetic.current,
      // The Validation tab's verdict and causes, for the Result paragraph and the caveats.
      judgment: hasContent && structure.sites.length > 0 ? powderJudgment(liveState(), { gof: refinedGof, snapshot: snapshotHolds(page) }) : null,
    });
  }
  function exportReport(): void {
    downloadText(reportFileName(structure), reportHtml(reportInputNow()), "text/html");
  }

  // Publish this engine's header exports while it is the active mode; cleared on
  // unmount (the shell's other refs serve the single-crystal and PDF modes).
  useEffect(() => {
    if (active) exportsRef.current = {
      report: exportReport,
      cif: exportCif,
      ...(session.magnetic && session.magnetic.moments.length > 0 ? { mcif: exportMcif } : {}),
      csv: exportCsv,
      plotData: exportPlotData,
      forMotif: { write: exportForMotif, choice: motifState },
      projectWorkspace: () => powderWorkspaceFrom(session, powderResult, instrument, instrumentLoaded, { ...stepView.current, canLines: can.saved }),
      fullprofBundle: () => exportBundle("fullprof"),
      gsas2Bundle: () => exportBundle("gsas2"),
    };
    return () => { exportsRef.current = null; };
  });

  // Publish the Agent port (agent/port.ts) while this engine is the active
  // one with data loaded: the live state, read lazily, and this page's own
  // handlers — the Agent's `refine` is the Refine button. Republished every
  // render, so a call always sees the state on screen.
  useEffect(() => {
    if (!agentLink) return;
    if (!active || !hasContent) {
      // Inactive under the PDF page, this page still renders: leave its port alone.
      agentLink.release("powder");
      return;
    }
    agentLink.publish({
      technique: "powder",
      state: liveState,
      setFixed: (changes) => editRows((s) => withFixed(s, changes)),
      setBackgroundTerms,
      setBackgroundType,
      setMustrain,
      setAnisotropicAdp,
      setSiteTies,
      setCorrections,
      setCalculatedWeights,
      addAntisite,
      ...(onAddStructure ? { addPhase: onAddStructure } : {}),
      setParameterTies,
      applyZeroAdp,
      ...(onInstrumentConstants ? { setInstrumentConstants: onInstrumentConstants } : {}),
      setFitRange: (range) => setFitRange(range ? { min: range.min, max: range.max } : null),
      showPeaks: (peaks) => {
        setAgentPeaks(peaks.length > 0 ? peaks.map((p) => ({ d: p.d, height: p.height, ...(p.near ? { near: p.near } : {}) })) : null);
        if (peaks.length > 0) setPlotMode("curves");
      },
      samplePosterior: async ({ continue: continueRun, steps }) => {
        if (sampleBusy) return "a posterior run is already going";
        if (heldLine) return heldLine;
        if (continueRun && !sample) return "there is no posterior run to continue: sample first";
        setPlotMode("posterior");
        return runSample(continueRun, steps);
      },
      reportInput: reportInputNow,
      refine: runPowder,
      thorough: runThorough,
      probe: (options) => powderFit(options),
      cancel: cancelPowder,
      reset: (ids) => resetPowderParams(ids),
      magnetic: () => magneticHandle.current,
      openStep: (which) => onStep(which),
    });
  });
  useEffect(() => () => agentLink?.release("powder"), [agentLink]);

  // Summary-card content (Structure / Data / Instrument).
  const cell = structure.cell;
  const hexish = Math.abs(cell.a - cell.b) < 1e-4 && cell.gamma === 120;
  const cellStr = hexish
    ? `a ${cell.a.toFixed(5)} · c ${cell.c.toFixed(5)} Å`
    : `a ${cell.a.toFixed(4)} · b ${cell.b.toFixed(4)} · c ${cell.c.toFixed(4)} Å`;
  const isSynthetic = powderSource === SYNTHETIC_SOURCE;

  // Microstructure readout: crystallite size + microstrain from the refined
  // Lorentzian X (size) and Y (strain), each less its row's starting value
  // (the instrument file's X/Y when one was loaded); needs a wavelength, so CW
  // (2θ). The microstrain is ε = π·Y/72000 (β = 4·ε·tanθ, β the Lorentzian
  // FWHM), a quarter of GSAS-II's Mustrain for the same Y
  // (core/diffraction/microstructure.ts). On TOF the
  // readout is the isotropic microstrain row instead (the first branch below).
  const mustrainFromTofRow = pattern.xUnit === "tof" || pattern.radiation.kind === "neutron-tof";
  const mustrainReadout = useMemo(() => {
    // TOF isotropic Mustrain: the `mustrainIso` parameter is µstrain (×10⁻⁶)
    // directly. The row's starting value (buildPowderSpec's flat seed, or a
    // saved fit's value) is taken off in *quadrature* — the TOF strain is
    // Gaussian (variances add), unlike the CW Lorentzian (breadths add).
    if (mustrainFromTofRow) {
      const pm = powderParams.find((p) => p.kind === "mustrainIso");
      if (!pm) return null;
      const muSample = Math.sqrt(Math.max(pm.value * pm.value - pm.initialValue * pm.initialValue, 0));
      // A row edited since the fit has no esd here either (fittedEsds), as in the report.
      const esdMu = fittedEsds(powderParams, powderResult)[pm.id];
      const esdSample = esdMu !== undefined && muSample > 1e-9 ? esdMu * (pm.value / muSample) : undefined;
      return {
        sizeNm: { value: NaN }, sizeAngstrom: { value: NaN },
        strain: { value: muSample * 1e-6 },
        strainPpm: { value: muSample, ...(esdSample !== undefined ? { esd: esdSample } : {}) },
        strainPercent: { value: muSample * 1e-4 },
        sampleX: 0, sampleY: muSample, deconvoluted: true, notes: [],
      };
    }
    if (pattern.xUnit !== "twoTheta") return null;
    const px = powderParams.find((p) => p.kind === "profileX");
    const py = powderParams.find((p) => p.kind === "profileY");
    if (!px && !py) return null;
    const wavelength = pattern.radiation.wavelength;
    const fitted = fittedEsds(powderParams, powderResult);
    const xEsd = fitted[px?.id ?? ""];
    const yEsd = fitted[py?.id ?? ""];
    return extractSizeStrain({
      x: px?.value ?? 0,
      y: py?.value ?? 0,
      wavelength,
      ...(xEsd !== undefined ? { xEsd } : {}),
      ...(yEsd !== undefined ? { yEsd } : {}),
      instrument: { x: px?.initialValue ?? 0, y: py?.initialValue ?? 0 },
    });
  }, [powderParams, mustrainFromTofRow, pattern.xUnit, pattern.radiation, powderResult]);
  // A lab tube's second line, as the model draws it (from the pattern's radiation).
  const kAlpha2 = secondLine(pattern) ? (pattern.radiation as { kAlpha2?: { wavelength: number; ratio: number } }).kAlpha2 : undefined;
  const instParamMeta =
    instrument.kind === "tof"
      ? `difC ${instrument.difC.toFixed(1)}${instrument.difA ? ` · difA ${calNumber(instrument.difA)}` : ""}${instrument.difB ? ` · difB ${calNumber(instrument.difB)}` : ""} · Zero ${calNumber(instrument.zero ?? 0)} µs`
      : `λ ${instrument.wavelength}${kAlpha2 ? ` / ${kAlpha2.wavelength} Å (Kα₂ ${kAlpha2.ratio})` : " Å"}${instrument.zero ? ` · Zero ${instrument.zero}°` : ""}`;
  // Instrument identity: "Beamline · Facility" when the loaded file named a known
  // beamline (the common case). Fall back to the generic mode label + calibration
  // params only when no beamline/facility is recognised.
  const instBeamline = instrumentLoaded ? instrument.name : undefined;
  const instFacility = instrumentLoaded ? instrument.facility : undefined;
  const instIdentified = !!(instBeamline || instFacility);
  // A file that names no beamline: the data file's name may hint at one (PG3_…, NOM_…), shown as a guess.
  const instGuess = instrumentLoaded && !instIdentified ? pageInstrument(pattern, instrument) : null;
  const instTitle = instIdentified
    ? [instBeamline, instFacility].filter(Boolean).join(" · ")
    : instGuess?.guessed ? `${instGuess.name} (guessed from the file name)`
    : instrument.kind === "tof" ? "Time-of-flight" : "Constant wavelength";
  // Title carries the identity ("Beamline · Facility" or the mode); the meta line
  // always shows the key calibration actually loaded — the wavelength for CW
  // (e.g. 11-BM's λ 0.413909 Å), difC/Zero for TOF.
  const instMeta = instParamMeta;
  // Files with several banks, one bank at a time (app/bankChoice.ts): the Data
  // card offers a GSAS histogram's banks, the Instrument card an .instprm's,
  // and says when the instrument is not the data bank's and what the file has
  // that the calculation leaves out.
  const rawInstrumentText = instrumentLoaded ? session.rawInstrument?.text : undefined;
  const instFile = useMemo(() => instrumentFileOf(rawInstrumentText), [rawInstrumentText]);
  const instBankChoices = useMemo(() => instrumentBankOptions(instFile), [instFile]);
  // Banks the file has that could not be read: in no chooser, and said why.
  const instUnread = useMemo(() => unreadBanksNote(instFile), [instFile]);
  const instBank = currentInstrumentBank(instFile, session.rawInstrument, instrument);
  const instAdvice = hasContent ? bankAdvice(instFile, instBank, dataBankRef(dataBank)) : null;
  const instDefaultInUse = defaultInstrumentInUse(session.rawInstrument, instrumentLoaded);
  const validationInstrumentNotes: readonly InstrumentNote[] = [
    ...(instDefaultInUse ? [{ id: "default", line: instDefaultInUse.line, detail: instDefaultInUse.detail }] : []),
    ...(instRejected ? [{ id: "saved-rejected", line: instRejected.line, detail: instRejected.detail }] : []),
    ...(instHold ? [{ id: "hold", line: instHold.line, detail: instHold.detail }] : []),
    ...(instStartingPoint ? [{ id: "starting-point", line: instStartingPoint.line, detail: instStartingPoint.detail, highlight: true }] : []),
  ];
  // An instrument file whose profile is evaluated with its own program's function (app/tofWidthNote.ts):
  // one line on how, and a warning only where the file gives no peak width inside the data's range.
  // Not while the page's values are a reopened project's that the file does not give today: no line then says what the file's profile is.
  const instProfile = instrumentLoaded && !instRejected ? fileProfileCardNote(instrument, instBank) : null;
  const instUnused = instProfile || instRejected ? null : unusedNote(instBank, session.mustrain, instrument);
  const instWidths = useMemo(
    () => tofWidthCardNote({ structure: session.structure, extraPhases: session.extraPhases, pattern, powderParams, powderBindings: session.powderBindings }),
    [session.structure, session.extraPhases, pattern, powderParams, session.powderBindings],
  );
  const instGamma = useMemo(
    () => tofNegativeGammaNote({ structure: session.structure, extraPhases: session.extraPhases, pattern, powderParams, powderBindings: session.powderBindings }),
    [session.structure, session.extraPhases, pattern, powderParams, session.powderBindings],
  );
  // A default instrument file shipped with the app (app/defaultInstruments.ts): offered when the data's own
  // header names its instrument and no instrument is loaded, applied only on the click, and named while in use.
  const instDefaultOffer = useMemo(
    () => (hasContent ? defaultInstrumentOffer({ pattern, rawDataText, instrumentLoaded }) : null),
    [hasContent, pattern, rawDataText, instrumentLoaded],
  );
  const instDefault = defaultInstrumentInUse(session.rawInstrument, instrumentLoaded);
  // The default's text, fetched when it is first offered (a small chunk of its own), to see whether it has the data's bank.
  const [instDefaultText, setInstDefaultText] = useState<{ readonly id: string; readonly text: string } | null>(null);
  useEffect(() => {
    if (!instDefaultOffer) return;
    let live = true;
    instDefaultOffer.load().then((text) => { if (live) setInstDefaultText({ id: instDefaultOffer.id, text }); }, () => undefined);
    return () => { live = false; };
  }, [instDefaultOffer]);
  const instDefaultFile = instDefaultOffer && instDefaultText?.id === instDefaultOffer.id ? instDefaultText.text : null;
  const instDefaultUncovered = instDefaultOffer && instDefaultFile !== null ? defaultUncovered(instDefaultOffer, instDefaultFile, dataBankRef(dataBank)) : null;
  const instOfferControl = !instDefaultOffer || instDefaultFile === null || !onUseDefaultInstrument ? null : instDefaultUncovered ? (
    <div data-testid="instrument-default-uncovered" style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", fontSize: fz.small, color: theme.warnInk }}>
      <span>{instDefaultUncovered.line}</span>
      <InfoBadge width={320} text={instDefaultUncovered.detail} />
    </div>
  ) : (
    <div data-testid="instrument-default-offer" style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", fontSize: fz.small }}>
      <button style={toolbarBtn} onClick={() => onUseDefaultInstrument(instDefaultOffer.id)}>{defaultOfferLabel(instDefaultOffer)}</button>
      <InfoBadge width={320} text={defaultOfferDetail(instDefaultOffer)} />
    </div>
  );
  const noteBox = { display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", fontSize: fz.small, color: theme.warnInk, padding: "4px 8px", borderRadius: 7, background: theme.noteBg, border: `1px solid ${theme.noteBorder}` } as const;
  const instControl = bankFollow || instRejected || instHold || instStartingPoint || instDefault || instBankChoices || instUnread || instAdvice || instUnused || instProfile || instWidths || instGamma ? (
    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      {bankFollow && (
        <div data-testid="instrument-bank-followed" role="status" style={{ ...noteBox, color: theme.noteInk }}>
          <span>{bankFollow.note}</span>
        </div>
      )}
      {instRejected && (
        <div data-testid="instrument-saved-rejected" style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: fz.small, color: theme.warnInk }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <span>{instRejected.line}</span>
            <InfoBadge width={340} text={instRejected.detail} />
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <label style={{ ...toolbarBtn, cursor: "pointer" }}>
              Load instrument…
              <input type="file" accept=".instprm,.prm,.irf,text/plain" style={{ display: "none" }} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onLoadInstrument(f); }} />
            </label>
          </div>
        </div>
      )}
      {instHold && (
        <div data-testid="instrument-bank-hold" style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: fz.small, color: theme.warnInk }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <span>{instHold.line}</span>
            <InfoBadge width={340} text={instHold.detail} />
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <label style={{ ...toolbarBtn, cursor: "pointer" }}>
              {instHold.loadLabel}
              <input type="file" accept=".instprm,.prm,.irf,text/plain" style={{ display: "none" }} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onLoadInstrument(f); }} />
            </label>
            {onStartingPoint && startBank !== null && (
              <>
                <select data-testid="instrument-starting-bank" aria-label="Bank to start from" value={String(startBank)} onChange={(e) => setStartPick({ dataBank: instCoverage!.uncovered.dataBank, bank: Number(e.target.value) })} style={{ ...bgSelect, maxWidth: "100%" }}>
                  {instHold.banks.map((b) => <option key={b.bank} value={b.bank}>{b.label}{b.bank === instHold.closest?.bank && b.difC !== undefined ? " (closest)" : ""}</option>)}
                </select>
                <button style={toolbarBtn} onClick={() => onStartingPoint(startBank)}>{overrideLabel(startBank)}</button>
              </>
            )}
          </div>
        </div>
      )}
      {instStartingPoint && (
        <div data-testid="instrument-starting-point" style={noteBox}>
          <span>{instStartingPoint.line}</span>
          <InfoBadge width={340} text={instStartingPoint.detail} />
        </div>
      )}
      {instDefault && (
        <div data-testid="instrument-default-warning" style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", fontSize: fz.small, color: theme.noteInk }}>
          <span>{instDefault.cardLine}</span>
          <InfoBadge width={340} text={instDefault.cardDetail} />
        </div>
      )}
      {instBankChoices && (
        <BankChooser
          testId="instrument-bank"
          options={instBankChoices}
          value={instBank?.bank ?? null}
          {...(onInstrumentBank ? { onChange: onInstrumentBank } : {})}
          help="This instrument file holds several banks, and the page uses one at a time. It opens on the bank of the loaded data when the file has it, else on its first bank. Choosing another bank builds the profile rows again from that bank's values (one History step)."
        />
      )}
      {instUnread && (
        <div data-testid="instrument-bank-unread" style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", fontSize: fz.small, color: theme.warnInk }}>
          <span>{instUnread.line}</span>
          <InfoBadge width={340} text={instUnread.detail} />
        </div>
      )}
      {instAdvice && !instCoverage && (
        <div data-testid="instrument-bank-advice" style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", fontSize: fz.small, color: theme.warnInk }}>
          <span>{instAdvice.line}</span>
          {instAdvice.offer && onInstrumentBank && (
            <button style={toolbarBtn} onClick={() => onInstrumentBank(instAdvice.offer!.bank)}>{instAdvice.offer.label}</button>
          )}
          <InfoBadge width={300} text={instAdvice.detail} />
        </div>
      )}
      {instProfile && (
        <div data-testid="instrument-profile" style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", fontSize: fz.small, color: theme.secondary }}>
          <span>{instProfile.line}</span>
          <InfoBadge width={340} text={instProfile.detail} />
        </div>
      )}
      {instProfile && instBank?.extras.gsasWarning !== undefined && (
        <div data-testid="instrument-gsas-warning" style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", fontSize: fz.small, color: theme.warnInk }}>
          <span>{prmWarningLine(instBank.extras.gsasWarning)}</span>
        </div>
      )}
      {instGamma && (
        <div data-testid="instrument-gamma" style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", fontSize: fz.small, color: theme.secondary }}>
          <span>{instGamma.line}</span>
          <InfoBadge width={340} text={instGamma.detail} />
        </div>
      )}
      {instWidths && (
        <div data-testid="instrument-widths" style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", fontSize: fz.small, color: theme.noteInk }}>
          <span>{instWidths.line}</span>
          <InfoBadge width={340} text={instWidths.detail} />
        </div>
      )}
      {instUnused && (
        <div data-testid="instrument-unused" style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", fontSize: fz.small, color: theme.secondary }}>
          <span>{instUnused.line}</span>
          <InfoBadge width={320} text={instUnused.detail} />
        </div>
      )}
    </div>
  ) : null;
  // Weight fractions of the phases from the refined scales (multi-phase, after a refinement).
  const phaseFractions = useMemo(
    () => (powderResult && session.extraPhases.length > 0 ? fractionsOf(refinedPhases, powderParams, powderResult) : null),
    [powderResult, session.extraPhases.length, refinedPhases, powderParams],
  );
  const summaryCards: SummaryCardData[] = [
    {
      label: "Structure",
      help: "Load a crystal structure from a CIF. Up to two phases are supported — load a second CIF to add an impurity or secondary phase. Replace CIF… swaps the loaded structure for another file's and keeps the data and instrument.",
      loadLabel: ownStructure ? "Add CIF…" : "Load CIF…",
      accept: ".cif,.mcif,.ins,.res,text/plain",
      onFile: ownStructure ? onAddPhase : onLoadCif,
      ...(ownStructure && onReplaceCif
        ? { secondaryLoad: { label: "Replace CIF…", title: "Replace the loaded structure with another file's (every phase goes; the new file's model starts from its own values). The data and instrument stay, and Back in History returns to the previous structure.", onFile: onReplaceCif } }
        : {}),
      muted: !hasContent || noStructure,
      // Data loaded before any CIF: the placeholder model has no atoms and
      // places no reflection — say so, rather than show it as a parsed phase.
      chip: noStructure ? "⚠ none" : session.extraPhases.length > 0 ? `✓ ${session.extraPhases.length + 1} phases` : "✓ parsed",
      title: !hasContent || noStructure
        ? "No structure loaded"
        : session.extraPhases.length > 0
        ? `${structure.name} + ${session.extraPhases.map((p) => p.name).join(" + ")}`
        : `${structure.name}${structure.spaceGroup.hermannMauguin ? ` · ${structure.spaceGroup.hermannMauguin}` : ""}`,
      meta: !hasContent || noStructure
        ? noStructure ? "Load a CIF: the data have no model to refine yet" : "Load a CIF to begin, or pick a demo"
        : session.extraPhases.length > 0
        ? [structure, ...session.extraPhases].map((p, i) => {
          // After a refinement, each phase's weight fraction (Hill & Howard).
          const w = phaseFractions?.[i];
          return `${p.name} ${p.spaceGroup.hermannMauguin ?? ""}`.trim() + (w ? ` ${formatWt(w)}` : "");
        }).join(" · ")
        : `${cellStr} · V ${cellVolume(structure.cell).toFixed(2)} Å³ · ${structure.sites.length} sites`,
      // The applied magnetic model (an mCIF's, or one the magnetic page put on
      // the pattern): one chip with its k and group, and an × that removes it —
      // its ticks, its share of the calculated pattern and its rows (THY-45).
      ...(magneticSummary
        ? {
            magneticBadge: {
              label: `magnetic · k = ${magneticSummary.kLabel}${magneticSummary.group ? ` · ${magneticSummary.group}` : ""}`,
              title: `Magnetic model: k = ${magneticSummary.kLabel}${magneticSummary.group ? `, ${magneticSummary.group}` : ""}; ${magneticSummary.rows > 0 ? `${magneticSummary.rows} moment row${magneticSummary.rows === 1 ? "" : "s"} (${magneticSummary.free > 0 ? `${magneticSummary.free} free` : "held"}) in the Magnetic group` : "moments held, no rows"}${magneticSummary.inCalc ? "" : "; its moments are zero, so it adds nothing to the calculated pattern"}.`,
              onRemove: () => {
                applyMagneticPreview(null);
                setMessage("Magnetic model removed: its reflection ticks, its contribution to the calculated pattern and its moment rows are gone (undo with History).");
              },
            },
          }
        : {}),
      ...(session.extraPhases.length > 0
        ? {
            // Badge every phase; the primary is the base (no ×), extras are removable.
            phaseBadges: [
              { id: structure.id, label: structure.name || "phase 1", removable: false },
              ...session.extraPhases.map((p) => ({ id: p.id, label: p.name || p.id, removable: true })),
            ],
            onRemovePhase,
          }
        : {}),
      // Once the user has loaded their own structure(s), offer a one-click way
      // back to the empty start page (structures, data and instrument all go).
      ...(ownStructure
        ? { headerControl: <button style={clearStructuresBtn} onClick={onClearStructures} title="Clear the workbench: remove the loaded structure(s), data and instrument, and return to the start page">Clear</button> }
        : {}),
    },
    {
      label: "Data",
      help: "Loads most powder and single-crystal formats from the major facilities (POWGEN/GSAS, FullProf, ILL, .xye, .hkl, …). If your file isn't recognized, contact the author.",
      loadLabel: "Load data…", accept: ".xye,.xy,.dat,.txt,.gr,.sgr,.fgr,.sq,.fq,.hkl,.fcf,.cif,.int,.csv,.gsa,.gss,.gsas,.fxye,.raw,.cwn,.xra,.rawd,text/plain", onFile: onLoadData,
      muted: !hasContent,
      chip: isSynthetic ? "⚠ synthetic" : "✓ loaded",
      chipTone: isSynthetic ? "warn" : "ok",
      title: !hasContent ? "No data loaded" : isSynthetic ? "Synthetic demo pattern" : powderSource,
      meta: !hasContent
        ? "Powder or single crystal"
        : `${pattern.points.length} points · ${UNIT_LABEL[pattern.xUnit]} ${patternExtent.min.toFixed(0)}–${patternExtent.max.toFixed(0)}`,
      ...(hasContent && !isSynthetic && (detection || onOverrideXUnit || dataBankChoices)
        ? {
            control: (
              <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                {dataBankChoices && (
                  <BankChooser
                    testId="data-bank"
                    options={dataBankChoices}
                    value={dataBank?.bankNumber ?? null}
                    {...(onDataBank ? { onChange: onDataBank } : {})}
                    help="This data file holds several banks, and the page reads one at a time (a joint fit of several banks is not available). It opens on the file's first bank, or the bank a project or example saved. Choosing another bank reads that bank in one History step: each bank has its own scale and background (the bank's own when you have been on it, else a fresh start, as that bank loaded onto an empty page gets), and every other refinement value and free, fixed or tied choice is kept; the instrument follows the bank when its file has it, and its rows take that bank's values. The fit window becomes the bank's own when the file stores one (an example or a project can), else the whole data. Nothing is refined until you click Refine."
                  />
                )}
                {bankKept && (
                  <div data-testid="data-bank-kept" role="status" style={{ ...noteBox, color: theme.noteInk }}>
                    <span>{bankKept}</span>
                  </div>
                )}
                {(detection || onOverrideXUnit) && (
                  <UnitDetection
                    unit={pattern.xUnit}
                    detection={detection ?? null}
                    {...(onOverrideXUnit ? { onOverride: onOverrideXUnit } : {})}
                  />
                )}
              </div>
            ),
          }
        : {}),
    },
    {
      label: "Instrument",
      help: "Loads instrument files from the major facilities — GSAS-II .instprm, GSAS .prm, FullProf .irf. If your file isn't recognized, contact the author.",
      loadLabel: "Load instrument…", accept: ".instprm,.prm,.irf,text/plain", onFile: onLoadInstrument,
      muted: !hasContent && !instrumentLoaded,
      chip: instrumentCardChip({ defaultInUse: !!instDefault, instrumentLoaded, tof: powderIsTof }),
      // A reopened project's saved values that the file does not give today: the card is marked and opens on the reason.
      ...(instDefault || instRejected ? { chipTone: "warn" as const } : {}),
      // A TOF page without an instrument has none: never the constant-wavelength placeholder's title and λ.
      title: !instrumentLoaded && (!hasContent || powderIsTof) ? "No instrument loaded" : instDefault ? instDefault.title : instTitle,
      meta: !instrumentLoaded && (!hasContent || powderIsTof) ? "Load .instprm / .prm / .irf" : instMeta,
      ...(bankFollow || instStartingPoint || instRejected ? { highlight: true } : {}),
      ...(instrumentLoaded && instControl ? { control: instControl } : instOfferControl ? { control: instOfferControl } : {}),
    },
  ];

  // Clean start: show the workbench chrome (the load cards) with an empty-state
  // where the plot/parameters go, until a structure + data are loaded.
  if (!hasContent) {
    return (
      <main className="wb-main" style={{ flex: 1, display: active ? undefined : "none" }}>
        <SummaryCards cards={summaryCards} />
        <EmptyWorkbench demos={demos} {...(onLoadDemo ? { onLoadDemo } : {})} {...(onOpenProject ? { onOpenProject } : {})} />
      </main>
    );
  }

  return (
    // Both step panels stay mounted; tabs only toggle visibility, so the
    // magnetic-analysis state (k, framework, group/irrep picks) survives
    // switching to the refinement page and back — and the whole engine stays
    // mounted (hidden) in single-crystal mode so nothing here resets.
    <>
      <main className="wb-main" style={{ flex: 1, display: active && step === 0 ? undefined : "none" }}>
        {renderStep(0)}
      </main>
      <main className="wb-main" style={{ flex: 1, display: active && step === 1 ? undefined : "none" }}>
        {renderStep(1)}
      </main>
    </>
  );

  function renderStep(which: number): JSX.Element {
    switch (which) {
      case 0: { // Setup & refinement: quality rail | plot | parameter panel.
        const cardTitle = plotMode === "structure" ? "Crystal structure — unit cell" : plotMode === "validation" ? "Validation" : plotMode === "posterior" ? "Bayesian posterior — free parameters" : "Powder pattern";
        return (
          <>
            {/* Loaded: the cards are the compact strip, so the plot and the parameters get the height. */}
            <SummaryCards cards={summaryCards} compact />
            <div className="wb-work2">
              <div data-agent-card="pattern" style={{ ...themeCard, padding: space.inset, display: "flex", flexDirection: "column", height: "100%" }}>
                {/* The title row: label, figures, view tabs — the tabs sit here on every tab. */}
                <div className="wb-card-head" style={cardHeadRow}>
                  <div style={cardHeadLead}>
                    <span style={{ ...themeLabel, ...cardHeadLabel }} title={cardTitle}>{cardTitle}</span>
                    {plotMode !== "structure" && (
                      <span style={{ display: "flex", gap: 14, flex: "none", whiteSpace: "nowrap", fontFamily: themeMono, fontSize: 12.5, lineHeight: 1 }}>
                        <span style={{ color: theme.secondary }} title="Weighted profile R for the current parameters, colored by wR/R_exp (Toby 2006)">
                          wR <b style={{ color: qualityInk(liveGof ?? curvesGof) }}>{reflectionOver ? "—" : `${liveWr}%`}</b>
                        </span>
                        {rwpPrimeFigure}
                        <span style={{ color: theme.secondary }} title={gofTitle}>
                          GoF <b style={{ color: qualityInk(shownGof) }}>{shownGof !== null ? shownGof.toFixed(2) : "—"}</b>
                        </span>
                      </span>
                    )}
                  </div>
                  <ViewModeToggle value={plotMode} onChange={(m) => { setFocusPoint(null); setPlotMode(m); }} />
                </div>
                {/* The plot's own toolbar: what acts on the pattern view. */}
                {plotMode === "curves" && (
                  <div className="wb-plot-toolbar" style={plotToolbar}>
                    <AxisUnitToggle units={displayUnits} value={effectiveUnit} onChange={setDisplayUnit} />
                    <CanLinesToggle can={can} />
                    {!tofViewOnly && (
                      <button
                        style={{ ...toolbarBtn, display: "inline-flex", alignItems: "center", gap: 5, ...(fitRangeActive ? {} : { opacity: 0.45, cursor: "default" }) }}
                        disabled={!fitRangeActive}
                        title={fitRangeActive
                          ? "Zoom the plot onto the active fit range"
                          : "Set a fit range first (blue handles), then this zooms the view onto it"}
                        onClick={() => setFocusFitToken((t) => t + 1)}
                      >
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                          <path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7z" />
                          <circle cx="12" cy="12" r="3" />
                        </svg>
                        optimize view
                      </button>
                    )}
                    {!tofViewOnly && fitRangeActive && (
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 7, fontFamily: themeMono, fontSize: 12, color: theme.secondary }} title="The data range used for refinement (set with the blue handles)">
                        fit {displayFitRange.min.toFixed(2)}–{displayFitRange.max.toFixed(2)} {axisShortLabel(effectiveUnit)}
                        <button style={resetRangeBtn} onClick={() => setFitRange(null)} title="Refine over the full pattern again">Reset range</button>
                      </span>
                    )}
                  </div>
                )}
                {(plotMode === "curves" || plotMode === "validation") && wrOffsetNote && (
                  <div data-testid="wr-offset-note" role="note" style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", fontSize: fz.small, color: theme.noteInk, marginBottom: 4 }}>
                    <span>{wrOffsetNote.line}</span>
                    <InfoBadge width={340} text={wrOffsetNote.detail} />
                  </div>
                )}
                {plotMode === "curves" && shortD && (
                  <div data-testid="short-d-note" style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", fontSize: fz.small, color: shortD.warn ? theme.warnInk : theme.secondary, marginBottom: 4 }}>
                    <span>{shortD.line}</span>
                    <InfoBadge width={340} text={shortD.detail} />
                  </div>
                )}
                {(plotMode === "curves" || plotMode === "validation") && leftOut && (
                  <div data-testid="left-out-note" role="note" style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", fontSize: fz.small, color: theme.secondary, marginBottom: 4 }}>
                    <span>{leftOut.line}</span>
                    <InfoBadge width={340} text={leftOut.detail} />
                  </div>
                )}
                {plotMode === "structure" ? (() => {
                  // Multi-phase: a phase picker chooses which unit cell to show.
                  // Use the REFINED phases (parameters applied: cell, positions,
                  // ADPs) so the 3D model tracks the refinement — not the loaded
                  // starting structure. refinedPhases matches [structure,
                  // ...extraPhases] in order/id, so the phase picker is unchanged.
                  const allPhases = refinedPhases;
                  const vIdx = Math.min(viewPhaseIdx, allPhases.length - 1);
                  const viewStructure = allPhases[vIdx]!;
                  const isPrimary = vIdx === 0;
                  return (
                  <>
                    {session.extraPhases.length > 0 && (
                      <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 6, fontSize: 12, color: theme.secondary, fontFamily: themeMono }}>
                        Phase
                        <span style={{ display: "inline-flex", border: `1px solid ${theme.border}`, borderRadius: 6, overflow: "hidden" }}>
                          {allPhases.map((ph, i) => (
                            <button
                              key={ph.id}
                              onClick={() => setViewPhaseIdx(i)}
                              style={{ border: "none", padding: "1px 9px", fontSize: 11.5, fontFamily: "inherit", cursor: "pointer", background: i === vIdx ? theme.primary : "#fff", color: i === vIdx ? "#fff" : theme.ink }}
                            >
                              {ph.name || `phase ${i + 1}`}
                            </button>
                          ))}
                        </span>
                      </div>
                    )}
                    <Suspense fallback={<div style={{ flex: 1, minHeight: 360, display: "grid", placeItems: "center", color: theme.secondary, fontSize: 13 }}>Loading 3D viewer…</div>}>
                      <StructureView
                        key={viewStructure.id}
                        structure={viewStructure}
                        {...(isPrimary && sessionMoments ? { moments: sessionMoments } : {})}
                        {...(isPrimary && liveMagnetic?.propagation[0] ? { propagation: liveMagnetic.propagation[0] } : {})}
                        {...(isPrimary && session.magnetic?.operations ? { magneticOperations: session.magnetic.operations } : {})}
                        exports={[viewerCifExport(viewStructure, isPrimary)]}
                      />
                    </Suspense>
                    <p style={{ marginTop: 8, fontSize: 12, color: theme.secondary }}>
                      {viewStructure.name || "Structure"}
                      {viewStructure.spaceGroup.hermannMauguin ? ` · ${viewStructure.spaceGroup.hermannMauguin}` : ""}
                      {` · ${viewStructure.sites.length} site${viewStructure.sites.length === 1 ? "" : "s"}`}
                    </p>
                  </>
                  );
                })() : limitLine && plotMode === "validation" ? (
                  // Past the reflection limit (app/reflectionLimit.ts): the sentence in place of the Validation view.
                  <div style={{ flex: 1, minHeight: 0 }}>
                    <div data-testid="reflection-limit" role="status" style={limitBox}>{limitLine}</div>
                  </div>
                ) : plotMode === "validation" ? (
                  <div style={{ flex: 1, minHeight: 0, overflowY: "auto" }}>
                    <QualityPanel
                      structure={structure}
                      extraPhases={session.extraPhases}
                      pattern={pattern}
                      params={powderParams}
                      bindings={pBindings}
                      profile={session.powderProfile}
                      magnetic={session.magnetic ?? null}
                      curves={curves}
                      include={validationInclude}
                      {...(curvesD ? { d: curvesD } : {})}
                      phaseTicks={phaseTicks}
                      toDisplay={toDisplayX}
                      displayLabel={displayXLabel}
                      result={powderResult}
                      onLocateReflection={(row) => {
                        setHighlight({ hkl: `${row.h} ${row.k} ${row.l}`, kind: row.kind, ...(row.phaseId !== undefined ? { phaseId: row.phaseId } : {}) });
                        setFocusPoint(null);
                        setPlotMode("curves");
                        setFocusPeakToken((t) => t + 1);
                      }}
                      onLocateX={(x) => {
                        setFocusPoint((f) => ({ x: toDisplayX(x), token: (f?.token ?? 0) + 1 }));
                        setPlotMode("curves");
                      }}
                      onAction={(a) => {
                        switch (a.kind) {
                          case "refine":
                            if (!busy && !tofViewOnly && !heldLine) void runPowder();
                            break;
                          case "check":
                            if (a.action === "export-gsas2") exportBundle("gsas2");
                            else if (a.action === "export-fullprof") exportBundle("fullprof");
                            else setPlotMode("posterior");
                            break;
                          case "parameters":
                            // Open the group in the panel; the rows are the user's to free.
                            setRevealGroup((r) => ({ group: a.group, token: (r?.token ?? 0) + 1 }));
                            break;
                          case "pattern":
                            setFocusPoint((f) => ({ x: toDisplayX(a.x), token: (f?.token ?? 0) + 1 }));
                            setPlotMode("curves");
                            break;
                          case "magnetic":
                            onStep(1);
                            setMessage("Refined structure passed to the magnetic symmetry analysis — k-search and symmetry now use the current parameter values.");
                            break;
                          case "evidence":
                            break;
                        }
                      }}
                      canRefine={!busy && !tofViewOnly && !heldLine}
                      instrumentNotes={validationInstrumentNotes}
                      fitRange={fitRangeActive ? { min: fitRange!.min, max: fitRange!.max } : null}
                      refinedPhases={refinedPhases}
                      axis={axisCtx}
                      restraints={restraintReq.restraints ?? NO_RESTRAINTS}
                      zeroAdp={zeroAdp}
                      backgroundTerms={session.backgroundTerms}
                      backgroundType={session.powderProfile.backgroundType ?? "chebyshev"}
                      gof={shownGof}
                      snapshot={snapshotHolds(page)}
                      history={stepHistory?.history ?? null}
                      openSections={validationOpen}
                      onToggleSection={(s) => setValidationOpen((o) => {
                        const next = new Set(o);
                        if (next.has(s)) next.delete(s);
                        else next.add(s);
                        return next;
                      })}
                    />
                    <CanLinesSection
                      can={can}
                      phaseTicks={phaseTicks}
                      onLocateX={(x) => {
                        can.setOn(true);
                        setFocusPoint((f) => ({ x: toDisplayX(x), token: (f?.token ?? 0) + 1 }));
                        setPlotMode("curves");
                      }}
                    />
                  </div>
                ) : plotMode === "posterior" ? (
                  <div style={{ flex: 1, minHeight: 0, overflowY: "auto" }}>
                    <PosteriorPanel
                      result={sample?.result ?? null}
                      busy={sampleBusy}
                      progress={sampleProgress}
                      onRun={(continueRun) => void runSample(continueRun)}
                      onStop={stopSample}
                      hasRefined={powderResult !== null}
                      blockedReason={lock.sample ?? heldLine}
                      labels={new Map(powderParams.map((p) => [p.id, p.label]))}
                    />
                  </div>
                ) : (
                  <>
                    {/* Past the reflection limit: the sentence over the observed points, whose window handles stay to narrow it. */}
                    {limitLine && <div data-testid="reflection-limit" role="status" style={{ ...limitBox, marginBottom: 6 }}>{limitLine}</div>}
                    <WorkbenchPlot
                      curves={plotCurves}
                      observedOnly={!!limitLine}
                      xLabel={displayXLabel}
                      viewKey={plotViewKey}
                      ariaLabel="Powder pattern: observed, calculated and difference"
                      fitRange={displayFitRange}
                      phases={can.ticks.length > 0 ? [...phaseTicks, ...can.ticks] : phaseTicks}
                      {...(can.marks.length > 0 ? { diffMarks: can.marks } : {})}
                      focusFitToken={focusFitToken}
                      focusPeakToken={focusPeakToken}
                      focusPoint={focusPoint}
                      highlight={highlight}
                      onHighlight={setHighlight}
                      {...(agentPeakMarks.length > 0 ? { foundPeaks: agentPeakMarks, foundStyle: { label: agentPeakMarks.some((p) => !p.near) ? "unexplained" : "residual peak", color: theme.flag, guides: true } } : {})}
                      {...(tofViewOnly ? {} : { onFitRangeChange: setFitRangeFromDisplay })}
                    />
                    {can.on && <div style={{ marginTop: 6 }}><CanScaleRow can={can} /></div>}
                    {agentPeakMarks.length > 0 && (
                      <div style={{ display: "flex", alignItems: "center", gap: 6, rowGap: 4, marginTop: 6, fontSize: 12, color: theme.secondary, flexWrap: "wrap" }}>
                        <span style={{ color: theme.flag, fontWeight: 600 }} title="Residual peaks the Agent found (find_unexplained_peaks). Filled ▽: between every phase's reflections — intensity no phase explains. Hollow ▽: on a known reflection — a misfit of that reflection. Cleared at the next refinement.">
                          {(() => {
                            const beside = agentPeakMarks.filter((p) => p.near?.startsWith("beside")).length;
                            const on = agentPeakMarks.filter((p) => p.near && !p.near.startsWith("beside")).length;
                            const free = agentPeakMarks.length - on - beside;
                            return [free > 0 ? `▼ ${free} unexplained` : null, on > 0 ? `▽ ${on} on a known reflection` : null, beside > 0 ? `▽ ${beside} beside one` : null].filter(Boolean).join(" · ");
                          })()}
                        </span>
                        {agentPeakMarks.map((p) => (
                          <button
                            key={p.d}
                            type="button"
                            title={`Zoom to d = ${p.d.toFixed(4)} Å${p.near ? ` — on ${p.near}, a misfit of that reflection` : " — between the reflections"}`}
                            onClick={() => setFocusPoint((f) => ({ x: p.x, token: (f?.token ?? 0) + 1 }))}
                            style={{ border: `1px solid ${p.near ? theme.border : theme.flag}`, background: theme.surface, borderRadius: 999, padding: "1px 8px", fontSize: 12, fontFamily: themeMono, color: p.near ? theme.secondary : theme.ink, cursor: "pointer" }}
                          >
                            d {p.d.toFixed(3)} Å{p.near ? ` · ${p.near}` : ""}
                          </button>
                        ))}
                        <button type="button" onClick={() => setAgentPeaks(null)} style={{ ...resetRangeBtn }}>Clear</button>
                      </div>
                    )}
                    {tofViewOnly && (
                      <p style={{ marginTop: 6, fontSize: 12, color: theme.secondary }}>
                        {session.powderOverlay
                          ? "Observed (points) with GSAS-II fit overlay."
                          : "Observed TOF pattern — view-only (load a TOF instrument with difC to refine)."}
                      </p>
                    )}
                    {!tofViewOnly && mustrainReadout && (mustrainReadout.strainPpm.value > 0 || mustrainReadout.sampleY !== 0) && (
                      <div style={{ display: "flex", alignItems: "center", gap: 14, rowGap: 5, marginTop: 6, fontSize: 12, color: theme.secondary, fontFamily: themeMono, flexWrap: "wrap" }} title={mustrainFromTofRow ? MICROSTRAIN_TITLE_TOF : MICROSTRAIN_TITLE_CW}>
                        <span style={themeLabel}>Microstructure</span>
                        <span>microstrain ≈ <b style={{ color: theme.ink }}>{mustrainReadout.strainPpm.value.toFixed(0)}</b>×10⁻⁶ ({mustrainReadout.strainPercent.value.toFixed(3)}%)
                          {mustrainReadout.strainPpm.esd !== undefined ? ` ± ${mustrainReadout.strainPpm.esd.toFixed(0)}` : ""}</span>
                        {Number.isFinite(mustrainReadout.sizeNm.value) && mustrainReadout.sizeNm.value > 0 && (
                          <span>size ≈ <b style={{ color: theme.ink }}>{mustrainReadout.sizeNm.value.toFixed(0)}</b> nm</span>
                        )}
                      </div>
                    )}
                    {!tofViewOnly && hasSharedSite && (
                      <div style={{ display: "flex", alignItems: "center", gap: 12, rowGap: 5, marginTop: 6, fontSize: 12, color: theme.secondary, flexWrap: "wrap" }}>
                        <span style={{ ...themeLabel, marginRight: 2 }} title="Atoms sharing one crystallographic site (occupancy disorder)">Shared site</span>
                        <label style={{ display: "inline-flex", alignItems: "center", gap: 4, cursor: "pointer" }}>
                          <input type="checkbox" checked={session.siteTies.positions ?? true} onChange={(e) => setSiteTies({ positions: e.target.checked })} />
                          tie position
                        </label>
                        <label style={{ display: "inline-flex", alignItems: "center", gap: 4, cursor: "pointer" }}>
                          <input type="checkbox" checked={session.siteTies.adp ?? true} onChange={(e) => setSiteTies({ adp: e.target.checked })} />
                          tie ADP
                        </label>
                        <label style={{ display: "inline-flex", alignItems: "center", gap: 4, cursor: "pointer" }} title="Each element on two or more sites keeps its total in the cell, so atoms exchange between sites (anti-site disorder, spinel inversion) while the formula stays">
                          <input type="checkbox" checked={session.siteTies.composition ?? false} onChange={(e) => setSiteTies({ composition: e.target.checked })} />
                          hold composition
                        </label>
                      </div>
                    )}
                  </>
                )}
              </div>
              {/* The right column is the parameter card alone: the step history
                  is the header's History menu, so a long parameter list keeps
                  the whole column. */}
              <ParameterPanel
                params={powderParams}
                esd={powderResult ? shownEsds(powderParams, powderResult) : undefined}
                reveal={revealGroup}
                onChange={patchPowder}
                onRefine={() => runPowder()}
                onThorough={() => runThorough()}
                thoroughMode={powderResult ? "escape" as const : "prefit" as const}
                onCancel={cancelPowder}
                onReset={resetPowderParams}
                onMagnetic={() => {
                  onStep(1);
                  setMessage("Refined structure passed to the magnetic symmetry analysis — k-search and symmetry now use the current parameter values.");
                }}
                busy={busy}
                result={powderResult}
                disabled={tofViewOnly}
                blockedReason={lock.refine ?? heldLine}
                highlight={bankFollow}
                shown={active && step === 0}
                warnings={occupancyWarnings}
                notice={<>
                  {/* A saved k row off its model's commensurate k: at the top of the panel, whatever rows carry k (task 041, round 2). */}
                  {savedKOff && (
                    <div data-testid="saved-k-off" style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", padding: "4px 0" }}>
                      <span style={themeLabel}>{savedKOff.line}</span>
                      <button style={toolbarBtn} onClick={() => restoreModelK(savedKOff)} title="The row goes back to the commensurate k it was built at and is held: a commensurate k is held, never refined">{savedKOff.label}</button>
                    </div>
                  )}
                  <ZeroAdpNotice proposals={zeroAdp.proposals} applied={zeroAdp.applied} busy={busy} onApply={applyZeroAdp} onRelease={releaseZeroAdp} result={powderResult} parameters={powderParams} />
                </>}
                frameworkControls={tofViewOnly ? undefined : <WeightsSwitch on={!!session.powderProfile.calculatedWeights} notRawCounts={weightsRefused} onChange={setCalculatedWeights} />}
                groupControls={tofViewOnly ? undefined : {
                  "Instrument / profile": (
                    <CorrectionControls corrections={session.corrections} twoTheta={session.pattern.xUnit === "twoTheta"} onChange={setCorrections} />
                  ),
                  "Background": (
                    <>
                      <span style={themeLabel}>function</span>
                      <select value={session.powderProfile.backgroundType ?? "chebyshev"} onChange={(e) => setBackgroundType(e.target.value as BackgroundType)} style={bgSelect}>
                        <option value="chebyshev">Chebyshev</option>
                        <option value="cosine">Cosine (Fourier)</option>
                        <option value="powerSeries">Power series</option>
                        <option value="linInterpolate">Linear interpolate</option>
                        <option value="logInterpolate">Log interpolate</option>
                      </select>
                      <label style={{ display: "flex", alignItems: "center", gap: 4 }}>
                        terms
                        <BackgroundTermsInput terms={session.backgroundTerms} onChange={setBackgroundTerms} />
                      </label>
                    </>
                  ),
                  ...(sharedSiteList.length > 0 ? {
                    // Each shared site's occupancies sum to its total by a tie (the last follows the others).
                    Occupancy: <SiteTotals sites={sharedSiteList} totals={session.siteTies.totals ?? {}} onChange={(key, total) => change((s, inst) => withSiteTotal(s, key, total, inst))} disabled={busy} />,
                  } : {}),
                  "ADPs (thermal)": (
                    <label style={{ display: "inline-flex", alignItems: "center", gap: 5, cursor: "pointer" }} title="Refine the anisotropic U tensor. Each site's U is seeded from its current B_iso; symmetry fixes which components are free. Turn on after an isotropic fit converges.">
                      <input type="checkbox" checked={hasTensorAdp(session.structure)} onChange={(e) => setAnisotropicAdp(e.target.checked)} />
                      anisotropic (U tensor)
                    </label>
                  ),
                  "Microstructure": (
                    <>
                      <span style={themeLabel}>model</span>
                      <select
                        value={session.mustrain ?? "isotropic"}
                        onChange={(e) => setMustrain(e.target.value as MustrainModel)}
                        style={bgSelect}
                        title="Isotropic uses the Lorentzian Y (always present); uniaxial and generalized add anisotropic microstrain rows — free them after the isotropic profile converges."
                      >
                        <option value="isotropic">isotropic</option>
                        {session.pattern.xUnit === "twoTheta" && <option value="uniaxial">uniaxial</option>}
                        <option value="generalized">generalized</option>
                      </select>
                    </>
                  ),
                }}
              />
            </div>
          </>
        );
      }
      case 1:
        // Title row + working row (.wb-mag-page, workbench.css): the row gets
        // the leftover height so it fills the window and its two columns end
        // on one line; a narrow window stacks and scrolls the page instead.
        return (
          <div className="wb-mag-page">
            {/* Outside any card, so flush on the column edge: no padding of its own. */}
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <h2 style={{ ...h2, margin: 0, fontSize: 15 }}>Magnetic symmetry analysis</h2>
              <span style={{ fontSize: 12.5, color: theme.secondary, fontFamily: themeMono }}>
                {structure.name || "structure"}
                {structure.spaceGroup.hermannMauguin ? ` · ${structure.spaceGroup.hermannMauguin}` : ""}
                {" · refined values"}
              </span>
              <InfoBadge
                width={320}
                text="Commensurate single-k workflow on the refined atomic structure: pick the magnetic ion(s), set or search the propagation vector k, choose a symmetry framework, select a magnetic space group, then preview and refine its symmetry-allowed moments. “Continue in refinement page” fits nuclear + magnetic together. The pattern and 3D model on the left update live as you click candidates."
              />
            </div>
            <KSearchPanel
              xray={pattern.radiation.kind === "xray"}
              key={structureGeneration}
              onNotice={reportExportStopped}
              structure={refinedStructure}
              residualPeaks={residualPeaks}
              {...(nuclearResidualPeaks ? { nuclearResidualPeaks } : {})}
              applied={magneticSummary ? { kLabel: magneticSummary.kLabel, group: magneticSummary.group, inCalc: magneticSummary.inCalc } : null}
              onAddManualPeak={addManualPeak}
              onRemoveManualPeak={removeManualPeak}
              pattern={pattern}
              {...(fitRangeActive ? { fitRange: { min: fitRange!.min, max: fitRange!.max } } : {})}
              {...(magneticPatternView ? { patternView: magneticPatternView } : {})}
              patternQuality={magneticQuality}
              {...(magneticFitChip ? { patternFitChip: magneticFitChip } : {})}
              {...(tofViewOnly ? {} : { onFocusFit: () => setFocusFitToken((t) => t + 1) })}
              focusFitToken={focusFitToken}
              // Held on a data bank the instrument file has no bank for, as Refine is (app/bankFollow.ts), or past the reflection limit.
              {...(limitLine ? { fitHeld: { line: limitLine, detail: limitLine } } : instRejected ? { fitHeld: { line: instRejected.line, detail: instRejected.detail } } : instHold ? { fitHeld: { line: instHold.line, detail: instHold.detail } } : { magneticFit: powderMagneticFit })}
              baselineAgreement={nuclearWr}
              nuclearValues={momentRoundRows}
              onMomentFit={takeMomentRoundRows}
              preselect={session.magnetic ?? null}
              onApply={applyMagneticPreview}
              onContinue={continueRefinementWithMagnetic}
              allowRefineK
              onReportModel={publishExploration}
              agentHandleRef={magneticHandle}
            />
          </div>
        );
      default:
        return <div />;
    }
  }
}

/**
 * Judge a fit by wR relative to R_exp — the ratio *is* the GoF (Toby 2006,
 * "R factors in Rietveld analysis", Powder Diffr. 21, 67: the absolute wR
 * depends on background and counting statistics; only the comparison with
 * R_exp is meaningful). Bands: ≈1–1.5 good (green), 1.5–2.5 mediocre (amber),
 * > 2.5 poor (red); below 1 the σ's are overestimated or the fit is
 * over-parameterized (amber, not green — "too good" is a warning).
 */
function qualityInk(gof: number | null): string {
  if (gof === null || !Number.isFinite(gof)) return theme.secondary;
  if (gof < 1) return theme.noteInk;
  if (gof <= 1.5) return theme.okInk;
  if (gof <= 2.5) return theme.noteInk;
  return theme.warnInk;
}

function QualityPanel({
  structure,
  extraPhases,
  pattern,
  params,
  bindings,
  profile,
  magnetic,
  curves,
  include,
  d,
  phaseTicks,
  toDisplay,
  displayLabel,
  result,
  onLocateReflection,
  onLocateX,
  onAction,
  canRefine,
  instrumentNotes,
  fitRange,
  refinedPhases,
  axis,
  restraints,
  zeroAdp,
  backgroundTerms,
  backgroundType,
  gof,
  snapshot,
  history,
  openSections,
  onToggleSection,
}: {
  structure: StructureModel;
  /** Secondary crystallographic phases — decomposed alongside the primary so an
   *  overlapping impurity peak's counts are not credited to the primary phase. */
  extraPhases?: readonly StructureModel[];
  pattern: PowderPattern;
  params: readonly RefinementParameter[];
  bindings: readonly ParameterBinding[];
  profile: PowderProfile;
  /** Magnetic model, if any — its satellites join the reflection list. */
  magnetic?: MagneticModel | null;
  /** The page's curves (native x; total calc, background included). */
  curves: { readonly x: number[]; readonly yObs: number[]; readonly yCalc: number[]; readonly yBackground?: number[] };
  /** Points the fit uses. */
  include: readonly boolean[];
  /** d-spacing of every point, when the axis converts. */
  d?: readonly number[];
  phaseTicks: readonly PhaseTicks[];
  toDisplay: (x: number) => number;
  displayLabel: string;
  result: RefinementResult | null;
  onLocateReflection: (row: ReflectionObsCalc) => void;
  onLocateX: (x: number) => void;
  onAction: (action: ValidationAction) => void;
  /** The page can refine now (no fit running, not a view-only pattern, no data bank the instrument file lacks). */
  canRefine: boolean;
  /** The Instrument card's statements on the instrument's standing, repeated over the verdict. */
  instrumentNotes: readonly InstrumentNote[];
  /** Active fit window (pattern x-unit); reflections outside it are left out. */
  fitRange?: { min: number; max: number } | null;
  /** Every phase with the current values applied (primary first). */
  refinedPhases: readonly StructureModel[];
  axis: AxisContext;
  /** The occupancy restraints the next refinement fits with. */
  restraints: readonly LinearRestraint[];
  /** The B-at-0 rule's proposals and the fixes in force. */
  zeroAdp: { readonly proposals: readonly ZeroAdpProposal[]; readonly applied: readonly ZeroAdpFix[] };
  backgroundTerms: number;
  backgroundType: BackgroundType;
  /** The GoF the card's header shows. */
  gof: number | null;
  /** The page shows the converged snapshot it opened on. */
  snapshot: boolean;
  /** The step History: the method's stages a converged refinement on its path covered. */
  history: ProjectHistory | null;
  openSections: ReadonlySet<EvidenceSection>;
  onToggleSection: (section: EvidenceSection) => void;
}): JSX.Element {
  // σ as the engine weights the points (data σ, else counting statistics; raw counts by the curve on screen with that switch on).
  const selection = useMemo(() => selectPoints(pattern.points.map((p) => p.yObs), pattern.points), [pattern]);
  const sigma = useMemo(() => curveSigma(selection, curves.yObs, curves.yCalc, profile.calculatedWeights), [selection, curves, profile.calculatedWeights]);
  // The Rietveld partition with the fit's χ² attributed to every reflection.
  // With impurity phases it splits each point among every phase's peaks.
  const phasesKey = (extraPhases ?? []).map((p) => p.id).join(",");
  const reflections = useMemo(
    () => powderReflectionObsCalc(structure, pattern, params, bindings, profile, magnetic ?? null, fitRange ?? null, extraPhases ?? [], "rietveld", {
      yCalc: curves.yCalc, sigma, include,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [structure, phasesKey, pattern, params, bindings, profile, magnetic, fitRange?.min, fitRange?.max, curves.yCalc, sigma, include],
  );
  const nParams = params.filter((p) => !p.fixed && !p.expression).length;
  // The page as the Agent's tools read it (agent/port.ts PowderLiveState, the
  // same fields built the same way): the view's causes and findings are those
  // diagnose_fit and assess_refinement give on this page (powderJudgment.ts).
  const page = useMemo<JudgedPage>(() => ({
    structure,
    extraPhases: extraPhases ?? [],
    refinedPhases,
    pattern,
    parameters: params,
    bindings,
    profile,
    magnetic: magnetic ?? null,
    result,
    fitRange: fitRange ? { min: fitRange.min, max: fitRange.max } : null,
    curves,
    d: d ?? null,
    axis,
    observationCount: observationsIn(curves, fitRange ?? null, { structure, extraPhases: extraPhases ?? [], pattern, powderParams: params, powderBindings: bindings }),
    restraints,
    zeroAdp,
    settings: { backgroundTerms, backgroundType },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the window's ends stand for fitRange
  }), [structure, extraPhases, refinedPhases, pattern, params, bindings, profile, magnetic, result, fitRange?.min, fitRange?.max, curves, d, axis, restraints, zeroAdp, backgroundTerms, backgroundType]);
  // The method's stages done, as the Agent counts them (agent/executorRecord.ts
  // syncStages): from the History when there is one, else what the fit on
  // screen refined; a converged snapshot counts the blocks it had free.
  const stagesDone = useMemo(() => {
    const onPath = stagesOnPath("powder", history, { parameters: params, result })
      ?? (result?.status === "converged" ? stagesCovered("powder", params.filter((p) => result.esd[p.id] !== undefined), params) : []);
    const fromSnapshot = snapshot ? stagesCovered("powder", params.filter((p) => !p.fixed && !p.expression), params) : [];
    return [...new Set([...onPath, ...fromSnapshot])];
  }, [history, params, result, snapshot]);

  // Rendered inside the pattern-plot card's "Validation" view mode; the toggle
  // labels it, so no heading here.
  return (
    <PowderValidationView
      x={curves.x}
      yObs={curves.yObs}
      yCalc={curves.yCalc}
      {...(curves.yBackground && curves.yBackground.length === curves.x.length ? { yBackground: curves.yBackground } : {})}
      sigma={sigma}
      include={include}
      {...(d ? { d } : {})}
      nParams={nParams}
      reflections={reflections}
      phaseTicks={phaseTicks}
      toDisplay={toDisplay}
      displayLabel={displayLabel}
      result={result}
      parameters={params}
      page={page}
      {...(gof !== null ? { gof } : {})}
      snapshot={snapshot}
      stagesDone={stagesDone}
      onLocateReflection={onLocateReflection}
      onLocateX={onLocateX}
      onAction={onAction}
      canRefine={canRefine}
      instrumentNotes={instrumentNotes}
      canExport
      openSections={openSections}
      onToggleSection={onToggleSection}
    />
  );
}

function AxisUnitToggle({
  units,
  value,
  onChange,
}: {
  units: readonly DisplayUnit[];
  value: DisplayUnit;
  onChange: (u: DisplayUnit) => void;
}): JSX.Element | null {
  if (units.length <= 1) return null;
  return (
    <div style={{ display: "inline-flex", gap: 2, background: theme.chipBg, border: `1px solid ${theme.border}`, borderRadius: 8, padding: 2 }}>
      {units.map((u) => (
        <button
          key={u}
          onClick={() => onChange(u)}
          title={axisLabel(u)}
          style={{
            border: "none",
            borderRadius: 6,
            padding: "3px 11px",
            fontSize: 11,
            fontWeight: 600,
            cursor: "pointer",
            fontFamily: themeMono,
            background: u === value ? theme.primary : "transparent",
            color: u === value ? "#fff" : theme.secondary,
          }}
        >
          {axisShortLabel(u)}
        </button>
      ))}
    </div>
  );
}

function ViewModeToggle({
  value,
  onChange,
}: {
  value: "curves" | "structure" | "validation" | "posterior";
  onChange: (m: "curves" | "structure" | "validation" | "posterior") => void;
}): JSX.Element {
  return (
    <SegmentedToggle
      options={[
        { id: "curves", label: "Refinement", title: "Observed vs calculated pattern" },
        { id: "validation", label: "Validation", title: "Verdict, agreement, where the misfit is (normalized residual, cumulative χ², worst peaks) and convergence" },
        { id: "structure", label: "3D Model", title: "3D crystal-structure model" },
        { id: "posterior", label: "Posterior", title: "Bayesian posterior of the free parameters (ensemble MCMC) — credible intervals, convergence diagnostics, and the posterior-vs-esd check" },
      ] as const}
      value={value}
      onChange={onChange}
    />
  );
}

const h2: React.CSSProperties = { margin: "0 0 12px", fontSize: 16, fontWeight: 700, color: theme.ink };
const clearStructuresBtn: React.CSSProperties = { border: `1px solid ${theme.control}`, background: "#fff", borderRadius: 7, padding: "3px 10px", fontSize: 11.5, color: theme.secondary, cursor: "pointer" };
/** Sample and geometry corrections: each box adds its rows (fixed; free them to refine). */
function CorrectionControls({ corrections, twoTheta, onChange }: {
  corrections: SampleCorrections | undefined;
  twoTheta: boolean;
  onChange: (update: CorrectionsUpdate) => void;
}): JSX.Element {
  const peak = new Set(corrections?.peak ?? []);
  const [axisText, setAxisText] = useState((corrections?.preferredOrientation ?? [0, 0, 1]).join(" "));
  const axis = (): [number, number, number] | null => {
    const v = axisText.trim().split(/[\s,]+/).map(Number);
    return v.length === 3 && v.every((x) => Number.isInteger(x)) && v.some((x) => x !== 0) ? [v[0]!, v[1]!, v[2]!] : null;
  };
  const togglePeak = (id: PeakCorrectionId, on: boolean): void => {
    const next = new Set(peak);
    if (on) next.add(id); else next.delete(id);
    onChange({ peak: PEAK_CORRECTION_IDS.filter((x) => next.has(x)) });
  };
  const LABEL: Record<PeakCorrectionId, [string, string]> = {
    displacement: ["displacement", "Flat-plate sample displacement: Δ2θ ∝ cosθ (correlates with the zero and the cell)"],
    transparency: ["transparency", "Flat-plate transparency: Δ2θ ∝ sin2θ, for a weakly absorbing sample"],
    absorption: ["μR", "Debye–Scherrer (capillary) absorption μR: low-angle intensity"],
    roughness: ["roughness", "Suortti surface roughness: a flat-plate X-ray low-angle intensity deficit"],
  };
  const box = (checked: boolean, label: string, title: string, set: (on: boolean) => void): JSX.Element => (
    <label key={label} style={{ display: "inline-flex", alignItems: "center", gap: 4, cursor: "pointer" }} title={title}>
      <input type="checkbox" checked={checked} onChange={(e) => set(e.target.checked)} />
      {label}
    </label>
  );
  return (
    <span style={{ display: "inline-flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
      <span style={themeLabel}>corrections</span>
      {twoTheta && box(!!corrections?.asymmetry, "asymmetry", "Finger–Cox–Jephcoat axial-divergence asymmetry (S/L, H/L): low-angle peaks", (on) => onChange({ asymmetry: on }))}
      {PEAK_CORRECTION_IDS.filter((id) => twoTheta || id === "absorption").map((id) => box(peak.has(id), LABEL[id][0], LABEL[id][1], (on) => togglePeak(id, on)))}
      <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }} title="March–Dollase preferred orientation along a reciprocal-lattice direction h k l">
        {box(!!corrections?.preferredOrientation, "texture", "March–Dollase preferred orientation", (on) => {
          const a = axis();
          if (on && a) onChange({ preferredOrientation: a });
          if (!on) onChange({ preferredOrientation: null });
        })}
        <input value={axisText} onChange={(e) => setAxisText(e.target.value)} onBlur={() => { const a = axis(); if (a && corrections?.preferredOrientation) onChange({ preferredOrientation: a }); }} style={{ ...bgTermsInput, width: 52 }} aria-label="Preferred-orientation axis h k l" />
      </span>
    </span>
  );
}

/**
 * The background's coefficient count. A count applies as it is typed or
 * stepped; an entry that is none (backgroundTermsEntry: the field emptied to
 * retype it, 0) waits, and blur puts the count back. Applied, the emptied
 * field's 0 removed every background row, and with them the Background group
 * and this field, from the parameter panel.
 */
function BackgroundTermsInput({ terms, onChange }: { terms: number; onChange: (n: number) => void }): JSX.Element {
  const [buf, setBuf] = useState<string | null>(null);
  return (
    <input
      type="number"
      min={BACKGROUND_TERMS.min}
      max={BACKGROUND_TERMS.max}
      step={1}
      value={buf ?? String(terms)}
      onChange={(e) => {
        const n = backgroundTermsEntry(e.target.value);
        setBuf(n === null ? e.target.value : null);
        if (n !== null && n !== terms) onChange(n);
      }}
      onBlur={() => setBuf(null)}
      style={bgTermsInput}
    />
  );
}

/** The reflection limit's sentence in the plot and Validation areas (app/reflectionLimit.ts). */
const limitBox: React.CSSProperties = {
  padding: "8px 12px", fontSize: fz.small, lineHeight: 1.5, color: theme.warnInk, background: theme.warnBg, border: `1px solid ${theme.warnBorder}`, borderRadius: 7,
};
const bgSelect: React.CSSProperties = { border: `1px solid ${theme.control}`, background: "#fff", borderRadius: 7, padding: "2px 6px", fontSize: 12, color: theme.ink, cursor: "pointer" };
const bgTermsInput: React.CSSProperties = { width: 44, border: `1px solid ${theme.control}`, borderRadius: 7, padding: "2px 6px", fontSize: 12, fontFamily: themeMono };

/**
 * Data card footer: how the x-unit was resolved, and the override.
 *
 * The resolver follows a priority chain (override → file header → instrument →
 * filename → value range) and reports which link decided, with what confidence
 * and why — showing it is what keeps the unit from being a silent guess. A
 * heuristic result is the one that most deserves a second look, so it is
 * flagged; every result can be overruled.
 *
 * The override is a genuine RE-LOAD of the same file under the chosen unit: the
 * radiation, profile shape and parameter set all follow from it.
 */
/** A multi-bank file's banks: the one in use, and the others to switch to. */
function BankChooser({ options, value, onChange, help, testId }: {
  options: readonly BankOption[];
  value: number | null;
  onChange?: (bank: number) => void;
  help: string;
  testId: string;
}): JSX.Element {
  const current = options.find((o) => o.bank === value);
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
      <span style={themeLabel}>bank</span>
      {onChange ? (
        <select data-testid={testId} value={current ? String(current.bank) : ""} onChange={(e) => onChange(Number(e.target.value))} style={{ ...bgSelect, maxWidth: "100%" }}>
          {!current && <option value="" disabled>Bank not recorded</option>}
          {options.map((o) => (
            <option key={o.bank} value={o.bank}>{o.label}</option>
          ))}
        </select>
      ) : (
        <span data-testid={testId} style={{ fontSize: fz.small, fontFamily: themeMono, color: theme.ink }}>{current?.label ?? "Bank not recorded"}</span>
      )}
      <InfoBadge width={300} text={help} />
    </div>
  );
}

function UnitDetection({ unit, detection, onOverride }: {
  unit: PowderXUnit;
  detection: DetectedFormat | null;
  onOverride?: (u: PowderXUnit) => void;
}): JSX.Element {
  const unsure = detection?.confidence === "low" || detection?.source === "heuristic";
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
      <span style={themeLabel}>unit</span>
      {onOverride ? (
        <select
          value={unit}
          onChange={(e) => onOverride(e.target.value as PowderXUnit)}
          style={bgSelect}
          title="Read the same file as this abscissa instead. The unit decides the radiation, the peak-shape model and the whole parameter set, so the file is re-read — any unsaved parameter edits go with it."
        >
          {(["twoTheta", "q", "dSpacing", "tof"] as const).map((u) => (
            <option key={u} value={u}>{UNIT_LABEL[u]}</option>
          ))}
        </select>
      ) : (
        <span style={{ fontSize: fz.small, fontFamily: themeMono, color: theme.ink }}>{UNIT_LABEL[unit]}</span>
      )}
      {detection && (
        <>
          <span style={{ fontSize: fz.small, color: unsure ? theme.warnInk : theme.secondary }}>
            {DETECTION_LABEL[detection.source]}
          </span>
          <InfoBadge
            width={300}
            text={`${detection.note} The unit was taken ${DETECTION_LABEL[detection.source]} (${detection.confidence} confidence)${unsure ? " — nothing in the file or the instrument stated it, so check it before you refine" : ""}. Pick a different unit to re-read the file.`}
          />
        </>
      )}
    </div>
  );
}

/** Empty-state panel shown in place of the plot/parameters on a clean start.
 *  The converged demos (one per workflow) are the visual focus, and the only
 *  way to a demo: the header has no demo menu. The load cards above handle the
 *  user's own files. */
export function EmptyWorkbench({ demos, onLoadDemo, onOpenProject }: { demos: readonly DemoEntry[]; onLoadDemo?: (kind: DemoId) => void; onOpenProject?: (file: File) => void }): JSX.Element {
  return (
    // Fills the space a working row would occupy and centres its content in it,
    // so the first screen looks composed at any window height instead of a
    // short card marooned above a field of empty background.
    // On a tablet or phone held upright it takes its content's height instead
    // (.wb-empty in workbench.css): filled, an iPad's box was ~650px tall
    // with the demos floating in its middle.
    <div className="wb-empty" style={{ ...themeCard, flex: "1 0 auto", padding: `clamp(28px, 6vh, 72px) ${space.inset}`, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", textAlign: "center", gap: 12 }}>
      <div style={{ fontSize: fz.title, fontWeight: 650, color: theme.ink, letterSpacing: "-0.01em" }}>Start with a demo</div>
      <p style={{ margin: 0, maxWidth: 460, fontSize: fz.small, lineHeight: 1.55, color: theme.secondary }}>
        Each opens a converged refinement — or load your own CIF and data above; the
        app routes to the right technique automatically.
      </p>
      {onLoadDemo && (
        <div style={{ display: "flex", gap: 14, flexWrap: "wrap", justifyContent: "center", marginTop: 8 }}>
          {demos.map((d) => (
            <DemoCard key={d.id} kicker={d.kicker} title={d.title} blurb={d.blurb} onClick={() => onLoadDemo(d.id)} />
          ))}
        </div>
      )}
      {onOpenProject && (
        <label style={openProjectLink} title="Reopen a session saved with the header's Save button">
          … or open a saved project (.materia.json)
          <input
            type="file"
            accept=".materia.json,.json,application/json"
            style={{ display: "none" }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onOpenProject(f);
              e.target.value = "";
            }}
          />
        </label>
      )}
    </div>
  );
}

const openProjectLink: React.CSSProperties = { marginTop: 14, fontSize: fz.small, color: theme.primary, cursor: "pointer", textDecoration: "underline", textUnderlineOffset: 3 };

function DemoCard({ kicker, title, blurb, onClick }: { kicker: string; title: string; blurb: string; onClick: () => void }): JSX.Element {
  const [hover, setHover] = useState(false);
  return (
    <button
      onClick={onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        width: 290,
        maxWidth: "100%",
        textAlign: "left",
        display: "flex",
        flexDirection: "column",
        gap: 6,
        padding: "18px 20px",
        borderRadius: 12,
        border: `1.5px solid ${hover ? theme.primary : theme.control}`,
        background: hover ? theme.primaryTintBg : "#fff",
        boxShadow: hover ? "0 4px 14px rgba(31,79,216,0.12)" : "0 1px 4px rgba(25,23,20,0.05)",
        cursor: "pointer",
        transition: "border-color 120ms, background 120ms, box-shadow 120ms",
      }}
    >
      <span style={{ fontFamily: themeMono, fontSize: fz.micro, fontWeight: 600, letterSpacing: "0.08em", textTransform: "uppercase", color: hover ? theme.primary : theme.faint }}>{kicker}</span>
      <span style={{ fontSize: fz.large, fontWeight: 650, color: theme.ink }}>{title}</span>
      <span style={{ fontSize: fz.small, lineHeight: 1.45, color: theme.secondary }}>{blurb}</span>
    </button>
  );
}

