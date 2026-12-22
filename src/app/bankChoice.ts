/**
 * Files with several banks, one bank at a time: which bank of a GSAS histogram
 * the Data card reads, which bank of a GSAS-II `.instprm` the Instrument card
 * applies, how the two are paired, and what the card says of the values a file
 * has that the calculation does not use. Pure: the cards and the shell call
 * these; nothing here changes the profile or a number of the fit.
 *
 * A joint refinement of several banks is not part of this: the page holds one
 * pattern and one instrument.
 */

import type { InstrumentParameters } from "@/core/diffraction/instrument";
import type { TofAbscissae } from "@/core/diffraction/types";
import type { MustrainModel } from "@/core/workflow/powderModelOptions";
import { minMax } from "@/core/math/extent";
import { isGsasHistogram, parseGsasHistogram, type GsasBank } from "@/parsers/gsasHistogram";
import { defaultInstrumentBank, parseInstrumentFile, unreadBankSentence, type InstrumentBank, type InstrumentFile, type UnreadInstrumentBank } from "@/parsers/instrument";

/** A file as the session keeps it, with the bank read from it when it has several. */
export interface BankedFile {
  readonly name: string;
  readonly text: string;
  readonly bank?: number;
}

/** One entry of a bank chooser. */
export interface BankOption {
  readonly bank: number;
  readonly label: string;
}

// ── data ───────────────────────────────────────────────────────────────────

/** The banks of a GSAS histogram file, one per bank number (the first of a repeated number, as the reader takes it); null for any other file. */
export function dataBanksOf(text: string | undefined, tofAbscissae?: TofAbscissae): readonly GsasBank[] | null {
  if (!text || !isGsasHistogram(text)) return null;
  try {
    const seen = new Set<number>();
    // The reading of time-of-flight abscissae (parsers/tofBins.ts) sets each bank's points, which the chooser's
    // labels count and span: pass the page's own (tofAbscissaeOf(rawData)); the default is a file loaded now.
    return parseGsasHistogram(text, tofAbscissae !== undefined ? { tofAbscissae } : {}).banks.filter((b) => b.points.length > 0 && !seen.has(b.bankNumber) && !!seen.add(b.bankNumber));
  } catch {
    return null;
  }
}

/** The bank a multi-bank data file opens on: bank 1, or the file's first bank when it has no bank 1. */
export function defaultDataBank(banks: readonly GsasBank[]): GsasBank {
  return banks.find((b) => b.bankNumber === 1) ?? banks[0]!;
}

/** The bank of the data on the page: the one chosen, else the one the reader takes by itself (the file's first). Null for data without banks. */
export function currentDataBank(banks: readonly GsasBank[] | null, raw: BankedFile | undefined): GsasBank | null {
  if (!banks || banks.length === 0) return null;
  return (raw?.bank !== undefined ? banks.find((b) => b.bankNumber === raw.bank) : undefined) ?? banks[0]!;
}

/** "Bank 3 · 60 points · TOF 800–1012 µs". */
export function dataBankLabel(b: GsasBank): string {
  const { min, max } = minMax(b.points.map((p) => p.x));
  const range = b.xUnit === "tof" ? `TOF ${min.toFixed(0)}–${max.toFixed(0)} µs` : `2θ ${trim(min, 2)}–${trim(max, 2)}°`;
  return `Bank ${b.bankNumber} · ${b.points.length} points · ${range}`;
}

/** The Data card's chooser: the file's banks, or null when it has one bank or none. */
export function dataBankOptions(banks: readonly GsasBank[] | null): readonly BankOption[] | null {
  if (!banks || banks.length < 2) return null;
  return banks.map((b) => ({ bank: b.bankNumber, label: dataBankLabel(b) }));
}

// ── instrument ─────────────────────────────────────────────────────────────

/** An instrument file's banks, or null when the text cannot be read as one. */
export function instrumentFileOf(text: string | undefined): InstrumentFile | null {
  if (!text) return null;
  try {
    return parseInstrumentFile(text);
  } catch {
    return null;
  }
}

