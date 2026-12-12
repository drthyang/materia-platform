/**
 * The instrument values of a reopened project against the instrument file
 * kept with them. A project keeps both: the values as they were read when the
 * file was loaded, and the file's text. The classic GSAS `.prm` reader no
 * longer completes an incomplete record or passes over a value that is not a
 * plain number (parsers/instrument.ts), so a project made before that can hold
 * a calibration or a profile the reader would not give from the same file
 * today. Reopening does not read the file again, and must not: the rows of a
 * saved fit are the session's. So the saved values are checked against today's
 * reading here, and where today's reader refuses what they were read from,
 * the page says so and holds every fit until the user loads the file again.
 * Nothing is changed for them.
 *
 * Only a time-of-flight instrument from a classic GSAS `.prm` is checked: the
 * other readers are as they were, and their projects reopen as before. A
 * project whose file gives more today than was saved (a profile, where an
 * earlier version read the calibration alone) is not held either: nothing it
 * holds is refused.
 *
 * Pure: the page, the report and the Copilot's state call it.
 */

import type { InstrumentParameters } from "@/core/diffraction/instrument";
import { isGsasPrm, parseInstrumentFile, type InstrumentBank, type InstrumentFile } from "@/parsers/instrument";

/** A file as the session keeps it (app/powderSession.ts: rawInstrument). */
interface KeptFile {
  readonly name: string;
  readonly text: string;
  readonly bank?: number;
}

/** The saved instrument values are not what the kept file gives today. */
export interface SavedInstrumentRejected {
  /** Why, as a phrase: `the file is not read (bank 1 not read: ICONS has 2 values …)`. */
  readonly reason: string;
  /** The Instrument card's line, and the reason every fit is off. */
  readonly line: string;
  /** The rest, behind "?". */
  readonly detail: string;
  /** get_state's sentence, and the reason the Copilot's fits are refused. */
  readonly agent: string;
  /** The report's row and an exported file's statement. */
  readonly report: string;
  /** Why the GSAS-II and FullProf bundles are not written. */
  readonly exportStopped: string;
}

type Tof = Extract<InstrumentParameters, { kind: "tof" }>;
const PROFILE_TERMS = ["alpha", "beta0", "beta1", "sig1", "sig2"] as const;
const calibrationText = (p: Tof): string => `difC ${p.difC}, difA ${p.difA ?? 0}, Zero ${p.zero ?? 0}`;
const sameCalibration = (a: Tof, b: Tof): boolean => a.difC === b.difC && (a.difA ?? 0) === (b.difA ?? 0) && (a.zero ?? 0) === (b.zero ?? 0);
const hasFileProfile = (p: Tof): boolean => p.profileProgram !== undefined || PROFILE_TERMS.some((t) => p[t] !== undefined);
const bankName = (b: InstrumentBank): string => (b.bank !== null ? `bank ${b.bank}` : "the file");

/** Why the saved values are not the file's as read today, or null when they are (or the file is not a classic GSAS TOF `.prm`). */
function rejectionReason(raw: KeptFile, saved: Tof): string | null {
  let file: InstrumentFile;
  try {
    file = parseInstrumentFile(raw.text);
  } catch (e) {
    return `the file is not read (${(e instanceof Error ? e.message : String(e)).replace(/^GSAS \.prm: /, "")})`;
  }
  const banks = file.banks.filter((b) => b.format === "prm" && b.parameters.kind === "tof");
  // Read as constant wavelength: not this reader's file.
  if (banks.length === 0) return null;
  const unreadText = file.unread?.length ? `; not read: ${file.unread.map((u) => `bank ${u.bank} (${u.reason})`).join(", ")}` : "";
  let bank: InstrumentBank | undefined;
  if (raw.bank !== undefined) {
    bank = banks.find((b) => b.bank === raw.bank);
    const unread = file.unread?.find((u) => u.bank === raw.bank);
    if (!bank) return unread ? `its bank ${raw.bank} is not read (${unread.reason})` : `it has no bank ${raw.bank}`;
    if (!sameCalibration(bank.parameters as Tof, saved)) return `its bank ${raw.bank} gives ${calibrationText(bank.parameters as Tof)}, and the page holds ${calibrationText(saved)}`;
  } else {
    bank = banks.find((b) => sameCalibration(b.parameters as Tof, saved));
    if (!bank) return `no bank of it gives the calibration the page holds (${calibrationText(saved)})${unreadText}`;
  }
  if (!hasFileProfile(saved)) return null;
  const now = bank.parameters as Tof;
  if (now.profileProgram === undefined) {
    return bank.extras.gsasProfileNotRead !== undefined
      ? `the profile of ${bankName(bank)} is not read (${bank.extras.gsasProfileNotRead}), and the page holds a profile read from it`
      : `${bankName(bank)} gives no profile, and the page holds one read from it`;
  }
  const differ = PROFILE_TERMS.filter((t) => now[t] !== saved[t]);
  return differ.length > 0 || now.profileProgram !== saved.profileProgram
    ? `the profile of ${bankName(bank)} is read differently (${differ.map((t) => `${t} ${now[t] ?? "none"}, saved ${saved[t] ?? "none"}`).join("; ") || "another program's function"})`
    : null;
}

/**
 * The standing of a project's saved instrument values against the instrument
 * file kept with them, or null when the file gives them today (and for every
 * instrument that is not a time-of-flight one from a classic GSAS `.prm`).
 */
export function savedInstrumentRejected(raw: KeptFile | undefined, instrument: InstrumentParameters | null | undefined, instrumentLoaded: boolean): SavedInstrumentRejected | null {
  if (!instrumentLoaded || !raw || !instrument || instrument.kind !== "tof" || !isGsasPrm(raw.text)) return null;
  const reason = rejectionReason(raw, instrument);
  if (reason === null) return null;
  return {
    reason,
    line: `Refine is off: ${raw.name} is not read as this project saved it.`,
    detail: `The instrument values on the page were read from ${raw.name} when this project was made. Read today, ${reason}. A record that is incomplete, or holds a value that is not a plain number, is no longer completed or passed over. The saved values stay on the page as they were saved, and no fit runs on them: Refine, Prefit, the magnetic step's fits and the posterior are off, and the GSAS-II and FullProf bundles are not written. Load the instrument file again, corrected where it is refused (Load instrument…): the page then takes what the file gives. Nothing is changed until you do.`,
    agent: `Refine is held: the instrument values on the page were read from ${raw.name} when this project was made, and the file is not read that way now (${reason}). The calibration and profile shown are the saved ones, not the file's as read today; do not rely on them. The user can load the instrument file again, corrected where it is refused: the page then takes what the file gives.`,
    report: `The instrument values are the ones saved with the project, read from ${raw.name} when it was made; read today, ${reason}. No fit runs on them until the instrument file is loaded again.`,
    exportStopped: `the instrument values on the page are the ones saved with the project, and ${raw.name} is not read that way now (${reason}). Load the instrument file again first.`,
  };
}
