/**
 * Parser for instrument parameters, accepting the GSAS-II `.instprm` `key:value`
 * format (one block per bank, `;`-joined pairs, and lenient `key value` /
 * `key=value` variants), the classic GSAS `.prm` and the FullProf `.irf`
 * resolution format. Recognizes the TOF calibration (difC/difA/difB/Zero) and
 * constant-wavelength (Lam/wavelength + Caglioti U,V,W). Keys the app has no
 * use for are kept as text on the bank (`texts`), not dropped.
 *
 * Every number these readers take is a plain, finite one, read whole at its own
 * place, by the classic GSAS reader's rule (prmTokenFault): anything else is
 * refused and named with its reason, never cut short (`2D+4` is not 2),
 * replaced, or dropped with the values after it moved up. What that costs:
 *  - a value the calculation places the peaks or sets the intensities with
 *    (difC, difA, difB, Zero; the wavelengths and their ratio, the
 *    polarization): the bank is not read (`InstrumentFile.unread`), and a file
 *    with no readable bank is refused;
 *  - a profile term: no profile is assembled from the rest, the bank is its
 *    calibration alone (`gsasProfileNotRead`);
 *  - any other value taken: left out and named (`gsasNotRead`).
 */

import { LORENTZIAN_X_RANGE, LORENTZIAN_Y_RANGE, type InstrumentParameters } from "@/core/diffraction/instrument";
import { recognizeInstrument, facilityLabel } from "@/core/diffraction/instrumentRegistry";
import { kAlpha2Of, looksLikeFullProfIrf, looksLikeGsasPrm, prmPositiveValue, prmScaled, prmTokens, prmValue, readGsasPrmFile } from "@/core/diffraction/gsasPrm";
import { noBankRead, NotRead, readInstprmFile, type BankFault, type Read } from "@/core/diffraction/gsasInstprm";
import type { InstrumentBank, InstrumentFile, UnreadInstrumentBank } from "@/core/diffraction/instrumentFile";

// The classic GSAS `.prm` and GSAS-II `.instprm` readers and the file's types are in core (the export bundle reads the file again); importers take them from here as before.
export { isGsasPrm, gsasPrmTermsTaken, GSAS2_FUNCTION_2_WARNING, GSAS_PRM_INSTRUMENT_NAMES } from "@/core/diffraction/gsasPrm";
export type { InstrumentBank, InstrumentFile, InstrumentFileExtras, UnreadInstrumentBank } from "@/core/diffraction/instrumentFile";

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
/** FullProf's Lorentzian X, Y, Z (degrees) in the page's centidegrees. */
const FP_XYZ_DEG_TO_CENTIDEG = 100;
// GSAS_SIG2_TO_FWHM2 (σ² → FWHM², ≈ 5.545) is with the GSAS readers, core/diffraction/gsasPrm.ts.

