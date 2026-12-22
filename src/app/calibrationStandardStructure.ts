/**
 * The calibration standard as a structure (silicon, LaB₆), built from its
 * CIF text: in the app layer, since src/core imports no parser
 * (core/layering.test.ts). The standards themselves, their certified cells and
 * thermal expansion, are core/diffraction/calibrationStandards.ts.
 */
import type { StructureModel } from "@/core/crystal/types";
import type { CalibrationStandard } from "@/core/diffraction/calibrationStandards";
import { parseCif } from "@/parsers/cif";

/** The standard's site parameters the calibration starts from (refined: U_iso; held: the LaB₆ boron x). */
export interface StandardSites {
  /** Starting U_iso per site label (Å²). */
  readonly uiso?: Readonly<Record<string, number>>;
  /** LaB₆ only: the boron x of 6f (x, ½, ½), which symmetry does not fix. Required for LaB₆. */
  readonly boronX?: number;
}

/**
 * The standard as a structure: silicon in Fd-3m (origin 2, Si on 8a), LaB₆ in
 * Pm-3m (La on 1a, ¹¹B on 6f), at the cell given.
 */
export function standardStructure(standard: CalibrationStandard, a: number, sites: StandardSites = {}): StructureModel {
  const u = (label: string, fallback: number): number => sites.uiso?.[label] ?? fallback;
  const head = (sg: string): string => [
    `data_${standard.formula}`,
    `_cell_length_a ${a}`, `_cell_length_b ${a}`, `_cell_length_c ${a}`,
    "_cell_angle_alpha 90", "_cell_angle_beta 90", "_cell_angle_gamma 90",
    `_symmetry_space_group_name_H-M '${sg}'`,
    "loop_", "_atom_site_label", "_atom_site_type_symbol", "_atom_site_fract_x", "_atom_site_fract_y", "_atom_site_fract_z",
    "_atom_site_occupancy", "_atom_site_U_iso_or_equiv",
  ].join("\n");
  if (standard.id === "si640e") {
    return parseCif(`${head("F d -3 m:2")}\nSi1 Si 0.125 0.125 0.125 1 ${u("Si1", 0.006)}\n`, "standard");
  }
  if (sites.boronX === undefined) throw new Error("LaB₆: the boron x of 6f (x, ½, ½) must be given; symmetry does not fix it");
  return parseCif(`${head("P m -3 m")}\nLa1 La 0 0 0 1 ${u("La1", 0.003)}\nB1 11B ${sites.boronX} 0.5 0.5 1 ${u("B1", 0.003)}\n`, "standard");
}