/** A file whose banks can be chosen between: more than one, each with a number. */
export function hasBankChoice(file: InstrumentFile | null): file is InstrumentFile {
  return !!file && file.banks.length > 1 && file.banks.every((b) => b.bank !== null);
}

/** A number without trailing zeros, to at most `digits` decimals. */
function trim(v: number, digits: number): string {
  return String(Number(v.toFixed(digits)));
}

/** "Bank 3 · 2θ 75° · difC 6106" (TOF), "Bank 2 · λ 1.54 Å" (constant wavelength). */
export function instrumentBankLabel(b: InstrumentBank): string {
  const p = b.parameters;
  const parts = [
    `Bank ${b.bank ?? "–"}`,
    ...(b.extras.twoTheta !== undefined ? [`2θ ${trim(b.extras.twoTheta, 1)}°`] : []),
    p.kind === "tof" ? `difC ${p.difC.toFixed(0)}` : `λ ${trim(p.wavelength, 5)} Å`,
  ];
  return parts.join(" · ");
}

/** The Instrument card's chooser, or null for a one-bank file. */
export function instrumentBankOptions(file: InstrumentFile | null): readonly BankOption[] | null {
  if (!hasBankChoice(file)) return null;
  return file.banks.map((b) => ({ bank: b.bank!, label: instrumentBankLabel(b) }));
}

const unreadBankLabel = (u: UnreadInstrumentBank): string => (u.bank === null ? "One bank" : `Bank ${u.bank}`);

/**
 * The Instrument card's line on the banks an instrument file has that could
 * not be read (their record gives no calibration: a classic GSAS TOF `.prm`'s
 * ICONS, a GSAS-II `difC`, a FullProf D2TOF line), or null when every bank was
 * read. Such a bank is in no chooser and is never applied; the line is why.
 */
export function unreadBanksNote(file: InstrumentFile | null): { readonly line: string; readonly detail: string } | null {
  const unread = file?.unread ?? [];
  if (unread.length === 0) return null;
  const one = unread.length === 1 ? unread[0]! : null;
  return {
    line: one ? `${unreadBankLabel(one)} not read: ${one.reason}.` : `Banks ${unread.map((u) => u.bank ?? "without a number").join(", ")} not read.`,
    detail: [
      ...unread.map((u) => `${unreadBankSentence(u)}.`),
      unread.every((u) => u.record === "ICONS")
        ? "A bank's ICONS record gives its difC, difA and Zero. A value that is missing or is not a plain number is not taken as 0, so such a bank has no calibration: it is not offered and cannot be applied."
        : "A bank needs a difC or a wavelength, and each calibration value it gives must be a plain number: none is cut short, replaced or passed over, so such a bank has no calibration: it is not offered and cannot be applied.",
      "The file's other banks are read as they stand. Correct the record in the file and load it again.",
    ].join(" "),
  };
}

/** get_state's sentence on the same banks (agent/powderTools.ts), or null. */
export function unreadBanksAgentNote(file: InstrumentFile | null): string | null {
  const unread = file?.unread ?? [];
  if (unread.length === 0) return null;
  return `${unread.map((u) => `${unreadBankSentence(u)}.`).join(" ")} ${unread.length === 1 ? "It has" : "They have"} no calibration here and cannot be applied; the file's other banks are read. The user can correct the record in the file and load it again.`;
}

const sameCalibration = (a: InstrumentParameters, b: InstrumentParameters): boolean =>
  a.kind === "tof" && b.kind === "tof" ? a.difC === b.difC && (a.zero ?? 0) === (b.zero ?? 0)
    : a.kind === "constantWavelength" && b.kind === "constantWavelength" ? a.wavelength === b.wavelength && (a.zero ?? 0) === (b.zero ?? 0)
      : false;

/**
 * The bank of the file the page's instrument is: the one recorded with the
 * file, else (a project saved before the bank was recorded, which took the
 * file's last bank) the bank whose calibration the instrument has.
 */
