/**
 * MCP tool handlers over the pure refinement core — the callable surface an
 * agent uses to run refinement the way a crystallographer does: parse → build →
 * refine → **assess** → **suggest** → **interpret**.
 *
 * Every handler is a pure function (JSON args → JSON result) with no MCP
 * dependency, so they are unit-testable directly; `host.ts` adds the transport
 * (schemas, server-side refs, `path`, `free`). The domain models are
 * methods-free data (the same constraint the Web Worker protocol enforces), so
 * they cross the tool boundary unchanged. Statelessness is deliberate: an agent
 * threads the structure / pattern / result through calls (as refs the server
 * resolves), so every agent-driven run is reproducible by replaying the same
 * resolved tool calls (see docs/AGENT_TOOLS.md).
 */

import { bundleSpeciesNotes } from "@/core/export/species";
import { squaredFromText } from "@/core/diffraction/squaredF";
import type { StructureModel } from "@/core/crystal/types";
import type { PdfPattern, PdfScatteringType, PowderPattern, SineTransformRecord } from "@/core/diffraction/types";
import type { InstrumentParameters } from "@/core/diffraction/instrument";
import { isMagneticModelParameterKind, isMomentParameterKind, type LinearRestraint, type ParameterBinding, type RefinementOptions, type RefinementParameter, type RefinementResult } from "@/core/refinement/types";
import { profileFields, requireRawCounts, type FitRange, type PowderProfile } from "@/core/workflow/powder";
import type { MagneticModel } from "@/core/magnetic/types";
import { parseMagneticCif } from "@/parsers/cif";
import { readPowderData } from "@/parsers/powderData";
import { leftOutNote, rowsLeftOut, type RowsLeftOut } from "@/parsers/numberTable";
import { readPdfData } from "@/parsers/pdfData";
import { looksLikeFgr, parseFgr, fgrToPattern, type FgrSignal } from "@/parsers/fgrData";
import { detectDataFormat } from "@/parsers/detectFormat";
import { defaultInstrumentBank, instrumentBank, parseInstrumentFile, parseInstrumentParameters, unreadBankSentence } from "@/parsers/instrument";
import { buildPowderSpec, loadedCorrections, type MustrainModel, type SampleCorrections } from "@/app/powderSpec";
import { irfNotices, lorentzZUnused } from "@/app/bankChoice";
import { observationsIn, pageLeftOut, scoredWindow, type ShortDPage, type Window } from "@/app/shortD";
import { runPowderRefinement, runPdfRefinement, runMpdfRefinement } from "@/workers/runPowder";
import { powderCurves, powderWeighting } from "@/core/workflow/powder";
import { cellCheckWindow, checkCellSymmetry, type CellSymmetryCheck } from "@/core/workflow/cellSymmetryCheck";
import {
  buildPdfSpec,
  buildMultiPhasePdfSpec,
  buildPdfProblem,
  pdfCurves,
  multiPhasePdfCurves,
  pdfPartialCurves,
  pdfPhaseCurves,
  optimalPdfScale,
  correlatedMotionConflict,
  zeroAdpWarning,
  PDF_STAGE_KINDS,
} from "@/core/workflow/pdf";
import { buildMpdfSpec, mpdfComponents, unsupportedMpdfModel, MPDF_STAGE_KINDS } from "@/core/workflow/mpdf";
import { computeAgreementFactors } from "@/core/refinement/factors";
import { axisContext, convertAxisArray, convertAxisValue, tofCalibrationOf } from "@/visualization/axisUnits";
import { posteriorReading, type ParameterReading } from "@/core/diagnostics/posteriorReading";
import { cellCheckReading, dScaleReading } from "@/core/diagnostics/cellReading";
import type { DataRangeReading } from "@/core/diagnostics/dataRange";
import { fitRangeSentence, readFitRange } from "@/core/diagnostics/fitRangeReading";
import { axisPlausibility } from "@/core/diagnostics/axisReading";
import { generateReflections } from "@/core/diffraction/reflections";
import { powderResidual as corePowderResidual, type PowderResidual as CorePowderResidual } from "@/core/diagnostics/powderResidual";
import { unexplainedPeaks, type PeakReading } from "@/core/diagnostics/unexplainedPeaks";
import { abscissaFromD, radiationOf } from "@/core/diffraction/instrument";
import { bondLengths } from "@/core/crystal/geometry";
import { centringTranslations } from "@/core/crystal/symmetry";
import { bondValenceReading, bondValenceSums, type BondValenceSum } from "@/core/crystal/bondValence";
import { analyzeSiteSymmetry, type SiteSymmetry } from "@/core/crystal/siteSymmetry";
import { classifyPointGroup } from "@/core/crystal/pointGroup";
import { reviewSymmetry, type SymmetryReview } from "@/core/diagnostics/symmetryReview";
import { isGsasHistogram, parseGsasHistogram, parseGsasHistogramPattern } from "@/parsers/gsasHistogram";
import { cagliotiOf } from "@/core/workflow/leBail";
import { searchPropagationVector, type KSearchOptions } from "@/core/magnetic/kSearch";
import { magneticSubgroupLattice, latticeCandidateLabel, latticeRepresentatives } from "@/core/magnetic/subgroupLattice";
import { allowedMomentDirections } from "@/core/magnetic/allowedMoments";
import { magneticOrbitRepresentatives } from "@/core/crystal/cellExpansion";
import { buildMagneticModel, momentFitRows, momentModelPropagation } from "@/core/magnetic/momentModel";
import { describePropagation } from "@/core/magnetic/propagation";
import { offeredKParameters } from "@/core/magnetic/refinableK";
import { buildMagneticPowderProblem, magneticPowderComponents, magneticStage1Parameters } from "@/core/workflow/magneticPowder";
import { rankNextParameterGroups } from "@/core/workflow/nextParameters";
import { buildPowderProblem } from "@/core/workflow/powder";
import { applyMagneticMoments } from "@/core/workflow/magnetic";
import { multiPhaseCurves, phaseBindingsFor } from "@/core/workflow/multiPhase";
import { applyParameters } from "@/core/workflow/apply";
import { resolveTies, withEsds } from "@/core/refinement/constraints";
import { buildDistortionModes, buildSymmetryModes } from "@/core/crystal/distortionModes";
import { refine, refineParallel, yCalcOfResult, type RefinementProblem } from "@/core/refinement/engine";
import { refineStagedAsync } from "@/core/refinement/staged";
import { pointsLeftOutView, type PointsLeftOut } from "@/core/refinement/pointSelection";
import { stagesFromKindGroups } from "@/core/workflow/structureRefinement";
import { boxcarScan, momentMultiStart, poolSolver } from "@/workers/strategy";
import { momentKickFloor, type MomentDegeneracy } from "@/core/magnetic/canonicalize";
import { ALTERNATION_MAX_ROUNDS, runMomentsFit, zeroStartSentences, type MomentsFitOutcome, type ZeroStartTest } from "@/core/magnetic/momentsFit";
import {
  boxcarPlanIssue,
  boxcarScannedMax,
  boxcarWindows,
  type BoxcarDirection,
} from "@/core/workflow/pdfBoxcar";
import { XI_DEFAULT_STEP, correlationLengthEstimate, freeInstrumentCautions, qbroadRowOf, qdampRowOf, withDataSigma } from "@/core/workflow/pdfCorrelationLength";
import { formDeltaChi2, formsNote, jointFromTwoStarts, jointTwoPhaseFit, localStructureParameters, type JointTwoPhaseFit, type TwoPhaseLocalModel } from "@/core/workflow/pdfTwoPhaseJoint";
import { SHARED_KINDS, localModelParameters, twoPhaseCorrelationLength, type CrossoverFit } from "@/core/workflow/pdfTwoPhaseXi";
import type { SingleCrystalDataset } from "@/core/diffraction/types";
import { atSatellites, listedText, parseFullProfInt, looksLikeFullProfInt } from "@/parsers/fullprofInt";
import { looksLikeSnsTofHkl, parseSnsTofHkl } from "@/parsers/snsTofHkl";
import { batchesNotInInt, intRowsOf, writeFullProfInt } from "@/core/export/fullprofInt";
import { refinementBundle, type BundleTarget } from "@/core/export/bundle";
import type { BackgroundType } from "@/core/diffraction/background";
import { instrumentBackgroundDefault } from "@/core/workflow/backgroundDefaults";
import type { CifRefinementMeta } from "@/core/export/cif";
import { parseHklRows } from "@/parsers/hkl";
import { isCifReflectionLoop, isRefinementListing, parseFcf, parseShelxHkl } from "@/parsers/shelxHkl";
import {
  mergeToMagneticSupercell,
  expandStructureToSupercell,
  buildModulatedMomentModel,
  type ModulatedIon,
} from "@/core/magnetic/magneticSupercell";
import { createNodeEvaluatorPool } from "@/mcp/nodeEvaluator";
import {
  samplePosterior,
  samplePosteriorParallel,
  type SampleResult,
  type WalkerState,
} from "@/core/refinement/bayes/sampler";
import { sampleNuts, type NutsState } from "@/core/refinement/bayes/nuts";
import type { NoiseModel, PriorSpec } from "@/core/refinement/bayes/logPosterior";
import type { PdfRefinementProblem } from "@/core/workflow/pdf";
import { buildProblemForSpec } from "@/workers/runPowder";
import type { EvaluatorSpec } from "@/workers/protocol";
import type { SymmetryOperation } from "@/core/crystal/types";
import type { Vec3 } from "@/core/math/types";
import {
  assessRefinement,
  suggestNextSteps,
  type AssessmentInput,
  type RefinementAssessment,
} from "@/core/diagnostics/assessment";
import { interpretStructure } from "@/core/diagnostics/interpret";
import { minMax } from "@/core/math/extent";

const DEFAULT_INSTRUMENT: InstrumentParameters = { kind: "constantWavelength", wavelength: 1.54 };

/** Parse a CIF/mCIF into a structure (and magnetic model, when present). A
 *  CIF without symmetry operations whose space group fits several settings is
 *  an error naming them; `spaceGroupSetting` picks one. A CIF with no symmetry
 *  at all needs `spaceGroupSetting: "P 1"`. */
export function parse_structure(args: { cif: string; id?: string; spaceGroupSetting?: string }): { structure: StructureModel; magnetic: MagneticModel | null; notes?: string[] } {
  const { structure, magnetic, symbolNote, numberNote } = parseMagneticCif(
    args.cif,
    args.id ?? "loaded",
    args.spaceGroupSetting !== undefined ? { spaceGroupSetting: args.spaceGroupSetting } : {},
  );
  const notes = [symbolNote, numberNote].filter((note) => note !== null);
  return { structure, magnetic, ...(notes.length ? { notes } : {}) };
}

/** Classify + parse powder data; returns the pattern and how the format was detected. */
export function parse_powder_data(args: { text: string; filename?: string; instrument?: InstrumentParameters; bank?: number }): {
  detected: { dataType: string; xUnit?: string; source: string; confidence: string; note?: string };
  pattern: PowderPattern;
  summary: { points: number; xUnit: string; xMin: number; xMax: number; radiation: string; bank?: number; banksInFile?: number[]; rowsLeftOut?: RowsLeftOut };
} {
  // The instrument sets the radiation: X-ray or neutron, λ, polarization, a lab tube's Kα₂.
  const fmt = detectDataFormat({ text: args.text, filename: args.filename ?? "data", ...(args.instrument ? { instrument: args.instrument } : {}) });
  if (fmt.dataType !== "powder") throw new Error(`detected ${fmt.dataType} data, not powder — use the single-crystal path`);
  // A GSAS histogram (BANK records: STD/ESD/ALT/FXYE, CONST or TOF binning)
  // is read as the app reads it; its packed rows are not columns.
  // A GSAS histogram's banks, one per bank number: the bank asked for, else the file's first, as before.
  const banks = isGsasHistogram(args.text) ? parseGsasHistogram(args.text).banks : null;
  const banksInFile = banks ? [...new Set(banks.filter((b) => b.points.length > 0).map((b) => b.bankNumber))] : [];
  if (args.bank !== undefined && !banksInFile.includes(args.bank)) {
    throw new Error(banks ? `Bank ${args.bank} not found in the data file (it has bank${banksInFile.length === 1 ? "" : "s"} ${banksInFile.join(", ")})` : "`bank` selects a bank of a GSAS histogram file; this file has no banks");
  }
  const bankRead = args.bank ?? banks?.[0]?.bankNumber;
  const { pattern, leftOut } = isGsasHistogram(args.text)
    ? { pattern: parseGsasHistogramPattern(args.text, "data", args.filename ?? "data", { radiation: fmt.radiation, ...(args.bank !== undefined ? { bank: args.bank } : {}) }), leftOut: [] }
    : readPowderData(args.text, {
      id: "data",
      name: args.filename ?? "data",
      xUnit: fmt.xUnit,
      radiation: fmt.radiation,
      ...(fmt.radiation.kind !== "neutron-tof" ? { wavelength: fmt.radiation.wavelength } : {}),
    });
  if (pattern.points.length < 3) throw new Error(`fewer than 3 usable data rows${leftOutNote(leftOut)}`);
  const xs = pattern.points.map((p) => p.x);
  return {
    detected: { dataType: fmt.dataType, ...(fmt.xUnit ? { xUnit: fmt.xUnit } : {}), source: fmt.source, confidence: fmt.confidence, ...(fmt.note ? { note: fmt.note } : {}) },
    pattern,
    summary: {
      points: pattern.points.length, xUnit: pattern.xUnit, xMin: minMax(xs).min, xMax: minMax(xs).max, radiation: pattern.radiation.kind,
      ...(bankRead !== undefined ? { bank: bankRead, banksInFile } : {}),
      ...rowsLeftOut(leftOut),
    },
  };
}

/**
 * Parse an instrument-parameter file (.instprm / .prm / .irf) into a CW or TOF
 * calibration. Of a file with several banks: the bank asked for, else its
 * lowest-numbered bank (GSAS-II's default). Where the file numbers its banks
 * the result says which was read and which the file holds (`fileBanks`). A
 * bank that could not be read (parsers/instrument.ts: a value of its
 * calibration is not a plain number) is in `fileBanks.notRead` with the
 * reason, not in `inFile`, and asking for it is an error that gives the
 * reason; what could not be read of the bank returned (its profile, another
 * value) is in `notRead`. Of a classic GSAS `.prm`, GSAS-II's own
 * warning on the profile it reads (function 2 under the older header) is in
 * `warning`.
 */
export function parse_instrument(args: { text: string; bank?: number }): InstrumentParameters & {
  readonly fileBanks?: { readonly read: number; readonly inFile: readonly number[]; readonly notRead?: readonly { readonly bank: number | null; readonly reason: string }[] };
  readonly notRead?: readonly string[];
  readonly warning?: string;
} {
  const parameters = parseInstrumentParameters(args.text, args.bank);
  const file = parseInstrumentFile(args.text);
  const inFile = file.banks.flatMap((b) => (b.bank === null ? [] : [b.bank]));
  const bank = args.bank !== undefined ? instrumentBank(file, args.bank) ?? defaultInstrumentBank(file) : defaultInstrumentBank(file);
  const read = args.bank ?? bank.bank;
  const notRead = [
    ...(bank.extras.gsasProfileNotRead !== undefined ? [`profile not read (the calibration alone is returned): ${bank.extras.gsasProfileNotRead}`] : []),
    ...(bank.extras.gsasNotRead ?? []),
    // With no numbered bank to list them beside, the banks that were not read are said here.
    ...(read === null || inFile.length === 0 ? (file.unread ?? []).map(unreadBankSentence) : []),
  ];
  // GSAS-II's own warning on the profile it reads from this bank (function 2 under the older PRCF header).
  // A constant-wavelength Lorentzian Z the page does not use, in the file's own letter and unit (as the Instrument card says it).
  const z = lorentzZUnused(bank);
  // A FullProf .irf's value started at the page's bound, its second wavelength's row: said with the Z.
  const notUsed = [...(z ? [z.sentence] : []), ...irfNotices(bank, bank.parameters)];
  const said = { ...(notRead.length > 0 ? { notRead } : {}), ...(notUsed.length > 0 ? { notUsed: notUsed.join(" ") } : {}), ...(bank.extras.gsasWarning !== undefined ? { warning: `GSAS-II warns: "${bank.extras.gsasWarning}". The profile terms are GSAS-II's reading of the file and are not a calibration of the peak shape.` } : {}) };
  if (read === null || inFile.length === 0) return { ...parameters, ...said };
  return { ...parameters, fileBanks: { read, inFile, ...(file.unread ? { notRead: file.unread.map((u) => ({ bank: u.bank, reason: u.reason })) } : {}) }, ...said };
}

/**
 * The axial asymmetry of the rows a tool builds itself, as the app's page
 * loads the same files (app/powderSpec.ts loadedCorrections; THY-88). Left
 * out: on when the instrument gives S/L and H/L, at the file's values, on 2θ
 * data with the file's Caglioti profile; off otherwise. `true`: on, at the
 * file's values or S/L = H/L = 0.01 without them, and refused where the
 * correction cannot work, as the Agent's set_corrections refuses it.
 * `false`: off.
 */
function asymmetryCorrections(tool: string, instrument: InstrumentParameters, pattern: PowderPattern, asymmetry: boolean | undefined): SampleCorrections | undefined {
  if (asymmetry === undefined) return loadedCorrections(instrument, pattern);
  if (!asymmetry) return undefined;
  if (pattern.xUnit !== "twoTheta" || instrument.kind !== "constantWavelength") throw new Error(`${tool}: the axial asymmetry (Finger–Cox–Jephcoat) is for constant-wavelength 2θ data`);
  // All three: with U alone the profile would take V = 0 and W = 1 (app/powderSpec.ts), which no file gave.
  const missing = (["u", "v", "w"] as const).filter((k) => instrument[k] === undefined).map((k) => k.toUpperCase());
  if (missing.length > 0) throw new Error(`${tool}: the axial asymmetry needs the instrument's Caglioti U, V, W (an instrument file from parse_instrument); missing: ${missing.join(", ")}`);
  return { asymmetry: true };
}

/** `calculatedWeights` weighs raw counts alone: on other data a tool given it, by itself or in a profile, would not weigh as asked, and refuses it with the reason. */
function refuseUnreadWeights(tool: string, asked: { readonly calculatedWeights?: boolean } | undefined, pattern: PowderPattern): void {
  if (asked?.calculatedWeights) requireRawCounts(`${tool}: calculatedWeights is`, pattern);
}

