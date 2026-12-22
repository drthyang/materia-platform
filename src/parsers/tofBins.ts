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
 * Symbols → code (core/diffraction/tofBinEdges.ts, where the two functions
 * live): xᵢ `edges[i]` (µs); wᵢ `width[i]` (µs); cᵢ `centre[i]` (µs).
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

export { tofBinsFromEdges, tofEdgesForCentres } from "@/core/diffraction/tofBinEdges";
