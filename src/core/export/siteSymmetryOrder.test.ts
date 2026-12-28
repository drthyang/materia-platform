/**
 * The order of each atom's site symmetry in the CIFs MATERIA writes
 * (_atom_site_site_symmetry_order), and what it does when a file is read
 * (specialPositions.ts): an atom whose own entry says less symmetry than the
 * position the rule for rounded decimals would give is not moved by that rule.
 */
import { describe, expect, it } from "vitest";
import { buildSpaceGroup } from "@/core/crystal/spaceGroups";
import { siteMultiplicity } from "@/core/crystal/symmetry";
import type { StructureModel } from "@/core/crystal/types";
import { magneticStructureToMcif, structureToCif } from "@/core/export/cif";
import { modeCif } from "@/core/export/modeCif";
import type { MagneticModel } from "@/core/magnetic/types";
import type { Vec3 } from "@/core/math/types";
import type { DistortionModeSet } from "@/core/crystal/distortionModes";
import { cifLoops, parseCifWithSnaps, parseMagneticCif } from "@/parsers/cif";

type Atom = readonly [label: string, element: string, position: Vec3, occupancy: number];
const model = (group: string, gamma: number, ...atoms: Atom[]): StructureModel => ({
  id: "m", name: "m", cell: { a: 4, b: 4, c: 6, alpha: 90, beta: 90, gamma }, spaceGroup: buildSpaceGroup(group),
  sites: atoms.map(([label, element, position, occupancy]) => ({ label, element, position, occupancy, adp: { kind: "isotropic", bIso: 0.4 } })),
});
/** Atoms in the cell, site by site. */
const atoms = (s: StructureModel): number[] => s.sites.map((q) => siteMultiplicity(s.spaceGroup.operations, q.position) * q.occupancy);
const ITEM = "_atom_site_site_symmetry_order";
/** The entries a file states. */
const orders = (text: string): string[] => {
  const loop = cifLoops(text).find((l) => l.headers.includes(ITEM))!;
  return loop.rows.map((r) => r[loop.headers.indexOf(ITEM)]!);
};
/** The file as an earlier MATERIA wrote it: without the column. */
const before = (text: string): string => {
  const at = text.split("\n").filter((l) => /^ {2}_atom_site_[a-zU_]+$/.test(l) && !l.includes("aniso")).findIndex((l) => l.trim() === ITEM);
  return text.split("\n").filter((l) => l.trim() !== ITEM).map((l) => (/^ {2}[A-Z][a-z]?\d+ [A-Z][a-z]? /.test(l) ? `  ${l.trim().split(" ").filter((_, i) => i !== at).join(" ")}` : l)).join("\n");
};
const THIRD = 1 / 3;
/** Fe as a saved project may hold it: a third of an atom at 0.333, 0.667, counted six times; and C, exactly on its place. */
const SAVED = model("P -3 m 1", 120, ["Fe1", "Fe", [0.333, 0.667, 0.25], THIRD], ["C1", "C", [THIRD, 2 * THIRD, 0.75], 1], ["O1", "O", [0, 0, 0], 1], ["N1", "N", [0.1234, 0.2345, 0.3456], 1]);

