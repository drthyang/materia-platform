/**
 * Parser for instrument parameters, accepting the GSAS-II `.instprm` `key:value`
 * format (one block per bank, `;`-joined pairs, and lenient `key value` /
 * `key=value` variants), the classic GSAS `.prm` and the FullProf `.irf`
 * resolution format. Recognizes the TOF calibration (difC/difA/difB/Zero) and
 * constant-wavelength (Lam/wavelength + Caglioti U,V,W). Keys the app has no
 * use for are kept as text on the bank (`texts`), not dropped.
 */

import type { InstrumentParameters } from "@/core/diffraction/instrument";
import { recognizeInstrument, facilityLabel } from "@/core/diffraction/instrumentRegistry";

/**
 * This app's internal Caglioti U,V,W are **FWHM² coefficients** in centidegrees²
 * (FWHM² = U·tan²θ + V·tanθ + W; see `gaussianFwhm` in diffraction/profile.ts,
 * which takes the √ directly). Two source conventions must be normalised to it:
 *
 *  - FullProf U,V,W are FWHM² in **degrees²** → ×10⁴ (1° = 100 cdeg, squared).
 *    Verified: D1B (1.614, −1.077, 0.363) → FWHM ≈ 0.43° at 2θ = 40°.
 *  - GSAS / GSAS-II U,V,W give the Gaussian **variance σ²** in centidegrees²
 *    (GSAS-II: σ² = U tan²θ + V tanθ + W, FWHM_G = √(8 ln2)·σ), so they must be
 *    ×8 ln2 to become FWHM². Without this the Gaussian is √(8 ln2) ≈ 2.35× too
 *    narrow — negligible once U,V,W refine, but fatal to the *seed* for
 *    high-resolution data (e.g. synchrotron 11-BM peaks came out ~2.5 m° instead
 *    of the real ~6–10 m°, collapsing the scale so the calc never matched).
 */
const FP_UVW_DEG2_TO_CENTIDEG2 = 1e4;
const GSAS_SIG2_TO_FWHM2 = 8 * Math.log(2); // σ² → FWHM² (≈ 5.545)

/** True for a FullProf `.irf` resolution file (keyword-led lines, not key:value). */
function looksLikeFullProfIrf(text: string): boolean {
  return /^\s*(JOBT|PROF|WAVE|THRG|GEOM|TOFRG|D2TOF|ZD2TOF|D2TOT|ZD2TOT|NPROF)\b/im.test(text);
}

/** Numeric tokens of a line, or [] if it is a comment / keyword-led line. */
function numericLine(line: string): number[] {
  const t = line.trim();
  if (t === "" || t.startsWith("!") || /^[A-Za-z]/.test(t)) return [];
  const nums = t.split(/\s+/).map(Number);
  return nums.every(Number.isFinite) ? nums : [];
}

/** Value(s) after a FullProf keyword line, e.g. `WAVE 2.524 2.524 1.0`. */
function irfKeyword(text: string, key: string): number[] | null {
  const m = text.match(new RegExp(`^\\s*${key}\\s+(.+)$`, "im"));
  if (!m) return null;
  return m[1]!.trim().split(/\s+/).map(Number).filter(Number.isFinite);
}

/**
 * A FullProf time-of-flight calibration line, read by its keyword and the
 * number of values, as FullProf documents them (FullProf news, 12 October
 * 2003: "Instrumental resolution function (IRF) files have been implemented
 * for TOF patterns"; 2004: the zero point as a third item of D2TOF; 18 April
 * 2011: ZD2TOF and ZD2TOT; manual, appendix "CODFIL.pcr", LINE 14 and LINE 16):
 *
 *   D2TOF   Dtt1 [Dtt2 [Zero]]              NPROF 9:  TOF = Zero + Dtt1·d + Dtt2·d²
 *   D2TOF   Dtt1 Dtt2 Dtt_1overD Zero       the four-value line of newer files
 *                                           (POWGEN's): + Dtt_1overD/d, as the
 *                                           file's own comment line and FullProf's
 *                                           PCR header name the columns
 *   ZD2TOF  Zero Dtt1 [Dtt2]                the same, zero first
 *   D2TOT   Dtt1t Dtt2t x-cross Width [Zerot]   NPROF 10, thermal neutrons:
 *   ZD2TOT  Zerot Dtt1t Dtt2t [x-cross Width]   TOFt = Zerot + Dtt1t·d − Dtt2t/d,
 *                                           mixed with the epithermal line by
 *                                           ncross = ½ erfc(Width·(x-cross − 1/d))
 *
 * So the trailing T is the thermal branch of NPROF 10's two-branch relation.
 * This app has one relation, TOF = Zero + difC·d + difA·d² + difB/d, which is
 * NPROF 9's with Dtt1 = difC, Dtt2 = difA, Dtt_1overD = difB, in µs and Å,
 * no conversion.
 *
 * A file that says NPROF 9 and gives only a thermal-style line with three
 * values and no crossover (facility files written this way exist) is read as
 * Zero, Dtt1, Dtt2 of NPROF 9: a relation with no crossover is one branch, and
 * FullProf, run on such a file with Res = 5, lists the three values in its own
 * PCR as Zero, Dtt1 and Dtt2 with Dtt_1overd = 0.
 *
 * When the comment line above names the columns (`!  Dtt1t  Dtt2t  Zerot`) and
 * names as many as there are values, the names decide the order; else the
 * keyword and the count. `reading` says which was taken.
 */
interface IrfCalibration {
  readonly difC: number;
  readonly difA?: number;
  readonly difB?: number;
  readonly zero?: number;
  /** How the line was read, for the page to say. */
  readonly reading: string;
  /** The thermal branch of an NPROF 10 file, which the app has no place for. */
  readonly thermal?: string;
}

type IrfColumn = "dtt1" | "dtt2" | "dtt1overd" | "zero" | "xcross" | "width";

/** A column named in a comment line, or null for any other word. */
function irfColumnName(word: string): IrfColumn | null {
  const w = word.toLowerCase().replace(/[^a-z0-9]/g, "").replace(/t$/, "");
  if (w === "dtt1") return "dtt1";
  if (w === "dtt2") return "dtt2";
  if (w === "dtt1overd" || w === "dt1overd") return "dtt1overd";
  if (w === "zero") return "zero";
  if (w === "xcross") return "xcross";
  if (w === "width") return "width";
  return null;
}

const IRF_ORDER: Readonly<Record<string, Readonly<Record<number, readonly IrfColumn[]>>>> = {
  D2TOF: { 1: ["dtt1"], 2: ["dtt1", "dtt2"], 3: ["dtt1", "dtt2", "zero"], 4: ["dtt1", "dtt2", "dtt1overd", "zero"] },
  ZD2TOF: { 2: ["zero", "dtt1"], 3: ["zero", "dtt1", "dtt2"], 4: ["zero", "dtt1", "dtt2", "dtt1overd"] },
  D2TOT: { 2: ["dtt1", "dtt2"], 3: ["dtt1", "dtt2", "zero"], 4: ["dtt1", "dtt2", "xcross", "width"], 5: ["dtt1", "dtt2", "xcross", "width", "zero"] },
  ZD2TOT: { 3: ["zero", "dtt1", "dtt2"], 5: ["zero", "dtt1", "dtt2", "xcross", "width"] },
};

