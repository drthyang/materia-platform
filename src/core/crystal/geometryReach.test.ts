/**
 * The geometry tools' neighbour searches, proved against an exhaustive one.
 *
 * A neighbour within distance d of a point differs from it by at most
 * r_k = |a*_k|·d in fractional coordinate k. The searches tiled ±1 cell:
 *
 * - bondLengths, coordinationShells and bondValenceSums wrap both ends into
 *   [0, 1) first, so ±1 holds every neighbour only while r_k ≤ 1. A 3.2–3.5 Å
 *   search in a cell about 3 Å across (the layered hexagonal a = 3, c = 20 Å
 *   of THY-126, or a short monoclinic or triclinic axis) lost neighbours.
 * - centroidContacts tiled the centroid's images ±1 about the cell, so an atom
 *   listed cells away from its ring lost its contact.
 * - nearestPair (restraints), the riding hydrogens' imagesNear and the bond
 *   stretch's bonds tile ±1 about the nearest image, which holds everything in
 *   a reduced cell; a non-reduced cell (its shortest lattice vectors not all
 *   among the 26 around the origin) lost neighbours.
 *
 * The exhaustive search below tiles every translation up to ⌈r_k⌉ + 3 about
 * the nearest image, beyond any of those bounds; each tool must find exactly
 * what it finds.
 */
import { describe, expect, it } from "vitest";
import type { AtomSite, StructureModel } from "@/core/crystal/types";
import type { Vec3 } from "@/core/math/types";
import { fractionalToCartesian, orthogonalizationMatrix, reciprocalMetricTensor } from "@/core/crystal/unitCell";
import { applyOperation } from "@/core/crystal/symmetry";
import { inverse, mulVec } from "@/core/math/mat3";
import { norm, sub } from "@/core/math/vec3";
import { ANION_ELEMENTS, bondLengths, centroidContacts, coordinationShells, planarRings } from "@/core/crystal/geometry";
import { bondValenceR0, bondValenceSums } from "@/core/crystal/bondValence";
import { nearestPair } from "@/core/crystal/restraints";
import { ridingRules } from "@/core/crystal/riding";
import { factorGroup } from "@/core/crystal/irreps/factorGroup";
import { frameOf } from "@/core/crystal/bondStretch";
import { parseCif } from "@/parsers/cif";

/** P6₃/mmc's 24 operations, written out so the orbit is the one a CIF gives. */
const P63_MMC = [
  "x,y,z", "-y,x-y,z", "-x+y,-x,z", "-x,-y,z+1/2", "y,-x+y,z+1/2", "x-y,x,z+1/2",
  "y,x,-z", "x-y,-y,-z", "-x,-x+y,-z", "-y,-x,-z+1/2", "-x+y,y,-z+1/2", "x,x-y,-z+1/2",
  "-x,-y,-z", "y,-x+y,-z", "x-y,x,-z", "x,y,-z+1/2", "-y,x-y,-z+1/2", "-x+y,-x,-z+1/2",
  "-y,-x,z", "-x+y,y,z", "x,x-y,z", "y,x,z+1/2", "x-y,-y,z+1/2", "-x,-x+y,z+1/2",
];
const P21 = ["x,y,z", "-x,y+1/2,-z"];
const P_1 = ["x,y,z", "-x,-y,-z"];
const P1 = ["x,y,z"];

type Cell = readonly [number, number, number, number, number, number];
/** [label, element, x, y, z] */
type Atom = readonly [string, string, number, number, number];

function structure(cell: Cell, ops: readonly string[], atoms: readonly Atom[]): StructureModel {
  return parseCif(
    [
      "data_reach",
      `_cell_length_a ${cell[0]}`, `_cell_length_b ${cell[1]}`, `_cell_length_c ${cell[2]}`,
      `_cell_angle_alpha ${cell[3]}`, `_cell_angle_beta ${cell[4]}`, `_cell_angle_gamma ${cell[5]}`,
      "loop_", "_symmetry_equiv_pos_as_xyz", ...ops.map((o) => `'${o}'`),
      "loop_", "_atom_site_label", "_atom_site_type_symbol", "_atom_site_fract_x", "_atom_site_fract_y", "_atom_site_fract_z",
      "_atom_site_occupancy", "_atom_site_U_iso_or_equiv",
      ...atoms.map(([l, e, x, y, z]) => `${l} ${e} ${x} ${y} ${z} 1 0.01`),
    ].join("\n"),
  );
}

