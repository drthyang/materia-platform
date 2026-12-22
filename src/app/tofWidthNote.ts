/**
 * What the Instrument card says about an instrument file's TOF profile
 * (core/workflow/powder.ts: tofWidthsAt): how the file's terms are used, and,
 * only when it happens, where in the data's d-range the file gives no peak
 * width and which reflections are therefore not drawn.
 */
import type { StructureModel } from "@/core/crystal/types";
import type { PowderPattern } from "@/core/diffraction/types";
import type { InstrumentParameters } from "@/core/diffraction/instrument";
import type { ParameterBinding, RefinementParameter } from "@/core/refinement/types";
import { GSAS_PRM_INSTRUMENT_NAMES, gsasPrmTermsTaken, type InstrumentBank, type InstrumentFileExtras } from "@/parsers/instrument";
import { PRM_GEOMETRY_SENTENCE, PRM_OTHER_SETS_SENTENCE, prmIncidentSentence, prmNotReadSentence } from "@/app/bankChoice";
import { resolveTies } from "@/core/refinement/constraints";
import { applyParameters } from "@/core/workflow/apply";
import { phaseBindingsFor } from "@/core/workflow/multiPhase";
import { dataDRange, tofNegativeLorentzian, tofReflectionsLeftOut, tofWidthProblems, type TofWidthProblem } from "@/core/workflow/powder";
import { GSAS2_NEW_PHASE_MUSTRAIN, GSAS2_NEW_PHASE_SIZE, tofFileProfileOf } from "@/app/powderSpec";
import { reachText, readWithinLimit } from "@/app/reflectionLimit";

export interface CardNote {
  /** One plain line. */
  readonly line: string;
  /** The rest, behind "?". */
  readonly detail: string;
}

/** How a FullProf file's path is labelled until the owner's FullProf run confirms it. */
export const FULLPROF_UNCHECKED = "not yet checked against a FullProf run";

/**
 * The line for an instrument file whose profile the page evaluates with the
 * file's own program's function, or null when the instrument gives no profile
 * (the page's own refinable profile, described by bankChoice.unusedNote).
 */
/** The GSAS-II line's two sentences. */
const GSAS2_HELD = "Profile as the file gives it, held.";
const GSAS2_SAMPLE_ROWS = `Sample rows start at GSAS-II's defaults (Lorentzian microstrain ${GSAS2_NEW_PHASE_MUSTRAIN}, size ${GSAS2_NEW_PHASE_SIZE} µm), which a GSAS-II calibration assumes.`;

/**
 * The Instrument card's form of fileProfileNote: "Profile held", with the
 * note's whole line and detail behind "?". fileProfileNote itself is
 * unchanged: get_state and the report read it as it is.
 */
export function fileProfileCardNote(instrument: InstrumentParameters, bank: InstrumentBank | null): CardNote | null {
  const note = fileProfileNote(instrument, bank);
  return note ? { line: "Profile held", detail: `${note.line} ${note.detail}` } : null;
}

/** " Not read: …": a bank's values that are not numbers, at the end of the profile's line. */
const notReadText = (e: InstrumentFileExtras | undefined): string => (e?.gsasNotRead?.length ? ` Not read: ${e.gsasNotRead.join("; ")}.` : "");