export function currentInstrumentBank(file: InstrumentFile | null, raw: BankedFile | undefined, instrument: InstrumentParameters): InstrumentBank | null {
  if (!file) return null;
  if (raw?.bank !== undefined) {
    const recorded = file.banks.find((b) => b.bank === raw.bank);
    if (recorded) return recorded;
    // The bank taken is one today's reader does not read (a reopened project): the values are no other bank's.
    if (file.unread?.some((u) => u.bank === raw.bank)) return null;
  }
  if (file.banks.length === 1) return file.banks[0]!;
  return file.banks.find((b) => sameCalibration(b.parameters, instrument)) ?? null;
}

/**
 * The bank the page's instrument was read from when get_state and the report
 * have something to say of it, as the Instrument card does: a classic GSAS
 * `.prm`'s (what such a file has beyond the profile GSAS-II reads from it),
 * and any other file's of which a value could not be read. Null for a file
 * read whole that is no `.prm`.
 */
export function prmInstrumentBank(raw: BankedFile | undefined, instrument: InstrumentParameters | null): InstrumentBank | null {
  if (!raw || !instrument) return null;
  const bank = currentInstrumentBank(instrumentFileOf(raw.text), raw, instrument);
  // A reopened project's values may be from before the reader refused one: only those the bank gives today are its.
  const e = bank?.extras;
  return bank && (bank.format === "prm" || ((e?.gsasProfileNotRead !== undefined || e?.gsasNotRead !== undefined) && sameCalibration(bank.parameters, instrument))) ? bank : null;
}

// ── pairing the two ────────────────────────────────────────────────────────

/** What the data on the page say of their bank. */
export interface DataBankRef {
  readonly bank: number;
  /** The DIFC the data file's own comment lines give for this bank, when they do. */
  readonly difC?: number;
}

export function dataBankRef(b: GsasBank | null): DataBankRef | null {
  return b ? { bank: b.bankNumber, ...(b.meta?.difC !== undefined ? { difC: b.meta.difC } : {}) } : null;
}

/** An instrument bank's difC may differ from the data's own DIFC by this fraction before the page says so (calibrations of the same bank differ by under 1 %). */
export const DIFC_TOLERANCE = 0.03;

const difCOf = (b: InstrumentBank): number | undefined => (b.parameters.kind === "tof" ? b.parameters.difC : undefined);
const relDiff = (a: number, b: number): number => Math.abs(a - b) / Math.abs(b);

/**
 * The instrument bank that belongs to the data's bank, or null when the file
 * has none. Paired by bank number; when the data file states its own DIFC, the
 * pairing is checked against it: a same-numbered bank whose difC is more than
 * DIFC_TOLERANCE off is not the data's, and the bank with the closest difC
 * within the tolerance is. (The bank angle is not used: files number and
 * describe their banks differently.)
 *
 * When the file has the data's bank and could not read it (`unread`), no bank
 * is the data's: another bank does not stand in for it because its difC is
 * close. The page then holds Refine until the user chooses (bankFollow.ts).
 */
export function matchingInstrumentBank(file: InstrumentFile, data: DataBankRef | null): InstrumentBank | null {
  if (!data) return null;
  if (file.unread?.some((u) => u.bank === data.bank)) return null;
  const sameNumber = file.banks.find((b) => b.bank === data.bank) ?? null;
  if (data.difC === undefined) return sameNumber;
  const within = (b: InstrumentBank): boolean => difCOf(b) !== undefined && relDiff(difCOf(b)!, data.difC!) <= DIFC_TOLERANCE;
  if (sameNumber && (difCOf(sameNumber) === undefined || within(sameNumber))) return sameNumber;
  const close = file.banks.filter(within).sort((a, b) => relDiff(difCOf(a)!, data.difC!) - relDiff(difCOf(b)!, data.difC!));
  return close[0] ?? null;
}

