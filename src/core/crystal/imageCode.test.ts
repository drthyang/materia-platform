/**
 * THY-129, THY-136: an image's code names any lattice translation.
 *
 * A CIF's code "k_lmn" writes the translation as three digits 1–9, each the
 * translation + 5: it holds −4 … +4 cells. An atom listed cells away from its
 * neighbour (after an import, a refine, a subgroup's activation), or a contact
 * the wider searches now find (#257), needs more. The single-digit code
 * overflowed ("1_1155", "2_55-2"): its readers threw on it (a metal's
 * centroid angles, the hydrogen bonds), and inverseImage could not read it, so
 * covalentBonds took the bond for one inside the asymmetric unit and found
 * rings that are not there.
 *
 * Within −4 … +4 the code is the CIF's; beyond, it is the operation and the
 * translation as they are, "1+(6,0,0)": no CIF code, and no 5 added. Every
 * reader takes both, and refuses anything else rather than read it as 1_555.
 */
import { describe, expect, it } from "vitest";
import type { StructureModel } from "@/core/crystal/types";
import type { Vec3 } from "@/core/math/types";
import { parseCif } from "@/parsers/cif";
import { fractionalToCartesian } from "@/core/crystal/unitCell";
import { applyOperation } from "@/core/crystal/symmetry";
import { norm, sub } from "@/core/math/vec3";
import * as geometry from "@/core/crystal/geometry";
import { bondLengths, centroidContacts, covalentBonds, hydrogenBonds, inverseImage, metalCentroidAngles, planarRings, ringGeometryLines, type Ring } from "@/core/crystal/geometry";

type Atom = readonly [string, string, number, number, number];
function structure(cell: readonly number[], ops: readonly string[], atoms: readonly Atom[]): StructureModel {
  return parseCif(
    [
      "data_codes",
      `_cell_length_a ${cell[0]}`, `_cell_length_b ${cell[1]}`, `_cell_length_c ${cell[2]}`,
      `_cell_angle_alpha ${cell[3]}`, `_cell_angle_beta ${cell[4]}`, `_cell_angle_gamma ${cell[5]}`,
      "loop_", "_symmetry_equiv_pos_as_xyz", ...ops.map((o) => `'${o}'`),
      "loop_", "_atom_site_label", "_atom_site_type_symbol", "_atom_site_fract_x", "_atom_site_fract_y", "_atom_site_fract_z",
      "_atom_site_occupancy", "_atom_site_U_iso_or_equiv",
      ...atoms.map(([l, e, x, y, z]) => `${l} ${e} ${x} ${y} ${z} 1 0.02`),
    ].join("\n"),
  );
}
const P1 = ["x,y,z"];
const P_1 = ["x,y,z", "-x,-y,-z"];

// Read through the module so that a missing export fails its own test, not the file.
const { imageCode, parseImageCode } = geometry as unknown as {
  imageCode?: (op: number, n: readonly number[]) => string;
  parseImageCode?: (code: string) => { op: number; n: [number, number, number] } | null;
};

/** The fractional position an image code names for `position` (operation, then translation). */
function imageAt(model: StructureModel, position: Vec3, code: string | undefined): Vec3 {
  const parsed = parseImageCode!(code ?? "1_555")!;
  const raw = applyOperation(model.spaceGroup.operations[parsed.op]!, position);
  return [raw[0] + parsed.n[0], raw[1] + parsed.n[1], raw[2] + parsed.n[2]];
}