/**
 * Build the symmetry-allowed refinement parameter set + bindings + profile for a
 * structure/pattern. Only symmetry-allowed parameters are created, so the agent
 * literally cannot free a forbidden one — the search space is pre-pruned.
 */
export function build_refinement(args: {
  structure: StructureModel;
  pattern: PowderPattern;
  instrument?: InstrumentParameters;
  backgroundTerms?: number;
  backgroundType?: BackgroundType;
  mustrain?: MustrainModel;
  asymmetry?: boolean;
  calculatedWeights?: boolean;
}): { parameters: RefinementParameter[]; bindings: ParameterBinding[]; profile: PowderProfile; freeCount: number } {
  refuseUnreadWeights("build_refinement", args, args.pattern);
  const instrument = args.instrument ?? DEFAULT_INSTRUMENT;
  // The instrument's default background (POWGEN TOF: log interpolate, 3
  // points) for what the call leaves out; the count follows the basis.
  const own = instrumentBackgroundDefault(args.pattern, instrument);
  const backgroundType = args.backgroundType ?? own?.type;
  const backgroundTerms = args.backgroundTerms ?? (own && backgroundType === own.type ? own.terms : 4);
  const spec = buildPowderSpec(
    args.structure,
    args.pattern,
    instrument,
    true,
    backgroundTerms,
    {},
    args.mustrain ?? "isotropic",
    asymmetryCorrections("build_refinement", instrument, args.pattern, args.asymmetry),
    backgroundType,
  );
  return {
    parameters: spec.params,
    bindings: spec.bindings,
    profile: { ...spec.profile, ...(args.calculatedWeights ? { calculatedWeights: true } : {}) },
    freeCount: spec.params.filter((p) => !p.fixed && !p.expression).length,
  };
}

/**
 * The cell / space-group check at the start of a refinement — a sanity check,
 * not a gate: a Le Bail fit refines the cell from peak positions alone, then
 * reads the leftover. A wrong cell or a missing phase shows as unindexed
 * peaks. Intensity at a forbidden reflection is a flag to note and revisit at
 * the end (review_symmetry, on the refined residual), not a reason to change
 * the space group before the structure is refined.
 */
/**
 * The data's ends: where the fit window should start and stop (just below the
 * first reflection; in a gap below an edge that is not real data, or where the
 * peaks have faded), each cut in a gap between reflections. With `parameters`,
 * `bindings` and `profile` the calculated curve is the model's at those values;
 * with a converged `result` its residual is read too.
 */
export function check_fit_range(args: {
  structure: StructureModel;
  pattern: PowderPattern;
  instrument?: InstrumentParameters;
  extraPhases?: StructureModel[];
  parameters?: RefinementParameter[];
  bindings?: ParameterBinding[];
  profile?: PowderProfile;
  result?: RefinementResult;
  fitRange?: { min: number; max: number };
  asymmetry?: boolean;
}): DataRangeReading & { readonly proposedD: readonly [number, number] | null; readonly reading: string; readonly axisWarning?: string } {
  const instrument = args.instrument ?? DEFAULT_INSTRUMENT;
  if (args.pattern.xUnit === "tof" && instrument.kind !== "tof") {
    throw new Error("check_fit_range: a time-of-flight pattern needs its TOF instrument (difC) to place reflections");
  }
  if (args.extraPhases?.length && args.parameters) throw new Error("check_fit_range: pass parameters only for a single phase; for several, leave them out and the instrument's profile is used");
  refuseUnreadWeights("check_fit_range", args.profile, args.pattern);
  const spec = args.parameters && args.bindings && args.profile
    ? null
    : buildPowderSpec(args.structure, args.pattern, instrument, true, 4, {}, "isotropic", asymmetryCorrections("check_fit_range", instrument, args.pattern, args.asymmetry));
  const curves = powderCurves(args.structure, args.pattern, args.parameters ?? spec!.params, args.bindings ?? spec!.bindings, args.profile ?? spec!.profile);
  const zero = (args.parameters ?? []).find((p) => p.kind === "zeroShift")?.value;
  const ctx = axisContext(args.pattern, args.instrument, zero, tofCalibrationOf(args.parameters ?? []));
  const unit = args.pattern.xUnit;
  const x = args.pattern.points.map((p) => p.x);
  const yObs = args.pattern.points.map((p) => p.yObs);
  const d = x.map((v) => convertAxisValue(v, unit, "dSpacing", ctx));
  const reading = readFitRange({
    unit,
    x,
    yObs,
    points: args.pattern.points,
    yCalc: curves.yCalc,
    ...(curves.yBackground ? { yBackground: curves.yBackground } : {}),
    // The residual is a fit's only when the curve is drawn at the refined values.
    fitted: args.result?.status === "converged" && !!args.parameters,
    d,
    phases: [args.structure, ...(args.extraPhases ?? [])],
    xOf: (v) => convertAxisValue(v, "dSpacing", unit, ctx),
    window: args.fitRange ?? null,
  });
  const words = {
    unit,
    dOf: (v: number) => convertAxisValue(v, unit, "dSpacing", ctx),
    apply: "pass it on as `fitRange` to refine_powder and check_cell_symmetry",
  };
  const p = reading.proposed;
  const extent = minMax(x);
  const axisWarning = axisPlausibility({ unit, extent, d, structure: args.structure });
  return {
    ...reading,
    proposedD: p ? [convertAxisValue(p.min, unit, "dSpacing", ctx), convertAxisValue(p.max, unit, "dSpacing", ctx)] : null,
    reading: fitRangeSentence(reading, words),
    ...(axisWarning ? { axisWarning } : {}),
  };
}

export function check_cell_symmetry(args: {
  structure: StructureModel;
  pattern: PowderPattern;
  instrument?: InstrumentParameters;
  extraPhases?: StructureModel[];
  fitRange?: { min: number; max: number };
  dMin?: number;
  significance?: number;
  /** Not a tool input: the app's time limit on the Le Bail fit (throws `LeBailStopped` when it returns true). */
  shouldStop?: () => boolean;
}): CellSymmetryCheck & { reading: string; pointsLeftOut?: PointsLeftOut } {
  const instrument = args.instrument ?? DEFAULT_INSTRUMENT;
  if (args.pattern.xUnit === "tof" && instrument.kind !== "tof") {
    throw new Error("check_cell_symmetry: a time-of-flight pattern needs its TOF instrument (difC) to place reflections");
  }
  const spec = buildPowderSpec(args.structure, args.pattern, instrument, true, 1, {}, "isotropic");
  const isCell = (kind: string): boolean => kind === "cellLength" || kind === "cellAngle";
  const tof = instrument.kind === "tof"
    ? { difC: instrument.difC, difA: instrument.difA ?? 0, difB: instrument.difB ?? 0, zero: instrument.zero ?? 0 }
    : undefined;
  // An instrument file's TOF peak coefficients start the Le Bail widths.
  const tofProfile = instrument.kind === "tof" && instrument.alpha !== undefined && instrument.beta0 !== undefined && instrument.sig1 !== undefined
    ? {
      alpha: instrument.alpha, beta0: instrument.beta0, sig1: instrument.sig1,
      ...(instrument.beta1 !== undefined ? { beta1: instrument.beta1 } : {}),
      ...(instrument.betaQ !== undefined ? { betaQ: instrument.betaQ } : {}),
      ...(instrument.sig0 !== undefined ? { sig0: instrument.sig0 } : {}),
      ...(instrument.sig2 !== undefined ? { sig2: instrument.sig2 } : {}),
      ...(instrument.sigQ !== undefined ? { sigQ: instrument.sigQ } : {}),
    }
    : undefined;
  // A loaded instrument's resolution curve shapes the Le Bail widths (the
  // default instrument's generic one would mislead).
  const caglioti = args.instrument ? cagliotiOf(args.instrument) : undefined;
  const check = checkCellSymmetry(
    args.structure,
    args.pattern,
    spec.params.filter((p) => isCell(p.kind)),
    spec.bindings.filter((b) => isCell(b.kind)),
    {
      ...(tof ? { tof } : {}),
      ...(caglioti ? { caglioti } : {}),
      ...(tofProfile ? { tofProfile } : {}),
      ...(args.extraPhases ? { extraPhases: args.extraPhases } : {}),
      ...(args.fitRange ? { fitRange: args.fitRange } : {}),
      ...(args.dMin !== undefined ? { dMin: args.dMin } : {}),
      ...(args.significance !== undefined ? { significance: args.significance } : {}),
      ...(typeof args.shouldStop === "function" ? { shouldStop: args.shouldStop } : {}),
    },
  );
  // The app's reading (core/diagnostics/cellReading.ts): the d scale from the pattern's own peaks first.
  const ctx = axisContext(args.pattern, args.instrument);
  const d = args.pattern.points.map((p) => convertAxisValue(p.x, args.pattern.xUnit, "dSpacing", ctx));
  const scale = dScaleReading(d, args.pattern, args.structure, args.instrument);
  return { ...check, ...pointsLeftOutView(args.pattern.points, cellCheckWindow(args.pattern, args.dMin, args.fitRange, tof)), reading: cellCheckReading(check, { loaded: args.structure.cell, unit: args.pattern.xUnit, scale, tools: { review: "review_symmetry" } }) };
}

/**
 * Run a constrained least-squares refinement of the given (freed) parameters.
 * The numerical optimization is the deterministic Levenberg–Marquardt engine —
 * the agent chooses *what* to free, never the values. Returns the full result
 * (refined values, esds, agreement, and the SVD/correlation/at-bound
 * diagnostics) plus the observation count and residual for `assess_refinement`,
 * and `parameters` — the input set carrying the refined values, ready to feed
 * the next refinement block or `assess_refinement` unchanged.
 */
export async function refine_powder(args: {
  structure: StructureModel;
  pattern: PowderPattern;
  parameters: RefinementParameter[];
  bindings: ParameterBinding[];
  profile: PowderProfile;
  instrument?: InstrumentParameters;
  extraPhases?: StructureModel[];
  fitRange?: { min: number; max: number };
  maxIterations?: number;
}): Promise<{ result: RefinementResult; parameters: RefinementParameter[]; observationCount: number; pointsLeftOut?: PointsLeftOut; residual: PowderResidual; parallel: { workers: number } | null }> {
  refuseUnreadWeights("refine_powder", args.profile, args.pattern);
  // One set of options for both paths below. The Jacobian is finite differences
  // on both: the pool computes no closed-form powder columns, and the serial
  // runner's own default would (occupancy, B_iso), moving the last digits.
  const options = { maxIterations: args.maxIterations ?? 20, analyticDerivatives: false };

  // Parallel fast path (single-phase): the Jacobian columns fan out over
  // a node worker-thread pool when the runtime supports it (the bundled MCP
  // server does; vitest/vite-node fall back to the serial driver). With the
  // options shared, the trajectory is bit-identical either way:
  // refinePowderJacobian.test.ts, and engineParallel.test.ts for the drivers.
  let parallel: { workers: number } | null = null;
  let result: RefinementResult | null = null;
  const singlePhase = !args.extraPhases || args.extraPhases.length === 0;
  if (singlePhase) {
    const spec: EvaluatorSpec = {
      kind: "powder",
      structure: args.structure,
      pattern: args.pattern,
      parameters: args.parameters,
      bindings: args.bindings,
      ...profileFields(args.profile),
      ...(args.fitRange ? { fitRange: args.fitRange } : {}),
    };
    const pool = await createNodeEvaluatorPool(spec);
    if (pool) {
      try {
        result = await refineParallel(buildProblemForSpec(spec), options, pool);
        parallel = { workers: pool.size };
      } finally {
        await pool.dispose();
      }
    }
  }
  if (!result) {
    result = runPowderRefinement({
      type: "refinePowder",
      requestId: 0,
      structure: args.structure,
      ...(args.extraPhases && args.extraPhases.length ? { extraPhases: args.extraPhases } : {}),
      pattern: args.pattern,
      parameters: args.parameters,
      bindings: args.bindings,
      ...profileFields(args.profile),
      ...(args.fitRange ? { fitRange: args.fitRange } : {}),
      options,
    });
  }

  const refined = args.parameters.map((p) => ({ ...p, value: result.parameters[p.id] ?? p.value }));
  // The points are those the fit was built with, at the rows' starting values.
  return { result, parameters: refined, ...fitPoints(args), residual: powderResidual(args, refined), parallel };
}

/** The residual refine_powder hands assess_refinement: in d, inside the fit window, with σ and every line of the model. */
export type PowderResidual = CorePowderResidual;

/**
 * The refined model's residual (core/diagnostics/powderResidual.ts, as the
 * in-app Agent builds it): every phase's calculated pattern (the one the
 * refinement fitted), in d with the refined zero taken out, the points it
 * fitted, each point's σ, and every phase's reflections in its refined cell.
 */
function powderResidual(
  args: { structure: StructureModel; pattern: PowderPattern; bindings: ParameterBinding[]; profile: PowderProfile; instrument?: InstrumentParameters; extraPhases?: StructureModel[]; fitRange?: { min: number; max: number } },
  refined: readonly RefinementParameter[],
): PowderResidual {
  const phases = [{ structure: args.structure, id: args.structure.id }, ...(args.extraPhases ?? []).map((s) => ({ structure: s, id: s.id }))];
  const curves = phases.length > 1
    ? multiPhaseCurves(phases, args.pattern, refined, args.bindings, args.profile)
    : powderCurves(args.structure, args.pattern, refined, args.bindings, args.profile);
  const ctx = axisContext(args.pattern, args.instrument, refined.find((p) => p.kind === "zeroShift")?.value, tofCalibrationOf(refined));
  const d = args.pattern.xUnit === "dSpacing" ? [...curves.x] : convertAxisArray(curves.x, args.pattern.xUnit, "dSpacing", ctx);
  const values = resolveTies(refined, Object.fromEntries(refined.map((p) => [p.id, p.value])));
  const refinedPhases = phases.map((ph) => applyParameters(ph.structure, phaseBindingsFor(args.bindings, ph.id), values).model);
  return corePowderResidual({ curves, d, pattern: args.pattern, phases: refinedPhases, fitRange: args.fitRange ?? null }).residual;
}

/** What a powder tool was given, as far as its points are concerned. */
interface PointsArgs {
  readonly structure: StructureModel;
  readonly extraPhases?: readonly StructureModel[];
  readonly pattern: PowderPattern;
  readonly parameters: readonly RefinementParameter[];
  readonly bindings: readonly ParameterBinding[];
  readonly profile: PowderProfile;
  readonly fitRange?: FitRange;
}
const pointsPage = (args: PointsArgs): ShortDPage => ({ structure: args.structure, extraPhases: args.extraPhases ?? [], pattern: args.pattern, powderParams: args.parameters, powderBindings: args.bindings, powderProfile: args.profile });
/** The call's fit range as a window; an end it leaves open is the pattern's. */
function windowOf(args: PointsArgs): Window | null {
  if (!args.fitRange) return null;
  const extent = minMax(args.pattern.points.map((p) => p.x));
  return { min: args.fitRange.min ?? extent.min, max: args.fitRange.max ?? extent.max };
}

/** `pointsLeftOut` of a fit of these rows, counted as the page and the Copilot count them (app/shortD.ts): inside the call's window, as far as the reflection list reaches. */
function leftOutOfFit(args: PointsArgs): { pointsLeftOut?: PointsLeftOut } {
  const note = pageLeftOut(pointsPage(args), windowOf(args));
  return note ? { pointsLeftOut: { count: note.count, why: note.why, meaning: note.detail } } : {};
}
/** The points a fit of these rows uses, and those left out, over that one window. */
const fitPoints = (args: PointsArgs): { observationCount: number; pointsLeftOut?: PointsLeftOut } => ({
  observationCount: observationsIn({ x: args.pattern.points.map((p) => p.x), yObs: args.pattern.points.map((p) => p.yObs) }, windowOf(args), pointsPage(args)),
  ...leftOutOfFit(args),
});

/**
 * The judgment tool: turn a refinement result into the structured "what matters"
 * an expert reads off it — trust verdict, dangerous correlations, at-bound and
 * unphysical parameters, ill-conditioning, over/under-parameterization, and
 * unexplained residual peaks (the missing-phase / magnetic-order signal).
 */
export function assess_refinement(args: {
  result: RefinementResult;
  parameters: RefinementParameter[];
  observationCount: number;
  /** The residual, with each point's σ and every phase's reflections when known (see AssessmentInput). */
  residual?: NonNullable<AssessmentInput["residual"]>;
  mode?: AssessmentInput["mode"];
  /** The restraints and mixed-site ADPs of the fit (see AssessmentInput). */
  restraints?: AssessmentInput["restraints"];
  sharedSiteAdps?: AssessmentInput["sharedSiteAdps"];
  /** The disorder assemblies of the parameters (see AssessmentInput). */
  disorder?: AssessmentInput["disorder"];
  /** The refined structures, for the physical checks (see AssessmentInput). */
  structures?: AssessmentInput["structures"];
  /** The B-at-0 rule's proposals and applied fixes (see AssessmentInput). */
  zeroAdp?: AssessmentInput["zeroAdp"];
}): RefinementAssessment {
  return assessRefinement({
    result: args.result,
    parameters: args.parameters,
    observationCount: args.observationCount,
    ...(args.residual ? { residual: args.residual } : {}),
    ...(args.mode ? { mode: args.mode } : {}),
    ...(args.restraints?.length ? { restraints: args.restraints } : {}),
    ...(args.sharedSiteAdps?.length ? { sharedSiteAdps: args.sharedSiteAdps } : {}),
    ...(args.disorder?.size ? { disorder: args.disorder } : {}),
    ...(args.structures?.length ? { structures: args.structures } : {}),
    ...(args.zeroAdp && (args.zeroAdp.proposals.length > 0 || args.zeroAdp.applied.length > 0) ? { zeroAdp: args.zeroAdp } : {}),
  });
}

/** The decision tool: rank the next actions given an assessment (sequencing only). */
export function suggest_next_steps(args: { assessment: RefinementAssessment }): ReturnType<typeof suggestNextSteps> {
  return suggestNextSteps(args.assessment);
}

/**
 * Evaluate the calculated pattern at the CURRENT parameter values — no
 * refinement. The cheap what-if tool: change a value (or a moment), evaluate,
 * compare wR. With a magnetic model the nuclear and magnetic components come
 * back separately, so an agent can see what the moments alone contribute.
 */
