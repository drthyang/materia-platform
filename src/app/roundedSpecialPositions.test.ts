/**
 * Coordinates written with three decimals (specialPositions.ts): an atom at
 * 0.333 0.667, or at x, 2x written 0.156 0.311, is placed on its special
 * position whichever structure file it comes from, and counted as often as the
 * exact atom. An atom left near a special position is named in a warning. What a
 * saved project does: keptSpecialPositions.test.ts.
 */
import { describe, expect, it } from "vitest";
import { nearNote, snapNote } from "@/app/snapNote";
import { nearSpecialPositions } from "@/core/crystal/specialPositions";
import { siteMultiplicity } from "@/core/crystal/symmetry";
import type { StructureModel } from "@/core/crystal/types";
import { nuclearStructureFactorSquared } from "@/core/diffraction/structureFactor";
import { parseCifWithSnaps, parseMagneticCif } from "@/parsers/cif";
import { parseShelxIns } from "@/parsers/shelxIns";

type XYZ = readonly [string, string, string];
const cell = (a: number, c: number, gamma: number): string => `_cell_length_a ${a}\n_cell_length_b ${a}\n_cell_length_c ${c}\n_cell_angle_alpha 90\n_cell_angle_beta 90\n_cell_angle_gamma ${gamma}\n`;
const atom = ([x, y, z]: XYZ): string => `loop_\n_atom_site_label\n_atom_site_type_symbol\n_atom_site_fract_x\n_atom_site_fract_y\n_atom_site_fract_z\n_atom_site_U_iso_or_equiv\nMg1 Mg ${x} ${y} ${z} 0\n`;
const cif = (group: string, xyz: XYZ, a = 3.21, c = 5.21, gamma = 120): string => `data_x\n${cell(a, c, gamma)}_space_group_name_H-M_alt '${group}'\n${atom(xyz)}`;

const P3M1 = ["x,y,z", "-y,x-y,z", "-x+y,-x,z", "y,x,-z", "x-y,-y,-z", "-x,-x+y,-z", "-x,-y,-z", "y,-x+y,-z", "x-y,x,-z", "-y,-x,z", "-x+y,y,z", "x,x-y,z"];
const mcif = (xyz: XYZ): string =>
  `data_x\n${cell(3.21, 5.21, 120)}_space_group_magn.name_BNS "P -3 m 1"\nloop_\n_space_group_symop_magn_operation.id\n_space_group_symop_magn_operation.xyz\n${P3M1.map((o, i) => `${i + 1} ${o},+1`).join("\n")}\n${atom(xyz)}`;
/** P-3m1 as SHELX writes it, one atom. */
const ins = (x: string, y: string, sof: string, fvar = "1"): string =>
  `TITL t\nCELL 0.71073 3.21 3.21 5.21 90 90 120\nZERR 1 0 0 0 0 0 0\nLATT 1\nSYMM -Y,X-Y,Z\nSYMM -X+Y,-X,Z\nSYMM Y,X,-Z\nSYMM X-Y,-Y,-Z\nSYMM -X,-X+Y,-Z\nSFAC MG\nUNIT 2\nFVAR ${fvar}\nMG1 1 ${x} ${y} 0.25 ${sof} 0\nHKLF 4\nEND\n`;

const f2 = (s: StructureModel, h: number, k: number, l: number): number => nuclearStructureFactorSquared(s, { kind: "neutron", wavelength: 1 }, h, k, l);
const times = (s: StructureModel): number => siteMultiplicity(s.spaceGroup.operations, s.sites[0]!.position);
/** Atoms in the cell. */
const count = (s: StructureModel): number => times(s) * s.sites[0]!.occupancy;

/** The structure factors of the structure are those of the exact atom. */
function expectSameAs(s: StructureModel, exact: StructureModel): void {
  expect(times(s)).toBe(times(exact));
  for (const [h, k, l] of [[0, 0, 2], [1, 0, 0], [1, 1, 0], [1, 0, 1]] as const) expect(f2(s, h, k, l)).toBeCloseTo(f2(exact, h, k, l), 6);
}