/** The bank an instrument file opens on: the data's bank when the file has it, else the lowest-numbered bank, as GSAS-II. */
export function openingInstrumentBank(file: InstrumentFile, data: DataBankRef | null): InstrumentBank {
  return matchingInstrumentBank(file, data) ?? defaultInstrumentBank(file);
}

/** A line for the Instrument card when the instrument is not the data bank's, with the bank to offer when the file has the right one. */
export interface BankAdvice {
  /** One plain line. */
  readonly line: string;
  /** The details, behind "?". */
  readonly detail: string;
  /** The bank a button offers to switch to. */
  readonly offer?: BankOption;
}

/** The data's bank, which the instrument file has no bank for, and the bank whose parameters the page holds. */
export interface UncoveredBank {
  readonly dataBank: number;
  /** The instrument bank on the page; null for a one-bank file that numbers none. */
  readonly instrumentBank: number | null;
  /** The banks the file has, by number. */
  readonly fileBanks: readonly number[];
  /** Each numbered bank of the file with its difC, when it has one (time of flight). */
  readonly fileDifC: readonly { readonly bank: number; readonly difC?: number }[];
  /** The data file's own DIFC for its bank, when it states one. */
  readonly dataDifC?: number;
  /** The held bank's difC, when it has one. */
  readonly instrumentDifC?: number;
  /** The file has the data's bank and could not read it: why (InstrumentFile.unread). */
  readonly dataBankUnread?: string;
}

/**
 * The data's bank when the instrument file has none for it (bankAdvice's
 * "No instrument bank for data bank N"): no bank pairs with it by number and
 * DIFC, and a one-bank file is caught only when the data's own DIFC says it
 * is another bank's. A file with a bank that could not be read is not a
 * one-bank file: its one readable bank is not taken for the data's. Null when
 * the file has the bank, or the data name none.
 */
export function uncoveredDataBank(file: InstrumentFile | null, current: InstrumentBank | null, data: DataBankRef | null): UncoveredBank | null {
  if (!file || !current || !data) return null;
  if (matchingInstrumentBank(file, data)) return null;
  const curDifC = difCOf(current);
  const off = data.difC !== undefined && curDifC !== undefined ? relDiff(curDifC, data.difC) : undefined;
  if (file.banks.length === 1 && !file.unread?.length && (off === undefined || off <= DIFC_TOLERANCE)) return null;
  const unread = file.unread?.find((u) => u.bank === data.bank);
  return {
    dataBank: data.bank,
    instrumentBank: current.bank,
    fileBanks: file.banks.map((b) => b.bank).filter((n): n is number => n !== null),
    fileDifC: file.banks.filter((b) => b.bank !== null).map((b) => ({ bank: b.bank!, ...(difCOf(b) !== undefined ? { difC: difCOf(b)! } : {}) })),
    ...(data.difC !== undefined ? { dataDifC: data.difC } : {}),
    ...(curDifC !== undefined ? { instrumentDifC: curDifC } : {}),
    ...(unread ? { dataBankUnread: unread.reason } : {}),
  };
}

/**
 * Whether the instrument on the page belongs to the data's bank. Null when it
 * does, or when the data name no bank. Never switches anything: the card
 * offers the right bank, the user takes it.
 */