/** A fixed pseudo-random sequence in [0, 1). */
function sequence(seed: number): () => number {
  let s = Math.round(seed);
  return () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
}

/**
 * The vectors (Å) from `from` (as listed) to every image of `site` at a
 * distance in (min, reach], shortest first: the site's distinct positions in
 * the cell (merged within 1e-3, as the tools merge a CIF's rounded special
 * positions), tiled exhaustively.
 */
function exhaustiveVectors(model: StructureModel, from: Vec3, site: AtomSite, reach: number, min: number): Vec3[] {
  const g = reciprocalMetricTensor(model.cell);
  const n = [0, 1, 2].map((k) => Math.ceil(Math.sqrt(g[k]![k]!) * reach) + 3);
  const origin = fractionalToCartesian(model.cell, from);
  const seen: Vec3[] = [];
  const out: Vec3[] = [];
  for (const op of model.spaceGroup.operations) {
    const raw = applyOperation(op, site.position);
    const w: Vec3 = [raw[0] - Math.floor(raw[0]), raw[1] - Math.floor(raw[1]), raw[2] - Math.floor(raw[2])];
    if (seen.some((q) => [0, 1, 2].every((i) => Math.abs(q[i]! - w[i]! - Math.round(q[i]! - w[i]!)) < 1e-3))) continue;
    seen.push(w);
    const base = [0, 1, 2].map((i) => Math.round(from[i]! - raw[i]!));
    for (let a = -n[0]!; a <= n[0]!; a++) for (let b = -n[1]!; b <= n[1]!; b++) for (let c = -n[2]!; c <= n[2]!; c++) {
      const v = sub(fractionalToCartesian(model.cell, [raw[0] + base[0]! + a, raw[1] + base[1]! + b, raw[2] + base[2]! + c]), origin);
      const d = norm(v);
      if (d > min && d <= reach) out.push(v);
    }
  }
  return out.sort((x, y) => norm(x) - norm(y));
}

const exhaustive = (model: StructureModel, from: Vec3, site: AtomSite, reach: number, min: number): number[] =>
  exhaustiveVectors(model, from, site, reach, min).map(norm);

/** The layered hexagonal cell of THY-126 (#250), its general site at 0.93, 0.08, 0.97, with O on 4f. */
const HEX: Cell = [3, 3, 20, 90, 90, 120];
const layered = (shift: Vec3 = [0, 0, 0]): StructureModel =>
  structure(HEX, P63_MMC, [
    ["Fe", "Fe", 0.93 + shift[0], 0.08 + shift[1], 0.97 + shift[2]],
    ["O", "O", 0.3333 - shift[1], 0.6667 + shift[0], 0.93 + shift[2]],
  ]);

/** Cells with an axis shorter than the 3.2–3.5 Å the searches reach. */
const SHORT_CELLS: readonly { name: string; cell: Cell; ops: readonly string[] }[] = [
  { name: "the layered hexagonal cell (P6₃/mmc, a = 3, c = 20 Å)", cell: HEX, ops: P63_MMC },
  { name: "a monoclinic cell (P2₁, a = 3.1 Å, β = 125°)", cell: [3.1, 4, 6, 90, 125, 90], ops: P21 },
  { name: "a triclinic cell (P-1, a = 3 Å)", cell: [3, 3.5, 5, 80, 110, 120], ops: P_1 },
];

/**
 * A non-reduced cell: the hexagonal net u = 4 Å, w = u turned 60°, taken as
 * a = w + 4u (18.33 Å), b = u, γ = 10.9°. A neighbour 1.55 Å away along b*
 * (at right angles to a) is its nearest image, and 2.05 cells away in y:
 * beyond ±1 about the nearest image.
 */
