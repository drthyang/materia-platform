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
 * padding are left out), each with the σ the fit weighs it by. A program that
 * reads the file fits what MATERIA fits.
 */
function fitted(pattern: PowderPattern): { readonly kept: readonly boolean[]; readonly sigma: readonly number[] } {
  const { excluded, sigma } = selectPoints(pattern.points.map((p) => p.yObs), pattern.points);
  return { kept: excluded.map((e) => !e), sigma };
}

/** The abscissae of the points the data files hold, from the first kept point to the last (a program's data span). */
export function writtenAbscissae(pattern: PowderPattern): number[] {
  const { kept } = fitted(pattern);
  const [a, b] = [kept.indexOf(true), kept.lastIndexOf(true)];
  return a < 0 ? [] : pattern.points.slice(a, b + 1).map((p) => p.x);
}

/** An esd so large the point carries no weight (1/σ² = 10⁻²⁰): a point left out between two kept ones in a file of bin edges. */
export const NO_WEIGHT_ESD = 1e10;

function xyeRows(pattern: PowderPattern): string[] {
  const { kept, sigma } = fitted(pattern);
  return pattern.points.flatMap((p, i) => (kept[i] ? [`${p.x} ${p.yObs} ${sigma[i]}`] : []));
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
 */
export function powderDataXye(pattern: PowderPattern): string {
  if (pattern.xUnit !== "tof" || pattern.points.length === 0) return xyeRows(pattern).join("\n") + "\n";
  // The points the fit leaves out: dropped at either end; between kept ones a row stays (its bin keeps the next one's centre in
  // place, as edges do), with no weight.
  const { kept, sigma } = fitted(pattern);
  const first = kept.indexOf(true);
  if (first < 0) return "";
  const last = kept.lastIndexOf(true);
  const edges = tofEdgesForCentres(pattern.points.map((p) => p.x));
  const esd = (i: number): number => (kept[i] ? sigma[i]! : NO_WEIGHT_ESD);
  const rows: string[] = [];
  for (let i = first; i <= last; i++) rows.push(`${edges[i]} ${pattern.points[i]!.yObs} ${esd(i)}`);
  rows.push(`${edges[last + 1]} ${pattern.points[last]!.yObs} ${esd(last)}`);
  return rows.join("\n") + "\n";
}

/**
 * FullProf X / Y / σ data (Ins = 10): the `XYDATA` keyword followed by exactly
 * five header lines, then the three columns — the layout of the POWGEN files
 * FullProf reads (`data/POWGEN_examples/FullProf`).
 */
export function powderDataFullProf(pattern: PowderPattern, title?: string): string {
  const unit = pattern.xUnit === "tof" ? "Time-of-flight (us)" : pattern.xUnit === "twoTheta" ? "2-theta (deg)" : pattern.xUnit;
  const rad = pattern.radiation.kind === "neutron-tof"
    ? "neutron TOF"
    : `${pattern.radiation.kind}, lambda = ${pattern.radiation.wavelength} A`;
  const header = [
    "XYDATA",
    `# ${title ?? pattern.name} - exported by MATERIA Workbench`,
    `# Radiation: ${rad}`,
    `# X-axis: ${unit}`,
    `# Points: ${fitted(pattern).kept.filter(Boolean).length}`,
    `# X              Yobs              Sigma`,
  ];
  return [...header, ...xyeRows(pattern)].join("\n") + "\n";
}

/**
 * Power-of-ten factor that fits single-crystal intensities into SHELX HKLF4's
 * fixed F8.2 columns: down when the largest |I| or σ would overflow 99999.99,
 * up when the data are so small that two decimals would erase them (max < 100).
 * 1 otherwise. Only the refined scale factor absorbs it.
 */
export function hklf4ScaleFactor(dataset: SingleCrystalDataset): number {
  let max = 0;
  for (const r of dataset.reflections) max = Math.max(max, Math.abs(r.iObs), Math.abs(r.sigma ?? 0));
  if (max <= 0 || !Number.isFinite(max)) return 1;
  if (max >= 99999.995) return 10 ** -Math.ceil(Math.log10(max / 99999.99));
  if (max < 100) return 10 ** Math.floor(Math.log10(99999.99 / max));
  return 1;
}

/** SHELX HKLF4 (h k l F² σ, fixed 3I4,2F8.2), 000-terminated — GSAS-II single
 *  crystal. Intensities are multiplied by {@link hklf4ScaleFactor}. */
export function singleCrystalHkl(dataset: SingleCrystalDataset): string {
  const f = hklf4ScaleFactor(dataset);
  const i4 = (n: number) => String(Math.round(n)).padStart(4);
  const f8 = (n: number) => n.toFixed(2).padStart(8);
  const lines = dataset.reflections.map((r) => `${i4(r.h)}${i4(r.k)}${i4(r.l)}${f8(r.iObs * f)}${f8((r.sigma ?? 0) * f)}`);
  lines.push(`${i4(0)}${i4(0)}${i4(0)}${f8(0)}${f8(0)}`); // HKLF4 terminator
  return lines.join("\n") + "\n";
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
