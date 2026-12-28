import { describe, expect, it } from "vitest";
import { nearSpecialNote } from "@/app/snapNote";
import { formatOperationXyz, siteMultiplicity } from "@/core/crystal/symmetry";
import { buildSpaceGroup } from "@/core/crystal/spaceGroups";
import { nearSpecialSites } from "@/core/crystal/specialPositions";
import { parseCif, parseMagneticCif } from "@/parsers/cif";
import { parseShelxIns } from "@/parsers/shelxIns";

/**
 * Atoms almost on a special position that the engine counts too often there
 * (nearSpecialSites): named on a structure file's load, never moved.
 */
const cell = (a: number, c: number, gamma: number): string => `data_x
_cell_length_a ${a}
_cell_length_b ${a}
_cell_length_c ${c}
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma ${gamma}
`;
const atoms = (rows: readonly string[]): string => `loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
${rows.join("\n")}
`;
const trigonal = (...rows: string[]) => parseCif(`${cell(5, 12, 120)}_space_group_name_H-M_alt 'P 31 1 2'\n${atoms(rows)}`);

describe("atoms almost on a special position", () => {
  it("0.333 0.667 0.334 in P3₁12 is counted 6 times, on the position 3; it stays where the file has it", () => {
    const s = trigonal("Fe1 Fe 0.333 0.667 0.334");
    expect(nearSpecialSites(s)).toEqual([{ label: "Fe1", count: 6, specialCount: 3 }]);
    expect(s.sites[0]!.position).toEqual([0.333, 0.667, 0.334]);
    expect(nearSpecialNote(s)).toBe("Fe1 is almost on a special position: as written in the file it is counted 6 times in the cell, on the position it would be 3. If it belongs there, write that position to four decimals in the file (1/3 as 0.3333) and load it again. If the atom is truly split, ignore this.");
  });

  it("says nothing of an atom exactly on its position, a general one, four decimals, or a copy farther than 0.1 Å", () => {
    expect(nearSpecialNote(trigonal("Fe1 Fe 1/3 2/3 1/3", "Fe2 Fe 0.3333 0.6667 0.3333", "O1 O 0.21 0.38 0.11", "O2 O 0.30 0.66 0.334"))).toBeNull();
  });

  // Far enough from the position that one average, or six, stop short of it. The second count is the position's multiplicity in the
  // International Tables: the 6-fold axis, m-3m, 6/mmm and -43m at the origin, 6mm on the axis.
  it.each([
    ["P 6 m m", 4.875, 7, 120, "0.029 0.008 0.234", 12, 1],
    ["P 6 m m", 5, 7, 120, "0.04 0.011 0.234", 12, 1],
    ["P m -3 m", 8, 8, 90, "0.48843 0.48819 0.50496", 24, 1],
    ["P 6/m m m", 8, 10, 120, "0.018 0.012 0.25", 24, 2],
    ["F m -3 m", 6, 6, 90, "0.018 0.012 0.007", 192, 4],
    ["F d -3 m :1", 10, 10, 90, "0.12132 0.11679 0.13398", 192, 16],
    // Here a copy near at first lies farther than 0.1 Å after the first averages; it still counts.
    ["P m -3 m", 8, 8, 90, "0.01622 0.01205 -0.00394", 48, 1],
    ["P 6/m m m", 3.06, 7.2, 120, "0.013643 -0.033967 0.783396", 24, 2],
  ] as const)("%s, a = %s, c = %s: the second count at %s is the special position's own", (group, a, c, gamma, xyz, count, specialCount) => {
    expect(nearSpecialSites(parseCif(`${cell(a, c, gamma)}_space_group_name_H-M_alt '${group}'\n${atoms([`Fe1 Fe ${xyz}`])}`))).toEqual([{ label: "Fe1", count, specialCount }]);
  });

  // Cells no crystal has, so that a pure translation is shorter than 0.1 Å: its copies share no position.
  it.each([
    ["moves on for ever", 0.15, ["x,y,z", "x+1/2,y,z"]],
    ["settles at once, with the copies apart", 0.25, ["x,y,z", "x+1/3,y,z", "x+2/3,y,z"]],
  ] as const)("no line where the average %s", (_what, a, ops) => {
    const s = parseCif(`${cell(5, 5, 90).replace("length_a 5", `length_a ${a}`)}loop_\n_space_group_symop_operation_xyz\n${ops.map((o) => `'${o}'`).join("\n")}\n${atoms(["Fe1 Fe 0.1 0.2 0.3"])}`);
    expect(siteMultiplicity(s.spaceGroup.operations, s.sites[0]!.position)).toBe(ops.length);
    expect(nearSpecialSites(s)).toEqual([]);
  });

  const listed = (a: number, c: number, ops: readonly string[], xyz: string) =>
    parseCif(`${cell(a, c, 120)}loop_\n_space_group_symop_operation_xyz\n${ops.map((o) => `'${o}'`).join("\n")}\n${atoms([`Fe1 Fe ${xyz}`])}`);

  // P3₁12 with the shifts ⅓ and ⅔ as a file writes them.
  const p3112 = (third: string, twoThirds: string): string[] =>
    ["x,y,z", `-y,x-y,z+${third}`, `-x+y,-x,z+${twoThirds}`, `-y,-x,-z+${twoThirds}`, `-x+y,y,-z+${third}`, "x,x-y,-z"];
  // The same group, two of the shifts written negative.
  const shifted = (third: string, twoThirds: string): string[] =>
    ["x,y,z", `-y,x-y,z-${twoThirds}`, `-x+y,-x,z-${third}`, `-y,-x,-z+${twoThirds}`, `-x+y,y,-z+${third}`, "x,x-y,-z"];
  const magnetic = (a: number, c: number, ops: readonly string[], centring: readonly string[], xyz: string) =>
    parseMagneticCif(`${cell(a, c, 120)}loop_\n_space_group_symop_magn_operation.id\n_space_group_symop_magn_operation.xyz\n${ops.map((o, k) => `${k + 1} ${o},+1`).join("\n")}\n${centring.length ? `loop_\n_space_group_symop_magn_centering.id\n_space_group_symop_magn_centering.xyz\n${centring.map((o, k) => `${k + 1} ${o}`).join("\n")}\n` : ""}${atoms([`Fe1 Fe ${xyz}`])}`).structure;
  const r3m = (third: string, twoThirds: string): string[] =>
    buildSpaceGroup("R -3 m:H").operations.map((op) => formatOperationXyz(op.rotation, op.translation).replace(/2\/3/g, twoThirds).replace(/1\/3/g, third));

  it.each([
    ["0.333", (t: string, w: string) => listed(5, 12, p3112(t, w), "0.14 0.86 0.335"), "0.333", "0.667", 6, 3],
    ["0.333, another atom", (t: string, w: string) => listed(5, 8, p3112(t, w), "0.333 0.667 0.334"), "0.333", "0.667", 6, 3],
    // Here the wrong count on the position (4) still divides the number of operations read (8).
    ["0.33 and 0.66", (t: string, w: string) => listed(5, 12, p3112(t, w), "0.28 0.14 0.002"), "0.33", "0.66", 6, 3],
    ["-0.666 in a magnetic file", (t: string, w: string) => magnetic(5, 8, shifted(t, w), [], "0.1 0.2 0.165"), "0.333", "0.666", 6, 3],
  ] as const)("no line where the file's operations write ⅓ as %s; with ⅓ or 0.3333 the true count", (_what, read, third, twoThirds, count, specialCount) => {
    expect(nearSpecialSites(read(third, twoThirds))).toEqual([]);
    expect(nearSpecialSites(read("1/3", "2/3"))).toEqual([{ label: "Fe1", count, specialCount }]);
    expect(nearSpecialSites(read("0.3333", "0.6667"))).toEqual([{ label: "Fe1", count, specialCount }]);
  });

  it("no line for a magnetic R-3m file with a centring and 0.333 in its operations; with ⅓ the atom loads on the position", () => {
    const read = (t: string, w: string) => magnetic(5.0792, 6.23, r3m(t, w), ["x,y,z,+1", "x,y,z+0.5,-1"], "0.333 0.855 0.167");
    const count = (s: ReturnType<typeof read>): number => siteMultiplicity(s.spaceGroup.operations, s.sites[0]!.position);
    expect(count(read("0.333", "0.667"))).toBe(72);
    expect(nearSpecialSites(read("0.333", "0.667"))).toEqual([]);
    for (const [t, w] of [["1/3", "2/3"], ["0.3333", "0.6667"]] as const) {
      expect(count(read(t, w)), t).toBe(36);
      expect(nearSpecialSites(read(t, w)), t).toEqual([]);
    }
  });

  it("shifts written to four decimals give the line of the exact ones, where the average along a two-fold axis would creep away", () => {
    // R32 with ⅓ as 0.3333: the axis has 9. Without the exact shifts: no line for the first atom, 3 for the second.
    // Through the magnetic reader, which keeps the list as written (see the report for the plain CIF reader).
    const r32 = (xyz: string) => magnetic(5, 13, buildSpaceGroup("R 3 2:H").operations.map((op) =>
      formatOperationXyz(op.rotation, op.translation).replace(/2\/3/g, "0.6667").replace(/1\/3/g, "0.3333")), [], xyz);
    for (const xyz of ["0.081451 0.333067 0.336692", "0.30707 0.666468 0.665992"]) {
      expect(nearSpecialSites(r32(xyz)), xyz).toEqual([{ label: "Fe1", count: 18, specialCount: 9 }]);
    }
  });

  // The engine takes points within 0.001 of a cell edge as one, which is not consistent among several copies: in a large
  // cell it counts 5, 10 or 11 on a position that has 6, 12 and 12, and 5 where it has 6.
  it.each([
    ["P 6 2 2", 73, 36, "0.5 0.0008 0.001"],
    ["P 6/m m m", 65, 10, "0.25 0.0009 0.002"],
    ["P 6/m m m", 65, 10, "0.2 0.001 0.002"],
    ["P -6 2 m", 65, 10, "0.25 0.0009 0.002"],
  ] as const)("no line in %s, a = %s, c = %s at %s, where the engine's count on the position is not a true one", (group, a, c, xyz) => {
    expect(nearSpecialSites(parseCif(`${cell(a, c, 120)}_space_group_name_H-M_alt '${group}'\n${atoms([`Fe1 Fe ${xyz}`])}`))).toEqual([]);
  });

  it("the first average uses the exact shifts too", () => {
    // Magnetic R32 with ⅓ as 0.3333 in its centrings: the two-fold axis has 9; with the shifts as read the line said 3.
    const s = magnetic(4.82, 22, ["x,y,z", "-y,x-y,z", "-x+y,-x,z", "y,x,-z", "x-y,-y,-z", "-x,-x+y,-z"],
      ["x,y,z,+1", "x+0.6667,y+0.3333,z+0.3333,+1", "x+0.3333,y+0.6667,z+0.6667,+1"], "0.321 0.666 0.666");
    expect(nearSpecialSites(s)).toEqual([{ label: "Fe1", count: 18, specialCount: 9 }]);
  });

  it("no line for an atom that is not counted more often than on the position", () => {
    // x,y,z is not the first operation: a copy lies apart from the atom, yet the engine counts one. Written into the
    // structure directly, because a file's load places such an atom on the position.
    const s = listed(5, 7, ["-x+y,-x,z", "x,y,z", "-y,x-y,z", "y,x,-z", "x-y,-y,-z", "-x,-x+y,-z"], "0 0 0");
    const off = { ...s, sites: [{ ...s.sites[0]!, position: [0.000219, 0.00057, 0.000064] as const }] };
    expect(siteMultiplicity(off.spaceGroup.operations, off.sites[0]!.position)).toBe(1);
    expect(nearSpecialSites(off)).toEqual([]);
  });

  it("the advice: the same position to four decimals loads on it", () => {
    const s = trigonal("Fe1 Fe 0.3333 0.6667 0.3333");
    expect(siteMultiplicity(s.spaceGroup.operations, s.sites[0]!.position)).toBe(3);
  });

  it("the advice in a SHELX file: 0.3333 0.6667 loads on the position, with the occupancy it stands for there", () => {
    const ins = (x: string, y: string): string => `TITL x\nCELL 0.71073 4 4 6 90 90 120\nZERR 1 0 0 0 0 0 0\nLATT 1\nSYMM -Y,X-Y,Z\nSYMM -X+Y,-X,Z\nSYMM Y,X,-Z\nSYMM X-Y,-Y,-Z\nSYMM -X,-X+Y,-Z\nSFAC FE\nUNIT 2\nFVAR 1\nFE1 1 ${x} ${y} 0.25 10.166667 0.005\nHKLF 4\nEND\n`;
    const read = (x: string, y: string) => parseShelxIns(ins(x, y)).structure;
    const near = read("0.333", "0.667"), placed = read("0.3333", "0.6667");
    expect(nearSpecialSites(near)).toEqual([{ label: "Fe1", count: 6, specialCount: 2 }]);
    expect(near.sites[0]!.occupancy).toBeCloseTo(1 / 3, 5);
    expect(nearSpecialSites(placed)).toEqual([]);
    expect(siteMultiplicity(placed.spaceGroup.operations, placed.sites[0]!.position)).toBe(2);
    expect(placed.sites[0]!.occupancy).toBeCloseTo(1, 5);
  });

  it("leaves out an atom whose stated multiplicity is the count it has; any other statement changes nothing", () => {
    const read = (tag: string, value: string) => parseCif(`${cell(4, 6, 120)}_space_group_name_H-M_alt 'P -3 m 1'\n${atoms([`Fe1 Fe 0.333 0.667 0.25 0.3333 ${value}`]).replace("_atom_site_fract_z\n", `_atom_site_fract_z\n_atom_site_occupancy\n${tag}\n`)}`);
    const named = [{ label: "Fe1", count: 6, specialCount: 2 }];
    expect(nearSpecialSites(read("_atom_site_site_symmetry_multiplicity", "6"))).toEqual([]);
    // A negative disorder group is no reason to be silent. N1' of COD 4110686 has one, with occupancy 1 and symmetry
    // order 2: the formula needs 4 N in the cell, and 8 are counted.
    for (const [tag, value] of [["_atom_site_site_symmetry_multiplicity", "2"], ["_atom_site_site_symmetry_multiplicity", "?"], ["_atom_site_disorder_group", "-1"], ["_atom_site_disorder_group", "1"], ["_atom_site_disorder_group", "."]] as const) {
      expect(nearSpecialSites(read(tag, value)), `${tag} ${value}`).toEqual(named);
    }
  });

  it("an atom in a SHELX file's negative PART is named, as one in another PART", () => {
    const ins = (part: number): string => `TITL x\nCELL 0.71073 4 4 6 90 90 120\nZERR 1 0 0 0 0 0 0\nLATT 1\nSYMM -Y,X-Y,Z\nSYMM -X+Y,-X,Z\nSYMM Y,X,-Z\nSYMM X-Y,-Y,-Z\nSYMM -X,-X+Y,-Z\nSFAC FE\nUNIT 2\nFVAR 1\nPART ${part}\nFE1 1 0.333 0.667 0.25 10.166667 0.005\nPART 0\nHKLF 4\nEND\n`;
    expect(parseShelxIns(ins(-1)).structure.sites[0]!.disorder?.group).toBe(-1);
    expect(nearSpecialSites(parseShelxIns(ins(-1)).structure)).toHaveLength(1);
    expect(nearSpecialSites(parseShelxIns(ins(1)).structure)).toHaveLength(1);
  });

  it("names up to six atoms with their counts, then how many more, the advice once", () => {
    const rows = Array.from({ length: 8 }, (_, i) => `O${i + 1} O 0.333 0.667 0.334`);
    const advice = "If they belong there, write those positions to four decimals in the file (1/3 as 0.3333) and load it again. If an atom is truly split, ignore this for it.";
    expect(nearSpecialNote(trigonal(...rows.slice(0, 2)))).toBe(`2 atoms are almost on special positions. As written in the file, O1 is counted 6 times in the cell, on the position it would be 3; O2 6, on the position 3. ${advice}`);
    expect(nearSpecialNote(trigonal(...rows))).toMatch(/O6 6, on the position 3; and 2 more\. If they belong/);
    expect(nearSpecialNote(trigonal(...rows))).not.toContain("O7");
  });

  it("gives no counts for a structure the page does not hold (a parent)", () => {
    expect(nearSpecialNote(trigonal("Fe1 Fe 0.333 0.667 0.334"), false)).toMatch(/^Fe1 is almost on a special position: as written in the file it is counted more times in the cell than on that position\. If it belongs there/);
    expect(nearSpecialNote(trigonal("Fe1 Fe 0.333 0.667 0.334", "O1 O 0.333 0.667 0.334"), false)).toMatch(/^2 atoms are almost on special positions and are counted more times in the cell than on them: Fe1, O1\. If they belong there/);
  });

  it("a grey Fm-3m file, each operation listed twice, is read quickly", () => {
    const xyz = buildSpaceGroup(225).operations.map((op) => formatOperationXyz(op.rotation, op.translation));
    expect(xyz).toHaveLength(192);
    const text = (x: string): string => `${cell(5, 5, 90)}loop_
_space_group_symop_magn_operation.id
_space_group_symop_magn_operation.xyz
${["+1", "-1"].flatMap((t) => xyz.map((o) => `${o},${t}`)).map((o, i) => `${i + 1} ${o}`).join("\n")}
${atoms([`Fe1 Fe ${x} ${x} ${x}`])}`;
    const exact = parseMagneticCif(text("0.25")).structure, near = parseMagneticCif(text("0.248")).structure;
    expect(exact.spaceGroup.operations).toHaveLength(384);
    const start = performance.now();
    expect(nearSpecialSites(exact)).toEqual([]);
    expect(nearSpecialSites(near)).toEqual([{ label: "Fe1", count: 32, specialCount: 8 }]);
    expect(performance.now() - start).toBeLessThan(2000);
  }, 10_000);
});
