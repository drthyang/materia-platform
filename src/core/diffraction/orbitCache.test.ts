/**
 * Task 037: the orbit cache of `distinctSiteOps` (structureFactor.ts).
 *  - Its reuse bound comes from the operations' own rows: in a skewed setting
 *    an image difference moves faster than the 6 per move once assumed, and a
 *    reused orbit could keep an image that, fresh, coincides.
 *  - It holds at most ORBIT_CACHE_LIMIT orbits per operation list (it kept one
 *    per coarse position, without end); an orbit dropped is worked out again,
 *    to the same operations.
 */
import { describe, expect, it } from "vitest";
import type { SymmetryOperation } from "@/core/crystal/types";
import type { Vec3 } from "@/core/math/types";
import { buildSpaceGroup } from "@/core/crystal/spaceGroups";
import { distinctSiteOps, ORBIT_CACHE_LIMIT, orbitCacheSize } from "@/core/diffraction/structureFactor";

const CELL = { a: 4.7, b: 5.2, c: 5.7, alpha: 90, beta: 104, gamma: 90 };
const op = (rotation: SymmetryOperation["rotation"], xyz: string): SymmetryOperation => ({ rotation, translation: [0, 0, 0], xyz });

describe("task 037: the orbit cache", () => {
  it("in a skewed setting the reuse bound is the operations' own: a two-fold R = (1 8 0 / 0 −1 0 / 0 0 −1), Mn at y = 0.000140 then 0.000124", () => {
    // R² = 1. The images (0, y, 0) and (8y, −y, 0) differ by 8y along a: two images at y = 0.000140 (8y = 0.00112 > 10⁻³, by
    // 0.00012), one at y = 0.000124 (8y = 0.000992). Both positions round to one coarse key, and the move, 1.6·10⁻⁵, is within
    // 0.00012 / 6 but not 0.00012 / 8.
    const ops = [op([[1, 0, 0], [0, 1, 0], [0, 0, 1]], "x,y,z"), op([[1, 8, 0], [0, -1, 0], [0, 0, -1]], "x+8y,-y,-z")];
    expect(distinctSiteOps(ops, [0, 0.00014, 0])).toHaveLength(2);
    const moved = distinctSiteOps(ops, [0, 0.000124, 0]);
    const fresh = distinctSiteOps([...ops], [0, 0.000124, 0]);
    expect(fresh).toHaveLength(1);
    expect(moved).toEqual(fresh);
  });

  it("holds at most ORBIT_CACHE_LIMIT orbits per operation list, and an orbit dropped is worked out again, the same", () => {
    const ops = buildSpaceGroup("P -1", CELL).operations;
    const at = (i: number): Vec3 => [0.1 + i * 1e-4, 0.2, 0.3];
    const first = distinctSiteOps(ops, at(0));
    for (let i = 1; i < 10_000; i++) distinctSiteOps(ops, at(i));
    expect(orbitCacheSize(ops)).toBe(ORBIT_CACHE_LIMIT);
    // The first position's orbit was dropped: worked out again, it is the one a fresh list gives, and the first's.
    expect(distinctSiteOps(ops, at(0))).toEqual(distinctSiteOps([...ops], at(0)));
    expect(distinctSiteOps(ops, at(0))).toEqual(first);
    expect(orbitCacheSize(ops)).toBe(ORBIT_CACHE_LIMIT);
  });

  it("a standard setting's bound is 4 (hexagonal rows sum to 2): a move within margin / 4 keeps the orbit, as fresh", () => {
    const ops = buildSpaceGroup("P 6/m m m", { a: 4, b: 4, c: 5, alpha: 90, beta: 90, gamma: 120 }).operations;
    const pos: Vec3 = [0.3333, 0.6667, 0.0004];
    const a = distinctSiteOps(ops, pos);
    const b = distinctSiteOps(ops, [0.33332, 0.66668, 0.00041]);
    expect(a.length).toBe(distinctSiteOps([...ops], pos).length);
    expect(b).toEqual(distinctSiteOps([...ops], [0.33332, 0.66668, 0.00041]));
  });
});
