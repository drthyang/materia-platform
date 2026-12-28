import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";
import { parseCif, parseCifWithSnaps, parseMagneticCif } from "@/parsers/cif";
import { snapToSpecialPositions, specialPositionOf, SNAP_TOLERANCE, writtenDecimals } from "@/core/crystal/specialPositions";
import { equivalentPositions } from "@/core/crystal/symmetry";
import { cif } from "@/agent/validation/simulate";
import { MN3GA_CIF } from "@/examples/mn3ga";
import { GATA4SE8_CIF } from "@/examples/gata4se8PdfData";
import { buildSpaceGroup, spaceGroupSettings } from "@/core/crystal/spaceGroups";
import type { StructureModel, SymmetryOperation, UnitCell } from "@/core/crystal/types";
import type { Vec3 } from "@/core/math/types";

/**
 * Snap on load (specialPositions.ts): a site the engine reads as special
 * within its 1e-3 is placed on the special position exactly, the nearest
 * point of it; a site already exact keeps its printed bits; a free site,
 * however near a special position, beyond the tolerance stays as printed.
 */
const repo = (f: string): string => readFileSync(resolve(__dirname, "../../..", f), "utf8");
const third = 1 / 3;

/** A cell the operations keep: hexagonal where a row of a rotation has two entries, else a cube. */
const cellFor = (ops: readonly SymmetryOperation[]): UnitCell => {
  const hexagonal = ops.some((o) => o.rotation.some((row) => row.filter((v) => v !== 0).length > 1));
  return { a: 5, b: 5, c: hexagonal ? 6 : 5, alpha: 90, beta: 90, gamma: hexagonal ? 120 : 90 };
};