export function evaluate_pattern(args: {
  structure: StructureModel;
  pattern: PowderPattern;
  parameters: RefinementParameter[];
  bindings: ParameterBinding[];
  profile: PowderProfile;
  magnetic?: MagneticModel | null;
}): {
  curves: { x: number[]; yObs: number[]; yCalc: number[]; diff: number[]; yNuclear?: number[]; yMagnetic?: number[] };
  agreement: { wR: number; rFactor: number; goodnessOfFit: number | null };
  observationCount: number;
  pointsLeftOut?: PointsLeftOut;
} {
  refuseUnreadWeights("evaluate_pattern", args.profile, args.pattern);
  const curves = args.magnetic
    ? magneticPowderComponents(args.structure, args.magnetic, args.pattern, args.parameters, args.bindings, args.profile)
    : powderCurves(args.structure, args.pattern, args.parameters, args.bindings, args.profile);
  // The refinement's own weights and points (pointSelection.ts): the wR here is the one a fit of these points reports.
  // On the whole pattern, as far as the reflection list reaches: this tool takes no fit range.
  const whole: PointsArgs = { structure: args.structure, pattern: args.pattern, parameters: args.parameters, bindings: args.bindings, profile: args.profile };
  const weighting = powderWeighting(args.pattern, scoredWindow(pointsPage(whole), null) ?? undefined, args.profile);
  const weights = weighting.weightsAt?.(Float64Array.from(curves.yCalc)) ?? weighting.weights;
  const nFree = args.parameters.filter((p) => !p.fixed && !p.expression).length;
  const a = computeAgreementFactors(Float64Array.from(curves.yObs), Float64Array.from(curves.yCalc), weights, nFree);
  return {
    curves: {
      x: [...curves.x],
      yObs: [...curves.yObs],
      yCalc: [...curves.yCalc],
      diff: curves.yObs.map((o, i) => o - (curves.yCalc[i] ?? 0)),
      ...("yNuclear" in curves ? { yNuclear: [...curves.yNuclear] } : {}),
      ...("yMagnetic" in curves ? { yMagnetic: [...curves.yMagnetic] } : {}),
    },
    agreement: { wR: 100 * (a.rWeighted ?? 0), rFactor: 100 * a.rFactor, goodnessOfFit: a.goodnessOfFit ?? null },
    ...fitPoints(whole),
  };
}

/**
 * Simulate the powder pattern of a structure alone — "what would this phase
 * look like on this instrument?" Used for planning, phase identification by
 * eye, and generating a reference before any data is loaded. The grid follows
 * the instrument (2θ for CW, µs for TOF) unless an explicit range is given.
 */
export function simulate_pattern(args: {
  structure: StructureModel;
  instrument?: InstrumentParameters;
  xMin?: number;
  xMax?: number;
  points?: number;
  scale?: number;
  magnetic?: MagneticModel | null;
  asymmetry?: boolean;
}): {
  xUnit: string;
  curves: { x: number[]; yCalc: number[]; yNuclear?: number[]; yMagnetic?: number[] };
  summary: { points: number; xMin: number; xMax: number };
} {
  const instrument = args.instrument ?? DEFAULT_INSTRUMENT;
  const isTof = instrument.kind === "tof";
  // Default window: CW 5–120° 2θ; TOF the d = 0.6–6 Å band of the calibration.
  const xMin = args.xMin ?? (isTof ? abscissaFromD(instrument, 0.6) : 5);
  const xMax = args.xMax ?? (isTof ? abscissaFromD(instrument, 6) : 120);
  const n = Math.min(Math.max(args.points ?? 4000, 100), 20000);
  const grid = Array.from({ length: n }, (_, i) => xMin + (i * (xMax - xMin)) / (n - 1));
  const pattern: PowderPattern = {
    id: "sim",
    name: "simulated",
    xUnit: isTof ? "tof" : "twoTheta",
    radiation: isTof ? { kind: "neutron-tof" } : radiationOf(instrument, "xray"),
    points: grid.map((x) => ({ x, yObs: 0 })),
  };
  const spec = buildPowderSpec(args.structure, pattern, instrument, true, 1, {}, "isotropic", asymmetryCorrections("simulate_pattern", instrument, pattern, args.asymmetry));
  // The spec seeds scale against observed data (zeros here) and a background;
  // a simulation wants a clean pattern: unit scale, zero background.
  const params = spec.params.map((p) =>
    p.kind === "scale" ? { ...p, value: args.scale ?? 1 } : p.kind === "background" ? { ...p, value: 0 } : p,
  );
  const curves = args.magnetic
    ? magneticPowderComponents(args.structure, args.magnetic, pattern, params, spec.bindings, spec.profile)
    : powderCurves(args.structure, pattern, params, spec.bindings, spec.profile);
  return {
    xUnit: pattern.xUnit,
    curves: {
      x: [...curves.x],
      yCalc: [...curves.yCalc],
      ...("yNuclear" in curves ? { yNuclear: [...curves.yNuclear] } : {}),
      ...("yMagnetic" in curves ? { yMagnetic: [...curves.yMagnetic] } : {}),
    },
    summary: { points: n, xMin, xMax },
  };
}

/**
 * The reflection list: unique hkl families with d-spacing and multiplicity for
 * a structure, optionally with the instrument-frame position (2θ or TOF µs).
 * `absences: false` keeps nuclear-extinct families — where AFM magnetic
 * satellites live (see the local hexagonal golden case).
 */
export function reflection_list(args: {
  structure: StructureModel;
  dMin?: number;
  dMax?: number;
  absences?: boolean;
  instrument?: InstrumentParameters;
}): { reflections: { h: number; k: number; l: number; d: number; multiplicity: number; x?: number }[]; count: number } {
  const refs = generateReflections(
    args.structure.cell,
    args.structure.spaceGroup,
    args.dMin ?? 0.8,
    args.dMax ?? 10,
    { absences: args.absences ?? true },
  );
  const reflections = refs.map((r) => ({
    h: r.h, k: r.k, l: r.l, d: r.d, multiplicity: r.multiplicity,
    ...(args.instrument ? { x: abscissaFromD(args.instrument, r.d) } : {}),
  }));
  return { reflections, count: reflections.length };
}

/**
 * Bond-length sanity: nearest-neighbour distances (Å) up to a cutoff, from the
 * symmetry-expanded structure. The physical-plausibility check an expert runs
 * after refining positions (a 1.2 Å metal–metal contact means the refinement
 * went somewhere wrong).
 */
export function bond_geometry(args: { structure: StructureModel; cutoff?: number }): {
  bonds: { from: string; to: string; distance: number }[];
  shortest: { from: string; to: string; distance: number } | null;
  bondValence?: { sums: BondValenceSum[]; reading: string };
} {
  const bonds = bondLengths(args.structure, args.cutoff ?? 3.2);
  const sums = bondValenceSums(args.structure);
  return { bonds, shortest: bonds[0] ?? null, ...(sums.length ? { bondValence: { sums, reading: bondValenceReading(sums) } } : {}) };
}

/**
 * Per-site symmetry: for each atom, its multiplicity, point-group site symmetry,
 * and the symmetry-allowed refinable degrees of freedom (free positional
 * coordinates, anisotropic-ADP components, and magnetic-moment components). The
 * parameterization guardrail — read this before freeing coordinates or moments so
 * you never fight a symmetry constraint (e.g. an atom on a fixed special position
 * has 0 free coordinates; a site with `allowedMomentComponents: 0` cannot carry a
 * moment). Also reports the crystal's overall point group.
 */
export function analyze_site_symmetry(args: { structure: StructureModel }): {
  crystalPointGroup: string | null;
  sites: SiteSymmetry[];
} {
  return {
    crystalPointGroup: classifyPointGroup(args.structure.spaceGroup.operations).symbol,
    sites: analyzeSiteSymmetry(args.structure),
  };
}

/**
 * The residual's peaks, classified against the model's lines
 * (core/diagnostics/unexplainedPeaks.ts, as the in-app tool): unexplained (on
 * no phase's reflection: an impurity, the sample environment, magnetic order
 * off the nuclear lines) and misfits (on or beside a known reflection: what
 * refining the model fixes, or on a neutron pattern of magnetic ions, k = 0
 * order). With per-point σ (refine_powder's residual carries it) a peak must
 * stand 5σ above its own noise.
 */
export function find_unexplained_peaks(args: {
  residual: { d: number[]; yObs: number[]; yCalc: number[]; sigma?: number[]; sigmaFrom?: "file" | "counting"; reflections?: { d: number; hkl: string; phaseLabel: string }[]; magneticNeutron?: boolean; lineWidth?: number };
  options?: { sigma?: number; limit?: number };
}): { count: number; unexplained: PeakReading[]; misfits: PeakReading[]; k0Magnetic: boolean; reading: string } {
  const found = unexplainedPeaks(args.residual, { ...(args.options?.sigma !== undefined ? { sigma: args.options.sigma } : {}), ...(args.options?.limit !== undefined ? { limit: args.options.limit } : {}) });
  return { count: found.count, unexplained: [...found.unexplained], misfits: [...found.misfits], k0Magnetic: found.k0Magnetic, reading: found.reading };
}

/**
 * The symmetry review, the LAST step of a Rietveld refinement: on the refined
 * residual, the forbidden reflections of the primary phase that still carry
 * intensity, and the same-lattice subgroups that allow them
 * (diagnostics/symmetryReview.ts). Run only once the structure is refined to
 * the best its group allows.
 */
export function review_symmetry(args: {
  structure: StructureModel;
  extraPhases?: StructureModel[];
  residual: { d: number[]; yObs: number[]; yCalc: number[]; sigma?: number[] };
}): SymmetryReview {
  const phases = [args.structure, ...(args.extraPhases ?? [])];
  const finite = args.residual.d.filter((v) => Number.isFinite(v) && v > 0);
  const dSpan = minMax(finite);
  const dMin = dSpan.min * 0.99;
  const dMax = dSpan.max * 1.01;
  const reflections = phases.flatMap((ph) =>
    generateReflections(ph.cell, ph.spaceGroup, dMin, dMax).map((r) => ({ d: r.d, hkl: `${r.h} ${r.k} ${r.l}`, phaseLabel: ph.name || ph.id })));
  return reviewSymmetry(phases, { ...args.residual, reflections });
}

/**
 * Rank candidate propagation vectors k (commensurate, denominators 2/3/4/6)
 * by how many unexplained peaks their satellites G ± k explain. The k-search
 * step of magnetic structure solution.
 */
export function search_propagation_vector(args: {
  structure: StructureModel;
  peakD: number[];
  options?: KSearchOptions;
}): { candidates: { k: Vec3; label: string; matched: number; total: number; rmsd: number; score: number }[] } {
  // The app's options (K_SEARCH_DEFAULTS: 0.02 Å or 0.5 % of d, no Q cut), about the lattice's own
  // reflections: a centred lattice's absences carry none.
  const candidates = searchPropagationVector(args.structure.cell, args.peakD, { centring: centringTranslations(args.structure.spaceGroup.operations), ...(args.options ?? {}) });
  return { candidates: candidates.map((c) => ({ ...c })) };
}

/**
 * Enumerate the magnetic subgroup candidates of the parent group for a
 * propagation vector k — conjugacy-class representatives with their BNS
 * identification, subgroup index, domain count and whether they are maximal. The operations of the
 * chosen candidate feed allowed_moments / build_magnetic_model. At a
 * single-arm k ≠ 0 the operations are listed in the parent cell and the name
 * is the group's in its magnetic cell (type IV), `setting` the standard BNS
 * cell in parent axes; at a two-arm k a candidate is no magnetic space group
 * and has no BNS name (`note`).
 */
export function list_magnetic_subgroups(args: {
  structure: StructureModel;
  k?: Vec3;
  maxIndex?: number;
}): {
  candidates: {
    label: string;
    bns: string | null;
    bnsNumber: string | null;
    setting: string | null;
    note?: string;
    index: number;
    domainCount: number;
    maximal: boolean;
    operations: SymmetryOperation[];
  }[];
} {
  // The whole lattice, then the cut: a maximal group stays whatever its index.
  const maxIndex = args.maxIndex ?? 8;
  const reps = latticeRepresentatives(magneticSubgroupLattice(args.structure.spaceGroup.operations, args.k ?? [0, 0, 0]))
    .filter((r) => r.index <= maxIndex || r.maximal);
  return {
    candidates: reps.map((r) => {
      const identity = r.candidate.standard ?? r.settingMatch?.identity ?? null;
      return {
        label: latticeCandidateLabel(r).symbol,
        bns: identity?.bnsSymbol ?? null,
        bnsNumber: identity?.bnsNumber ?? null,
        setting: latticeCandidateLabel(r).setting,
        ...(r.twoArm ? { note: latticeCandidateLabel(r).note } : {}),
        index: r.index,
        domainCount: r.domainCount,
        maximal: r.maximal,
        operations: [...r.candidate.operations],
      };
    }),
  };
}

/**
 * The site-symmetry analysis: which moment directions the magnetic group
 * allows on each site (the null space of the magnetic stabilizer). Dimension
 * 0 means the moment is symmetry-forbidden there; the basis spans what a
 * refinement may vary. Matches GSAS-II's per-site "site sym" moment rules.
 */
export function allowed_moments(args: {
  structure: StructureModel;
  operations?: SymmetryOperation[];
  k?: Vec3;
  siteLabels?: string[];
}): {
  sites: {
    label: string;
    element: string;
    dimension: number;
    basis: Vec3[];
    orbits?: { position: Vec3; dimension: number; basis: Vec3[] }[];
  }[];
} {
  const ops = args.operations ?? args.structure.spaceGroup.operations;
  const wanted = args.siteLabels ? new Set(args.siteLabels) : null;
  const sites = args.structure.sites
    .filter((s) => !wanted || wanted.has(s.label))
    .map((s) => {
      // A group lower than the nuclear one can split the site's orbit: each split orbit has its own allowed moment.
      const orbits = magneticOrbitRepresentatives(args.structure.spaceGroup.operations, ops, s.position).map((position) => {
        const allowed = allowedMomentDirections(ops, position, args.k ?? [0, 0, 0]);
        return { position: [...position] as Vec3, dimension: allowed.dimension, basis: allowed.basis.map((b) => [...b] as Vec3) };
      });
      return {
        label: s.label,
        element: s.element,
        dimension: orbits.reduce((sum, o) => sum + o.dimension, 0),
        basis: orbits[0]!.basis,
        ...(orbits.length > 1 ? { orbits } : {}),
      };
    });
  return { sites };
}

/**
 * Build the symmetry-allowed magnetic model for chosen ion sites under a
 * magnetic subgroup: moment-mode amplitude parameters over the allowed
 * directions only, co-located (occupancy-disorder) ions tied to one moment,
 * split orbits handled as independent sublattices. The refinement cannot
 * leave the symmetry-allowed space by construction.
 */
export function build_magnetic_model(args: {
  structure: StructureModel;
  ionLabels: string[];
  operations?: SymmetryOperation[];
  k?: Vec3;
  moment?: number;
  tieSameSite?: boolean;
  /** Also emit refinable propagation-vector rows (free components freed). */
  refineK?: boolean;
}): {
  magnetic: MagneticModel;
  parameters: RefinementParameter[];
  bindings: ParameterBinding[];
  activeSites: string[];
  /** With `refineK`: the k rows added (free and tied), and why k — or a
   *  direction of it — is held fixed. */
  kRefinement?: { parameterIds: string[]; freeParameterIds: string[]; notes: string[] };
  /** k classification: "zero" | "commensurate" | "incommensurate", arms, supercell. */
  propagation: { kind: string; selfConjugate: boolean; twoArms: boolean; supercell: [number, number, number] | null; description: string };
  /** True when k has two distinct arms and the parameters are cosine + sine
   *  (quadrature) amplitudes — complex Fourier coefficients. */
  fourier: boolean;
  /** The quadrature parameter that must stay FIXED (global modulation phase). */
  phaseGaugeParameterId?: string;
} {
  const build = buildMagneticModel(
    args.structure,
    args.k ?? [0, 0, 0],
    args.ionLabels,
    args.operations ?? args.structure.spaceGroup.operations,
    {
      ...(args.moment !== undefined ? { moment: args.moment } : {}),
      ...(args.tieSameSite !== undefined ? { tieSameSite: args.tieSameSite } : {}),
    },
  );
  const cls = build.propagation;
  const kRows = args.refineK ? offeredKParameters(args.structure, build.magnetic) : null;
  const kParams = (kRows?.params ?? []).map((p) => ({ ...p, fixed: !!p.expression }));
  return {
    magnetic: build.magnetic,
    parameters: [...build.params, ...kParams],
    bindings: [...build.bindings, ...(kRows?.bindings ?? [])],
    activeSites: build.activeSites,
    ...(kRows ? {
      kRefinement: {
        parameterIds: kParams.map((p) => p.id),
        freeParameterIds: kParams.filter((p) => !p.fixed).map((p) => p.id),
        notes: kRows.notes,
      },
    } : {}),
    propagation: {
      kind: cls.kind,
      selfConjugate: cls.selfConjugate,
      twoArms: cls.twoArms,
      supercell: cls.supercell ? [cls.supercell[0], cls.supercell[1], cls.supercell[2]] : null,
      description: describePropagation(cls),
    },
    fourier: build.fourier,
    ...(build.phaseGauge ? { phaseGaugeParameterId: build.phaseGauge.parameterId } : {}),
  };
}

/** What a magnetic powder tool is given: the model, the data and the rows. */
interface MagneticPowderArgs {
  structure: StructureModel;
  magnetic: MagneticModel;
  pattern: PowderPattern;
  parameters: RefinementParameter[];
  bindings: ParameterBinding[];
  profile: PowderProfile;
  extraPhases?: StructureModel[];
  fitRange?: { min: number; max: number };
}

/**
 * The problem the app's page fits, as the evaluator spec every runtime builds
 * the same way: the whole profile (shape, η, Lorentz, the background basis),
 * the window and every phase.
 */
function magneticPowderSpec(args: MagneticPowderArgs): Extract<EvaluatorSpec, { kind: "magneticPowder" }> {
  const phases = (args.extraPhases ?? []).map((s) => ({ structure: s, id: s.id }));
  return {
    kind: "magneticPowder",
    structure: args.structure,
    magnetic: args.magnetic,
    pattern: args.pattern,
    parameters: args.parameters,
    bindings: args.bindings,
    ...(phases.length > 0 ? { extraPhases: phases } : {}),
    ...profileFields(args.profile),
    ...(args.fitRange ? { fitRange: args.fitRange } : {}),
  };
}