/** The lines of one bank of an `.irf` (FullProf separates banks with END). */
function irfCalibration(lines: readonly string[], nprof: number | undefined): IrfCalibration | null {
  const found = new Map<string, { values: number[]; columns: readonly IrfColumn[]; byComment: boolean }>();
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i]!.trim().match(/^(Z?D2TO[FT])\s+(.+)$/);
    if (!m || found.has(m[1]!)) continue;
    const values = m[2]!.trim().split(/\s+/).map(Number).filter(Number.isFinite);
    if (values.length === 0) continue;
    // The comment line directly above, when it names every column.
    const above = i > 0 ? lines[i - 1]!.trim() : "";
    const named = /^[!#]/.test(above) ? above.replace(/^[!#]+/, "").trim().split(/\s+/).map(irfColumnName) : [];
    const byComment = named.length === values.length && named.every((n) => n !== null) && new Set(named).size === named.length && named.includes("dtt1");
    const columns = byComment ? (named as IrfColumn[]) : IRF_ORDER[m[1]!]?.[values.length];
    if (!columns) throw new Error(`FullProf .irf: a ${m[1]} line with ${values.length} value${values.length === 1 ? "" : "s"} is not a form FullProf documents, and no comment line above it names the columns`);
    found.set(m[1]!, { values, columns, byComment });
  }
  const pick = (key: string): { keyword: string; values: number[]; columns: readonly IrfColumn[]; byComment: boolean } | null => (found.has(key) ? { keyword: key, ...found.get(key)! } : null);
  const epithermal = pick("ZD2TOF") ?? pick("D2TOF");
  const thermal = pick("ZD2TOT") ?? pick("D2TOT");
  const line = epithermal ?? thermal;
  if (!line) return null;
  const value = (name: IrfColumn): number | undefined => {
    const at = line.columns.indexOf(name);
    return at >= 0 ? line.values[at] : undefined;
  };
  const crossover = line.columns.includes("xcross") || line.columns.includes("width");
  if (!epithermal && (nprof === 10 || crossover)) {
    throw new Error(`FullProf .irf: only the thermal line ${line.keyword} of NPROF 10 (TOF = Zerot + Dtt1t·d − Dtt2t/d with a crossover to the epithermal line) is given; this relation is not available here`);
  }
  const order = line.columns.map((c) => ({ dtt1: "Dtt1", dtt2: "Dtt2", dtt1overd: "Dtt_1overD", zero: "Zero", xcross: "x-cross", width: "Width" })[c]).join(", ");
  const reading = `${line.keyword} read as ${order} (${line.byComment ? "the order its comment line names" : `FullProf's order for ${line.values.length} value${line.values.length === 1 ? "" : "s"}`})`
    + (!epithermal ? ": TOF = Zero + Dtt1·d + Dtt2·d², as FullProf's NPROF 9 takes this line" : "");
  const difC = value("dtt1");
  if (difC === undefined) return null;
  const difA = value("dtt2");
  const difB = value("dtt1overd");
  const zero = value("zero");
  return {
    difC,
    ...(difA !== undefined ? { difA } : {}),
    ...(difB !== undefined ? { difB } : {}),
    ...(zero !== undefined ? { zero } : {}),
    reading,
    ...(epithermal && thermal ? { thermal: `${thermal.keyword} (NPROF 10's thermal-neutron branch and its crossover)` } : {}),
  };
}

/** The values after a keyword at the start of one of these lines. */
function irfValues(lines: readonly string[], key: string): number[] | null {
  for (const l of lines) {
    const m = l.trim().match(new RegExp(`^${key}\\s+(.+)$`));
    if (m) return m[1]!.trim().split(/\s+/).map(Number).filter(Number.isFinite);
  }
  return null;
}

/**
 * One bank of a FullProf TOF `.irf` (NPROF 9: back-to-back exponentials
 * convolved with a pseudo-Voigt). Its profile lines map onto this app's TOF
 * terms where the two are the same function of d (manual, appendix
 * "CODFIL.pcr", "Profile parameters-I, T.O.F", LINE 27 and LINE 30), µs and Å
 * in both, no conversion:
 *
 *   SIGMA  Sig-2 Sig-1 Sig-0    σ² = Sig-2·d⁴ + Sig-1·d² + Sig-0 (variance)
 *                               → sig2, sig1, sig0
 *   ALFBE  alph0 beta0 alph1 beta1   α = alph0 + alph1/d, β = beta0 + beta1/d⁴
 *                               → alpha0, alpha (the 1/d term), beta0, beta1
 *   GAMMA  Gam-2 Gam-1 Gam-0    Lorentzian FWHM γ = Gam-2·d² + Gam-1·d + Gam-0:
 *                               GSAS-II's Y, X, Z. The TOF peak here has no
 *                               Lorentzian, so these are kept and not used.
 *
 * An ALFBE line of four zeros gives no peak (both decay rates zero): it is
 * taken as not given, and the page starts from its generic values. A
 * tabulated profile (LIST_SIG_GAM_ALF_BET…) is not read.
 */
