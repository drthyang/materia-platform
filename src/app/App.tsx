/**
 * App shell: data loading (structure / pattern / instrument, with format
 * auto-detection), engine routing (powder, single crystal, PDF), and the fixed
 * chrome (header with mode-aware steps + exports, footer).
 *
 * The three refinement engines are peers behind the WorkbenchEngine contract
 * (see workbenchEngine.ts): `PowderWorkbench`, `SingleCrystalWorkbench` and
 * `PdfWorkbench` each own their view state, refinement orchestration, exports, and — per the
 * ratified boundary — their own community's quality panel and agreement
 * factors. The shell holds the powder page (powderPage.ts, PowderPage: the
 * session, which also carries the structure the single-crystal engine
 * refines, the instrument and the last fit's result). It parses files and
 * routes them to the page; what a load does to the page is the page's
 * (withStructure, withPattern, withInstrument).
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { APP_VERSION } from "@/app/constants";
import type { StructureModel } from "@/core/crystal/types";
import { TECHNIQUE_LABEL, type PdfWorkspace, type ProjectFile, type SingleCrystalWorkspace, type Workspace } from "@/core/project/types";
import { looksLikeProjectFile, parseProject, projectFileName, serializeProject } from "@/core/project/io";
import { moveTo, recordStep, redoTarget, renameStep, undoTarget, type ProjectHistory, type Snapshot, type StepActor, type StepKind } from "@/core/project/history";
import { clearAutosave, readAutosave, writeAutosave, type AutosaveEntry } from "@/app/autosave";
import { recordOnLatest, type HistoryBinding } from "@/app/historyBinding";
import { isCurrentStep, openSnapshot, openStep } from "@/app/openedStep";
import { defaultProjectTitle, projectFileFor, sessionFromPowderWorkspace, type PowderViewState } from "@/app/projectIo";
import { downloadText } from "@/app/download";
import { guardExport, runExport } from "@/app/exportGuard";
import type { MagneticModel } from "@/core/magnetic/types";
import type { PdfPattern, PdfScatteringType, SingleCrystalDataset } from "@/core/diffraction/types";
import type { InstrumentConstants } from "@/core/diffraction/instrument";
import { parseMagneticCif, parseCifWithSnaps } from "@/parsers/cif";
import type { SiteSnap } from "@/core/crystal/specialPositions";
import { nearSpecialNote, snapNote, tiedNote } from "@/app/snapNote";
import { looksLikeShelxIns, parseShelxIns, shelxNotes } from "@/parsers/shelxIns";
import { SpaceGroupSettingError, type SpaceGroupSettingInfo } from "@/core/crystal/spaceGroups";
import { readPowderData } from "@/parsers/powderData";
import { leftOutNote, leftOutText, type LeftOutRow } from "@/parsers/numberTable";
import { TOF_ABSCISSAE, tofAbscissaeOf, type TofAbscissae } from "@/parsers/tofBins";
import { parseIllD1b, looksLikeIllD1b } from "@/parsers/illPowder";
import { parseFullProfInstrm6, looksLikeInstrm6 } from "@/parsers/fullprofInstrm6";
import { parseGsasCsvPattern } from "@/parsers/gsasPattern";
import { isGsasHistogram, parseGsasHistogramPattern } from "@/parsers/gsasHistogram";
import { detectDataFormat, type DetectedFormat } from "@/parsers/detectFormat";
import type { PowderXUnit } from "@/core/diffraction/types";
import { readPdfData } from "@/parsers/pdfData";
import { looksLikeFgr, parseFgr, fgrToPattern } from "@/parsers/fgrData";
import { currentDataBank, dataBankRef, dataBanksOf, defaultDataBank } from "@/app/bankChoice";
import { defaultInstrumentById, defaultStepLabel, defaultUncovered } from "@/app/defaultInstruments";
import { bankCoverage, followNote, startingPointStepLabel, startingPointWarning, switchedRows, withStartingPoint } from "@/app/bankFollow";
import { landData, type DataBankSwitch, type DataLanding } from "@/app/bankKeep";
import { loadReflectionDataset, describeDrops, readNote, otherProbe, otherProbeNote, isDataOf, READ_NOTE, type LoadedReflections } from "@/app/loadData";
import { mn3gaPowgenExample } from "@/examples/mn3gaPowgen";
import { loadLocalDemoModule, localDemoAvailable } from "@/app/localDemoGate";
import { DEMOS, type DemoId } from "@/app/demos";
import { hasUnsavedChanges, markOf, type ProjectMark } from "@/app/closeProject";
import { CloseProjectDialog } from "@/app/ui/CloseProjectDialog";
import { gata4se8PdfExample } from "@/examples/gata4se8Pdf";
import { ComputeClient } from "@/workers/computeClient";
import { PowderWorkbench } from "@/app/PowderWorkbench";
import { SingleCrystalWorkbench } from "@/app/SingleCrystalWorkbench";
import { PdfWorkbench } from "@/app/PdfWorkbench";
import { MemoryBadge, WorkbenchHeader, type Step, type ExportAction } from "@/app/ui/WorkbenchHeader";
import { WorkbenchErrorBoundary } from "@/app/ui/WorkbenchErrorBoundary";
import { color as theme, space } from "@/app/theme";
import { newSession, loadedSession, bundledSession, emptySession, structureCarried, EMPTY_SOURCE, type BundledPowderExample, type Session } from "@/app/powderSession";
import {
  changed, emptyPage, snapshotOf, specInstrumentOf, withInstrumentConstants, withInstrumentFile, withPattern, withPhase, withPhases, withoutPhase, withStructure, type FitWindow, type LoadedFile, type PowderPage,
} from "@/app/powderPage";
import type { EngineExportsRef, WorkbenchExports } from "@/app/workbenchEngine";
import { FOR_MOTIF_LABEL } from "@/app/forMotif";
import { AgentLink } from "@/agent/link";
import type { AgentHost } from "@/agent/executor";
import { useAgent } from "@/agent/useAgent";
import { AgentDrawer, AgentRail, answersIn } from "@/agent/ui/AgentDrawer";
import { CopilotOpenContext } from "@/app/ui/RunActions";
import { AgentReportViewer } from "@/agent/ui/AgentReportViewer";
import { emptyRecord, methodProgress, type AgentRecord } from "@/agent/method";
import { analysisOf } from "@/agent/pages";

// The header's refinement-target chips. "Nuclear" is the main refinement page
// (the whole app refines, so no "Refinement" label needed); "Magnetic" is the
// magnetic symmetry-analysis page.
const STEPS: readonly Step[] = [
  { label: "Nuclear", hint: "Crystal-structure refinement against the loaded data" },
  { label: "Magnetic", hint: "Magnetic symmetry analysis + moment refinement on the refined structure" },
];
// Single crystal shares the same two-step flow: F² refinement, then the (shared,
// structure-driven) magnetic symmetry analysis fitting moments against F² data.
const SC_STEPS: readonly Step[] = STEPS;
// PDF's second chip is the magnetic PDF (mPDF) page. It needs NEUTRON data:
// X-rays have no dipole coupling to spins, so d_mag(r) is identically zero and
// the moment parameters would be unconstrained (the bundled GaTa₄Se₈ demo is
// X-ray — hence a live-but-dimmed chip rather than an unconditional one).
// It is also single-phase only: `buildMpdfSpec` wraps the single-phase nuclear
// builder. The chip must carry BOTH guards, or it would open a page whose
// Apply/Continue silently do nothing (PdfWorkbench's own `magneticCapable`
// check is the stricter one, and would refuse the model without saying why).
const pdfSteps = (pdf: PdfPattern, extraPhases: number): readonly Step[] => [
  STEPS[0]!,
  extraPhases > 0
    ? { label: "Magnetic", disabled: true, hint: "Magnetic PDF is single-phase — remove the additional phases to analyse the spin structure" }
    : pdf.scatteringType === "neutron"
      ? { label: "Magnetic", hint: "Magnetic PDF (mPDF): spin model + moment refinement against the magnetic G(r)" }
      : { label: "Magnetic", disabled: true, hint: "Magnetic PDF needs neutron total-scattering data — an X-ray G(r) carries no magnetic signal" },
];
// Before any data loads, the steps preview the workflow but aren't clickable.
const IDLE_STEPS: readonly Step[] = STEPS.map((s) => ({
  ...s,
  disabled: true,
  hint: "Load a structure + dataset (or pick a demo) to start",
}));

/**
 * Light the Magnetic chip when the model already carries moments: a refinement
 * with a magnetic model IS nuclear + magnetic, so the nuclear page should say
 * so rather than leaving Magnetic looking like an unvisited step. Skipped when
 * that step is disabled (an X-ray or multi-phase PDF session can hold no spin
 * model), which would light a chip the user cannot open.
 */
function withMagneticPresent(steps: readonly Step[], present: boolean, hint: string): readonly Step[] {
  const magnetic = steps[1];
  if (!present || !magnetic || magnetic.disabled) return steps;
  return [steps[0]!, { ...magnetic, present: true, hint }];
}

/**
 * What a just-opened project asks the engines to restore. `token` changes per
 * open and is part of the keyed engines' mount keys, so their initializers
 * run against the workspace; each engine reads its block once, at mount.
 * A block is for the data it was saved with: a page that opens later on other
 * data (a new file after another page, or data with another id) does not get it.
 */
interface ProjectRestore {
  readonly token: number;
  readonly powderView?: PowderViewState & { readonly token: number };
  readonly singleCrystal?: SingleCrystalWorkspace;
  readonly pdf?: PdfWorkspace;
}
const NO_RESTORE: ProjectRestore = { token: 0 };

/** A step to record once the state change that caused it has rendered. */
interface StepRequest {
  readonly n: number;
  readonly kind: StepKind;
  readonly label?: string;
  /** Start a new history (a new material, a demo) instead of extending this one. */
  readonly fresh?: boolean;
  /**
   * With `fresh`: the state is one a demo or a project file already has, so
   * Close need not ask about it until it changes. A user's own files are not.
   */
  readonly saved?: boolean;
  /** Who made the change: absent for the user, "agent" for the Agent. */
  readonly actor?: StepActor;
}

/** Identity of the project the session came from, so Save keeps its title and creation date. */
interface ProjectMeta {
  readonly title: string;
  readonly createdAt: string;
  readonly notes?: string;
}

/**
 * The GPU-acceleration preference, remembered per browser. It is a machine
 * capability choice, not part of the science, so it lives here rather than in a
 * saved project. Storage can throw or be unavailable (private windows, blocked
 * site data), and the default is on, so every access is guarded and a failure
 * simply means the preference is not remembered.
 */
const GPU_PREF_KEY = "materia.gpuAcceleration";

function readGpuPreference(): boolean {
  try {
    return localStorage.getItem(GPU_PREF_KEY) !== "off";
  } catch {
    return true;
  }
}

function writeGpuPreference(on: boolean): void {
  try {
    localStorage.setItem(GPU_PREF_KEY, on ? "on" : "off");
  } catch {
    // Nothing to do: the fit still honours the in-session choice.
  }
}

