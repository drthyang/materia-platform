/**
 * How the abscissae of a time-of-flight data file become the abscissae of the
 * pattern: GSAS-II's reading, and the reading before it.
 *
 * A TOF powder file lists one time of flight per channel. GSAS-II takes each
 * value as a bin EDGE and puts the point at the bin's centre, for every TOF
 * powder file it reads, whatever the format (GSAS-II v5.11.0, git 46b3d7b:
 * GSASIIscriptable.py `load_pwd_from_reader`, lines 650–663; the same code is
 * in GSASIIdataGUI.py `OnImportPowder`, lines 2156–2167):
 *
 *     if 'T' in Iparm1['Type'][0]:
 *         if not reader.clockWd and reader.GSAS:
 *             reader.powderdata[0] *= 100.        #put back the CW centideg correction
 *         # shift TOF from bin edge to bin center
 *         cw = np.diff(reader.powderdata[0])
 *         reader.powderdata[0] = reader.powderdata[0][:-1]+cw/2.
 *         if reader.GSAS:     #NB: old GSAS wanted intensities*CW even if normalized!
 *             npts = min(len(reader.powderdata[0]),len(reader.powderdata[1]),len(cw))
 *             reader.powderdata[1] = reader.powderdata[1][:npts]/cw[:npts]
 *             reader.powderdata[2] = reader.powderdata[2][:npts]*cw[:npts]**2  #1/var=w at this point
 *         else:       #NB: from topas/fullprof type files
 *             reader.powderdata[1] = reader.powderdata[1][:-1]
 *             reader.powderdata[2] = reader.powderdata[2][:-1]
 *
 * `reader.GSAS` is True for the GSAS-format reader (imports/G2pwd_fxye.py:36)
 * and False for the xye reader (imports/G2pwd_xye.py:36). So with N values
 * x₀ … x_{N−1} in the file:
 *
 *     width  wᵢ = x_{i+1} − xᵢ             (the forward difference: the bin's own width)
 *     centre cᵢ = xᵢ + wᵢ/2                 i = 0 … N−2
 *
 * the last channel, which has no upper edge, is dropped, and a GSAS-format
 * file's Y and esd are divided by wᵢ (its weight 1/σ² multiplied by wᵢ²), with
 * no regard to what its header says. An xye file's Y is not divided.
 *
 * WHY IT MATTERS. An instrument file made with GSAS-II (difC, difA, Zero) was
 * calibrated on abscissae read this way. Used with the values as written, every
 * line sits half a bin early and the cell comes out smaller by half of Δt/t
 * (4.7 × 10⁻⁴ on NOMAD's bank 4: a = 10.3760 Å in place of 10.3808 Å). Whether
 * a given file's values are in truth edges or centres depends on the program
 * that wrote it; GSAS-II reads them all as edges, and MATERIA follows GSAS-II
 * (the owner's decision of 2026-11-30).
 *
 * Symbols → code: xᵢ `edges[i]` (µs); wᵢ `width[i]` (µs); cᵢ `centre[i]` (µs).
 */

import type { TofAbscissae } from "@/core/diffraction/types";

export type { TofAbscissae };

/** The reading of a file loaded now, and of a held file record that does not state one. */
export const TOF_ABSCISSAE: TofAbscissae = "binEdges";

/**
 * The reading of the data of a project file whose `rawData` does not state
 * one: a project saved before 2026-11-30, whose pattern was read as written.
 * The project opens with it stated (app/projectIo.ts), so that another bank
 * or another unit is read again as the pattern on the page was.
 */
export const TOF_ABSCISSAE_SAVED_BEFORE: TofAbscissae = "asWritten";

/** The reading of a held file record (a session's `rawData`): its own, or GSAS-II's when it states none. */
export function tofAbscissaeOf(file: { readonly tofAbscissae?: TofAbscissae } | undefined | null): TofAbscissae {
  return file?.tofAbscissae ?? TOF_ABSCISSAE;
}

/**
 * Bin centres and widths from a file's TOF values read as bin edges: GSAS-II's
 * `x[:-1] + diff(x)/2` and `diff(x)`. N values give N − 1 bins; fewer than two
 * values give none.
 */
export function tofBinsFromEdges(edges: readonly number[]): { centre: number[]; width: number[] } {
  const n = Math.max(edges.length - 1, 0);
  const centre = new Array<number>(n);
  const width = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const w = edges[i + 1]! - edges[i]!;
    width[i] = w;
    centre[i] = edges[i]! + w / 2;
  }
  return { centre, width };
}

/**
 * Bin edges that GSAS-II's reading turns back into the given centres: the
 * inverse of {@link tofBinsFromEdges}, for writing a pattern to a file GSAS-II
 * will read. N centres give N + 1 edges, with
 *
 *     e₀ = c₀ − (c₁ − c₀)/2,        e_{i+1} = 2·cᵢ − eᵢ
 *
 * so that (eᵢ + e_{i+1})/2 = cᵢ for every i, exactly up to rounding. The first
 * edge is a choice (half the first spacing below the first centre); every
 * other follows from it. On evenly or geometrically spaced centres the edges
 * rise steadily. Where points are missing in the middle of a pattern they need
 * not: GSAS-II's centres are right all the same, since it only averages
 * neighbours. One centre gives edges one unit apart about it.
 */
export function tofEdgesForCentres(centres: readonly number[]): number[] {
  const n = centres.length;
  if (n === 0) return [];
  const edges = new Array<number>(n + 1);
  edges[0] = n > 1 ? centres[0]! - (centres[1]! - centres[0]!) / 2 : centres[0]! - 0.5;
  for (let i = 0; i < n; i++) edges[i + 1] = 2 * centres[i]! - edges[i]!;
  return edges;
}
