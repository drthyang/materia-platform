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
 * Only a time-of-flight instrument from a classic GSAS `.prm` is checked. The
 * other readers refuse such values too (THY-133), but a project made from one
 * of their files is not checked and reopens as it was saved. A
 * project whose file gives more today than was saved (a profile, where an
 * earlier version read the calibration alone) is not held either: nothing it
 * holds is refused.
 *
 * The check itself is core/diffraction/instrumentAgainstFile.ts, which every export
 * bundle calls too (core/export/bundle.ts), so no path writes the saved values
 * out as a calibration; this module is the page's wording of it.
 *
 * Pure: the page, the report and the Copilot's state call it.
 */

import type { InstrumentParameters } from "@/core/diffraction/instrument";
import { instrumentNotFromFile, type KeptInstrumentFile } from "@/core/diffraction/instrumentAgainstFile";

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
  /** The report's row. */
  readonly report: string;
}

/**
 * The standing of a project's saved instrument values against the instrument
 * file kept with them, or null when the file gives them today (and for every
 * instrument that is not a time-of-flight one from a classic GSAS `.prm`).
 */
export function savedInstrumentRejected(raw: KeptInstrumentFile | undefined, instrument: InstrumentParameters | null | undefined, instrumentLoaded: boolean): SavedInstrumentRejected | null {
  if (!instrumentLoaded) return null;
  const reason = instrumentNotFromFile(raw, instrument);
  if (reason === null || !raw) return null;
  return {
    reason,
    line: `Refine is off: ${raw.name} is not read as this project saved it.`,
    detail: `The instrument values on the page were read from ${raw.name} when this project was made. Read today, ${reason}. A record that is incomplete, or holds a value that is not a plain number, is no longer completed or passed over. The saved values stay on the page as they were saved, and no fit runs on them: Refine, Prefit, the magnetic step's fits and the posterior are off, and the GSAS-II and FullProf bundles are not written. Load the instrument file again, corrected where it is refused (Load instrument…): the page then takes what the file gives. Nothing is changed until you do.`,
    agent: `Refine is held: the instrument values on the page were read from ${raw.name} when this project was made, and the file is not read that way now (${reason}). The calibration and profile shown are the saved ones, not the file's as read today; do not rely on them. The user can load the instrument file again, corrected where it is refused: the page then takes what the file gives.`,
    report: `The instrument values are the ones saved with the project, read from ${raw.name} when it was made; read today, ${reason}. No fit runs on them until the instrument file is loaded again.`,
  };
}
