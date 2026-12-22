/**
 * The reader of the classic GSAS instrument-parameter file (`.prm` / `.inst`:
 * the column-formatted `INS` records), time of flight as GSAS-II reads it and
 * constant wavelength. It is in core, not with the other instrument-file
 * readers (src/parsers/instrument.ts, which calls it), because the export
 * bundle reads the file again before it writes: for the bank's geometry and to
 * refuse values the file does not give (core/export/bundle.ts,
 * core/diffraction/instrumentAgainstFile.ts). Pure `string → model`.
 */

import type { InstrumentParameters } from "@/core/diffraction/instrument";
import type { InstrumentBank, InstrumentFile, InstrumentFileExtras, UnreadInstrumentBank } from "@/core/diffraction/instrumentFile";

/** GSAS / GSAS-II U, V, W give the Gaussian variance σ² (centidegrees²); the app's are FWHM² (see src/parsers/instrument.ts). σ² → FWHM² (≈ 5.545). */
export const GSAS_SIG2_TO_FWHM2 = 8 * Math.log(2);

/** True for a FullProf `.irf` resolution file (keyword-led lines, not key:value). Here because it comes first where a file's format is told (isGsasPrm). */
export function looksLikeFullProfIrf(text: string): boolean {
  return /^\s*(JOBT|PROF|WAVE|THRG|GEOM|TOFRG|D2TOF|ZD2TOF|D2TOT|ZD2TOT|NPROF)\b/im.test(text);
}

/**
 * True for a classic GSAS instrument-parameter file: the column-formatted `INS`
 * records (`HTYPE`, `ICONS`, `PRCF…`), as written by GSAS and by GSAS-II's
 * "export → GSAS instrument". Distinct from the GSAS-II `.instprm` `key:value`
 * format, which has no `INS` prefix and no `ICONS` record.
 */
