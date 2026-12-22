/**
 * Parser for GSAS-II "export pattern as CSV" files (the `fitted_results.csv`
 * this workbench consumes). Layout:
 *
 *   "limits",<lo>,<hi>
 *   "masked X","X","obs","calc","bkg","diff"
 *   --,<X>,<obs>,<calc>,<bkg>,<diff>
 *   ...
 *
 * `X` is the histogram abscissa — for POWGEN data this is time-of-flight in µs.
 * We keep the observed pattern (for the app to hold) plus GSAS-II's own calc and
 * background curves, so the real Rietveld fit can be shown as a reference overlay.
 * The minimal engine cannot profile-fit TOF, so this is a faithful *view* of the
 * published fit, not a refit.
 */

import type { PowderPattern } from "@/core/diffraction/types";
import type { LeftOutRow } from "@/parsers/numberTable";

export interface GsasCsvPattern {
  /** Observed pattern held by the app (xUnit "tof"). */
  readonly pattern: PowderPattern;
  /** GSAS-II's calculated profile, aligned with `pattern.points`. */
  readonly calc: number[];
  /** GSAS-II's background, aligned with `pattern.points`. */
  readonly background: number[];
  /** Rows that gave no point: X, obs, or a calc or bkg the other rows have, empty or not a number. */
  readonly leftOut: readonly LeftOutRow[];
}

function splitCsv(line: string): string[] {
  return line.split(",").map((s) => s.trim().replace(/^"|"$/g, ""));
}

export function parseGsasCsvPattern(text: string, id: string, name: string): GsasCsvPattern {
  const lines = text.split(/\r?\n/);
  // Locate the column header row (contains "obs" and "calc").
  const headerIdx = lines.findIndex((l) => /(^|,)\s*"?obs"?\s*,/i.test(l) && /calc/i.test(l));
  if (headerIdx < 0) throw new Error("not a GSAS-II CSV pattern (no obs/calc header)");
  const headers = splitCsv(lines[headerIdx]!).map((h) => h.toLowerCase());
  const iX = headers.findIndex((h) => h === "x");
  const iObs = headers.indexOf("obs");
  const iCalc = headers.indexOf("calc");
  const iBkg = headers.indexOf("bkg");
  if (iX < 0 || iObs < 0) throw new Error("GSAS-II CSV missing X/obs columns");

  const points: { x: number; yObs: number; sigma: number }[] = [];
  const calc: number[] = [];
  const background: number[] = [];
  const leftOut: LeftOutRow[] = [];
  // An empty field is no number (Number("") is 0).
  const number = (field: string | undefined): number => (field ? Number(field) : NaN);
  // A calc or bkg column with no number in any row is as good as not there.
  const filled = (column: number): boolean => column >= 0 && lines.slice(headerIdx + 1).some((l) => Number.isFinite(number(splitCsv(l)[column])));
  const [hasCalc, hasBkg] = [filled(iCalc), filled(iBkg)];
  let lastRow = lines.length - 1;
  while (lastRow > headerIdx && !Number.isFinite(number(splitCsv(lines[lastRow]!)[iX]))) lastRow--;
  for (let i = headerIdx + 1; i < lines.length; i++) {
    // Comments, and words below the last row, are no rows.
    if (/^\s*("?[#!].*)?$/.test(lines[i]!) || (i > lastRow && /^\s*"?[a-zµ]/i.test(lines[i]!))) continue;
    const parts = splitCsv(lines[i]!);
    const x = number(parts[iX]);
    const yObs = number(parts[iObs]);
    const yCalc = hasCalc ? number(parts[iCalc]) : 0;
    const yBkg = hasBkg ? number(parts[iBkg]) : 0;
    if (![x, yObs, yCalc, yBkg].every(Number.isFinite) || parts.slice(headers.length).some((f) => f !== "")) {
      leftOut.push({ line: i + 1, text: lines[i]!.trim() });
      continue;
    }
    points.push({ x, yObs, sigma: Math.sqrt(Math.max(yObs, 1)) });
    calc.push(yCalc);
    background.push(yBkg);
  }
  if (points.length < 3) throw new Error("GSAS-II CSV had no usable data rows");

  const pattern: PowderPattern = {
    id,
    name,
    xUnit: "tof",
    radiation: { kind: "neutron-tof" },
    points,
  };
  return { pattern, calc, background, leftOut };
}