describe("imageCode and parseImageCode: any translation round-trips", () => {
  it("writes the CIF's code within −4 … +4, for every operation and translation", () => {
    // The dictionary's own pattern (mmCIF, type symop), and its rule: k, l, m = 5 + the translation.
    const cif = /^([1-9]|[1-9][0-9]|1[0-8][0-9]|19[0-2])_([1-9][1-9][1-9])$/;
    for (let op = 0; op < 192; op++) {
      for (let a = -4; a <= 4; a++) for (let b = -4; b <= 4; b++) for (let c = -4; c <= 4; c++) {
        const code = imageCode!(op, [a, b, c]);
        if (code !== String(op + 1) + "_" + String(555 + 100 * a + 10 * b + c) || !cif.test(code)) throw new Error(`${op} ${a} ${b} ${c}: ${code}`);
      }
    }
    expect(imageCode!(0, [0, 0, 0])).toBe("1_555");
    expect(imageCode!(1, [0, 1, 0])).toBe("2_565");
    expect(imageCode!(2, [0, 1, -1])).toBe("3_564");
    expect(imageCode!(191, [-4, 4, 0])).toBe("192_195");
  });
  it("writes the operation and the translation beyond, in both signs", () => {
    expect(imageCode!(0, [6, 0, 0])).toBe("1+(6,0,0)");
    expect(imageCode!(1, [0, 0, -7])).toBe("2+(0,0,-7)");
    expect(imageCode!(11, [-12, 1, 30])).toBe("12+(-12,1,30)");
    // The first translation past each end; the CIF's digits are 1–9, so −5 (a digit 0) is past it.
    expect(imageCode!(0, [5, 4, -4])).toBe("1+(5,4,-4)");
    expect(imageCode!(0, [-5, 4, 0])).toBe("1+(-5,4,0)");
    // No "-0".
    expect(imageCode!(0, [6, -0, -0.2])).toBe("1+(6,0,0)");
  });
  it("reads back every translation from −12 to +12", () => {
    for (const op of [0, 1, 9, 191]) {
      for (let a = -12; a <= 12; a++) for (let b = -12; b <= 12; b++) for (let c = -12; c <= 12; c++) {
        const parsed = parseImageCode!(imageCode!(op, [a, b, c]));
        if (!parsed || parsed.op !== op || !Object.is(parsed.n[0], a) || !Object.is(parsed.n[1], b) || !Object.is(parsed.n[2], c)) throw new Error(`${op} ${a} ${b} ${c}: ${JSON.stringify(parsed)}`);
      }
    }
  });
  it("refuses what is not a code, the earlier long form (1_11_5_5) among them", () => {
    const model = structure([5, 5, 5, 90, 90, 90], P1, [["A", "Fe", 0, 0, 0]]);
    for (const bad of [
      "", "1555", "0_555", "1_55", "1_5555", "1_5x5", "1_5_5", "a_555", "1_5_5_5_5", "1_+6_5_5", " 1_555",
      "1_11_5_5", "2_5_5_-2",
      "0+(6,0,0)", "1+(6,0)", "1+(6,0,0,0)", "1+(6,0,0", "1+6,0,0", "1(6,0,0)", "1+(6, 0, 0)", "1+(+6,0,0)", "1+(-0,6,0)", "1+(06,0,0)", "1+(6.0,0,0)", "1+(1e3,0,0)", "1+(6,0,x)", "+(6,0,0)", "1+(6,0,0) ", "1-(6,0,0)", "1_(6,0,0)",
    ]) {
      expect(parseImageCode!(bad), bad).toBeNull();
      expect(inverseImage(model, bad), bad).toBeUndefined();
    }
  });
  it("refuses a translation past the safe integers, rather than read Infinity or a rounded number", () => {
    // 310 nines overflow to Infinity; 2^53 + 1 cannot be held exactly.
    expect(parseImageCode!(`1+(${"9".repeat(310)},0,0)`)).toBeNull();
    expect(parseImageCode!(`1+(0,0,-${"9".repeat(310)})`)).toBeNull();
    expect(parseImageCode!("1+(9007199254740993,0,0)")).toBeNull();
    expect(parseImageCode!(`${"9".repeat(20)}_555`)).toBeNull();
    expect(parseImageCode!(`${"9".repeat(20)}+(6,0,0)`)).toBeNull();
    // The largest translations a code can hold still round-trip exactly.
    const big = Number.MAX_SAFE_INTEGER - 5;
    expect(parseImageCode!(imageCode!(0, [big, -big, 0]))).toEqual({ op: 0, n: [big, -big, 0] });
    // Past them, a code is written but not read back as some other translation: a reader places the image at x + (n + 5) − 5.
    expect(parseImageCode!(imageCode!(0, [9007199254740990, 0, 0]))).toBeNull();
    expect(parseImageCode!(imageCode!(0, [1e21, 0, 0]))).toBeNull();
  });
  it("inverseImage inverts a code with any translation", () => {
    const model = structure([5, 6, 7, 90, 100, 90], ["x,y,z", "-x,y+1/2,-z+1/2", "-x,-y,-z", "x,-y+1/2,z+1/2"], [["A", "Fe", 0.1, 0.2, 0.3]]);
    for (let op = 0; op < 4; op++) {
      for (const n of [[0, 0, 0], [1, -1, 0], [4, -4, 4], [5, 0, 0], [0, 0, -5], [6, 0, 0], [0, -9, 3], [-7, 8, 12]] as const) {
        const code = imageCode!(op, n);
        const back = inverseImage(model, code);
        expect(back, code).toBeDefined();
        // Inverting twice gives the code back.
        expect(inverseImage(model, back!)).toBe(code);
      }
    }
  });
});

