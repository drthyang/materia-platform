/**
 * Pull request 288 (task 028, twin pairs), review round 1. Invented data.
 *  1. A Laue class the law does not map onto itself (monoclinic or
 *     rhombohedral data in a tetragonal or cubic metric): the pairs are taken
 *     over every member of the class, so they do not depend on which
 *     equivalent is stored, and a law and its inverse agree. Checked against
 *     a brute force of its own over the class's members.
 *  2. The owner's decision (2026-12-22): α is withheld where the two-domain
 *     H-test model does not hold (R² not in the Laue class, or R not mapping
 *     it onto itself); the pairs and ⟨H⟩ stand. Read on data twinned at a
 *     known α by a two-fold law (read) and by a three-, four- and six-fold
 *     law (withheld), in the Copilot's reflection_statistics, its reading,
 *     and the executor record (the Agent's report's "Data reading").
 */
import { describe, expect, it } from "vitest";
import type { StructureModel, UnitCell } from "@/core/crystal/types";
import type { SingleCrystalDataset } from "@/core/diffraction/types";
import type { Mat3 } from "@/core/math/types";
import { buildSpaceGroup } from "@/core/crystal/spaceGroups";
import { canonicalKey, laueRotations } from "@/core/diffraction/merge";
import { merohedralTwinLaws, type TwinLawRow } from "@/core/diagnostics/twinLaws";
import { TWIN_FRACTION_UNAVAILABLE, twinLawsView } from "@/core/diagnostics/statisticsReading";
import { mulberry32 } from "@/core/refinement/multiStart";
import { analysisOf } from "@/agent/pages";
import { executor, fakeHost, singleCrystalPort } from "@/testSupport/agentHeadless";

type V = [number, number, number];
type M = readonly (readonly number[])[];
const apply = (r: M, h: V): V => [0, 1, 2].map((i) => r[i]![0]! * h[0] + r[i]![1]! * h[1] + r[i]![2]! * h[2] + 0) as V;
/** A direct-space rotation W on the indices: Wᵀ·h. */
const onIndices = (w: M, h: V): V => [0, 1, 2].map((i) => w[0]![i]! * h[0] + w[1]![i]! * h[1] + w[2]![i]! * h[2] + 0) as V;
const inverse = (r: M): M => {
  // A rotation of the lattice: its inverse is a power of it.
  let p: M = r;
  for (let n = 0; n < 6; n++) {
    const next = [0, 1, 2].map((i) => [0, 1, 2].map((j) => p[i]![0]! * r[0]![j]! + p[i]![1]! * r[1]![j]! + p[i]![2]! * r[2]![j]!));
    if (next.every((row, i) => row.every((x, j) => x === (i === j ? 1 : 0)))) return p;
    p = next;
  }
  throw new Error("no inverse");
};

/** The brute force: unordered pairs of measured classes {A, B} with B ∋ R·a for some member a of A. */
function bruteForce(rows: readonly TwinLawRow[], ops: Parameters<typeof laueRotations>[0], r: M): number {
  const laue = laueRotations(ops);
  const measured = new Set(rows.map((x) => canonicalKey(laue, x.h, x.k, x.l)));
  const pairs = new Set<string>();
  for (const a of measured) {
    const h = a.split(",").map(Number) as V;
    for (const w of laue) {
      const b = canonicalKey(laue, ...apply(r, onIndices(w, h)));
      if (b !== a && measured.has(b)) pairs.add([a, b].sort().join(" ~ "));
    }
  }
  return pairs.size;
}

/** Each row as another member of its class: the pairs must not change. */
const restored = (rows: readonly TwinLawRow[], ops: Parameters<typeof laueRotations>[0]): TwinLawRow[] => {
  const laue = laueRotations(ops);
  return rows.map((x, i) => { const [h, k, l] = onIndices(laue[(i + 1) % laue.length]!, [x.h, x.k, x.l]); return { ...x, h, k, l }; });
};

const tetragonalMetric: UnitCell = { a: 5, b: 5, c: 7, alpha: 90, beta: 90, gamma: 90 };
const cubicMetric: UnitCell = { a: 5, b: 5, c: 5, alpha: 90, beta: 90, gamma: 90 };
const hexagonalMetric: UnitCell = { a: 5, b: 5, c: 7, alpha: 90, beta: 90, gamma: 120 };

