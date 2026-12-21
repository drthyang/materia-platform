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

import type { InstrumentParameters } from "@/core/diffraction/instrument";
import { recognizeInstrument, facilityLabel } from "@/core/diffraction/instrumentRegistry";
import { GSAS_SIG2_TO_FWHM2, kAlpha2Of, looksLikeFullProfIrf, looksLikeGsasPrm, INSTPRM_NUMBER_KEYS, prmPositiveValue, prmRow, prmScaled, prmTokens, prmValue, readGsasPrmFile } from "@/core/diffraction/gsasPrm";
import type { InstrumentBank, InstrumentFile, InstrumentFileExtras, UnreadInstrumentBank } from "@/core/diffraction/instrumentFile";

// The classic GSAS `.prm` reader and the file's types are in core (the export bundle reads the file again); importers take them from here as before.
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
// GSAS_SIG2_TO_FWHM2 (σ² → FWHM², ≈ 5.545) is with the classic GSAS reader, core/diffraction/gsasPrm.ts.

/** A value read, or why it is not one. */
type Read = { readonly value: number } | { readonly fault: string };

/** What a reader leaves out of a bank as it goes: the profile's faults (any one costs the profile), and the other values'. */
class NotRead {
  readonly profile: string[] = [];
  readonly other: string[] = [];
  /** The value, or undefined with the reason noted. */
  take(v: Read, as: "profile" | "other"): number | undefined {
    if ("value" in v) return v.value;
    this[as].push(v.fault);
    return undefined;
  }
  /** A record's first values by name, or undefined with the reason noted. */
  takeRow(record: string, names: readonly string[], tokens: readonly string[], as: "profile" | "other"): readonly number[] | undefined {
    const row = prmRow(record, names, tokens);
    if ("values" in row) return row.values;
    this[as].push(row.fault, ...row.others);
    return undefined;
  }
  extras(): InstrumentFileExtras {
    // The value that stopped the profile is its reason; a further one is named with the others.
    const named = [...this.profile.slice(1), ...this.other];
    return {
      ...(this.profile.length > 0 ? { gsasProfileNotRead: this.profile[0]! } : {}),
      ...(named.length > 0 ? { gsasNotRead: named } : {}),
    };
  }
}

/** A bank its reader could not read: the record, and the reason as a phrase that starts with it. */
interface BankFault {
  readonly record: string;
  readonly reason: string;
}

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

/** The words FullProf's `.irf` opens a line with: capitals (`WAVE`, `THRG`, `LIST_SIG…`). */
const IRF_KEYWORD = /^[A-Z][A-Z0-9_]{2,}(?![A-Za-z0-9_])/;
/** The keywords a constant-wavelength file has before its U V W line. */
const IRF_CW_KEYWORD = /^(?:JOBT|PROF|WAVE|GEOM|THRG|CTHM|ASYM|ZER)\b/i;
/** A word written as a number, right or wrong: digits with a sign, a point, a comma, an exponent, or FullProf's `*****` for one that did not fit. */
const NUMBER_LIKE = /^(?:[-+]?[\d.,]*\d[\d.,]*(?:[eEdD][-+]?\d+)?|\*+|[-+]?(?:nan|inf(?:inity)?))$/i;

/**
 * The U V W X Y Z line of a constant-wavelength `.irf`: the one bare line of
 * the format, after the keyword lines. It is found by its place, not by its
 * looks, so that a value in it that cannot be read is seen: the line under the
 * comment that names the columns (`! U V W …`, as FullProf writes it), whatever
 * it holds; in a file without that comment, the first line after WAVE that no
 * keyword opens and that is mostly numbers. (A line of plain numbers before
 * WAVE, below the title, is taken only when there is none after it.)
 */