describe("an atom at 1/3 2/3 written with three decimals counts once", () => {
  const written = [["0.333", "0.667"], ["0.333", "0.666"], ["0.334", "0.667"], ["0.3330", "0.6670"]] as const;

  it("in a CIF: Mg metal's 002 with neutrons is 116, not 1040", () => {
    const exact = parseCifWithSnaps(cif("P 63/m m c", ["1/3", "2/3", "0.25"])).structure;
    expect(f2(exact, 0, 0, 2)).toBeCloseTo(115.5625, 4);
    for (const [x, y] of written) {
      const { structure, snapped } = parseCifWithSnaps(cif("P 63/m m c", [x, y, "0.25"]));
      expectSameAs(structure, exact);
      expect(snapped.map((s) => s.label)).toEqual(["Mg1"]);
      expect(nearSpecialPositions(structure)).toEqual([]);
    }
    // 1/6 1/3 (x, 2x on its mirror), rounded and cut.
    for (const [x, y] of [["0.167", "0.333"], ["0.167", "0.334"], ["0.166", "0.333"]] as const) expect(times(parseCifWithSnaps(cif("P 63/m m c", [x, y, "0.25"])).structure)).toBe(6);
  });

  it("in a magnetic CIF", () => {
    const exact = parseMagneticCif(mcif(["1/3", "2/3", "0.25"])).structure;
    for (const [x, y] of written) {
      const { structure, snapped } = parseMagneticCif(mcif([x, y, "0.25"]));
      expectSameAs(structure, exact);
      expect(snapped).toHaveLength(1);
    }
  });

  it("in a SHELX file, with the occupancy of the position it is placed on", () => {
    const exact = parseShelxIns(ins("0.333333", "0.666667", "10.166667")).structure;
    expect(exact.sites[0]!.occupancy).toBeCloseTo(1, 5);
    for (const [x, y] of written) {
      const { structure, snapped } = parseShelxIns(ins(x, y, "10.166667"));
      expectSameAs(structure, exact);
      expect(snapped).toHaveLength(1);
      expect(structure.sites[0]!.occupancy).toBeCloseTo(1, 5);
    }
    // Held as 10 + x, as SHELXL writes a fixed coordinate.
    expectSameAs(parseShelxIns(ins("10.333", "10.667", "10.166667")).structure, exact);
  });

  it("but a SHELX site tied by a free variable stays as read, with the share of its position as read", () => {
    const { structure, snapped, leftAsRead } = parseShelxIns(ins("21.0", "0.667", "10.166667", "1 0.333"));
    expect(structure.sites[0]!.position).toEqual([0.333, 0.667, 0.25]);
    expect(snapped).toEqual([]);
    expect(leftAsRead).toEqual(["Mg1"]);
    expect(times(structure)).toBe(6);
    expect(structure.sites[0]!.occupancy).toBeCloseTo(1 / 3, 5);
    expect(count(structure)).toBeCloseTo(2, 5);
  });
});

describe("each coordinate counts by its own decimals", () => {
  it.each([["0.0621", 4], ["0.2496", 2], ["0.621", 4], ["0.06213", 4]] as const)("0.333 0.667 %s is counted as 1/3 2/3 is, from each kind of file", (z, n) => {
    const { structure, snapped } = parseCifWithSnaps(cif("P 63/m m c", ["0.333", "0.667", z]));
    expect(structure.sites[0]!.position.slice(0, 2)).toEqual([1 / 3, 2 / 3]);
    expect([times(structure), snapped.length]).toEqual([n, 1]);
    const inP3m1 = [parseMagneticCif(mcif(["0.333", "0.667", z])).structure, parseShelxIns(ins("0.333", "0.667", "10.166667").replace(" 0.25 ", ` ${z} `)).structure];
    expect(inP3m1.map((s) => [times(s), s.sites[0]!.position[2]])).toEqual([[2, Number(z)], [2, Number(z)]]);
    expect(inP3m1[1]!.sites[0]!.occupancy).toBeCloseTo(1, 5);
  });
});

describe("a coordinate with an uncertainty counts by its text", () => {
  const split = (xyz: XYZ) => parseCifWithSnaps(cif("P -1", xyz, 20, 20, 90));
  it("0.0010(2) has four decimals: the atom split about the inversion centre stays split", () => {
    for (const xyz of [["0.0010(2)", "0.0010(2)", "0.0010(2)"], ["0.0011(2)", "0.0010(2)", "0.0010(2)"], ["1.0E-3(2)", "0.0010(2)", "0.0010(2)"]] as const) {
      const { structure, snapped } = split(xyz);
      expect(snapped).toEqual([]);
      expect(times(structure)).toBe(2);
      expect(nearSpecialPositions(structure).map((n) => n.label)).toEqual(["Mg1"]);
    }
    // In a magnetic CIF too: 0.3330(2) is not a rounded third.
    expect(times(parseMagneticCif(mcif(["0.3330(2)", "0.6670(2)", "0.25"])).structure)).toBe(6);
  });

  it("with three decimals, or written without an uncertainty, it is placed as before", () => {
    for (const xyz of [["0.001(1)", "0.001(1)", "0.001(1)"], ["0.0010", "0.0010", "0.0010"], ["0.001000", "0.001000", "0.001000"]] as const) expect(times(split(xyz).structure)).toBe(1);
    expect(times(parseCifWithSnaps(cif("P 63/m m c", ["0.333(1)", "0.667(1)", "0.25"])).structure)).toBe(2);
    expect(times(parseCifWithSnaps(cif("P 63/m m c", ["0.333000", "0.667000", "0.25"])).structure)).toBe(2);
  });
});