describe("a CIF MATERIA writes keeps the atoms it was written with", () => {
  it("states each site's order: 12 operations over 6, 2, 1 and 12 places", () => {
    expect(orders(structureToCif(SAVED))).toEqual(["2", "6", "12", "1"]);
    // Centring counted: Fm-3m has 192 operations, and 4 places of its origin.
    expect(orders(structureToCif(model("F m -3 m", 90, ["Na1", "Na", [0, 0, 0], 1], ["Cl1", "Cl", [0.25, 0.25, 0.25], 1])))).toEqual(["48", "24"]);
  });

  it.each([
    ["1/3 of an atom at 0.333 0.667 in P-3m1: 2 atoms", SAVED, [2, 2, 1, 12]],
    ["half an atom at 0.001 0.001 0.001 in P-1: 1 atom", model("P -1", 90, ["Fe1", "Fe", [0.001, 0.001, 0.001], 0.5]), [1]],
    ["a split atom at x, x, 0.12 0.121 in P4mm: 4 atoms", model("P 4 m m", 90, ["Fe1", "Fe", [0.12, 0.121, 0.1845], 0.5]), [4]],
  ] as const)("%s, before and after", (_what, saved, count) => {
    atoms(saved).forEach((n, i) => expect(n).toBeCloseTo(count[i]!, 10));
    const text = structureToCif(saved);
    const { structure, snapped } = parseCifWithSnaps(text);
    atoms(structure).forEach((n, i) => expect(n).toBeCloseTo(count[i]!, 3));
    expect(structure.sites[0]!.position).toEqual(saved.sites[0]!.position);
    expect(snapped.map((s) => s.label)).not.toContain("Fe1");
    // Export, open, export: the same file.
    expect(structureToCif({ ...structure, name: saved.name })).toBe(text);
  });

  it("states the operations that fix the position exactly where the engine's count does not divide the group's order", () => {
    // By the axis of R-3m the engine counts 17 of 36 atoms; 0.0018, 0.001 off it only the identity fixes.
    const saved = model("R -3 m:H", 120, ["Fe1", "Fe", [0.9982, 0.999, 0], 1]);
    expect(atoms(saved)).toEqual([17]);
    const text = structureToCif(saved);
    expect(orders(text)).toEqual(["1"]);
    const { structure, snapped } = parseCifWithSnaps(text);
    expect([structure.sites[0]!.position, snapped, atoms(structure)]).toEqual([[0.9982, 0.999, 0], [], [17]]);
  });

  it("in a magnetic CIF by the operations the file is written with, and in the cell of a k = (0, 0, 1/2)", () => {
    const saved = model("P -3 m 1", 120, ["Fe1", "Fe", [0.333, 0.667, 0.25], THIRD]);
    // P-3 of P-3m1: 6 operations, no mirror, so the same six places have order 1.
    const operations = saved.spaceGroup.operations.filter((o) => ["x,y,z", "-y,x-y,z", "-x+y,-x,z", "-x,-y,-z", "y,-x+y,-z", "x-y,x,-z"].includes(o.xyz.replace(/\s/g, "")));
    expect(operations).toHaveLength(6);
    const magnetic = (k: Vec3): MagneticModel => ({ id: "g", structureId: "m", propagation: [k], operations, moments: [{ siteLabel: "Fe1", frame: "crystallographic", components: [0, 0, 1] }] });
    const text = magneticStructureToMcif(saved, magnetic([0, 0, 0]));
    expect(orders(text)).toEqual(["1"]);
    const back = parseMagneticCif(text).structure;
    expect(back.sites[0]!.position).toEqual([0.333, 0.667, 0.25]);
    expect(atoms(back)[0]).toBeCloseTo(2, 3);
    // Of the cell doubled along c by its own group, which has centred translations; not by the parent's 12.
    const supercell = magneticStructureToMcif(saved, magnetic([0, 0, 0.5]));
    const doubled = parseMagneticCif(supercell).structure;
    expect(atoms(doubled).reduce((s, n) => s + n, 0)).toBeCloseTo(4, 3);
    const own = doubled.spaceGroup.operations;
    expect(orders(supercell)).toEqual(doubled.sites.map((s) => String(own.length / siteMultiplicity(own, s.position))));
    // 0 0 1/2 of the parent is 0 0 1/4 there, on the inversion that the translation makes: 12 operations, 6 of the parent's.
    const half = magneticStructureToMcif(model("P -3 m 1", 120, ["Fe1", "Fe", [0, 0, 0.5], 1]), magnetic([0, 0, 0.5]));
    const middle = parseMagneticCif(half).structure.sites[0]!.position;
    expect(middle.map((v) => Math.min(v, 1 - v))).toEqual([0, 0, 0.25]);
    expect([orders(half), saved.spaceGroup.operations.length / siteMultiplicity(saved.spaceGroup.operations, middle)]).toEqual([["12"], 6]);
    // An incommensurate k: the file lists the operations of the magnetic model in the parent's cell.
    const incommensurate = magneticStructureToMcif(saved, magnetic([0, 0, 0.1234]));
    expect(cifLoops(incommensurate).find((l) => l.headers.some((h) => h.includes("symop")))!.rows).toHaveLength(6);
    expect(orders(incommensurate)).toEqual(["1"]);
  });
});

