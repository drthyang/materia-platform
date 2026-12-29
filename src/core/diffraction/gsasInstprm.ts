/**
 * The reader of a GSAS-II `.instprm`: every bank of the file, its calibration
 * and profile in the app's terms, and what of it could not be read. In core,
 * beside the classic GSAS reader (gsasPrm.ts), because the export bundle reads
 * the file again and takes this reader's values, never a reading of its own;
 * importers take it from src/parsers/instrument.ts, which holds the rule every
 * reader follows and FullProf's formats.
 */

import type { InstrumentParameters } from "@/core/diffraction/instrument";
import { GSAS_SIG2_TO_FWHM2, kAlpha2Of, prmPositiveValue, prmRow, prmScaled, prmValue } from "@/core/diffraction/gsasPrm";
import type { InstrumentBank, InstrumentFile, InstrumentFileExtras, UnreadInstrumentBank } from "@/core/diffraction/instrumentFile";

/** A value read, or why it is not one. */
export type Read = { readonly value: number } | { readonly fault: string };

/** What a reader leaves out of a bank as it goes: the profile's faults (any one costs the profile), and the other values'. */
export class NotRead {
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
export interface BankFault {
  readonly record: string;
  readonly reason: string;
}

/** Every bank's reason, for a file with no bank that can be read; of a file with one bank and no number, the reason alone. */
export const noBankRead = (format: string, unread: readonly UnreadInstrumentBank[]): Error =>
  new Error(`${format}: ${unread.map((u) => (u.bank === null ? u.reason : `bank ${u.bank} not read: ${u.reason}`)).join("; ")}`);

/** The keys of a GSAS-II `.instprm` the app takes a number from, lower-cased (the hand-written aliases of Lam among them). */
const INSTPRM_NUMBERS: ReadonlySet<string> = new Set([
  "difc", "difa", "difb", "zero", "alpha", "beta-0", "beta-1", "beta-q", "sig-0", "sig-1", "sig-2", "sig-q", "x", "y", "z", "2-theta", "fltpath", "azimuth", "bank",
  "lam", "lam1", "lam2", "wavelength", "lambda", "i(l2)/i(l1)", "polariz.", "u", "v", "w", "sh/l",
]);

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
export function bankHeaderNumber(line: string): number | null {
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
 * Of two blocks with the same bank number the first with a value is kept (a
 * header line alone, `#Bank 1 of …`, is no bank of its own).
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
  // Of two blocks with one number the first that gives a value; a numbered bank with none under any header still counts: it is one the file has.
  const first = (bank: number | null): KeyValueBlock | undefined => {
    const same = blocks.filter((b) => b.bank === bank);
    return same.find((b) => b.texts.size > 0) ?? same.find((b) => b.given.size > 0) ?? (bank !== null ? same[0] : undefined);
  };
  return blocks.filter((b) => b === first(b.bank));
}

/** GSAS-II's histogram type of a block (`Type:PNT`), upper-cased. */
function gsasType(block: KeyValueBlock): string | undefined {
  for (const [key, value] of block.texts) if (key.toLowerCase() === "type") return value.match(/^[A-Za-z0-9]+/)?.[0]?.toUpperCase();
  return undefined;
}

function integerOrNull(v: number | undefined): number | null {
  return v !== undefined && Number.isInteger(v) ? v : null;
}

/**
 * Every bank of a GSAS-II `.instprm`: one per block. Written by "Save all
 * profile" a file holds one block per bank; any other is one bank.
 */
export function readInstprmFile(text: string): InstrumentFile {
  const banks: InstrumentBank[] = [];
  const unread: UnreadInstrumentBank[] = [];
  for (const block of readBlocks(text)) {
    const notRead = new NotRead();
    const type = gsasType(block);
    const read = blockParameters(block, type, notRead) ?? (block.bank !== null ? { record: "difC", reason: "it has neither difC (time of flight) nor a wavelength (constant wavelength)" } : null);
    if (!read) continue;
    // A block under no bank header has the number of its own Bank value.
    const own = blockValue(block, "bank");
    const ownBank = own && notRead.take(own, "other");
    const bank = block.bank ?? integerOrNull(ownBank);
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
  return { banks, ...(unread.length > 0 ? { unread } : {}) };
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