export function fileProfileNote(instrument: InstrumentParameters, bank: InstrumentBank | null): CardNote | null {
  const file = tofFileProfileOf(instrument);
  if (!file) return null;
  const e = bank?.extras;
  if (file.lorentzForm === "fullprof") {
    const unused = [...(e?.profileTable ? ["the tabulated profile"] : []), ...(e?.thermal ? ["the thermal branch"] : [])];
    return {
      line: `Profile as the file gives it, held, by FullProf's NPROF 9 function: its Lorentzian part and alph0 are ${FULLPROF_UNCHECKED}, and it is not verified for Jana.${unused.length ? ` Not used: ${unused.join("; ")}.` : ""}${notReadText(e)}`,
      detail: [
        "Every profile term of the file is used as read, negative values included, with FullProf's functions of d (manual, NPROF 9): α = alph0 + alph1/d, β = beta0 + beta1/d⁴, σ² = Sig-2·d⁴ + Sig-1·d² + Sig-0, and the Lorentzian width γ = Gam-2·d² + Gam-1·d + Gam-0. The rows X, Y and Z are Gam-1, Gam-2 and Gam-0.",
        "The peak is FullProf's time-of-flight function as its documentation gives it: two back-to-back exponentials convolved with a pseudo-Voigt.",
        `This reading is a transcription: it is ${FULLPROF_UNCHECKED}. The manual does not say what FullProf does with a negative Lorentzian width; it is taken as none here.`,
        "A resolution file written for Jana is a FullProf resolution file and is evaluated the same way; what Jana calculates from it is not known here.",
        "These rows are the instrument's and stay held unless you free them. FullProf keeps the sample's broadening in the .pcr, as shifts added to the file's values: the page starts with none, and a Gaussian microstrain row at 0. It and σ₁² widen every peak in proportion to d alike, so the two are never free together: freeing one holds the other.",
        "TWOTH and TOFRG are read and not used in the calculation.",
        ...(e?.profileTable ? ["The file's tabulated profile (its LIST_… lines) is not read."] : []),
        ...(e?.thermal ? [`${e.thermal} is not used: the page has one TOF-to-d relation, the file's epithermal line.`] : []),
        ...(e?.reading ? [`Calibration line: ${e.reading}.`] : []),
        ...(e?.gsasNotRead?.length ? [prmNotReadSentence(e.gsasNotRead)] : []),
      ].join(" "),
    };
  }
  if (bank?.format === "prm" && e?.gsasFunction !== undefined) return prmProfileNote(e.gsasFunction, e);
  const unused = e?.pdabc ? " Not used: the pdabc table." : "";
  return {
    line: `${GSAS2_HELD} ${GSAS2_SAMPLE_ROWS}${unused}${notReadText(e)}`,
    detail: [
      "Every profile term of the file is used as read, negative values included, with GSAS-II's functions of d: α = alpha/d, β = beta-0 + beta-1/d⁴ + beta-q/d², σ² = sig-0 + sig-1·d² + sig-2·d⁴ + sig-q·d, and the Lorentzian width γ = X·d + Y·d² + Z (a negative γ counts as none).",
      "The peak is GSAS-II's time-of-flight function: two back-to-back exponentials convolved with a pseudo-Voigt.",
      "These rows are the instrument's and stay held unless you free them; a profile step refines the sample's rows.",
      `GSAS-II adds the sample's broadening to the instrument's, and a new phase in GSAS-II has Lorentzian microstrain ${GSAS2_NEW_PHASE_MUSTRAIN} (× 10⁻⁶) and size ${GSAS2_NEW_PHASE_SIZE} µm. A calibration fitted without changing them leaves X and Y as what remained, so the file gives the standard's peaks only with those two values beside it. The two sample rows start there; edit them if the calibration used other values.`,
      "The Gaussian microstrain row starts at 0. It and σ₁² widen every peak in proportion to d alike, so the two are never free together: freeing one holds the other.",
      "2-theta, fltPath and Azimuth are read and not used in the calculation.",
      ...(e?.pdabc ? ["The tabulated profile (pdabc) is not read."] : []),
      ...(e?.gsasNotRead?.length ? [prmNotReadSentence(e.gsasNotRead)] : []),
    ].join(" "),
  };
}

/** GSAS-II's own warning on a bank's profile, as the Instrument card, get_state and the report give it. */
export function prmWarningLine(warning: string): string {
  return `GSAS-II warns: "${warning}".`;
}

