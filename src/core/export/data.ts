/**
 * Diffraction-data writers for the export bundles: powder XYE (GSAS-II), the
 * FullProf XYDATA variant (Ins = 10), single-crystal SHELX HKLF4 (GSAS-II), and
 * FullProf single-crystal `.int`. Pure string producers.
 */

import type { PowderPattern, SingleCrystalDataset, Radiation } from "@/core/diffraction/types";
import { hasSatellites, intRowsOf, sizedIntFormat, writeFullProfInt } from "@/core/export/fullprofInt";
import { tofEdgesForCentres } from "@/core/diffraction/tofBinEdges";
import { selectPoints } from "@/core/refinement/pointSelection";

/** Wavelength for a radiation, or 0 for TOF (which has none). */
export function radiationWavelength(radiation: Radiation): number {
  return radiation.kind === "neutron-tof" ? 0 : radiation.wavelength;
}

/**
 * The points MATERIA fits, as another program should: the selection the fit
 * makes on the whole pattern (refinement/pointSelection.ts: a repeated negative
 * value is a mask, zeros of data that are not raw counts and zeros judged
 * padding are left out), each with the σ the fit weighs it by.
 *
 * The files hold the rows from the first point kept to the last. Points left
 * out at either end are not written; one left out between kept points keeps
 * its row, with an esd of NO_WEIGHT_ESD (a weight of 10⁻²⁰): the rows stay on
 * the pattern's grid (a TOF `.xye` is bin edges, whose bins would otherwise
 * move), and a program's limits or excluded regions fall between written
 * points (FullProf's `.pcr` excludes each such stretch: export/bundle.ts).
 *
 * What a file cannot carry: GSAS-II's `.xye` reader gives a point with y ≤ 0
 * the weight 0, and the value 0, whatever its esd (G2pwd_xye.py), where
 * MATERIA fits it at 1/σ² (a zero of raw counts, a negative value of
 * background-subtracted data). The bundle's build_gpx.py sets GSAS-II's values
 * and weights back to the file's; a bare `.xye` says so in its first line.
 */
function fitted(pattern: PowderPattern): { readonly kept: readonly boolean[]; readonly sigma: readonly number[] } {
  const { excluded, sigma } = selectPoints(pattern.points.map((p) => p.yObs), pattern.points);
  return { kept: excluded.map((e) => !e), sigma };
}

/** The written rows: from the first kept point to the last, each with its esd (NO_WEIGHT_ESD where it is left out). */
function writtenRows(pattern: PowderPattern): { readonly from: number; readonly to: number; readonly esd: (i: number) => number; readonly kept: readonly boolean[] } | null {
  const { kept, sigma } = fitted(pattern);
  const [from, to] = [kept.indexOf(true), kept.lastIndexOf(true)];
  return from < 0 ? null : { from, to, kept, esd: (i) => (kept[i] ? sigma[i]! : NO_WEIGHT_ESD) };
}

/** The abscissae of the points the fit keeps (in the file at their σ), in order. */
export function keptAbscissae(pattern: PowderPattern): number[] {
  const w = writtenRows(pattern);
  return w ? pattern.points.flatMap((p, i) => (i >= w.from && i <= w.to && w.kept[i] ? [p.x] : [])) : [];
}

/** The abscissae of the rows the data files hold, from the first kept point to the last (a program's data span). */
export function writtenAbscissae(pattern: PowderPattern): number[] {
  const w = writtenRows(pattern);
  return w ? pattern.points.slice(w.from, w.to + 1).map((p) => p.x) : [];
}

/**
 * Each stretch of written rows the fit leaves out (between kept points), as
 * an excluded region: from halfway between the last kept point before it and
 * its first row to halfway between its last row and the next kept point.
 */
export function writtenGaps(pattern: PowderPattern): [number, number][] {
  const w = writtenRows(pattern);
  if (!w) return [];
  const x = (i: number): number => pattern.points[i]!.x;
  const gaps: [number, number][] = [];
  for (let i = w.from + 1; i <= w.to; i++) {
    if (w.kept[i]) continue;
    const start = i;
    while (!w.kept[i]) i++;
    gaps.push([(x(start - 1) + x(start)) / 2, (x(i - 1) + x(i)) / 2]);
  }
  return gaps;
}