export function bankAdvice(file: InstrumentFile | null, current: InstrumentBank | null, data: DataBankRef | null): BankAdvice | null {
  if (!file || !current || !data) return null;
  const match = matchingInstrumentBank(file, data);
  if (match && match.bank === current.bank) return null;
  const curDifC = difCOf(current);
  const dataDifC = data.difC;
  const off = dataDifC !== undefined && curDifC !== undefined ? relDiff(curDifC, dataDifC) : undefined;
  const offText = off !== undefined && off > DIFC_TOLERANCE
    ? ` Its difC ${curDifC!.toFixed(1)} is ${(off * 100).toFixed(off < 0.1 ? 1 : 0)} % from the data's DIFC ${dataDifC!.toFixed(1)}, so peaks are placed at the wrong d.`
    : "";
  const curName = current.bank !== null ? `bank ${current.bank}` : "the file's one bank";
  if (match) {
    return {
      line: `Data are bank ${data.bank}; the instrument is ${curName}.`,
      detail: `The data file's bank ${data.bank} pairs with this instrument file's bank ${match.bank}${dataDifC !== undefined ? " (by bank number, checked against the DIFC the data file states)" : " (the same bank number)"}; the page uses ${curName}.${offText} Nothing is switched for you: use the button, or pick a bank in the list.`,
      offer: { bank: match.bank!, label: `Use bank ${match.bank}` },
    };
  }
  // A one-bank instrument file for data that state no DIFC: nothing to check it against.
  if (!uncoveredDataBank(file, current, data)) return null;
  const banks = file.banks.map((b) => b.bank).filter((n): n is number => n !== null);
  const unread = file.unread?.find((u) => u.bank === data.bank);
  if (unread) {
    return {
      line: `Bank ${data.bank} of the instrument file, the data's bank, was not read: ${unread.reason}.`,
      detail: `Of this instrument file ${banks.length > 1 ? `banks ${banks.join(", ")} are` : `bank ${banks[0] ?? "1"} is`} read, and none stands in for bank ${data.bank}. The page keeps ${curName}'s parameters, which belong to another bank.${offText} Correct the value in the file and load it again, or choose a data bank the file covers.`,
    };
  }
  return {
    line: `No instrument bank for data bank ${data.bank}: ${curName} is not its calibration.`,
    detail: `This instrument file has ${banks.length > 1 ? `banks ${banks.join(", ")}` : "one bank"}${dataDifC !== undefined ? `, none with a difC within ${DIFC_TOLERANCE * 100} % of the data's DIFC ${dataDifC.toFixed(1)}` : `, no bank ${data.bank}`}. The page keeps ${curName}'s parameters, which belong to another bank.${offText} Load the instrument file of this bank, or choose a data bank the file covers.`,
  };
}

// ── what a file has that the page does not use ─────────────────────────────

/** The fixed isotropic microstrain a TOF page starts with (app/powderSpec.ts), ×10⁻⁶. */
const TOF_MICROSTRAIN_SEED = 1500;

/** A classic GSAS `.prm` bank's geometry records, which the calculation does not use. */
export const PRM_GEOMETRY_SENTENCE = "The bank's 2θ and flight path (BNKPAR, FPATH1) and its azimuth (DETAZM) are read and not used in the calculation.";
/** A classic GSAS `.prm` bank with more than one profile set. */
export const PRM_OTHER_SETS_SENTENCE = "The file's other profile sets for this bank (PRCF2 …) are not read: the first set is the bank's, as GSAS-II takes it.";
/** A classic GSAS `.prm` bank with an incident-spectrum function. */
export function prmIncidentSentence(ityp: number): string {
  return `The incident-spectrum function (ITYP ${ityp}) is not applied: GSAS-II divides the data by it when it imports them with this file.`;
}

/** A bank whose profile could not be read: why, and what the page does instead. */
export function prmProfileNotReadSentence(bank: number | null, fault: string, kind: InstrumentParameters["kind"] = "tof"): string {
  return `The profile of ${bank !== null ? `bank ${bank}` : "the file"} is not read: ${fault}. No profile is assembled from part of a set, and a value that is missing or is not a plain number is not taken as 0: the peak shape is the page's own refinable profile, starting from its generic values${kind === "tof" ? " (α₁ = 1.5, β₀ = 0.02)" : ""}. Correct the record in the file and load it again to use the file's profile.`;
}
/** A bank's other values that are not numbers. */
export function prmNotReadSentence(notRead: readonly string[]): string {
  return `Not read, and not taken as 0: ${notRead.join("; ")}.`;
}

export interface UnusedNote {
  /** One plain line: what the file has that the calculation leaves out. */
  readonly line: string;
  /** What happens to each of the file's terms on load, behind "?". */
  readonly detail: string;
}

/** The card's lines on what could not be read of a bank: its profile, and its other values. */
function notReadLines(bank: InstrumentBank): readonly string[] {
  const { gsasProfileNotRead: fault, gsasNotRead: others } = bank.extras;
  return [
    ...(fault !== undefined ? [`${bank.bank !== null ? `Bank ${bank.bank} profile` : "Profile"} not read: ${fault}.`] : []),
    ...(others?.length ? [`Not read: ${others.join("; ")}.`] : []),
  ];
}

/**
 * What the loaded bank has that the calculated pattern does not use, or null
 * when there is nothing of the kind. States what the page does today
 * (app/powderSpec.ts, core/workflow/structureRefinement.ts, core/workflow/powder.ts);
 * it changes none of it.
 */
export function unusedNote(bank: InstrumentBank | null, mustrain: MustrainModel | undefined, held?: InstrumentParameters): UnusedNote | null {
  if (!bank) return null;
  const e = bank.extras;
  const p = bank.parameters;
  const lorentz = ([["X", e.lorentzX], ["Y", e.lorentzY], ["Z", e.lorentzZ]] as const).filter(([, v]) => v !== undefined && v !== 0);
  if (p.kind === "tof") {
    // A FullProf .irf names the same terms its own way: γ = Gam-2·d² + Gam-1·d + Gam-0 is GSAS-II's Y, X, Z.
    const irf = bank.format === "irf";
    // A classic GSAS .prm whose profile function the page has none for (function 2, Ikeda–Carpenter): read, not used.
    const prm = bank.format === "prm";
    // A bank of any file whose profile could not be read (an incomplete row, a value that is not a number): not read, the calibration alone.
    const prmFault = e.gsasProfileNotRead;
    const prmNotRead = e.gsasNotRead ?? [];
    const prmFn = prm && prmFault === undefined && e.gsasFunction !== undefined && p.profileProgram === undefined ? Math.abs(e.gsasFunction) : undefined;
    const lorentzNames = irf ? { X: "Gam-1", Y: "Gam-2", Z: "Gam-0" } : { X: "X", Y: "Y", Z: "Z" };
    const sig1Name = irf ? "Sig-1" : "sig-1";
    // sig-1 has a row only under the generalized (Stephens) microstrain model; otherwise an isotropic microstrain stands in for the d² term.
    const sig1Dropped = (mustrain ?? "isotropic") !== "generalized" && p.sig1 !== undefined && p.sig1 !== 0;
    const items = [
      ...(prmFn !== undefined ? [`the file's TOF profile (GSAS function ${prmFn})`] : []),
      ...(lorentz.length > 0 ? [`Lorentzian ${lorentz.map(([k]) => lorentzNames[k]).join(", ")}`] : []),
      ...(sig1Dropped ? [sig1Name] : []),
      ...(e.pdabc ? [prm ? "the tabulated profile" : "the pdabc table"] : []),
      ...(e.profileTable ? ["the tabulated profile"] : []),
      ...(e.thermal ? ["the thermal branch"] : []),
      ...(e.zeroDecay ? ["ALFBE (all zero)"] : []),
      ...(e.incidentSpectrum !== undefined ? ["the incident spectrum"] : []),
    ];
    if (items.length === 0 && prmFault === undefined && prmNotRead.length === 0) return null;
    const used = prmFault !== undefined && !prm
      ? `Used as read, negative values included, and held fixed until you free them: ${irf ? "Zero, Dtt1 (as difC), Dtt2 (difA) and Dtt_1overD (difB)" : "difC, difA, difB and Zero"}.`
      : irf ? "Used as read, negative values included, and held fixed until you free them: Zero, Dtt1 (as difC), Dtt2 (difA), Dtt_1overD (difB), alph0, alph1, beta0, beta1, Sig-0, Sig-2: the same functions of d as in FullProf's NPROF 9, in µs and Å, no conversion."
      : prm ? "Used as read, negative values included, and held fixed until you free them: difC, difA and Zero (ICONS)."
        : "Used as read, negative values included, and held fixed until you free them: difC, difA, difB, Zero, alpha, beta-0, beta-1, beta-q, sig-0, sig-2, sig-q.";
    const detail = [
      ...(prmFault !== undefined ? [prmProfileNotReadSentence(bank.bank, prmFault)] : []),
      ...(prmNotRead.length > 0 ? [prmNotReadSentence(prmNotRead)] : []),
      ...(prmFn !== undefined ? [`The file's TOF profile is GSAS profile function ${prmFn}${prmFn === 2 ? " (the Ikeda–Carpenter moderator function with a pseudo-Voigt)" : ""}, which the page has no function for: its ${e.gsasUnused?.length ?? 0} coefficients are read and not used, and the peak shape is the page's own refinable profile, starting from its generic values (α₁ = 1.5, β₀ = 0.02).`] : []),
      ...(lorentz.length > 0 ? [`The time-of-flight peak here is two exponentials convolved with a Gaussian, with no Lorentzian part, so the file's ${lorentz.map(([k, v]) => `${lorentzNames[k]} = ${v}`).join(", ")} are read and left out (${irf ? "FullProf adds a Lorentzian of width Gam-2·d² + Gam-1·d + Gam-0" : "GSAS-II adds a Lorentzian of width X·d + Y·d² + Z"}).`] : []),
      ...(sig1Dropped ? [`${sig1Name} = ${p.sig1} is left out while the microstrain model is isotropic: a Gaussian microstrain of ${TOF_MICROSTRAIN_SEED} × 10⁻⁶, held fixed, takes the place of the d² width term. The generalized microstrain model brings the ${sig1Name} row back with the file's value.`] : []),
      ...(e.pdabc ? [prm ? "The tabulated profile (the PAB records) is not read." : "The tabulated profile (pdabc) is not read."] : []),
      ...(e.profileTable ? ["The file's tabulated profile (its LIST_… lines) is not read."] : []),
      ...(e.thermal ? [`${e.thermal} is not used: the page has one TOF-to-d relation, the file's epithermal line.`] : []),
      ...(e.zeroDecay ? ["The ALFBE line is four zeros, which is no peak shape, so the rise and decay start from the page's generic values (α₁ = 1.5, β₀ = 0.02)."] : []),
      ...(e.incidentSpectrum !== undefined ? [prmIncidentSentence(e.incidentSpectrum)] : []),
      used,
      "Where the Gaussian variance of a peak comes out negative it is set to 10⁻⁶ µs².",
      irf ? "TWOTH and TOFRG are read and not used in the calculation." : prm ? PRM_GEOMETRY_SENTENCE : "2-theta, fltPath and Azimuth are read and not used in the calculation.",
      ...(e.otherProfileSets ? [PRM_OTHER_SETS_SENTENCE] : []),
      ...(e.reading ? [`Calibration line: ${e.reading}.`] : []),
    ];
    const line = [
      ...notReadLines(bank),
      ...(items.length > 0 ? [`Not used: ${items.join("; ")}.`] : []),
    ];
    return { line: line.join(" "), detail: detail.join(" ") };
  }
  const z = lorentzZUnused(bank);
  const irf = irfWords(bank, held);
  const lines = [...notReadLines(bank), ...(z ? [z.line] : []), ...(irf?.lines ?? [])];
  if (lines.length === 0) return null;
  return {
    line: lines.join(" "),
    detail: [
      ...(e.gsasProfileNotRead !== undefined ? [prmProfileNotReadSentence(bank.bank, e.gsasProfileNotRead, p.kind)] : []),
      ...(e.gsasNotRead?.length ? [prmNotReadSentence(e.gsasNotRead)] : []),
      ...(z ? [z.sentence] : []),
      ...(irf ? [irf.sentence] : []),
    ].join(" "),
  };
}