describe("pull request 288, review round 1", () => {
  const fixtures: [string, string | number, UnitCell, TwinLawRow[], number][] = [
    // Claude: P 1 2/m 1 in a tetragonal metric; law (k, h, −l) pairs the two.
    ["P 1 2/m 1, a = b = 5, c = 7", "P 1 2/m 1", tetragonalMetric, [{ h: 0, k: 1, l: -3, intensity: 100, sigma: 1 }, { h: 1, k: 0, l: 3, intensity: 50, sigma: 1 }], 1 / 3],
    // Codex: R −3 on rhombohedral axes in a cubic metric, R = diag(1, −1, −1).
    ["R −3 (rhombohedral axes), a = 5, 90°", "R -3 :R", cubicMetric, [{ h: 3, k: -3, l: 2, intensity: 124, sigma: 1 }, { h: 3, k: 3, l: -2, intensity: 154, sigma: 1 }], 30 / 278],
    // Codex: P 2 in a cubic metric, R = (k, l, h) and its inverse (l, h, k).
    ["P 1 2 1, a = b = c = 5", "P 1 2 1", cubicMetric, [{ h: 3, k: 3, l: -3, intensity: 151, sigma: 1 }, { h: 3, k: 3, l: 3, intensity: 169, sigma: 1 }], 18 / 320],
  ];

  for (const [name, group, cell, rows, h] of fixtures) {
    it(`1: ${name}: every law's pairs over the whole class, whichever member is stored, a law and its inverse alike`, () => {
      const sg = buildSpaceGroup(group, cell);
      const laws = merohedralTwinLaws(rows, cell, sg);
      expect(laws.length).toBeGreaterThan(0);
      const again = merohedralTwinLaws(restored(rows, sg.operations), cell, sg);
      for (const law of laws) {
        const r = law.matrix as unknown as M;
        expect(law.pairs, law.indices).toBe(bruteForce(rows, sg.operations, r));
        expect(bruteForce(rows, sg.operations, inverse(r)), `${law.indices}, inverse`).toBe(law.pairs);
        expect(again.find((x) => x.indices === law.indices)!.pairs, `${law.indices}, another member stored`).toBe(law.pairs);
      }
      // The two reflections are paired by at least one law, at their own ⟨H⟩.
      const paired = laws.filter((l) => l.pairs > 0);
      expect(paired.length).toBeGreaterThan(0);
      for (const l of paired) expect(l.meanH).toBeCloseTo(h, 12);
    });
  }

  /** P −1 data (one reflection per class), Wilson-like, twinned by `law` at α (two domains). */
  function twinned(cell: UnitCell, law: Mat3, alpha: number, seed = 3): TwinLawRow[] {
    const sg = buildSpaceGroup("P -1", cell);
    const laue = laueRotations(sg.operations);
    const random = mulberry32(seed);
    const truth = new Map<string, number>();
    for (let h = -7; h <= 7; h++) for (let k = -7; k <= 7; k++) for (let l = -7; l <= 7; l++) {
      if (!(h || k || l)) continue;
      const key = canonicalKey(laue, h, k, l);
      if (!truth.has(key)) truth.set(key, -Math.log(1 - random() * 0.999) * 1000 + 50);
    }
    const rows: TwinLawRow[] = [];
    for (const [key, i] of truth) {
      const hkl = key.split(",").map(Number) as V;
      const partner = truth.get(canonicalKey(laue, ...apply(law as unknown as M, hkl)));
      if (partner === undefined) continue;
      rows.push({ h: hkl[0], k: hkl[1], l: hkl[2], intensity: (1 - alpha) * i + alpha * partner, sigma: 1 });
    }
    return rows;
  }
  const P1 = (cell: UnitCell): ReturnType<typeof buildSpaceGroup> => buildSpaceGroup("P -1", cell);
  const twoFoldZ: Mat3 = [[-1, 0, 0], [0, -1, 0], [0, 0, 1]];
  const fourFoldZ: Mat3 = [[0, -1, 0], [1, 0, 0], [0, 0, 1]];
  const threeFold: Mat3 = [[0, 1, 0], [0, 0, 1], [1, 0, 0]];
  const sixFoldZ: Mat3 = [[1, -1, 0], [1, 0, 0], [0, 0, 1]];

  it("2: a two-fold law's α is read (P −1, twinned by −h, −k, l at 0.3); its two-domain model holds", () => {
    const laws = merohedralTwinLaws(twinned(tetragonalMetric, twoFoldZ, 0.3), tetragonalMetric, P1(tetragonalMetric));
    const law = laws.find((l) => l.indices === "h, k, l → −h, −k, l")!;
    expect(law.twoDomain).toBe(true);
    // An estimate from about 1,700 pairs of a Wilson-like field: 0.3 within its spread.
    expect(law.alpha).toBeGreaterThan(0.24);
    expect(law.alpha).toBeLessThan(0.38);
    expect(laws[0]).toBe(law);
  });

  for (const [name, cell, law] of [["four-fold (k, −h, l)", tetragonalMetric, fourFoldZ], ["three-fold (k, l, h)", cubicMetric, threeFold], ["six-fold", hexagonalMetric, sixFoldZ]] as const) {
    it(`2: a ${name} law's α is withheld (P −1, twinned by it at 0.3): the pairs and ⟨H⟩ stand, and the reading says why`, () => {
      const laws = merohedralTwinLaws(twinned(cell, law, 0.3), cell, P1(cell));
      const higher = laws.filter((l) => !l.twoDomain);
      expect(higher.length).toBeGreaterThan(0);
      for (const l of higher) {
        expect(Number.isNaN(l.alpha), l.indices).toBe(true);
        expect(l.pairs).toBeGreaterThan(0);
        expect(Number.isFinite(l.meanH)).toBe(true);
      }
      // Round 2 (the owner's decision): every law listed by ⟨H⟩, the lowest first, α or not.
      const hs = laws.filter((l) => l.pairs > 0).map((l) => l.meanH);
      expect(hs).toEqual([...hs].sort((a, b) => a - b));
      const view = twinLawsView(laws) as { laws: { indices: string; alpha: unknown; meanH?: number; pairs: number }[]; reading: string };
      for (const l of higher) {
        const row = view.laws.find((x) => x.indices === l.indices)!;
        expect(row.alpha).toBe(TWIN_FRACTION_UNAVAILABLE);
        expect(row.meanH).toBeGreaterThan(0);
      }
      expect(view.reading).toContain("the law applied twice does not give an equivalent reflection");
      expect(view.reading).toContain(higher[0]!.indices.replace("h, k, l → ", "(h, k, l) → ("));
    });
  }

  it("2: with no two-domain law at all, the reading gives no ⟨H⟩ = ½ − α", () => {
    // P 1 2/m 1 in a tetragonal metric: the laws that do not map its Laue class onto itself (2z, which does, is left out).
    const sg = buildSpaceGroup("P 1 2/m 1", tetragonalMetric);
    const all = merohedralTwinLaws(fixtures[0]![3], tetragonalMetric, sg);
    expect(all.some((l) => l.twoDomain)).toBe(true);
    const laws = all.filter((l) => !l.twoDomain);
    expect(laws.length).toBeGreaterThan(0);
    const view = twinLawsView(laws) as { reading: string; laws: { alpha: unknown }[] };
    expect(view.reading).not.toContain("½ − α over");
    expect(view.reading).toContain("but the law does not map the Laue class onto itself");
    expect(view.laws.every((l) => l.alpha === TWIN_FRACTION_UNAVAILABLE)).toBe(true);
  });

  it("2, 3: the executor record (the Agent's report's \"Data reading\") names a two-fold twin's α, and no withheld one", async () => {
    const structure = (cell: UnitCell): StructureModel => ({
      id: "s", name: "s", cell, spaceGroup: P1(cell),
      sites: [{ label: "Mn1", element: "Mn", position: [0.1, 0.2, 0.3], occupancy: 1, adp: { kind: "isotropic", bIso: 0.5 } }],
    }) as unknown as StructureModel;
    const dataset = (rows: readonly TwinLawRow[]): SingleCrystalDataset => ({ id: "d", name: "d", radiation: { kind: "neutron", wavelength: 1.5 }, reflections: rows.map((r) => ({ h: r.h, k: r.k, l: r.l, iObs: r.intensity, sigma: r.sigma })) });
    const summary = async (cell: UnitCell, law: Mat3): Promise<string> => {
      const { port } = singleCrystalPort(structure(cell), dataset(twinned(cell, law, 0.3)));
      const { host, records } = fakeHost(port);
      await executor(host, "auto").ex.run("reflection_statistics", {});
      return records.get(analysisOf(port))!.dataCheck!.summary;
    };
    // Round 2 (the owner's decision): every law listed, and the likely twin, the lowest ⟨H⟩, named; its α, or that it is withheld.
    expect(await summary(tetragonalMetric, twoFoldZ)).toMatch(/the likely twin, the lowest ⟨H⟩: \(h, k, l\) → \(−h, −k, l\), α ≈ 0\.[23]/);
    const four = await summary(tetragonalMetric, fourFoldZ);
    expect(four).toMatch(/the likely twin, the lowest ⟨H⟩: \(h, k, l\) → \((k, −h|−k, h), l\)( or [^;]*\(the H-test cannot tell them apart\))?, its α withheld: refine its fraction with set_twin/);
    expect(four).not.toMatch(/likely twin[^;]*α ≈/);
  });
});