/** What a magnetic powder fit hands back beside its result: the rows at their refined values, the model at its refined moments, the two component curves and the points the fit counted. */
function magneticPowderOutputs(args: MagneticPowderArgs, refined: RefinementParameter[]): {
  parameters: RefinementParameter[];
  magnetic: MagneticModel;
  observationCount: number;
  pointsLeftOut?: PointsLeftOut;
  components: { x: number[]; yObs: number[]; yNuclear: number[]; yMagnetic: number[]; yCalc: number[] };
} {
  const phases = (args.extraPhases ?? []).map((s) => ({ structure: s, id: s.id }));
  const refinedMagnetic = applyMagneticMoments(args.magnetic, args.bindings, Object.fromEntries(refined.map((p) => [p.id, p.value])), applyParameters(args.structure, args.bindings, resolveTies(refined, Object.fromEntries(refined.map((p) => [p.id, p.value])))).model.cell);
  const c = magneticPowderComponents(args.structure, refinedMagnetic, args.pattern, refined, args.bindings, args.profile, phases);
  return {
    parameters: refined,
    magnetic: refinedMagnetic,
    ...fitPoints(args),
    components: { x: c.x, yObs: c.yObs, yNuclear: c.yNuclear, yMagnetic: c.yMagnetic, yCalc: c.yCalc },
  };
}

/** On a refine_magnetic_powder result whose free rows were moment-side rows only. */
const SINGLE_MOMENTS_STEP_NOTE = "A single moments step with the nuclear model held, not the settled moments fit: the scale and the background were not re-refined with the moments, and the esds do not include them. For the moments to report, pass these `parameters` to refine_moments.";

/** On a refine_magnetic_powder result run with joint:true and both sides free; also the result's `methodNote`. */
const JOINT_FIT_NOTE = "Joint nuclear + magnetic fit, run on request (joint: true): moment rows and nuclear rows were refined in one step. This is not MATERIA's method, in which the moments are refined with the nuclear model held (refine_moments). Say so wherever these values are quoted.";

/** Why refine_magnetic_powder will not free both sides without being asked, and what to call instead. */
function jointFitRefusal(momentSide: readonly RefinementParameter[], nuclearSide: readonly RefinementParameter[]): string {
  const ids = (rows: readonly RefinementParameter[]): string => `${rows.slice(0, 6).map((p) => p.id).join(", ")}${rows.length > 6 ? `, … (${rows.length})` : ""}`;
  return `refine_magnetic_powder: not run. This call frees moment-side rows (${ids(momentSide)}) together with nuclear rows (${ids(nuclearSide)}). MATERIA refines the moments with the nuclear model held, never in one step with a nuclear row; the scale and the background count as nuclear. For the moments, call refine_moments: it re-refines the scale and the background in rounds with them. Here, free only nuclear rows (the moments held), or only moment rows (one moments step; with \`restarts\`, the moment search). To run the joint fit all the same, pass joint: true; its result is then labelled a joint fit.`;
}

/**
 * Refine a nuclear + magnetic model against a powder pattern, one side at a
 * time: the nuclear rows with the moments held, or the moment-side rows (the
 * moment amplitudes, and k's free components) with the nuclear model held. A
 * free set with both in it is refused: the moments fit is `refine_moments`.
 * `joint: true` runs that joint fit all the same and labels its result.
 *
 * Staged by default —
 * scale + background converge with moments and profile held, then everything
 * requested is freed — because a flat co-refinement from a poor moment start
 * can collapse the scale against exploding moments (the scale·|m|² valley;
 * both golden datasets showed it). Returns the result, the refined magnetic
 * model, and the separated nuclear/magnetic component curves.
 *
 * `restarts` adds the moment search the app's Magnetic prefit runs: the
 * magnetic intensity is quadratic in the moments, so a moment partition has
 * several local minima and one LM run lands in the nearest. The moments are
 * restarted from kicked starts with the nuclear scaffold frozen, the best one
 * seeds the joint solve, and the global ±m sign is canonicalized; poorly
 * determined moment directions come back in `multiStart.degeneracies`.
 */
export async function refine_magnetic_powder(args: {
  structure: StructureModel;
  magnetic: MagneticModel;
  pattern: PowderPattern;
  parameters: RefinementParameter[];
  bindings: ParameterBinding[];
  profile: PowderProfile;
  extraPhases?: StructureModel[];
  fitRange?: { min: number; max: number };
  staged?: boolean;
  maxIterations?: number;
  restarts?: number;
  seed?: number;
  /** Run a joint fit although moment-side and nuclear rows are free together: off MATERIA's method, and labelled so. */
  joint?: boolean;
}): Promise<{
  result: RefinementResult;
  parameters: RefinementParameter[];
  magnetic: MagneticModel;
  observationCount: number;
  pointsLeftOut?: PointsLeftOut;
  components: { x: number[]; yObs: number[]; yNuclear: number[]; yMagnetic: number[]; yCalc: number[] };
  parallel: { workers: number } | null;
  /** What kind of fit this was, where that has to be said: a single moments step, or a joint fit run on request (then also `result.methodNote`). */
  note?: string;
  multiStart?: { restartsRun: number; bestStartIndex: number; improved: boolean; costByStart: number[]; degeneracies: MomentDegeneracy[] };
}> {
  refuseUnreadWeights("refine_magnetic_powder", args.profile, args.pattern);
  const maxIterations = args.maxIterations ?? 25;
  let params = args.parameters.map((p) => ({ ...p }));
  // The rule (docs/adr/0006): moments refine with the nuclear model held. A free set with both sides in it is
  // refused unless the caller asks for the joint fit by name, and that fit's result says what it is.
  const free = params.filter((p) => !p.fixed && !p.expression);
  const momentSide = free.filter((p) => isMagneticModelParameterKind(p.kind));
  const nuclearSide = free.filter((p) => !isMagneticModelParameterKind(p.kind));
  const both = momentSide.length > 0 && nuclearSide.length > 0;
  if (both && !args.joint) throw new Error(jointFitRefusal(momentSide, nuclearSide));
  const note = both ? JOINT_FIT_NOTE : momentSide.length > 0 ? SINGLE_MOMENTS_STEP_NOTE : undefined;
  const spec = magneticPowderSpec(args);
  // Node evaluator pool when the runtime supports it (one init serves every
  // pass: replicas evaluate from the full values record). Serial otherwise;
  // trajectories are bit-identical either way.
  const pool = await createNodeEvaluatorPool(spec);
  const solver = poolSolver(pool);
  try {
    await solver.init(spec);
    if (args.staged ?? true) {
      const r1 = await solver.solve(magneticStage1Parameters(params), { maxIterations: Math.min(maxIterations, 20) });
      params = params.map((p) => ({ ...p, value: r1.parameters[p.id] ?? p.value }));
    }
    // The app's moment search (workers/strategy.ts) when asked for: kicks are
    // µB-scale, since m = 0 is a stationary point an unkicked LM never leaves,
    // and a mode the first pass switched off must be able to turn back on
    // (momentKickFloor). A plain call, no search, reproduces what it always has:
    // one joint solve, no ±m canonicalization.
    const searchable = params.some((p) => isMomentParameterKind(p.kind) && !p.fixed && !p.expression);
    const search = (args.restarts ?? 0) > 0 && searchable
      ? await momentMultiStart({ ...spec, parameters: params }, solver, {
          restarts: args.restarts!, minKick: momentKickFloor(params), ...(args.seed !== undefined ? { seed: args.seed } : {}),
        }, { maxIterations })
      : null;
    const solved = search ? search.final : await solver.solve(params, { maxIterations });
    // A joint fit's label is on the result itself, so what is written from the result later carries it.
    const result: RefinementResult = both ? { ...solved, methodNote: JOINT_FIT_NOTE } : solved;
    const refined = params.map((p) => ({ ...p, value: result.parameters[p.id] ?? p.value }));
    return {
      result,
      ...magneticPowderOutputs(args, refined),
      parallel: pool ? { workers: pool.size } : null,
      ...(note ? { note } : {}),
      ...(search ? {
        multiStart: {
          restartsRun: search.restartsRun, bestStartIndex: search.bestStartIndex, improved: search.improved,
          costByStart: [...search.costByStart], degeneracies: search.degeneracies,
        },
      } : {}),
    };
  } finally {
    await pool?.dispose();
  }
}

/** refine_moments on rows with no moment amplitude it could refine. */
const REFINE_MOMENTS_NO_MOMENT = "refine_moments: not run. `parameters` holds no moment amplitude to refine: no moment row, or only tied rows and the phase gauge. Pass the moment rows build_magnetic_model returned, joined to the nuclear rows.";

/** refine_moments on a two-arm model without the id of its phase gauge. */
const REFINE_MOMENTS_GAUGE_NEEDED = "refine_moments: not run. This model's k has two arms (-k is not k), so every mode has a cosine and a sine amplitude, and one sine amplitude is the phase gauge: it must stay held, because the data cannot see the global phase. The tool does not guess which row that is. Pass `phaseGaugeParameterId` as build_magnetic_model returned it.";

/** refine_moments given a phase gauge for a model that has none. */
const REFINE_MOMENTS_NO_GAUGE = "refine_moments: not run. `phaseGaugeParameterId` was passed, but this model has no phase gauge: its k has one arm (-k is k up to a lattice vector), so every moment row is a real amplitude and refines. Leave the argument out. To hold a component, tie it.";

/** refine_moments given a phase-gauge id that is not one of the moment rows passed. */
const gaugeNotAMomentRow = (id: string): string =>
  `refine_moments: not run. \`phaseGaugeParameterId\` is "${id}", which is not a moment row in \`parameters\`. Pass the id build_magnetic_model returned as \`phaseGaugeParameterId\`, with the moment rows it returned.`;

/** Why refine_moments held a k row the caller passed free. */
const REFINE_MOMENTS_K_HELD = "k was held: refine_moments refines moment amplitudes only, with the propagation vector at the value in the model. The k rows passed free were not refined; their fixed flags are returned unchanged.";

/** A moments fit's outcome in one line: the rounds, the agreement, what the esds include. */
function momentsFitReading(out: MomentsFitOutcome): string {
  const wR = out.agreement === null ? "" : `: wR ${(100 * out.agreement).toFixed(2)}%`;
  if (Object.keys(out.reRefined).length === 0) {
    return `Moments fitted with the nuclear model held, one moments step${wR}. There is no scale or background row to re-refine, and the esds are of the moments alone.${zeroStartTail(out)}`;
  }
  const n = `${out.rounds} round${out.rounds === 1 ? "" : "s"}`;
  const rounds = out.settled
    ? `settled in ${n}`
    : `not settled after ${n} (the most a fit runs is ${ALTERNATION_MAX_ROUNDS}), a moment still moved by ${out.lastShiftOverEsd.toFixed(2)} esd; the last moments step is kept`;
  const esds = out.esdIncludes.length > 0
    ? "The esds include the scale and the background."
    : out.undetermined.length > 0
      ? "The esds are of the moments alone: a direction among the moments is not determined."
      : "The esds are of the moments alone: the data do not separate them from the scale and the background.";
  return `Moments fitted with the nuclear model held, ${rounds}${wR}. ${esds} \`parameters\` carries the re-refined scale and background.${zeroStartTail(out)}`;
}

/** The zero-start test and the undetermined directions (momentsFit.ts), after the reading: nothing when the fit had neither. */
function zeroStartTail(out: MomentsFitOutcome): string {
  const words = zeroStartSentences(out);
  return words.length > 0 ? ` ${words.join(" ")}` : "";
}

/**
 * The moments fit over MCP: the page's Refine moments, run by the same module
 * (core/magnetic/momentsFit.ts). The moments refine with every nuclear row
 * held, in rounds with the scale and the background, and the fit ends on a
 * moments step; the module decides which rows each step refines, when the
 * rounds stop, the iterations and the esds.
 *
 * Which amplitudes refine is the page's rule too (momentModel.ts,
 * momentFitRows): every moment row but a tied one and the phase gauge of a
 * two-arm k. The caller's `fixed` flags are not read, so the rows work as
 * build_magnetic_model returns them (fixed), and they are returned as passed.
 * The phase gauge is named by the caller, as the builder named it
 * (`phaseGaugeParameterId`): a two-arm model without it is refused.
 *
 * k is held: a free k component among the rows is held for this fit, and the
 * result says so (`kHeld`). The fit starts from the values in the rows; it
 * runs no moment search.
 */
export async function refine_moments(args: MagneticPowderArgs & {
  /** The phase gauge of a two-arm k, as build_magnetic_model returned it: that row stays held. */
  phaseGaugeParameterId?: string;
}): Promise<{
  /** The last moments step's engine result: its esds are the moments', with `esdIncludes`' uncertainty in them. */
  result: RefinementResult;
  /** Every row at its value after the fit, each `fixed` flag as the caller sent it: ready for the next call. */
  parameters: RefinementParameter[];
  magnetic: MagneticModel;
  observationCount: number;
  pointsLeftOut?: PointsLeftOut;
  components: { x: number[]; yObs: number[]; yNuclear: number[]; yMagnetic: number[]; yCalc: number[] };
  parallel: { workers: number } | null;
  /** The refined moment amplitudes, by row id. */
  moments: Record<string, number>;
  /** Their esds, by row id. */
  esd: Record<string, number>;
  /** The scale and background rows whose uncertainty the esds include; empty when they are the moments' alone. */
  esdIncludes: string[];
  /** Why the esds are the moments' alone, where the scale and the background could not be included; null otherwise. */
  esdAloneReason: string | null;
  /** Rounds run (each: the scale and the background, then the moments). */
  rounds: number;
  /** False when the most rounds a fit runs were reached with a moment still moving. */
  settled: boolean;
  /** The largest move of a moment over the last round, in its esd. */
  lastShiftOverEsd: number;
  /** The weighted R of the last moments step (a fraction). */
  wR: number | null;
  /** The scale and background rows the rounds re-refined, at their values after the fit. */
  reRefined: Record<string, number>;
  /** The k rows passed free and held for this fit, with the reason. */
  kHeld?: { parameterIds: string[]; note: string };
  /**
   * The amplitudes the fit left at exactly 0, kicked to 0.1 µB and tested by the ranking's Hamilton test (q = the kicked rows):
   * `kept` true, the kicked fit is the answer (`z`: their significance from Δχ², in σ, for one row); false, they are held at 0 and have no esd.
   * Absent when no amplitude was left at 0.
   */
  zeroStart?: ZeroStartTest;
  /** Moment rows whose direction the data do not determine (an equally good fit moves them), with no esd; absent when none. */
  directionNotDetermined?: { rows: string[]; alternative?: Record<string, number> }[];
  /** The outcome in one line. */
  reading: string;
}> {
  refuseUnreadWeights("refine_moments", args.profile, args.pattern);
  const isMoment = (p: RefinementParameter): boolean => isMomentParameterKind(p.kind);
  // The phase gauge: a two-arm model has one (the builder's own condition), and the caller names it.
  const gauge = args.phaseGaugeParameterId;
  const twoArm = momentModelPropagation(args.structure, args.magnetic.propagation[0] ?? [0, 0, 0]).twoArms;
  if (gauge !== undefined && !args.parameters.some((p) => p.id === gauge && isMoment(p))) throw new Error(gaugeNotAMomentRow(gauge));
  if (gauge !== undefined && !twoArm) throw new Error(REFINE_MOMENTS_NO_GAUGE);
  if (gauge === undefined && twoArm && args.parameters.some(isMoment)) throw new Error(REFINE_MOMENTS_GAUGE_NEEDED);
  // The amplitudes the fit refines, as the page's Refine moments takes them: every moment row but a tied one and the gauge.
  const momentRows = new Map(momentFitRows(args.parameters.filter(isMoment), gauge).map((p) => [p.id, p]));
  // k is not refined by the moments fit: a free k row is held before the module sees the rows.
  const kHeldIds = args.parameters.filter((p) => p.kind === "propagationK" && !p.fixed && !p.expression).map((p) => p.id);
  const rows = args.parameters.map((p) => momentRows.get(p.id) ?? (kHeldIds.includes(p.id) ? { ...p, fixed: true } : { ...p }));
  const momentIds = rows.filter((p) => isMoment(p) && !p.fixed).map((p) => p.id);
  if (momentIds.length === 0) throw new Error(REFINE_MOMENTS_NO_MOMENT);
  const spec = magneticPowderSpec({ ...args, parameters: rows });
  // Node evaluator pool when the runtime supports it, serial otherwise, as refine_magnetic_powder runs a fit.
  const pool = await createNodeEvaluatorPool(spec);
  const solver = poolSolver(pool);
  try {
    await solver.init(spec);
    const out = await runMomentsFit({ rows, magnetic: args.magnetic, fit: (fitRows, options) => solver.solve(fitRows, options) });
    if (out.cancelled) throw new Error("refine_moments: the fit was stopped");
    const refined = args.parameters.map((p) => ({ ...p, value: out.values[p.id] ?? p.value }));
    const esd: Record<string, number> = {};
    for (const id of momentIds) if (out.esd[id] !== undefined) esd[id] = out.esd[id]!;
    return {
      result: out.result,
      ...magneticPowderOutputs(args, refined),
      parallel: pool ? { workers: pool.size } : null,
      moments: Object.fromEntries(momentIds.map((id) => [id, out.values[id]!])),
      esd,
      esdIncludes: [...out.esdIncludes],
      esdAloneReason: out.esdAloneReason,
      rounds: out.rounds,
      settled: out.settled,
      lastShiftOverEsd: out.lastShiftOverEsd,
      wR: out.agreement,
      reRefined: { ...out.reRefined },
      ...(kHeldIds.length > 0 ? { kHeld: { parameterIds: kHeldIds, note: REFINE_MOMENTS_K_HELD } } : {}),
      ...(out.zeroStart ? { zeroStart: out.zeroStart } : {}),
      ...(out.undetermined.length > 0 ? { directionNotDetermined: out.undetermined.map((f) => ({ rows: [...f.rows], ...(f.alternative ? { alternative: { ...f.alternative } } : {}) })) } : {}),
      reading: momentsFitReading(out),
    };
  } finally {
    await pool?.dispose();
  }
}