describe("snap on load", () => {
  it("the bundled Mn₃Ga CIF: Ga at (0.3333, 0.6667) on (⅓, ⅔), Mn's y = 2x − 1.1e-4 on y = 2x at the nearest point (x = y/2)", () => {
    const { structure, snapped } = parseCifWithSnaps(MN3GA_CIF, "mn3ga");
    expect(snapped.map((s) => s.label)).toEqual(["Mn1", "Ga1"]);
    const mn = structure.sites.find((s) => s.label === "Mn1")!.position;
    const ga = structure.sites.find((s) => s.label === "Ga1")!.position;
    expect(mn[1]).toBe(0.32775);
    expect(mn[0]).toBeCloseTo(0.32775 / 2, 15);
    expect(mn[2]).toBe(0.25);
    expect(ga[0]).toBeCloseTo(third, 15);
    expect(ga[1]).toBeCloseTo(2 * third, 15);
    expect(ga[2]).toBe(0.75);
    // By how much: 5.5e-5 and 3.3e-5 of a cell edge, 3.0e-4 and 3.1e-4 Å.
    expect(snapped.map((s) => s.shift.toExponential(1))).toEqual(["5.5e-5", "3.3e-5"]);
    expect(snapped.map((s) => s.shiftAngstrom.toExponential(1))).toEqual(["3.0e-4", "3.1e-4"]);
    // Every operation that fixes a site within the tolerance now fixes it exactly.
    for (const s of structure.sites) {
      expect(equivalentPositions(structure.spaceGroup.operations, s.position, 1e-12)).toHaveLength(equivalentPositions(structure.spaceGroup.operations, s.position).length);
    }
  });

  it("the same text as examples/mcp/mn3ga.cif, and the 350 K Cmcm CIF's Mn1_1 x = 0.50005 on ½", () => {
    expect(parseCif(repo("examples/mcp/mn3ga.cif"), "m").sites).toEqual(parseCif(MN3GA_CIF, "m").sites);
    const { structure, snapped } = parseCifWithSnaps(repo("examples/mn3ga-350k/Mn3Ga_350K_nuclear.cif"), "c");
    expect(snapped.map((s) => [s.label, s.from[0], s.to[0]])).toEqual([["Mn1_1", 0.50005, 0.5]]);
    expect(structure.sites.find((s) => s.label === "Mn1_1")!.position).toEqual([0.5, 0.66388, 0.75]);
  });

  it("an mCIF snaps under the group it carries (the BNS group's spatial parts)", () => {
    const { structure, snapped } = parseMagneticCif(repo("examples/mn3ga-350k/Mn3Ga_350K_workbench_refined.mcif"), "m");
    expect(snapped.map((s) => s.label)).toEqual(["Mn1_1"]);
    expect(structure.sites.find((s) => s.label === "Mn1_1")!.position[0]).toBe(0.5);
  });

  it("the ZnO validation fixture's 0.33333, 0.66667 on ⅓, ⅔; its free z kept", () => {
    const text = cif("ZnO", [3.2496, 3.2496, 5.2042, 90, 90, 120], "P 63 m c", ["Zn1 Zn 0.33333 0.66667 0 1 0.55", "O1 O 0.33333 0.66667 0.3819 1 0.65"]);
    const { structure, snapped } = parseCifWithSnaps(text, "zno");
    expect(snapped.map((s) => s.label)).toEqual(["Zn1", "O1"]);
    for (const s of structure.sites) {
      expect(s.position[0]).toBeCloseTo(third, 15);
      expect(s.position[1]).toBeCloseTo(2 * third, 15);
    }
    expect(structure.sites.map((s) => s.position[2])).toEqual([0, 0.3819]);
  });

  it("a file already exact is read bit for bit, the very same object (the GaTa₄Se₈ demo)", () => {
    const s = parseCif(GATA4SE8_CIF, "g");
    const again = snapToSpecialPositions(s);
    expect(again.snapped).toEqual([]);
    expect(again.structure).toBe(s);
  });

  it("a free site near a special position is not snapped beyond the tolerance: the engine's own reading decides", () => {
    // P6₃/mmc, 6h (x, 2x, ¼): Mn's y off 2x by 1.1e-4 snaps (its mirror image is 2.2e-4 away);
    // off by 2e-3 it is a free 12k-like site the engine counts as general, and stays as printed.
    const sg = buildSpaceGroup("P 63/m m c");
    const at = (y: number, z = 0.25): StructureModel => ({
      id: "t", name: "t", cell: { a: 5.42, b: 5.42, c: 4.38, alpha: 90, beta: 90, gamma: 120 }, spaceGroup: sg,
      sites: [{ label: "Mn1", element: "Mn", position: [0.16393, y, z], occupancy: 1, adp: { kind: "isotropic", bIso: 0.5 } }],
    });
    const ops = sg.operations;
    expect(specialPositionOf(ops, [0.16393, 0.32775, 0.25], cellFor(ops))).not.toBeNull();
    for (const [y, z] of [[0.32786 + 0.002, 0.25], [0.32786, 0.2508], [0.32786 - 0.0015, 0.25]] as const) {
      const pos: [number, number, number] = [0.16393, y, z];
      // The engine reads it as less special than the position it is near …
      expect(equivalentPositions(ops, pos).length).toBeGreaterThan(equivalentPositions(ops, [0.16393, 0.32786, 0.25]).length);
      // … and the snap leaves it where the file puts it.
      const r = snapToSpecialPositions(at(y, z));
      expect(r.snapped).toEqual([]);
      expect(r.structure.sites[0]!.position).toEqual(pos);
    }
    // z = 0.2504: its mirror image (z = 0.2496) is 8e-4 away, within the engine's 1e-3: on the mirror.
    expect(snapToSpecialPositions(at(0.32786, 0.2504)).structure.sites[0]!.position[2]).toBe(0.25);
    expect(SNAP_TOLERANCE).toBe(1e-3);
  });

  it("tied coordinates hold exactly in floating point: F-43m 16e (x, x+½, x+½) printed 1e-6 off, and P6₃/mmc 6h y = 2x", () => {
    // The user's GaTa₄Se₈ Se17: (0.384737, 0.884736, 0.884736), one coordinate rounded 1e-6 off 16e.
    const f = buildSpaceGroup("F -4 3 m").operations;
    const se = specialPositionOf(f, [0.384737, 0.884736, 0.884736], cellFor(f))!;
    expect(se[1] - se[0]).toBe(0.5);
    expect(se[2]).toBe(se[1]);
    // The nearest point of the line: t = the mean of x, y − ½, z − ½.
    expect(se[0]).toBeCloseTo((0.384737 + 2 * 0.384736) / 3, 15);
    expect(equivalentPositions(f, se, 1e-15)).toHaveLength(equivalentPositions(f, se).length);
    const h = buildSpaceGroup("P 63/m m c").operations;
    const mn = specialPositionOf(h, [0.16393, 0.32775, 0.2501], cellFor(h))!;
    expect(mn).toEqual([0.32775 / 2, 0.32775, 0.25]);
  });

  it("a general position is never moved", () => {
    const sg = buildSpaceGroup("P 63/m m c");
    const s: StructureModel = {
      id: "g", name: "g", cell: { a: 5, b: 5, c: 4, alpha: 90, beta: 90, gamma: 120 }, spaceGroup: sg,
      sites: [{ label: "X", element: "C", position: [0.1234, 0.4567, 0.0891], occupancy: 1, adp: { kind: "isotropic", bIso: 0.5 } }],
    };
    expect(snapToSpecialPositions(s).structure).toBe(s);
  });

  it("three decimals: every kind of special position, rounded and cut, is placed exactly; four decimals keep the 1e-3 limit", () => {
    const cases: [string, [number, number, number], number][] = [
      ["P 63/m m c", [1 / 3, 2 / 3, 0.25], 2],
      ["P 63/m m c", [1 / 6, 1 / 3, 0.25], 6],
      ["P 63/m m c", [0.1557, 0.3114, 0.25], 6], // x, 2x
      ["P 63/m m c", [0.1557, 0.3114, 0.1234], 12],
      ["P -3 m 1", [0.1557, -0.1557, 0.1234], 6], // x, -x
      ["R -3 m:H", [1 / 3, 2 / 3, 1 / 6], 3],
      ["R -3 c:H", [1 / 6, 1 / 3, 1 / 12], 18],
      ["P 4/m m m", [0.1557, 0.1557, 0.1234], 8], // x, x
      ["P 4/m b m", [0.1557, 0.6557, 0], 4], // x, x + 1/2
      ["F d -3 m:2", [1 / 8, 1 / 8, 1 / 8], 8],
      ["F d -3 m:2", [0.2557, 0.2557, 0.2557], 32],
      ["I 41 3 2", [1 / 8, 0.1557, 0.4057], 24], // 1/8, y, y + 1/4
    ];
    for (const [group, exact, times] of cases) {
      const ops = buildSpaceGroup(group).operations;
      for (const write of [(v: number) => Number(v.toFixed(3)), (v: number) => Math.trunc(v * 1000 + 1e-9) / 1000]) {
        const read = exact.map(write) as [number, number, number];
        const placed = specialPositionOf(ops, read, cellFor(ops)) ?? read;
        // Exactly on it: as special at 1e-12 as at the engine's 1e-3.
        expect([group, read, equivalentPositions(ops, placed, 1e-12).length]).toEqual([group, read, times]);
        expect([group, read, equivalentPositions(ops, placed).length]).toEqual([group, read, times]);
        for (let i = 0; i < 3; i++) expect(Math.abs(placed[i]! - read[i]!)).toBeLessThanOrEqual(0.001 + 1e-9);
      }
    }
    // By a sixfold axis the wider limit takes in copies that share no one point: the mirror 1e-3 gives is kept.
    const six = specialPositionOf(buildSpaceGroup("P 6/m m m").operations, [0.005, 0.004, 0.5], cellFor(buildSpaceGroup("P 6/m m m").operations))!;
    expect([six[0], six[1]]).toEqual([six[0], six[0]]);
    expect(six[0]).toBeCloseTo(0.0045, 12);
    // A free coordinate keeps its printed bits.
    expect(specialPositionOf(buildSpaceGroup("P 63 m c").operations, [0.333, 0.667, 0.381], cellFor(buildSpaceGroup("P 63 m c").operations))![2]).toBe(0.381);
    // Written with four decimals or more, the same gap of 0.0012 leaves the atom where it is.
    const h = buildSpaceGroup("P 63/m m c").operations;
    expect(specialPositionOf(h, [0.3329, 0.6671, 0.25], cellFor(h))).toBeNull();
    // Each coordinate by its own decimals: beside three, one with four is moved as far as it was, and no further.
    expect(specialPositionOf(h, [0.333, 0.667, 0.0621], cellFor(h))).toEqual([1 / 3, 2 / 3, 0.0621]);
    expect(specialPositionOf(h, [0.333, 0.667, 0.2496], cellFor(h))).toEqual([1 / 3, 2 / 3, 0.25]);
    expect(specialPositionOf(h, [0.333, 0.667, 0.2489], cellFor(h))).toEqual([1 / 3, 2 / 3, 0.2489]);
    // x, 2x with x = 0.3114 / 2: 0.156 is a rounded x and may move, 0.3114 by 1e-3 at most.
    const tied = specialPositionOf(h, [0.156, 0.3114, 0.25], cellFor(h))!;
    expect(tied[1]).toBeCloseTo(2 * tied[0], 15);
    expect(Math.abs(tied[1] - 0.3114)).toBeLessThanOrEqual(1e-3);
  });

  /** The site as placed, and how often the cell counts it; the count by hand from the exact position. */
  const placed = (group: string, at: Vec3, text?: readonly string[]): { readonly at: Vec3; readonly times: number } => {
    const ops = buildSpaceGroup(group).operations;
    const to = specialPositionOf(ops, at, cellFor(ops), text?.map(writtenDecimals)) ?? at;
    return { at: to, times: equivalentPositions(ops, to).length };
  };

  it("a coordinate moves by one unit of its own third decimal at most, however far apart the copies may lie", () => {
    // 0.002 to 0.003 from the axis: six atoms, not one.
    expect(placed("P 6", [0.003, 0.002, 0.1234])).toEqual({ at: [0.003, 0.002, 0.1234], times: 6 });
    // Off the axis too: on the mirror x, 2x, half a unit away, and on the mirror x, x as written.
    expect(placed("P 6 m m", [0.001, 0.003, 0.1234])).toEqual({ at: [0.0015, 0.003, 0.1234], times: 6 });
    expect(placed("P 6 m m", [0.003, 0.003, 0.1234])).toEqual({ at: [0.003, 0.003, 0.1234], times: 6 });
    // 0.334 is 1/3 + 0.00067 and 0.668 is 2/3 + 0.0013: on the mirror x, 2x as written, 12 atoms and not 4.
    expect(placed("P 63/m m c", [0.334, 0.668, 0.1234])).toEqual({ at: [0.334, 0.668, 0.1234], times: 12 });
    // One unit is still one unit: 1/3 and 2/3 written up, cut or rounded.
    for (const xy of [[0.333, 0.667], [0.333, 0.666], [0.334, 0.667], [0.334, 0.666]] as const) {
      expect(placed("P 63/m m c", [xy[0], xy[1], 0.1234])).toEqual({ at: [1 / 3, 2 / 3, 0.1234], times: 4 });
    }
    expect(placed("P -1", [0.001, 0.001, 0.001])).toEqual({ at: [0, 0, 0], times: 1 });
    expect(placed("P -1", [0.002, 0.001, 0.001]).times).toBe(2);
    // By the axis at 1/3, 2/3 but more than a unit from it: on the mirror half a unit away, through that axis, y = (1 + x)/2.
    const mirror = placed("P 63/m m c", [0.335, 0.668, 0.1234]);
    expect([mirror.times, mirror.at[1]]).toEqual([12, 0.6675]);
  });

  it("goes only where operations fix it: by a threefold axis out of reach it stays, three atoms and not two", () => {
    for (const [group, at, times] of [
      ["P 3", [0.3321, 0.667, 0.123], 3],
      ["P 3", [0.333, 0.6676, 0.1234], 3],
      ["P -3", [0.3321, 0.667, 0.123], 6],
      ["P -3", [0.333, 0.6676, 0.1234], 6],
      ["P 63/m", [0.3321, 0.667, 0.123], 12],
      ["R -3:H", [0.3321, 0.667, 0.123], 18],
    ] as [string, Vec3, number][]) expect([group, placed(group, at)]).toEqual([group, { at, times }]);
  });

  it("goes to the nearest of the places with as many operations, and stays on one", () => {
    // On the mirror x = 2y - 1; the mirror x, x is half a unit away.
    expect(placed("P 6 m m", [0.998, 0.999, 0.123])).toEqual({ at: [0.998, 0.999, 0.123], times: 6 });
    // The mirror x, -x at 0.0022 A, not the one at 0.0051 A.
    const near = placed("P 63/m m c", [0.3321, 0.667, 0.1234]);
    expect(near.at.map((v) => Number(v.toFixed(12)))).toEqual([0.33255, 0.66745, 0.1234]);
    // One with more operations in reach is taken before a nearer one: the axis, from the mirror.
    expect(placed("P 6 m m", [0.001, 0.999, 0.123])).toEqual({ at: [0, 1, 0.123], times: 1 });
    // At x, 2x with x = 0.001 the engine counts 5 atoms for 6, the axis being so near: x, x at half a unit is taken, as before.
    expect(placed("P 6 m m", [0.001, 0.002, 0.123]).times).toBe(6);
  });

  it("looks for more operations around the places in reach, not around the site alone", () => {
    // The mirror and the twofold axis bring x to 1, and only there is the inversion near.
    expect(placed("P -3 m 1", [0.9994, 0.5, 0.999])).toEqual({ at: [1, 0.5, 1], times: 3 });
    expect(placed("P -4 3 m", [0.999, 0.9995, 0.0009])).toEqual({ at: [1, 1, 0], times: 1 });
  });

  it("the rule from before decides where no place is in reach, and where it leaves fewer atoms", () => {
    // 0.8 is held, so x, x + 0.6 has no point in reach; before, both moved half a unit.
    const none = placed("P 41 21 2", [0.199, 0.8, 0.25]);
    expect(none.at.map((v) => Number(v.toFixed(12)))).toEqual([0.1995, 0.8005, 0.25]);
    expect(none.times).toBe(4);
    // On the mirror x, y, y + 1/2 as it stands, 96 atoms; before, on x, x, x + 1/2.
    const fewer = placed("F d -3 m:1", [0.1, 0.101, 0.601]);
    expect(fewer.times).toBe(32);
    expect(fewer.at[0]).toBeCloseTo(0.1 + 0.002 / 3, 12);
  });

  it("one decimal, or none, is exact; two are read as three", () => {
    // 0.1 is no rounded 0.1005, so 0.1, 0.101 is no x, x.
    expect(placed("P 4 m m", [0.1, 0.101, 0.1845])).toEqual({ at: [0.1, 0.101, 0.1845], times: 8 });
    expect(placed("P 4 m m", [0.101, 0.102, 0.1845]).times).toBe(4);
    // Beside a whole number, which stays, the others go to their place: x, 1/3, 2/3 of R 3 2 at 0, 1/3, 2/3.
    expect(placed("R 3 2:H", [0, 0.333, 0.666])).toEqual({ at: [0, 1 / 3, 2 / 3], times: 9 });
    // 0.33 is 0.0033 from 1/3, more than a unit of the third decimal; 0.12 0.121 is one unit from x, x.
    expect(placed("P 63/m m c", [0.33, 0.67, 0.1234])).toEqual({ at: [0.33, 0.67, 0.1234], times: 12 });
    expect(placed("P 4 m m", [0.12, 0.121, 0.1845])).toEqual({ at: [0.1205, 0.1205, 0.1845], times: 4 });
    // x, x, x: 0.12 and 0.122 are a unit each from 0.121.
    expect(placed("P 2 3", [0.12, 0.121, 0.122]).times).toBe(4);
  });

  it("a coordinate with four decimals moves by 1e-3 at most, whatever stands beside it", () => {
    // x is 0.0012 from 1/3 (it goes to the nearer mirror, x, -x), then 0.0008; z is 0.0011 from the mirror 1/4, then 0.0004.
    expect(placed("P 63/m m c", [0.3321, 0.667, 0.1234]).times).toBe(12);
    expect(placed("P 63/m m c", [0.3325, 0.667, 0.1234])).toEqual({ at: [1 / 3, 2 / 3, 0.1234], times: 4 });
    expect(placed("P 63/m m c", [0.333, 0.667, 0.2489])).toEqual({ at: [1 / 3, 2 / 3, 0.2489], times: 4 });
    expect(placed("P 63/m m c", [0.333, 0.667, 0.2496])).toEqual({ at: [1 / 3, 2 / 3, 0.25], times: 2 });
  });

  it("where no coordinate has two or three decimals, main's rule decides", () => {
    // 0, 1/3, 2/3 of R 3 2 written with four: the nearest point of x, x + 1/3, 2/3 is half of y's 1/30000 below 0. Beside three, 0 stays.
    const x = placed("R 3 2:H", [0, 0.3333, 0.6666]);
    expect(x.times).toBe(9);
    expect(x.at[0]).toBeCloseTo(-1 / 60000, 10);
  });

  it("a coordinate already exact stays, and the others go to the place through it", () => {
    /** The site as placed; the coordinates of `exact` keep every bit, the others are theirs to round-off. */
    const goes = (group: string, at: Vec3, to: Vec3, times: number, exact: readonly number[], text?: readonly string[]): void => {
      const got = placed(group, at, text);
      expect([group, got.at.map((v) => Number(v.toFixed(14))), got.times]).toEqual([group, to.map((v) => Number(v.toFixed(14))), times]);
      for (const i of exact) expect(got.at[i]).toBe(at[i]);
    };
    // P 31 1 2 has a twofold axis x, 2x, 1/3 there: x is 1/3, as a fraction and in full.
    goes("P 31 1 2", [third, 0.667, 0.334], [third, 2 / 3, third], 3, [0], ["1/3", "0.667", "0.334"]);
    goes("P 31 1 2", [third, 0.667, 0.334], [third, 2 / 3, third], 3, [0]);
    // y exact; and in P6₃/mmc x beside a free z, y as a fraction, z in full.
    goes("P 31 1 2", [0.333, 2 / 3, 0.334], [third, 2 / 3, third], 3, [1]);
    goes("P 63/m m c", [third, 0.667, 0.1234], [third, 2 / 3, 0.1234], 4, [0]);
    goes("P 63/m m c", [0.333, 2 / 3, 0.251], [third, 2 / 3, 0.25], 2, [1], ["0.333", "2/3", "0.251"]);
    // A fraction is exact also where its decimals are two: 1/4 stays, .25 may be a rounded number.
    goes("P 4 m m", [0.25, 0.2505, 0.123], [0.25, 0.25, 0.123], 4, [0, 2], ["1/4", "0.2505", "0.123"]);
    goes("P 4 m m", [0.25, 0.2505, 0.123], [0.25025, 0.25025, 0.123], 4, [2]);
    // Four decimals that are no such number move as before.
    goes("P 63/m m c", [0.3333, 0.667, 0.251], [third, 2 / 3, 0.25], 2, []);
    // Where holding it leaves no place in reach main's rule decides: here nothing within 1e-3.
    goes("P 4 m m", [third, 0.335, 0.1234], [third, 0.335, 0.1234], 8, [0, 1, 2]);
  });

  it("the digits are those of the text, or of the number in full", () => {
    const at: Vec3 = [0.0030000000001, 0.0020000000001, 0.1234];
    expect(placed("P 6", at)).toEqual({ at, times: 6 });
    const near: Vec3 = [0.0010000000001, 0.0010000000001, 0.0010000000001];
    expect(placed("P -1", near)).toEqual({ at: near, times: 2 });
    // Refined to 0.3330(1), 0.6670(1), copies a little more than 1e-3 apart: not placed, on main either.
    expect(placed("P 63/m m c", [0.333, 0.667, 0.25], ["0.3330(1)", "0.6670(1)", "0.25"]).times).toBe(6);
    // SHELX's 10.333 − 10, and what a text says of its own decimals.
    expect(placed("P -1", [10.001 - 10, 10.001 - 10, 10.001 - 10]).times).toBe(1);
    expect(["0.333", "0.3330", "0.3330(2)", ".333", "-0.333", "10.333", "333e-3", "3.33D-1", "0.0", "1", "100", "30e-2", "1/3", "?", ".", "", undefined].map(writtenDecimals))
      .toEqual([3, 3, 4, 3, 3, 3, 3, 3, 0, 0, 0, 1, 0, undefined, undefined, undefined, undefined]);
    // 0.0010(1) has four decimals: main's limit, and its copy is 0.002 away.
    expect(specialPositionOf(buildSpaceGroup("P -1").operations, [0.001, 0.001, 0.001], cellFor(buildSpaceGroup("P -1").operations), ["0.0010(1)", "0.0010(1)", "0.0010(1)"].map(writtenDecimals))).toBeNull();
  });

  it("every special point of every setting, rounded or cut to three decimals, is placed and moves by one unit at most", () => {
    // The points of 1/24 (every fixed coordinate there is); the count is by hand, from integers.
    let tried = 0;
    const wrong: string[] = [];
    const N = 24;
    for (const setting of spaceGroupSettings()) {
      const ops = buildSpaceGroup(setting.symbol).operations;
      const integer = ops.map((o) => ({ r: o.rotation, t: o.translation.map((v) => Math.round(v * N)) }));
      // One point in 97, another in each setting.
      for (let k = tried % 97; k < N ** 3; k += 97) {
        const p = [Math.floor(k / N / N), Math.floor(k / N) % N, k % N];
        const fixing = integer.filter(({ r, t }) => [0, 1, 2].every((i) => (r[i]![0]! * p[0]! + r[i]![1]! * p[1]! + r[i]![2]! * p[2]! + t[i]! - p[i]!) % N === 0)).length;
        if (fixing === 1) continue;
        tried++;
        for (const write of [(v: number) => Number(v.toFixed(3)), (v: number) => Math.trunc(v * 1000 + 1e-9) / 1000]) {
          const read = p.map((v) => write(v / N)) as unknown as Vec3;
          const to = specialPositionOf(ops, read, cellFor(ops)) ?? read;
          if (p.some((v, i) => Math.abs(to[i]! - v / N) > 1e-12) && equivalentPositions(ops, to, 1e-12).length !== ops.length / fixing) wrong.push(`${setting.symbol} ${p.join(" ")}`);
          if (read.some((v, i) => Math.abs(to[i]! - v) > 1e-3 + 1e-9)) wrong.push(`${setting.symbol} ${p.join(" ")} moved too far`);
        }
      }
    }
    expect(wrong).toEqual([]);
    expect(tried).toBeGreaterThan(5000);
  });
});

