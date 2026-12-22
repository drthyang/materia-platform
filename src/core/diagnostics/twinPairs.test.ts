/**
 * Task 028: the twin test compares each pair (h, R·h) once, for a law of any
 * order. Before, it took a pair only where R·h sorted after h, which is each
 * pair once for a two-fold (R·R·h is h) and half of them for a three-, four- or
 * six-fold. The counts here are a brute force of their own: P −1 (Laue class
 * −1: h and −h one reflection) in a tetragonal and a hexagonal metric, every
 * law the lattice offers, merged and unmerged, in two batches. Invented data.
 */
import { describe, expect, it } from "vitest";
import type { UnitCell } from "@/core/crystal/types";
import { buildSpaceGroup } from "@/core/crystal/spaceGroups";
import { mulberry32 } from "@/core/refinement/multiStart";
import { merohedralTwinLaws, type TwinLawRow } from "@/core/diagnostics/twinLaws";

type V = [number, number, number];
type M = readonly (readonly number[])[];
const apply = (r: M, h: V): V => [0, 1, 2].map((i) => r[i]![0]! * h[0] + r[i]![1]! * h[1] + r[i]![2]! * h[2]) as V;
/** P −1's Laue class: h and −h, the lexicographically larger one names them. */
const canon = (h: V): string => { const m = h.map((x) => -x + 0) as V; const [a, b] = [h.join(","), m.join(",")]; return h[0] > m[0] || (h[0] === m[0] && (h[1] > m[1] || (h[1] === m[1] && h[2] >= m[2]))) ? a : b; };
const orderOf = (r: M): number => { let p: V[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]; for (let n = 1; n <= 6; n++) { p = p.map((v) => apply(r, v)); const id = p.every((v, i) => v.every((x, j) => Math.abs(Math.abs(x) - (i === j ? 1 : 0)) < 1e-9) && v[i] !== 0); if (id && p.every((v, i) => Math.sign(v[i]!) === Math.sign(p[0]![0]!))) return n; } return 0; };

/** Strong reflections in two batches, some measured twice; P −1. */
function data(seed: number, batches: boolean, unmerged: boolean): TwinLawRow[] {
  const random = mulberry32(seed);
  const rows: TwinLawRow[] = [];
  for (let h = -3; h <= 3; h++) for (let k = -3; k <= 3; k++) for (let l = 0; l <= 2; l++) {
    if (!(h || k || l) || random() < 0.3) continue;
    const I = 20 - 15 * Math.log(1 - random() * 0.99);
    const batch = batches ? (random() < 0.5 ? 1 : 2) : undefined;
    const row = { h, k, l, intensity: I, sigma: 1, ...(batch !== undefined ? { batch } : {}) };
    rows.push(row);
    if (unmerged) rows.push({ ...row, h: -h + 0, k: -k + 0, l: -l + 0, intensity: I * 1.01 });
  }
  return rows;
}

/** The brute force: every pair {h, R·h} of reflections strong in one batch, and those strong only in different batches. */
function bruteForce(rows: readonly TwinLawRow[], r: M): { pairs: number; across: number } {
  const where = new Map<string, Set<string>>();
  for (const row of rows) { const key = canon([row.h, row.k, row.l]); where.set(key, (where.get(key) ?? new Set()).add(String(row.batch ?? ""))); }
  const within = new Set<string>();
  const across = new Set<string>();
  for (const [key, batches] of where) {
    const partner = canon(apply(r, key.split(",").map(Number) as V));
    if (partner === key || !where.has(partner)) continue;
    const pair = [key, partner].sort().join(" ~ ");
    const theirs = where.get(partner)!;
    const shared = [...batches].filter((b) => theirs.has(b));
    shared.forEach((b) => within.add(`${b}: ${pair}`));
    if (shared.length === 0) across.add(pair);
  }
  return { pairs: within.size, across: across.size };
}

const metrics: [string, UnitCell, number[]][] = [
  ["tetragonal metric", { a: 5, b: 5, c: 7, alpha: 90, beta: 90, gamma: 90 }, [2, 4]],
  ["hexagonal metric", { a: 5, b: 5, c: 7, alpha: 90, beta: 90, gamma: 120 }, [2, 3, 6]],
];

describe("task 028: each pair (h, R·h) once, for a law of any order", () => {
  for (const [name, cell, orders] of metrics) {
    for (const [batches, unmerged] of [[false, false], [true, false], [true, true]] as const) {
      it(`${name}, ${batches ? "two batches" : "one batch"}, ${unmerged ? "unmerged" : "merged"}: the brute force's counts for every law (orders ${orders.join(", ")})`, () => {
        const rows = data(7, batches, unmerged);
        const laws = merohedralTwinLaws(rows, cell, buildSpaceGroup("P -1", cell), { minIOverSigma: 3 });
        expect([...new Set(laws.map((law) => orderOf(law.matrix as unknown as M)))].sort()).toEqual(orders);
        for (const law of laws) {
          const want = bruteForce(rows, law.matrix as unknown as M);
          expect([law.pairs, law.pairsAcrossBatches ?? 0], `${law.indices} (order ${orderOf(law.matrix as unknown as M)})`).toEqual([want.pairs, want.across]);
        }
        // A law and its inverse pair the same reflections: the same pairs, ⟨H⟩ and α (main gave them different counts).
        const key = (r: M): string => r.map((row) => row.join(",")).join(";");
        const inverse = (r: M): M => [0, 1, 2].map((i) => [0, 1, 2].map((j) => { let p: M = r; for (let n = 1; n < orderOf(r) - 1; n++) p = [0, 1, 2].map((a) => [0, 1, 2].map((b) => [0, 1, 2].reduce((t, c) => t + p[a]![c]! * r[c]![b]!, 0))); return orderOf(r) === 2 ? r[i]![j]! : p[i]![j]!; }));
        for (const law of laws.filter((x) => orderOf(x.matrix as unknown as M) > 2)) {
          const inv = laws.find((x) => key(x.matrix as unknown as M) === key(inverse(law.matrix as unknown as M)));
          expect(inv, law.indices).toBeDefined();
          expect([inv!.pairs, inv!.pairsAcrossBatches]).toEqual([law.pairs, law.pairsAcrossBatches]);
          // The same pairs, summed in another order: equal to the last bits.
          expect(inv!.meanH).toBeCloseTo(law.meanH, 12);
          // α where the two-domain model holds; withheld (NaN) for both where it does not (288's round 1, the owner's decision).
          if (law.twoDomain) expect(inv!.alpha).toBeCloseTo(law.alpha, 12);
          else expect([Number.isNaN(law.alpha), Number.isNaN(inv!.alpha), inv!.twoDomain]).toEqual([true, true, false]);
        }
      });
    }
  }
});