describe("an atom so near a special position that the engine counts it as on it", () => {
  // The mirror x, 2x of P6mm is 0.0009 away: six atoms for the engine, and only the identity fixes the position.
  const POSITION: Vec3 = [0.0002, 0.0013, 0.123];
  const file = `data_x\n_cell_length_a 4\n_cell_length_b 4\n_cell_length_c 6\n_cell_angle_alpha 90\n_cell_angle_beta 90\n_cell_angle_gamma 120\n_space_group_name_H-M_alt 'P 6 m m'\nloop_\n_atom_site_label\n_atom_site_type_symbol\n_atom_site_fract_x\n_atom_site_fract_y\n_atom_site_fract_z\n_atom_site_occupancy\n${ITEM}\nFe1 Fe .0002 .0013 .123 .625 1\n`;
  const magnetic = (s: StructureModel): string => magneticStructureToMcif(s, { id: "g", structureId: "m", propagation: [[0, 0, 0]], operations: s.spaceGroup.operations, moments: [{ siteLabel: "Fe1", frame: "crystallographic", components: [0, 0, 1] }] });
  const mode = (child: StructureModel): string => modeCif({ child, values: {}, version: "0.0.0", set: { modes: [], bindings: [], parentized: child, parent: { name: "m", cell: child.cell, sites: [], hermannMauguin: "P 6 m m", number: 183, basis: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], origin: [0, 0, 0] } } as unknown as DistortionModeSet });

  it.each([
    ["CIF", structureToCif, (t: string) => parseCifWithSnaps(t).structure],
    ["magnetic CIF", magnetic, (t: string) => parseMagneticCif(t).structure],
    ["mode CIF", mode, (t: string) => parseCifWithSnaps(t).structure],
  ] as const)("stays through a %s: read, written, read and written again", (_what, write, read) => {
    const first = parseCifWithSnaps(file, "m").structure;
    expect(first.sites[0]!.position).toEqual(POSITION);
    const out = write(first), again = { ...read(out), name: first.name };
    expect(orders(out)).toEqual(["1"]);
    expect(again.sites[0]!.position).toEqual(POSITION);
    expect([again.sites[0]!.occupancy, siteMultiplicity(again.spaceGroup.operations, POSITION)]).toEqual([0.625, 6]);
    // But for how a magnetic CIF spells the parent group's name (P 6 m m, then P6mm).
    const text = (t: string): string => t.replace(/^_parent_space_group\.name_H-M_alt.*$/m, "");
    expect(text(write(again))).toBe(text(out));
  });
});

describe("a grey magnetic group", () => {
  it("has the order of its spatial operations: 24 at 1/4 1/4 1/4 in Fm-3m, written and read", () => {
    const saved = model("F m -3 m", 90, ["Fe1", "Fe", [0.25, 0.25, 0.25], 1], ["O1", "O", [0.1557, 0.1557, 0.1557], 1], ["C1", "C", [0.11, 0.23, 0.37], 1]);
    const s: StructureModel = { ...saved, cell: { ...saved.cell, c: 4 } };
    const plain = s.spaceGroup.operations.map((o) => ({ ...o, timeReversal: 1 as const }));
    const written = (operations: NonNullable<MagneticModel["operations"]>): string[] => orders(magneticStructureToMcif(s, { id: "g", structureId: "m", propagation: [[0, 0, 0]], operations, moments: [] }));
    expect(written(plain)).toEqual(["24", "6", "1"]);
    expect(written([...plain, ...plain.map((o) => ({ ...o, timeReversal: -1 as const }))])).toEqual(["24", "6", "1"]);
  });
});

describe("a file's own entry", () => {
  const cif = (group: string, columns: readonly string[], ...rows: string[]): string =>
    `data_x\n_cell_length_a 8\n_cell_length_b 8\n_cell_length_c 9\n_cell_angle_alpha 90\n_cell_angle_beta 90\n_cell_angle_gamma 120\n_space_group_name_H-M_alt '${group}'\nloop_\n_atom_site_label\n_atom_site_fract_x\n_atom_site_fract_y\n_atom_site_fract_z\n${columns.map((c) => `${c}\n`).join("")}${rows.join("\n")}\n`;
  const place = (order: string, item = ITEM): Vec3 => parseCifWithSnaps(cif("P 63/m m c", [item], `Mg1 0.333 0.667 0.25 ${order}`)).structure.sites[0]!.position;
  const EXACT: Vec3 = [THIRD, 2 * THIRD, 0.25], READ: Vec3 = [0.333, 0.667, 0.25];

  it("of less symmetry leaves the atom: 1 to 6 of the 12 at 1/3 2/3 1/4 in P6₃/mmc", () => {
    for (const order of ["1", "2", "3", "4", "6", "+1", "+6", "01"]) expect([order, place(order)]).toEqual([order, READ]);
  });

  it("that agrees, says more, is absent or is no order of the group changes nothing", () => {
    for (const order of ["12", "+12", "24", "?", "+", "++1", ".", "0", "-1", "1.5", "5", "7", "48", "1(1)", "n/a"]) expect([order, place(order)]).toEqual([order, EXACT]);
    // Many files fill the multiplicity items with something else.
    for (const item of ["_atom_site_site_symmetry_multiplicity", "_atom_site_symmetry_multiplicity"]) for (const n of ["1", "2", "12"]) expect(place(n, item)).toEqual(EXACT);
  });

  it("does not hold an atom main places, with four decimals", () => {
    const text = (order: string) => cif("P 63/m m c", [ITEM], `Mg1 0.3333 0.6667 0.25 ${order}`, "O1 0.333 0.667 0.2496 1");
    for (const order of ["1", "12"]) {
      const { structure } = parseCifWithSnaps(text(order));
      expect(structure.sites[0]!.position).toEqual(EXACT);
      // z of the second on its mirror, as on main; the rest as read.
      expect(atoms(structure)).toEqual([2, 6]);
      expect(structure.sites[1]!.position[2]).toBe(0.25);
    }
  });

  it("in a file of a group without operations beyond the identity is nothing to place", () => {
    expect(parseCifWithSnaps(cif("P 1", [ITEM], "Mg1 0.333 0.667 0.25 1")).snapped).toEqual([]);
  });
});