/** An esd so large the point carries no weight (1/σ² = 10⁻²⁰): a point left out between two kept ones. */
export const NO_WEIGHT_ESD = 1e10;

/** The first line of an `.xye` whose kept points have values at or below 0: what GSAS-II's reader does to them. */
export const XYE_NONPOSITIVE_NOTE = "# MATERIA fits every point here at 1/esd^2, those at y <= 0 too; GSAS-II's .xye reader gives them weight 0 (and y 0). The bundle's build_gpx.py sets GSAS-II's y and weights back to this file's.";

/** The same line of a fit with weights from the calculated curve: the file's esds are not the ones it was fitted with. */
export const XYE_NONPOSITIVE_NOTE_CURVE = "# The esds are those of the observed counts; MATERIA fitted these data with weights from the calculated curve (README.txt). GSAS-II's .xye reader gives the points at y <= 0 weight 0 (and y 0); the bundle's build_gpx.py sets GSAS-II's y and weights back to this file's.";

function xyeRows(pattern: PowderPattern): string[] {
  const w = writtenRows(pattern);
  if (!w) return [];
  const rows: string[] = [];
  for (let i = w.from; i <= w.to; i++) rows.push(`${pattern.points[i]!.x} ${pattern.points[i]!.yObs} ${w.esd(i)}`);
  return rows;
}

/** The header an `.xye` needs: the note, where a kept point has y ≤ 0. */
function xyeHeader(pattern: PowderPattern, byCurve: boolean): string[] {
  const w = writtenRows(pattern);
  return w && pattern.points.some((p, i) => w.kept[i] && p.yObs <= 0) ? [byCurve ? XYE_NONPOSITIVE_NOTE_CURVE : XYE_NONPOSITIVE_NOTE] : [];
}

/**
 * Three-column X / Yobs / esd (GSAS-II XYE).
 *
 * A time-of-flight pattern is written with BIN EDGES in the first column.
 * GSAS-II reads every TOF value as a bin edge and puts the point at the bin's
 * centre (parsers/tofBins.ts), so the pattern's own abscissae, written as they
 * are, would come out half a bin late in GSAS-II. The N points go out as N + 1
 * rows: row i holds the lower edge of point i with its intensity and esd, and
 * one closing row holds the last upper edge, with the last point's values
 * again (GSAS-II drops that row's intensity). GSAS-II then has the points at
 * the pattern's abscissae, and MATERIA reading the file back has the pattern.
 * A file of this kind is not divided by the bin width, in GSAS-II or here.
 *
 * `byCurve`: the fit had weights from the calculated curve, which the header then says; the esds are the observed counts' either way.
 */
export function powderDataXye(pattern: PowderPattern, byCurve = false): string {
  const header = xyeHeader(pattern, byCurve);
  if (pattern.xUnit !== "tof" || pattern.points.length === 0) return [...header, ...xyeRows(pattern)].join("\n") + "\n";
  const w = writtenRows(pattern);
  if (!w) return "";
  const edges = tofEdgesForCentres(pattern.points.map((p) => p.x));
  const rows: string[] = [...header];
  for (let i = w.from; i <= w.to; i++) rows.push(`${edges[i]} ${pattern.points[i]!.yObs} ${w.esd(i)}`);
  rows.push(`${edges[w.to + 1]} ${pattern.points[w.to]!.yObs} ${w.esd(w.to)}`);
  return rows.join("\n") + "\n";
}

/**
 * FullProf X / Y / σ data (Ins = 10): the `XYDATA` keyword followed by exactly
 * five header lines, then the three columns — the layout of the POWGEN files
 * FullProf reads (`data/POWGEN_examples/FullProf`). FullProf weighs every
 * point at 1/σ², y ≤ 0 too.
 */