/** A number as an instrument line states it: to 10 figures (3.4, not 3.4000000000000004). */
export const figures = (v: number): number => Number(v.toPrecision(10));

/** The Instrument card's line on a constant-wavelength FullProf .irf whose X and Y the page holds. */
export const IRF_RES_LINE = "Read as FullProf's Res = 1: the file's widths are the instrument's.";
/** The same where the page holds the file's U, V and W only (a row without X and Y, a project saved before the page read them). */
export const IRF_RES_LINE_GAUSSIAN = "Read as FullProf's Res = 1: the file's U, V and W are the instrument's.";
/** How the page holds a FullProf .irf's U, V and W. */
export const IRF_GAUSSIAN_SENTENCE = "The page holds U, V and W as the Gaussian FWHM² in centidegrees²: FullProf's are FWHM² in degrees², so × 10⁴ (GSAS-II's U, V and W are of the variance σ², 8 ln 2 times smaller).";
/** How the page holds a FullProf .irf's X and Y, where it holds them. */
export const IRF_LORENTZIAN_SENTENCE = "It holds the Lorentzian X and Y in centidegrees as GSAS-II has them: FullProf's Y (size, × 1/cosθ) as X and its X (strain, × tanθ) as Y, × 100.";
/** A FullProf .irf's lines the Copilot and MCP read beside a Z not used: a value started at the page's bound, the second wavelength's row. */
export function irfNotices(bank: InstrumentBank | null, held: InstrumentParameters | undefined): readonly string[] {
  return (irfWords(bank, held)?.lines ?? []).filter((l) => l !== IRF_RES_LINE && l !== IRF_RES_LINE_GAUSSIAN);
}