describe("a CIF MATERIA wrote before it stated the orders", () => {
  it("opens as a saved project does: the third of an atom at 0.333 0.667 stays", () => {
    const old = before(structureToCif(SAVED));
    expect(old).not.toContain(ITEM);
    expect(old.split("\n").filter((l) => /^ {2}Fe1 /.test(l))).toEqual(["  Fe1 Fe 0.33300 0.66700 0.25000 0.3333 Uiso 0.00507"]);
    const { structure } = parseCifWithSnaps(old);
    atoms(structure).forEach((n, i) => expect(n).toBeCloseTo([2, 2, 1, 12][i]!, 3));
    // Its atoms with more decimals are placed as they were.
    expect(structure.sites[1]!.position).toEqual([THIRD, 2 * THIRD, 0.75]);
    // Another program's line that begins as MATERIA's does is another program's.
    const line = old.split("\n")[0]!;
    expect(line).toBe("# Generated by the Web Refinement Workbench");
    for (const other of [`${line} Tools`, "# This file was generated by MATERIA Tools", "# This file was generated by MATERIA 0.7.0", "# This file was generated by MATERIA Tools 2 in the mode-CIF form of ISODISTORT 6.12."]) {
      expect([other, parseCifWithSnaps(old.replace(line, other)).structure.sites[0]!.position]).toEqual([other, [THIRD, 2 * THIRD, 0.25]]);
    }
    // Saved with Windows line ends it is MATERIA's still.
    expect(parseCifWithSnaps(old.replace(/\n/g, "\r\n")).structure.sites[0]!.position).toEqual([0.333, 0.667, 0.25]);
    // The same rows from another program are rounded thirds.
    expect(parseCifWithSnaps(old.replace(/^#.*\n/, "")).structure.sites[0]!.position).toEqual([THIRD, 2 * THIRD, 0.25]);
  });

  it("a magnetic CIF and a mode CIF too", () => {
    const old = before(magneticStructureToMcif(SAVED, { id: "g", structureId: "m", propagation: [[0, 0, 0]], moments: [] }));
    expect(old).not.toContain(ITEM);
    expect(parseMagneticCif(old).structure.sites[0]!.position).toEqual([0.333, 0.667, 0.25]);
    const child = model("P -3 m 1", 120, ["Fe1", "Fe", [0.333, 0.667, 0.25], THIRD]);
    const set = { modes: [], bindings: [], parentized: child, parent: { name: "m", cell: child.cell, sites: [], hermannMauguin: "P -3 m 1", number: 164, basis: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], origin: [0, 0, 0] } } as unknown as DistortionModeSet;
    const text = modeCif({ set, child, values: {}, version: "0.0.0" });
    expect(orders(text)).toEqual(["2"]);
    expect(atoms(parseCifWithSnaps(text).structure)[0]).toBeCloseTo(2, 10);
    const row = text.split("\n").find((l) => /^\s*Fe1\s+Fe/.test(l))!;
    const without = text.replace(/^_?_atom_site_site_symmetry_order\n/m, "").replace(row, row.trim().split(/\s+/).slice(0, -1).join(" "));
    expect(without).not.toContain("site_symmetry_order");
    expect(atoms(parseCifWithSnaps(without).structure)[0]).toBeCloseTo(2, 10);
  });
});
