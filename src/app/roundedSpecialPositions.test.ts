/**
 * Coordinates written with three decimals (specialPositions.ts): an atom at
 * 0.333 0.667, or at x, 2x written 0.156 0.311, is placed on its special
 * position whichever file it comes from, and counted as often as the exact
 * atom. An atom left near a special position is named in a warning.
 */
import { describe, expect, it } from "vitest";
import { nearNote, snapNote } from "@/app/snapNote";
import { snapProjectStructures } from "@/app/snapOnOpen";
import { nearSpecialPositions } from "@/core/crystal/specialPositions";
import { siteMultiplicity } from "@/core/crystal/symmetry";
import type { StructureModel } from "@/core/crystal/types";
import { nuclearStructureFactorSquared } from "@/core/diffraction/structureFactor";
import type { Workspace } from "@/core/project/types";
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

  it("in a saved project", () => {
    const exact = parseCifWithSnaps(cif("P -3 m 1", ["1/3", "2/3", "0.25"])).structure;
    for (const [x, y] of written) {
      const saved: StructureModel = { ...exact, sites: [{ ...exact.sites[0]!, position: [Number(x), Number(y), 0.25] }] };
      const open = snapProjectStructures([saved], { technique: "powder" } as Workspace);
      expect(open.snapped).toHaveLength(1);
      expectSameAs(open.structures[0]!, exact);
    }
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

  it("names an atom moved on one coordinate and still off the position on the others: 0.2496 says four decimals, so 0.333 and 0.667 are not rounded thirds", () => {
    const { structure, snapped } = parseCifWithSnaps(cif("P 63/m m c", ["0.333", "0.667", "0.2496"]));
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
    const near = Array.from({ length: 8 }, (_, i) => ({ label: `O${i + 1}`, distance: 0.0123, times: 12, special: 6 }));
    expect(nearNote(near)).toBe("8 atoms are almost on a special position: O1, 0.0123 Å from its own symmetry copy, is counted 12 times in the cell (on the special position: 6); O2 0.0123 Å, 12 (6); O3 0.0123 Å, 12 (6); O4 0.0123 Å, 12 (6); O5 0.0123 Å, 12 (6); O6 0.0123 Å, 12 (6); and 2 more. Write their coordinates with more decimals, or ignore this if the atoms are truly split.");
    expect(snapNote(parseCifWithSnaps(cif("P 63/m m c", ["0.333", "0.667", "0.25"])).snapped, "mg.cif")).toBe("Placed 1 site exactly on its special position (mg.cif rounds it): Mg1 moved 0.0019 Å.");
  });
});
