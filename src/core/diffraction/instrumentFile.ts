/**
 * An instrument file as it is read: every bank it holds, what each bank gives
 * the calculation (its parameters) and what is read and kept beside them. The
 * readers are in src/parsers/instrument.ts (a GSAS-II `.instprm`, a FullProf
 * `.irf`) and core/diffraction/gsasPrm.ts (a classic GSAS `.prm`). Types only.
 */

import type { InstrumentParameters } from "@/core/diffraction/instrument";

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
  /**
   * A FullProf `.irf`'s Lorentzian value outside the page's range
   * (LORENTZIAN_X_RANGE, LORENTZIAN_Y_RANGE): its letter and value (degrees),
   * and the page's term that starts at the nearest bound instead (centidegrees).
   */
  readonly lorentzStart?: readonly { readonly fullprof: "X" | "Y"; readonly value: number; readonly page: "X" | "Y"; readonly start: number }[];
  /** A FullProf `.irf` with two wavelengths whose second profile row (the λ₂ row, below the first) is not used. */
  readonly secondWavelengthRow?: true;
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
   * Any instrument file (first a classic GSAS TOF `.prm`, hence the name): why
   * the bank gave no profile, as a phrase that starts with the record or the
   * key (`PRCF11 has 2 values, and GSAS function 3 takes bet-1 from the 3rd`,
   * `sig-1 "1e309" is not a finite number`). The bank is its calibration
   * alone; no profile is assembled from part of a set.
   */
  readonly gsasProfileNotRead?: string;
  /**
   * Any instrument file: the bank's other values that are not numbers and are
   * left out (a classic `.prm`'s coefficient the profile does not take, BNKPAR,
   * FPATH1, DETAZM, ITYP; a GSAS-II `2-theta`, a FullProf TWOTH), each as a
   * phrase that starts with its record or key.
   */
  readonly gsasNotRead?: readonly string[];
}

/** A bank whose calibration could not be read: a classic GSAS TOF `.prm`'s ICONS record, a GSAS-II key (`difC`), a FullProf calibration line. */
export interface UnreadInstrumentBank {
  /** The bank's number, as for a bank that is read (InstrumentBank.bank); null when the file gives none. */
  readonly bank: number | null;
  /** The record or key that could not be read. */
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
   * The banks the file has that could not be read (their record gives no
   * calibration), each with the reason;
   * absent when every bank was read. They are not among `banks`: nothing
   * offers or applies them.
   */
  readonly unread?: readonly UnreadInstrumentBank[];
}