const ACUTE: Cell = [18.330303, 4, 5, 90, 90, 10.893395];
const ACUTE_FROM: Vec3 = [0.1, 0.2, 0.5];
/**
 * ACUTE_FROM moved by `along` Å along b* (in the ab plane, at right angles to
 * a), `across` Å along a and `up` Å along c.
 */
function displaced(along: number, across = 0, up = 0): Vec3 {
  const cell = structure(ACUTE, P1, []).cell;
  const m = orthogonalizationMatrix(cell);
  const mi = inverse(m);
  // b* in Cartesian is the second row of M⁻¹; a and c are M's first and third columns.
  const unit = (v: Vec3): Vec3 => [v[0] / norm(v), v[1] / norm(v), v[2] / norm(v)];
  const n = unit([mi[1]![0]!, mi[1]![1]!, mi[1]![2]!]);
  const a = unit([m[0]![0]!, m[1]![0]!, m[2]![0]!]);
  const c = unit([m[0]![2]!, m[1]![2]!, m[2]![2]!]);
  const p = fractionalToCartesian(cell, ACUTE_FROM);
  const at = (i: number): number => p[i]! + n[i]! * along + a[i]! * across + c[i]! * up;
  return mulVec(mi, [at(0), at(1), at(2)]);
}
const acute = (): StructureModel => {
  const o = displaced(1.55);
  return structure(ACUTE, P1, [["Fe", "Fe", ...ACUTE_FROM], ["O", "O", o[0], o[1], o[2]]]);
};

describe("bondLengths, coordinationShells and bondValenceSums: every neighbour, however short the cell", () => {
  const cases: { name: string; model: StructureModel }[] = [
    { name: "the layered hexagonal cell, its site as #250 listed it", model: layered() },
    { name: "the same, listed whole cells away (3, −2, 1)", model: layered([3, -2, 1]) },
    { name: "the non-reduced acute cell", model: acute() },
  ];
  for (const { cell, ops, name } of SHORT_CELLS) {
    const next = sequence(cell[0] * 1000 + cell[2]);
    for (let t = 0; t < 12; t++) {
      const at = (): number => Math.round(next() * 1000) / 1000;
      cases.push({ name: `${name}, random sites ${t}`, model: structure(cell, ops, [["Fe", "Fe", at(), at(), at()], ["O", "O", at(), at(), at()]]) });
    }
  }

  it.each(cases)("bondLengths: $name", ({ model }) => {
    const found = bondLengths(model, 3.2);
    // bondLengths keeps one bond per (from, to) distance within 1e-3: each exhaustive distance must be one of them.
    for (const s of model.sites) {
      for (const t of model.sites) {
        const mine = found.filter((b) => b.from === s.label && b.to === t.label).map((b) => b.distance);
        const all = exhaustive(model, s.position, t, 3.2, 1e-3);
        for (const d of all) expect(mine.some((x) => Math.abs(x - d) < 1e-3 + 1e-9), `${s.label}–${t.label} ${d}`).toBe(true);
        for (const d of mine) expect(all.some((x) => Math.abs(x - d) < 1e-9), `${s.label}–${t.label} ${d}`).toBe(true);
      }
    }
  });

  it.each(cases)("coordinationShells: $name", ({ model }) => {
    const shells = coordinationShells(model, 3.5);
    const anions = model.sites.some((s) => ANION_ELEMENTS.has(s.element));
    for (const site of model.sites) {
      if (anions && ANION_ELEMENTS.has(site.element)) continue;
      const all = model.sites
        .filter((t) => !anions || ANION_ELEMENTS.has(t.element))
        .flatMap((t) => exhaustive(model, site.position, t, 3.5, 0.5))
        .sort((x, y) => x - y);
      const shell = shells.find((s) => s.site === site.label);
      if (all.length === 0) {
        expect(shell).toBeUndefined();
        continue;
      }
      const reach = Math.max(3.2, 1.25 * all[0]!);
      const want = all.filter((d) => d <= reach);
      expect(shell, site.label).toBeDefined();
      expect(shell!.bonds.reduce((n, b) => n + b.count, 0), site.label).toBe(want.length);
      expect(shell!.mean, site.label).toBeCloseTo(want.reduce((t, d) => t + d, 0) / want.length, 9);
    }
  });

  it.each(cases)("bondValenceSums: $name", ({ model }) => {
    const fe = model.sites.find((s) => s.label === "Fe")!;
    const o = model.sites.find((s) => s.label === "O")!;
    const all = exhaustive(model, fe.position, o, 3.5, 0.5);
    const sum = bondValenceSums(model).find((s) => s.site === "Fe");
    if (all.length === 0) {
      expect(sum).toBeUndefined();
      return;
    }
    expect(sum).toBeDefined();
    const r0 = bondValenceR0("Fe", sum!.valence, "O")!;
    expect(sum!.sum).toBeCloseTo(all.reduce((t, d) => t + Math.exp((r0 - d) / 0.37), 0), 9);
    expect(sum!.coordination).toBeCloseTo(all.filter((d) => d <= 1.25 * all[0]!).length, 9);
  });
});