describe("centroid contacts and their angles with a metal cells from its rings (the Codex repro)", () => {
  // P1, a 10 Å cube, Fe at (6, 0, 0): six cells out from the two centroids at z = ±0.2.
  const model = structure([10, 10, 10, 90, 90, 90], P1, [["Fe1", "Fe", 6, 0, 0]]);
  const rings: Ring[] = [
    { label: "Cg1", atoms: [], centroid: [0, 0, 0.2], planarity: 0 },
    { label: "Cg2", atoms: [], centroid: [0, 0, -0.2], planarity: 0 },
  ];
  it("each contact names the centroid's image at its distance", () => {
    const contacts = centroidContacts(model, rings);
    expect(contacts.map((c) => [c.ring, c.image, c.distance])).toEqual([
      ["Cg1", "1+(6,0,0)", 2],
      ["Cg2", "1+(6,0,0)", 2],
    ]);
    for (const c of contacts) {
      const at = imageAt(model, rings.find((r) => r.label === c.ring)!.centroid, c.image);
      expect(norm(sub(fractionalToCartesian(model.cell, at), fractionalToCartesian(model.cell, model.sites[0]!.position)))).toBeCloseTo(c.distance, 12);
    }
  });
  it("the Cg–Fe–Cg′ angle is 180°, where it threw", () => {
    const angles = metalCentroidAngles(model, rings, centroidContacts(model, rings));
    expect(angles).toHaveLength(1);
    expect(angles[0]!.angle).toBeCloseTo(180, 9);
    expect(() => ringGeometryLines(model)).not.toThrow();
  });
  it("a contact whose code cannot be read gives no angle rather than a wrong one or a throw", () => {
    for (const bad of ["1_5x5", "1_11_5_5", `1+(${"9".repeat(310)},0,0)`]) {
      const contacts = centroidContacts(model, rings).map((c, i) => (i === 0 ? { ...c, image: bad } : c));
      expect(metalCentroidAngles(model, rings, contacts), bad.slice(0, 12)).toEqual([]);
    }
  });
});