export function App(): JSX.Element {
  // The workbench opens clean (no data): the shell shows a landing view until the
  // user loads a bundled demo (a landing card) or their own CIF. The Mn₃Ga
  // POWGEN demo is embedded in the build, so it works on the deployed site
  // with no runtime fetch or local data/ folder.
  // The powder page (powderPage.ts): its session, instrument and last fit's
  // result as one value, changed through the page's own functions. The shell
  // parses files and routes them there.
  const [page, setPage] = useState<PowderPage>(() => emptyPage());
  const { session, instrument, instrumentLoaded } = page;
  // Single-crystal mode: set when hkl/fcf reflection data is loaded; the app
  // then renders the single-crystal workbench instead of the powder panels.
  // Cleared when powder data is loaded (auto-switch back).
  const [scDataset, setScDataset] = useState<SingleCrystalDataset | null>(null);
  // Phase 2: an optional companion magnetic .int paired with scDataset for joint
  // nuclear+magnetic co-refinement. Set ONLY by onLoadMagneticData; every change
  // to the nuclear dataset (below) routes through setScNuclearDataset, which
  // clears this partner so a new nuclear load can never inherit a stale one.
  const [scMagneticDataset, setScMagneticDataset] = useState<SingleCrystalDataset | null>(null);
  const setScNuclearDataset = (next: SingleCrystalDataset | null): void => {
    setScDataset(next);
    setScMagneticDataset(null);
  };
  // PDF mode: set when a reduced G(r) (.gr) is loaded; the app then renders the
  // PDF workbench. Mutually exclusive with single-crystal mode, and cleared when
  // powder data is loaded (auto-switch back), mirroring scDataset.
  const [pdfDataset, setPdfDataset] = useState<PdfPattern | null>(null);
  const [step, setStep] = useState(0);
  // Which bundled demo is the loaded content (null = user's own / nothing) —
  // a structure loaded on a demo starts the user's own page, and the PDF demo's
  // refined values preset its page; cleared once the user loads their own.
  const [demo, setDemo] = useState<DemoId | null>(null);
  // Demos whose files live in the git-ignored data folder (unpublished data)
  // are offered only when the dev server can serve them; the public build
  // never lists them.
  const [localDemos, setLocalDemos] = useState<ReadonlySet<DemoId>>(new Set());
  useEffect(() => {
    let cancelled = false;
    localDemoAvailable().then((ok) => {
      if (!cancelled && ok) setLocalDemos(new Set<DemoId>(["magnetic"]));
    });
    return () => { cancelled = true; };
  }, []);
  const demos = DEMOS.filter((d) => !d.local || localDemos.has(d.id));
  // Loading own content clears the demo marker (the session is no longer the
  // pristine bundled snapshot); the demo loaders set it directly.
  const setDemoActive = (on: boolean): void => setDemo(on ? demo ?? "rietveld" : null);
  // Once the user has loaded their own primary structure (replacing the bundled
  // example), the Structure card's load button becomes "Add CIF…" and appends a
  // phase instead of replacing — the multi-phase entry point.
  const [ownStructure, setOwnStructure] = useState(false);
  // Project save/open (see workbenchEngine.ts, "The project boundary").
  const [projectMeta, setProjectMeta] = useState<ProjectMeta | null>(null);
  const [restore, setRestore] = useState<ProjectRestore>(NO_RESTORE);
  // Step history (core/project/history.ts): a tree of snapshots of the session.
  const [history, setHistoryState] = useState<ProjectHistory | null>(null);
  // The history as last set, read by every writer (recordOnLatest): two
  // records in one tick chain instead of the second rebuilding from the
  // render's older history.
  const historyRef = useRef<ProjectHistory | null>(null);
  const setHistory = useCallback((h: ProjectHistory | null): void => {
    historyRef.current = h;
    setHistoryState(h);
  }, []);
  const [stepRequest, setStepRequest] = useState<StepRequest | null>(null);
  // The previous session found in browser storage, offered on the landing view.
  const [autosaveOffer, setAutosaveOffer] = useState<AutosaveEntry | null>(null);
  // The project as it stood at its last Save, Open, demo load (or the first load
  // of the user's own files): what Close compares the live project with to know
  // whether there is anything to lose (closeProject.ts). Null: nothing loaded.
  const savedMark = useRef<ProjectMark | null>(null);
  // Asks the effect below to settle the mark (markWanted) or to drop it.
  const [markRequest, setMarkRequest] = useState(0);
  const markWanted = useRef(false);
  // The "Close this project?" guard is showing.
  const [closeAsk, setCloseAsk] = useState(false);
  // A user-facing problem from the last project open. The app has no status
  // bar (status goes to the console), but a refused file must be seen.
  const [notice, setNotice] = useState<string | null>(null);
  /** The warning of an earlier save as the opened project or step has it, which can stand first in the notice. */
  const reminder = useRef<string | undefined>(undefined);
  // When a CIF names a space group that fits several settings (e.g. "F d -3 m",
  // origin choice 1 or 2) and lists no operations, the user picks one here —
  // the setting is never guessed. A CIF with no symmetry at all is offered P 1.
  const [settingChoice, setSettingChoice] = useState<{
    readonly candidates: readonly SpaceGroupSettingInfo[];
    readonly pick: (symbol: string) => void;
  } | null>(null);
  // A PDF file that names no radiation is read as X-ray data; the user says
  // when it is neutron data, and the file loads again as such.
  const [radiationNotice, setRadiationNotice] = useState<{ readonly text: string; readonly neutron: () => void } | null>(null);
  // The reflection files loaded last, for what they name: without their rows, and never in the project.
  const [filesRead, setFilesRead] = useState<{ readonly nuclear?: LoadedReflections; readonly partner?: LoadedReflections }>({});
  // The probe the crystal page calculates with, the wavelength set on it (null: the file's), as read from the page with these data, and the lines dismissed since the last load or switch.
  const [scPage, setScPage] = useState<{ readonly data: SingleCrystalDataset | null; readonly probe: SingleCrystalWorkspace["probe"] | null; readonly wavelength: number | null; readonly hidden: readonly string[] }>({ data: null, probe: null, wavelength: null, hidden: [] });
  // New data that opened a page of their own although a project (or a step gone back to) held one for their kind.
  const [startedFresh, setStartedFresh] = useState<WeakRef<object> | null>(null);
  // The page as it stands, for a file that lands after another change of the page.
  const pageNow = useRef({ restore, scDataset, pdfDataset, startedFresh });
  useLayoutEffect(() => { pageNow.current = { restore, scDataset, pdfDataset, startedFresh }; });
  const announce = useRef<LoadedReflections | null>(null);
  // A SHELX .ins/.res loaded as the structure: its wavelength (for reflection files that name none) and its instructions, for the page and the Agent.
  const [structureFile, setStructureFile] = useState<{ readonly name: string; readonly wavelength: number; readonly hklf?: number; readonly notes: readonly string[] } | null>(null);
  // How the loaded powder file was classified — shown on the Data card, so the
  // unit is never a silent guess, and re-runnable with an explicit override.
  // Only the auto-detected path sets it; a reader that reads its own header
  // (FullProf INSTRM=6, ILL D1B) or a demo leaves it null.
  const [detection, setDetection] = useState<DetectedFormat | null>(null);
  // The status bar under the header is gone (results and diagnostics live in
  // the parameter panel / quality rail); status texts go to the console so
  // load/refine errors are still traceable.
  const setMessage = useCallback((text: string): void => {
    console.info(`[status] ${text}`);
  }, []);
  const client = useRef<ComputeClient>(new ComputeClient());
  // Each engine publishes its header exports into its own shell-owned ref
  // (WorkbenchEngine contract) — the header calls the active mode's handlers,
  // which need engine-private state (parameters, results, live curves).
  const powderExports = useRef<WorkbenchExports | null>(null);
  const scExports = useRef<WorkbenchExports | null>(null);
  const pdfExports = useRef<WorkbenchExports | null>(null);
  // The Agent (src/agent/): the active engine publishes its port into the
  // link; while the Agent acts, `stepActor` tags the steps it records.
  const agentLink = useRef(new AgentLink()).current;
  const stepActor = useRef<StepActor | undefined>(undefined);
  const [agentOpen, setAgentOpen] = useState(false);
  // The Agent's record of each analysis (agent/method.ts): the cell check, the
  // exceptions the user allowed, the method stages done, its notes. The ref
  // lets the executor read its own update before the next render.
  const [agentRecords, setAgentRecords] = useState<Readonly<Record<string, AgentRecord>>>({});
  const agentRecordsRef = useRef(agentRecords);

  // The instrument's switch with the data bank (app/bankFollow.ts): its line and rows, marked for the session it made.
  const [bankFollowMark, setBankFollowMark] = useState<{ readonly session: Session; readonly note: string; readonly rows: ReadonlySet<string> } | null>(null);
  // The refinement values kept across a data-bank switch (app/bankKeep.ts): the Data card's line, for the session the switch made.
  const [bankKeptMark, setBankKeptMark] = useState<{ readonly session: Session; readonly note: string } | null>(null);
  const { structure } = session;

  // ── Step history ────────────────────────────────────────────────────────
  // A step is recorded from the active engine's own project snapshot, so it is
  // exactly what Save would write, and going back reuses the Open path
  // (applyWorkspace). Every engine records steps through `stepHistory`.

  /** The live session as a step snapshot — from the active engine, as Save takes it. */
  function liveSnapshot(): Snapshot | null {
    if (!scDataset && !pdfDataset && session.powderSource === EMPTY_SOURCE) return null;
    const engine = pdfDataset ? pdfExports : scDataset ? scExports : powderExports;
    const workspace = engine.current?.projectWorkspace?.();
    if (!workspace) return null;
    // Single crystal refines one phase; the powder / PDF blocks carry every phase.
    const structures = workspace.technique === "singleCrystal" ? [session.structure] : [session.structure, ...session.extraPhases];
    return { structures, workspace };
  }

  /**
   * Record the live state now — before a refinement, before going back, before
   * saving — so no change is ever lost. A no-op when nothing changed, and what
   * opening the step corrected is no change (openedStep.ts).
   */
  function recordNow(kind: StepKind, label?: string): ProjectHistory | null {
    const snap = liveSnapshot();
    if (!snap) return historyRef.current;
    if (historyRef.current && isCurrentStep(historyRef.current, snap)) return historyRef.current;
    return recordOnLatest(historyRef, setHistory, { ...snap, kind, ...(label ? { label } : {}), ...(stepActor.current ? { actor: stepActor.current } : {}) });
  }

  /** Record a step once the state change that caused it has rendered. */
  // Steps asked for and steps recorded, so the Agent can wait for the one its
  // action requested (agentHost.settle) however long the page takes to render.
  const stepsRequested = useRef(0);
  const stepsRecorded = useRef(0);
  const requestStep = useCallback((kind: StepKind, label?: string, fresh = false, saved = false): void => {
    // The actor is read now, while the action that asked for the step runs.
    const actor = stepActor.current;
    const n = ++stepsRequested.current;
    setStepRequest({ n, kind, ...(label ? { label } : {}), ...(fresh ? { fresh } : {}), ...(saved ? { saved } : {}), ...(actor ? { actor } : {}) });
  }, []);

  // Recorded a tick after the request renders: an engine may settle its state
  // in its own effects first (the PDF page carries parameters over when its
  // spec changes), and the step should be that settled state.
  const liveSnapshotRef = useRef(liveSnapshot);
  useEffect(() => {
    liveSnapshotRef.current = liveSnapshot;
  });
  useEffect(() => {
    if (!stepRequest) return;
    const { n, kind, label, fresh, saved, actor } = stepRequest;
    setTimeout(() => {
      stepsRecorded.current = Math.max(stepsRecorded.current, n);
      const snap = liveSnapshotRef.current();
      if (!snap) {
        if (fresh) {
          setHistory(null);
          markWanted.current = false;
          setMarkRequest((n) => n + 1);
        }
        return;
      }
      setHistory(recordStep(fresh ? null : historyRef.current, { ...snap, kind, ...(label ? { label } : {}), ...(actor ? { actor } : {}) }));
      // A fresh history is a demo, a load or an open. A demo or a project file
      // is the state Close compares with (as it settles, below); the user's own
      // files are not saved anywhere, so they leave no mark and Close asks.
      if (fresh) {
        markWanted.current = !!saved;
        setMarkRequest((n) => n + 1);
      }
    }, 0);
  }, [stepRequest, setHistory]);

  // The page's own effects have run: its probe is read from what it would save, never foretold.
  useEffect(() => {
    const ws = scExports.current?.projectWorkspace?.();
    const [probe, wavelength] = ws?.technique === "singleCrystal" ? [ws.probe, ws.wavelength ?? null] : [null, null];
    setScPage((p) => (p.data === scDataset && p.probe === probe && p.wavelength === wavelength ? p : { data: scDataset, probe, wavelength, hidden: p.probe === probe ? p.hidden : [] }));
    const loaded = announce.current;
    announce.current = null;
    if (!loaded) return;
    const other = otherProbe(loaded, probe);
    setMessage(
      `Loaded single-crystal “${loaded.dataset.name}” · ${loaded.kept} reflections [${loaded.format}]` +
      `${loaded.radiationNamed && !other ? ` · ${loaded.radiationNamed}` : ""}${describeDrops(loaded)}. Merge report + F² refinement ready.${other ? ` ${other}` : ""}`,
    );
  }, [stepRequest, scDataset, setMessage]);
  // Until the page as it now stands has been read, nothing is said of its probe.
  const pageRead = scPage.data === scDataset;
  const [nuclearFile, partnerFile] = ([[scDataset, filesRead.nuclear], [scMagneticDataset, filesRead.partner]] as const).map(([data, file]) => (data && file && isDataOf(file, data) ? file : undefined));
  const otherProbes = [nuclearFile, partnerFile].map((f) => (f && pageRead ? otherProbe(f, scPage.probe) : null));
  // The reader's notice belongs to a file on the page; that of a partner that Back took away is not shown.
  const saysNotice = (f: LoadedReflections | undefined): boolean => !!f && notice !== null && readNote(f, f.dataset.name) === notice;
  const noticeOf = [partnerFile, nuclearFile].find(saysNotice);
  const noticeShown = !noticeOf ? (saysNotice(filesRead.partner) ? null : notice)
    : !pageRead ? null : otherProbe(noticeOf, scPage.probe) ? otherProbeNote(noticeOf, noticeOf === partnerFile ? null : scPage) : notice;

  // The mark Close compares with, taken once the project has settled. An engine
  // finishes putting a project on screen in effects of its own (a restored fit
  // window, parameters carried over), some a render after the step is recorded,
  // so the mark is sampled until it has stopped moving for ~300 ms (2 s at most)
  // instead of read at one fixed moment. A person cannot edit in that time.
  useEffect(() => {
    if (markRequest === 0) return;
    if (!markWanted.current) {
      savedMark.current = null;
      return;
    }
    let timer: ReturnType<typeof setTimeout>;
    let last = "";
    let stable = 0;
    let tries = 0;
    const sample = (): void => {
      const mark = markOf(liveSnapshotRef.current(), historyRef.current, agentRecordsRef.current);
      savedMark.current = mark;
      const key = mark ? `${mark.steps}|${mark.agent}|${mark.state}` : "";
      stable = key === last ? stable + 1 : 0;
      last = key;
      if (stable >= 5 || ++tries >= 34) return;
      timer = setTimeout(sample, 60);
    };
    timer = setTimeout(sample, 0);
    return () => clearTimeout(timer);
  }, [markRequest]);

  /** Go back (or forward) to a step: restored as opening its project would, history kept. */
  function goToStep(id: string): void {
    if (!history) return;
    let opened: ReturnType<typeof openStep>;
    try {
      opened = openStep(history, id);
    } catch (e) {
      setNotice(`Could not go back to that step — ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    const withLive = recordNow("edit") ?? history; // unrecorded changes become a step first
    setHistory(moveTo(withLive, id));
    applyWorkspace(opened.snapshot.structures, opened.snapshot.workspace, opened.keepPowderRows);
    const shown = reminder.current;
    reminder.current = opened.reminder;
    if (opened.note) setNotice(opened.note);
    // The project's reminder gives way to what still holds at this step; any other notice stays.
    else if (shown) setNotice((n) => (n?.startsWith(shown) ? `${opened.reminder ?? ""}${n.slice(shown.length)}`.trim() || null : n));
    setMessage(`Went to step ${id}.`);
  }

  /** Back: the parent step — or, with unrecorded changes, the current step itself. */
  function stepBack(): void {
    if (!history) return;
    const snap = liveSnapshot();
    const dirty = snap !== null && recordStep(history, { ...snap, kind: "edit" }) !== history && !isCurrentStep(history, snap);
    const target = dirty ? history.current : undoTarget(history);
    if (target) goToStep(target);
  }

  function stepForward(): void {
    const target = history ? redoTarget(history) : undefined;
    if (target) goToStep(target);
  }

  function onRenameStep(id: string, name: string): void {
    const h = historyRef.current;
    if (h) setHistory(renameStep(h, id, name));
  }

  /** What every engine gets: the tree, and the calls that record and move through it. */
  const stepHistory: HistoryBinding = {
    history,
    recordNow,
    requestStep,
    goTo: goToStep,
    rename: onRenameStep,
    ...(history && undoTarget(history) ? { back: stepBack } : {}),
    ...(history && redoTarget(history) ? { forward: stepForward } : {}),
  };

  // ── Agent ─────────────────────────────────────────────────────────────
  // What the Agent's executor needs from the shell (agent/executor.ts). It
  // reads the latest render's functions through a ref, so the host object is
  // made once and every call sees the current history and page.
  const agentLatest = useRef({ recordNow, goToStep, history });
  useEffect(() => {
    agentLatest.current = { recordNow, goToStep, history };
    agentLink.notify();
  });
  const agentHost = useMemo<AgentHost>(() => ({
    port: () => agentLink.port(),
    settle: async () => {
      await agentLink.settle();
      // A slow render (a long pattern after a refinement) can outlast settle's
      // wait; the step the action asked for is recorded only after it. Wait
      // for it, and for the render that commits it (3 s at most).
      if (stepsRecorded.current >= stepsRequested.current) return;
      const until = Date.now() + 3000;
      while (stepsRecorded.current < stepsRequested.current && Date.now() < until) await agentLink.nextRender(100);
      await agentLink.nextRender(100);
    },
    asAgent: async (fn) => {
      stepActor.current = "agent";
      try {
        return await fn();
      } finally {
        stepActor.current = undefined;
      }
    },
    recordNow: (kind, label) => {
      agentLatest.current.recordNow(kind, label);
    },
    history: () => agentLatest.current.history,
    goToStep: (id) => agentLatest.current.goToStep(id),
    record: (key) => agentRecordsRef.current[key] ?? emptyRecord(key),
    updateRecord: (key, update) => {
      const next = { ...agentRecordsRef.current, [key]: update(agentRecordsRef.current[key] ?? emptyRecord(key)) };
      agentRecordsRef.current = next;
      setAgentRecords(next);
    },
  }), [agentLink]);
  const agent = useAgent(agentHost, () => setAgentOpen(true));
  // The open page's method, as the drawer's checklist shows it.
  const agentPort = agentOpen ? agentLink.port() : null;
  const agentMethod = agentPort ? (() => {
    const key = analysisOf(agentPort);
    return methodProgress(agentPort.technique, agentRecords[key] ?? emptyRecord(key));
  })() : null;
  // The cards the agent is on breathe (workbench.css), while the Agent is open.
  const agentFocus = agentOpen ? agent.focus.join(" ") : "";
  // The collapsed rail's dot: answers that landed while the drawer was closed.
  const answers = answersIn(agent.transcript);
  const [seenAnswers, setSeenAnswers] = useState(0);
  useEffect(() => {
    if (agentOpen) setSeenAnswers(answers);
  }, [agentOpen, answers]);
  // Closed, the Copilot is the rail beside the page (the header has no button for it).
  const agentRail = !agentOpen;
  useEffect(() => {
    const root = document.documentElement;
    if (agentFocus) root.dataset.agentFocus = agentFocus;
    else delete root.dataset.agentFocus;
  }, [agentFocus]);

  // ⌘Z / Ctrl+Z steps back, with Shift steps forward — except inside a text
  // field, which keeps its own undo.
  const historyKeys = useRef({ back: stepBack, forward: stepForward });
  useEffect(() => {
    historyKeys.current = { back: stepBack, forward: stepForward };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.key.toLowerCase() !== "z") return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      e.preventDefault();
      if (e.shiftKey) historyKeys.current.forward();
      else historyKeys.current.back();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Autosave: after every history change the whole project, history included,
  // goes to browser storage, so a reload or a crash does not lose the steps.
  useEffect(() => {
    if (!history) return;
    const file = buildProjectFile(history);
    if (!file) return;
    void writeAutosave({ text: serializeProject(file), title: file.metadata.title, steps: history.steps.length, savedAt: file.metadata.modifiedAt });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a history change is the trigger; the rest is read at that render
  }, [history]);

  // On start, offer the last autosaved session (shown on the landing view).
  useEffect(() => {
    let cancelled = false;
    void readAutosave().then((entry) => {
      if (!cancelled && entry) setAutosaveOffer(entry);
    });
    return () => { cancelled = true; };
  }, []);

  /** Show a CIF that could not be read — and, when its space group fits
   *  several settings, offer them so the user can choose and retry. A file
   *  with no symmetry at all gets one offer: P 1, its atoms as the whole cell. */
  function reportCifError(prefix: string, e: unknown, retry: (setting: string) => void): void {
    const text = `${prefix}: ${e instanceof Error ? e.message : String(e)}`;
    setMessage(text);
    setNotice(text);
    setSettingChoice(
      e instanceof SpaceGroupSettingError && e.candidates.length > 0
        ? { candidates: e.candidates, pick: (symbol) => { setNotice(null); setSettingChoice(null); retry(symbol); } }
        : null,
    );
  }
  /** Show all the notes from a structure load in one notice. */
  function showSnapNote(snapped: readonly SiteSnap[], file: string, leftAsRead: readonly string[] = [], ...notes: (string | null)[]): void {
    const note = [snapNote(snapped, file), tiedNote(leftAsRead), ...notes].filter((n): n is string => n !== null).join(" ") || null;
    if (note) {
      setNotice(note);
      setMessage(note);
    }
  }
  /** A CIF that loads clears the notice of one that did not. */
  function clearCifNotice(): void {
    setNotice(null);
    setSettingChoice(null);
  }

  /** A structure file as the page's model (withStructure: on the user's data, its rows are built on them). A demo's data are not the user's: a structure loaded on a demo starts the user's own page. */
  function structurePage(structure: StructureModel, magnetic?: MagneticModel): PowderPage {
    return withStructure(demo ? { ...page, session: emptySession() } : page, structure, magnetic);
  }

  /**
   * A structure file as the page's model, on the data and instrument already
   * loaded. A load starts a fresh History; a replace (the Structure card's
   * "Replace CIF…", once a structure is loaded) is one more step on it, so
   * Back returns to the model it replaced. Either way the new model's rows
   * start from the file's values, and its phases are the file's alone.
   */
  function onLoadCif(file: File, spaceGroupSetting?: string, replace = false): void {
    const recordLoad = (label: string): void => {
      requestStep("load", replace ? `Replaced the structure with ${label}` : `Loaded ${label}`, !replace);
    };
    const replaced = replace ? " The data and instrument are kept; Back in History returns to the previous structure." : "";
    file.text().then((text) => {
      try {
        // A SHELX instruction file (.ins, or the .res SHELXL writes): the model, its λ and its refinement instructions.
        if (/\.(ins|res)$/i.test(file.name) || looksLikeShelxIns(text)) {
          const { structure: parsed, instructions, snapped, leftAsRead } = parseShelxIns(text, "loaded");
          clearCifNotice();
          showSnapNote(snapped, file.name, leftAsRead, nearSpecialNote(parsed));
          if (replace) recordNow("edit"); // unrecorded changes become a step first
          setStructureFile({ name: file.name, wavelength: instructions.wavelength, ...(instructions.hklf !== undefined ? { hklf: instructions.hklf } : {}), notes: shelxNotes(instructions) });
          setPage(structurePage({ ...parsed, id: "loaded" }));
          setOwnStructure(true);
          setDemoActive(false);
          setMessage(`Loaded SHELX ${file.name}: ${parsed.name} (${parsed.sites.length} sites, ${parsed.spaceGroup.hermannMauguin ?? "the file's symmetry"}) · λ ${instructions.wavelength} Å${instructions.twin ? " · TWIN" : ""}. A reflection file without a radiation of its own is read as X-ray at this λ.${replaced}`);
          recordLoad(parsed.name);
          return;
        }
        const { structure: parsed, magnetic, snapped, symbolNote, numberNote } = parseMagneticCif(text, "loaded", spaceGroupSetting ? { spaceGroupSetting } : {});
        if (replace) recordNow("edit");
        setStructureFile(null);
        clearCifNotice();
        showSnapNote(snapped, file.name, [], nearSpecialNote(parsed), symbolNote, numberNote);
        if (magnetic) {
          // Drive the powder view from the magnetic structure so the plot shows
          // the nuclear + magnetic pattern and reflection ticks.
          const magStructure = { ...parsed, id: "loaded" };
          setPage(structurePage(magStructure, { ...magnetic, structureId: "loaded" } as MagneticModel));
          setOwnStructure(true);
          setDemoActive(false);
          setMessage(`Loaded magnetic CIF: ${parsed.name} · ${magnetic.moments.length} moments · ${parsed.spaceGroup.hermannMauguin ?? "BNS"}. Nuclear + magnetic pattern shown.${replaced}`);
          recordLoad(`${parsed.name} (magnetic CIF)`);
          return;
        }
        setPage(structurePage({ ...parsed, id: "loaded" }));
        setOwnStructure(true);
        setDemoActive(false);
        setMessage(replace
          ? `Replaced the structure with ${parsed.name} (${parsed.sites.length} sites, ${parsed.spaceGroup.operations.length} symmetry ops).${replaced}`
          : `Loaded CIF: ${parsed.name} (${parsed.sites.length} sites, ${parsed.spaceGroup.operations.length} symmetry ops). Load button is now "Add CIF…" to add impurity/secondary phases.`);
        recordLoad(parsed.name);
      } catch (e) {
        reportCifError("CIF parse failed", e, (setting) => onLoadCif(file, setting, replace));
      }
    });
  }

  /** The Structure card's "Replace CIF…": another file's structure in place of the loaded one. */
  function onReplaceCif(file: File): void {
    onLoadCif(file, undefined, true);
  }

  /** Reset the workbench to the clean, data-less landing (drops the demo or any
   *  loaded structures/data/instrument). */
  function clearWorkbench(): void {
    setRadiationNotice(null);
    setStructureFile(null);
    setPage(emptyPage());
    setOwnStructure(false);
    setScNuclearDataset(null);
    setPdfDataset(null);
    setDemoActive(false);
    setStep(0);
    setProjectMeta(null);
    setRestore((r) => ({ token: r.token }));
    setNotice(null);
    setDetection(null);
    setHistory(null);
    setFilesRead({});
    // The Agent's records belong to the project that is gone, as does the mark.
    agentRecordsRef.current = {};
    setAgentRecords({});
    savedMark.current = null;
  }

  function onClearStructures(): void {
    clearWorkbench();
    setMessage("Cleared the workbench.");
  }

  /** The bundled demos — one per workflow, each a converged snapshot. */
  function onLoadDemo(kind: DemoId): void {
    // A demo is the bundled snapshot, not the user's project.
    setProjectMeta(null);
    setDetection(null);
    setRestore((r) => ({ token: r.token }));
    if (kind === "magnetic") {
      // LOCAL data (dev server + data folder only): the ordered POWGEN histogram with
      // the solved k ≠ 0 structure applied. The session carries the
      // refined nuclear values, held, and the magnetic model with its moment
      // rows free: the solve's last step, the moments refined against the
      // nuclear model as a fixed reference. The app opens on the magnetic page,
      // which recognizes the applied model and preselects its group. Fetched,
      // so nothing of it is in the bundle; a production build has no local
      // demo at all (localDemoGate.ts).
      if (!loadLocalDemoModule) return;
      loadLocalDemoModule().then(async (mod) => ({ mod, ex: await mod.loadLocalMagneticExample() })).then(
        ({ mod, ex }) => {
          const base = loadedSession(ex.structure, ex.pattern, ex.instrument, [], ex.refinedParams, ex.backgroundTerms);
          const session = {
            ...base,
            magnetic: ex.magnetic,
            powderParams: mod.localMagneticDemoParams(base.powderParams, ex),
            powderBindings: [...base.powderBindings, ...ex.momentBindings],
            rawData: ex.rawData,
            rawInstrument: ex.rawInstrument,
          };
          // A converged snapshot with no result of its own: the Validation view reads it as such.
          setPage({ session, instrument: ex.instrument, instrumentLoaded: true, result: null, snapshot: snapshotOf(session) });
          setOwnStructure(false);
          setScNuclearDataset(null);
          setPdfDataset(null);
          setStep(1);
          setDemo("magnetic");
          setNotice(null);
          setMessage(`Loaded the local magnetic demo (POWGEN, ${ex.group}; the moments refined with the nuclear model held) — magnetic page.`);
          requestStep("load", mod.LOCAL_MAGNETIC_DEMO_LABEL, true, true);
        },
        (e: unknown) => {
          const msg = e instanceof Error ? e.message : String(e);
          setNotice(`The local magnetic demo needs its files in the local data folder, served by the dev server — ${msg}`);
        },
      );
      return;
    }
    /** A bundled Rietveld demo: it opens on its converged fit, in its fit window. */
    const openPowderDemo = (id: DemoId, ex: BundledPowderExample & { readonly fitRange: FitWindow }, message: string, label: string): void => {
      const session = bundledSession(ex);
      // It opens on a converged fit with no result of its own: the Validation view reads it as such.
      setPage({ session, instrument: ex.instrument, instrumentLoaded: true, result: null, snapshot: snapshotOf(session) });
      setOwnStructure(false);
      setScNuclearDataset(null);
      setPdfDataset(null);
      // The demo's fit window rides the project-open view restore, which the
      // powder page applies after its pattern-change reset.
      setRestore((prev) => {
        const token = prev.token + 1;
        return { token, powderView: { fitRange: ex.fitRange, displayUnit: null, manualPeakD: [], token } };
      });
      setStep(0);
      setDemo(id);
      setMessage(message);
      requestStep("load", label, true, true);
    };
    if (kind === "rietveld") {
      openPowderDemo("rietveld", mn3gaPowgenExample(), "Loaded the bundled Mn₃Ga + MnO POWGEN demo (two-phase TOF, converged fit).", "Mn₃Ga + MnO POWGEN demo");
      return;
    }
    if (kind === "nomad") {
      // Its data and instrument file are their own chunk, fetched when the demo is opened.
      import("@/examples/gata4se8Nomad").then(
        (mod) => openPowderDemo("nomad", mod.gata4se8NomadExample(), "Loaded the bundled GaTa₄Se₈ NOMAD demo (bank 4, 300 K TOF, converged fit).", "GaTa₄Se₈ NOMAD demo"),
        (e: unknown) => setNotice(`The GaTa₄Se₈ NOMAD demo did not load — ${e instanceof Error ? e.message : String(e)}`),
      );
      return;
    }
    const ex = gata4se8PdfExample();
    setPage(withStructure(emptyPage(), ex.structure));
    setOwnStructure(true); // "Add CIF…" appends phases, as after a user CIF load
    setScNuclearDataset(null);
    setPdfDataset(ex.pattern);
    setStep(0);
    setDemo("pdf");
    setMessage("Loaded the bundled GaTa4Se8 299 K X-ray PDF demo (cubic lacunar spinel, converged fit).");
    requestStep("load", "GaTa₄Se₈ PDF demo", true, true);
  }

  /**
   * The header's Close button. A project with nothing that a file or a demo
   * does not already have closes at once; one with changes asks first (Save,
   * Discard or Cancel). What counts as a change is closeProject.ts.
   */
  function onCloseProject(): void {
    const now = markOf(liveSnapshot(), historyRef.current, agentRecordsRef.current);
    if (hasUnsavedChanges(savedMark.current, now)) setCloseAsk(true);
    else closeProject();
  }

  /**
   * Close the project: back to the landing with an empty workbench (clearWorkbench:
   * page, model, data, history, the Agent's records). Besides that:
   *  - a refinement still running is cancelled, not waited for: its worker is
   *    stopped and it reports "cancelled", so no result lands on the empty page;
   *  - the Agent's turn and any approval card waiting are stopped, since they
   *    are about the project that is going (the conversation itself stays, as it
   *    does when a demo or a file replaces the project: "New conversation" is the
   *    user's);
   *  - the browser's autosave is dropped, so a project closed on purpose is not
   *    offered back as a crashed session on the next visit.
   */
  function closeProject(): void {
    setCloseAsk(false);
    client.current.cancel();
    agent.stop();
    clearWorkbench();
    setAutosaveOffer(null);
    void clearAutosave();
    setMessage("Closed the project.");
  }

  /** Append a CIF as an additional crystallographic phase (multi-phase refinement),
   *  rebuilding the spec while preserving every existing parameter value/state. */
  function onAddPhase(file: File, spaceGroupSetting?: string): void {
    file.text().then((text) => {
      try {
        const { structure: raw, snapped, symbolNote, numberNote } = parseCifWithSnaps(text, `phase-${Date.now().toString(36)}`, spaceGroupSetting ? { spaceGroupSetting } : {});
        clearCifNotice();
        showSnapNote(snapped, file.name, [], nearSpecialNote(raw), symbolNote, numberNote);
        // Fall back to a composition name (e.g. "MnO") when the CIF omits _pd_phase_name.
        const name = raw.name && raw.name !== "structure"
          ? raw.name
          : [...new Set(raw.sites.map((st) => st.element))].join("") || raw.id;
        addPhaseStructure({ ...raw, name });
      } catch (e) {
        reportCifError("Add phase failed", e, (setting) => onAddPhase(file, setting));
      }
    });
  }

  /** Add a further phase (a parsed CIF, or a known phase the Agent adds) and rebuild the spec. */
  function addPhaseStructure(parsed: StructureModel): void {
    setPage((p) => changed(p, withPhase(p.session, parsed, specInstrumentOf(p))));
    setMessage(`Added phase "${parsed.name}" (${parsed.spaceGroup.hermannMauguin ?? "?"}). Refine to fit its scale/cell.`);
    requestStep("load", `Added phase ${parsed.name}`);
  }

  /** Remove an added phase (by id) and rebuild the spec back down. */
  function onRemovePhase(id: string): void {
    const removed = session.extraPhases.find((p) => p.id === id);
    requestStep("load", `Removed phase ${removed?.name || id}`);
    setPage((p) => changed(p, withoutPhase(p.session, id, specInstrumentOf(p))));
  }

  // ── Project save / open ─────────────────────────────────────────────────
  // The shell owns the envelope (phases, metadata, active page); the ACTIVE
  // engine supplies its technique block through the exports ref. Opening runs
  // the other way: the file's technique tag decides which mode the app enters,
  // and the engine gets its block as a `restore` prop on a fresh mount.

  /** The session as a project file (with `h` as its history), or null when there is nothing to save. */
  function buildProjectFile(h: ProjectHistory | null): ProjectFile | null {
    const engine = pdfDataset ? pdfExports : scDataset ? scExports : powderExports;
    const workspace = engine.current?.projectWorkspace?.();
    if (!workspace) return null;
    // Single crystal refines one phase; the powder / PDF blocks carry every phase.
    const structures: StructureModel[] =
      workspace.technique === "singleCrystal" ? [session.structure] : [session.structure, ...session.extraPhases];
    return projectFileFor({
      structures,
      workspace,
      title: projectMeta?.title ?? defaultProjectTitle(session.structure, workspace.technique),
      step,
      ...(projectMeta ? { createdAt: projectMeta.createdAt } : {}),
      ...(projectMeta?.notes !== undefined ? { notes: projectMeta.notes } : {}),
      ...(h ? { history: h } : {}),
      agentRecords: Object.values(agentRecordsRef.current),
    });
  }

  /** Save the project file. True when it was written (the Close guard closes after it). */
  function onSaveProject(): boolean {
    // Unrecorded changes become the last step, so the saved history ends where the file does.
    const file = buildProjectFile(recordNow("edit"));
    if (!file) {
      setNotice("Nothing to save yet — load a structure and a dataset first.");
      return false;
    }
    const title = file.metadata.title;
    if (!runExport(() => downloadText(projectFileName(file), serializeProject(file), "application/json"), setNotice)) return false;
    savedMark.current = markOf(liveSnapshot(), historyRef.current, agentRecordsRef.current);
    if (!projectMeta) setProjectMeta({ title, createdAt: file.metadata.createdAt });
    setNotice(null);
    setMessage(`Saved project “${title}” (${TECHNIQUE_LABEL[file.workspace.technique]}${file.history ? `, ${file.history.steps.length} steps` : ""}).`);
    return true;
  }

  function onOpenProject(file: File): void {
    file.text().then((text) => openProjectText(text, file.name));
  }

  /**
   * Put a project file's text on screen. `fromFile`: it is a saved file the
   * user opened, so it is the state Close compares with; the autosaved session
   * is not (it exists only in this browser), so closing it asks.
   */
  function openProjectText(text: string, sourceName: string, fromFile = true): void {
    let file: ProjectFile;
    let reopened: ReturnType<typeof openSnapshot>;
    try {
      file = parseProject(text);
      reopened = openSnapshot(file);
      file = { ...file, ...reopened.snapshot };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setNotice(`Could not open “${sourceName}” — ${msg}`);
      setMessage(`Project open failed: ${msg}`);
      return;
    }
    const { snapped } = reopened;
    applyWorkspace(file.structures, file.workspace, reopened.keepPowderRows);
    setFilesRead({});
    setStartedFresh(null);
    const structures = file.structures;
    const ws = file.workspace;
    setOwnStructure(true);
    setDemo(null);
    // The magnetic page exists for every technique except a PDF that cannot
    // carry a magnetic term (X-ray, or multi-phase) — stay on the nuclear page there.
    const wantStep = file.view?.step === 1 ? 1 : 0;
    const magneticPage = ws.technique !== "pdf" || (ws.pattern.scatteringType === "neutron" && structures.length === 1);
    setStep(magneticPage ? wantStep : 0);
    setProjectMeta({ title: file.metadata.title, createdAt: file.metadata.createdAt, ...(file.metadata.notes !== undefined ? { notes: file.metadata.notes } : {}) });
    // The sites the open placed on their special positions: the same line a structure file's load shows.
    const placed = snapNote(snapped, sourceName);
    if (placed) setMessage(placed);
    reminder.current = reopened.reminder;
    setNotice([reopened.reminder ?? reopened.note, placed].filter(Boolean).join(" ") || null);
    // A project stores the resolved pattern, not the detector's reasoning.
    setDetection(null);
    // The file's own history, or a new one that starts at this open.
    setHistory(file.history ?? null);
    // The Agent's records travel with the project (gate, exceptions, stages, notes).
    agentRecordsRef.current = Object.fromEntries((file.agent?.records ?? []).map((r) => [r.key, r]));
    setAgentRecords(agentRecordsRef.current);
    if (file.history) {
      markWanted.current = fromFile;
      setMarkRequest((n) => n + 1);
      // The snap is a change from the file's current step: it is recorded as a step of its own, so it shows in the
      // history and no later step carries it unnamed.
      if (snapped.length > 0) requestStep("edit", `Placed ${snapped.length === 1 ? "1 site" : `${snapped.length} sites`} on special positions`);
    } else requestStep("open", `Opened ${sourceName}`, true, fromFile);
    setMessage(`Opened project “${file.metadata.title}” — ${TECHNIQUE_LABEL[ws.technique]}, saved by v${file.metadata.appVersion}${file.history ? `, ${file.history.steps.length} steps` : ""}.`);
  }

  /**
   * Put a project's model on screen — the Open path, shared with going back to
   * a history step. The technique tag decides which mode the app enters; the
   * engine gets its block as a `restore` prop (powder: the session itself).
   */
  function applyWorkspace(structures: readonly StructureModel[], ws: Workspace, keepPowderRows?: boolean): void {
    const primary = structures[0]!;
    switch (ws.technique) {
      case "powder": {
        const r = sessionFromPowderWorkspace(ws, structures, keepPowderRows);
        setPage({ session: r.session, instrument: r.instrument, instrumentLoaded: r.instrumentLoaded, result: r.result });
        setScNuclearDataset(null);
        setPdfDataset(null);
        setRestore((prev) => {
          const token = prev.token + 1;
          return { token, powderView: { ...r.view, token } };
        });
        break;
      }
      case "singleCrystal": {
        // The dormant powder session just carries the structure (as onLoadCif does).
        setPage((p) => changed(p, newSession(primary, p.instrument)));
        setPdfDataset(null);
        setScDataset(ws.dataset);
        setScMagneticDataset(ws.magneticDataset ?? null);
        setRestore((prev) => ({ token: prev.token + 1, singleCrystal: ws }));
        break;
      }
      case "pdf": {
        // Same dormant powder session, but with the file's extra phases so the
        // PDF page (which reads them from the session) sums every phase.
        setPage((p) => changed(p, withPhases(newSession(primary, p.instrument), structures.slice(1), p.instrument)));
        setScNuclearDataset(null);
        setPdfDataset(ws.pattern);
        setRestore((prev) => ({ token: prev.token + 1, pdf: ws }));
        break;
      }
    }
  }

  // Unified, auto-detecting data loader: the resolver classifies the file
  // (powder vs single-crystal) and, for powder, its x-unit, then dispatches.
  /** Why a data file was not loaded: on the page, until it is dismissed or another is. */
  function sayNotLoaded(what: string, e: unknown): void {
    const text = `${what}: ${e instanceof Error ? e.message : String(e)}`;
    setMessage(text);
    setNotice(text);
  }

  /**
   * A data file has been read and is going on the page: why an earlier one was
   * not goes. Called once nothing can refuse the file any more, as every other
   * change to the page is, so that a refused file leaves the page as it was.
   */
  function dataAccepted(): void {
    setNotice((n) => (n?.startsWith(DATA_NOT_LOADED) || n?.startsWith(MAGNETIC_DATA_NOT_LOADED) || n?.startsWith(ROWS_LEFT_OUT) || n?.startsWith(READ_NOTE) ? null : n));
    setRadiationNotice(null);
    // Any data load is the user's own content — no longer the pristine demo.
    setDemoActive(false);
  }

  function fileRead(role: "nuclear" | "partner", loaded: LoadedReflections): void {
    setFilesRead((files) => ({ ...(role === "partner" ? files : {}), [role]: { ...loaded, leftOut: [], dataset: { ...loaded.dataset, reflections: [] } } }));
    setScPage((p) => ({ ...p, hidden: [] }));
  }

  /** The rows of a data file that gave no point or reflection, said in the notice bar once the file is on the page. */
  function sayLeftOut(name: string, rows: readonly LeftOutRow[]): void {
    if (rows.length > 0) setNotice(`${ROWS_LEFT_OUT}${name}”: ${leftOutText(rows)}.`);
  }

  /** Powder data has been read: the page leaves the single-crystal or PDF mode. */
  function powderAccepted(): void {
    dataAccepted();
    setScNuclearDataset(null);
    setPdfDataset(null);
  }

  function onLoadData(file: File, pdfRadiation?: PdfScatteringType): void {
    file.text().then((text) => {
      try {
        // A project file dropped on any load button opens as a project.
        if (looksLikeProjectFile(text)) {
          openProjectText(text, file.name);
          return;
        }
        // FullProf's ILL `.dat` templates share the extension but differ in
        // header — route each to its own reader before the generic detector.
        if (looksLikeInstrm6(text)) {
          applyInstrm6Powder(text, file.name);
          return;
        }
        if (looksLikeIllD1b(text)) {
          applyIllPowder(text, file.name);
          return;
        }
        const fmt = detectDataFormat({ text, filename: file.name, instrument: instrumentLoaded ? instrument : undefined });
        const tag = `[${fmt.source}/${fmt.confidence}]`;
        if (fmt.dataType === "pdf") {
          // PDFgui .fgr fit exports carry the CALCULATED curve in the G(r)
          // column — rebuild the observed one instead of mis-reading it.
          const fgr = looksLikeFgr(text, file.name) ? parseFgr(text) : null;
          const read = fgr
            ? { pattern: fgrToPattern(fgr, { id: `${structure.id}-pdf`, filename: file.name }), leftOut: fgr.leftOut }
            : readPdfData(text, { id: `${structure.id}-pdf`, filename: file.name, ...(pdfRadiation ? { scatteringType: pdfRadiation } : {}) });
          const parsed = read.pattern;
          if (parsed.points.length < 3) throw new Error(`fewer than 3 usable G(r) rows${leftOutNote(read.leftOut)}`);
          dataAccepted();
          sayLeftOut(file.name, read.leftOut);
          setScNuclearDataset(null);
          setPdfDataset(parsed);
          const now = pageNow.current;
          // Read again as neutron data, the file stays on the page it opened, and the line with it if it still stands.
          setStartedFresh((now.restore.pdf && now.pdfDataset?.id !== parsed.id) || (pdfRadiation && now.startedFresh?.deref() === now.pdfDataset) ? new WeakRef(parsed) : null);
          if (parsed.radiationAssumed) {
            setRadiationNotice({
              text: `“${file.name}” names no radiation, so it is read as X-ray data. Neutrons weight the pairs differently (Mn, Ti, V, Li and H scatter with negative lengths).`,
              neutron: () => onLoadData(file, "neutron"),
            });
          }
          setStep(0);
          setDetection(null);
          const errs = parsed.reciprocal?.sigma ? ", its errors propagated to σ_G(r) — see the S(Q) tab" : "";
          const provenance =
            parsed.sourceKind === "sq" ? ` (S(Q) → G(r) transformed at load${errs})` :
            parsed.sourceKind === "fq" ? ` (F(Q) → G(r) transformed at load${errs})` :
            parsed.sourceKind === "fgr" ? " (PDFgui fit export: Gobs = Gcalc + Gdiff)" : "";
          requestStep("load", `Loaded ${file.name}`, true);
          setMessage(
            `Loaded PDF “${file.name}” · ${parsed.points.length} pts · ${parsed.scatteringType} ${tag}` +
            `${parsed.qmax !== undefined ? ` · Qmax ${parsed.qmax}` : ""}${provenance}. Real-space G(r) fit ready. ${fmt.note}`,
          );
          return;
        }
        if (fmt.dataType === "single-crystal") {
          // Pairing convention (Phase 3): a `<name>_mag.*` file loaded while a
          // nuclear dataset is present is routed to the magnetic partner (for
          // joint co-refinement) rather than replacing the nuclear set — so a
          // `_nuc` + `_mag` pair loads as one session. A `_nuc`/plain file is the
          // nuclear set (and clears any stale magnetic partner via the setter).
          if (/_mag\.[^.]+$/i.test(file.name) && scDataset) {
            onLoadMagneticData(file);
            return;
          }
          const loaded = loadReflectionDataset(text, structure, `${structure.id}-hkl`, file.name, structureFile ? { wavelength: structureFile.wavelength, ...(structureFile.hklf !== undefined ? { hklf: structureFile.hklf } : {}) } : {});
          if (loaded.kept < 1) throw new Error("no usable reflections in the file");
          dataAccepted();
          sayLeftOut(file.name, loaded.leftOut ?? []);
          setPdfDataset(null);
          setScNuclearDataset(loaded.dataset);
          setStartedFresh(pageNow.current.restore.singleCrystal && pageNow.current.scDataset?.id !== loaded.dataset.id ? new WeakRef(loaded.dataset) : null);
          const read = readNote(loaded, file.name);
          if (read) setNotice(read);
          setDetection(null);
          requestStep("load", `Loaded ${file.name}`, true);
          announce.current = loaded;
          fileRead("nuclear", loaded);
          return;
        }
        const leftOut = applyPowder(text, file.name, fmt, tag);
        powderAccepted();
        sayLeftOut(file.name, leftOut);
        setDetection(fmt);
      } catch (e) {
        sayNotLoaded(DATA_NOT_LOADED, e);
      }
    });
  }

  // Phase 2: load a COMPANION magnetic reflection file (.int/.hkl) to co-refine
  // with the already-loaded nuclear dataset. Kept separate from onLoadData (which
  // would replace the nuclear dataset); this only pairs a second file.
  function onLoadMagneticData(file: File): void {
    if (!scDataset) { setMessage("Load the nuclear reflections first, then add the magnetic file."); return; }
    file.text().then((text) => {
      try {
        const loaded = loadReflectionDataset(text, structure, `${structure.id}-mag-hkl`, file.name, { role: "magnetic", ...(structureFile?.hklf !== undefined ? { hklf: structureFile.hklf } : {}) });
        if (loaded.kept < 1) throw new Error("no usable reflections in the magnetic file");
        dataAccepted();
        sayLeftOut(file.name, loaded.leftOut ?? []);
        setScMagneticDataset(loaded.dataset);
        fileRead("partner", loaded);
        const read = readNote(loaded, file.name);
        if (read) setNotice(read);
        requestStep("load", `Loaded magnetic ${file.name}`);
        setMessage(
          `Loaded magnetic “${file.name}” · ${loaded.kept} reflections [${loaded.format}]` +
          `${describeDrops(loaded)}. Joint nuclear + magnetic co-refinement ready.`,
        );
      } catch (e) {
        sayNotLoaded(MAGNETIC_DATA_NOT_LOADED, e);
      }
    });
  }

  // ILL D1B/D20 constant-wavelength neutron powder (numor format). Uses the
  // loaded CW instrument (e.g. the D1B .irf → λ + Caglioti U/V/W) when present;
  // otherwise a neutron default at the D1B wavelength, and loading the .irf
  // afterwards re-seeds the widths (onLoadInstrument rebuilds the spec).
  // FullProf INSTRM=6 (D2B/3T2/G4.2) CW neutron powder. The wavelength comes
  // from the file header (or the loaded CW instrument, which then supplies the
  // Caglioti widths when its .irf is loaded).
  function applyInstrm6Powder(text: string, filename: string): void {
    const cw = instrumentLoaded && instrument.kind === "constantWavelength" ? instrument : null;
    const parsed = parseFullProfInstrm6(text, {
      id: `${structure.id}-powder`, name: filename,
      radiation: { kind: "neutron", wavelength: cw?.wavelength ?? 2.5 },
      ...(cw ? { wavelength: cw.wavelength } : {}),
    });
    if (parsed.points.length < 3) throw new Error("fewer than 3 usable data rows");
    const wavelength = parsed.wavelength ?? cw?.wavelength ?? 2.5;
    const next = withPattern(page, parsed, { name: filename, text });
    powderAccepted();
    setDetection(null); // this reader knows the format from the header itself
    setPage(next);
    const last = parsed.points[parsed.points.length - 1]!;
    setMessage(`Loaded FullProf INSTRM=6 powder “${filename}” · ${parsed.points.length} pts · 2θ ${parsed.points[0]!.x.toFixed(2)}–${last.x.toFixed(2)}° · neutron λ=${wavelength} Å${carriedNote(structureCarried(next.session))}.`);
    requestStep("load", `Loaded data ${filename}`);
  }

  function applyIllPowder(text: string, filename: string): void {
    const cw = instrumentLoaded && instrument.kind === "constantWavelength" ? instrument : null;
    const wavelength = cw?.wavelength ?? 2.52; // D1B graphite λ
    const parsed = parseIllD1b(text, { id: `${structure.id}-powder`, name: filename, radiation: { kind: "neutron", wavelength }, wavelength });
    if (parsed.points.length < 3) throw new Error("fewer than 3 usable data rows");
    const next = withPattern(page, parsed, { name: filename, text });
    powderAccepted();
    setDetection(null); // this reader knows the format from the header itself
    setPage(next);
    const last = parsed.points[parsed.points.length - 1]!;
    setMessage(
      `Loaded ILL powder “${filename}” · ${parsed.points.length} pts · 2θ ${parsed.points[0]!.x.toFixed(2)}–${last.x.toFixed(2)}° · neutron λ=${wavelength} Å` +
      `${cw ? " (Caglioti widths from instrument)" : " — load the .irf for Caglioti widths"}${carriedNote(structureCarried(next.session))}.`,
    );
    requestStep("load", `Loaded data ${filename}`);
  }

  /**
   * Data card unit override: re-read the loaded powder file with the user's unit
   * at the top of the detector's priority chain. Everything the unit implies —
   * radiation, profile shape, the whole parameter spec — is rebuilt from it, so
   * this is a genuine re-load, not a relabelled axis. Only possible while the
   * file's text is still held (`rawData`), i.e. for a file the user loaded.
   */
  function onOverrideXUnit(xUnit: PowderXUnit): void {
    const raw = session.rawData;
    if (!raw) return;
    const fmt = detectDataFormat({
      text: raw.text,
      filename: raw.name,
      instrument: instrumentLoaded ? instrument : undefined,
      override: { xUnit },
    });
    // The file is read again as it was read: a project saved before GSAS-II's reading of TOF abscissae keeps its own.
    // A saved project can hold a file that is refused now (parsers/numberTable.ts): the page stays as it is, and says why.
    let leftOut: readonly LeftOutRow[];
    try {
      leftOut = applyPowder(raw.text, raw.name, fmt, `[${fmt.source}/${fmt.confidence}]`, raw.bank, null, tofAbscissaeOf(raw));
    } catch (e) {
      sayNotLoaded(DATA_NOT_LOADED, e);
      return;
    }
    powderAccepted();
    sayLeftOut(raw.name, leftOut);
    setDetection(fmt);
  }

  /**
   * Data card bank chooser: read another bank of the loaded GSAS histogram
   * file, every refinement value and state kept but for the scale and
   * background, the bank's own (app/bankKeep.ts), in one History step
   * ("Data bank N → M, bank M's own scale and background"). An instrument
   * file with several banks follows (app/bankFollow.ts): when it has the new
   * data bank's bank, the instrument switches to it in the same step, its
   * rows taking that bank's values, and the cards and the switched rows say
   * so until the next action; when it has none, the instrument stays and
   * Refine is held on the card.
   */
  function onDataBank(bank: number): void {
    const raw = session.rawData;
    if (!raw || raw.bank === bank) return;
    const fmt = detectDataFormat({ text: raw.text, filename: raw.name, instrument: instrumentLoaded ? instrument : undefined });
    if (fmt.dataType !== "powder") return;
    // Another bank of the file is read as the bank on the page was (parsers/tofBins.ts), so the kept cell fits it.
    applyPowder(raw.text, raw.name, fmt, `[${fmt.source}/${fmt.confidence}]`, bank, "chooser", tofAbscissaeOf(raw));
    setDemoActive(false);
  }

  /**
   * The Instrument card's "Use bank M's parameters as a starting point": on a
   * data bank the instrument file has no bank for, the user takes bank M's
   * parameters anyway (the card offers the bank whose difC is closest to the
   * data's DIFC; app/bankFollow.ts withStartingPoint). Kept with the file
   * (`startingPointFor`), so Refine runs and the card, the Validation view,
   * the report and a bundle's README state it; one History step.
   */
  function onStartingPoint(bank: number): void {
    const coverage = bankCoverage(session, instrument, instrumentLoaded);
    if (!coverage || coverage.startingPoint) return;
    const next = withStartingPoint(page, bank);
    if (!next) return;
    setPage(next);
    const now = bankCoverage(next.session, next.instrument, next.instrumentLoaded);
    if (now) setMessage(startingPointWarning(now.uncovered).line);
    requestStep("edit", startingPointStepLabel(bank, coverage.uncovered.dataBank));
  }

  /**
   * New data on the page (app/bankKeep.ts landData): the instrument follows
   * the data's bank, another bank of the same file keeps the refinement
   * values; the lines saying so are shown until the next action.
   */
  function followed(before: PowderPage, next: PowderPage, dataLabel: string, how: "chooser" | "load"): DataLanding {
    const l = landData(before, next, dataLabel, how);
    if (l.follow) setBankFollowMark({ session: l.page.session, note: followNote(l.follow.bank), rows: new Set(switchedRows(before.session.powderParams, l.page.session.powderParams)) });
    if (l.kept && l.note) setBankKeptMark({ session: l.page.session, note: l.note });
    // The data file's window for the new bank (app/bankKeep.ts), set in the same commit as the new
    // pattern, so the workbench's pattern-change reset gives way to it and the step records it.
    const window = l.window;
    if (window) setRestore((prev) => ({ token: prev.token + 1, powderView: { fitRange: window, displayUnit: null, manualPeakD: [], token: prev.token + 1 } }));
    return l;
  }

  /**
   * Powder data on the page. `follow`: the instrument follows the data's bank
   * (app/bankFollow.ts), for a new file ("load": the step is the load's,
   * "… · instrument bank N") and for the Data card's chooser ("chooser":
   * "Instrument bank N, following data bank N"); a re-read of the same bank
   * in another unit leaves the instrument as it is. Another bank of the file
   * on the page, by either way, keeps every refinement value and state but
   * the scale and background, which are the bank's own (app/bankKeep.ts:
   * "Data bank N → M, bank M's own scale and background"). Gives back the
   * rows of the file that gave no point, for the caller to say (sayLeftOut).
   */
  function applyPowder(text: string, filename: string, fmt: DetectedFormat, tag: string, askedBank?: number, follow: "chooser" | "load" | null = "load", tofAbscissae: TofAbscissae = TOF_ABSCISSAE): readonly LeftOutRow[] {
    const id = `${structure.id}-powder`;
    const isGsasCsv = /(^|,)\s*"?obs"?\s*,/i.test(text) && /calc/i.test(text);
    const isGsasHist = isGsasHistogram(text);
    // A GSAS histogram with several banks: one bank at a time. The bank asked
    // for (the Data card's chooser), else bank 1 (the file's first bank when it
    // has no bank 1); the bank read is kept with the file.
    const banks = isGsasHist ? dataBanksOf(text, tofAbscissae) : null;
    const bank = banks && banks.length > 1 ? (banks.find((b) => b.bankNumber === askedBank) ?? defaultDataBank(banks)).bankNumber : undefined;
    const bankOpt = bank !== undefined ? { bank } : {};
    const dataLabel = bank !== undefined ? `Loaded data ${filename}, bank ${bank}` : `Loaded data ${filename}`;
    // The instrument follows the data's bank, and another bank of the file on the page keeps the refinement values (one step, its label says so).
    const land = (next: PowderPage): { page: PowderPage; kept: DataBankSwitch | null; note: string | null } => {
      const out = follow ? followed(page, next, dataLabel, follow) : { page: next, label: dataLabel, kept: null, note: null };
      requestStep("load", out.label);
      setPage(out.page);
      return out;
    };
    // Time-of-flight abscissae: GSAS-II's reading for a file loaded now, the record's own for a file read again (above);
    // the record keeps it for the next re-read, whatever the unit now. (A GSAS-II CSV export holds GSAS-II's own bin
    // centres and is taken as it is, whatever the record says.)
    const file: LoadedFile = { name: filename, text, ...bankOpt, tofAbscissae };
    if (fmt.xUnit === "tof") {
      const overlay = isGsasCsv ? parseGsasCsvPattern(text, id, filename) : null;
      const table = overlay || isGsasHist ? null : readPowderData(text, { id, name: filename, xUnit: "tof", radiation: { kind: "neutron-tof" }, tofAbscissae });
      const parsed = overlay
        ? overlay.pattern
        : table
          ? table.pattern
          : parseGsasHistogramPattern(text, id, filename, { radiation: { kind: "neutron-tof" }, ...bankOpt, tofAbscissae });
      const leftOut = (overlay ?? table)?.leftOut ?? [];
      if (parsed.points.length < 3) throw new Error(`fewer than 3 usable data rows${leftOutNote(leftOut)}`);
      // A GSAS-II CSV carries its own calc/background (shown as a reference
      // overlay), and without a TOF calibration (difC) peaks cannot be placed:
      // both stay view-only. A plain TOF pattern with a loaded TOF instrument is
      // refined with the back-to-back-exponential profile (withPattern).
      const { page: next, kept, note } = land(withPattern(page, parsed, file, overlay ? { calc: overlay.calc, background: overlay.background } : undefined));
      if (next.session.powderProfile.shape !== "tof") {
        setMessage(
          overlay
            ? `Loaded powder “${filename}” · ${parsed.points.length} pts · TOF ${tag} with GSAS-II calc overlay (reference). ${fmt.note}`
            : `Loaded powder “${filename}” · ${parsed.points.length} pts · TOF ${tag}. Load a TOF instrument (.instprm with difC) to refine. ${fmt.note}`,
        );
        return leftOut;
      }
      if (kept) {
        setMessage(`Loaded powder “${filename}”, bank ${kept.to} · ${parsed.points.length} pts · TOF ${tag}. ${note ?? ""} ${fmt.note}`);
        return leftOut;
      }
      setMessage(`Loaded powder “${filename}” · ${parsed.points.length} pts · TOF ${tag}. ${next.session.powderParams.length} parameters, back-to-back-exponential profile${carriedNote(structureCarried(next.session))} — click “Refine”. ${fmt.note}`);
      return leftOut;
    }
    const table = isGsasHist ? null : readPowderData(text, { id, name: filename, xUnit: fmt.xUnit, radiation: fmt.radiation, ...(fmt.radiation.kind !== "neutron-tof" ? { wavelength: fmt.radiation.wavelength } : {}) });
    const parsed = table ? table.pattern : parseGsasHistogramPattern(text, id, filename, { radiation: fmt.radiation, ...bankOpt, tofAbscissae });
    const leftOut = table?.leftOut ?? [];
    if (parsed.points.length < 3) throw new Error(`fewer than 3 usable data rows${leftOutNote(leftOut)}`);
    // Constant-wavelength data: a still-selected TOF instrument (e.g. the
    // bundled demo's) doesn't apply, so the page goes back to the default
    // instrument (withPattern): loading a different dataset type switches the
    // workbench into the matching mode instead of staying view-only.
    const { page: next, kept, note } = land(withPattern(page, parsed, file));
    if (kept) {
      setMessage(`Loaded powder “${filename}”, bank ${kept.to} · ${parsed.points.length} pts · unit=${fmt.xUnit} ${tag}. ${note ?? ""} ${fmt.note}`);
      return leftOut;
    }
    setMessage(`Loaded powder “${filename}” · ${parsed.points.length} pts · unit=${fmt.xUnit} ${tag}. ${next.session.powderParams.length} symmetry-allowed parameters${carriedNote(structureCarried(next.session))}. Scale auto-estimated — click “Refine”. ${fmt.note}`);
    return leftOut;
  }

  /**
   * An instrument file on the page. Of a file with several banks, the bank
   * asked for (the Instrument card's chooser), else the bank of the data on
   * the page when the file has it, else the file's lowest-numbered bank, as
   * GSAS-II; the bank applied is kept with the file. One History step.
   */
  function applyInstrument(name: string, text: string, askedBank?: number, bundledDefault?: string): void {
    try {
      const opts = { ...(askedBank !== undefined ? { bank: askedBank } : {}), ...(bundledDefault !== undefined ? { bundledDefault } : {}) };
      // The rows built again from the new instrument (withInstrument), so the
      // profile reflects it whichever of the files came first.
      const { page: next, bank: chosen, banks, multi } = withInstrumentFile(page, name, text, opts);
      const parsed = chosen.parameters;
      setPage(next);
      setNotice((n) => (n?.startsWith(INSTRUMENT_NOT_LOADED) ? null : n));
      const which = multi ? ` bank ${chosen.bank} of ${banks}` : "";
      const fromDefault = defaultInstrumentById(bundledDefault);
      const what = fromDefault ? `default ${fromDefault.instrument} (${fromDefault.cycle}) ` : "";
      setMessage(
        parsed.kind === "tof"
          ? `Loaded ${what}TOF instrument${which}: difC=${parsed.difC.toFixed(2)}, Zero=${(parsed.zero ?? 0).toFixed(3)}. Profile re-seeded.`
          : `Loaded ${what}CW instrument${which}: λ=${parsed.wavelength} Å. Profile re-seeded.`,
      );
      if (chosen.extras.reading) setMessage(`Instrument calibration line: ${chosen.extras.reading}.`);
      requestStep("load", fromDefault ? defaultStepLabel(fromDefault, multi ? chosen.bank : null) : multi ? `Loaded instrument ${name}, bank ${chosen.bank}` : `Loaded instrument ${name}`);
    } catch (e) {
      // In the notice bar, as a structure file's: a refused file changes nothing on the page, so the reason has to be said.
      const text = `${INSTRUMENT_NOT_LOADED} ${name}: ${e instanceof Error ? e.message : String(e)}`;
      setMessage(text);
      setNotice(text);
    }
  }

  function onLoadInstrument(file: File): void {
    file.text().then((text) => applyInstrument(file.name, text));
  }

  /** Instrument card bank chooser: apply another bank of the loaded instrument file (a default stays a default). */
  function onInstrumentBank(bank: number): void {
    const raw = session.rawInstrument;
    if (!raw || raw.bank === bank) return;
    applyInstrument(raw.name, raw.text, bank, raw.bundledDefault);
  }

  /**
   * The Instrument card's "Use default … parameters": the bundled file of that
   * instrument (app/defaultInstruments.ts), fetched now and loaded as a user's
   * file is, with its id kept beside the text. Only on the click.
   */
  function onUseDefaultInstrument(id: string): void {
    const d = defaultInstrumentById(id);
    if (!d) return;
    d.load().then(
      (text) => {
        // A data bank the file leaves out gets no other bank's parameters (the card offers nothing for it; this is the same rule).
        const uncovered = defaultUncovered(d, text, dataBankRef(currentDataBank(dataBanksOf(session.rawData?.text, tofAbscissaeOf(session.rawData)), session.rawData)));
        if (uncovered) setMessage(uncovered.line);
        else applyInstrument(d.fileName, text, undefined, d.id);
      },
      (e: unknown) => setMessage(`The default instrument file could not be loaded: ${e instanceof Error ? e.message : String(e)}`),
    );
  }

  /** An X-ray instrument's polarization and Kα₂ ratio, on the instrument and on
   *  the pattern's radiation (which the model reads): constants the fit cannot
   *  determine, so they are set, never refined. */
  function onInstrumentConstants(update: InstrumentConstants): void {
    setPage((p) => withInstrumentConstants(p, update));
    requestStep("settings", "Instrument constants changed");
  }

  // Header export buttons follow the active mode, calling into the engine's
  // published handlers. The report comes first on every page — one HTML
  // document summarising the study — then the technique's own files. Labels
  // the shell can know (they depend only on session state it owns); behavior
  // lives in the engines.
  // One entry, "For a MOTIF figure…", on every page: the one standard file that fits the page (forMotif.ts).
  const forMotifAction = (ref: EngineExportsRef): ExportAction => ({
    label: FOR_MOTIF_LABEL,
    help: () => ref.current?.forMotif?.choice().help ?? "",
    onClick: () => ref.current?.forMotif?.write(),
  });
  const reportHint = "Self-contained HTML report: data and model, the fit figure and agreement factors, the refined atomic and magnetic structures with esds, every parameter, and the refinement's diagnostics";
  const engineExports: ExportAction[] = pdfDataset
    ? [
        { label: "Report", hint: reportHint, onClick: () => pdfExports.current?.report?.() },
        { label: "CIF", onClick: () => pdfExports.current?.cif?.() },
        { label: "CSV", onClick: () => pdfExports.current?.csv?.() },
        forMotifAction(pdfExports),
        {
          label: "PDFgui / diffpy-CMI bundle (.zip)",
          hint: "The fit for PDFfit2, the engine of PDFgui and diffpy-CMI: the structure (.stru and CIF), the data, a script that refines the same parameters there and compares the results, the PDFgui project builder, and a README with the conventions",
          onClick: () => pdfExports.current?.pdfguiBundle?.(),
        },
      ]
    : scDataset
    ? [
        { label: "Report", hint: reportHint, onClick: () => scExports.current?.report?.() },
        { label: "CIF", onClick: () => scExports.current?.cif?.() },
        { label: ".int", onClick: () => scExports.current?.scInt?.() },
        forMotifAction(scExports),
      ]
    : [
        { label: "Report", hint: reportHint, onClick: () => powderExports.current?.report?.() },
        { label: "CIF", hint: "Refined atomic structure in its space group: cell and asymmetric unit with esds, agreement factors", onClick: () => powderExports.current?.cif?.() },
        ...(session.magnetic && session.magnetic.moments.length > 0
          ? [{ label: "mCIF", hint: "Magnetic structure in its magnetic space group — the magnetic cell for k ≠ 0, with centering / anti-translations — plus the moment loop", onClick: () => powderExports.current?.mcif?.() }]
          : []),
        { label: "CSV", onClick: () => powderExports.current?.csv?.() },
        { label: "Plot data (.json)", hint: "The fit for a plotting program, in one file: the curves, the fit range, the agreement factors, and each phase's reflections with their indices", onClick: () => powderExports.current?.plotData?.() },
        forMotifAction(powderExports),
        { label: "GSAS-II bundle (.zip)", onClick: () => powderExports.current?.gsas2Bundle?.() },
        { label: "FullProf bundle (.zip)", onClick: () => powderExports.current?.fullprofBundle?.() },
      ];
  // An exporter that refuses the model throws; the notice bar says why, whichever item was clicked (exportGuard.ts).
  const headerExports: ExportAction[] = engineExports.map((a) => ({ ...a, onClick: guardExport(a.onClick, setNotice) }));

  // The workbench opens clean: until the user loads the demo or their own CIF
  // (which replaces the empty session), the shell shows the landing view and
  // hides the workflow steps and exports.
  const hasContent = session.powderSource !== EMPTY_SOURCE || scDataset !== null || pdfDataset !== null;

  // GPU acceleration preference, owned by the shell because the header chip is
  // its control and the powder engine is its consumer. On by default where a
  // WebGPU adapter exists (constant-wavelength single-phase fits only; it falls back
  // to the CPU pool wherever it does not apply); the chip turns it off for
  // anyone who wants the exact f64 CPU path as the reference, and the choice is
  // remembered per browser.
  const [gpuEnabled, setGpuEnabled] = useState(readGpuPreference);
  const setGpu = useCallback((on: boolean): void => {
    setGpuEnabled(on);
    writeGpuPreference(on);
  }, []);
  // Does the CURRENT model include magnetic moments? The shell owns the powder
  // session, so it reads that directly; the single-crystal and PDF engines own
  // theirs and report it (one flag each — both can be mounted at once, and the
  // active technique decides which counts).
  const [scMagnetic, setScMagnetic] = useState(false);
  const [pdfMagnetic, setPdfMagnetic] = useState(false);
  const magneticInModel = pdfDataset
    ? pdfMagnetic
    : scDataset
      ? scMagnetic
      : !!session.magnetic && session.magnetic.moments.length > 0;
  const headerSteps = hasContent
    ? withMagneticPresent(
        pdfDataset ? pdfSteps(pdfDataset, session.extraPhases.length) : scDataset ? SC_STEPS : STEPS,
        magneticInModel,
        pdfDataset
          ? "An mPDF spin model is part of this fit — open the magnetic PDF page"
          : "Magnetic moments are part of this refinement — open the magnetic analysis",
      )
    : IDLE_STEPS;

  return (
    // The shell is exactly the window: header and footer are fixed
    // chrome and the content column between them takes the rest. That is what
    // lets a working row fill a 16:9 screen without anyone computing how tall
    // the chrome happens to be — and a page whose content genuinely exceeds the
    // window (the magnetic workflow, single crystal) scrolls inside the column
    // instead of pushing the footer off-screen. Its sizing lives in
    // workbench.css (.wb-shell): the height must follow the dynamic viewport on
    // iOS and undo the large-screen UI zoom, and on phones the whole page
    // scrolls instead, header included.
    // The phone's run bar (RunActions.tsx) hides while the Copilot is open.
    <CopilotOpenContext.Provider value={agentOpen}>
    <div className={agentOpen ? "wb-frame wb-frame-agent" : agentRail ? "wb-frame wb-frame-rail" : "wb-frame"}>
    <div className="wb-shell">
      <WorkbenchHeader
        steps={headerSteps}
        active={step}
        onStep={setStep}
        version={`v${APP_VERSION}`}
        exports={hasContent ? headerExports : []}
        technique={hasContent ? (pdfDataset ? "pdf" : scDataset ? "sc" : "rietveld") : null}
        onOpenProject={onOpenProject}
        {...(hasContent ? { onSaveProject, onCloseProject } : {})}
        gpu={{ enabled: gpuEnabled, onChange: setGpu }}
        {...(hasContent ? { history: stepHistory } : {})}
      />
      {noticeShown && (
        <div role="alert" style={noticeBar}>
          <span style={{ flex: 1 }}>{noticeShown}</span>
          {settingChoice?.candidates.map((c) => (
            <button key={c.symbol} onClick={() => settingChoice.pick(c.symbol)} style={noticeAction} title={`Hall symbol ${c.hall}`}>
              Use {c.symbol} ({c.description})
            </button>
          ))}
          <button onClick={() => { setNotice(null); setSettingChoice(null); }} style={noticeClose} title="Dismiss">✕</button>
        </div>
      )}
      {radiationNotice && (
        <div role="alert" style={noticeBar}>
          <span style={{ flex: 1 }}>{radiationNotice.text}</span>
          <button onClick={radiationNotice.neutron} style={noticeAction} title="Load the file again as neutron data">
            It is neutron data
          </button>
          <button onClick={() => setRadiationNotice(null)} style={noticeClose} title="Keep X-ray">✕</button>
        </div>
      )}
      {[...new Set(otherProbes)].map((text) => text && !scPage.hidden.includes(text) && (
        <div key={text} role="alert" style={noticeBar}>
          <span style={{ flex: 1 }}>{text}</span>
          <button onClick={() => setScPage((p) => ({ ...p, hidden: [...p.hidden, text] }))} style={noticeClose} title="Dismiss">✕</button>
        </div>
      ))}
      {startedFresh && (startedFresh.deref() === scDataset || startedFresh.deref() === pdfDataset) && (
        <div role="alert" style={noticeBar}>
          <span style={{ flex: 1 }}>The new data start from the structure. Earlier refined values and settings are only in a project file saved before.</span>
          <button onClick={() => setStartedFresh(null)} style={noticeClose} title="Dismiss">✕</button>
        </div>
      )}
      {autosaveOffer && !hasContent && (
        <div role="status" style={offerBar}>
          <span style={{ flex: 1 }}>
            Restore your last session — “{autosaveOffer.title}”, {autosaveOffer.steps} step{autosaveOffer.steps === 1 ? "" : "s"}, saved{" "}
            {new Date(autosaveOffer.savedAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}?
          </span>
          <button style={offerButton} onClick={() => { openProjectText(autosaveOffer.text, "the autosaved session", false); setAutosaveOffer(null); }}>Restore</button>
          <button style={offerButton} onClick={() => { void clearAutosave(); setAutosaveOffer(null); }}>Discard</button>
        </div>
      )}
      {/* The powder engine stays mounted in single-crystal and PDF mode (hidden) so all
          its state — fit range, plot mode, k-search picks — survives switching.
          On a clean start it renders its load cards + an empty-state placeholder. */}
      <WorkbenchErrorBoundary resetKeys={[session]} visible={!scDataset && !pdfDataset} onClear={clearWorkbench}>
      <PowderWorkbench
        page={page}
        setPage={setPage}
        ownStructure={ownStructure}
        client={client.current}
        active={!scDataset && !pdfDataset}
        step={step}
        onStep={setStep}
        setMessage={setMessage}
        onNotice={setNotice}
        exportsRef={powderExports}
        onLoadData={onLoadData}
        onLoadCif={onLoadCif}
        onReplaceCif={onReplaceCif}
        onAddPhase={onAddPhase}
        onAddStructure={addPhaseStructure}
        onRemovePhase={onRemovePhase}
        onClearStructures={onClearStructures}
        detection={detection}
        {...(session.rawData ? { onOverrideXUnit } : {})}
        onLoadInstrument={onLoadInstrument}
        {...(session.rawData ? { onDataBank } : {})}
        onInstrumentBank={onInstrumentBank}
        onUseDefaultInstrument={onUseDefaultInstrument}
        onStartingPoint={onStartingPoint}
        // The switch's highlight holds while the page is the one the switch made: the next action ends it.
        bankFollow={bankFollowMark && bankFollowMark.session === session ? bankFollowMark : null}
        bankKept={bankKeptMark && bankKeptMark.session === session ? bankKeptMark.note : null}
        onInstrumentConstants={onInstrumentConstants}
        onLoadDemo={onLoadDemo}
        demos={demos}
        onOpenProject={onOpenProject}
        useGpu={gpuEnabled}
        {...(restore.powderView ? { viewRestore: restore.powderView } : {})}
        stepHistory={stepHistory}
        agentLink={agentLink}
      />
      </WorkbenchErrorBoundary>
      {pdfDataset && (
        // PDF mode (auto-switched on loading a reduced .gr). Keyed on the dataset
        // id so a new file remounts with a fresh parameter set.
        <WorkbenchErrorBoundary resetKeys={[pdfDataset, structure, session.extraPhases, restore.token]} onClear={clearWorkbench}>
        <main className="wb-main" style={{ flex: 1 }}>
          <PdfWorkbench onMagneticPresent={setPdfMagnetic} onNotice={setNotice} key={`${pdfDataset.id}#${restore.token}`} structure={structure} pattern={pdfDataset} extraPhases={session.extraPhases} ownStructure={ownStructure} client={client.current} step={step} onStep={setStep} exportsRef={pdfExports} onLoadData={onLoadData} onLoadCif={onLoadCif} onReplaceCif={onReplaceCif} onAddPhase={onAddPhase} onRemovePhase={onRemovePhase} {...(demo === "pdf" ? { presetValues: gata4se8PdfExample().refinedParams, presetFitRange: gata4se8PdfExample().fitRange } : {})} {...(restore.pdf?.pattern === pdfDataset ? { restore: restore.pdf } : {})} stepHistory={stepHistory} agentLink={agentLink} />
        </main>
        </WorkbenchErrorBoundary>
      )}
      {scDataset && (
        // Single-crystal mode (auto-switched on loading hkl/fcf data). Keyed on
        // the dataset id so a new file remounts with a fresh parameter set.
        <WorkbenchErrorBoundary resetKeys={[scDataset, scMagneticDataset, structure, restore.token]} onClear={clearWorkbench}>
        <main className="wb-main" style={{ flex: 1 }}>
          <SingleCrystalWorkbench onMagneticPresent={setScMagnetic} onNotice={setNotice} key={`${scDataset.id}#${restore.token}`} structure={structure} dataset={scDataset} magneticDataset={scMagneticDataset} client={client.current} step={step} onStep={setStep} {...(instrumentLoaded && instrument.kind === "constantWavelength" && instrument.radiationKind ? { instrumentProbe: instrument.radiationKind } : {})} exportsRef={scExports} onLoadData={onLoadData} onLoadMagneticData={onLoadMagneticData} onLoadCif={onLoadCif} {...(restore.singleCrystal ? (restore.singleCrystal.dataset === scDataset ? { restore: restore.singleCrystal } : { carriedRadiation: restore.singleCrystal }) : {})} {...(structureFile ? { structureFileNotes: structureFile.notes, structureFileName: structureFile.name } : {})} stepHistory={stepHistory} agentLink={agentLink} />
        </main>
        </WorkbenchErrorBoundary>
      )}
      {/* The memory pill in the left corner, the credits centred on the page:
          the corner cells are equal, so the credits stay where they were. */}
      <footer className="wb-footer" style={copyrightBar}>
        <span className="wb-footer-memory" style={{ display: "flex", minWidth: 0 }}>
          <MemoryBadge />
        </span>
        <span className="wb-footer-credits" style={footerCredits}>
          <span>© 2026 Tsung-Han Yang</span>
          <span aria-hidden style={{ color: theme.faintest }}>·</span>
          <a href="https://github.com/drthyang/materia-platform#readme" target="_blank" rel="noopener noreferrer" style={footerLink}>
            About &amp; documentation
          </a>
          <span aria-hidden style={{ color: theme.faintest }}>·</span>
          <a href="https://github.com/drthyang/materia-platform/blob/main/docs/LIMITATIONS.md" target="_blank" rel="noopener noreferrer" style={footerLink}>
            Limitations
          </a>
        </span>
      </footer>
    </div>
    {closeAsk && (
      <CloseProjectDialog
        onSave={() => { if (onSaveProject()) closeProject(); else setCloseAsk(false); }}
        onDiscard={closeProject}
        onCancel={() => setCloseAsk(false)}
      />
    )}
    {agentOpen && <AgentDrawer agent={agent} method={agentMethod} onClose={() => setAgentOpen(false)} />}
    {agentRail && <AgentRail unread={answers > seenAnswers} pending={agent.pending.length} onOpen={() => setAgentOpen(true)} />}
    {agent.reportOpen && agent.report && (
      <AgentReportViewer
        report={agent.report}
        onClose={agent.closeReport}
        onCif={(() => {
          // The page the report was written on, while it is the one open.
          const exports = agent.report.technique === "pdf" ? pdfExports : powderExports;
          return exports.current?.cif ? () => exports.current?.cif?.() : undefined;
        })()}
      />
    )}
    </div>
    </CopilotOpenContext.Provider>
  );
}