/**
 * Parse single-crystal integrated intensities (FullProf `.int`, SHELX HKLF 4
 * `.hkl`, a `.fcf` CIF reflection loop, or a plain `h k l I σ` list) into a
 * SingleCrystalDataset — the entry point for the single-crystal and joint
 * co-refinement paths. GSAS reflection lists (which need a cell to d-filter)
 * are out of scope here.
 *
 * `.int` and `.fcf` are recognized by content. **HKLF 4 is recognized only from
 * `name`**, because nothing in its rows distinguishes it from a free-format
 * list — and the two parse differently: HKLF 4 is fixed-column (`3I4,2F8.2,I4`),
 * so a whitespace split of a row whose F² ≥ 10000.00 fills its field reads σ as
 * the intensity. Pass the filename for a `.hkl`.
 *
 * A `0 0 0` row is dropped by default (the forward beam); pass
 * skipForwardBeam:false for a fundamental-indexed magnetic file, whose `0 0 0`
 * is the satellite at k itself.
 */
export function parse_single_crystal_data(args: { text: string; name?: string; id?: string; skipForwardBeam?: boolean }): {
  dataset: SingleCrystalDataset;
  kept: number;
  dropped: number;
  /** `0 0 0` forward-beam rows dropped (the all-zero SHELX terminator is never counted). */
  forwardBeamSkipped: number;
  format: "fullprof" | "shelx" | "fcf" | "sns-tof" | "list";
  /** Propagation vectors declared in the file ([] for a plain nuclear file). */
  kVectors: [number, number, number][];
  /** Line-numbered {line, expected, found} diagnostics for skipped rows ([] when clean). */
  problems: { line: number; expected: string; found: string }[];
  /** What the reader converted (a FullProf file of F). */
  note?: string;
} {
  const id = args.id ?? "sc-hkl";
  const name = args.name ?? "single crystal";
  // A `0 0 0` row is the forward beam in a nuclear file — never a Bragg
  // reflection, and (with σ = 0) a unit-weight observation that wrecks the
  // scale — so it is dropped by default. A fundamental-indexed MAGNETIC file's
  // `0 0 0` is the satellite at k: the caller passes skipForwardBeam:false.
  const skipForwardBeam = args.skipForwardBeam ?? true;
  if (looksLikeFullProfInt(args.text)) {
    const parsed = parseFullProfInt(args.text, { skipForwardBeam });
    // Satellites at their real indices H + k, as the page, a project and the Agent have them; the file's list kept to write them back about.
    const placed = atSatellites(parsed);
    const said = [listedText(parsed), placed.said].filter((t) => t !== null).join("; ");
    return {
      dataset: { id, name, radiation: { kind: "neutron", wavelength: parsed.wavelength ?? 1.0 }, reflections: placed.reflections, ...(placed.kVectors ? { kVectors: placed.kVectors } : {}), ...(parsed.fromF ? { squaredFrom: parsed.fromF } : {}) },
      kept: parsed.reflections.length,
      dropped: parsed.skipped - parsed.forwardBeamSkipped,
      forwardBeamSkipped: parsed.forwardBeamSkipped,
      format: "fullprof",
      kVectors: (parsed.kVectors ?? []).map((k) => [...k] as [number, number, number]),
      problems: parsed.problems.map((p) => ({ ...p })),
      ...(said ? { note: `FullProf .int: ${said}.` } : {}),
    };
  }
  // A TOPAZ time-of-flight file before SHELX: its first 32 columns are HKLF 4,
  // and a SHELX read would drop each reflection's wavelength.
  if (looksLikeSnsTofHkl(args.text)) {
    const parsed = parseSnsTofHkl(args.text);
    return {
      dataset: { id, name, radiation: { kind: "neutron-tof" }, reflections: parsed.reflections },
      kept: parsed.reflections.length,
      dropped: parsed.skipped,
      forwardBeamSkipped: 0,
      format: "sns-tof",
      kVectors: [],
      problems: [],
    };
  }
  const isHkl = /\.hkl$/i.test(args.name ?? "");
  if (isHkl || isCifReflectionLoop(args.text)) {
    const parsed = isHkl && !isCifReflectionLoop(args.text)
      ? parseShelxHkl(args.text, { skipForwardBeam })
      : parseFcf(args.text, { skipForwardBeam });
    return {
      dataset: {
        id, name, radiation: { kind: "neutron", wavelength: 1.54 },
        reflections: parsed.reflections.map((r) => ({ h: r.h, k: r.k, l: r.l, iObs: r.intensity, sigma: r.sigma, ...(parsed.hasBatches && r.batch !== undefined ? { batch: r.batch } : {}) })),
        ...(isRefinementListing(args.text) ? { origin: "refinement-listing" as const } : {}),
        ...(parsed.fromF ? { squaredFrom: parsed.fromF } : {}),
      },
      kept: parsed.reflections.length,
      dropped: parsed.skipped,
      forwardBeamSkipped: parsed.forwardBeamSkipped,
      format: isHkl && !isCifReflectionLoop(args.text) ? "shelx" : "fcf",
      kVectors: [],
      problems: [],
      ...(parsed.fromF ? { note: `The .fcf file: ${squaredFromText(parsed.fromF)}.` } : {}),
    };
  }
  const { reflections, forwardBeamSkipped, leftOut } = parseHklRows(args.text, { skipForwardBeam });
  return {
    dataset: { id, name, radiation: { kind: "neutron", wavelength: 1.54 }, reflections },
    kept: reflections.length,
    dropped: leftOut.length,
    forwardBeamSkipped,
    format: "list",
    kVectors: [],
    problems: leftOut.map((r) => ({ line: r.line, expected: "h k l I σ", found: r.text })),
  };
}

/**
 * Merge a nuclear + magnetic single-crystal reflection pair into the magnetic
 * supercell (Phase 3), the FullProf single-k convention: both files are indexed
 * in the nuclear cell (the magnetic file's `h k l` being the fundamental of a
 * satellite at `hkl + k`); this converts both into the supercell where k is an
 * integer reciprocal-lattice vector and concatenates them into one dataset ready
 * for a magnetic structure refinement. k must be commensurate and axis-diagonal.
 */
export function merge_magnetic_supercell(args: {
  nuclearDataset: SingleCrystalDataset;
  magneticDataset: SingleCrystalDataset;
  k: [number, number, number];
}): { dataset: SingleCrystalDataset; multiplicity: [number, number, number]; kInteger: [number, number, number]; reflections: number } {
  const { dataset, supercell } = mergeToMagneticSupercell(args.nuclearDataset, args.magneticDataset, args.k);
  return {
    dataset,
    multiplicity: [...supercell.multiplicity] as [number, number, number],
    kInteger: [...supercell.kInteger] as [number, number, number],
    reflections: dataset.reflections.length,
  };
}

/**
 * Expand a nuclear structure into the magnetic supercell of a commensurate k —
 * an exact geometric regrouping (full orbits explicit, replicated per cell
 * offset, P1; positions and occupancies copied, an anisotropic ADP turned by
 * each image's operation). Pair with
 * merge_magnetic_supercell: the merged reflections refine against this expanded
 * structure with the nuclear scaffold frozen (two-phase practice). The refined
 * scale in this setting is the base-cell scale divided by N² (N = cells per
 * supercell), identically for nuclear and magnetic intensities.
 */
export function expand_structure_supercell(args: { structure: StructureModel; k: [number, number, number] }): {
  structure: StructureModel;
  multiplicity: [number, number, number];
  kInteger: [number, number, number];
  atoms: number;
  replicas: { label: string; parent: string; offset: readonly [number, number, number] }[];
} {
  const { structure, supercell, replicas } = expandStructureToSupercell(args.structure, args.k);
  return {
    structure,
    multiplicity: [...supercell.multiplicity] as [number, number, number],
    kInteger: [...supercell.kInteger] as [number, number, number],
    atoms: structure.sites.length,
    replicas: replicas.map((r) => ({ ...r })),
  };
}

/**
 * Build the k-modulated moment model on an expanded supercell: one refinable
 * amplitude per magnetic sublattice drives every replica of its parent site
 * through cos(2πk·L + φ) — replica moments are tied by the modulation, so the
 * parameter count stays that of the base-cell description and the magnetic ion
 * positions are exactly the nuclear ones. Feed the returned parameters/bindings
 * (with a scale + magneticScale tied to it) to the magnetic refinement of the
 * merged supercell dataset. Directions are base-cell crystal-axis components;
 * phase φ = 0 gives the node pattern for k = ¼, φ = π/4 the equal-moment one.
 */
export function build_modulated_moment_model(args: {
  structure: StructureModel;
  k: [number, number, number];
  ions: { site: string; direction: [number, number, number]; phase?: number }[];
  moment?: number;
}): {
  structure: StructureModel;
  magnetic: MagneticModel;
  parameters: RefinementParameter[];
  bindings: ParameterBinding[];
  multiplicity: [number, number, number];
} {
  const expansion = expandStructureToSupercell(args.structure, args.k);
  const build = buildModulatedMomentModel(expansion, args.k, args.ions as readonly ModulatedIon[], args.moment ?? 1);
  return {
    structure: expansion.structure,
    magnetic: build.magnetic,
    parameters: build.params,
    bindings: build.bindings,
    multiplicity: [...expansion.supercell.multiplicity] as [number, number, number],
  };
}

/**
 * Serialize a single-crystal dataset to a FullProf `.int` file (Phase 3). Writes
 * the plain nuclear variant (h k l F² σ cod) through the declared Fortran format,
 * and the propagation-vector variant for satellites given by their real indices
 * or by `kVectors` + per-reflection `kIndex` (satellite = H + k_nv). The k path is pending external FullProf validation.
 */
export function write_single_crystal_data(args: {
  dataset: SingleCrystalDataset;
  wavelength?: number;
  title?: string;
  format?: string;
  kVectors?: [number, number, number][];
}): { text: string; reflections: number; note?: string } {
  const rad = args.dataset.radiation;
  const wavelength = args.wavelength ?? (rad.kind === "neutron-tof" ? 0 : rad.wavelength);
  // Given vectors as given; else the dataset's own list, or its one k (a magnetic file's fundamentals).
  // Rows numbered for given vectors (kIndex) as given; rows at their real indices about the given vectors, else the dataset's own list, or its one k.
  const numbered = args.dataset.reflections.some((r) => (r as { readonly kIndex?: number }).kIndex !== undefined);
  const { propagation: _p, ...unlisted } = args.dataset;
  // Fundamentals (every index whole) with the caller's vectors: each of the one vector given, nv = 1 (the FullProf single-k convention,
  // as written before 2026-12-22); with several, the writer asks which. Rows at their real indices about the given vectors.
  const fundamentals = args.kVectors !== undefined && args.dataset.reflections.every((r) => [r.h, r.k, r.l].every((x) => Number.isInteger(x)));
  const rows = args.kVectors && (numbered || fundamentals) ? { reflections: args.dataset.reflections, kVectors: args.kVectors } : intRowsOf(args.kVectors ? { ...unlisted, kVectors: args.kVectors } : args.dataset, args.kVectors ? "caller" : "file");
  const text = writeFullProfInt(rows.reflections, {
    ...(args.title !== undefined ? { title: args.title } : {}),
    wavelength,
    ...(args.format !== undefined ? { format: args.format } : {}),
    ...(rows.kVectors ? { kVectors: rows.kVectors } : {}),
  });
  const note = batchesNotInInt(args.dataset);
  return { text, reflections: args.dataset.reflections.length, ...(note ? { note } : {}) };
}

/**
 * The next-parameter diagnostic (roadmap F1.5): rank the currently-FIXED
 * parameter groups by the χ² improvement freeing them is expected to buy —
 * a Gauss–Newton estimate from probed Jacobian columns at the current values.
 * A LOCAL probe: run it after the pattern is roughly aligned (badly displaced
 * peaks under-credit cell/zero groups; see find_unexplained_peaks for that).
 */
export function rank_next_parameters(args: {
  structure: StructureModel;
  pattern: PowderPattern;
  parameters: RefinementParameter[];
  bindings: ParameterBinding[];
  profile: PowderProfile;
  magnetic?: MagneticModel | null;
  /** The occupancy restraints the fit runs with, so the probe ranks the problem the next refinement solves. */
  restraints?: LinearRestraint[];
  /** The fit window: the probe's wR and gains are over the points the fit uses. */
  fitRange?: FitRange;
}): {
  wrNow: number;
  pointsLeftOut?: PointsLeftOut;
  chiSquared: number;
  groups: {
    group: string;
    parameterIds: readonly string[];
    expectedRelativeImprovement: number;
    predictedWr: number;
  }[];
} {
  refuseUnreadWeights("rank_next_parameters", args.profile, args.pattern);
  const problem = args.magnetic
    ? buildMagneticPowderProblem(args.structure, args.magnetic, args.pattern, args.parameters, args.bindings, args.profile, args.fitRange)
    : buildPowderProblem(args.structure, args.pattern, args.parameters, args.bindings, args.profile, args.restraints ?? [], args.fitRange);
  const ranking = rankNextParameterGroups(problem);
  return {
    wrNow: ranking.wrNow,
    ...leftOutOfFit(args),
    chiSquared: ranking.chiSquared,
    groups: ranking.groups.map((g) => ({
      group: g.group,
      parameterIds: g.parameterIds,
      expectedRelativeImprovement: g.expectedRelativeImprovement,
      predictedWr: g.predictedWr,
    })),
  };
}

/**
 * The materials tool: read the refined structure for engineering/discovery
 * signals — microstructure (size/microstrain), stoichiometry (partial
 * occupancy), displacement anomalies, magnetic order, and bond-length sanity.
 */
export function interpret_structure(args: {
  structure: StructureModel;
  parameters?: RefinementParameter[];
  esd?: Record<string, number>;
  wavelength?: number;
  magnetic?: MagneticModel | null;
}): ReturnType<typeof interpretStructure> {
  return interpretStructure({
    structure: args.structure,
    ...(args.parameters ? { parameters: args.parameters } : {}),
    ...(args.esd ? { esd: args.esd } : {}),
    ...(args.wavelength !== undefined ? { wavelength: args.wavelength } : {}),
    ...(args.magnetic ? { magnetic: args.magnetic } : {}),
  });
}

// ---------------------------------------------------------------------------
// PDF (pair distribution function) tools — the real-space track's agent
// surface (PDF_MPDF_ROADMAP P6, nuclear slice). Same layer contract: one pure
// JSON → JSON wrapper per capability over the tested core.
// ---------------------------------------------------------------------------

/** Parse a reduced PDF file (.gr/.sq/.fq — PDFgetX3 or Mantid dialect) or a
 *  PDFgui fit export (.fgr; `signal` picks observed vs residual). */
export function parse_pdf_data(args: { text: string; filename?: string; signal?: FgrSignal; scatteringType?: PdfScatteringType }): {
  detected: { dataType: string; source: string; confidence: string; note?: string };
  pattern: PdfPattern;
  summary: {
    points: number; rMin: number; rMax: number; rStep?: number;
    scatteringType: string; radiationAssumed?: true; qmax?: number; qdamp?: number; composition?: string;
    dscale?: number; fitrmin?: number; fitrmax?: number;
    sourceKind?: string; sigma?: string; transform?: SineTransformRecord; rowsLeftOut?: RowsLeftOut;
  };
} {
  // PDFgui .fgr fit exports first: the generic reader's column heuristics
  // would land on the CALCULATED curve, so they get their own path.
  if (looksLikeFgr(args.text, args.filename ?? "")) {
    const fgr = parseFgr(args.text);
    const signal = args.signal ?? "observed";
    const pattern = fgrToPattern(fgr, { id: "pdf", signal, ...(args.filename ? { filename: args.filename } : {}) });
    if (pattern.points.length < 3) throw new Error(`fewer than 3 usable G(r) rows${leftOutNote(fgr.leftOut)}`);
    const note = signal === "difference"
      ? "PDFgui fit export: pattern carries the fit RESIDUAL Gdiff (the mPDF signal), not a total G(r)"
      : "PDFgui fit export: observed rebuilt as Gcalc + Gdiff";
    return {
      detected: { dataType: "pdf", source: "header", confidence: "high", note },
      pattern,
      summary: {
        points: pattern.points.length, rMin: pattern.points[0]!.r, rMax: pattern.points[pattern.points.length - 1]!.r,
        ...(pattern.rstep !== undefined ? { rStep: pattern.rstep } : {}),
        scatteringType: pattern.scatteringType,
        ...(pattern.qmax !== undefined ? { qmax: pattern.qmax } : {}),
        ...(pattern.qdamp !== undefined ? { qdamp: pattern.qdamp } : {}),
        ...(fgr.dscale !== undefined ? { dscale: fgr.dscale } : {}),
        ...(fgr.fitrmin !== undefined ? { fitrmin: fgr.fitrmin } : {}),
        ...(fgr.fitrmax !== undefined ? { fitrmax: fgr.fitrmax } : {}),
        ...rowsLeftOut(fgr.leftOut),
      },
    };
  }
  if (args.signal !== undefined) throw new Error("`signal` applies only to PDFgui .fgr fit exports");
  const fmt = detectDataFormat({ text: args.text, filename: args.filename ?? "data.gr" });
  if (fmt.dataType !== "pdf") throw new Error(`detected ${fmt.dataType} data, not a reduced PDF — use the powder/single-crystal path`);
  const { pattern, leftOut } = readPdfData(args.text, { id: "pdf", ...(args.filename ? { filename: args.filename } : {}), ...(args.scatteringType ? { scatteringType: args.scatteringType } : {}) });
  if (pattern.points.length < 3) throw new Error(`fewer than 3 usable G(r) rows${leftOutNote(leftOut)}`);
  const rMin = pattern.points[0]!.r;
  const rMax = pattern.points[pattern.points.length - 1]!.r;
  return {
    detected: { dataType: fmt.dataType, source: fmt.source, confidence: fmt.confidence, ...(fmt.note ? { note: fmt.note } : {}) },
    pattern,
    summary: {
      points: pattern.points.length, rMin, rMax,
      ...(pattern.rstep !== undefined ? { rStep: pattern.rstep } : {}),
      scatteringType: pattern.scatteringType,
      ...(pattern.radiationAssumed ? { radiationAssumed: true as const } : {}),
      ...(pattern.qmax !== undefined ? { qmax: pattern.qmax } : {}),
      ...(pattern.qdamp !== undefined ? { qdamp: pattern.qdamp } : {}),
      ...(pattern.composition ? { composition: pattern.composition } : {}),
      // Where the per-point σ came from — propagated exactly from an S(Q)/F(Q)
      // error column, the file's own dG column, or nowhere. The fit uses
      // uniform weights either way (correlated G(r) errors).
      ...(pattern.sourceKind ? { sourceKind: pattern.sourceKind } : {}),
      sigma: pattern.points.every((p) => p.sigma !== undefined)
        ? pattern.transform ? "propagated from the S(Q) error column" : "from the file's dG column"
        : "none",
      ...(pattern.transform ? { transform: pattern.transform } : {}),
      ...rowsLeftOut(leftOut),
    },
  };
}

