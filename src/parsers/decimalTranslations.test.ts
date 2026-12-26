import { describe, expect, it } from "vitest";
import { SPACE_GROUP_DATA } from "@/core/crystal/spaceGroupData";
import { isReflectionAbsent, parseSymmetryOperation, siteMultiplicity } from "@/core/crystal/symmetry";
import { generateReflections } from "@/core/diffraction/reflections";
import { mulVec } from "@/core/math/mat3";
import type { Vec3 } from "@/core/math/types";
import { parseCif, parseMagneticCif } from "@/parsers/cif";
import { parseShelxIns } from "@/parsers/shelxIns";

function iron(
  rows: readonly string[],
  { magnetic = false, rhombohedral = false, centring = [] }: { magnetic?: boolean; rhombohedral?: boolean; centring?: string[] } = {},
) {
  const loop = (name: string, ops: readonly string[]) =>
    `loop_\n_space_group_symop_magn_${name}.xyz\n${ops.map((op) => op + ",+1").join("\n")}`;
  const cif = `data_Fe
_cell_length_a 5
_cell_length_b 5
_cell_length_c ${rhombohedral ? 5 : 12}
_cell_angle_alpha ${rhombohedral ? 70 : 90}
_cell_angle_beta ${rhombohedral ? 70 : 90}
_cell_angle_gamma ${rhombohedral ? 70 : 120}
${magnetic ? loop("operation", rows) : "loop_\n_space_group_symop_operation_xyz\n" + rows.join("\n")}
${centring.length ? loop("centering", centring) : ""}
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
Fe1 Fe 0.13 0.27 0.19`;
  return magnetic ? parseMagneticCif(cif).structure : parseCif(cif);
}

describe.each([{ format: "CIF", magnetic: false }, { format: "magnetic CIF", magnetic: true }])("$format", ({ magnetic }) => {
  it("keeps six P 3 2 1 images and allows (2,-1,0) at origin (0,0.084,0)", () => {
    const model = iron([
      "x,y,z", "-y+0.084,x-y+0.168,z", "-x+y-0.084,-x+0.084,z",
      "x-y+0.084,-y+0.168,-z", "y-0.084,x+0.084,-z", "-x,-x+y,-z",
    ], { magnetic });
    const ops = model.spaceGroup.operations;
    expect.soft(ops).toHaveLength(6);
    expect.soft(siteMultiplicity(ops, model.sites[0]!.position)).toBe(6);
    // 2 × 0.084 − 0.168 = 0.
    expect(isReflectionAbsent(ops, 2, -1, 0)).toBe(false);
  });

  it("allows 111 and 222 in rhombohedral R 3 at origin (0.167,0.04,0)", () => {
    const { operations } = iron(["x,y,z", "z+0.167,x-0.127,y-0.04", "y+0.127,z+0.04,x-0.167"], { magnetic, rhombohedral: true }).spaceGroup;
    expect.soft(operations).toHaveLength(3);
    for (const n of [1, 2]) expect.soft(isReflectionAbsent(operations, n, n, n)).toBe(false);
  });
});

// Add o − Ro in integer units of the last written place. Keep the original
// fractions separate so even a third plus a decimal shift is exact in the file.
function shifted(rows: readonly string[], origin: Vec3, places: number) {
  return rows.map((xyz) => {
    const rotated = mulVec(parseSymmetryOperation(xyz).rotation, origin);
    return xyz.split(",").map((axis, i) => {
      const delta = origin[i]! - rotated[i]!;
      if (!delta) return axis;
      const digits = String(Math.abs(delta)).padStart(places + 1, "0");
      return axis + (delta < 0 ? "-" : "+") + digits.slice(0, -places) + "." + digits.slice(-places);
    }).join(",");
  });
}

const fractional = (hm: string) => SPACE_GROUP_DATA.find((entry) => entry.reference && entry.hm === hm)!.ops;
// Reverse centring exchanges the x and y thirds and keeps z.
const reverse = fractional("R 3").map((xyz) =>
  xyz.replace(/[12]\/3(?=,)/g, (third) => third === "1/3" ? "2/3" : "1/3"));
const allowed = ({ cell, spaceGroup }: ReturnType<typeof iron>) =>
  generateReflections(cell, spaceGroup, 1, 12).map(({ h, k, l }) => [h, k, l]);

describe.each([
  { group: "R 3 obverse", rows: fractional("R 3") }, { group: "R 3 reverse", rows: reverse },
  ...["P 31", "P 61", "P 63/m", "R -3 c"].map((group) => ({ group, rows: fractional(group) })),
])("$group with a shifted origin", ({ rows }) => {
  it.each([
    { places: 3, origin: [0, 84, 37] },
    { places: 4, origin: [1234, 439, 2083] },
    { places: 5, origin: [8333, 17321, 4167] },
  ] as const)("keeps the count and allowed reflections at $places decimal places", ({ origin, places }) => {
    const model = iron(shifted(rows, origin, places));
    expect.soft(model.spaceGroup.operations).toHaveLength(rows.length);
    expect(allowed(model)).toEqual(allowed(iron(rows)));
  });
});

// Sums of these shifts reach 0.999 by two routes that differ in the last bit.
it.each([
  { group: "P 3 2 1", places: 4, origin: [4995, 0, 833], count: 6 },
  { group: "I 2 3", places: 3, origin: [760, 200, 261], count: 24 },
] as const)("keeps the $count operations of $group when a shift is 0.999", ({ group, places, origin, count }) => {
  expect(iron(shifted(fractional(group), origin, places)).spaceGroup.operations).toHaveLength(count);
});

it("keeps six operations and a full site in SHELX P 3 2 1 at origin (0.824,0.649,0.397)", () => {
  const [, ...symm] = shifted(fractional("P 3 2 1"), [824, 649, 397], 3);
  const { spaceGroup, sites } = parseShelxIns(`CELL 0.71 5 5 12 90 90 120
LATT -1
${symm.map((xyz) => "SYMM " + xyz).join("\n")}
SFAC FE
FE1 1 0.13 0.27 0.19 11 0.01
END`).structure;
  expect.soft(spaceGroup.operations).toHaveLength(6);
  expect(sites[0]!.occupancy).toBeCloseTo(1, 10);
});

describe("magnetic CIF centring and operations", () => {
  const centring = ["x,y,z", "x+0.3333,y+0.6667,z+0.3333", "x+0.6667,y+0.3333,z+0.6667"];

  it("restores the centring thirds when the operations use only halves", () => {
    const ops = iron(["x,y,z", "-x,-y,-z+0.5"], { magnetic: true, centring }).spaceGroup.operations;
    expect(ops[1]!.translation).toEqual([1 / 3, 2 / 3, 1 / 3]);
  });

  it("keeps the centring decimals when an operation shifts the origin", () => {
    const ops = iron(["x,y,z", "-x,-y,-z+0.2508"], { magnetic: true, centring }).spaceGroup.operations;
    expect(ops[1]!.translation).toEqual([0.3333, 0.6667, 0.3333]);
    expect(ops[3]!.translation[2]).toBe(0.2508);
  });
});

it("reads P 31 from SHELX lines with 0.33 and 0.67, as the space group table has it", () => {
  const { operations } = parseShelxIns(`CELL 0.71 5 5 12 90 90 120
LATT -1
SYMM -Y,X-Y,Z+0.33
SYMM -X+Y,-X,Z+0.67
SFAC FE
FE1 1 0.13 0.27 0.19 11 0.01
END`).structure.spaceGroup;
  expect(operations.map((op) => op.translation[2])).toEqual([0, 1 / 3, 2 / 3]);
});
