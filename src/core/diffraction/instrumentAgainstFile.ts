/**
 * An instrument's values against the instrument file they are said to come
 * from, read as the file is read today. The classic GSAS `.prm` reader no
 * longer completes an incomplete record or passes over a value that is not a
 * plain number (core/diffraction/gsasPrm.ts), so values read from such a file before
 * that (a saved project's, or ones handed to an export beside the file) can be
 * a calibration or a profile the reader would not give from it now.
 *
 * Only a time-of-flight instrument beside a classic GSAS `.prm` is checked. The
 * other readers refuse such values too (THY-133), but values said to come from
 * their files are not checked. Values the file gives more than (a
 * profile today, where only the calibration was taken) are not refused:
 * nothing they hold is.
 *
 * Pure. The page (app/savedInstrument.ts) and every export bundle
 * (core/export/bundle.ts: refinementBundle) call it.
 */

import type { InstrumentParameters } from "@/core/diffraction/instrument";
import { isGsasPrm, readGsasPrmFile } from "@/core/diffraction/gsasPrm";
import type { InstrumentBank, InstrumentFile } from "@/core/diffraction/instrumentFile";

/** An instrument file as it is kept beside the values read from it: its text, and the bank taken when that was recorded. */
export interface KeptInstrumentFile {
  readonly name: string;
  readonly text: string;
  readonly bank?: number;
}

type Tof = Extract<InstrumentParameters, { kind: "tof" }>;
const PROFILE_TERMS = ["alpha", "beta0", "beta1", "sig1", "sig2"] as const;
const calibrationText = (p: Tof): string => `difC ${p.difC}, difA ${p.difA ?? 0}, Zero ${p.zero ?? 0}`;
const sameCalibration = (a: Tof, b: Tof): boolean => a.difC === b.difC && (a.difA ?? 0) === (b.difA ?? 0) && (a.zero ?? 0) === (b.zero ?? 0);
const hasFileProfile = (p: Tof): boolean => p.profileProgram !== undefined || PROFILE_TERMS.some((t) => p[t] !== undefined);
const bankName = (b: InstrumentBank): string => (b.bank !== null ? `bank ${b.bank}` : "the file");

/**
 * Why the instrument's values are not what the file gives as it is read today,
 * as a phrase (`the file is not read (bank 1 not read: ICONS has 2 values …)`),
 * or null when the file gives them, and for every instrument that is not a
 * time-of-flight one beside a classic GSAS `.prm`.
 */
export function instrumentNotFromFile(raw: KeptInstrumentFile | undefined, instrument: InstrumentParameters | null | undefined): string | null {
  if (!raw || !instrument || instrument.kind !== "tof" || !isGsasPrm(raw.text)) return null;
  const held = instrument;
  let file: InstrumentFile;
  try {
    file = readGsasPrmFile(raw.text);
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
    if (!sameCalibration(bank.parameters as Tof, held)) return `its bank ${raw.bank} gives ${calibrationText(bank.parameters as Tof)}, and the values held are ${calibrationText(held)}`;
  } else {
    bank = banks.find((b) => sameCalibration(b.parameters as Tof, held));
    if (!bank) return `no bank of it gives the calibration held (${calibrationText(held)})${unreadText}`;
  }
  if (!hasFileProfile(held)) return null;
  const now = bank.parameters as Tof;
  if (now.profileProgram === undefined) {
    return bank.extras.gsasProfileNotRead !== undefined
      ? `the profile of ${bankName(bank)} is not read (${bank.extras.gsasProfileNotRead}), and the values held include a profile read from it`
      : `${bankName(bank)} gives no profile, and the values held include one read from it`;
  }
  const differ = PROFILE_TERMS.filter((t) => now[t] !== held[t]);
  return differ.length > 0 || now.profileProgram !== held.profileProgram
    ? `the profile of ${bankName(bank)} is read differently (${differ.map((t) => `${t} ${now[t] ?? "none"}, held ${held[t] ?? "none"}`).join("; ") || "another program's function"})`
    : null;
}
