/**
 * The bundled PDF demo: GaTa4Se8 (lacunar spinel) room-temperature X-ray PDF
 * from NSLS-II 28-ID, fitted with the cubic F-4̄3m average structure — the
 * real-space sibling of the Mn₃Ga Rietveld demo. Ships a CONVERGED snapshot
 * (Rw ≈ 8.14 % over 1.5–28 Å; anisotropic ADPs + δ1/δ2 correlated motion +
 * refined Qdamp/Qbroad) so the demo opens on a finished refinement.
 * Regenerate the snapshot if the engine or the bundled data changes.
 *
 * How (last done 2026-12-13, when THY-130 put the K(r + r′) image term on
 * every row of the Qmax termination; Rw was ≈ 8.12 % before): open the demo
 * with the snapshot as it is (app/pdfPage `pdfPage`, preset values and fit
 * range), free the scale, the cell, every ADP row, δ1, δ2, Qdamp and Qbroad,
 * and press Refine (`pdfFit`) until no row moves. The values below are that
 * fit's, to the last digit.
 */

import type { StructureModel } from "@/core/crystal/types";
import type { PdfPattern } from "@/core/diffraction/types";
import { parseCif } from "@/parsers/cif";
import { parsePdfData } from "@/parsers/pdfData";
import { GATA4SE8_CIF, GATA4SE8_GR } from "@/examples/gata4se8PdfData";

export interface GaTa4Se8PdfExample {
  readonly structure: StructureModel;
  readonly pattern: PdfPattern;
  /** Converged values (id → value), applied after the spec rebuild. */
  readonly refinedParams: Record<string, number>;
  /** The demo's fit window (Å). */
  readonly fitRange: { readonly min: number; readonly max: number };
}

const REFINED_PARAMS: Record<string, number> = {
  "pdfScale": 0.08841178395277619,
  "qdamp": 0.041412809099594536,
  "qbroad": 0.02337025738951533,
  "delta1": 0.927717403160545,
  "delta2": 1.6288191754173447,
  "spdiameter": 0,
  "sratio": 1,
  "rcut": 0,
  "cell_a": 10.368298847527358,
  "U_Ga1_0": 0.010545794014355502,
  "U_Ta1_0": 0.00705622448608905,
  "U_Ta1_1": 0.000580249907659784,
  "U_Se1_0": 0.009513046854463093,
  "U_Se1_1": 0.0001974024229312,
  "U_Se2_0": 0.009660839233836201,
  "U_Se2_1": 0.0009298060916925481,
  "pos_Ta1_0": 0,
  "pos_Se1_0": 0,
  "pos_Se2_0": 0,
  "occ_Ga1": 1,
  "occ_Ta1": 1,
  "occ_Se1": 1,
  "occ_Se2": 1
};

let cached: GaTa4Se8PdfExample | null = null;

export function gata4se8PdfExample(): GaTa4Se8PdfExample {
  if (cached) return cached;
  const structure: StructureModel = { ...parseCif(GATA4SE8_CIF, "gata4se8"), name: "GaTa4Se8" };
  const pattern = parsePdfData(GATA4SE8_GR, { id: "gata4se8-pdf", name: "GaTa4Se8 299 K X-ray PDF (28-ID)" });
  cached = { structure, pattern, refinedParams: REFINED_PARAMS, fitRange: {"min":1.5,"max":28} };
  return cached;
}