describe("a benzene listed three cells up in P-1 (the bogus-ring repro)", () => {
  // Benzene (C–C 1.39 Å, C–H 0.93 Å) in a 10 × 10.5 × 11 Å P-1 cell, as in the cell and with every atom at z + 3.
  const benzene = (dz: number): StructureModel => {
    const atoms: Atom[] = [];
    for (let k = 0; k < 6; k++) {
      const t = (k * Math.PI) / 3;
      atoms.push([`C${k + 1}`, "C", 0.5 + 0.139 * Math.cos(t), 0.5 + (0.139 * Math.sin(t) * 10) / 10.5, 0.5 + dz]);
      atoms.push([`H${k + 1}`, "H", 0.5 + 0.2318 * Math.cos(t), 0.5 + (0.2318 * Math.sin(t) * 10) / 10.5, 0.5 + dz]);
    }
    return structure([10, 10.5, 11, 90, 95, 90], P_1, atoms);
  };
  it("finds the one ring it finds in the cell", () => {
    const here = planarRings(benzene(0));
    const up = planarRings(benzene(3));
    expect(here.map((r) => r.atoms.length)).toEqual([6]);
    expect(up.map((r) => [...r.atoms].sort())).toEqual(here.map((r) => [...r.atoms].sort()));
  });
  it("covalentBonds: the same bonds, each image code naming an atom at its length", () => {
    for (const dz of [0, 3]) {
      const model = benzene(dz);
      const site = new Map(model.sites.map((s) => [s.label, s]));
      for (const b of covalentBonds(model)) {
        const at = imageAt(model, site.get(b.to)!.position, b.image);
        const d = norm(sub(fractionalToCartesian(model.cell, at), fractionalToCartesian(model.cell, site.get(b.from)!.position)));
        expect(d, `${b.from}–${b.to} [${b.image ?? "1_555"}] at z + ${dz}`).toBeCloseTo(b.distance, 9);
      }
    }
    const key = (m: StructureModel): string[] => covalentBonds(m).filter((b) => !b.image).map((b) => `${b.from}–${b.to} ${b.distance.toFixed(6)}`);
    expect(key(benzene(3))).toEqual(key(benzene(0)));
  });
  it("bondLengths: every code names an atom at the bond's length", () => {
    const model = benzene(3);
    const site = new Map(model.sites.map((s) => [s.label, s]));
    for (const b of bondLengths(model, 3.2)) {
      const at = imageAt(model, site.get(b.to)!.position, b.image);
      const d = norm(sub(fractionalToCartesian(model.cell, at), fractionalToCartesian(model.cell, site.get(b.from)!.position)));
      expect(d, `${b.from}–${b.to} [${b.image ?? "1_555"}]`).toBeCloseTo(b.distance, 9);
    }
  });
});

describe("hydrogenBonds with the acceptor listed seven cells away", () => {
  // O1–H1···O2 along x in a 10 Å P1 cube: O1 at 0.3, H1 0.97 Å on, O2 at 2.8 Å from O1, listed in the cell or at x + 7.
  const water = (shift: number): StructureModel =>
    structure([10, 10, 10, 90, 90, 90], P1, [["O1", "O", 0.3, 0.5, 0.5], ["H1", "H", 0.397, 0.5, 0.5], ["O2", "O", 0.58 + shift, 0.5, 0.5]]);
  it("finds the same bond, its code naming the acceptor's image", () => {
    const here = hydrogenBonds(water(0));
    expect(here).toHaveLength(1);
    const far = hydrogenBonds(water(7));
    expect(far.map((b) => [b.donor, b.hydrogen, b.acceptor, b.image])).toEqual([["O1", "H1", "O2", "1+(-7,0,0)"]]);
    expect(far[0]!.ha).toBeCloseTo(here[0]!.ha, 9);
    expect(far[0]!.da).toBeCloseTo(here[0]!.da, 9);
    expect(far[0]!.angle).toBeCloseTo(here[0]!.angle, 9);
  });
});

describe("covalentBonds with the bonded atom listed six cells away", () => {
  // C1–C2 1.5 Å along x in a 10 Å P1 cube, C2 listed at x − 6: C2's image is six cells on, C1's from C2 six cells back.
  const pair = (first: "C1" | "C2"): StructureModel => {
    const atoms: Atom[] = [["C1", "C", 0.3, 0.5, 0.5], ["C2", "C", 0.45 - 6, 0.5, 0.5]];
    return structure([10, 10, 10, 90, 90, 90], P1, first === "C1" ? atoms : [atoms[1]!, atoms[0]!]);
  };
  it("names the far end's image from either end", () => {
    const bond = (m: StructureModel): unknown[] => covalentBonds(m).map((b) => [b.from, b.to, b.image, Number(b.distance.toFixed(6))]);
    expect(bond(pair("C1"))).toEqual([["C1", "C2", "1+(6,0,0)", 1.5]]);
    expect(bond(pair("C2"))).toEqual([["C2", "C1", "1+(-6,0,0)", 1.5]]);
  });
});