/** "a, b and c". */
function listed(items: readonly string[]): string {
  return items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/**
 * fileProfileNote for a classic GSAS `.prm` bank: the profile is GSAS-II's
 * reading of the file (parsers/instrument.ts: parseGsasPrmTofBank), and what
 * the file has beyond it is named, read and not used.
 */
function prmProfileNote(fn: number, e: InstrumentFileExtras): CardNote {
  const taken = gsasPrmTermsTaken(fn);
  const unused = (e.gsasUnused ?? []).filter((c) => c.value !== 0);
  const instrument = unused.filter((c) => GSAS_PRM_INSTRUMENT_NAMES.has(c.name));
  const sample = unused.filter((c) => !GSAS_PRM_INSTRUMENT_NAMES.has(c.name));
  const notUsed = [
    ...(instrument.length > 0 ? [instrument.map((c) => c.name).join(", ")] : []),
    ...(sample.length > 0 ? [`${sample.length} sample term${sample.length === 1 ? "" : "s"}`] : []),
    ...(e.pdabc ? ["the tabulated profile"] : []),
    ...(e.incidentSpectrum !== undefined ? ["the incident spectrum"] : []),
  ];
  const notRead = e.gsasNotRead ?? [];
  const n = Math.abs(fn);
  const sigma = taken.some((t) => t.key === "sig-2") ? "σ² = sig-1·d² + sig-2·d⁴" : "σ² = sig-1·d²";
  // Function 2 under the older PRCF header: GSAS-II's scripting reader takes three terms and warns (parsers/instrument.ts).
  const warned = e.gsasWarning;
  return {
    line: `Profile as GSAS-II reads this GSAS file (function ${n}), held.${warned !== undefined ? ` ${prmWarningLine(warned)}` : ""} Sample rows start at GSAS-II's defaults for a new phase (Lorentzian microstrain ${GSAS2_NEW_PHASE_MUSTRAIN}, size ${GSAS2_NEW_PHASE_SIZE} µm), as GSAS-II starts them.${notUsed.length ? ` Not used: ${notUsed.join("; ")}.` : ""}${notReadText(e)}`,
    detail: [
      warned !== undefined
        ? `The file is a classic GSAS instrument file; its TOF profile is GSAS profile function 2 (the Ikeda–Carpenter moderator function with a pseudo-Voigt), under the older PRCF header. The page takes from it exactly what GSAS-II's scripting reader (load_iprms) takes: alpha and sig-1 are both the file's alp-1, and beta-1 is 1 over the file's switch; beta-0 and sig-2 are 0. GSAS-II prints this warning as it reads them: "${warned}". The rows are therefore not a calibration of this bank's peak shape: ask the instrument scientist for a GSAS-II .instprm. They are evaluated as GSAS-II evaluates them: α = alpha/d, β = beta-1/d⁴, σ² = sig-1·d².`
        : `The file is a classic GSAS instrument file; its TOF profile is GSAS profile function ${n}${fn < 0 ? " with a tabulated profile" : ""}. It is read as GSAS-II reads it: ${listed(taken.map((t) => `${t.key} is the file's ${t.name}`))}, each the same function of d in both programs, used as read, negative values included: α = alpha/d, β = beta-0 + beta-1/d⁴, ${sigma}.`,
      ...(instrument.length > 0 ? [`The file's ${listed(instrument.map((c) => `${c.name} = ${c.value}`))} ${instrument.length === 1 ? "is" : "are"} read and not used, as GSAS-II reads this file.`] : []),
      ...(sample.length > 0 ? [`Its sample term${sample.length === 1 ? "" : "s"} (${sample.map((c) => c.name).join(", ")}) ${sample.length === 1 ? "is" : "are"} read and not used: the sample's rows here are GSAS-II's microstrain and size.`] : []),
      "The peak is GSAS-II's time-of-flight function: two back-to-back exponentials convolved with a pseudo-Voigt.",
      "These rows are the instrument's and stay held unless you free them; a profile step refines the sample's rows.",
      `GSAS-II adds the sample's broadening to the instrument's, and a new phase in GSAS-II has Lorentzian microstrain ${GSAS2_NEW_PHASE_MUSTRAIN} (× 10⁻⁶) and size ${GSAS2_NEW_PHASE_SIZE} µm: the two sample rows start there, the peak GSAS-II calculates from this file for a new phase. Edit them if the calibration used other values.`,
      "The Gaussian microstrain row starts at 0. It and σ₁² widen every peak in proportion to d alike, so the two are never free together: freeing one holds the other.",
      PRM_GEOMETRY_SENTENCE,
      ...(e.pdabc ? ["The tabulated profile (the PAB records) is not read."] : []),
      ...(e.incidentSpectrum !== undefined ? [prmIncidentSentence(e.incidentSpectrum)] : []),
      ...(e.otherProfileSets ? [PRM_OTHER_SETS_SENTENCE] : []),
      ...(notRead.length > 0 ? [prmNotReadSentence(notRead)] : []),
    ].join(" "),
  };
}

const fmtD = (d: number): string => d.toFixed(d < 1 ? 3 : 2);

/**
 * The warning when the instrument file's profile gives σ² ≤ 0, α ≤ 0 or β ≤ 0,
 * or a width out of the peak function's range,
 * somewhere in the d-range of the loaded data, or null when the widths are
 * valid everywhere there (then the page says nothing).
 */
export function tofWidthNote(s: {
  readonly structure: StructureModel;
  readonly extraPhases?: readonly StructureModel[];
  readonly pattern: PowderPattern;
  readonly powderParams: readonly RefinementParameter[];
  readonly powderBindings: readonly ParameterBinding[];
}): CardNote | null {
  return tofWidthReading(s)?.note ?? null;
}

/**
 * The Instrument card's form of tofWidthNote: one short line on where the file
 * gives no peak width ("No peak width below d 0.209 Å"), and tofWidthNote's
 * full line and detail behind "?". tofWidthNote itself is unchanged: get_state
 * reads it as it is.
 */
export function tofWidthCardNote(s: Parameters<typeof tofWidthNote>[0]): CardNote | null {
  const r = tofWidthReading(s);
  if (!r) return null;
  return { line: widthShortLine(r.problems, r.range), detail: `${r.note.line} ${r.note.detail}` };
}

function widthShortLine(problems: readonly TofWidthProblem[], range: { dMin: number; dMax: number }): string {
  const only = problems.length === 1 ? problems[0]! : null;
  if (!only) return "No peak width in parts of the d-range";
  const near = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b));
  if (near(only.dMin, range.dMin) && near(only.dMax, range.dMax)) return "No peak width over the data's d-range";
  if (near(only.dMin, range.dMin)) return `No peak width below d ${fmtD(only.dMax)} Å`;
  if (near(only.dMax, range.dMax)) return `No peak width above d ${fmtD(only.dMin)} Å`;
  return `No peak width for d ${fmtD(only.dMin)}–${fmtD(only.dMax)} Å`;
}