describe("centroidContacts: a metal finds its ring however far either is listed", () => {
  // A benzene ring (C–C 1.39 Å) in a 10 Å cube, and Fe 1.7 Å above its centroid.
  const ring = (shift: Vec3): Atom[] =>
    Array.from({ length: 6 }, (_, i) => {
      const t = (i * Math.PI) / 3;
      return [`C${i + 1}`, "C", 0.5 + 0.139 * Math.cos(t) + shift[0], 0.5 + 0.139 * Math.sin(t) + shift[1], 0.5 + shift[2]] as const;
    });
  const cases: { name: string; ring: Vec3; fe: Vec3 }[] = [
    { name: "both in the cell", ring: [0, 0, 0], fe: [0, 0, 0] },
    { name: "Fe listed three cells up", ring: [0, 0, 0], fe: [0, 0, 3] },
    { name: "the ring listed two cells along x", ring: [2, 0, 0], fe: [0, 0, 0] },
    { name: "both listed away, in different cells", ring: [-2, 1, 0], fe: [1, -3, 2] },
  ];
  it.each(cases)("$name", ({ ring: shift, fe }) => {
    const model = structure([10, 10, 10, 90, 90, 90], P1, [...ring(shift), ["Fe1", "Fe", 0.5 + fe[0], 0.5 + fe[1], 0.67 + fe[2]]]);
    const rings = planarRings(model);
    expect(rings).toHaveLength(1);
    const metal = model.sites.find((s) => s.label === "Fe1")!;
    // The centroid's images, exhaustively: a site at the centroid.
    const centroid: AtomSite = { ...metal, label: "Cg", position: rings[0]!.centroid };
    const want = exhaustive(model, metal.position, centroid, 3.6, 0);
    expect(want).toHaveLength(1);
    expect(want[0]).toBeCloseTo(1.7, 6);
    expect(centroidContacts(model, rings).filter((c) => c.atom === "Fe1").map((c) => c.distance)).toEqual(want);
  });
});

describe("nearestPair: the nearest image", () => {
  it.each([
    ["Fe", "O"],
    ["O", "Fe"],
    ["Fe", "Fe"],
  ] as const)("in the non-reduced acute cell, %s–%s", (from, to) => {
    const model = acute();
    const a = model.sites.find((s) => s.label === from)!;
    const b = model.sites.find((s) => s.label === to)!;
    expect(nearestPair(model, from, to)!.distance).toBeCloseTo(exhaustive(model, a.position, b, 20, 0.1)[0]!, 12);
  });
  it("in every short cell above and the acute cell, for random pairs", () => {
    for (const { cell, ops } of [...SHORT_CELLS, { cell: ACUTE, ops: P1 }]) {
      const next = sequence(7 + cell[1] * 100);
      for (let t = 0; t < 12; t++) {
        const at = (): number => Math.round(next() * 1000) / 1000;
        const model = structure(cell, ops, [["Fe", "Fe", at(), at(), at()], ["O", "O", at(), at(), at()]]);
        for (const [x, y] of [["Fe", "O"], ["Fe", "Fe"]] as const) {
          const a = model.sites.find((s) => s.label === x)!;
          const b = model.sites.find((s) => s.label === y)!;
          expect(nearestPair(model, x, y)!.distance).toBeCloseTo(exhaustive(model, a.position, b, 20, 0.1)[0]!, 12);
        }
      }
    }
  });
});

