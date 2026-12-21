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
