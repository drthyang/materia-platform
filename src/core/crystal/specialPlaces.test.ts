/**
 * The place of a site written with three decimals (specialPositionOf), against
 * a search that shares nothing with it but the operations: whole numbers in
 * units of 1/30000 (1e-4 and 1/48 both divide it), every group that the
 * operations near the site make, closed by multiplication, and as its nearest
 * point the centre of the site's images under it. Random sites up to three units
 * from points, lines and planes of every setting.
 */
import { describe, expect, it } from "vitest";
import { buildSpaceGroup, spaceGroupSettings } from "@/core/crystal/spaceGroups";
import { specialPositionOf, storedPositionOf } from "@/core/crystal/specialPositions";
import { siteMultiplicity } from "@/core/crystal/symmetry";
import type { UnitCell } from "@/core/crystal/types";
import type { Vec3 } from "@/core/math/types";
import { mulberry32 } from "@/core/refinement/multiStart";

const N = 30000;
/** One unit of the third decimal. */
const UNIT = N / 1000;
type Op = readonly [r: readonly number[], t: readonly number[]];
const image = ([r, t]: Op, x: readonly number[], n = 1): number[] => [0, 1, 2].map((i) => r[3 * i]! * x[0]! + r[3 * i + 1]! * x[1]! + r[3 * i + 2]! * x[2]! + n * t[i]!);
const keyOf = ([r, t]: Op): string => `${r.join()}|${t.map((v) => v + 0).join()}`;
const E: Op = [[1, 0, 0, 0, 1, 0, 0, 0, 1], [0, 0, 0]];

/** The group some operations generate; null when a translation is among it: they fix no common point. */
function generated(by: readonly Op[]): Op[] | null {
  const all = [E], known = new Map([[E[0].join(), E[1].join()]]);
  for (const [a, s] of all) for (const [b, t] of by) {
    const r = [0, 1, 2].flatMap((i) => [0, 1, 2].map((j) => a[3 * i]! * b[j]! + a[3 * i + 1]! * b[3 + j]! + a[3 * i + 2]! * b[6 + j]!));
    const u = image([a, s], t), had = known.get(r.join());
    if (had !== undefined && had !== u.join()) return null;
    if (had !== undefined) continue;
    known.set(r.join(), u.join());
    all.push([r, u]);
  }
  return all;
}

/** The sum of the site's images under a group: the group's nearest point, times its order. */
const sumOf = (group: readonly Op[], x: readonly number[]): number[] => group.map((g) => image(g, x)).reduce((s, y) => s.map((v, i) => v + y[i]!), [0, 0, 0]);
/** How many operations leave the point x/n where it is. */
const orderAt = (ops: readonly Op[], x: readonly number[], n: number): number => ops.filter((op) => image(op, x, n).every((v, i) => (v - x[i]!) % (N * n) === 0)).length;

/** The decimals a coordinate is written with: 0 to 3, or 4. */
const digits = (x: number): number => [1, 10, 100, 1000, 10000].findIndex((f) => (x * f) % N === 0);

/**
 * The places no coordinate has to move further to than it may: a unit with two
 * or three decimals or more, not at all with fewer. The groups are of operations
 * that all bring the image within the limit, around the site, the centre of its
 * images and each place. An image one thousandth away to the last bit, where
 * that is the limit, is `edge`: within it or not.
 */
function placesInReach(ops: readonly Op[], x: readonly number[], edge: boolean): { readonly at: number[]; readonly order: number }[] {
  const h = x.map((v) => (digits(v) === 2 || digits(v) === 3 ? UNIT : 0));
  const out = new Map<string, { at: number[]; order: number }>(), seen = new Set<string>();
  const around = (p: readonly number[]): Map<string, Op> => new Map(ops.flatMap((op) => {
    const y = image(op, p), shift = y.map((v, i) => -Math.round((v - p[i]!) / N) * N);
    const within = y.every((v, i) => {
      const off = Math.abs(v + shift[i]! - p[i]!), wide = h[i]! + [0, 1, 2].reduce((s, j) => s + Math.abs(op[0][3 * i + j]!) * h[j]!, 0);
      return off <= wide + 1e-4 || off <= UNIT + (edge ? 1e-4 : -1e-4);
    });
    const lifted: Op = [op[0], op[1].map((v, i) => v + shift[i]!)];
    return within ? [[keyOf(lifted), lifted] as const] : [];
  }));
  const from: number[][] = [[...x]];
  for (let round = 0; round < 6; round++) {
    const p = from[round]!, near = [...around(p).values()], middle = sumOf(near, p).map((v) => v / near.length);
    if (middle.every((v, i) => Math.abs(v - p[i]!) < 1e-5)) break;
    from.push(middle);
  }
  for (const p of from) {
    const near = around(p), names = `around ${[...near.keys()].sort().join()}`;
    if (seen.has(names)) continue;
    seen.add(names);
    const groups = [{ group: [E], has: new Set([keyOf(E)]) }], tried = new Set<string>();
    for (const g of groups) for (const [name, op] of near) {
      const group = g.has.has(name) ? null : generated([...g.group.slice(1), op]);
      const keys = group?.map(keyOf).sort() ?? [], key = keys.join();
      if (!group || !keys.every((k) => near.has(k)) || tried.has(key)) continue;
      tried.add(key);
      groups.push({ group, has: new Set(keys) });
      if (seen.has(key)) continue;
      seen.add(key);
      const s = sumOf(group, x), m = group.length;
      if (s.some((v, i) => Math.abs(v - m * x[i]!) > (digits(x[i]!) < 2 ? 0 : UNIT * m))) continue;
      from.push(s.map((v) => v / m));
      const at = s.map((v) => v / m / N);
      out.set(at.map((v) => v.toFixed(9)).join(), { at, order: orderAt(ops, s, m) });
    }
  }
  return [...out.values()];
}

