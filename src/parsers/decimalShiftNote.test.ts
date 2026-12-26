/** A symmetry list with rounded decimal shifts says so: MATERIA can count its operations wrong. */
import { expect, it } from "vitest";
import { parseCifWithSnaps, parseMagneticCif } from "@/parsers/cif";

const cif = (rows: string[], tag = "_space_group_symop_operation_xyz", symbol = "P 31") => `data_x
_cell_length_a 6
_cell_length_b 6
_cell_length_c 7
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 120
_space_group_name_H-M_alt '${symbol}'
loop_
_space_group_symop_id
${tag}
${rows.map((r, i) => `${i + 1} '${r}'`).join("\n")}
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
Fe1 Fe 0.13 0.27 0.19
`;

it.each(["_space_group_symop_operation_xyz", "_symmetry_equiv_pos_as_xyz"])("names a rounded shift and the number of operations read (%s)", (tag) => {
  const { numberNote } = parseCifWithSnaps(cif(["x,y,z", "-y,x-y,z+0.333", "-x+y,-x,z+0.667"], tag));
  expect(numberNote).toBe("The symmetry list writes shifts as decimals (0.333), and MATERIA can then count wrong. It reads 3 operations. Check that number, or write fractions such as 1/3.");
});

it("says the count that is really used, right or wrong", () => {
  // Nine rows; the obverse centring MATERIA adds does not meet the rounded thirds.
  const thirds = ["", "+0.6667,+0.3333,+0.3333", "+0.3333,+0.6667,+0.6667"].flatMap((t) => ["x,y,z", "-y,x-y,z", "-x+y,-x,z"].map((r) => r.split(",").map((p, i) => p + (t.split(",")[i] ?? "")).join(",")));
  const { structure, numberNote } = parseCifWithSnaps(cif(thirds, undefined, "R 3"));
  expect(numberNote).toContain(`It reads ${structure.spaceGroup.operations.length} operations.`);
});

it("says it for a magnetic list too, beside the other notes", () => {
  const rows = ["x,y,z,+1", "-y,x-y,z+.3333,+1", "-x+y,-x,z+.6667,+1"];
  const { numberNote } = parseMagneticCif(cif(rows, "_space_group_symop_magn_operation.xyz").replace("0.13 0.27", "1/8 0.27"));
  expect(numberNote).toMatch(/^Read Fe1 1\/8 as 0\.125\. The symmetry list writes shifts as decimals \(\.3333\)/);
});

it.each([
  [["x,y,z", "-y,x-y,z+1/3", "-x+y,-x,z+2/3"]],
  [["x,y,z", "-x,-y,z+0.5", "x+0.25,y+0.75,z+0.125"]],
])("says nothing for fractions and exact decimals (%#)", (rows) => {
  expect(parseCifWithSnaps(cif(rows, undefined, "P 1")).numberNote).toBeNull();
});

it("says nothing about a list that was not read", () => {
  const other = (tag: string, end = "") => `loop_\n${tag}\n'x,y,z${end}'\n'-y,x-y,z+0.333${end}'\n'-x+y,-x,z+0.667${end}'\n`;
  const magnetic = "_space_group_symop_magn_operation.xyz";
  // An exact magnetic list is used, the rounded one of the structure is not; and the other way round.
  expect(parseMagneticCif(cif(["x,y,z,+1", "-x,-y,-z,-1"], magnetic) + other("_space_group_symop_operation_xyz")).numberNote).toBeNull();
  expect(parseCifWithSnaps(cif(["x,y,z", "-y,x-y,z+1/3", "-x+y,-x,z+2/3"]) + other(magnetic, ",+1")).numberNote).toBeNull();
  // A tag the reader does not know: the group comes from the symbol.
  expect(parseCifWithSnaps(cif(["x,y,z", "x,y,z+0.333"], "_space_group_symop.operation_xyz", "P 1")).numberNote).toBeNull();
});

it("says it for a rounded magnetic centring", () => {
  const centring = "loop_\n_space_group_symop_magn_centering.xyz\n'x,y,z,+1'\n'x+0.333,y+0.667,z+0.667,+1'\n";
  expect(parseMagneticCif(cif(["x,y,z,+1"], "_space_group_symop_magn_operation.xyz") + centring).numberNote).toContain("(0.333)");
});

const betaRow = "loop_\n_atom_site_aniso_label\n_atom_site_aniso_beta_11\n_atom_site_aniso_beta_22\n_atom_site_aniso_beta_33\n_atom_site_aniso_beta_12\n_atom_site_aniso_beta_13\n_atom_site_aniso_beta_23\nFe1 0.01 0.02 0.03 ? 0.001 0.002\n";

it("gives the number, tensor and shift notes together, for both readers", () => {
  const expected = "Read Fe1 1/8 as 0.125. Converted beta to U for Fe1. Read Fe1 beta_12 as 0. The symmetry list writes shifts as decimals (0.333), and MATERIA can then count wrong. It reads 3 operations. Check that number, or write fractions such as 1/3.";
  const rows = ["x,y,z", "-y,x-y,z+0.333", "-x+y,-x,z+0.667"];
  const text = (tag: string, end = "") => cif(rows.map((r) => r + end), tag).replace("0.13 0.27", "1/8 0.27") + betaRow;
  expect(parseCifWithSnaps(text("_space_group_symop_operation_xyz")).numberNote).toBe(expected);
  expect(parseMagneticCif(text("_space_group_symop_operation_xyz")).numberNote).toBe(expected);
  expect(parseMagneticCif(text("_space_group_symop_magn_operation.xyz", ",+1")).numberNote).toBe(expected);
});

it("fills missing cross terms from the 9 operations of a reverse R group", () => {
  const rows = ["", "+1/3,+2/3,+1/3", "+2/3,+1/3,+2/3"].map((t) => t.split(",")).flatMap((t) => ["x,y,z", "-y,x-y,z", "-x+y,-x,z"].map((r) => r.split(",").map((p, i) => p + (t[i] ?? "")).join(",")));
  // Fe2 is a general position, but would lie on a threefold axis if the obverse centring were added (27 operations).
  const text = cif(rows, undefined, "R 3").replace("Fe1 Fe 0.13 0.27 0.19", "Fe1 Fe 0 0 0.19\nFe2 Fe 2/3 0 0.19")
    + "loop_\n_atom_site_aniso_label\n_atom_site_aniso_U_11\n_atom_site_aniso_U_22\n_atom_site_aniso_U_33\n_atom_site_aniso_U_12\n_atom_site_aniso_U_13\n_atom_site_aniso_U_23\nFe1 0.03 0.03 0.02 ? 0 0\nFe2 0.03 0.03 0.02 ? 0 0\n";
  const { structure, numberNote } = parseCifWithSnaps(text);
  expect(structure.spaceGroup.operations).toHaveLength(9);
  expect(numberNote).toContain("Read Fe2 U_12 as 0. Fe1 U_12 is missing: read as 0.015, as the site's symmetry asks.");
});
