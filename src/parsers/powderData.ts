/**
 * Parser for two-/three-column powder data: `x y [sigma]`. Blank and comment
 * lines (`#`, `!`) are skipped; the columns and decimal commas are read by
 * ./numberTable.ts, which refuses a file that can be read two ways. The x-unit and radiation are supplied by the
 * caller (from file metadata or the UI), not inferred from the numbers.
 *
 * Time-of-flight abscissae are read as GSAS-II reads them (./tofBins.ts): each
 * value is a bin edge, the point sits at the bin's centre, and the last row is
 * dropped. The intensities are not divided by the bin width (GSAS-II does that
 * for GSAS-format files only). `tofAbscissae: "asWritten"` reads as before
 * 2026-11-30, for the data of projects saved with that reading.
 */

import type { PowderPattern, PowderPoint, PowderXUnit, Radiation } from "@/core/diffraction/types";
import { numberedLines, readNumberTable, type LeftOutRow } from "@/parsers/numberTable";
import { TOF_ABSCISSAE, tofBinsFromEdges, type TofAbscissae } from "@/parsers/tofBins";

export interface PowderParseOptions {
  readonly id: string;
  readonly name: string;
  readonly xUnit: PowderXUnit;
  readonly radiation: Radiation;
  readonly wavelength?: number;
  /** The reading of time-of-flight abscissae; default GSAS-II's, `"binEdges"`. Ignored for any other unit. */
  readonly tofAbscissae?: TofAbscissae;
}

export interface PowderDataRead {
  readonly pattern: PowderPattern;
  /**
   * The rows that gave no point, in the file's order (numberTable.ts
   * `leftOutText` says them): a field that is empty, missing or not a number.
   * The row that closes a time-of-flight file's bin edges is not one.
   */
  readonly leftOut: readonly LeftOutRow[];
}

/**
 * Read a powder file, with the rows left out. Throws where the file does not
 * show which character separates its columns (numberTable.ts).
 *
 * In a file whose rows give an error, a row without one is left out: √y for it
 * would weigh it on another scale than the rows beside it.
 */
export function readPowderData(text: string, opts: PowderParseOptions): PowderDataRead {
  const table = readNumberTable(numberedLines(text));
  const x = table.rows.map((r) => (r.fits ? r.values[0] : undefined));
  const y = table.rows.map((r) => (r.fits ? r.values[1] : undefined));
  const sigma = table.rows.map((r) => (r.fits ? r.values[2] : undefined));
  const usable = table.rows.flatMap((_, i) => (x[i] !== undefined && y[i] !== undefined ? [i] : []));
  const withSigma = usable.filter((i) => sigma[i] !== undefined).length;
  const errorsGiven = withSigma > usable.length / 2;
  const complete = (i: number): boolean => x[i] !== undefined && y[i] !== undefined && !(errorsGiven && sigma[i] === undefined);

  let at: readonly (number | undefined)[] = x;
  let closing = -1;
  if (opts.xUnit === "tof" && (opts.tofAbscissae ?? TOF_ABSCISSAE) === "binEdges") {
    // GSAS-II: `x = x[:-1] + diff(x)/2`, `y = y[:-1]`. A row without y is still an edge of the bin
    // before it; the bin before a row without x has no upper edge, and is left out with it.
    at = binCentres(x);
    closing = x.reduce<number>((last, v, i) => (v !== undefined ? i : last), -1);
  }
  const points: PowderPoint[] = [];
  const leftOut: LeftOutRow[] = [];
  table.rows.forEach((r, i) => {
    if (complete(i) && at[i] !== undefined) points.push({ x: at[i]!, yObs: y[i]!, ...(sigma[i] !== undefined ? { sigma: sigma[i]! } : {}) });
    else if (!(i === closing)) leftOut.push({ line: r.line, text: r.text });
  });
  return {
    pattern: {
      id: opts.id,
      name: opts.name,
      xUnit: opts.xUnit,
      radiation: opts.radiation,
      points,
      ...(opts.wavelength !== undefined ? { wavelength: opts.wavelength } : {}),
    },
    leftOut,
  };
}

/** Each bin's centre from the edges as read; undefined for a bin with an edge missing, and for the last edge. */
function binCentres(edges: readonly (number | undefined)[]): (number | undefined)[] {
  const out = new Array<number | undefined>(edges.length).fill(undefined);
  for (let i = 0; i < edges.length; i++) {
    let end = i;
    while (end < edges.length && edges[end] !== undefined) end++;
    if (end > i) tofBinsFromEdges(edges.slice(i, end) as number[]).centre.forEach((c, k) => { out[i + k] = c; });
    i = end;
  }
  return out;
}

/** The pattern alone (`readPowderData` says what was left out). */
export function parsePowderData(text: string, opts: PowderParseOptions): PowderPattern {
  return readPowderData(text, opts).pattern;
}