const noticeBar: React.CSSProperties = { display: "flex", alignItems: "center", gap: 12, padding: `8px ${space.edge}`, fontSize: 12.5, background: theme.warnBg, borderBottom: `1px solid ${theme.warnBorder}`, color: theme.warnInk, lineHeight: 1.45 };
const noticeAction: React.CSSProperties = { border: `1px solid ${theme.warnBorder}`, background: "transparent", color: theme.warnInk, cursor: "pointer", fontSize: 12, padding: "3px 8px", borderRadius: 4, whiteSpace: "nowrap" };
const noticeClose: React.CSSProperties = { border: "none", background: "transparent", color: theme.warnInk, cursor: "pointer", fontSize: 13, padding: "0 4px" };
const offerBar: React.CSSProperties = { display: "flex", alignItems: "center", gap: 10, padding: `8px ${space.edge}`, fontSize: 12.5, background: theme.noteBg, borderBottom: `1px solid ${theme.noteBorder}`, color: theme.noteInk, lineHeight: 1.45 };
const offerButton: React.CSSProperties = { border: `1px solid ${theme.noteBorder}`, background: theme.surface, color: theme.ink, borderRadius: 7, padding: "3px 12px", fontSize: 12.5, cursor: "pointer" };
// Three columns: the memory pill's corner, the credits, an equal empty corner.
// 7px above and below: with the 20px pill the bar keeps the text line's 35px.
const copyrightBar: React.CSSProperties = { display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto minmax(0, 1fr)", alignItems: "center", columnGap: 8, padding: `7px ${space.edge}`, fontSize: 11, color: theme.faint, borderTop: `1px solid ${theme.border}`, background: theme.raised };
const footerCredits: React.CSSProperties = { display: "flex", flexWrap: "wrap", justifyContent: "center", alignItems: "center", gap: "2px 8px" };
const footerLink: React.CSSProperties = { color: theme.secondary, textDecoration: "none" };

/** How the notice of a data file that was refused starts; the next data load clears it. */
const DATA_NOT_LOADED = "Data load failed";
const MAGNETIC_DATA_NOT_LOADED = "Magnetic data load failed";
/** How the notice of the rows a data file lost starts; the next data load clears it. */
const ROWS_LEFT_OUT = "Not every row was read of “";
/** How the notice of an instrument file that was refused starts; the next one that loads clears it. */
const INSTRUMENT_NOT_LOADED = "Instrument file not loaded —";

/** The load message's note on a structure carried from the previous fit. */
function carriedNote(carried: number): string {
  return carried > 0 ? ` · the structure starts where the last fit left it (${carried} cell, position, ADP and occupancy values; Reset returns to the CIF)` : "";
}