describe("ridingRules: a parent's neighbours in a non-reduced cell", () => {
  it("a methyl C1 whose neighbour C2 is 1.55 Å along b* (2.05 cells in y) rotates about C2–C1", () => {
    // C2 along b*; three hydrogens 0.96 Å from C1, tetrahedral about the C1–C2 axis, one along c.
    const c2 = displaced(1.55);
    const cos = -1 / 3;
    const sin = Math.sqrt(1 - cos * cos);
    const hs = [0, 1, 2].map((i) => displaced(0.96 * cos, 0.96 * sin * Math.cos(Math.PI / 2 + (2 * Math.PI * i) / 3), 0.96 * sin * Math.sin(Math.PI / 2 + (2 * Math.PI * i) / 3)));
    const model = structure(ACUTE, P1, [
      ["C1", "C", ...ACUTE_FROM],
      ["C2", "C", c2[0], c2[1], c2[2]],
      ...hs.map((h, i) => [`H${i + 1}`, "H", h[0], h[1], h[2]] as const),
    ]);
    const c1 = model.sites[0]!;
    // The fixture: C2's nearest image is the one 1.55 Å away, and each hydrogen's nearest carbon is C1 as listed.
    expect(exhaustive(model, c1.position, model.sites[1]!, 3.0, 0.1)[0]).toBeCloseTo(1.55, 9);
    for (const h of model.sites.slice(2)) {
      expect(exhaustive(model, h.position, c1, 3.0, 0.1)[0]).toBeCloseTo(0.96, 9);
      expect(exhaustive(model, h.position, model.sites[1]!, 3.0, 0.1)[0]).toBeGreaterThan(1.5);
    }
    const { rules, unbonded } = ridingRules(model);
    expect(unbonded).toEqual([]);
    expect(rules.map((r) => [r.site, r.parent, r.geometry])).toEqual([
      ["H1", "C1", "methyl"],
      ["H2", "C1", "methyl"],
      ["H3", "C1", "methyl"],
    ]);
    // The axis: C2's image 1.55 Å from C1.
    const n = rules[0]!.neighbours![0]!;
    expect(n.label).toBe("C2");
    const q = model.sites[1]!.position;
    const image: Vec3 = [q[0] + n.cell[0], q[1] + n.cell[1], q[2] + n.cell[2]];
    expect(norm(sub(fractionalToCartesian(model.cell, image), fractionalToCartesian(model.cell, c1.position)))).toBeCloseTo(1.55, 9);
  });
});

describe("bondStretch: the bonds of a non-reduced cell", () => {
  it("every bond within 10 % of the shortest, as an exhaustive search finds them", () => {
    const model = acute();
    const frame = frameOf(model, factorGroup(model.spaceGroup.operations));
    const dmin = Math.min(...model.sites.flatMap((s) => model.sites.map((t) => exhaustive(model, s.position, t, 20, 0.5)[0]!)));
    expect(dmin).toBeCloseTo(1.55, 9);
    // Each bond's direction from each end; a bond to an atom's own image cannot stretch and is left out of the frame.
    const key = (v: readonly number[]): string => v.map((x) => (Math.abs(x) < 5e-7 ? 0 : x).toFixed(6)).join(" ");
    const want = model.sites
      .flatMap((s, i) => exhaustiveVectors(model, s.position, model.sites[1 - i]!, dmin * 1.1, 0.5).map((v) => key(v.map((x) => x / norm(v)))))
      .sort();
    const got = Array.from(frame.from, (_, k) => key([frame.e[3 * k]!, frame.e[3 * k + 1]!, frame.e[3 * k + 2]!])).sort();
    expect(got).toEqual(want);
  });
});