/** A cell the setting's operations keep: 5, 5, 6 Å and 120° where a row of a rotation has two entries, else a cube. */
const cellFor = (ops: readonly Op[]): UnitCell => {
  const hexagonal = ops.some(([r]) => [0, 3, 6].some((i) => r.slice(i, i + 3).filter((v) => v !== 0).length > 1));
  return { a: 5, b: 5, c: hexagonal ? 6 : 5, alpha: 90, beta: 90, gamma: hexagonal ? 120 : 90 };
};

describe("a site written with three decimals, or three and four, by every kind of special position of the 564 settings", () => {
  it("goes to the place with the most operations no coordinate moves too far for, the nearest of equals, and is counted as they say", () => {
    const random = mulberry32(321);
    const wrong: string[] = [];
    let tried = 0, moved = 0, held = 0;
    for (const { symbol } of spaceGroupSettings()) {
      const operations = buildSpaceGroup(symbol).operations;
      if (operations.length === 1) continue;
      const ops: Op[] = operations.map((o) => [o.rotation.flat(), o.translation.map((t) => Math.round(t * 48) * (N / 48))]);
      const cell = cellFor(ops), cosine = cell.gamma === 120 ? -0.5 : 0;
      const length = (d: readonly number[]): number => Math.sqrt(Math.max(0, 25 * (d[0]! ** 2 + d[1]! ** 2 + 2 * cosine * d[0]! * d[1]!) + (cell.c * d[2]!) ** 2));
      const multiplicity = (x: Vec3): number => siteMultiplicity(operations, x);
      for (let k = 0, n = 0; k < 60 && n < (cell.gamma === 120 ? 12 : 4); k++) {
        // The nearest point one or two operations fix, then 0 to 3 units off it, with three decimals or four.
        const start = [0, 1, 2].map(() => (random() < 0.3 ? Math.floor(random() * 48) * (N / 48) : Math.floor(random() * N)));
        const by = Array.from({ length: 1 + Math.floor(random() * 2) }, () => ops[Math.floor(random() * ops.length)]!).map((op): Op => [op[0], op[1].map((v, i) => v - Math.round((image(op, start)[i]! - start[i]!) / N) * N)]);
        const group = generated(by);
        if (!group || group.length === 1) continue;
        const off = random() < 0.4 ? 0 : 3 * random(), four = random() < 0.4;
        const x = sumOf(group, start).map((v) => {
          const decimals = four && random() < 0.5 ? 4 : 3;
          return Math.round((v / group.length / N + (2 * random() - 1) * off * 1e-3) * 10 ** decimals) * (N / 10 ** decimals);
        });
        if (!x.some((v) => digits(v) === 2 || digits(v) === 3)) continue;
        tried++;
        n++;
        const read = x.map((v) => Number((v / N).toFixed(4))) as unknown as Vec3;
        const to = specialPositionOf(operations, read, cell), stored = storedPositionOf(operations, read), at = to ?? read;
        const fail = (what: string): unknown => wrong.push(`${symbol} ${read.join(" ")} -> ${at.map((v) => v.toFixed(6)).join(" ")}: ${what}`);
        if (multiplicity(at) > multiplicity(stored ?? read)) fail("counted more often than by the rule from before");
        if (String(to) === String(stored)) continue;
        if (to) moved++;
        if (at.some((v, i) => Math.abs(v - read[i]!) > (digits(x[i]!) < 2 ? 0 : 1e-3) + 2e-9)) fail("moved too far");
        const judged = (edge: boolean): string => {
          const places = placesInReach(ops, x, edge).map((p) => ({ ...p, far: length(p.at.map((v, i) => v - read[i]!)) }));
          const own = places.find((p) => p.at.every((v, i) => Math.abs(v - at[i]!) < 1e-9));
          // A whole number held where the nearest point would move it: no centre of images.
          if (!own) return x.some((v) => digits(v) < 2) ? "held" : "nothing fixes it";
          if (own.order * multiplicity(at) !== ops.length) return `${own.order} operations fix it, ${multiplicity(at)} atoms`;
          // One the engine miscounts, by a higher position a little further, is no place.
          const better = places.find((p) => (p.order > own.order || (p.order === own.order && p.far < own.far - 1e-7)) && p.order * multiplicity(p.at as unknown as Vec3) === ops.length);
          return better ? `${better.at.map((v) => v.toFixed(6)).join(" ")} is better` : "";
        };
        const reason = judged(true) && judged(false);
        if (reason === "held") held++;
        else if (reason) fail(reason);
      }
    }
    expect(wrong).toEqual([]);
    expect(held).toBeLessThan(10);
    expect(tried).toBeGreaterThan(2000);
    expect(moved).toBeGreaterThan(700);
  });
});