/** The card's line on a FullProf .irf with two wavelengths and a second profile row. */
export const IRF_SECOND_ROW_LINE = "The second wavelength's profile row is not used.";

/**
 * The lines and the sentence on a constant-wavelength FullProf .irf's widths,
 * as the page holds them (`held`, the page's instrument): read as FullProf's
 * Res = 1; the X and Y words only where the page holds the file's X and Y; a
 * value outside the page's range and where its term starts instead; the
 * second wavelength's row. Null for any other file.
 */
export function irfWords(bank: InstrumentBank | null, held: InstrumentParameters | undefined): { readonly lines: readonly string[]; readonly sentence: string } | null {
  const p = bank?.parameters;
  if (!bank || bank.format !== "irf" || p?.kind !== "constantWavelength" || p.u === undefined) return null;
  const holdsXY = p.x !== undefined && held?.kind === "constantWavelength" && held.x !== undefined && held.y !== undefined;
  const minus = (v: number): string => String(figures(v)).replace(/^-/, "−");
  return {
    lines: [
      holdsXY ? IRF_RES_LINE : IRF_RES_LINE_GAUSSIAN,
      ...(holdsXY ? (bank.extras.lorentzStart ?? []).map((s) => `FullProf's ${s.fullprof} = ${minus(s.value)}° is outside the page's range; ${s.page} starts at ${minus(s.start)}.`) : []),
      ...(bank.extras.secondWavelengthRow ? [IRF_SECOND_ROW_LINE] : []),
    ],
    sentence: holdsXY ? `${IRF_GAUSSIAN_SENTENCE} ${IRF_LORENTZIAN_SENTENCE}` : IRF_GAUSSIAN_SENTENCE,
  };
}

/**
 * A constant Lorentzian width (Z) the instrument file gives and the page does
 * not use (the page's Lorentzian is X/cosθ + Y·tanθ), in the file's own letter,
 * value and unit: a short line and a sentence. Null where it gives none.
 */
export function lorentzZUnused(bank: InstrumentBank | null): { readonly line: string; readonly sentence: string } | null {
  const z = bank?.extras.lorentzZ;
  if (!bank || z === undefined || z === 0 || bank.parameters.kind !== "constantWavelength") return null;
  const value = bank.format === "irf" ? `FullProf's Z = ${figures(z / 100)}°` : `Z = ${figures(z)} (centidegrees)`;
  return {
    line: `Not used: ${value}.`,
    sentence: `${value}, a constant Lorentzian width, is read and not used: the page's Lorentzian has no constant term.`,
  };
}
