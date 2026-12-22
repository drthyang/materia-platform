/**
 * Parser for single-crystal reflection intensity tables.
 *
 * Accepts free-form rows, `h k l Iobs [sigma]`, separated by spaces, tabs,
 * semicolons or commas (./numberTable.ts, which refuses a list that can be read
 * two ways). Blank lines and `#`/`!` comment lines are ignored. This covers the common SHELX-style HKL
 * and simple exported reflection lists.
 *
 * The `0 0 0` row. SHELX HKLF files end with an all-zero line (indices and
 * intensity 0, no σ) that terminates the data — never a reflection, so reading
 * stops there. A `0 0 0` row that carries an intensity is the forward beam in a
 * nuclear file (not a Bragg reflection: refining it fits k·|F(000)|² to a
 * meaningless number, and with σ = 0 at unit weight) but the satellite at k
 * itself in a fundamental-indexed magnetic file — so dropping it is opt-in
 * (`skipForwardBeam`); the nuclear loaders ask for it.
 */

import type { SingleCrystalReflection } from "@/core/diffraction/types";
import { numberedLines, readNumberTable, type LeftOutRow } from "@/parsers/numberTable";

export interface HklParseOptions {
  /** Drop `0 0 0` rows that carry an intensity (the forward beam). Default false. */
  readonly skipForwardBeam?: boolean;
}

export interface HklParse {
  readonly reflections: SingleCrystalReflection[];
  /** `0 0 0` rows dropped by `skipForwardBeam` (the all-zero SHELX terminator is not counted). */
  readonly forwardBeamSkipped: number;
  /** Rows that gave no reflection: a field empty, missing or not a number. */
  readonly leftOut: readonly LeftOutRow[];
}

/**
 * SHELX's end of data: h, k, l and the intensity zero, and no σ above 0.
 * Nothing after it is data. The fields are the line's own: between semicolons,
 * else between commas where nothing else separates them, else between spaces,
 * where a comma is a decimal comma ("0 0 0 0,0 0,3" has a σ of 0.3).
 */
function endsData(line: string): boolean {
  const joined = line.trim().replace(/\s*,\s*/g, ",");
  const v = joined.split(joined.includes(";") ? /\s*;\s*/ : /\s/.test(joined) ? /\s+/ : ",").map((t) => (t === "" ? NaN : Number(t.replace(",", "."))));
  return v.length >= 4 && v.slice(0, 4).every((t) => t === 0) && !(v[4]! > 0);
}

export function parseHklRows(text: string, opts: HklParseOptions = {}): HklParse {
  const lines = numberedLines(text);
  const end = lines.findIndex((l) => endsData(l.text));
  const table = readNumberTable(end < 0 ? lines : lines.slice(0, end), { wholeColumns: 3 });
  const usable = table.rows.filter((r) => r.fits && r.values.slice(0, 4).every((v) => v !== undefined));
  // In a list whose rows give σ, one without it is left out: it would be fitted with unit weight.
  const errorsGiven = usable.filter((r) => r.values[4] !== undefined).length > usable.length / 2;
  const reflections: SingleCrystalReflection[] = [];
  const leftOut: LeftOutRow[] = [];
  let forwardBeamSkipped = 0;
  for (const r of table.rows) {
    const [h, k, l, iObs, sigma] = r.values;
    if (!r.fits || h === undefined || k === undefined || l === undefined || iObs === undefined || (errorsGiven && sigma === undefined)) {
      leftOut.push({ line: r.line, text: r.text });
      continue;
    }
    if (h === 0 && k === 0 && l === 0 && opts.skipForwardBeam) { forwardBeamSkipped++; continue; }
    reflections.push({ h, k, l, iObs, ...(sigma !== undefined ? { sigma } : {}) });
  }
  return { reflections, forwardBeamSkipped, leftOut };
}

/** The reflections alone (see `parseHklRows` for the forward-beam drop count). */
export function parseHkl(text: string, opts: HklParseOptions = {}): SingleCrystalReflection[] {
  return parseHklRows(text, opts).reflections;
}