describe("a coordinate moves by a unit of its last digit at most, from each kind of file", () => {
  /** P6 and P4 as SHELX writes them, one atom. */
  const polar = (group: "P 6" | "P 4", [x, y, z]: XYZ, sof: string): string =>
    `TITL t\nCELL 0.71073 10 10 10 90 90 ${group === "P 6" ? 120 : 90}\nZERR 1 0 0 0 0 0 0\nLATT -1\n${(group === "P 6" ? ["-Y,X-Y,Z", "-X+Y,-X,Z", "-X,-Y,Z", "Y,-X+Y,Z", "X-Y,X,Z"] : ["-Y,X,Z", "-X,-Y,Z", "Y,-X,Z"]).map((o) => `SYMM ${o}\n`).join("")}SFAC MG\nUNIT 2\nFVAR 1\nMG1 1 ${x} ${y} ${z} ${sof} 0\nHKLF 4\nEND\n`;

  it("0.003 0.002 by a sixfold axis stays six atoms, however many digits the file gives", () => {
    for (const xyz of [["0.003", "0.002", "0.1234"], ["0.0030000000001", "0.0020000000001", "0.1234"]] as const) {
      const at = xyz.map(Number);
      const [c, x] = [parseCifWithSnaps(cif("P 6", xyz, 10, 10)), parseShelxIns(polar("P 6", xyz, "11"))];
      expect([c.structure.sites[0]!.position, c.snapped, times(c.structure)]).toEqual([at, [], 6]);
      expect([x.structure.sites[0]!.position, x.snapped, count(x.structure)]).toEqual([at, [], 6]);
    }
  });

  it("0.3321 0.667 by a threefold axis stays three atoms: sof 11 is occupancy 1, not 1.5; and the text says how many decimals there are", () => {
    const p3 = (x: string, y: string, z = "0.123"): string => polar("P 6", [x, y, z], "11").replace(/SYMM -X,-Y,Z\nSYMM Y,-X\+Y,Z\nSYMM X-Y,X,Z\n/, "");
    const { structure, snapped } = parseShelxIns(p3("0.3321", "0.667"));
    expect(structure.spaceGroup.operations).toHaveLength(3);
    expect([structure.sites[0]!.position, snapped, times(structure), structure.sites[0]!.occupancy]).toEqual([[0.3321, 0.667, 0.123], [], 3, 1]);
    // 0.333(1) was refined to three decimals; 0.3330(1) to four, and then it is no rounded third.
    expect([["0.333(1)", "0.667(1)"], ["0.3330(1)", "0.6670(1)"]].map(([x, y]) => times(parseCifWithSnaps(cif("P 3", [x!, y!, "0.123"])).structure))).toEqual([1, 3]);
  });

  it("the decimals are those of the text in a SHELX file as in a CIF: all of them, and not the zeros a program pads with", () => {
    // Read as a number, 0.33300000000000002 is 0.333; its text has seventeen decimals, and then it is no rounded third.
    const count = (x: string, y: string): number[] => [times(parseShelxIns(polar("P 6", [x, y, "0.1845"], "11")).structure), times(parseCifWithSnaps(cif("P 6", [x, y, "0.1845"])).structure)];
    expect(count("0.333", "0.667")).toEqual([2, 2]);
    expect(count("0.333000", "10.667000")).toEqual([2, 2]);
    expect(count("0.33300000000000002", "0.66700000000000004")).toEqual([6, 6]);
  });

  it("0.0001 0.0006 with a quarter of a site by a fourfold axis is one whole atom on it", () => {
    const { structure } = parseShelxIns(polar("P 4", ["0.0001", "0.0006", "0.1845"], "10.25"));
    expect(structure.sites[0]!.position).toEqual([0, 0, 0.1845]);
    expect([times(structure), structure.sites[0]!.occupancy]).toEqual([1, 1]);
  });
});