/**
 * Build the symmetry-allowed PDF parameter set for a structure (or several
 * phases) + observed G(r): PDF scale (seeded to the least-squares optimum) and
 * envelope terms plus the symmetry-reduced structural set. Only
 * symmetry-allowed parameters are created.
 *
 * `warnings` carries model defects that would make the fit meaningless without
 * failing — currently sites with no displacement parameter at all, which give
 * delta-sharp G(r) peaks and a collapsed scale (see zeroAdpWarning).
 */
export function build_pdf_model(args: {
  structure: StructureModel;
  pattern: PdfPattern;
  extraPhases?: StructureModel[];
}): { parameters: RefinementParameter[]; bindings: ParameterBinding[]; restraints: LinearRestraint[]; freeCount: number; warnings: string[] } {
  const multi = args.extraPhases && args.extraPhases.length > 0;
  const spec = multi
    ? buildMultiPhasePdfSpec([args.structure, ...args.extraPhases!], args.pattern)
    : buildPdfSpec(args.structure, args.pattern);
  const phases = multi
    ? [{ structure: args.structure, id: args.structure.id }, ...args.extraPhases!.map((s) => ({ structure: s, id: s.id }))]
    : null;
  const start = phases
    ? multiPhasePdfCurves(phases, args.pattern, spec.params, spec.bindings)
    : pdfCurves(args.structure, args.pattern, spec.params, spec.bindings);
  const kappa = optimalPdfScale(start.yObs, start.yCalc) / (phases ? phases.length : 1);
  const parameters = spec.params.map((p) => (p.kind === "pdfScale" ? { ...p, value: kappa, initialValue: kappa } : p));
  const noAdp = zeroAdpWarning([args.structure, ...(args.extraPhases ?? [])]);
  return {
    parameters,
    bindings: spec.bindings,
    restraints: spec.restraints,
    freeCount: parameters.filter((p) => !p.fixed && !p.expression).length,
    warnings: noAdp ? [noAdp] : [],
  };
}

/**
 * Refine the freed parameters against an observed G(r) (uniform weights, Rw
 * over G — real-space Rietveld). Flat co-refinement or the staged PDF sequence;
 * single- or multi-phase. Returns the result, the r-space residual, the
 * masked-observation count, and any correlated-motion model conflict.
 */
export async function refine_pdf(args: {
  structure: StructureModel;
  pattern: PdfPattern;
  parameters: RefinementParameter[];
  bindings: ParameterBinding[];
  restraints?: LinearRestraint[];
  extraPhases?: StructureModel[];
  staged?: boolean;
  fitRange?: { min?: number; max?: number };
  maxIterations?: number;
}): Promise<{
  result: RefinementResult;
  parameters: RefinementParameter[];
  observationCount: number;
  residual: { r: number[]; gObs: number[]; gCalc: number[] };
  warnings: string[];
  parallel: { workers: number } | null;
}> {
  // The MCP server has no UI thread, so the driver may compute the PDF
  // problem's analytic columns itself: one fused pass yields G(r) and every
  // supported ∂G/∂p (Qdamp/Qbroad, δ1/δ2, spdiameter, occupancy, B_iso,
  // U_aniso, mode shifts), which is exact and 2.3× faster on the Ni golden than
  // the finite-difference Jacobian. Unsupported kinds still fall back to FD.
  const options = { maxIterations: args.maxIterations ?? 30, analyticDerivatives: true };
  const multi = args.extraPhases && args.extraPhases.length > 0;

  // Parallel fast path, flat or staged: on the node worker-thread pool when
  // the runtime supports it. A single-phase problem is split by grid block
  // (workers/pdfSplitPool): every evaluation and the analytic pass run on all
  // the workers, and this thread only joins. A multi-phase one keeps a replica
  // per worker: the finite-difference sets go to the pool, and the analytic
  // columns and single evaluations stay here. The staged sequence is the
  // serial one's generator over the same pool, so either way the result is
  // the serial driver's, bit for bit.
  let parallel: { workers: number } | null = null;
  let result: RefinementResult | null = null;
  {
    const spec: Extract<EvaluatorSpec, { kind: "pdf" }> = {
      kind: "pdf",
      structure: args.structure,
      ...(multi ? { extraPhases: args.extraPhases } : {}),
      pattern: args.pattern,
      parameters: args.parameters,
      bindings: args.bindings,
      ...(args.restraints && args.restraints.length ? { restraints: args.restraints } : {}),
      ...(args.fitRange ? { fitRange: args.fitRange } : {}),
    };
    const pool = await createNodeEvaluatorPool(spec);
    if (pool) {
      try {
        const onPool = (problem: RefinementProblem, o: Partial<RefinementOptions>): Promise<RefinementResult> => refineParallel(problem, o, pool, { analyticOnDriver: true });
        if (args.staged) {
          const staged = await refineStagedAsync(spec.parameters, (params) => buildProblemForSpec({ ...spec, parameters: [...params] }), stagesFromKindGroups(PDF_STAGE_KINDS), options, onPool);
          result = staged.final ?? null;
        }
        // Flat, or a staged sequence that unlocked nothing (the serial runner's fallback too).
        result ??= await onPool(buildProblemForSpec(spec), options);
        parallel = { workers: pool.size };
      } finally {
        await pool.dispose();
      }
    }
  }
  if (!result) {
    result = runPdfRefinement({
      type: "refinePdf",
      requestId: 0,
      structure: args.structure,
      ...(multi ? { extraPhases: args.extraPhases } : {}),
      pattern: args.pattern,
      parameters: args.parameters,
      bindings: args.bindings,
      ...(args.restraints && args.restraints.length ? { restraints: args.restraints } : {}),
      ...(args.staged ? { staged: PDF_STAGE_KINDS } : {}),
      ...(args.fitRange ? { fitRange: args.fitRange } : {}),
      options,
    });
  }

  const refined = args.parameters.map((p) => ({ ...p, value: result.parameters[p.id] ?? p.value }));
  const phases = multi
    ? [{ structure: args.structure, id: args.structure.id }, ...args.extraPhases!.map((s) => ({ structure: s, id: s.id }))]
    : null;
  // The curve the fit ended on is the one `pdfCurves` would compute at the
  // refined values, bit for bit (the engine records it beside the result), so
  // the model is not evaluated once more to report it. A result with no
  // record (none of the drivers above returns one) is computed as before.
  const ended = yCalcOfResult(result);
  const curves = ended && ended.length === args.pattern.points.length
    ? { x: args.pattern.points.map((p) => p.r), yObs: args.pattern.points.map((p) => p.gObs), yCalc: Array.from(ended) }
    : phases
      ? multiPhasePdfCurves(phases, args.pattern, refined, args.bindings, args.fitRange)
      : pdfCurves(args.structure, args.pattern, refined, args.bindings, args.fitRange);
  const inRange = (r: number): boolean =>
    (args.fitRange?.min === undefined || r >= args.fitRange.min) &&
    (args.fitRange?.max === undefined || r <= args.fitRange.max);
  const observationCount = curves.x.filter(inRange).length;
  // Model defects that do not stop the fit but invalidate its verdict: the
  // correlated-motion clash, and a missing ADP (which "converges" on a
  // delta-sharp model with a collapsed scale — warn at the point where the
  // status is reported, not only at build time).
  const conflict = correlatedMotionConflict(args.parameters);
  const noAdp = zeroAdpWarning([args.structure, ...(args.extraPhases ?? [])]);
  return {
    result,
    parameters: refined,
    observationCount,
    residual: { r: [...curves.x], gObs: [...curves.yObs], gCalc: [...curves.yCalc] },
    warnings: [...(conflict ? [conflict] : []), ...(noAdp ? [noAdp] : [])],
    parallel,
  };
}

/**
 * Boxcar (sliding-window) PDF refinement: refit the model inside a fixed-width
 * r-window slid across the data, each box seeded from the previous one, and
 * report how every parameter drifts with the box center — the r-resolved read
 * of a structure whose local and average descriptions may differ.
 */
export async function refine_pdf_boxcar(args: {
  structure: StructureModel;
  extraPhases?: StructureModel[];
  pattern: PdfPattern;
  parameters: RefinementParameter[];
  bindings: ParameterBinding[];
  restraints?: LinearRestraint[];
  range?: { min: number; max: number };
  width: number;
  step: number;
  direction?: BoxcarDirection;
  seedFromPrevious?: boolean;
  restarts?: number;
  maxIterations?: number;
}): Promise<{
  windows: { center: number; min: number; max: number }[];
  boxes: {
    center: number;
    min: number;
    max: number;
    status: RefinementResult["status"];
    rWeighted: number | null;
    carried: boolean;
  }[];
  evolution: { parameterId: string; label: string; values: (number | null)[]; esd: (number | null)[] }[];
  warnings: string[];
}> {
  const rFirst = args.pattern.points[0]?.r ?? 0;
  const rLast = args.pattern.points[args.pattern.points.length - 1]?.r ?? 0;
  // Clamp the requested span to where data actually exists. A box outside the
  // grid has ZERO observations: `buildPdfProblem` gives it an empty window, so
  // the fit trivially "converges" at Rw 0 with no esds — a box that reports a
  // perfect fit for a parameter no datum constrained. The UI cannot reach this
  // (its range comes from the plot), but a tool caller names the span directly.
  const clamped = {
    min: Math.max(args.range?.min ?? rFirst, rFirst),
    max: Math.min(args.range?.max ?? rLast, rLast),
  };
  const clipped =
    args.range !== undefined && (args.range.min < rFirst - 1e-9 || args.range.max > rLast + 1e-9);
  const plan = {
    range: clamped,
    width: args.width,
    step: args.step,
    ...(args.direction ? { direction: args.direction } : {}),
  };
  const issue = boxcarPlanIssue(plan);
  if (issue !== null) {
    throw new Error(
      `boxcar plan: ${issue}` +
      (clipped ? ` (the requested range was clipped to the data, ${fmtR(rFirst)}-${fmtR(rLast)} A)` : ""),
    );
  }
  const windows = boxcarWindows(plan);

  const baseSpec: Extract<EvaluatorSpec, { kind: "pdf" }> = {
    kind: "pdf",
    structure: args.structure,
    ...(args.extraPhases && args.extraPhases.length ? { extraPhases: args.extraPhases } : {}),
    pattern: args.pattern,
    parameters: args.parameters,
    bindings: args.bindings,
    ...(args.restraints && args.restraints.length ? { restraints: args.restraints } : {}),
  };
  // One pool for the whole series, its replicas rebuilt for every box (the fit
  // range is part of the problem); the scan is the app's (workers/strategy.ts).
  const first = windows[0]!;
  const pool = await createNodeEvaluatorPool({ ...baseSpec, fitRange: { min: first.min, max: first.max } });
  let series;
  try {
    series = await boxcarScan(baseSpec, windows, poolSolver(pool), {
      refineOptions: { maxIterations: args.maxIterations ?? 20 },
      ...(args.seedFromPrevious !== undefined ? { seedFromPrevious: args.seedFromPrevious } : {}),
      ...(args.restarts !== undefined ? { restarts: args.restarts } : {}),
    });
  } finally {
    await pool?.dispose();
  }

  const labelOf = new Map(args.parameters.map((p) => [p.id, p.label]));
  const num = (v: number | undefined): number | null => (v !== undefined && Number.isFinite(v) ? v : null);
  const conflict = correlatedMotionConflict(args.parameters);
  const noAdp = zeroAdpWarning([args.structure]);
  const diverged = series.steps.filter((s) => !s.carried).length;
  const scannedMax = boxcarScannedMax(plan);
  return {
    windows: windows.map((w) => ({ center: w.center, min: w.min, max: w.max })),
    boxes: series.steps.map((s, i) => ({
      center: windows[i]!.center,
      min: windows[i]!.min,
      max: windows[i]!.max,
      status: s.result.status,
      rWeighted: num(s.result.agreement.rWeighted),
      carried: s.carried,
    })),
    evolution: series.evolution.map((e) => ({
      parameterId: e.parameterId,
      label: labelOf.get(e.parameterId) ?? e.parameterId,
      values: e.values.map(num),
      esd: e.esd.map(num),
    })),
    warnings: [
      ...(conflict ? [conflict] : []),
      ...(noAdp ? [noAdp] : []),
      ...(clipped
        ? [`The requested range was clipped to where data exists (${fmtR(rFirst)}-${fmtR(rLast)} A); boxes outside the r grid would hold no observations and report a meaningless perfect fit.`]
        : []),
      ...(args.step > args.width
        ? [`step (${args.step} A) exceeds width (${args.width} A), so the boxes sample the range rather than covering it — ${fmtR(args.step - args.width)} A between consecutive boxes is never fitted.`]
        : []),
      ...(diverged > 0 ? [`${diverged} box(es) diverged; their values were not carried into the next box.`] : []),
      ...(scannedMax !== null && scannedMax < clamped.max - 1e-6
        ? [`Boxes cover ${fmtR(clamped.min)}-${fmtR(scannedMax)} A; the last ${fmtR(clamped.max - scannedMax)} A of the range has no room for a full-width box.`]
        : []),
    ],
  };
}

/**
 * The correlation length ξ of a local distortion from an average-model fit's
 * residual (refine_pdf's `residual`): |G_obs − G_calc| integrated in a
 * fixed-width box slid across r, and a decay fitted to the box integrals —
 * under the instrument's Q_damp envelope when Q_damp is known (`qdamp`, else
 * the pattern's header value) — (core/workflow/pdfCorrelationLength.ts). No
 * refinement. With the data's `pattern`, each box also gets an esd from its
 * σ(G) (and Qmax).
 */
export function estimate_correlation_length(args: {
  residual: { r: number[]; gObs: number[]; gCalc: number[] };
  pattern?: PdfPattern;
  range?: { min: number; max: number };
  width?: number;
  step?: number;
  qdamp?: number;
}): {
  range: { min: number; max: number };
  width: number;
  step: number;
  boxes: { center: number; min: number; max: number; points: number; integral: number; esd?: number; signal: number }[];
  fit: { xi: number; amplitude: number; floor: number; damped?: number; esd: { xi: number; amplitude: number; floor: number; damped?: number }; rss: number; dof: number } | null;
  issue: string | null;
  warnings: string[];
  errorBars: string;
  signal: { xi: number; esd: number } | null;
  fitted: number[] | null;
  envelope: { qdamp: number | null; alone: number | null; line: string };
  plain: { xi: number; esd: number } | null;
} {
  const { r, gObs, gCalc } = args.residual;
  if (r.length !== gObs.length || r.length !== gCalc.length) throw new Error("residual: r, gObs and gCalc must have the same length");
  // refine_pdf calculates the model only inside its fit window (zeros elsewhere): by default, box that window.
  const first = gCalc.findIndex((g) => g !== 0);
  let last = -1;
  for (let i = gCalc.length - 1; i >= 0; i--) {
    if (gCalc[i] !== 0) {
      last = i;
      break;
    }
  }
  if (first < 0) throw new Error("residual: gCalc is zero everywhere — pass the residual of a refine_pdf fit");
  const range = args.range ?? { min: r[first]!, max: r[last]! };
  const width = args.width ?? 5;
  const step = args.step ?? XI_DEFAULT_STEP;
  // σ and Qmax from the data, when its points are the residual's (refine_pdf's residual is on the pattern's grid).
  const curve = { x: r, yObs: gObs, yCalc: gCalc };
  const qmax = args.pattern?.qmax;
  // The instrument's envelope: the caller's Q_damp, else the one the data's reduction wrote.
  const qdamp = args.qdamp ?? args.pattern?.qdamp;
  const e = correlationLengthEstimate(args.pattern ? withDataSigma(curve, args.pattern) : curve, { range, width, step, ...(qmax !== undefined ? { qmax } : {}), ...(qdamp !== undefined ? { qdamp } : {}) });
  if (e.boxes.length === 0) throw new Error(`correlation-length plan: ${e.issue ?? "no boxes"}`);
  const f = e.fit;
  return {
    range: { min: range.min, max: range.max },
    width,
    step,
    boxes: e.boxes.map((b) => ({ center: b.center, min: b.min, max: b.max, points: b.points, integral: b.integral, ...(b.esd !== undefined ? { esd: b.esd } : {}), signal: b.signal })),
    fit: f
      ? {
          xi: f.xi,
          amplitude: f.amplitude,
          floor: f.floor,
          ...(f.envelope ? { damped: f.envelope.damped } : {}),
          esd: { ...f.esd, ...(f.envelope ? { damped: f.envelope.dampedEsd } : {}) },
          rss: f.rss,
          dof: f.dof,
        }
      : null,
    issue: e.issue,
    warnings: [...e.warnings],
    errorBars: e.errorBars,
    signal: e.signal ? { ...e.signal } : null,
    fitted: e.fitted ? [...e.fitted] : null,
    envelope: { ...e.envelope },
    plain: e.plain ? { ...e.plain } : null,
  };
}

/**
 * The correlation length ξ from the two-phase crossover fit
 * (core/workflow/pdfTwoPhaseXi.ts): G(r) ≈ c·[G_avg + a·γ(r)·(G_loc − G_avg)],
 * G_avg the average model at `parameters` (refine_pdf's, fitted over the whole
 * window), G_loc the same model with one boxcar box's structural values
 * (`local.values`: refine_pdf_boxcar's evolution at that box), the scale,
 * instrument and correlated-motion rows the average's. Both are calculated
 * here over `range`. No refinement of the structure.
 */