function irfWidthLine(lines: readonly string[]): string[] | null {
  const text = lines.map((l) => l.trim());
  const comment = (l: string): boolean => /^[!#]/.test(l);
  const bare = (l: string): boolean => l !== "" && !comment(l) && !IRF_KEYWORD.test(l);
  const named = text.findIndex((l) => comment(l) && /^u\S*\s+v\S*\s+w/i.test(l.replace(/^[!#\s]+/, "")));
  if (named >= 0) {
    const under = text.slice(named + 1).find((l) => l !== "" && !comment(l));
    if (under !== undefined && !IRF_CW_KEYWORD.test(under)) return irfTokens(under);
  }
  const wave = text.findIndex((l) => /^WAVE\b/i.test(l));
  const mostlyNumbers = (l: string): boolean => {
    const t = irfTokens(l);
    return bare(l) && 2 * t.filter((w) => NUMBER_LIKE.test(w)).length > t.length;
  };
  const after = text.slice(wave + 1).find(mostlyNumbers);
  if (after !== undefined) return irfTokens(after);
  const before = text.slice(1, Math.max(wave, 1)).map(irfTokens).find((t) => t.length >= 3 && "values" in prmRow("", t, t));
  return before ?? null;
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
  // "! ---- Bank 2  CWL = 1.5" in a comment: a hint of the bank's number, no more.
  const hint = lines.map((l) => l.match(/^\s*[!#].*\bBank\s+(\d+)\b/i)?.[1]).find((n) => n !== undefined);
  const bank = hint !== undefined ? parseInt(hint, 10) : null;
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

/** Every bank's reason, for a file with no bank that can be read; of a file with one bank and no number, the reason alone. */
const noBankRead = (format: string, unread: readonly UnreadInstrumentBank[]): Error =>
  new Error(`${format}: ${unread.map((u) => (u.bank === null ? u.reason : `bank ${u.bank} not read: ${u.reason}`)).join("; ")}`);

/** The banks of a FullProf TOF `.irf`: one per END-separated block that has a calibration line, read or not; none in a file with no such line. */
function parseFullProfTofBanks(text: string): InstrumentFile {
  const blocks: (InstrumentBank | (BankFault & { readonly bank: number | null }))[] = [];
  let block: string[] = [];
  const close = (): void => {
    const bank = parseIrfTofBank(block);
    if (bank) blocks.push(bank);
    block = [];
  };
  for (const line of text.split(/\r\n|\r|\n/)) {
    if (/^\s*END\b/.test(line)) close();
    else block.push(line);
  }
  close();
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
 * e.g. D1B/D20) into a CW instrument with Caglioti U,V,W. TOF files go through
 * parseFullProfTofBanks.
 */
function parseFullProfIrf(text: string): Pick<InstrumentBank, "parameters" | "extras"> {
  const lines = text.split(/\r?\n/);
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
  const row = irfWidthLine(lines);
  const uvw = row && irfUvw(row, notRead);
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
    },
    extras: notRead.extras(),
  };
}

/** U, V and W of the bare row (centidegrees²), which has no keyword: each is named by its own letter. What is not a number past them is named too. */
function irfUvw(row: readonly string[], notRead: NotRead): readonly number[] | undefined {
  if (row.length < 3) {
    notRead.profile.push(`the U V W line has ${row.length} value${row.length === 1 ? "" : "s"} where U, V and W are expected`);
    return undefined;
  }
  row.slice(3).forEach((t, i) => notRead.take(prmValue("U V W line", `value ${i + 4}`, t), "other"));
  const read = ["U", "V", "W"].map((name, i) => notRead.take(prmScaled(prmValue(name, "", row[i]!), name, row[i]!, FP_UVW_DEG2_TO_CENTIDEG2), "profile"));
  return read.every((v) => v !== undefined) ? (read as number[]) : undefined;
}

/** The keys of a GSAS-II `.instprm` the page takes a number from, lower-cased (the hand-written aliases of Lam among them). The export reads the same list (core/export/bundle.ts). */
const INSTPRM_NUMBERS: ReadonlySet<string> = new Set(INSTPRM_NUMBER_KEYS);

/** One block of `key:value` lines: a bank of a GSAS-II `.instprm`, or a whole file that has no bank header. */
interface KeyValueBlock {
  /** The number on the `#Bank N:` header; null for lines under no bank header. */
  readonly bank: number | null;
  /** Each value as the file writes it, by the file's own key. */
  readonly texts: Map<string, string>;
  /** The same by lower-cased key, with the key as the file spells it; a key with nothing after it has an empty text. Of a key given twice the last stands. */
  readonly given: Map<string, { readonly key: string; readonly text: string }>;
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
 * More lenient than GSAS-II in two ways, for hand-written files: `key value`
 * and `key=value` are accepted, and a comment line is skipped wherever it
 * stands (GSAS-II stops reading a block at a `#` line after the first value,
 * and fails on two comment lines in a row). A number is the whole value, as for
 * GSAS-II (Python's `float(val)`, which leaves one with other text after it
 * unread, as text); every value GSAS-II writes is one.
 * Of two blocks with the same bank number the first is kept, as in GSAS-II.
 */
function readBlocks(text: string): KeyValueBlock[] {
  const blocks: KeyValueBlock[] = [];
  const open = (bank: number | null): KeyValueBlock => {
    const block: KeyValueBlock = { bank, texts: new Map(), given: new Map(), multiline: [] };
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
      if (!m) {
        // A key the page takes a number from with nothing, or no separator, after it (`Zero:`, `Zero`, `sig-1,30`): given, and not readable.
        const [, key, rest] = part.trim().match(/^([A-Za-z0-9_./()-]+)\s*[:=]?\s*(.*)$/) ?? [];
        if (key !== undefined && INSTPRM_NUMBERS.has(key.toLowerCase())) block.given.set(key.toLowerCase(), { key, text: rest!.trim() });
        continue;
      }
      const value = m[2]!.trim();
      block.texts.set(m[1]!, value);
      block.given.set(m[1]!.toLowerCase(), { key: m[1]!, text: value });
    }
  }
  const seen = new Set<number | null>();
  // A numbered bank counts even with nothing under its header: it is one the file has (and gives no calibration for).
  return blocks.filter((b) => (b.texts.size > 0 || b.given.size > 0 || b.bank !== null) && !seen.has(b.bank) && !!seen.add(b.bank));
}

/** GSAS-II's histogram type of a block (`Type:PNT`), upper-cased. */
function gsasType(block: KeyValueBlock): string | undefined {
  for (const [key, value] of block.texts) if (key.toLowerCase() === "type") return value.match(/^[A-Za-z0-9]+/)?.[0]?.toUpperCase();
  return undefined;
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
  const banks: InstrumentBank[] = [];
  const unread: UnreadInstrumentBank[] = [];
  for (const block of readBlocks(text)) {
    const notRead = new NotRead();
    const type = gsasType(block);
    const read = blockParameters(block, type, notRead) ?? (block.bank !== null ? { record: "difC", reason: "it has neither difC (time of flight) nor a wavelength (constant wavelength)" } : null);
    if (!read) continue;
    // A block under no bank header: the file's own Bank value.
    const own = block.bank === null ? blockValue(block, "bank") : undefined;
    const bank = block.bank ?? integerOrNull(own && notRead.take(own, "other"));
    if ("reason" in read) {
      unread.push({ bank, ...read });
      continue;
    }
    banks.push({
      bank,
      parameters: read,
      ...(type !== undefined ? { type } : {}),
      format: "instprm",
      extras: blockExtras(block, read.kind, notRead),
      texts: block.texts,
    });
  }
  // A file with no calibration anywhere is not one this reads: said as such, whatever banks it numbers.
  const nothing = unread.every((u) => u.record === "difC" && u.reason.startsWith("it has neither"));
  if (banks.length === 0 && !nothing) throw noBankRead("GSAS-II .instprm", unread);
  if (banks.length === 0) throw new Error("Instrument file has neither difC (TOF) nor a wavelength (CW)");
  return withNames({ banks, ...(unread.length > 0 ? { unread } : {}) });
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

/** A key's value in a block, or why it is not one; undefined when the block does not have the key. */
function blockValue(block: KeyValueBlock, key: string, positive = false): Read | undefined {
  const given = block.given.get(key);
  if (!given) return undefined;
  if (given.text === "") return { fault: `${given.key} has no value` };
  return (positive ? prmPositiveValue : prmValue)(given.key, "", given.text);
}

function blockExtras(block: KeyValueBlock, kind: InstrumentParameters["kind"], notRead: NotRead): InstrumentFileExtras {
  type NumericExtra = "twoTheta" | "flightPath" | "azimuth" | "lorentzX" | "lorentzY" | "lorentzZ";
  const has = (key: string, as: NumericExtra): Partial<Record<NumericExtra, number>> => {
    const v = blockValue(block, key);
    // A TOF bank's X, Y, Z are profile terms: blockParameters has noted one that cannot be read.
    const value = v && ("value" in v ? v.value : kind === "tof" && as.startsWith("lorentz") ? undefined : notRead.take(v, "other"));
    return value !== undefined ? { [as]: value } : {};
  };
  return {
    ...(kind === "tof" ? { ...has("2-theta", "twoTheta"), ...has("fltpath", "flightPath"), ...has("x", "lorentzX"), ...has("y", "lorentzY") } : {}),
    ...has("azimuth", "azimuth"),
    ...has("z", "lorentzZ"),
    ...(block.multiline.some((k) => k.toLowerCase() === "pdabc") ? { pdabc: true as const } : {}),
    ...notRead.extras(),
  };
}

/** The TOF profile terms of a GSAS-II bank, by its (lower-cased) keys. */
const GSAS2_TOF_PROFILE = {
  // Back-to-back-exponential shape calibration (GSAS-II .instprm keys).
  alpha: "alpha", "beta-0": "beta0", "beta-1": "beta1", "beta-q": "betaQ",
  // GSAS-II sig-q is the σ² term LINEAR in d (GSASIImath.getTOFsig), as is MATERIA's sigQ.
  "sig-0": "sig0", "sig-1": "sig1", "sig-2": "sig2", "sig-q": "sigQ",
  // GSAS-II's Lorentzian FWHM of a TOF bank: γ = X·d + Y·d² + Z (GSASIImath.getTOFgamma).
  x: "gamX", y: "gamY", z: "gamZ",
} as const;

/**
 * A block's instrument, why its calibration cannot be read, or null when it has
 * neither difC (TOF) nor a wavelength (CW). Profile terms that cannot be read
 * are noted, and then none is on the instrument.
 */
function blockParameters(block: KeyValueBlock, type: string | undefined, notRead: NotRead): InstrumentParameters | BankFault | null {
  let fault: BankFault | undefined;
  /** A value of the calibration: the first that cannot be read is the bank's reason. */
  const need = (key: string, positive = false): number | undefined => {
    const v = blockValue(block, key, positive);
    if (v && "fault" in v) fault ??= { record: block.given.get(key)!.key, reason: v.fault };
    return v && "value" in v ? v.value : undefined;
  };
  const term = (key: string): number | undefined => {
    const v = blockValue(block, key);
    return v && notRead.take(v, "profile");
  };
  const difC = need("difc", true);
  if (block.given.has("difc")) {
    const difA = need("difa");
    const difB = need("difb");
    const zero = need("zero");
    if (fault) return fault;
    const terms = Object.entries(GSAS2_TOF_PROFILE).flatMap(([key, field]) => {
      const v = term(key);
      return v !== undefined ? [[field, v] as const] : [];
    });
    return {
      kind: "tof",
      difC: difC!,
      ...(difA !== undefined ? { difA } : {}),
      ...(difB !== undefined ? { difB } : {}),
      ...(zero !== undefined ? { zero } : {}),
      ...(notRead.profile.length === 0 ? { ...Object.fromEntries(terms), profileProgram: "gsas" as const } : {}),
    };
  }
  const lamKey = ["lam", "lam1", "wavelength", "lambda"].find((k) => block.given.has(k));
  if (lamKey === undefined) return null;
  const radiationKind = type?.includes("X") ? "xray" : type?.includes("N") ? "neutron" : undefined;
  const lam = need(lamKey, true);
  const zero = need("zero");
  const polarization = need("polariz.");
  // Lam2 and the ratio set an X-ray tube's Kα₂; for neutrons nothing reads them.
  const second = (key: string): number | undefined => {
    const v = radiationKind === "xray" ? undefined : blockValue(block, key);
    return radiationKind === "xray" ? need(key) : v && notRead.take(v, "other");
  };
  const lam2 = second("lam2");
  const ratio = second("i(l2)/i(l1)");
  if (fault) return fault;
  // GSAS-II's variances to FWHM²: a number that is finite in the file can stop being one here.
  const variance = (key: string): number | undefined => {
    const v = blockValue(block, key);
    const given = block.given.get(key);
    return v && notRead.take(prmScaled(v, given!.key, given!.text, GSAS_SIG2_TO_FWHM2), "profile");
  };
  const [u, v, w] = ["u", "v", "w"].map(variance);
  const [x, y, shl] = ["x", "y", "sh/l"].map(term);
  const profile = notRead.profile.length === 0;
  return {
    kind: "constantWavelength",
    ...(radiationKind !== undefined ? { radiationKind } : {}),
    wavelength: lam!,
    ...(zero !== undefined ? { zero } : {}),
    ...(profile && u !== undefined ? { u } : {}),
    ...(profile && v !== undefined ? { v } : {}),
    ...(profile && w !== undefined ? { w } : {}),
    // Lorentzian X, Y are already FWHM coefficients (no 8 ln2), the instrument's
    // calibrated size/strain broadening — seed them so sharp peaks fit on load.
    ...(profile && x !== undefined ? { x } : {}),
    ...(profile && y !== undefined ? { y } : {}),
    // GSAS-II refines one SH/L = (S + H)/L, S and H taken equal.
    ...(profile && shl !== undefined && shl > 0 ? { asymmetry: { sl: shl / 2, hl: shl / 2 } } : {}),
    ...(polarization !== undefined ? { polarization } : {}),
    ...kAlpha2Of(radiationKind, lam!, lam2, ratio ?? 0.5),
  };
}
