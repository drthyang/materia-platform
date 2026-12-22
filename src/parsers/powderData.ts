/**
 * Parser for two-/three-column powder data: `x y [sigma]`. Blank and comment
 * lines (`#`, `!`) are skipped. The x-unit and radiation are supplied by the
 * caller (from file metadata or the UI), not inferred from the numbers.
 *
 * Time-of-flight abscissae are read as GSAS-II reads them (./tofBins.ts): each
 * value is a bin edge, the point sits at the bin's centre, and the last row is
 * dropped. The intensities are not divided by the bin width (GSAS-II does that
 * for GSAS-format files only). `tofAbscissae: "asWritten"` reads as before
 * 2026-11-30, for the data of projects saved with that reading.
 */

import type { PowderPattern, PowderPoint, PowderXUnit, Radiation } from "@/core/diffraction/types";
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

export function parsePowderData(text: string, opts: PowderParseOptions): PowderPattern {
  const points: PowderPoint[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === "" || line.startsWith("#") || line.startsWith("!")) continue;
    const parts = line.split(/[\s,]+/).map(Number);
    if (parts.length < 2 || Number.isNaN(parts[0]!) || Number.isNaN(parts[1]!)) continue;
    const x = parts[0]!;
    const yObs = parts[1]!;
    const sigma = parts.length >= 3 && !Number.isNaN(parts[2]!) ? parts[2]! : undefined;
    points.push({ x, yObs, ...(sigma !== undefined ? { sigma } : {}) });
  }
  if (opts.xUnit === "tof" && (opts.tofAbscissae ?? TOF_ABSCISSAE) === "binEdges") {
    // GSAS-II: `x = x[:-1] + diff(x)/2`, `y = y[:-1]`.
    const { centre } = tofBinsFromEdges(points.map((p) => p.x));
    points.length = centre.length;
    for (let i = 0; i < centre.length; i++) points[i] = { ...points[i]!, x: centre[i]! };
  }
  return {
    id: opts.id,
    name: opts.name,
    xUnit: opts.xUnit,
    radiation: opts.radiation,
    points,
    ...(opts.wavelength !== undefined ? { wavelength: opts.wavelength } : {}),
  };
}