export function fit_two_phase_correlation_length(args: {
  structure: StructureModel;
  pattern: PdfPattern;
  parameters: RefinementParameter[];
  bindings: ParameterBinding[];
  local: { values?: Record<string, number>; free?: string[]; window: { min: number; max: number } };
  localStructure?: { structure: StructureModel; parameters: RefinementParameter[]; bindings: ParameterBinding[] };
  joint?: boolean;
  localRows?: "hold" | "free";
  rho0?: "local" | "average";
  range?: { min: number; max: number };
  width?: number;
  step?: number;
}): {
  range: { min: number; max: number };
  local: { min: number; max: number };
  exp: CrossoverFit | null;
  sphere: CrossoverFit | null;
  joint: { exp: JointTwoPhaseFit | null; sphere: JointTwoPhaseFit | null } | null;
  forms: { twoStep: number | null; joint: number | null; note: string };
  rwAverage: number;
  gate: { fraction: number; beta: number } | null;
  support: { noLocal: number; persistent: number } | null;
  boxes: { center: number; min: number; max: number; gamma: number | null; esd: number | null }[];
  issue: string | null;
  warnings: string[];
  interval: string;
} {
  const pts = args.pattern.points;
  if (pts.length < 2) throw new Error("pattern: no G(r) points");
  const rFirst = pts[0]!.r;
  const rLast = pts[pts.length - 1]!.r;
  const range = { min: Math.max(args.range?.min ?? rFirst, rFirst), max: Math.min(args.range?.max ?? rLast, rLast) };
  if (!(range.max > range.min)) throw new Error(`range: ${range.min}–${range.max} Å holds no data (${rFirst}–${rLast} Å)`);
  const ls = args.localStructure;
  const rows = ls ? ls.parameters : args.parameters;
  const ids = new Set(rows.map((p) => p.id));
  const given = args.local.values ?? {};
  if (!ls && !args.local.values) throw new Error("local.values: one box's values are needed without a `localStructure`");
  const unknown = Object.keys(given).filter((id) => !ids.has(id));
  if (unknown.length) throw new Error(`local.values: ${unknown.slice(0, 5).join(", ")} ${unknown.length === 1 ? "is not a row" : "are not rows"} of \`${ls ? "localStructure.parameters" : "parameters"}\``);
  // Same rows: the rows the box refined are the local model's free ones, and only `local.free` says which they
  // are. `local.values` cannot: refine_pdf_boxcar's evolution holds every row, the held ones too, and the
  // average's `fixed` flags are the average fit's, not the box's. Without `local.free` no local row is freed.
  const boxFree = args.local.free ?? [];
  const unknownFree = ls ? [] : boxFree.filter((id) => !ids.has(id));
  if (unknownFree.length) throw new Error(`local.free: ${unknownFree.slice(0, 5).join(", ")} ${unknownFree.length === 1 ? "is not a row" : "are not rows"} of \`parameters\``);
  const boxFreeIds = new Set(boxFree);
  // G_loc: the separate local structure (its shared rows the average's), or the average's rows with the box's values.
  const local: TwoPhaseLocalModel = ls
    ? { structure: ls.structure, parameters: localStructureParameters(args.parameters, ls.parameters, given), bindings: ls.bindings }
    : { structure: args.structure, parameters: localModelParameters(args.parameters, given).map((p) => ({ ...p, fixed: SHARED_KINDS.has(p.kind) || !boxFreeIds.has(p.id) })), bindings: args.bindings };
  // The local rows refine in the joint fit unless the caller holds them (free is the default).
  const freesLocalRows = args.joint === true && args.localRows !== "hold";
  const localFreeNotes = [
    ...(freesLocalRows && !ls && !local.parameters.some((p) => !p.fixed && !p.expression)
      ? [boxFree.length
        // Named, but none can be freed: shared kinds follow the average's rows, a tied row its tie.
        ? `\`local.free\` names only rows that are never freed (${boxFree.slice(0, 5).join(", ")}): the scale, instrument and correlated-motion rows stay the average's, and a tied row follows its tie. The joint fit held every local row.`
        : "Without a `localStructure` the joint fit frees the local rows `local.free` names (the rows the box refined; `localRows: \"free\"`, the default). None is named, so the joint fit held every local row."]
      : []),
    ...(args.local.free !== undefined && ls ? ["`local.free` applies without a `localStructure` (its rows' own `fixed` flags say which refine): it was ignored."] : []),
    ...(args.local.free !== undefined && !ls && !freesLocalRows ? ["`local.free` applies to the joint fit (`joint: true`) with the local rows free (`localRows: \"free\"`, the default) only: it was ignored."] : []),
  ];
  const avg = pdfCurves(args.structure, args.pattern, args.parameters, args.bindings, range);
  const loc = pdfCurves(local.structure, args.pattern, local.parameters, local.bindings, range);
  const e = twoPhaseCorrelationLength(
    { x: avg.x, yObs: avg.yObs, yAvg: avg.yCalc, yLoc: loc.yCalc },
    { range, local: args.local.window, width: args.width ?? 5, step: args.step ?? XI_DEFAULT_STEP, ...(args.pattern.qmax !== undefined ? { qmax: args.pattern.qmax } : {}) },
  );
  // The joint fit: the average's free rows, the length and a refined together, from the two-step's crossover
  // and from twice its length (jointFromTwoStarts: the lower finite Rw wins, a start that fails leaves the
  // other's result, and ends that disagree say the fit has more than one minimum near the start).
  const jointOf = (form: "exp" | "sphere"): JointTwoPhaseFit | null => {
    const start = e.fits?.[form];
    if (!start) return null;
    const length0 = start.unbounded || start.interval.hi === null ? start.interval.lo : start.length;
    return jointFromTwoStarts((length) => jointTwoPhaseFit(
      { structure: args.structure, pattern: args.pattern, parameters: args.parameters, bindings: args.bindings },
      local,
      range,
      { form, start: { length, amplitude: start.amplitude }, localRows: args.localRows ?? "free", ...(args.rho0 ? { rho0: args.rho0 } : {}) },
    ), length0);
  };
  const joint = args.joint ? { exp: jointOf("exp"), sphere: jointOf("sphere") } : null;
  // Δχ² between the forms, sphere − exp: the two-step fits (c, a and the length free), and the joint fits.
  const formsTwoStep = e.fits ? formDeltaChi2(e.fits.exp, e.fits.sphere, { points: e.points, independent: e.independent, free: 3 }) : null;
  const formsJoint = joint?.exp && joint.sphere
    ? formDeltaChi2(joint.exp, joint.sphere, { points: joint.exp.points, independent: joint.exp.independent, free: Object.keys(joint.exp.average).length + Object.keys(joint.exp.local ?? {}).length + 2 })
    : null;
  const ignored = !args.joint && (args.localRows !== undefined || args.rho0 !== undefined) ? ["`localRows` and `rho0` apply to the joint fit only (`joint: true`): they were ignored."] : [];
  return {
    range,
    local: { min: args.local.window.min, max: args.local.window.max },
    exp: e.fits?.exp ?? null,
    sphere: e.fits?.sphere ?? null,
    joint,
    forms: { twoStep: formsTwoStep, joint: formsJoint, note: formsNote(formsTwoStep, formsJoint, e.independent) },
    rwAverage: e.rwAverage,
    gate: e.gate ? { fraction: e.gate.fraction, beta: e.gate.beta } : null,
    support: e.support,
    boxes: e.boxes.map((b) => ({ center: b.center, min: b.min, max: b.max, gamma: b.gamma, esd: b.esd })),
    issue: e.issue,
    // A Q_damp or Q_broad that `parameters` frees was refined against this sample: say so, as the page does.
    warnings: [
      ...freeInstrumentCautions("twoPhase", {
        ...(qdampRowOf(args.parameters) ? { qdamp: qdampRowOf(args.parameters)! } : {}),
        ...(qbroadRowOf(args.parameters) ? { qbroad: qbroadRowOf(args.parameters)! } : {}),
      }),
      ...e.warnings,
      ...ignored,
      ...localFreeNotes,
    ],
    interval: e.intervalNote,
  };
}

/** Compact r for boxcar messages (no trailing zeros). */
function fmtR(x: number): string {
  return String(+x.toFixed(3));
}

/**
 * Build the magnetic-PDF parameter set: the nuclear PDF rows (scale seeded to
 * the least-squares optimum of the NUCLEAR curve, as build_pdf_model does), the
 * four mPDF rows, and the caller's symmetry-allowed moment modes.
 *
 * The mPDF rows start FIXED on purpose: `mpdfOrdScale` is degenerate with the
 * moment magnitude (both scale d_mag linearly), so freeing both fits a flat
 * valley. Free the moments OR the ordered scale, not both.
 */
export function build_mpdf_model(args: {
  structure: StructureModel;
  pattern: PdfPattern;
  magnetic: MagneticModel;
  parameters: RefinementParameter[];
  bindings: ParameterBinding[];
}): {
  parameters: RefinementParameter[];
  bindings: ParameterBinding[];
  restraints: LinearRestraint[];
  magnetic: MagneticModel;
  freeCount: number;
  warnings: string[];
} {
  // Commensurate-only (see `workflow/mpdf.ts`): an incommensurate k has no
  // periodic spin box, and the expander would quietly fall back to the parent
  // cell — a different magnetic structure, fitted and reported as this one.
  const unsupported = unsupportedMpdfModel(args.magnetic);
  if (unsupported) throw new Error(`build_mpdf_model: ${unsupported}`);
  const spec = buildMpdfSpec(args.structure, args.pattern, {
    magnetic: args.magnetic,
    params: args.parameters,
    bindings: args.bindings,
  });
  // Seed the nuclear scale. `pdfScale` multiplies ONLY the nuclear term — the
  // magnetic term rides alongside with its own scales — so the conditional
  // least-squares optimum is κ = Σ(obs − mag)·nuc / Σnuc², not build_pdf_model's
  // Σobs·nuc / Σnuc². Seeding off the raw observed would inflate κ to absorb the
  // magnetic signal, which matters: a neutron PDF over a strong moment can carry
  // a magnetic peak comparable to the nuclear one.
  //
  // "Conditional" is the honest word: `mag` is evaluated at the moments the
  // caller guessed, so an over-estimated starting moment under-seeds κ. It is a
  // SEED — the co-refinement solves κ and the moments together — and a joint
  // 2-parameter linear solve is deliberately not done here, because the second
  // amplitude (ordScale) is exactly degenerate with the moment magnitude.
  // `mpdfComponents` returns the unit-scale nuclear curve and the magnetic curve
  // from one evaluation, both band-limited exactly as the fitted model is.
  const start = mpdfComponents(args.structure, spec.magnetic, args.pattern, spec.params, spec.bindings);
  const kappa = optimalPdfScale(start.yObs.map((o, i) => o - (start.yMagnetic[i] ?? 0)), start.yNuclear);
  const parameters = spec.params.map((p) => (p.kind === "pdfScale" ? { ...p, value: kappa, initialValue: kappa } : p));
  const warnings: string[] = [];
  if (args.pattern.scatteringType !== "neutron") {
    warnings.push(`Pattern scatteringType is "${args.pattern.scatteringType}": X-rays carry no magnetic dipole term, so d_mag(r) is identically zero and the moment parameters are unconstrained.`);
  }
  if (args.magnetic.moments.length === 0) {
    warnings.push("The magnetic model has no moments — the magnetic component is identically zero.");
  }
  const empty = emptySpinFieldWarning(args.pattern, spec.magnetic, start.yMagnetic);
  if (empty) warnings.push(empty);
  // A missing nuclear ADP is worse here than in build_pdf_model: the nuclear
  // term goes delta-sharp exactly as it does there, and the moments are then
  // refined against whatever mismatch the collapsing nuclear scale leaves
  // behind — so the magnetic answer is corrupted too, not just the nuclear one.
  const noAdp = zeroAdpWarning([args.structure]);
  if (noAdp) warnings.push(noAdp);
  // The caller's rows are concatenated onto a freshly built nuclear spec, so
  // re-feeding this tool its OWN output (instead of build_magnetic_model's)
  // would duplicate every id and silently produce an ill-posed problem.
  const seen = new Set<string>();
  const duplicated = [...new Set(spec.params.filter((p) => (seen.has(p.id) ? true : (seen.add(p.id), false))).map((p) => p.id))];
  if (duplicated.length > 0) {
    warnings.push(`Duplicate parameter ids (${duplicated.join(", ")}): \`parameters\`/\`bindings\` must be build_magnetic_model's MOMENT rows, not another build_mpdf_model result.`);
  }
  return {
    parameters,
    bindings: spec.bindings,
    restraints: spec.restraints,
    magnetic: spec.magnetic,
    freeCount: parameters.filter((p) => !p.fixed && !p.expression).length,
    warnings,
  };
}

/**
 * Co-refine the nuclear G(r) and the magnetic d_mag(r) against one observed
 * neutron PDF (real-space Rietveld with a magnetic term, Frandsen &
 * Billinge 2015). Returns the result, the refined magnetic model, and the
 * separated nuclear/magnetic component curves.
 */
export async function refine_mpdf(args: {
  structure: StructureModel;
  magnetic: MagneticModel;
  pattern: PdfPattern;
  parameters: RefinementParameter[];
  bindings: ParameterBinding[];
  restraints?: LinearRestraint[];
  staged?: boolean;
  fitRange?: { min?: number; max?: number };
  maxIterations?: number;
}): Promise<{
  result: RefinementResult;
  parameters: RefinementParameter[];
  magnetic: MagneticModel;
  observationCount: number;
  components: { r: number[]; gObs: number[]; gNuclear: number[]; gMagnetic: number[]; gCalc: number[] };
  warnings: string[];
  parallel: { workers: number } | null;
}> {
  const unsupported = unsupportedMpdfModel(args.magnetic);
  if (unsupported) throw new Error(`refine_mpdf: ${unsupported}`);
  const options = { maxIterations: args.maxIterations ?? 30 };

  // Parallel fast path (flat fits): the Jacobian fans out over the node
  // worker-thread pool when the runtime supports it; bit-identical to serial.
  let parallel: { workers: number } | null = null;
  let result: RefinementResult | null = null;
  if (!args.staged) {
    const spec: EvaluatorSpec = {
      kind: "mpdf",
      structure: args.structure,
      magnetic: args.magnetic,
      pattern: args.pattern,
      parameters: args.parameters,
      bindings: args.bindings,
      ...(args.restraints && args.restraints.length ? { restraints: args.restraints } : {}),
      ...(args.fitRange ? { fitRange: args.fitRange } : {}),
    };
    const pool = await createNodeEvaluatorPool(spec);
    if (pool) {
      try {
        result = await refineParallel(buildProblemForSpec(spec), options, pool);
        parallel = { workers: pool.size };
      } finally {
        await pool.dispose();
      }
    }
  }
  if (!result) {
    result = runMpdfRefinement({
      type: "refineMpdf",
      requestId: 0,
      structure: args.structure,
      magnetic: args.magnetic,
      pattern: args.pattern,
      parameters: args.parameters,
      bindings: args.bindings,
      ...(args.restraints && args.restraints.length ? { restraints: args.restraints } : {}),
      ...(args.staged ? { staged: MPDF_STAGE_KINDS } : {}),
      ...(args.fitRange ? { fitRange: args.fitRange } : {}),
      options,
    });
  }

  const refined = args.parameters.map((p) => ({ ...p, value: result.parameters[p.id] ?? p.value }));
  // The protocol never carries the refined magnetic model back; every caller
  // reconstructs it from the converged values (the magnetic powder convention).
  const refinedMagnetic = applyMagneticMoments(args.magnetic, args.bindings, Object.fromEntries(refined.map((p) => [p.id, p.value])), applyParameters(args.structure, args.bindings, resolveTies(refined, Object.fromEntries(refined.map((p) => [p.id, p.value])))).model.cell);
  const c = mpdfComponents(args.structure, refinedMagnetic, args.pattern, refined, args.bindings, args.fitRange);
  const inRange = (r: number): boolean =>
    (args.fitRange?.min === undefined || r >= args.fitRange.min) &&
    (args.fitRange?.max === undefined || r <= args.fitRange.max);
  const conflict = correlatedMotionConflict(args.parameters);
  const warnings = conflict ? [conflict] : [];
  if (args.pattern.scatteringType !== "neutron") {
    warnings.push(`Pattern scatteringType is "${args.pattern.scatteringType}": no magnetic term was added (X-rays have no dipole coupling to spins).`);
  }
  if (args.magnetic.moments.length === 0) {
    warnings.push("The magnetic model has no moments — this was a nuclear-only refinement.");
  }
  const empty = emptySpinFieldWarning(args.pattern, refinedMagnetic, c.yMagnetic);
  if (empty) warnings.push(empty);
  return {
    result,
    parameters: refined,
    magnetic: refinedMagnetic,
    observationCount: c.x.filter(inRange).length,
    components: { r: [...c.x], gObs: [...c.yObs], gNuclear: [...c.yNuclear], gMagnetic: [...c.yMagnetic], gCalc: [...c.yCalc] },
    warnings,
    parallel,
  };
}

/**
 * Separate the observed G(r) into its nuclear and magnetic calculated parts at
 * the CURRENT parameter values — no refinement. The way to check whether a
 * candidate spin model produces a magnetic signal large enough to fit before
 * spending a refinement on it.
 */
export function compute_mpdf_components(args: {
  structure: StructureModel;
  magnetic: MagneticModel;
  pattern: PdfPattern;
  parameters: RefinementParameter[];
  bindings: ParameterBinding[];
  fitRange?: { min?: number; max?: number };
}): {
  components: { r: number[]; gObs: number[]; gNuclear: number[]; gMagnetic: number[]; gCalc: number[]; diff: number[] };
  /** Peak |magnetic| as a RATIO of peak |nuclear| (0.01 = 1 %). Below ~0.01 the
   *  moments are effectively unconstrained by this data. Read it together with
   *  the two peaks below: a zero nuclear peak makes the ratio undefined (it is
   *  reported as 0), which is a degenerate nuclear model, NOT weak magnetism. */
  magneticFraction: number;
  /** Peak |nuclear| G(r) in the window — 0 means a degenerate nuclear model. */
  nuclearPeak: number;
  /** Peak |magnetic| G(r) in the window — 0 means no magnetic term at all. */
  magneticPeak: number;
} {
  const unsupported = unsupportedMpdfModel(args.magnetic);
  if (unsupported) throw new Error(`compute_mpdf_components: ${unsupported}`);
  const c = mpdfComponents(args.structure, args.magnetic, args.pattern, args.parameters, args.bindings, args.fitRange);
  const nuclearPeak = peakAbs(c.yNuclear);
  const magneticPeak = peakAbs(c.yMagnetic);
  return {
    components: { r: [...c.x], gObs: [...c.yObs], gNuclear: [...c.yNuclear], gMagnetic: [...c.yMagnetic], gCalc: [...c.yCalc], diff: [...c.diff] },
    magneticFraction: nuclearPeak > 0 ? magneticPeak / nuclearPeak : 0,
    nuclearPeak,
    magneticPeak,
  };
}

/** Largest |y| over a curve — the peak-height helper the mPDF tools share. */
function peakAbs(ys: readonly number[]): number {
  return ys.reduce((m, y) => Math.max(m, Math.abs(y)), 0);
}

/**
 * The magnetic term is dropped entirely when no site in the expanded box carries
 * a moment — which happens silently when the magnetic model's `siteLabel`s do
 * not match the structure's site labels. The refinement then "succeeds" with an
 * identically-zero moment Jacobian, so this has to be said out loud.
 */