export function looksLikeGsasPrm(text: string): boolean {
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
  if (cw) return { banks: [{ bank: null, parameters: cw.parameters, format: "prm", extras: cw.extras, texts: new Map() }], unread: [] };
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
export const prmTokens = (s: string | undefined): string[] => (s ? s.trim().split(/\s+/).filter((t) => t !== "") : []);

/** A number as every instrument-file reader takes one: plain decimal digits, with an E exponent or none. */
const PRM_NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
/** The same with Fortran's D for the exponent (`1D+0`, `2.5d-3`). */
const PRM_D_EXPONENT = /^[+-]?(?:\d+\.?\d*|\.\d+)[dD][+-]?\d+$/;

/**
 * Why a value of an instrument file is not a number its reader takes, or null
 * when it is one: the one rule of every reader (this one, and the `.instprm`
 * and `.irf` readers in src/parsers/instrument.ts). A value is refused, never
 * replaced, cut short or passed over: one with a
 * Fortran D exponent (a number to the program that wrote it, and not one to
 * every program that reads the file), any other text, and a number too large
 * to hold (`1e309`).
 */
export function prmTokenFault(token: string): string | null {
  if (PRM_D_EXPONENT.test(token)) return `has a Fortran D exponent, which is not read (write ${token.replace(/[dD]/, "E")})`;
  if (!PRM_NUMBER.test(token)) return "is not a number";
  return Number.isFinite(Number(token)) ? null : "is not a finite number";
}

/** A record's value: the number, or why it is none, as a phrase that starts with the record (`ICONS Zero "1D+0" has a Fortran D exponent, …`). */
export function prmValue(record: string, name: string, token: string): { readonly value: number } | { readonly fault: string } {
  const fault = prmTokenFault(token);
  return fault === null ? { value: Number(token) } : { fault: `${record}${name ? ` ${name}` : ""} "${token}" ${fault}` };
}

/** The same for a value that must be above 0 (a wavelength, difC): 0 or less places no peak. */
export function prmPositiveValue(record: string, name: string, token: string): { readonly value: number } | { readonly fault: string } {
  const v = prmValue(record, name, token);
  return "fault" in v || v.value > 0 ? v : { fault: `${record}${name ? ` ${name}` : ""} "${token}" is not above 0` };
}

/** A value read, converted to the app's unit by a factor: one that is no longer finite is refused as the file wrote it. */
export function prmScaled(v: { readonly value: number } | { readonly fault: string }, name: string, token: string, factor: number): { readonly value: number } | { readonly fault: string } {
  if ("fault" in v) return v;
  const value = v.value * factor;
  return Number.isFinite(value) ? { value } : { fault: `${name} "${token}" is too large: × ${Number(factor.toPrecision(4))}, its value here, is not a finite number` };
}

/**
 * The first `names.length` values of a record that gives them all, or why it
 * does not: too few, or one that is not a number. `others`: the further
 * values among them that are not numbers either.
 */
export function prmRow(record: string, names: readonly string[], tokens: readonly string[]): { readonly values: readonly number[] } | { readonly fault: string; readonly others: readonly string[] } {
  if (tokens.length < names.length) return { fault: `${record} has ${plural(tokens.length, "value")} where ${names.slice(0, -1).join(", ")} and ${names.at(-1)!} are expected`, others: [] };
  const read = names.map((name, i) => prmValue(record, name, tokens[i]!));
  const faults = read.flatMap((v) => ("fault" in v ? [v.fault] : []));
  return faults.length > 0 ? { fault: faults[0]!, others: faults.slice(1) } : { values: read.flatMap((v) => ("value" in v ? [v.value] : [])) };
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

/** The edges between the fields of a constant-wavelength ICONS record, in columns after the keyword: 10, 10, 10, a blank 10, 10, 5 and 10. */
const ICONS_EDGES = [10, 20, 30, 40, 50, 55, 65] as const;

/**
 * A classic GSAS `.prm`/`.inst` constant-wavelength file, or null for a
 * time-of-flight one. `HTYPE`'s 2nd/3rd letters
 * give the radiation (N/X) and CW-vs-TOF (C/T); `ICONS` carries the wavelength +
 * zero (CW) or difC/difA/Zero (TOF). For CW the Gaussian profile terms GU,GV,GW —
 * the first three coefficients of the first `PRCF` row, already in GSAS
 * centidegrees² (this app's convention, so no scaling) — seed the Caglioti U,V,W.
 * GSAS's CW zero is in centidegrees; this app's CW zero is in degrees (÷100).
 *
 * Every value taken is a plain, finite number at its own place in the record,
 * as in the time-of-flight reader (prmTokenFault): one that is not is never
 * dropped, with the values after it moved up. In ICONS (the wavelengths, the
 * zero, the ratio, the polarization) it refuses the file; in the profile's
 * rows it leaves the calibration alone (`gsasProfileNotRead`); a value that is
 * read past is named (`gsasNotRead`).
 */
function parseGsasPrmCw(text: string): { readonly parameters: InstrumentParameters; readonly extras: InstrumentFileExtras } | null {
  const lines = text.split(/\r?\n/);
  // Text after a named field on its `INS …` record (fixed columns, so slice by
  // the keyword rather than tokenising the bank/flag columns before it).
  const allAfter = (name: string): string[] => lines.flatMap((l) => (/^INS\b/.test(l) && l.includes(name) ? [l.slice(l.indexOf(name) + name.length)] : []));
  const after = (name: string): string | undefined => allAfter(name)[0];
  const need = (v: { readonly value: number } | { readonly fault: string }): number => {
    if ("fault" in v) throw new Error(`GSAS .prm: ${v.fault}`);
    return v.value;
  };

  const htype = after("HTYPE")?.trim().split(/\s+/)[0]?.toUpperCase();
  // ICONS is fixed 10-column: for CW  lam1 lam2 zero [blank] POLA IPOLA …, any
  // of them blank, and each read at its own columns, as GSAS-II reads it
  // (GSASIIfiles.SetPowderInstParms: s[:10], s[10:20], s[20:30], s[40:50],
  // s[55:65]). A record out of these columns gives no value: neither a part of
  // a number that an edge cuts, nor one of two in a field, nor the third number
  // in the record for the zero. For TOF  difC difA Zero.
  const iconsRaw = after("ICONS") ?? "";
  /** The text of columns `from`+1 to `to` after ICONS, or undefined when blank. */
  const column = (from: number, to: number): string | undefined => iconsRaw.slice(from, to).trim() || undefined;
  /** The value there, by its name and columns: undefined when blank, refused when it is not one whole number. */
  const columnValue = (name: string, from: number, to: number, positive = false): number | undefined => {
    const field = column(from, to);
    if (field === undefined) return undefined;
    const at = `${name} (columns ${from + 1} to ${to})`;
    for (const m of iconsRaw.matchAll(/\S+/g)) {
      const cuts = ICONS_EDGES.filter((e) => e > m.index && e < m.index + m[0].length);
      if (cuts.length === 0 || m.index >= to || m.index + m[0].length <= from) continue;
      // Two full fields touch ("  0.000000-12.500000"): each part is a number and the whole is none. Else an edge cuts it.
      const parts = [m.index, ...cuts].map((e, i) => iconsRaw.slice(e, cuts[i] ?? m.index + m[0].length));
      if (PRM_NUMBER.test(m[0]) || PRM_D_EXPONENT.test(m[0]) || parts.some((t) => prmTokenFault(t) !== null)) throw new Error(`GSAS .prm: ICONS ${at}: "${m[0]}" is not within them`);
    }
    return need((positive ? prmPositiveValue : prmValue)("ICONS", at, field));
  };
  const radiationKind: "neutron" | "xray" | undefined =
    htype?.[1] === "X" ? "xray" : htype?.[1] === "N" ? "neutron" : undefined;
  // CW-vs-TOF from HTYPE's 3rd letter; fall back to the ICONS magnitude (difC is
  // in the hundreds–thousands, a wavelength is < ~10 Å): that of the first ICONS
  // record whose first value is a number.
  const magnitude = (): boolean => {
    const firsts = allAfter("ICONS").flatMap((r) => prmTokens(r).slice(0, 1));
    const read = firsts.find((t) => prmTokenFault(t) === null);
    if (read === undefined && firsts.length > 0) need(prmValue("ICONS", "", firsts[0]!));
    return read !== undefined && Number(read) > 50;
  };
  const isTof = htype ? htype[2] === "T" : magnitude();

  if (isTof) return null;

  const lam1 = columnValue("wavelength", 0, 10, true);
  if (lam1 === undefined) throw new Error("GSAS .prm: CW ICONS record has no wavelength (columns 1 to 10)");
  // A lab tube's Kα₂: λ₂ in field 2 and the Kα₂/Kα₁ ratio in columns 55–65
  // (where GSAS-II reads it). A blank ratio is the usual 0.5. Neutrons have none.
  const xray = radiationKind === "xray";
  const secondWavelength = columnValue("second wavelength", 10, 20);
  const lam2 = xray ? secondWavelength : undefined;
  const kRatio = lam2 !== undefined && lam2 > 0 ? columnValue("second-line ratio", 55, 65) ?? 0.5 : undefined;
  const zeroCentideg = columnValue("zero", 20, 30);
  const beyond = column(30, 40);
  if (zeroCentideg === undefined && beyond !== undefined && Number(beyond) !== 0) throw new Error(`GSAS .prm: ICONS zero (columns 21 to 30) has no value, and "${beyond}" stands in columns 31 to 40, where GSAS-II reads none`);
  // First PRCF coefficient row (e.g. `PRCF11`): GU GV GW (GP) for CW profile
  // functions 1–4 — the first three are the Gaussian Caglioti terms.
  // PRCF row 1 (`PRCF11`): GU GV GW (GP) — the Gaussian Caglioti terms. PRCF row 2
  // (`PRCF12`): LX LY (S/L H/L) — the Lorentzian broadening (GSAS X, Y; unlike the
  // Gaussian σ² these are already FWHM coefficients, so no 8 ln2 factor). The
  // Lorentzian is the instrument's *calibrated* resolution — seeding it (rather
  // than an arbitrary X=1) is what lets sharp synchrotron peaks fit.
  const faults: string[] = [];
  const notRead: string[] = [];
  const rowOf = (name: string): string[] | undefined => {
    const line = lines.find((l) => new RegExp(`${name}\\b`).test(l));
    return line === undefined ? undefined : prmTokens(line.slice(line.search(new RegExp(name)) + name.length));
  };
  /** A row's first values by name, or undefined with the reason noted; what is not a number past them is named. */
  const take = (record: string, names: readonly string[], tokens: readonly string[]): readonly number[] | undefined => {
    tokens.forEach((t, i) => {
      if (i < names.length) return;
      const v = prmValue(record, `value ${i + 1}`, t);
      if ("fault" in v) notRead.push(v.fault);
    });
    const row = prmRow(record, names, tokens);
    if ("values" in row) return row.values;
    faults.push(row.fault, ...row.others);
    return undefined;
  };
  // The profile type (`PRCF1  3  19 …`): types 3 and 4 put the FCJ asymmetry
  // S/L and H/L after LX, LY on PRCF12 (11-BM: 0.0011 each).
  const prcfHead = lines.find((l) => /PRCF1\s/.test(l));
  const typeToken = prcfHead ? prmTokens(prcfHead.slice(prcfHead.search(/PRCF1\s/) + "PRCF1".length))[0] : undefined;
  const prcfType = typeToken !== undefined ? take("PRCF1", ["function number"], [typeToken])?.[0] : undefined;
  const row1 = rowOf("PRCF11");
  const variances = row1 && take("PRCF11", ["GU", "GV", "GW"], row1);
  // GSAS's variances to FWHM²: a number that is finite in the file can stop being one here.
  const uvw = variances?.map((value, i) => {
    const v = prmScaled({ value }, `PRCF11 ${["GU", "GV", "GW"][i]!}`, row1![i]!, GSAS_SIG2_TO_FWHM2);
    if ("fault" in v) faults.push(v.fault);
    return "fault" in v ? NaN : v.value;
  });
  const row2 = rowOf("PRCF12");
  const withAsymmetry = (prcfType === 3 || prcfType === 4) && row2 !== undefined && row2.length >= 3;
  const lxy = row2 && take("PRCF12", withAsymmetry ? ["LX", "LY", "S/L", "H/L"] : ["LX", "LY"], row2);
  const asym = withAsymmetry && lxy && (lxy[2]! > 0 || lxy[3]! > 0) ? { sl: lxy[2]!, hl: lxy[3]! } : undefined;
  // POLA (fixed-column field 5) is the X-ray polarization fraction for the Lp
  // correction; ~0.99 for a synchrotron like 11-BM, 0.5 for an unpolarized tube.
  const pola = xray ? columnValue("POLA", 40, 50) : undefined;
  const profile = faults.length === 0;
  const named = [...faults.slice(1), ...notRead];
  return {
    parameters: {
      kind: "constantWavelength",
      ...(radiationKind !== undefined ? { radiationKind } : {}),
      wavelength: lam1,
      ...(zeroCentideg ? { zero: zeroCentideg / 100 } : {}),
      ...(profile && uvw ? {
        u: uvw[0]!,
        v: uvw[1]!,
        w: uvw[2]!,
      } : {}),
      ...(profile && lxy ? { x: lxy[0]!, y: lxy[1]! } : {}),
      ...(profile && asym ? { asymmetry: asym } : {}),
      ...(pola !== undefined && pola > 0 && pola <= 1 ? { polarization: pola } : {}),
      ...kAlpha2Of(radiationKind, lam1, lam2, kRatio),
    },
    extras: {
      ...(profile ? {} : { gsasProfileNotRead: faults[0]! }),
      ...(named.length > 0 ? { gsasNotRead: named } : {}),
    },
  };
}

/** The Kα₂ field of an X-ray instrument: present when λ₂ is a second line
 *  (FullProf writes λ₂ = λ₁ for a monochromator) with a positive ratio. */
export function kAlpha2Of(radiationKind: "xray" | "neutron" | undefined, lam1: number, lam2: number | undefined, ratio: number | undefined): { kAlpha2?: { wavelength: number; ratio: number } } {
  if (radiationKind !== "xray" || lam2 === undefined || !(lam2 > 0) || ratio === undefined || !(ratio > 0)) return {};
  if (Math.abs(lam2 - lam1) <= 1e-6 * lam1) return {};
  return { kAlpha2: { wavelength: lam2, ratio } };
}

/**
 * A classic GSAS instrument file (isGsasPrm) as read: its banks, and the ones
 * that could not be read. parseInstrumentFile (src/parsers/instrument.ts)
 * gives the same, with the beamline's name added where the header has one.
 */
export function readGsasPrmFile(text: string): InstrumentFile {
  const { banks, unread } = parseGsasPrmBanks(text);
  return { banks, ...(unread.length > 0 ? { unread } : {}) };
}