export function powderDataFullProf(pattern: PowderPattern, title?: string): string {
  const unit = pattern.xUnit === "tof" ? "Time-of-flight (us)" : pattern.xUnit === "twoTheta" ? "2-theta (deg)" : pattern.xUnit;
  const rad = pattern.radiation.kind === "neutron-tof"
    ? "neutron TOF"
    : `${pattern.radiation.kind}, lambda = ${pattern.radiation.wavelength} A`;
  const rows = xyeRows(pattern);
  const header = [
    "XYDATA",
    `# ${title ?? pattern.name} - exported by MATERIA Workbench`,
    `# Radiation: ${rad}`,
    `# X-axis: ${unit}`,
    `# Points: ${rows.length}`,
    `# X              Yobs              Sigma`,
  ];
  return [...header, ...rows].join("\n") + "\n";
}

const F8 = 8;
const f82 = (n: number): string => n.toFixed(2);

/**
 * Power-of-ten factor that fits single-crystal intensities into SHELX HKLF4's
 * fixed F8.2 columns: down until every I and σ has at most eight characters as
 * written (99999.99, and −9999.99, the sign taking one), up when the data are
 * so small that two decimals would erase them (max < 100). 1 otherwise. Only
 * the refined scale factor absorbs it.
 */
export function hklf4ScaleFactor(dataset: SingleCrystalDataset): number {
  // The widest value of each sign: the others fit where these do.
  let [high, low] = [0, 0];
  for (const r of dataset.reflections) {
    high = Math.max(high, r.iObs, Math.abs(r.sigma ?? 0));
    low = Math.min(low, r.iObs);
  }
  const max = Math.max(high, -low);
  if (max <= 0 || !Number.isFinite(max)) return 1;
  let power = max < 100 ? Math.floor(Math.log10(99999.99 / max)) : 0;
  while (f82(high * 10 ** power).length > F8 || f82(low * 10 ** power).length > F8) power--;
  return 10 ** power;
}

/** SHELX HKLF4 (h k l F² σ, fixed 3I4,2F8.2), 000-terminated — GSAS-II single
 *  crystal. Intensities are multiplied by {@link hklf4ScaleFactor}. An index of
 *  more than four characters would run into the next column, and a σ that two
 *  decimals make 0.00 would say the value is exact: both refused. */
export function singleCrystalHkl(dataset: SingleCrystalDataset): string {
  const f = hklf4ScaleFactor(dataset);
  const i4 = (n: number, r: { readonly h: number; readonly k: number; readonly l: number }): string => {
    const text = String(Math.round(n));
    if (text.length > 4) throw new Error(`SHELX .hkl: the index ${text} of ${r.h} ${r.k} ${r.l} does not fit the format's four characters; the file is not written.`);
    return text.padStart(4);
  };
  const f8 = (n: number): string => f82(n).padStart(F8);
  const line = (r: { readonly h: number; readonly k: number; readonly l: number }, i: number, s: number): string => `${i4(r.h, r)}${i4(r.k, r)}${i4(r.l, r)}${f8(i)}${f8(s)}`;
  for (const r of dataset.reflections) {
    const s = r.sigma ?? 0;
    if (s === 0 || Number(f82(s * f)) !== 0) continue;
    const why = f === 1 ? "the format's columns have two decimals" : `the intensities are multiplied by ${Number(f.toPrecision(1))} to fit the format's columns, which have two decimals`;
    throw new Error(`SHELX .hkl: σ = ${s} of ${r.h} ${r.k} ${r.l} would be written 0.00: ${why}; the file is not written.`);
  }
  // The last row ends the data (HKLF4 terminator).
  return [...dataset.reflections.map((r) => line(r, r.iObs * f, (r.sigma ?? 0) * f)), line({ h: 0, k: 0, l: 0 }, 0, 0)].join("\n") + "\n";
}

/** FullProf single-crystal `.int` (h k l F² σ cod). The float columns are sized
 *  to the data (FullProf reads the declared Fortran format), so neither large
 *  counts overflow nor small intensities lose their digits. */
export function singleCrystalInt(dataset: SingleCrystalDataset): string {
  // About the dataset's own k list, or its one k, when it has them.
  const rows = intRowsOf(dataset);
  return writeFullProfInt(rows.reflections, {
    title: "Crystal",
    format: sizedIntFormat(rows.reflections, rows.kVectors !== undefined || hasSatellites(rows.reflections)),
    wavelength: radiationWavelength(dataset.radiation),
    ...(rows.kVectors ? { kVectors: rows.kVectors } : {}),
  });
}