function emptySpinFieldWarning(pattern: PdfPattern, magnetic: MagneticModel, gMagnetic: readonly number[]): string | null {
  if (pattern.scatteringType !== "neutron" || magnetic.moments.length === 0) return null;
  if (peakAbs(gMagnetic) > 0) return null;
  return `The magnetic model declares ${magnetic.moments.length} moment(s) but the calculated magnetic G(r) is identically zero — no site in the structure carries a moment under it. Check that the model's siteLabel values match the structure's site labels; the moment parameters are unconstrained as it stands.`;
}

/**
 * Draw Bayesian posterior samples over the FREED parameters of a PDF fit with
 * the affine-invariant ensemble sampler. Where refine_pdf returns a point
 * estimate + linearized esds, this returns the full posterior: credible
 * intervals, true correlations, and the esdRatio verdict on whether the
 * least-squares error bars were honest. Bounded per call; the returned resume
 * token continues the same chain in a later call.
 */
/** The powder problem refine_powder fits: single-phase, multi-phase, or nuclear + magnetic. */
function powderSampleSpec(args: {
  structure: StructureModel;
  pattern: PowderPattern;
  parameters: RefinementParameter[];
  bindings: ParameterBinding[];
  profile?: PowderProfile;
  magnetic?: MagneticModel;
  restraints?: LinearRestraint[];
  extraPhases?: StructureModel[];
  fitRange?: { min?: number; max?: number };
}): EvaluatorSpec {
  if (!args.profile) throw new Error("sample_posterior: a powder pattern needs the `profile` build_refinement returned");
  const profile = args.profile;
  refuseUnreadWeights("sample_posterior", profile, args.pattern);
  const shared = {
    pattern: args.pattern,
    parameters: args.parameters,
    bindings: args.bindings,
    ...profileFields(profile),
    ...(args.fitRange ? { fitRange: args.fitRange } : {}),
  };
  const extra = args.extraPhases ?? [];
  if (args.magnetic) {
    return {
      kind: "magneticPowder", structure: args.structure, magnetic: args.magnetic, ...shared,
      ...(extra.length ? { extraPhases: extra.map((st) => ({ structure: st, id: st.id })) } : {}),
    };
  }
  const restraints = args.restraints && args.restraints.length ? { restraints: args.restraints } : {};
  return extra.length
    ? { kind: "multiPhasePowder", phases: [{ structure: args.structure, id: args.structure.id }, ...extra.map((st) => ({ structure: st, id: st.id }))], ...shared, ...restraints }
    : { kind: "powder", structure: args.structure, ...shared, ...restraints };
}

export async function sample_posterior(args: {
  structure: StructureModel;
  /** A PDF G(r) or a powder pattern: the problem sampled is the one refine_pdf or refine_powder fits. */
  pattern: PdfPattern | PowderPattern;
  parameters: RefinementParameter[];
  bindings: ParameterBinding[];
  /** Powder only: the profile build_refinement returned. */
  profile?: PowderProfile;
  /** Powder only: a magnetic model refined with the nuclear one. */
  magnetic?: MagneticModel;
  restraints?: LinearRestraint[];
  extraPhases?: StructureModel[];
  fitRange?: { min?: number; max?: number };
  nSteps: number;
  sampler?: "ensemble" | "nuts";
  nWalkers?: number;
  burnIn?: number;
  thin?: number;
  nChains?: number;
  nWarmup?: number;
  seed?: number;
  noiseModel?: NoiseModel;
  nu?: number;
  priors?: Record<string, PriorSpec>;
  linearizedEsd?: Record<string, number>;
  resume?: WalkerState | NutsState;
  includeChains?: boolean;
}): Promise<{
  sampler: "ensemble" | "nuts";
  posterior: SampleResult["posterior"]["parameters"];
  correlations: { parameterIdA: string; parameterIdB: string; coefficient: number }[];
  acceptanceFraction: number;
  converged: boolean;
  status: SampleResult["status"];
  message?: string;
  nSamples: number;
  freeIds: string[];
  /** Each free parameter's interval read against its esd (`linearizedEsd`), as the app reads it. */
  intervals: ParameterReading[];
  /** The run read whole: converged or not, the esds confirmed or not, the bounds, the correlations. */
  reading: string;
  resume: WalkerState | NutsState;
  chains?: number[][][];
  nuts?: { divergences: number; maxTreeDepthHits: number; gradEvals: number; stepSize: number[] };
  parallel: { workers: number } | null;
}> {
  const multi = !!args.extraPhases && args.extraPhases.length > 0;
  const sampler = args.sampler ?? "ensemble";
  const spec = "xUnit" in args.pattern
    ? powderSampleSpec({ ...args, pattern: args.pattern })
    : {
        kind: "pdf" as const,
        structure: args.structure,
        ...(multi ? { extraPhases: args.extraPhases } : {}),
        pattern: args.pattern,
        parameters: args.parameters,
        bindings: args.bindings,
        ...(args.restraints && args.restraints.length ? { restraints: args.restraints } : {}),
        ...(args.fitRange ? { fitRange: args.fitRange } : {}),
      };
  const problem = buildProblemForSpec(spec);
  const common = {
    nSteps: args.nSteps,
    ...(args.seed !== undefined ? { seed: args.seed } : {}),
    ...(args.noiseModel !== undefined ? { noiseModel: args.noiseModel } : {}),
    ...(args.nu !== undefined ? { nu: args.nu } : {}),
    ...(args.priors !== undefined ? { priors: args.priors } : {}),
    ...(args.linearizedEsd !== undefined ? { linearizedEsd: args.linearizedEsd } : {}),
  };

  let parallel: { workers: number } | null = null;
  let result: Omit<SampleResult, "resume"> & { resume: WalkerState | NutsState };
  let nutsInfo:
    | { divergences: number; maxTreeDepthHits: number; gradEvals: number; stepSize: number[] }
    | undefined;

  if (sampler === "nuts") {
    if (spec.kind !== "pdf") throw new Error("sample_posterior: sampler \"nuts\" is for PDF fits; a powder pattern samples with \"ensemble\"");
    // Gradient-based path: needs the problem's scalar χ² gradient (single-phase
    // PDF today). Sequential leapfrog cannot batch over the pool — in-process.
    const gradChi2 = (problem as Partial<PdfRefinementProblem>).gradChi2;
    if (!gradChi2 || multi) {
      throw new Error(
        "sample_posterior: sampler \"nuts\" needs the scalar gradient contract (gradChi2) — " +
          "available for single-phase PDF problems only. Use sampler \"ensemble\" here.",
      );
    }
    const nutsResult = sampleNuts(problem, gradChi2, {
      ...common,
      ...(args.nChains !== undefined ? { nChains: args.nChains } : {}),
      ...(args.nWarmup !== undefined ? { nWarmup: args.nWarmup } : {}),
      ...(args.resume !== undefined ? { init: args.resume as NutsState } : {}),
    });
    nutsInfo = nutsResult.nuts;
    result = nutsResult;
  } else {
    const options = {
      ...common,
      ...(args.nWalkers !== undefined ? { nWalkers: args.nWalkers } : {}),
      ...(args.burnIn !== undefined ? { burnIn: args.burnIn } : {}),
      ...(args.thin !== undefined ? { thin: args.thin } : {}),
      ...(args.resume !== undefined ? { init: args.resume as WalkerState } : {}),
    };
    // Pool fast path: half-ensemble batches fan out over the node worker
    // threads; bit-identical to the serial path (RNG never leaves the generator).
    let pooled: SampleResult | null = null;
    const pool = await createNodeEvaluatorPool(spec);
    if (pool) {
      try {
        pooled = await samplePosteriorParallel(problem, options, pool);
        parallel = { workers: pool.size };
      } finally {
        await pool.dispose();
      }
    }
    result = pooled ?? samplePosterior(problem, options);
  }

  const ids = result.freeIds;
  const correlations: { parameterIdA: string; parameterIdB: string; coefficient: number }[] = [];
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const c = result.posterior.correlation[i]![j]!;
      if (Math.abs(c) >= 0.3) {
        correlations.push({ parameterIdA: ids[i]!, parameterIdB: ids[j]!, coefficient: c });
      }
    }
  }
  correlations.sort((a, b) => Math.abs(b.coefficient) - Math.abs(a.coefficient));
  // The app's reading (core/diagnostics/posteriorReading.ts), resumed MCP's way.
  const read = posteriorReading(result, args.parameters, args.linearizedEsd, [], { again: "call sample_posterior again with `resume` (this result's)", brief: "`resume`" });

  return {
    sampler,
    posterior: result.posterior.parameters,
    correlations: correlations.slice(0, 20),
    acceptanceFraction: result.acceptanceFraction,
    converged: result.status === "ok",
    status: result.status,
    ...(result.message !== undefined ? { message: result.message } : {}),
    nSamples: result.diagnostics.nSamples,
    freeIds: [...ids],
    intervals: read.rows,
    reading: read.reading,
    resume: result.resume,
    ...(args.includeChains ? { chains: result.chains.map((w) => w.map((r) => [...r])) } : {}),
    ...(nutsInfo ? { nuts: nutsInfo } : {}),
    parallel,
  };
}

/**
 * Decompose the calculated G(r) for interpretation: element-pair (Faber–Ziman)
 * partials for a single phase, or per-phase contributions for a multi-phase
 * model. The curves sum exactly to the total calc.
 */
export function compute_partial_pdf(args: {
  structure: StructureModel;
  pattern: PdfPattern;
  parameters: RefinementParameter[];
  bindings: ParameterBinding[];
  extraPhases?: StructureModel[];
}): { kind: "element-pairs" | "phases"; r: number[]; partials: { label: string; g: number[] }[] } {
  const r = args.pattern.points.map((p) => p.r);
  if (args.extraPhases && args.extraPhases.length > 0) {
    const phases = [{ structure: args.structure, id: args.structure.id }, ...args.extraPhases.map((s) => ({ structure: s, id: s.id }))];
    const curves = pdfPhaseCurves(phases, args.pattern, args.parameters, args.bindings);
    return { kind: "phases", r, partials: curves.map((c) => ({ label: c.label, g: c.y })) };
  }
  const curves = pdfPartialCurves(args.structure, args.pattern, args.parameters, args.bindings);
  return { kind: "element-pairs", r, partials: curves.map((c) => ({ label: c.label, g: c.y })) };
}

/**
 * Calibrate the instrument resolution (Qdamp/Qbroad) from a measured STANDARD
 * (Ni/Si/LaB₆) with a known structure: frees only the PDF scale + Qdamp +
 * Qbroad (structure held at the certified values) and returns the calibrated
 * constants to carry to sample fits.
 */
export function calibrate_qdamp(args: {
  structure: StructureModel;
  pattern: PdfPattern;
  fitRange?: { min?: number; max?: number };
  maxIterations?: number;
}): { qdamp: number; qbroad: number; esd: { qdamp?: number; qbroad?: number }; rw?: number; iterations: number } {
  const spec = buildPdfSpec(args.structure, args.pattern);
  const start = pdfCurves(args.structure, args.pattern, spec.params, spec.bindings);
  const kappa = optimalPdfScale(start.yObs, start.yCalc);
  const free = new Set(["pdfScale", "qdamp", "qbroad"]);
  const params = spec.params.map((p) => ({
    ...p,
    ...(p.kind === "pdfScale" ? { value: kappa, initialValue: kappa } : {}),
    fixed: !free.has(p.id) && !free.has(p.kind),
  }));
  const problem = buildPdfProblem(args.structure, args.pattern, params, spec.bindings, spec.restraints, args.fitRange);
  // Every freed parameter here (scale, Qdamp, Qbroad) has a closed-form column,
  // so this fit runs entirely on exact derivatives.
  const result = refine(problem, { maxIterations: args.maxIterations ?? 30, convergenceTolerance: 1e-9, analyticDerivatives: true });
  return {
    qdamp: result.parameters["qdamp"] ?? 0,
    qbroad: result.parameters["qbroad"] ?? 0,
    esd: {
      ...(result.esd["qdamp"] !== undefined ? { qdamp: result.esd["qdamp"] } : {}),
      ...(result.esd["qbroad"] !== undefined ? { qbroad: result.esd["qbroad"] } : {}),
    },
    ...(result.agreement.rWeighted !== undefined ? { rw: result.agreement.rWeighted } : {}),
    iterations: result.history.length,
  };
}

/**
 * Decompose a low-symmetry CHILD structure against its high-symmetry PARENT
 * into refinable distortion-mode amplitudes (AMPLIMODES/ISODISTORT paradigm):
 * the frozen distortion is mode 1 (its amplitude is the order parameter, Å),
 * plus an orthonormal complement. Feed `structure`/`parameters`/`bindings` to
 * refine_pdf or refine_powder in place of per-coordinate positions — same
 * engine, more informative parameters.
 */
export function build_distortion_modes(args: {
  parent: StructureModel;
  child: StructureModel;
  originShift?: [number, number, number];
}): {
  structure: StructureModel;
  parameters: RefinementParameter[];
  bindings: ParameterBinding[];
  modes: { id: string; label: string; star?: string; observedAmplitude: number }[];
  totalAmplitude: number;
  originShift: [number, number, number];
  unpaired: string[];
} {
  const set = buildDistortionModes(args.parent, args.child, args.originShift);
  return {
    structure: set.parentized,
    parameters: set.parameters,
    bindings: set.bindings,
    modes: set.modes.map((m) => ({
      id: m.id,
      label: m.label,
      ...(m.star !== undefined ? { star: m.star } : {}),
      observedAmplitude: m.observedAmplitude,
    })),
    totalAmplitude: set.totalAmplitude,
    originShift: [...set.originShift] as [number, number, number],
    unpaired: [...set.unpaired],
  };
}

/**
 * Enumerate the symmetry-adapted displacement modes of a structure FROM ITS
 * OWN SPACE GROUP — no parent/child pair. All amplitudes seed at 0 (activating
 * a mode never changes the curve); modes enter `fixed` and are freed
 * deliberately. Rigid translations of the whole structure (acoustic: along
 * the group's polar directions, the only ones every atom can follow) —
 * unobservable in any scattering fit — are projected out (`acousticExcluded`
 * counts them); a direction every site allows but a rotation does not fix is
 * a real distortion and stays a mode (the default gauge removed it before
 * 2026-11-26).
 * These are the symmetry-CONSERVING (Γ, identity-irrep) modes: the same DOF
 * as per-coordinate positions, re-expressed as orthonormal whole-cell Å
 * amplitudes. Symmetry-breaking (subgroup-tree) modes are a separate,
 * irrep-projected capability.
 */
export function build_symmetry_modes(args: { structure: StructureModel }): {
  structure: StructureModel;
  parameters: RefinementParameter[];
  bindings: ParameterBinding[];
  modes: { id: string; label: string; star?: string }[];
  acousticExcluded: number;
} {
  const set = buildSymmetryModes(args.structure);
  return {
    structure: set.parentized,
    parameters: set.parameters,
    bindings: set.bindings,
    modes: set.modes.map((m) => ({
      id: m.id,
      label: m.label,
      ...(m.star !== undefined ? { star: m.star } : {}),
    })),
    acousticExcluded: set.acousticExcluded ?? 0,
  };
}

// ---------------------------------------------------------------------------
// Export — the external cross-check (the Rietveld skill's acceptance step).
// ---------------------------------------------------------------------------

/**
 * Write a refinement as the files FullProf or GSAS-II needs to re-run it. The
 * structure goes out at its refined values (applied from `parameters` by
 * `refinementBundle`), annotated with the esds and agreement of `result`. Pure:
 * returns the files; the MCP server writes them when asked (`outDir`).
 */
export function export_bundle(args: {
  target: BundleTarget;
  structure: StructureModel;
  pattern?: PowderPattern;
  dataset?: SingleCrystalDataset;
  parameters: RefinementParameter[];
  bindings: ParameterBinding[];
  result?: RefinementResult;
  instrument?: InstrumentParameters;
  extraPhases?: StructureModel[];
  rawInstrument?: { name: string; text: string };
  rawData?: { name: string; text: string };
  name?: string;
  backgroundType?: BackgroundType;
  fitRange?: { min?: number; max?: number };
}): { target: BundleTarget; files: { name: string; text: string }[]; notes?: string[] } {
  const data = args.pattern ?? args.dataset;
  if (!data || (args.pattern && args.dataset)) {
    throw new Error("export_bundle: pass `pattern` (powder) or `dataset` (single crystal), not both");
  }
  // As the page's CIF: a tied row carries its tie's esd, and a row whose value is not the fitted one (edited since)
  // NaN, so that it, and what it moves, are written without an esd.
  const params = withEsds(args.parameters, args.result);
  const a = args.result?.agreement;
  const nParam = params.filter((p) => !p.fixed && !p.expression).length;
  const refinement: CifRefinementMeta | undefined = !a ? undefined : {
    ...(a.rWeighted !== undefined ? (args.dataset ? { wr2: a.rWeighted } : { rwp: 100 * a.rWeighted }) : {}),
    ...(a.goodnessOfFit !== undefined ? { gof: a.goodnessOfFit } : {}),
    nParam,
    ...(args.result?.minimised ? { calculatedWeights: true as const } : {}),
    // How the fit was run, where the result says so (a joint nuclear + magnetic fit): into the CIF and the README.
    ...(args.result?.methodNote ? { specialDetails: args.result.methodNote } : {}),
  };
  const entries = refinementBundle(args.target, args.structure, data, {
    params,
    bindings: args.bindings,
    otherPhaseIds: (args.extraPhases ?? []).map((s) => s.id),
    phases: args.extraPhases ?? [],
    ...(args.backgroundType ? { backgroundType: args.backgroundType } : {}),
    ...(args.result?.minimised ? { calculatedWeights: true } : {}),
    ...(args.fitRange ? { fitRange: args.fitRange } : {}),
    ...(args.name ? { name: args.name } : {}),
    ...(args.instrument ? { instrument: args.instrument } : {}),
    ...(refinement ? { refinement } : {}),
    ...(args.rawInstrument ? { rawInstrument: args.rawInstrument } : {}),
    ...(args.rawData ? { rawData: args.rawData } : {}),
  });
  const notes = bundleSpeciesNotes(args.target, [args.structure, ...(args.extraPhases ?? [])], data.radiation);
  return {
    target: args.target,
    ...(notes.length > 0 ? { notes } : {}),
    files: entries.map((e) => ({ name: e.name, text: typeof e.data === "string" ? e.data : new TextDecoder().decode(e.data) })),
  };
}