describe("two SHELX atoms of one name, one of them tied by a free variable", () => {
  const both = (first: string, second: string) => parseShelxIns(ins("X", "X", "S", "1.0 0.333").replace("MG1 1 X X 0.25 S 0", `RESI 1\nMG1 1 ${first} 0\nRESI 2\nMG1 1 ${second} 0\nRESI 0`));
  const placed = "0.333 0.667 0.25 10.166667", tied = "21.0 0.667 0.75 10.166667", general = "21.0 0.1 0.4 11";
  const atoms = (s: StructureModel) => s.sites.map((q) => siteMultiplicity(s.spaceGroup.operations, q.position) * q.occupancy);

  it.each([["first", [placed, general], 0], ["second", [general, placed], 1]] as const)("the other, %s in the file, is placed and counted twice", (_where, [a, b], i) => {
    const { structure, snapped, leftAsRead } = both(a, b);
    expect(structure.sites[i]!.position).toEqual([1 / 3, 2 / 3, 0.25]);
    expect(atoms(structure)[i]).toBeCloseTo(2, 5);
    expect(atoms(structure)[1 - i]).toBeCloseTo(12, 5);
    expect([snapped.map((s) => s.label), leftAsRead]).toEqual([["Mg1"], []]);
  });

  it("a tied one near its special position stays and is named, once", () => {
    const { structure, snapped, leftAsRead } = both(placed, tied);
    expect(structure.sites.map((s) => s.position)).toEqual([[1 / 3, 2 / 3, 0.25], [0.333, 0.667, 0.75]]);
    atoms(structure).forEach((n) => expect(n).toBeCloseTo(2, 5));
    expect([snapped.map((s) => s.label), leftAsRead]).toEqual([["Mg1"], ["Mg1"]]);
  });
});

describe("the warning for an atom left near a special position", () => {
  it("names an atom written with two decimals, which is not moved", () => {
    const { structure, snapped } = parseCifWithSnaps(cif("P 63/m m c", ["0.33", "0.67", "0.25"]));
    expect(snapped).toEqual([]);
    expect(structure.sites[0]!.position).toEqual([0.33, 0.67, 0.25]);
    const near = nearSpecialPositions(structure);
    expect(near.map((n) => [n.label, n.times, n.special])).toEqual([["Mg1", 6, 2]]);
    expect(nearNote(near)).toBe("1 atom is almost on a special position: Mg1, 0.0321 Å from its own symmetry copy, is counted 6 times in the cell (on the special position: 2). Write its coordinates with more decimals, or ignore this if the atom is truly split.");
    // In a cell so large that the copies are more than 0.1 Å apart, nothing is said.
    expect(nearSpecialPositions(parseCifWithSnaps(cif("P 63/m m c", ["0.33", "0.67", "0.25"], 11)).structure)).toEqual([]);
  });

  it("names a true split site, four or five decimals, and one just beyond the three-decimal limit; none is moved", () => {
    for (const xy of [["0.3313", "0.6687"], ["0.33131", "0.66869"], ["0.332", "0.668"]] as const) {
      const { structure, snapped } = parseCifWithSnaps(cif("P 63/m m c", [xy[0], xy[1], "0.25"]));
      expect(snapped).toEqual([]);
      expect(structure.sites[0]!.position).toEqual([Number(xy[0]), Number(xy[1]), 0.25]);
      expect(nearSpecialPositions(structure).map((n) => n.special)).toEqual([2]);
    }
  });

  it("names an atom moved on one coordinate and still off the position on the others", () => {
    const { structure, snapped } = parseCifWithSnaps(cif("P 63/m m c", ["0.3329", "0.6671", "0.2496"]));
    expect(snapped).toHaveLength(1);
    expect(structure.sites[0]!.position[2]).toBe(0.25);
    expect(nearSpecialPositions(structure).map((n) => [n.times, n.special])).toEqual([[6, 2]]);
  });

  it("is silent on exact special positions, general ones, and after a move", () => {
    for (const xyz of [["1/3", "2/3", "0.25"], ["0.1234", "0.4567", "0.0891"], ["0.156", "0.311", "0.25"]] as const) {
      expect(nearSpecialPositions(parseCifWithSnaps(cif("P 63/m m c", xyz, 5.42)).structure)).toEqual([]);
    }
    expect(nearNote([])).toBeNull();
  });

  it("names at most six, and the red line keeps its words", () => {
    const near = Array.from({ length: 8 }, (_, i) => ({ label: `O${i + 1}`, index: i, distance: 0.0123, times: 12, special: 6 }));
    expect(nearNote(near)).toBe("8 atoms are almost on a special position: O1, 0.0123 Å from its own symmetry copy, is counted 12 times in the cell (on the special position: 6); O2 0.0123 Å, 12 (6); O3 0.0123 Å, 12 (6); O4 0.0123 Å, 12 (6); O5 0.0123 Å, 12 (6); O6 0.0123 Å, 12 (6); and 2 more. Write their coordinates with more decimals, or ignore this if the atoms are truly split.");
    expect(snapNote(parseCifWithSnaps(cif("P 63/m m c", ["0.333", "0.667", "0.25"])).snapped, "mg.cif")).toBe("Placed 1 site exactly on its special position (mg.cif rounds it): Mg1 moved 0.0019 Å.");
  });
});