function tofWidthReading(s: Parameters<typeof tofWidthNote>[0]): { note: CardNote; problems: TofWidthProblem[]; range: { dMin: number; dMax: number } } | null {
  if (s.pattern.xUnit !== "tof" || !s.powderBindings.some((b) => b.kind === "tofFileProfile")) return null;
  const values: Record<string, number> = {};
  for (const p of s.powderParams) values[p.id] = p.value;
  const resolved = resolveTies(s.powderParams, values);
  const phases = [s.structure, ...(s.extraPhases ?? [])];
  const multi = phases.length > 1;
  const appliedOf = (phase: StructureModel) => applyParameters(phase, multi ? phaseBindingsFor(s.powderBindings, phase.id) : s.powderBindings, resolved);
  const problems = tofWidthProblems(s.pattern, appliedOf(s.structure));
  if (problems.length === 0) return null;
  const ranges = problems.map((p) => `d ${fmtD(p.dMin)}–${fmtD(p.dMax)} Å (${p.notFinite ? `${p.which} out of range` : `${p.which} ≤ 0`})`).join(", ");
  const notFinite = [...new Set(problems.filter((p) => p.notFinite).map((p) => p.which))];
  // The list over the data's whole d-range: past the engine's limit (another bank's calibration on short-TOF
  // data, a large cell) the reflections cannot be listed, only said to be left out.
  const read = readWithinLimit(() => phases.flatMap((phase) => tofReflectionsLeftOut(s.pattern, appliedOf(phase))));
  const over = "error" in read ? read.error.over : undefined;
  if ("error" in read && !over) throw read.error;
  const left = "value" in read ? read.value : [];
  const names = left.slice(0, 12).map((r) => `${r.h} ${r.k} ${r.l} (${fmtD(r.d)} Å)`).join(", ");
  const note: CardNote = {
    line: over
      ? `The instrument file gives no peak width for ${ranges}: the reflections there are not drawn.`
      : `The instrument file gives no peak width for ${ranges}: ${left.length} reflection${left.length === 1 ? "" : "s"} not drawn.`,
    detail: [
      "Checked over the d-range of the loaded data only. Where the file's σ², α or β is not positive no peak is defined, so the reflections there are left out of the calculated pattern and no width is invented for them.",
      ...(notFinite.length > 0 ? [`A width the peak function has no finite value for (${notFinite.join(", ")} here: not a finite number, or too large to evaluate) defines no peak either.`] : []),
      over
        ? `They are too many to list: ${reachText(over)}, over the limit.`
        : left.length > 0 ? `Not drawn: ${names}${left.length > 12 ? `, and ${left.length - 12} more` : ""}.` : "No reflection of the model falls there.",
      "Set the fit range to leave that part of the data out, or use an instrument file calibrated over it. A refinement step that would take a width below zero elsewhere in the data's range is rejected.",
    ].join(" "),
  };
  return { note, problems, range: dataDRange(s.pattern, appliedOf(s.structure)) };
}

/**
 * The line when a FullProf file's Lorentzian width comes out negative somewhere
 * in the data's d-range, or null when it does not (or the file is GSAS-II's,
 * whose function defines a negative width as none).
 */
export function tofNegativeGammaNote(s: {
  readonly structure: StructureModel;
  readonly pattern: PowderPattern;
  readonly powderParams: readonly RefinementParameter[];
  readonly powderBindings: readonly ParameterBinding[];
  readonly extraPhases?: readonly StructureModel[];
}): CardNote | null {
  if (s.pattern.xUnit !== "tof" || !s.powderBindings.some((b) => b.kind === "tofFileProfile" && b.tofLorentzForm === "fullprof")) return null;
  const values: Record<string, number> = {};
  for (const p of s.powderParams) values[p.id] = p.value;
  const multi = (s.extraPhases ?? []).length > 0;
  const applied = applyParameters(s.structure, multi ? phaseBindingsFor(s.powderBindings, s.structure.id) : s.powderBindings, resolveTies(s.powderParams, values));
  const ranges = tofNegativeLorentzian(s.pattern, applied);
  if (ranges.length === 0) return null;
  return {
    line: `The file's Lorentzian width is negative for ${ranges.map((r) => `d ${fmtD(r.dMin)}–${fmtD(r.dMax)} Å`).join(", ")}: taken as none there.`,
    detail: `Gam-2·d² + Gam-1·d + Gam-0, with the sample's terms, is below zero there. FullProf's manual does not say what the program does with a negative Lorentzian width; the peaks there are drawn with the Gaussian width alone, and this is ${FULLPROF_UNCHECKED}.`,
  };
}