describe("a grey magnetic group, which has every operation with both time signs", () => {
  /** Stops a search that does not end, which a test's own time limit cannot. */
  const within = <T>(ms: number, f: () => T): T => runInNewContext("f()", { f }, { timeout: ms }) as T;
  const text = (group: string, xyz: string, signs: readonly string[]): string => {
    const ops = buildSpaceGroup(group).operations.flatMap((o) => signs.map((sign) => `${o.xyz},${sign}`));
    return `data_x\n_cell_length_a 8\n_cell_length_b 8\n_cell_length_c 8\n_cell_angle_alpha 90\n_cell_angle_beta 90\n_cell_angle_gamma 90\nloop_\n_space_group_symop_magn_operation.id\n_space_group_symop_magn_operation.xyz\n${ops.map((o, i) => `${i + 1} ${o}`).join("\n")}\nloop_\n_atom_site_label\n_atom_site_type_symbol\n_atom_site_fract_x\n_atom_site_fract_y\n_atom_site_fract_z\nFe1 Fe ${xyz}\n`;
  };

  it.each([
    ["F m -3 m", ".25 .25 .25", [0.25, 0.25, 0.25], 8],
    ["F d -3 m:2", ".375 .375 .375", [0.375, 0.375, 0.375], 8],
    ["P -4 3 m", ".001 0 0", [0, 0, 0], 1],
  ] as const)("%s, %s: read in seconds, as without them", (group, xyz, at, times) => {
    const plain = parseMagneticCif(text(group, xyz, ["+1"])), grey = within(4000, () => parseMagneticCif(text(group, xyz, ["+1", "-1"])));
    expect(grey.structure.spaceGroup.operations).toHaveLength(2 * plain.structure.spaceGroup.operations.length);
    expect(grey.structure.sites).toEqual(plain.structure.sites);
    expect(grey.snapped).toEqual(plain.snapped);
    grey.structure.sites[0]!.position.forEach((v, i) => expect(v).toBeCloseTo(at[i]!, 14));
    expect(equivalentPositions(grey.structure.spaceGroup.operations, at)).toHaveLength(times);
  });
});