function parseIrfTofBank(lines: readonly string[]): InstrumentBank | null {
  const nprof = irfValues(lines, "NPROF")?.[0];
  const cal = irfCalibration(lines, nprof);
  if (!cal) return null;
  const sigma = irfValues(lines, "SIGMA");
  const gamma = irfValues(lines, "GAMMA");
  const alfbe = irfValues(lines, "ALFBE");
  const alfbeGiven = alfbe && alfbe.length >= 4 && alfbe.slice(0, 4).some((v) => v !== 0) ? alfbe : null;
  const twoTheta = irfValues(lines, "TWOTH")?.[0];
  const tofrg = irfValues(lines, "TOFRG");
  const table = lines.some((l) => /^\s*LIST_?[A-Z_]*(SIG|ALF)/.test(l));
  // "! ---- Bank 2  CWL = 1.5" in a comment: a hint of the bank's number, no more.
  const hint = lines.map((l) => l.match(/^\s*[!#].*\bBank\s+(\d+)\b/i)?.[1]).find((n) => n !== undefined);
  const { reading, thermal, ...calibration } = cal;
  const parameters: InstrumentParameters = {
    kind: "tof",
    ...calibration,
    ...(alfbeGiven ? { alpha0: alfbeGiven[0]!, alpha: alfbeGiven[2]!, beta0: alfbeGiven[1]!, beta1: alfbeGiven[3]! } : {}),
    ...(sigma && sigma.length >= 3 ? { sig0: sigma[2]!, sig1: sigma[1]!, sig2: sigma[0]! } : {}),
    // FullProf's Lorentzian FWHM, γ = Gam-2·d² + Gam-1·d + Gam-0 (manual, LINE 27-2): the ∝ d term is gamX.
    ...(gamma && gamma.length >= 3 ? { gamX: gamma[1]!, gamY: gamma[0]!, gamZ: gamma[2]! } : {}),
    // A file with a profile line is FullProf's to evaluate; a calibration alone names no program.
    ...(alfbeGiven || (sigma && sigma.length >= 3) || (gamma && gamma.length >= 3) ? { profileProgram: "fullprof" as const } : {}),
  };
  return {
    bank: hint !== undefined ? parseInt(hint, 10) : null,
    parameters,
    format: "irf",
    extras: {
      ...(twoTheta !== undefined ? { twoTheta } : {}),
      ...(gamma && gamma.length >= 3 ? { lorentzX: gamma[1]!, lorentzY: gamma[0]!, lorentzZ: gamma[2]! } : {}),
      ...(tofrg && tofrg.length >= 3 ? { tofRange: [tofrg[0]!, tofrg[1]!, tofrg[2]!] as const } : {}),
      ...(nprof !== undefined ? { nprof } : {}),
      ...(alfbe && !alfbeGiven ? { zeroDecay: true as const } : {}),
      ...(table ? { profileTable: true as const } : {}),
      ...(thermal ? { thermal } : {}),
      reading,
    },
    texts: new Map(),
  };
}

/** The banks of a FullProf TOF `.irf`: one per END-separated block that has a calibration line. */
function parseFullProfTofBanks(text: string): InstrumentBank[] {
  const banks: InstrumentBank[] = [];
  let block: string[] = [];
  const close = (): void => {
    const bank = parseIrfTofBank(block);
    if (bank) banks.push(bank);
    block = [];
  };
  for (const line of text.split(/\r\n|\r|\n/)) {
    if (/^\s*END\b/.test(line)) close();
    else block.push(line);
  }
  close();
  // Bank numbers are a hint from a comment: kept only when every bank has one and no two agree.
  const numbers = banks.map((b) => b.bank);
  const usable = numbers.every((n) => n !== null) && new Set(numbers).size === numbers.length;
  return usable ? banks : banks.map((b, i) => ({ ...b, bank: banks.length > 1 ? i + 1 : b.bank }));
}

/**
 * Parse a constant-wavelength FullProf `.irf` (WAVE + a bare U V W X Y Z line,
 * e.g. D1B/D20) into a CW instrument with Caglioti U,V,W. TOF files go through
 * parseFullProfTofBanks.
 */
function parseFullProfIrf(text: string): InstrumentParameters {
  const wave = irfKeyword(text, "WAVE");
  if (wave && wave.length >= 1) {
    const jobt = text.match(/^\s*JOBT\s+([A-Za-z]+)/im)?.[1]?.toUpperCase();
    const radiationKind: "neutron" | "xray" | undefined =
      jobt?.startsWith("NEUT") ? "neutron" : jobt?.startsWith("XR") ? "xray" : undefined;
    // The Caglioti row is the first bare numeric line with ≥3 values (U V W …).
    const uvw = text.split(/\r?\n/).map(numericLine).find((n) => n.length >= 3);
    const zero = irfKeyword(text, "ZER")?.[0];
    return {
      kind: "constantWavelength",
      ...(radiationKind !== undefined ? { radiationKind } : {}),
      wavelength: wave[0]!,
      ...kAlpha2Of(radiationKind, wave[0]!, wave[1], wave[2]),
      ...(zero !== undefined ? { zero } : {}),
      ...(uvw ? {
        u: uvw[0]! * FP_UVW_DEG2_TO_CENTIDEG2,
        v: uvw[1]! * FP_UVW_DEG2_TO_CENTIDEG2,
        w: uvw[2]! * FP_UVW_DEG2_TO_CENTIDEG2,
      } : {}),
    };
  }

  throw new Error("FullProf .irf: neither a WAVE (CW) nor a D2TOF / ZD2TOF (TOF) calibration found");
}

/**
 * True for a classic GSAS instrument-parameter file: the column-formatted `INS`
 * records (`HTYPE`, `ICONS`, `PRCF…`), as written by GSAS and by GSAS-II's
 * "export → GSAS instrument". Distinct from the GSAS-II `.instprm` `key:value`
 * format, which has no `INS` prefix and no `ICONS` record.
 */
function looksLikeGsasPrm(text: string): boolean {
  return /^INS\b/m.test(text) && /\bICONS\b/.test(text);
}

/** True for a classic GSAS instrument file (looksLikeGsasPrm), as parseInstrumentFile takes it: not a FullProf `.irf`. */
export function isGsasPrm(text: string): boolean {
  return !looksLikeFullProfIrf(text) && looksLikeGsasPrm(text);
}

/**
 * The banks of a classic GSAS `.prm`/`.inst` instrument file. A constant-
 * wavelength file is one bank, read by parseGsasPrmCw as before. A time-of-
 * flight file has one bank per `INS bb ICONS` record, each read as GSAS-II
 * reads it (parseGsasPrmTofBank).
 *
 * A bank whose ICONS record cannot be read, or that has records and no ICONS
 * among them, gives no calibration, so it is not a bank of the result: it is listed in `unread` with the reason, and the
 * file's other banks are read (GSAS-II reads each bank from its own records,
 * so its reading of them is the same). A file with no bank that can be read
 * is refused, with every bank's reason.
 */
function parseGsasPrmBanks(text: string): { banks: InstrumentBank[]; unread: UnreadInstrumentBank[] } {
  const cw = parseGsasPrmCw(text);
  if (cw) return { banks: [{ bank: null, parameters: cw, format: "prm", extras: {}, texts: new Map() }], unread: [] };
  const records = prmRecords(text);
  const numbers = [...records.keys()].filter((k) => k.slice(6, 12) === " ICONS" && prmBankOf(k) !== null).map((k) => prmBankOf(k)!);
  const read = [...new Set(numbers)].map((n) => parseGsasPrmTofBank(records, n));
  const banks = read.filter((b): b is InstrumentBank => "parameters" in b);
  const unread = read.filter((b): b is UnreadInstrumentBank => !("parameters" in b));
  // A bank with records and no ICONS among them (only where the file has ICONS records in GSAS's columns at all).
  if (numbers.length > 0) {
    const others = new Map<number, string[]>();
    for (const key of records.keys()) {
      const n = prmBankOf(key);
      if (n !== null && !numbers.includes(n)) others.set(n, [...(others.get(n) ?? []), key.slice(6).trim()]);
    }
    for (const [n, names] of others) unread.push({ bank: n, record: "ICONS", reason: `ICONS is missing (the bank has ${names.slice(0, 4).join(", ")}${names.length > 4 ? ` and ${names.length - 4} more` : ""})` });
  }
  if (banks.length > 0) return { banks, unread };
  if (unread.length > 0) throw new Error(`GSAS .prm: ${unread.map((u) => `bank ${u.bank} not read: ${u.reason}`).join("; ")}`);
  // No ICONS record in GSAS's columns (a hand-edited file): its first ICONS line's difC, difA, Zero, as before; no bank number.
  const line = prmLines(text).find((l) => /^INS\b/.test(l) && l.includes("ICONS"));
  const icons = prmCalibration(line ? line.slice(line.indexOf("ICONS") + 5) : undefined);
  if ("fault" in icons) throw new Error(`GSAS .prm: ${icons.fault}`);
  return { banks: [{ bank: null, parameters: { kind: "tof", ...icons.calibration }, format: "prm", extras: {}, texts: new Map() }], unread: [] };
}

/**
 * The lines of a classic GSAS time-of-flight file that are read, as GSAS-II's
 * scripting reader takes them. MATERIA follows `GSASIIscriptable.load_iprms`
 * (v5.11.0) here, line for line:
 *
 *     for line in fp:
 *         if '#' in line:
 *             continue
 *         Iparm[line[:12]] = line[12:-1]
 *
 * - A line with a `#` ANYWHERE in it is skipped whole, not only a line that
 *   starts with one. (GSAS-II's window reader, ReadPowderIparm, skips only a
 *   leading `#`; the scripting reader is the one followed.)
 * - `line[12:-1]` drops the line's last character, which is its newline. A
 *   file with NO final newline therefore loses the last character of its last
 *   line's value: `Zero 2.917` at the end of such a file is read as 2.91.
 *   This is a deliberate match to GSAS-II (the owner's decision, 2026-12-12),
 *   so that the page reads from a file exactly what GSAS-II reads from it; it
 *   is not an oversight. What the cut leaves is read like any other value: a
 *   value it makes unreadable (`1E+`, a missing third value) is refused with
 *   its record named, never completed.
 */
function prmLines(text: string): string[] {
  const lines = text.split(/\r\n|\r|\n/);
  const noFinalNewline = text !== "" && !/[\r\n]$/.test(text);
  return lines.flatMap((line, i) => {
    if (line.includes("#")) return [];
    return [noFinalNewline && i === lines.length - 1 ? line.slice(0, Math.max(12, line.length - 1)) : line];
  });
}

/**
 * The records of a classic GSAS file as GSAS-II's scripting reader reads them
 * (prmLines): the first twelve characters of a line are its key, the rest its
 * value; a key that comes twice keeps its last value; lines that are not `INS`
 * records are skipped.
 */
function prmRecords(text: string): Map<string, string> {
  const records = new Map<string, string>();
  for (const line of prmLines(text)) {
    if (!line.startsWith("INS")) continue;
    records.set(line.slice(0, 12), line.slice(12));
  }
  return records;
}

/**
 * The bank a record belongs to: the number in columns 5 and 6 of its key, read
 * as a number, so ` 1` and `01` are the same bank (GSAS-II picks a bank's
 * records by `int(key[4:6].strip()) == bank`: GSASIIscriptable.load_iprms,
 * GSASIIdataGUI.ReadPowderIparm). Null for a record of the whole file (blank
 * there) and for any other text.
 */
function prmBankOf(key: string): number | null {
  const field = key.slice(4, 6);
  return /^\s*\d+$/.test(field) ? parseInt(field, 10) : null;
}

/** The blank-separated values of a record, as text (GSAS-II: `split()`). */
const prmTokens = (s: string | undefined): string[] => (s ? s.trim().split(/\s+/).filter((t) => t !== "") : []);

/** A number as this reader takes one from a classic GSAS TOF record: plain decimal digits, with an E exponent or none. */
const PRM_NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
/** The same with Fortran's D for the exponent (`1D+0`, `2.5d-3`). */
const PRM_D_EXPONENT = /^[+-]?(?:\d+\.?\d*|\.\d+)[dD][+-]?\d+$/;

/**
 * Why a value of a classic GSAS TOF record is not a number this reader takes,
 * or null when it is one. A value is refused, never replaced: one with a
 * Fortran D exponent (a number to the program that wrote it, and not one to
 * every program that reads the file), any other text, and a number too large
 * to hold (`1e309`).
 */
function prmTokenFault(token: string): string | null {
  if (PRM_D_EXPONENT.test(token)) return `has a Fortran D exponent, which is not read (write ${token.replace(/[dD]/, "E")})`;
  if (!PRM_NUMBER.test(token)) return "is not a number";
  return Number.isFinite(Number(token)) ? null : "is not a finite number";
}

/** A record's value: the number, or why it is none, as a phrase that starts with the record (`ICONS Zero "1D+0" has a Fortran D exponent, …`). */
function prmValue(record: string, name: string, token: string): { readonly value: number } | { readonly fault: string } {
  const fault = prmTokenFault(token);
  return fault === null ? { value: Number(token) } : { fault: `${record}${name ? ` ${name}` : ""} "${token}" ${fault}` };
}

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;
const ordinal = (n: number): string => `${n}${n === 1 ? "st" : n === 2 ? "nd" : n === 3 ? "rd" : "th"}`;

/**
 * difC, difA and Zero of an ICONS record's text (GSAS-II: its first three
 * blank-separated values), or why the record gives no calibration. All three
 * must be there and be numbers: a missing or unreadable one is not taken as 0.
 */
function prmCalibration(icons: string | undefined): { readonly calibration: { readonly difC: number; readonly difA: number; readonly zero: number } } | { readonly fault: string } {
  const tokens = prmTokens(icons);
  if (tokens.length < 3) return { fault: `ICONS has ${plural(tokens.length, "value")} where difC, difA and Zero are expected` };
  const values: number[] = [];
  for (const [i, name] of ["difC", "difA", "Zero"].entries()) {
    const v = prmValue("ICONS", name, tokens[i]!);
    if ("fault" in v) return v;
    values.push(v.value);
  }
  return { calibration: { difC: values[0]!, difA: values[1]!, zero: values[2]! } };
}

/**
 * The coefficients of each GSAS time-of-flight profile function, in the order
 * the `PRCF` rows hold them, by the names the GSAS manual gives them (GSAS
 * Technical Manual, 26 Sept 2004, "TOF profile functions" 1 to 5). Function 4
 * goes on with the Stephens S_HKL terms of the phase's Laue class, and
 * function 5 with the strain terms D11 … D23 when all six are there; those are
 * named by their place.
 */
const GSAS_TOF_COEFFICIENTS: Readonly<Record<number, readonly string[]>> = {
  1: ["alp-0", "alp-1", "bet-0", "bet-1", "sig-0", "sig-1", "sig-2", "s1ec", "s2ec", "rstr", "rsta", "rsca"],
  2: ["alp-0", "alp-1", "beta", "switch", "sig-0", "sig-1", "sig-2", "gam-0", "gam-1", "gam-2", "stec", "ptec", "difc", "difa", "zero"],
  3: ["alp", "bet-0", "bet-1", "sig-0", "sig-1", "sig-2", "gam-0", "gam-1", "gam-2", "g1ec", "g2ec", "gsf", "rstr", "rsta", "rsca", "L11", "L22", "L33", "L12", "L13", "L23"],
  4: ["alp", "bet-0", "bet-1", "sig-1", "sig-2", "gam-2", "g2ec", "gsf", "rstr", "rsta", "rsca", "eta"],
  5: ["alp", "bet-0", "bet-1", "sig-0", "sig-1", "sig-2", "gam-0", "gam-1", "gam-2", "g1ec", "g2ec", "gsf", "rstr", "rsta", "rsca"],
};
const GSAS_F5_STRAIN = ["D11", "D22", "D33", "D12", "D13", "D23"];

/** The name of a function's coefficient (0-based place), or "coefficient N" past the named ones. */
function gsasCoefficientName(fn: number, place: number, count: number): string {
  const names = fn === 5 && count === 21 ? [...GSAS_TOF_COEFFICIENTS[5]!, ...GSAS_F5_STRAIN] : GSAS_TOF_COEFFICIENTS[fn] ?? [];
  return names[place] ?? `coefficient ${place + 1}`;
}

type PrmTofTerm = "alpha" | "beta0" | "beta1" | "sig1" | "sig2";

/**
 * Where GSAS-II takes each profile term of a TOF bank from, by function:
 * [PRCF row (1 or 2), place in the row (0-based)]
 * (`GSASIIfiles.SetPowderInstParms`). Each term keeps its GSAS definition,
 * which is GSAS-II's: alpha is the 1/d rise term (function 1's alp-1, the
 * others' alp), beta-0 and beta-1 the decay, sig-1 and sig-2 the d² and d⁴
 * Gaussian variance terms. Every other term of the bank is 0 in GSAS-II's
 * reading: difB, beta-q, sig-0, sig-q, X, Y and Z. A function not here
 * (2, the Ikeda–Carpenter function, and any number GSAS has none for) gives
 * no profile term.
 */
const GSAS2_PRM_TOF_TERMS: Readonly<Record<number, Readonly<Partial<Record<PrmTofTerm, readonly [1 | 2, number]>>>>> = {
  1: { alpha: [1, 1], beta0: [1, 2], beta1: [1, 3], sig1: [2, 1], sig2: [2, 2] },
  3: { alpha: [1, 0], beta0: [1, 1], beta1: [1, 2], sig1: [2, 0], sig2: [2, 1] },
  4: { alpha: [1, 0], beta0: [1, 1], beta1: [1, 2], sig1: [1, 3] },
  5: { alpha: [1, 0], beta0: [1, 1], beta1: [1, 2], sig1: [2, 0], sig2: [2, 1] },
};

/**
 * Function 2 (Ikeda–Carpenter) under the OLDER `PRCF` header, as GSAS-II's
 * scripting reader takes it (`GSASIIfiles.SetPowderInstParms`, v5.11.0, lines
 * 323–327):
 *
 *     elif abs(pfType) == 2:
 *         print('''***WARNING gsas profile function #2 does not give valid GSAS-II diffractometer/profile coefficients ***
 *         you should request GSAS-II instparm file from Instrument responsible''')
 *         data.extend([sfloat(s[1]),0.0,1./sfloat(s[3])]) #alpha, beta-0, beta-1
 *         data.extend([0.0,0.0,sfloat(s[1]),0.0,0.0,0.0,0.0,0.0,azm])    #beta-q, sig-0, sig-1, sig-2, sig-q, X, Y, Z
 *
 * with `s` the first row (`PRCF 1`): alpha and sig-1 are both its second value
 * (alp-1), and beta-1 is ONE OVER its fourth (switch); beta-0 and sig-2 are 0.
 * The page follows this reading exactly (the owner's decision, 2026-12-12) and
 * shows GSAS-II's warning with it. Under a `PRCF1` header GSAS-II takes no
 * profile term from function 2, and neither does the page.
 */
const GSAS2_PRM_F2_OLDER_TERMS: Readonly<Partial<Record<PrmTofTerm, readonly [1 | 2, number]>>> = { alpha: [1, 1], beta1: [1, 3], sig1: [1, 1] };

/** GSAS-II's warning for function 2 under the older header, in its own words (its two lines joined by a semicolon). */
export const GSAS2_FUNCTION_2_WARNING = "gsas profile function #2 does not give valid GSAS-II diffractometer/profile coefficients; you should request GSAS-II instparm file from Instrument responsible";

const PRM_TERM_KEY: Readonly<Record<PrmTofTerm, string>> = { alpha: "alpha", beta0: "beta-0", beta1: "beta-1", sig1: "sig-1", sig2: "sig-2" };

/**
 * The terms GSAS-II takes from a classic GSAS TOF `.prm` of this function
 * (sign ignored): GSAS-II's key, and the GSAS name of the coefficient it is,
 * in GSAS-II's order. Empty for a function it takes none from.
 */
export function gsasPrmTermsTaken(fn: number): readonly { readonly key: string; readonly name: string }[] {
  const map = GSAS2_PRM_TOF_TERMS[Math.abs(fn)];
  if (!map) return [];
  return (Object.entries(map) as [PrmTofTerm, readonly [1 | 2, number]][]).map(([term, [row, place]]) => ({ key: PRM_TERM_KEY[term], name: gsasCoefficientName(Math.abs(fn), (row - 1) * 4 + place, 0) }));
}

/** The GSAS coefficient names that are instrument terms of the peak's width or shape (the others are the sample's). */
export const GSAS_PRM_INSTRUMENT_NAMES: ReadonlySet<string> = new Set(["alp-0", "alp-1", "alp", "bet-0", "bet-1", "beta", "switch", "sig-0", "sig-1", "sig-2", "gam-0", "gam-1", "gam-2", "difc", "difa", "zero"]);

/** GSAS-II's flight path from the source to the sample when a file has no FPATH1 record. */
const GSAS2_DEFAULT_PRIMARY_PATH = 20;

/**
 * One bank of a classic GSAS time-of-flight `.prm`, read as GSAS-II reads it
 * (`GSASIIfiles.SetPowderInstParms`):
 *   ICONS   difC difA Zero (µs, Å; no difB in this record)
 *   BNKPAR  the bank's distance and 2θ: fltPath = FPATH1 + distance (FPATH1
 *           absent: 20 m, GSAS-II's), 2-theta
 *   DETAZM  the azimuth
 *   PRCF1 / PRCF11, PRCF12 (or the older PRCF / PRCF 1, PRCF 2): the first
 *           profile set, its function number and coefficients, mapped by
 *           GSAS2_PRM_TOF_TERMS; a negative number is the same function with
 *           a tabulated profile (PAB records)
 * The profile's terms are evaluated with GSAS-II's function (profileProgram
 * "gsas"), as for a GSAS-II `.instprm`. The coefficients GSAS-II does not take
 * are kept, by name, as read and not used; so are the other profile sets, the
 * table and an incident-spectrum function. GSAS-II reads no bank that lacks
 * BNKPAR; this reader reads it without the angle and the flight path.
 *
 * Every value is read as a plain number or refused (prmTokenFault); none is
 * taken as 0, and nothing that is not a finite number is passed on.
 *  - ICONS that does not give difC, difA and Zero: the bank is not read
 *    (UnreadInstrumentBank), since nothing places its peaks.
 *  - A profile set GSAS-II could not take its terms from (a row that is
 *    missing or stops short of a term, a term or the function number that is
 *    not a number, rows without their header): no profile is assembled from
 *    part of one. The bank is its calibration alone, the page's own profile
 *    applies, and `gsasProfileNotRead` says which record and why.
 *  - Any other value that is not a number (a coefficient GSAS-II does not
 *    take, BNKPAR, FPATH1, DETAZM, ITYP): left out, and named in `gsasNotRead`.
 */
function parseGsasPrmTofBank(records: ReadonlyMap<string, string>, n: number): InstrumentBank | UnreadInstrumentBank {
  // The bank's records by name (the six characters after the bank number), whichever way the number is written;
  // of a record given twice the last stands, as in GSAS-II's dict.
  const own = new Map<string, string>();
  for (const [key, value] of records) if (prmBankOf(key) === n) own.set(key.slice(6, 12), value);
  const get = (name: string): string | undefined => own.get(name);
  const icons = prmCalibration(get(" ICONS"));
  if ("fault" in icons) return { bank: n, record: "ICONS", reason: icons.fault };
  const notRead: string[] = [];
  /** A value that is not part of the calibration or the profile: the number, or undefined with the reason noted. */
  const optional = (record: string, name: string, token: string | undefined, missing: string): number | undefined => {
    if (token === undefined) {
      notRead.push(`${record} ${missing}`);
      return undefined;
    }
    const v = prmValue(record, name, token);
    if ("fault" in v) notRead.push(v.fault);
    return "fault" in v ? undefined : v.value;
  };

  // The first profile set: GSAS-II looks for the older header first.
  const older = get("PRCF  ") !== undefined;
  const headName = older ? "PRCF" : "PRCF1";
  const rowName = (c: number): string => (older ? `PRCF ${c}` : `PRCF1${c}`);
  const headText = older ? get("PRCF  ") : get("PRCF1 ");
  const rows: string[][] = [];
  for (let c = 1; c <= 9; c++) {
    const row = get(rowName(c));
    if (row === undefined) break;
    rows.push(prmTokens(row));
  }
  let profileFault: string | undefined;
  let fn: number | undefined;
  if (headText !== undefined) {
    const token = prmTokens(headText)[0];
    if (token === undefined) profileFault = `${headName} has no function number`;
    else if (!/^[+-]?\d+$/.test(token)) profileFault = `${headName} function number "${token}" is not a whole number`;
    else fn = parseInt(token, 10);
  } else if (rows.length > 0) {
    profileFault = `${rowName(1)} has no header record ${headName} before it, which gives the profile function`;
  }
  // Function 2 gives terms only under the older header (GSAS2_PRM_F2_OLDER_TERMS).
  const f2Older = fn !== undefined && Math.abs(fn) === 2 && older;
  const map = fn === undefined ? undefined : f2Older ? GSAS2_PRM_F2_OLDER_TERMS : GSAS2_PRM_TOF_TERMS[Math.abs(fn)];
  const count = rows.reduce((sum, r) => sum + r.length, 0);
  /** The GSAS name of the coefficient at a place of a row: four to a row. */
  const nameAt = (row: number, place: number): string => gsasCoefficientName(Math.abs(fn ?? 0), (row - 1) * 4 + place, count);
  const terms: Partial<Record<PrmTofTerm, number>> = {};
  const taken = new Set<string>();
  if (map && fn !== undefined) {
    for (const [term, [row, place]] of Object.entries(map) as [PrmTofTerm, readonly [1 | 2, number]][]) {
      const tokens = rows[row - 1];
      if (tokens === undefined) profileFault = `${rowName(row)} is missing: GSAS function ${Math.abs(fn)} takes ${nameAt(row, place)} from it`;
      else if (tokens[place] === undefined) profileFault = `${rowName(row)} has ${plural(tokens.length, "value")}, and GSAS function ${Math.abs(fn)} takes ${nameAt(row, place)} from the ${ordinal(place + 1)}`;
      else {
        const v = prmValue(rowName(row), nameAt(row, place), tokens[place]!);
        if ("fault" in v) profileFault = v.fault;
        else terms[term] = v.value;
      }
      if (profileFault !== undefined) break;
      taken.add(`${row}:${place}`);
    }
  }
  // Function 2's beta-1 is one over the value read (switch): a value the reader forms, checked like one it reads.
  if (f2Older && profileFault === undefined && terms.beta1 !== undefined) {
    const inverse = 1 / terms.beta1;
    // beta-0 is GSAS-II's own 0.0 in this reading (not a value of the file): the decay is beta-1/d⁴ alone.
    if (Number.isFinite(inverse)) { terms.beta1 = inverse; terms.beta0 = 0; }
    else profileFault = `${rowName(1)} ${nameAt(1, 3)} is ${rows[0]![3]}, and GSAS function 2's beta-1 is taken as 1 over it, which is not a finite number`;
  }
  const profile = map !== undefined && profileFault === undefined;
  // What the profile does not take, by name; a value that is not a number is named in notRead instead.
  const unused: { name: string; value: number }[] = [];
  if (fn !== undefined) {
    rows.forEach((tokens, r) => tokens.forEach((token, place) => {
      if (profile && taken.has(`${r + 1}:${place}`)) return;
      const v = prmValue(rowName(r + 1), nameAt(r + 1, place), token);
      // The value that stopped the profile is already its reason.
      if ("fault" in v) { if (v.fault !== profileFault) notRead.push(v.fault); } else unused.push({ name: nameAt(r + 1, place), value: v.value });
    }));
  }

  // The geometry: read, kept, not used in the calculation.
  const bnkpar = get("BNKPAR") !== undefined ? prmTokens(get("BNKPAR")) : undefined;
  if (bnkpar !== undefined && bnkpar.length < 2) notRead.push(`BNKPAR has ${plural(bnkpar.length, "value")} where the bank's distance and 2θ are expected`);
  const distance = bnkpar !== undefined && bnkpar.length >= 2 ? optional("BNKPAR", "distance", bnkpar[0], "") : undefined;
  const twoTheta = bnkpar !== undefined && bnkpar.length >= 2 ? optional("BNKPAR", "2θ", bnkpar[1], "") : undefined;
  const fpath = records.get("INS   FPATH1");
  const primary = fpath !== undefined ? optional("FPATH1", "", prmTokens(fpath)[0], "has no value") : GSAS2_DEFAULT_PRIMARY_PATH;
  // A value this reader forms from the file's is checked like one it reads: two finite numbers can add up to one that is not.
  let flightPath = distance !== undefined && primary !== undefined ? primary + distance : undefined;
  if (flightPath !== undefined && !Number.isFinite(flightPath)) {
    notRead.push(`BNKPAR distance ${bnkpar![0]} and ${fpath !== undefined ? `FPATH1 ${prmTokens(fpath)[0]}` : `the ${GSAS2_DEFAULT_PRIMARY_PATH} m taken without FPATH1`} add up to a flight path that is not a finite number`);
    flightPath = undefined;
  }
  const azimuth = get("DETAZM") !== undefined ? optional("DETAZM", "", prmTokens(get("DETAZM"))[0], "has no value") : undefined;
  const ityp = get("I ITYP") !== undefined ? optional("I ITYP", "", prmTokens(get("I ITYP"))[0], "has no value") : undefined;
  let otherSets = 0;
  for (let s = 2; s <= 9; s++) if (get(`PRCF${s} `) !== undefined) otherSets++;
  const parameters: Extract<InstrumentParameters, { kind: "tof" }> = {
    kind: "tof",
    ...icons.calibration,
    ...(profile ? { ...terms, profileProgram: "gsas" as const } : {}),
  };
  const htype = records.get("INS   HTYPE ")?.trim().slice(0, 3).toUpperCase();
  const texts = new Map<string, string>();
  for (const [key, value] of records) {
    const global = key.slice(4, 6) === "  ";
    if (global || prmBankOf(key) === n) texts.set(key.slice(6).trim(), value.trim());
  }
  return {
    bank: n,
    parameters,
    ...(htype ? { type: htype } : {}),
    format: "prm",
    extras: {
      ...(twoTheta !== undefined ? { twoTheta } : {}),
      ...(flightPath !== undefined ? { flightPath } : {}),
      ...(azimuth !== undefined ? { azimuth } : {}),
      ...(fn !== undefined ? { gsasFunction: fn } : {}),
      ...(unused.length > 0 ? { gsasUnused: unused } : {}),
      ...(fn !== undefined && fn < 0 ? { pdabc: true as const } : {}),
      ...(ityp === 1 || ityp === 2 || ityp === 4 ? { incidentSpectrum: ityp } : {}),
      ...(otherSets > 0 ? { otherProfileSets: otherSets } : {}),
      ...(profile && f2Older ? { gsasWarning: GSAS2_FUNCTION_2_WARNING } : {}),
      ...(profileFault !== undefined ? { gsasProfileNotRead: profileFault } : {}),
      ...(notRead.length > 0 ? { gsasNotRead: notRead } : {}),
    },
    texts,
  };
}

/**
 * A classic GSAS `.prm`/`.inst` constant-wavelength file, or null for a
 * time-of-flight one. `HTYPE`'s 2nd/3rd letters
 * give the radiation (N/X) and CW-vs-TOF (C/T); `ICONS` carries the wavelength +
 * zero (CW) or difC/difA/Zero (TOF). For CW the Gaussian profile terms GU,GV,GW —
 * the first three coefficients of the first `PRCF` row, already in GSAS
 * centidegrees² (this app's convention, so no scaling) — seed the Caglioti U,V,W.
 * GSAS's CW zero is in centidegrees; this app's CW zero is in degrees (÷100).
 */
function parseGsasPrmCw(text: string): InstrumentParameters | null {
  const lines = text.split(/\r?\n/);
  // Text after a named field on its `INS …` record (fixed columns, so slice by
  // the keyword rather than tokenising the bank/flag columns before it).
  const after = (name: string): string | undefined => {
    for (const l of lines) {
      if (!/^INS\b/.test(l)) continue;
      const i = l.indexOf(name);
      if (i >= 0) return l.slice(i + name.length);
    }
    return undefined;
  };
  const nums = (s: string | undefined): number[] =>
    s ? s.trim().split(/\s+/).map(Number).filter(Number.isFinite) : [];

  const htype = after("HTYPE")?.trim().split(/\s+/)[0]?.toUpperCase();
  // ICONS is fixed 10-column: for CW  lam1 lam2 zero [trans] POLA IPOLA …; for
  // TOF  difC difA Zero. Read the leading values by whitespace (robust to spacing)
  // but the polarization by fixed column — field 4 (transmission) is often blank,
  // so only the column position reliably locates POLA.
  const iconsRaw = after("ICONS") ?? "";
  const icons = nums(iconsRaw);
  const iconsCol = (n: number): number | undefined => {
    const f = iconsRaw.slice(n * 10, n * 10 + 10).trim();
    if (f === "") return undefined;
    const v = Number(f);
    return Number.isFinite(v) ? v : undefined;
  };
  const radiationKind: "neutron" | "xray" | undefined =
    htype?.[1] === "X" ? "xray" : htype?.[1] === "N" ? "neutron" : undefined;
  // CW-vs-TOF from HTYPE's 3rd letter; fall back to the ICONS magnitude (difC is
  // in the hundreds–thousands, a wavelength is < ~10 Å).
  const isTof = htype ? htype[2] === "T" : icons.length > 0 && (icons[0] ?? 0) > 50;

  if (isTof) return null;

  const lam1 = icons[0];
  if (lam1 === undefined || lam1 <= 0) throw new Error("GSAS .prm: CW ICONS record has no wavelength");
  // A lab tube's Kα₂: λ₂ in field 2 and the Kα₂/Kα₁ ratio in columns 55–65
  // (where GSAS-II reads it). A blank ratio is the usual 0.5.
  const lam2 = iconsCol(1);
  const kRatioField = iconsRaw.slice(55, 65).trim();
  const kRatio = kRatioField === "" ? 0.5 : Number(kRatioField);
  const zeroCentideg = icons[2];
  // First PRCF coefficient row (e.g. `PRCF11`): GU GV GW (GP) for CW profile
  // functions 1–4 — the first three are the Gaussian Caglioti terms.
  // PRCF row 1 (`PRCF11`): GU GV GW (GP) — the Gaussian Caglioti terms. PRCF row 2
  // (`PRCF12`): LX LY (S/L H/L) — the Lorentzian broadening (GSAS X, Y; unlike the
  // Gaussian σ² these are already FWHM coefficients, so no 8 ln2 factor). The
  // Lorentzian is the instrument's *calibrated* resolution — seeding it (rather
  // than an arbitrary X=1) is what lets sharp synchrotron peaks fit.
  const prcfRow1 = lines.find((l) => /PRCF11\b/.test(l));
  const uvw = prcfRow1 ? nums(prcfRow1.slice(prcfRow1.search(/PRCF11/) + "PRCF11".length)) : [];
  const prcfRow2 = lines.find((l) => /PRCF12\b/.test(l));
  const lxy = prcfRow2 ? nums(prcfRow2.slice(prcfRow2.search(/PRCF12/) + "PRCF12".length)) : [];
  // The profile type (`PRCF1  3  19 …`): types 3 and 4 put the FCJ asymmetry
  // S/L and H/L after LX, LY on PRCF12 (11-BM: 0.0011 each).
  const prcfHead = lines.find((l) => /PRCF1\s/.test(l));
  const prcfType = prcfHead ? nums(prcfHead.slice(prcfHead.search(/PRCF1\s/) + "PRCF1".length))[0] : undefined;
  const asym = (prcfType === 3 || prcfType === 4) && lxy.length >= 4 && (lxy[2]! > 0 || lxy[3]! > 0) ? { sl: lxy[2]!, hl: lxy[3]! } : undefined;
  // POLA (fixed-column field 5) is the X-ray polarization fraction for the Lp
  // correction; ~0.99 for a synchrotron like 11-BM, 0.5 for an unpolarized tube.
  const pola = iconsCol(4);
  return {
    kind: "constantWavelength",
    ...(radiationKind !== undefined ? { radiationKind } : {}),
    wavelength: lam1,
    ...(zeroCentideg ? { zero: zeroCentideg / 100 } : {}),
    ...(uvw.length >= 3 ? {
      u: uvw[0]! * GSAS_SIG2_TO_FWHM2,
      v: uvw[1]! * GSAS_SIG2_TO_FWHM2,
      w: uvw[2]! * GSAS_SIG2_TO_FWHM2,
    } : {}),
    ...(lxy.length >= 2 ? { x: lxy[0]!, y: lxy[1]! } : {}),
    ...(asym ? { asymmetry: asym } : {}),
    ...(radiationKind === "xray" && pola !== undefined && pola > 0 && pola <= 1 ? { polarization: pola } : {}),
    ...kAlpha2Of(radiationKind, lam1, lam2, kRatio),
  };
}

/** The Kα₂ field of an X-ray instrument: present when λ₂ is a second line
 *  (FullProf writes λ₂ = λ₁ for a monochromator) with a positive ratio. */
function kAlpha2Of(radiationKind: "xray" | "neutron" | undefined, lam1: number, lam2: number | undefined, ratio: number | undefined): { kAlpha2?: { wavelength: number; ratio: number } } {
  if (radiationKind !== "xray" || lam2 === undefined || !(lam2 > 0) || ratio === undefined || !(ratio > 0)) return {};
  if (Math.abs(lam2 - lam1) <= 1e-6 * lam1) return {};
  return { kAlpha2: { wavelength: lam2, ratio } };
}

/** The number a value starts with (`6106.25`, `-5.3e2`, `.5`), or NaN. GSAS-II reads the whole value with Python's float(). */
function leadingNumber(value: string): number {
  const m = value.match(/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/);
  return m ? Number(m[0]) : NaN;
}

/** One block of `key:value` lines: a bank of a GSAS-II `.instprm`, or a whole file that has no bank header. */
interface KeyValueBlock {
  /** The number on the `#Bank N:` header; null for lines under no bank header. */
  readonly bank: number | null;
  /** Each value as the file writes it, by the file's own key. */
  readonly texts: Map<string, string>;
  /** The numeric values, by lower-cased key. */
  readonly values: Map<string, number>;
  /** Keys whose value spans several lines between triple quotes (GSAS-II `pdabc`). */
  readonly multiline: string[];
}

/**
 * The bank number of a `#Bank N: …` header line, by GSAS-II's own rule
 * (`GSASIIfiles.ReadInstprm`): a line that starts with `#` and contains `Bank`
 * is a bank header, and its number is the second blank-separated word of the
 * text before the first colon. Whatever follows the colon is ignored. A `#`
 * line that names no integer there is null (a comment here; GSAS-II stops with
 * an error on one that contains `Bank`).
 */
function bankHeaderNumber(line: string): number | null {
  if (!line.startsWith("#") || !line.includes("Bank")) return null;
  const word = line.split(":")[0]!.trim().split(/\s+/)[1];
  return word !== undefined && /^[+-]?\d+$/.test(word) ? parseInt(word, 10) : null;
}

/**
 * Read `key:value` text as GSAS-II reads an `.instprm`: `#Bank N:` headers
 * start a bank's block; a line may join several pairs with `;`; line ends may
 * be CRLF; keys come in any order (the last value of a repeated key wins, as
 * in GSAS-II's dict); a value between triple quotes runs over several lines.
 * More lenient than GSAS-II in three ways, for hand-written files: `key value`
 * and `key=value` are accepted, a number may be followed by other text, and a
 * comment line is skipped wherever it stands (GSAS-II stops reading a block at
 * a `#` line after the first value, and fails on two comment lines in a row).
 * Of two blocks with the same bank number the first is kept, as in GSAS-II.
 */
function readBlocks(text: string): KeyValueBlock[] {
  const blocks: KeyValueBlock[] = [];
  const open = (bank: number | null): KeyValueBlock => {
    const block: KeyValueBlock = { bank, texts: new Map(), values: new Map(), multiline: [] };
    blocks.push(block);
    return block;
  };
  let block: KeyValueBlock | null = null;
  const lines = text.split(/\r\n|\r|\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (line === "") continue;
    if (line.startsWith("#")) {
      const bank = bankHeaderNumber(line);
      if (bank !== null) block = open(bank);
      continue;
    }
    block ??= open(null);
    // A multi-line value (`pdabc:"""` … `"""`): its lines are not key:value pairs.
    const delim = line.includes('"""') ? '"""' : line.includes("'''") ? "'''" : null;
    if (delim) {
      const key = line.split(":")[0]!.trim();
      if (key) block.multiline.push(key);
      while (++i < lines.length && !lines[i]!.includes(delim)) { /* skip the value's lines */ }
      continue;
    }
    for (const part of line.split(";")) {
      // Keys may carry a dot, slash, hyphen or parentheses (GSAS-II `Polariz.`,
      // `SH/L`, `beta-0`, `sig-1`, `I(L2)/I(L1)`).
      const m = part.trim().match(/^([A-Za-z0-9_./()-]+)\s*(?:[:=]|\s)\s*(\S.*)$/);
      if (!m) continue;
      const value = m[2]!.trim();
      block.texts.set(m[1]!, value);
      const number = leadingNumber(value);
      if (!Number.isNaN(number)) block.values.set(m[1]!.toLowerCase(), number);
    }
  }
  const seen = new Set<number | null>();
  return blocks.filter((b) => b.texts.size > 0 && !seen.has(b.bank) && !!seen.add(b.bank));
}

/** GSAS-II's histogram type of a block (`Type:PNT`), upper-cased. */
function gsasType(block: KeyValueBlock): string | undefined {
  for (const [key, value] of block.texts) if (key.toLowerCase() === "type") return value.match(/^[A-Za-z0-9]+/)?.[0]?.toUpperCase();
  return undefined;
}

/**
 * What an instrument file holds for one bank that the app reads but does not
 * use in the calculated pattern: kept so that nothing in the file is lost on
 * read, and so the page can say what it leaves out. Raw values, in the file's
 * own units.
 */
export interface InstrumentFileExtras {
  /** The bank's scattering angle 2θ (degrees), GSAS-II `2-theta` of a TOF bank. */
  readonly twoTheta?: number;
  /** Total flight path (m), GSAS-II `fltPath`. */
  readonly flightPath?: number;
  /** GSAS-II `Azimuth` (degrees). */
  readonly azimuth?: number;
  /**
   * Lorentzian terms the profile has no place for. A TOF bank's `X`, `Y`, `Z`
   * (GSAS-II: γ = X·d + Y·d² + Z, µs): this app's TOF peak has no Lorentzian.
   * A constant-wavelength file's `Z` (centidegrees); its X and Y are used and
   * are on the parameters.
   */
  readonly lorentzX?: number;
  readonly lorentzY?: number;
  readonly lorentzZ?: number;
  /** The file carries a tabulated TOF profile (GSAS-II `pdabc`), which is not read. */
  readonly pdabc?: true;
  /** A FullProf `.irf`: its TOFRG line (TOF min, step, max, µs). */
  readonly tofRange?: readonly [number, number, number];
  /** A FullProf `.irf`: the profile function number it was made for (NPROF). */
  readonly nprof?: number;
  /** A FullProf `.irf` whose ALFBE line is four zeros: no decay rates given. */
  readonly zeroDecay?: true;
  /** A FullProf `.irf` with a tabulated profile (LIST_SIG_GAM_ALF_BET…), which is not read. */
  readonly profileTable?: true;
  /** A FullProf NPROF 10 file's thermal-branch line, which the app has no place for. */
  readonly thermal?: string;
  /** A FullProf `.irf`: how its calibration line was read (keyword, order, why). */
  readonly reading?: string;
  /** A classic GSAS `.prm` (TOF): the number of the bank's first profile set's function (PRCF1); negative: tabulated. */
  readonly gsasFunction?: number;
  /** A classic GSAS `.prm` (TOF): that set's coefficients the profile does not take, by the GSAS manual's names, in file order. */
  readonly gsasUnused?: readonly { readonly name: string; readonly value: number }[];
  /** A classic GSAS `.prm` (TOF): the incident-spectrum function (ITYP 1, 2 or 4), which GSAS-II divides the data by on import; not applied here. */
  readonly incidentSpectrum?: number;
  /** A classic GSAS `.prm` (TOF): how many profile sets follow the first (PRCF2 …); not read. */
  readonly otherProfileSets?: number;
  /**
   * A classic GSAS `.prm` (TOF): GSAS-II's own warning on the profile it
   * reads from this bank (function 2 under the older `PRCF` header: the terms
   * are read as GSAS-II reads them, and GSAS-II says they are not valid
   * profile coefficients). In GSAS-II's words.
   */
  readonly gsasWarning?: string;
  /**
   * A classic GSAS `.prm` (TOF): why the bank's first profile set gave no
   * profile, as a phrase that starts with the record (`PRCF11 has 2 values,
   * and GSAS function 3 takes bet-1 from the 3rd`). The bank is its calibration
   * alone; no profile is assembled from part of a set.
   */
  readonly gsasProfileNotRead?: string;
  /**
   * A classic GSAS `.prm` (TOF): the bank's other values that are not numbers
   * and are left out (a coefficient the profile does not take, BNKPAR, FPATH1,
   * DETAZM, ITYP), each as a phrase that starts with its record.
   */
  readonly gsasNotRead?: readonly string[];
}

/** A bank of a classic GSAS TOF `.prm` that could not be read: its ICONS record gives no calibration. */
export interface UnreadInstrumentBank {
  /** The bank's number, from its `INS bb` records. */
  readonly bank: number;
  /** The record that could not be read. */
  readonly record: string;
  /** Why, as a phrase that starts with the record (`ICONS difC "2D+4" has a Fortran D exponent, which is not read (write 2E+4)`). */
  readonly reason: string;
}

/** One bank of an instrument file. */
export interface InstrumentBank {
  /**
   * The bank number: the `#Bank N:` header's, else the file's own `Bank`
   * value; a classic GSAS TOF `.prm`'s, from its `INS bb` records; else null
   * (a file that names none; also a constant-wavelength `.prm`, and an `.irf`
   * unless its comments number every bank).
   */
  readonly bank: number | null;
  /** The instrument as the app uses it. */
  readonly parameters: InstrumentParameters;
  /** The file's format: a GSAS-II `.instprm`, a FullProf `.irf`, a classic GSAS `.prm`. */
  readonly format: "instprm" | "irf" | "prm";
  /** GSAS-II's histogram type (`PNT`, `PXC`, …), when the file gives one. */
  readonly type?: string;
  /** Values read and kept, not used in the calculation. */
  readonly extras: InstrumentFileExtras;
  /** Every `key:value` of the bank as the file writes it (a GSAS-II `.instprm`); a classic GSAS TOF `.prm`'s records of the bank and of the whole file, by record name (`ICONS`, `PRCF11`, `HTYPE`, …). */
  readonly texts: ReadonlyMap<string, string>;
}

/** An instrument file as read: every bank it holds, in file order. */
export interface InstrumentFile {
  readonly banks: readonly InstrumentBank[];
  /**
   * The banks the file has that could not be read (a classic GSAS TOF `.prm`
   * with an ICONS record that gives no calibration), each with the reason;
   * absent when every bank was read. They are not among `banks`: nothing
   * offers or applies them.
   */
  readonly unread?: readonly UnreadInstrumentBank[];
}

/**
 * Every bank of an instrument file. A GSAS-II `.instprm` written by "Save all
 * profile" holds one block per bank; any other file is one bank.
 */
export function parseInstrumentFile(text: string): InstrumentFile {
  const named = (inst: InstrumentParameters): InstrumentParameters => withRecognizedName(text, inst);
  if (looksLikeFullProfIrf(text)) {
    const tof = parseFullProfTofBanks(text);
    if (tof.length > 0) return { banks: tof.map((b) => ({ ...b, parameters: named(b.parameters) })) };
    return { banks: [{ bank: null, parameters: named(parseFullProfIrf(text)), format: "irf", extras: {}, texts: new Map() }] };
  }
  if (looksLikeGsasPrm(text)) {
    const { banks, unread } = parseGsasPrmBanks(text);
    return { banks: banks.map((b) => ({ ...b, parameters: named(b.parameters) })), ...(unread.length > 0 ? { unread } : {}) };
  }
  const banks: InstrumentBank[] = [];
  for (const block of readBlocks(text)) {
    const parameters = blockParameters(block);
    if (!parameters) continue;
    const type = gsasType(block);
    banks.push({
      bank: block.bank ?? integerOrNull(block.values.get("bank")),
      parameters: named(parameters),
      ...(type !== undefined ? { type } : {}),
      format: "instprm",
      extras: blockExtras(block, parameters.kind),
      texts: block.texts,
    });
  }
  if (banks.length === 0) throw new Error("Instrument file has neither difC (TOF) nor a wavelength (CW)");
  return { banks };
}

function integerOrNull(v: number | undefined): number | null {
  return v !== undefined && Number.isInteger(v) ? v : null;
}

/**
 * The bank a multi-bank file opens on, as in GSAS-II: the bank with the data's
 * own bank number when the data carry one and the file has it, else the file's
 * lowest-numbered bank (`sorted(banklist)[0]` in `ReadInstprm`).
 */
export function defaultInstrumentBank(file: InstrumentFile, dataBank?: number | null): InstrumentBank {
  const match = dataBank !== undefined && dataBank !== null ? file.banks.find((b) => b.bank === dataBank) : undefined;
  if (match) return match;
  const numbered = file.banks.filter((b) => b.bank !== null).sort((a, b) => a.bank! - b.bank!);
  return numbered[0] ?? file.banks[0]!;
}

/** "Bank 2 of the instrument file was not read: ICONS …": one bank that could not be read, as a sentence without its full stop. */
export function unreadBankSentence(u: UnreadInstrumentBank): string {
  return `Bank ${u.bank} of the instrument file was not read: ${u.reason}`;
}

/** The bank with this number, or undefined. */
export function instrumentBank(file: InstrumentFile, bank: number | null): InstrumentBank | undefined {
  return file.banks.find((b) => b.bank === bank);
}

/**
 * One instrument from a file. Of a multi-bank GSAS-II `.instprm` this is the
 * bank asked for (an error when the file has no such bank), else the file's
 * lowest-numbered bank, GSAS-II's default.
 */
export function parseInstrumentParameters(text: string, bank?: number): InstrumentParameters {
  const file = parseInstrumentFile(text);
  if (bank === undefined) return defaultInstrumentBank(file).parameters;
  const chosen = instrumentBank(file, bank);
  const unread = file.unread?.find((u) => u.bank === bank);
  if (!chosen && unread) throw new Error(unreadBankSentence(unread));
  if (!chosen) throw new Error(`Bank ${bank} not found in the instrument file (it has ${file.banks.map((b) => (b.bank === null ? "one unnumbered bank" : `bank ${b.bank}`)).join(", ")})`);
  return chosen.parameters;
}

/** Attach the beamline name + facility label if the header names a known instrument. */
function withRecognizedName(text: string, inst: InstrumentParameters): InstrumentParameters {
  const known = recognizeInstrument(text);
  if (!known) return inst;
  return { ...inst, name: known.name, facility: facilityLabel(known) };
}

function blockExtras(block: KeyValueBlock, kind: InstrumentParameters["kind"]): InstrumentFileExtras {
  const v = block.values;
  type NumericExtra = "twoTheta" | "flightPath" | "azimuth" | "lorentzX" | "lorentzY" | "lorentzZ";
  const has = (key: string, as: NumericExtra): Partial<Record<NumericExtra, number>> => (v.get(key) !== undefined ? { [as]: v.get(key)! } : {});
  return {
    ...(kind === "tof" ? { ...has("2-theta", "twoTheta"), ...has("fltpath", "flightPath"), ...has("x", "lorentzX"), ...has("y", "lorentzY") } : {}),
    ...has("azimuth", "azimuth"),
    ...has("z", "lorentzZ"),
    ...(block.multiline.some((k) => k.toLowerCase() === "pdabc") ? { pdabc: true as const } : {}),
  };
}

/** A block's instrument, or null when it has neither difC (TOF) nor a wavelength (CW). */
function blockParameters(block: KeyValueBlock): InstrumentParameters | null {
  const v = block.values;
  const type = gsasType(block);
  const difC = v.get("difc");
  if (difC !== undefined) {
    const params: Extract<InstrumentParameters, { kind: "tof" }> = {
      kind: "tof",
      difC,
      ...(v.get("difa") !== undefined ? { difA: v.get("difa")! } : {}),
      ...(v.get("difb") !== undefined ? { difB: v.get("difb")! } : {}),
      ...(v.get("zero") !== undefined ? { zero: v.get("zero")! } : {}),
      // Back-to-back-exponential shape calibration (GSAS-II .instprm keys).
      ...(v.get("alpha") !== undefined ? { alpha: v.get("alpha")! } : {}),
      ...(v.get("beta-0") !== undefined ? { beta0: v.get("beta-0")! } : {}),
      ...(v.get("beta-1") !== undefined ? { beta1: v.get("beta-1")! } : {}),
      ...(v.get("beta-q") !== undefined ? { betaQ: v.get("beta-q")! } : {}),
      ...(v.get("sig-0") !== undefined ? { sig0: v.get("sig-0")! } : {}),
      ...(v.get("sig-1") !== undefined ? { sig1: v.get("sig-1")! } : {}),
      ...(v.get("sig-2") !== undefined ? { sig2: v.get("sig-2")! } : {}),
      // GSAS-II sig-q is the σ² term LINEAR in d (GSASIImath.getTOFsig), as is MATERIA's sigQ.
      ...(v.get("sig-q") !== undefined ? { sigQ: v.get("sig-q")! } : {}),
      // GSAS-II's Lorentzian FWHM of a TOF bank: γ = X·d + Y·d² + Z (GSASIImath.getTOFgamma).
      ...(v.get("x") !== undefined ? { gamX: v.get("x")! } : {}),
      ...(v.get("y") !== undefined ? { gamY: v.get("y")! } : {}),
      ...(v.get("z") !== undefined ? { gamZ: v.get("z")! } : {}),
      profileProgram: "gsas",
    };
    return params;
  }
  const lam = v.get("lam") ?? v.get("lam1") ?? v.get("wavelength") ?? v.get("lambda");
  if (lam !== undefined) {
    const radiationKind = type?.includes("X") ? "xray" : type?.includes("N") ? "neutron" : undefined;
    return {
      kind: "constantWavelength",
      ...(radiationKind !== undefined ? { radiationKind } : {}),
      wavelength: lam,
      ...(v.get("zero") !== undefined ? { zero: v.get("zero")! } : {}),
      ...(v.get("u") !== undefined ? { u: v.get("u")! * GSAS_SIG2_TO_FWHM2 } : {}),
      ...(v.get("v") !== undefined ? { v: v.get("v")! * GSAS_SIG2_TO_FWHM2 } : {}),
      ...(v.get("w") !== undefined ? { w: v.get("w")! * GSAS_SIG2_TO_FWHM2 } : {}),
      // Lorentzian X, Y are already FWHM coefficients (no 8 ln2), the instrument's
      // calibrated size/strain broadening — seed them so sharp peaks fit on load.
      ...(v.get("x") !== undefined ? { x: v.get("x")! } : {}),
      ...(v.get("y") !== undefined ? { y: v.get("y")! } : {}),
      // GSAS-II refines one SH/L = (S + H)/L, S and H taken equal.
      ...(v.get("sh/l")! > 0 ? { asymmetry: { sl: v.get("sh/l")! / 2, hl: v.get("sh/l")! / 2 } } : {}),
      ...(v.get("polariz.") !== undefined ? { polarization: v.get("polariz.")! } : {}),
      ...kAlpha2Of(radiationKind, lam, v.get("lam2"), v.get("i(l2)/i(l1)") ?? 0.5),
    };
  }
  return null;
}