/** The blank-separated values of a FullProf line, up to a comment on it (`!` or `#`). */
const irfTokens = (s: string): string[] => prmTokens(s.split(/[!#]/)[0]);

/** The values after a keyword at the start of one of these lines, or null when no line has it. */
function irfLine(lines: readonly string[], key: string, flags = ""): string[] | null {
  const at = new RegExp(`^${key}(?:\\s+(.*))?$`, flags);
  for (const l of lines) {
    const m = l.trim().match(at);
    if (m) return irfTokens(m[1] ?? "");
  }
  return null;
}

/** One value of a FullProf line, by the line's keyword and the value's name. */
const irfValue = (record: string, name: string, token: string | undefined): Read => (token === undefined ? { fault: `${record}${name ? ` ${name}` : ""} has no value` } : prmValue(record, name, token));

/** The keywords that open a line of a FullProf `.irf`, in any case. */
const IRF_KEYWORD = /^(?:JOBT|PROF|WAVE|GEOM|THRG|CTHM|ASYM|ZER|NPROF|TWOTH|TOFRG|SIGMA|GAMMA|ALFBE|Z?D2TO[FT]|LIST\w*|END)\b/i;
/** A word written as a number, right or wrong: digits with a sign, a point, a comma, an exponent, or FullProf's `*****` for one that did not fit. */
const NUMBER_LIKE = /^(?:[-+]?[\d.,]*\d[\d.,]*(?:[eEdD][-+]?\d+)?|\*+|[-+]?(?:nan|inf(?:inity)?))$/i;

/**
 * The U V W line of a constant-wavelength `.irf`, why none is taken, or null
 * when the file has nothing like one. The line has no keyword (`U V W X Y Z`,
 * one line for each wavelength), so nothing in the file says for certain which
 * it is. Taken is the first line of three or more numbers alone. Comments are
 * not read: FullProf ignores them.
 *
 * The title is the file's first line that is not a "!" comment (FullProf's
 * format; comment lines may stand above it), whatever it holds (a date,
 * numbers): never the row. Nor is any line above the first JOBT or WAVE line:
 * the row comes after them.
 *
 * It is not taken when another line may be the one as well, because then the
 * numbers may be another line's (the second wavelength's, a date's):
 *  - above it, a line with a value that cannot be read, mostly numbers and as
 *    long as this one (FullProf's six are enough);
 *  - where it has fewer than FullProf's six values, a line below it of numbers
 *    alone or as long as six.
 * `below`: a line of numbers alone below the row (the second wavelength's row).
 */
function irfWidthLine(lines: readonly string[]): { readonly row: readonly string[]; readonly below: boolean } | { readonly fault: string } | null {
  // A comment after the values ("0.25 -0.3 0.2 0 0 0  ! U V W X Y Z", as FullProf's manual writes the row) is not read: FullProf ignores it.
  // The title is not read at all, a comment sign in it or not; "!" lines above it are comments. No row above JOBT or WAVE.
  const title = lines.findIndex((l) => l.trim() !== "" && !l.trim().startsWith("!"));
  const head = lines.findIndex((l, i) => i > title && /^\s*(?:JOBT|WAVE)\b/i.test(l));
  const used = lines.slice(Math.max(title, head) + 1).map((l) => l.split(/[!#]/)[0]!.trim()).filter((l) => l !== "");
  const wordsOf = (l: string): string[] => l.split(/\s+/);
  /** A line that may be the one, whatever it holds: no keyword, `n` words or more, most of them written as numbers. */
  const maybe = (n: number) => (l: string): boolean => {
    const words = wordsOf(l);
    return words.length >= n && !IRF_KEYWORD.test(l) && 2 * words.filter((w) => NUMBER_LIKE.test(w)).length > words.length;
  };
  const numbers = (l: string): boolean => !/^[A-Za-z]/.test(l) && wordsOf(l).length >= 3 && wordsOf(l).every((w) => Number.isFinite(Number(w)));
  const at = used.findIndex(numbers);
  if (at < 0) {
    const near = used.find(maybe(6)) ?? used.find(maybe(2));
    return near === undefined ? null : { fault: `no line gives U, V and W in plain numbers alone (the nearest is "${near}")` };
  }
  const row = wordsOf(used[at]!);
  const other = used.slice(0, at).find(maybe(Math.min(row.length, 6))) ?? (row.length < 6 ? used.find((l, i) => i > at && (numbers(l) || maybe(6)(l))) : undefined);
  if (other !== undefined) return { fault: `U, V and W are not taken, because either of two lines may give them: "${used[at]!}" or "${other}"` };
  return { row, below: used.some((l, i) => i > at && numbers(l)) };
}

/** The file's line numbers (from 1) of the lines of three numbers or more alone above the first JOBT or WAVE line: the title or under it, never the row. */
function irfNumbersAboveHeader(lines: readonly string[]): number[] {
  const head = lines.findIndex((l) => /^\s*(?:JOBT|WAVE)\b/i.test(l));
  const out: number[] = [];
  for (let i = 0; i < (head < 0 ? 0 : head); i++) {
    const t = lines[i]!.split(/[!#]/)[0]!.trim();
    if (lines[i]!.trim().startsWith("!") || t === "") continue;
    const words = t.split(/\s+/);
    if (words.length >= 3 && words.every((w) => Number.isFinite(Number(w)))) out.push(i + 1);
  }
  return out;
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

const IRF_COLUMN: Readonly<Record<IrfColumn, string>> = { dtt1: "Dtt1", dtt2: "Dtt2", dtt1overd: "Dtt_1overD", zero: "Zero", xcross: "x-cross", width: "Width" };

const IRF_ORDER: Readonly<Record<string, Readonly<Record<number, readonly IrfColumn[]>>>> = {
  D2TOF: { 1: ["dtt1"], 2: ["dtt1", "dtt2"], 3: ["dtt1", "dtt2", "zero"], 4: ["dtt1", "dtt2", "dtt1overd", "zero"] },
  ZD2TOF: { 2: ["zero", "dtt1"], 3: ["zero", "dtt1", "dtt2"], 4: ["zero", "dtt1", "dtt2", "dtt1overd"] },
  D2TOT: { 2: ["dtt1", "dtt2"], 3: ["dtt1", "dtt2", "zero"], 4: ["dtt1", "dtt2", "xcross", "width"], 5: ["dtt1", "dtt2", "xcross", "width", "zero"] },
  ZD2TOT: { 3: ["zero", "dtt1", "dtt2"], 5: ["zero", "dtt1", "dtt2", "xcross", "width"] },
};

/** One calibration line of a bank: its values by column, or why it gives none. */
type IrfFound = { readonly values: readonly number[]; readonly columns: readonly IrfColumn[]; readonly byComment: boolean } | { readonly fault: string };

/** The calibration line at `i`, whose keyword is `key`: each value at its own column. */
function irfCalibrationLine(lines: readonly string[], i: number, key: string, text: string): IrfFound {
  const tokens = irfTokens(text);
  if (tokens.length === 0) return { fault: `${key} has no value` };
  // The comment line directly above, when it names every column.
  const above = i > 0 ? lines[i - 1]!.trim() : "";
  const named = /^[!#]/.test(above) ? above.replace(/^[!#]+/, "").trim().split(/\s+/).map(irfColumnName) : [];
  const byComment = named.length === tokens.length && named.every((n) => n !== null) && new Set(named).size === named.length && named.includes("dtt1");
  const columns = byComment ? (named as IrfColumn[]) : IRF_ORDER[key]?.[tokens.length];
  const read = tokens.map((t, c) => {
    const name = columns ? IRF_COLUMN[columns[c]!] : "";
    return columns?.[c] === "dtt1" ? prmPositiveValue(key, name, t) : prmValue(key, name, t);
  });
  for (const v of read) if ("fault" in v) return v;
  if (!columns) return { fault: `a ${key} line with ${tokens.length} value${tokens.length === 1 ? "" : "s"} is not a form FullProf documents, and no comment line above it names the columns` };
  return { values: read.map((v) => (v as { value: number }).value), columns, byComment };
}

/**
 * The calibration of one bank of an `.irf` (FullProf separates banks with END),
 * why it cannot be read, or null when the lines have no calibration line. A
 * line the bank does not use (NPROF 10's thermal branch beside the epithermal
 * line) costs nothing: what cannot be read of it is noted.
 */
function irfCalibration(lines: readonly string[], nprof: Read | undefined, notRead: NotRead): IrfCalibration | BankFault | null {
  const found = new Map<string, IrfFound>();
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i]!.trim().match(/^(Z?D2TO[FT])(?:\s+(.*))?$/);
    if (m && !found.has(m[1]!)) found.set(m[1]!, irfCalibrationLine(lines, i, m[1]!, m[2] ?? ""));
  }
  const pick = (...keys: string[]): string | undefined => keys.find((k) => found.has(k));
  const epithermal = pick("ZD2TOF", "D2TOF");
  const thermal = pick("ZD2TOT", "D2TOT");
  const keyword = epithermal ?? thermal;
  if (keyword === undefined) return null;
  const line = found.get(keyword)!;
  if ("fault" in line) return { record: keyword, reason: line.fault };
  for (const [key, other] of found) if (key !== keyword && "fault" in other) notRead.other.push(other.fault);
  const value = (name: IrfColumn): number | undefined => {
    const at = line.columns.indexOf(name);
    return at >= 0 ? line.values[at] : undefined;
  };
  const crossover = line.columns.includes("xcross") || line.columns.includes("width");
  // A thermal line alone is read as NPROF 9's only when the file does not say NPROF 10.
  if (!epithermal && nprof && "fault" in nprof) return { record: "NPROF", reason: nprof.fault };
  if (!epithermal && ((nprof && "value" in nprof && nprof.value === 10) || crossover)) {
    return { record: keyword, reason: `only the thermal line ${keyword} of NPROF 10 (TOF = Zerot + Dtt1t·d − Dtt2t/d with a crossover to the epithermal line) is given; this relation is not available here` };
  }
  const order = line.columns.map((c) => IRF_COLUMN[c]).join(", ");
  const reading = `${keyword} read as ${order} (${line.byComment ? "the order its comment line names" : `FullProf's order for ${line.values.length} value${line.values.length === 1 ? "" : "s"}`})`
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
    ...(epithermal && thermal ? { thermal: `${thermal} (NPROF 10's thermal-neutron branch and its crossover)` } : {}),
  };
}

/** "! ---- Bank 2  CWL = 1.5" in a comment: a hint of the bank's number, no more. */
function irfBankHint(lines: readonly string[]): number | null {
  const hint = lines.map((l) => l.match(/^\s*[!#].*\bBank\s+(\d+)\b/i)?.[1]).find((n) => n !== undefined);
  return hint !== undefined ? parseInt(hint, 10) : null;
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
 * tabulated profile (LIST_SIG_GAM_ALF_BET…) is not read. A line that stops
 * short, or holds a value that is not a number, gives no profile, and none is
 * assembled from the other lines.
 */
function parseIrfTofBank(lines: readonly string[]): InstrumentBank | (BankFault & { readonly bank: number | null }) | null {
  const notRead = new NotRead();
  const nprofLine = irfLine(lines, "NPROF");
  const nprofRead = nprofLine ? irfValue("NPROF", "", nprofLine[0]) : undefined;
  const cal = irfCalibration(lines, nprofRead, notRead);
  if (!cal) return null;
  const bank = irfBankHint(lines);
  if ("reason" in cal) return { bank, ...cal };
  const nprof = nprofRead && notRead.take(nprofRead, "other");
  const row = (key: string, names: readonly string[], as: "profile" | "other"): readonly number[] | undefined => {
    const tokens = irfLine(lines, key);
    return tokens ? notRead.takeRow(key, names, tokens, as) : undefined;
  };
  const sigma = row("SIGMA", ["Sig-2", "Sig-1", "Sig-0"], "profile");
  const gamma = row("GAMMA", ["Gam-2", "Gam-1", "Gam-0"], "profile");
  const alfbe = row("ALFBE", ["alph0", "beta0", "alph1", "beta1"], "profile");
  const alfbeGiven = alfbe && alfbe.some((v) => v !== 0) ? alfbe : undefined;
  const twoThetaLine = irfLine(lines, "TWOTH");
  const twoTheta = twoThetaLine ? notRead.take(irfValue("TWOTH", "", twoThetaLine[0]), "other") : undefined;
  const tofrg = row("TOFRG", ["the first", "the step", "the last time of flight"], "other");
  const profile = notRead.profile.length === 0;
  const table = lines.some((l) => /^\s*LIST_?[A-Z_]*(SIG|ALF)/.test(l));
  const { reading, thermal, ...calibration } = cal;
  const parameters: InstrumentParameters = {
    kind: "tof",
    ...calibration,
    ...(profile && alfbeGiven ? { alpha0: alfbeGiven[0]!, alpha: alfbeGiven[2]!, beta0: alfbeGiven[1]!, beta1: alfbeGiven[3]! } : {}),
    ...(profile && sigma ? { sig0: sigma[2]!, sig1: sigma[1]!, sig2: sigma[0]! } : {}),
    // FullProf's Lorentzian FWHM, γ = Gam-2·d² + Gam-1·d + Gam-0 (manual, LINE 27-2): the ∝ d term is gamX.
    ...(profile && gamma ? { gamX: gamma[1]!, gamY: gamma[0]!, gamZ: gamma[2]! } : {}),
    // A file with a profile line is FullProf's to evaluate; a calibration alone names no program.
    ...(profile && (alfbeGiven || sigma || gamma) ? { profileProgram: "fullprof" as const } : {}),
  };
  return {
    bank,
    parameters,
    format: "irf",
    extras: {
      ...(twoTheta !== undefined ? { twoTheta } : {}),
      ...(gamma ? { lorentzX: gamma[1]!, lorentzY: gamma[0]!, lorentzZ: gamma[2]! } : {}),
      ...(tofrg ? { tofRange: [tofrg[0]!, tofrg[1]!, tofrg[2]!] as const } : {}),
      ...(nprof !== undefined ? { nprof } : {}),
      ...(alfbe && !alfbeGiven ? { zeroDecay: true as const } : {}),
      ...(table ? { profileTable: true as const } : {}),
      ...(thermal ? { thermal } : {}),
      reading,
      ...notRead.extras(),
    },
    texts: new Map(),
  };
}

/** The lines a bank of a FullProf TOF `.irf` has beside its calibration line. */
const IRF_TOF_BANK_LINE = /^\s*(?:NPROF|TWOTH|TOFRG|SIGMA|GAMMA|ALFBE|LIST_?[A-Z_]*(?:SIG|ALF)\w*)\b/;

/**
 * The banks of a FullProf TOF `.irf`: one per END-separated block, read or
 * not; none in a file with no calibration line. A block with a bank's other
 * lines and no calibration line is a bank that is not read, so that the banks
 * after it keep their numbers.
 */
function parseFullProfTofBanks(text: string): InstrumentFile {
  const blocks: (InstrumentBank | (BankFault & { readonly bank: number | null }))[] = [];
  let calibrated = false;
  let block: string[] = [];
  const close = (): void => {
    const bank = parseIrfTofBank(block);
    calibrated ||= bank !== null;
    if (bank) blocks.push(bank);
    else if (block.some((l) => IRF_TOF_BANK_LINE.test(l))) blocks.push({ bank: irfBankHint(block), record: "D2TOF", reason: "it has no calibration line (D2TOF, ZD2TOF, D2TOT or ZD2TOT)" });
    block = [];
  };
  for (const line of text.split(/\r\n|\r|\n/)) {
    if (/^\s*END\b/.test(line)) close();
    else block.push(line);
  }
  close();
  if (!calibrated) return { banks: [] };
  // Bank numbers are a hint from a comment: kept only when every bank has one and no two agree. Else the banks are counted, an unread one too.
  const numbers = blocks.map((b) => b.bank);
  const usable = numbers.every((n) => n !== null) && new Set(numbers).size === numbers.length;
  const all = usable || blocks.length < 2 ? blocks : blocks.map((b, i) => ({ ...b, bank: i + 1 }));
  const banks = all.filter((b): b is InstrumentBank => "parameters" in b);
  const unread = all.filter((b): b is UnreadInstrumentBank => !("parameters" in b));
  if (banks.length === 0 && unread.length > 0) throw noBankRead("FullProf .irf", unread.length === 1 ? [{ ...unread[0]!, bank: null }] : unread);
  return { banks, ...(unread.length > 0 ? { unread } : {}) };
}

/**
 * Parse a constant-wavelength FullProf `.irf` (WAVE + a bare U V W X Y Z line,
 * e.g. D1B/D20) into a CW instrument with Caglioti U,V,W and the Lorentzian
 * X, Y (FullProf's Y and X: task 045), a Z other than 0 on the extras, read
 * and not used. TOF files go through parseFullProfTofBanks.
 */
function parseFullProfIrf(text: string): Pick<InstrumentBank, "parameters" | "extras"> {
  const lines = text.split(/\r\n|\r|\n/);
  const wave = irfLine(lines, "WAVE", "i");
  if (!wave) throw new Error("FullProf .irf: neither a WAVE (CW) nor a D2TOF / ZD2TOF (TOF) calibration found");
  const need = (v: Read): number => {
    if ("fault" in v) throw new Error(`FullProf .irf: ${v.fault}`);
    return v.value;
  };
  const notRead = new NotRead();
  const jobt = text.match(/^\s*JOBT\s+([A-Za-z]+)/im)?.[1]?.toUpperCase();
  const radiationKind: "neutron" | "xray" | undefined =
    jobt?.startsWith("NEUT") ? "neutron" : jobt?.startsWith("XR") ? "xray" : undefined;
  if (wave[0] === undefined) throw new Error("FullProf .irf: WAVE has no value");
  const lam1 = need(prmPositiveValue("WAVE", "first wavelength", wave[0]));
  // λ₂ and the ratio set an X-ray tube's Kα₂; for neutrons nothing reads them.
  const second = (name: string, token: string | undefined): number | undefined => {
    if (token === undefined) return undefined;
    const v = prmValue("WAVE", name, token);
    return radiationKind === "xray" ? need(v) : notRead.take(v, "other");
  };
  const lam2 = second("second wavelength", wave[1]);
  const ratio = second("ratio", wave[2]);
  const zer = irfLine(lines, "ZER", "i");
  const zero = zer ? need(irfValue("ZER", "", zer[0])) : undefined;
  const line = irfWidthLine(lines);
  if (line && "fault" in line) notRead.profile.push(line.fault);
  // A line of numbers alone above JOBT/WAVE is header (the title, or under it): not read as the row, and said (main read it).
  for (const n of irfNumbersAboveHeader(lines)) notRead.other.push(`a line of numbers above JOBT/WAVE (line ${n}) is taken for the title`);
  // The line's six values are one profile: one that cannot be read costs all six (U, V, W and the Lorentzian X, Y, Z).
  const read = line && "row" in line ? { uvw: irfUvw(line.row, notRead), xyz: irfXyz(line.row, notRead) } : undefined;
  // FullProf's manual writes one row for each wavelength; the second's is not used (task 047 decides more).
  // Only a real second wavelength: given, not 0, and not the first ("WAVE 2.4 2.4 0.0" is one wavelength).
  // Only where the page models Kα₂ (kAlpha2Of, its one test: X-ray, λ₂ > 0 and apart from λ₁, a ratio above 0).
  const secondRow = line !== null && "row" in line && line.below && "kAlpha2" in kAlpha2Of(radiationKind, lam1, lam2, ratio);
  const uvw = read?.uvw && read.xyz ? read.uvw : undefined;
  // The same line's Lorentzian (the owner's decision, 2026-12-22, task 045): FullProf's X is the strain term (tanθ), GSAS-II's Y;
  // its Y the size term (1/cosθ), GSAS-II's X; its Z a constant, which the page does not use (the "Not used" line).
  const xyz = uvw ? read!.xyz : undefined;
  const extras = notRead.extras();
  return {
    parameters: {
      kind: "constantWavelength",
      ...(radiationKind !== undefined ? { radiationKind } : {}),
      wavelength: lam1,
      ...kAlpha2Of(radiationKind, lam1, lam2, ratio),
      ...(zero !== undefined ? { zero } : {}),
      ...(uvw ? {
        u: uvw[0]!,
        v: uvw[1]!,
        w: uvw[2]!,
      } : {}),
      ...(xyz?.x !== undefined ? { x: xyz.x } : {}),
      ...(xyz?.y !== undefined ? { y: xyz.y } : {}),
    },
    extras: {
      ...extras,
      ...(xyz?.z !== undefined && xyz.z !== 0 ? { lorentzZ: xyz.z } : {}),
      ...(xyz?.start?.length ? { lorentzStart: xyz.start } : {}),
      ...(secondRow ? { secondWavelengthRow: true as const } : {}),
    },
  };
}

/**
 * The Lorentzian of the U V W line (its 4th to 6th values, degrees, absent
 * when the line ends earlier), as the page names them: x = FullProf's Y (size,
 * 1/cosθ), y = its X (strain, tanθ), z = its Z, each in centidegrees.
 */
function irfXyz(row: readonly string[], notRead: NotRead): { readonly x?: number; readonly y?: number; readonly z?: number; readonly start?: NonNullable<InstrumentBank["extras"]["lorentzStart"]> } | undefined {
  let failed = false;
  const one = (i: number, name: string): number | undefined => {
    if (row[i] === undefined) return undefined;
    const v = notRead.take(prmScaled(prmValue(name, "", row[i]!), name, row[i]!, FP_XYZ_DEG_TO_CENTIDEG), "profile");
    if (v === undefined) failed = true;
    return v;
  };
  const [fx, fy, fz] = [one(3, "X"), one(4, "Y"), one(5, "Z")];
  if (failed) return undefined;
  // A Lorentzian only from a row that gives both X and Y (the coordinator's decision): a row of four values gives none, as one of three.
  if (fx === undefined || fy === undefined) return {};
  // A value outside the page's range starts at the nearest bound, and the card says so (the coordinator's decision).
  const start: { fullprof: "X" | "Y"; value: number; page: "X" | "Y"; start: number }[] = [];
  const within = (v: number, [lo, hi]: readonly [number, number], fullprof: "X" | "Y", page: "X" | "Y"): number => {
    const c = Math.min(hi, Math.max(lo, v));
    if (c !== v) start.push({ fullprof, value: v / FP_XYZ_DEG_TO_CENTIDEG, page, start: c });
    return c;
  };
  const x = within(fy, LORENTZIAN_X_RANGE, "Y", "X");
  const y = within(fx, LORENTZIAN_Y_RANGE, "X", "Y");
  return { x, y, ...(fz !== undefined ? { z: fz } : {}), ...(start.length ? { start } : {}) };
}

/** U, V and W of their line (centidegrees²), which has no keyword: each is named by its own letter. */
function irfUvw(row: readonly string[], notRead: NotRead): readonly number[] | undefined {
  const read = ["U", "V", "W"].map((name, i) => notRead.take(prmScaled(prmValue(name, "", row[i]!), name, row[i]!, FP_UVW_DEG2_TO_CENTIDEG2), "profile"));
  return read.every((v) => v !== undefined) ? (read as number[]) : undefined;
}

/**
 * Every bank of an instrument file. A GSAS-II `.instprm` written by "Save all
 * profile" holds one block per bank; any other file is one bank.
 */
export function parseInstrumentFile(text: string): InstrumentFile {
  const named = (inst: InstrumentParameters): InstrumentParameters => withRecognizedName(text, inst);
  const withNames = (file: InstrumentFile): InstrumentFile => ({ ...file, banks: file.banks.map((b) => ({ ...b, parameters: named(b.parameters) })) });
  if (looksLikeFullProfIrf(text)) {
    const tof = parseFullProfTofBanks(text);
    if (tof.banks.length > 0) return withNames(tof);
    const { parameters, extras } = parseFullProfIrf(text);
    return withNames({ banks: [{ bank: null, parameters, format: "irf", extras, texts: new Map() }] });
  }
  if (looksLikeGsasPrm(text)) return withNames(readGsasPrmFile(text));
  return withNames(readInstprmFile(text));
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
  return `${u.bank === null ? "A bank without a number" : `Bank ${u.bank}`} of the instrument file was not read: ${u.reason}`;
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
