/**
 * Ties that follow other ties, whatever order the rows stand in. `resolveTies`
 * took them in the rows' order, so a tie read its leader's stored number when
 * that leader was tied itself and stood below it: a = 2b + 1, b = c with c = 3
 * gave a = 3 for 7.
 */
import { describe, expect, it } from "vitest";
import type { RefinementParameter } from "@/core/refinement/types";
import { resolveTies, withCurrentTies } from "@/core/refinement/constraints";

const row = (id: string, value: number, expression?: string): RefinementParameter => ({ id, label: id, kind: "bIso", value, initialValue: value, fixed: !!expression, ...(expression ? { expression } : {}) });
const values = (rows: readonly RefinementParameter[]): Record<string, number> => Object.fromEntries(rows.map((p) => [p.id, p.value]));
const orders = <T,>(xs: readonly T[]): T[][] => (xs.length < 2 ? [[...xs]] : xs.flatMap((x, i) => orders([...xs.slice(0, i), ...xs.slice(i + 1)]).map((rest) => [x, ...rest])));

describe("a tie to a tied row", () => {
  it("a = 2b + 1, b = c, c = 3: 7, 3, 3 in every order of the rows", () => {
    for (const rows of orders([row("a", 1, "= 2*b+1"), row("b", 1, "= c"), row("c", 3)])) {
      const at = rows.map((p) => p.id).join(" ");
      expect(resolveTies(rows, values(rows)), at).toEqual({ a: 7, b: 3, c: 3 });
      expect(values(withCurrentTies(rows)), at).toEqual({ a: 7, b: 3, c: 3 });
    }
  });

  it("through a sum and a magnitude: d = 1 − (a + b) = 0.4, m = hypot(b, d) = 0.5", () => {
    for (const rows of orders([row("m", 0, "= hypot(b, d)"), row("d", 0, "= 1 - sum(a, b)"), row("b", 0, "= a"), row("a", 0.3)])) {
      const got = resolveTies(rows, values(rows));
      expect(got.d).toBeCloseTo(0.4, 14);
      expect(got.m).toBeCloseTo(0.5, 14);
    }
  });

  it("one that comes back to itself is said, not followed round", () => {
    const rows = [row("a", 1, "= b"), row("b", 2, "= 0.5*c"), row("c", 3, "= a"), row("d", 4)];
    expect(() => resolveTies(rows, values(rows))).toThrow('Tie for "a" follows itself: a → b → c → a');
    expect(() => resolveTies([row("x", 1, "= x")], { x: 1 })).toThrow('Tie for "x" follows itself: x → x');
  });
});

describe("loops that share rows", () => {
  it("a = b + c, b = a, c = b at 1, 2, 3: all three keep their numbers in every order of the rows", () => {
    for (const rows of orders([row("a", 1, "= sum(b, c)"), row("b", 2, "= a"), row("c", 3, "= b")])) {
      const at = rows.map((p) => p.id).join(" ");
      expect(values(withCurrentTies(rows)), at).toEqual({ a: 1, b: 2, c: 3 });
      expect(() => resolveTies(rows, values(rows)), at).toThrow(/^Tie for "(.)" follows itself: \1 → .* → \1$/);
    }
  });

  it("a row that reads one keeps its number too, and one that does not is brought along", () => {
    for (const rows of orders([row("a", 1, "= b"), row("b", 2, "= a"), row("behind", 5, "= 2*a"), row("free", 3), row("clear", 0, "= 2*free")])) {
      expect(values(withCurrentTies(rows)), rows.map((p) => p.id).join(" ")).toEqual({ a: 1, b: 2, behind: 5, free: 3, clear: 6 });
    }
  });

  it("600 random sets: held are the rows that can reach themselves or a row that can, found by following every path", () => {
    let seed = 7;
    const random = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
    let loops = 0;
    for (let n = 0; n < 600; n++) {
      const ids = ["a", "b", "c", "d", "e", "f"];
      const reads = new Map(ids.map((id) => [id, ids.filter(() => random() < 0.14)]));
      const rows = ids.map((id, i) => row(id, i + 1, reads.get(id)!.length ? `= 0.5 + sum(${reads.get(id)!.join(", ")})` : undefined));
      const reach = (id: string): Set<string> => { const out = new Set<string>(); const go = (x: string): void => reads.get(x)!.forEach((y) => { if (!out.has(y)) { out.add(y); go(y); } }); go(id); return out; };
      const inLoop = new Set(ids.filter((id) => reach(id).has(id)));
      const held = new Set(ids.filter((id) => inLoop.has(id) || [...reach(id)].some((x) => inLoop.has(x))));
      if (held.size) loops++;
      const want = (id: string): number => (held.has(id) || !reads.get(id)!.length ? ids.indexOf(id) + 1 : reads.get(id)!.reduce((t, x) => t + want(x), 0.5));
      const shuffled = [...rows].sort(() => random() - 0.5);
      const got = values(withCurrentTies(shuffled));
      for (const id of ids) expect(got[id], `${n}: ${id}`).toBeCloseTo(want(id), 12);
      if (held.size) expect(() => resolveTies(shuffled, values(shuffled))).toThrow(/follows itself/);
      else for (const id of ids) expect(resolveTies(shuffled, values(shuffled))[id]).toBeCloseTo(want(id), 12);
    }
    expect(loops).toBeGreaterThan(100);
    expect(loops).toBeLessThan(500);
  });
});

describe("one tie that cannot be worked out", () => {
  const bad = [row("p", 1, "= 2 +* q"), row("u", 5, "= nobody"), row("a", 1, "= b"), row("b", 2, "= a"), row("ok", 0, "= 2*c"), row("after", 0, "= ok"), row("onbad", 0, "= 3*u"), row("c", 3)];
  it("keeps its number, and every other tie is brought along", () => {
    expect(values(withCurrentTies(bad))).toEqual({ p: 1, u: 5, a: 1, b: 2, ok: 6, after: 6, onbad: 15, c: 3 });
  });
  it("is what the fit reports, the first in the rows' order", () => {
    expect(() => resolveTies(bad, values(bad))).toThrow('Unsupported tie expression: "= 2 +* q"');
    expect(() => resolveTies(bad.slice(1), values(bad))).toThrow('Tie for "u" references unknown parameter "nobody"');
  });
});
