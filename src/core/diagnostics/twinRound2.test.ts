/**
 * Pull request 288 (task 028, twin pairs), review round 2. Invented data.
 *  1. The owner's decision (2026-12-22): every law listed with its pairs and
 *     ⟨H⟩ (α only where the two-domain model holds), and the likely twin named,
 *     the law with the lowest ⟨H⟩, whether its α is read or withheld; never a
 *     kept law over a withheld one with a lower ⟨H⟩. In reflection_statistics'
 *     ranking, its reading, the executor record (the Agent's report's "Data
 *     reading").
 *  2. The words: a two-fold law that does not map the Laue class onto itself
 *     does exchange h and R·h; a law with no pair has no ⟨H⟩.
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
const mul = (a: M, b: M): number[][] => [0, 1, 2].map((i) => [0, 1, 2].map((j) => a[i]![0]! * b[0]![j]! + a[i]![1]! * b[1]![j]! + a[i]![2]! * b[2]![j]!));
const key = (a: M): string => a.map((r) => r.join(",")).join(";");

/** Whether `law` is in the coset of `twin`: law·g = twin for a rotation g of the Laue class (on the indices, Wᵀ). */
function sameCoset(law: M, twin: M, group: string, cell: UnitCell): boolean {
  const onIndices = laueRotations(buildSpaceGroup(group, cell).operations).map((w) => [0, 1, 2].map((i) => [0, 1, 2].map((j) => w[j]![i]!)));
  return onIndices.some((g) => key(mul(law, g)) === key(twin));
}

/** One reflection per Laue class, Wilson-like, twinned by `law` at α (two domains: the stored member and its image). */
function twinned(group: string, cell: UnitCell, law: Mat3, alpha: number, seed = 5): TwinLawRow[] {
  const laue = laueRotations(buildSpaceGroup(group, cell).operations);
  const random = mulberry32(seed);
  const truth = new Map<string, number>();
  for (let h = -7; h <= 7; h++) for (let k = -7; k <= 7; k++) for (let l = -7; l <= 7; l++) {
    if (!(h || k || l)) continue;
    const c = canonicalKey(laue, h, k, l);
    if (!truth.has(c)) truth.set(c, -Math.log(1 - random() * 0.999) * 1000 + 50);
  }
  const rows: TwinLawRow[] = [];
  for (const [c, i] of truth) {
    const hkl = c.split(",").map(Number) as V;
    const partner = truth.get(canonicalKey(laue, ...apply(law as unknown as M, hkl)));
    if (partner === undefined) continue;
    rows.push({ h: hkl[0], k: hkl[1], l: hkl[2], intensity: (1 - alpha) * i + alpha * partner, sigma: 1 });
  }
  return rows;
}

const tetragonalMetric: UnitCell = { a: 5, b: 5, c: 7, alpha: 90, beta: 90, gamma: 90 };
const cubicMetric: UnitCell = { a: 5, b: 5, c: 5, alpha: 90, beta: 90, gamma: 90 };
const name = (indices: string): string => `${indices.replace("h, k, l → ", "(h, k, l) → (")})`;

/** The executor record's data line, as the Agent's report prints it. */
async function record(group: string, cell: UnitCell, rows: readonly TwinLawRow[]): Promise<string> {
  const structure = { id: "s", name: "s", cell, spaceGroup: buildSpaceGroup(group, cell), sites: [{ label: "Mn1", element: "Mn", position: [0.1, 0.2, 0.3], occupancy: 1, adp: { kind: "isotropic", bIso: 0.5 } }] } as unknown as StructureModel;
  const dataset: SingleCrystalDataset = { id: "d", name: "d", radiation: { kind: "neutron", wavelength: 1.5 }, reflections: rows.map((r) => ({ h: r.h, k: r.k, l: r.l, iObs: r.intensity, sigma: r.sigma })) };
  const { port } = singleCrystalPort(structure, dataset);
  const { host, records } = fakeHost(port);
  await executor(host, "auto").ex.run("reflection_statistics", {});
  return records.get(analysisOf(port))!.dataCheck!.summary;
}

describe("pull request 288, review round 2", () => {
  it("1: P 1 2/m 1 in a tetragonal metric twinned at 0.4 by (k, h, −l), every member measured: a withheld law of the lowest ⟨H⟩ named, not the kept (h, −k, −l)", async () => {
    const cell = tetragonalMetric;
    const laue = laueRotations(buildSpaceGroup("P 1 2/m 1", cell).operations);
    const random = mulberry32(5);
    const truth = new Map<string, number>();
    for (let h = -7; h <= 7; h++) for (let k = -7; k <= 7; k++) for (let l = -7; l <= 7; l++) { if (!(h || k || l)) continue; const c = canonicalKey(laue, h, k, l); if (!truth.has(c)) truth.set(c, -Math.log(1 - random() * 0.999) * 1000 + 50); }
    const I = (h: number, k: number, l: number): number | undefined => truth.get(canonicalKey(laue, h, k, l));
    // Unmerged: every member measured, each the mean of its own and its image's by (k, h, −l), at 0.4.
    const rows: TwinLawRow[] = [];
    for (let h = -7; h <= 7; h++) for (let k = -7; k <= 7; k++) for (let l = -7; l <= 7; l++) { if (!(h || k || l)) continue; const [a, b] = [I(h, k, l), I(k, h, -l)]; if (a !== undefined && b !== undefined) rows.push({ h, k, l, intensity: 0.6 * a + 0.4 * b, sigma: 1 }); }
    const laws = merohedralTwinLaws(rows, cell, buildSpaceGroup("P 1 2/m 1", cell));
    const first = laws[0]!;
    const kept = laws.find((l) => l.twoDomain)!;
    expect(kept.indices).toBe("h, k, l → h, −k, −l");
    expect(first.twoDomain).toBe(false);
    expect(first.meanH).toBeLessThan(kept.meanH - 0.03);
    // The twin's own law is among the lowest (a tie with the four-fold that pairs the same classes).
    const twin = laws.find((l) => l.indices === "h, k, l → k, h, −l")!;
    expect(twin.meanH).toBeCloseTo(first.meanH, 12);
    for (const l of laws.slice(1)) if (l.pairs > 0) expect(l.meanH).toBeGreaterThanOrEqual(first.meanH);
    const view = twinLawsView(laws, { twin: "set_twin" }) as { likely: { indices: string; alpha: unknown }; reading: string; laws: { indices: string }[] };
    expect(view.likely.indices).toBe(first.indices);
    expect(view.likely.alpha).toBe(TWIN_FRACTION_UNAVAILABLE);
    expect(view.laws.map((l) => l.indices)).toEqual(laws.map((l) => l.indices));
    // The tie with the four-fold that pairs the same classes is named with it (the last round).
    expect(view.reading).toContain(`The likely twin, the law with the lowest ⟨H⟩: ${name(first.indices)} or `);
    expect(view.reading).toContain("its α is not read (below), so refine its fraction with set_twin.");
    const line = await record("P 1 2/m 1", cell, rows);
    expect(line).toContain(`the likely twin, the lowest ⟨H⟩: ${name(first.indices)} or `);
    expect(line).toContain("(the H-test cannot tell them apart), its α withheld: refine its fraction with set_twin");
    expect(line).not.toMatch(/likely twin[^;]*h, −k, −l/);
    for (const l of laws) expect(line).toContain(name(l.indices));
  });

  it("1: P −1 in a cubic metric twinned by a three-fold at 0.3: a three-fold is named, not a two-fold", async () => {
    const three: Mat3 = [[0, 1, 0], [0, 0, 1], [1, 0, 0]];
    const rows = twinned("P -1", cubicMetric, three, 0.3);
    const laws = merohedralTwinLaws(rows, cubicMetric, buildSpaceGroup("P -1", cubicMetric));
    expect(laws[0]!.notTwoDomain).toContain("order");
    expect(sameCoset(laws[0]!.matrix as unknown as M, three, "P -1", cubicMetric) || sameCoset(laws[0]!.matrix as unknown as M, [[0, 0, 1], [1, 0, 0], [0, 1, 0]], "P -1", cubicMetric)).toBe(true);
    const line = await record("P -1", cubicMetric, rows);
    expect(line).toMatch(new RegExp(`the likely twin, the lowest ⟨H⟩: ${name(laws[0]!.indices).replace(/[()]/g, "\\$&")}( or [^;]*\\(the H-test cannot tell them apart\\))?, its α withheld`));
  });

  it("1: two reflections, (0, 1, −3) I 100 and (1, 0, 3) I 50 (P 1 2/m 1, tetragonal metric): every law in the record, the withheld ones too", async () => {
    const rows: TwinLawRow[] = [{ h: 0, k: 1, l: -3, intensity: 100, sigma: 1 }, { h: 1, k: 0, l: 3, intensity: 50, sigma: 1 }];
    const laws = merohedralTwinLaws(rows, tetragonalMetric, buildSpaceGroup("P 1 2/m 1", tetragonalMetric));
    const line = await record("P 1 2/m 1", tetragonalMetric, rows);
    for (const l of laws) expect(line, l.indices).toContain(name(l.indices));
    expect(line).toMatch(/⟨H⟩ 0\.333 over 1 pair, α withheld/);
    expect(line).toMatch(/no pair/);
  });

  it("2: the words: a two-fold that does not map the class onto itself exchanges h and R·h; no ⟨H⟩ is claimed for a law with no pair", () => {
    const rows: TwinLawRow[] = [{ h: 0, k: 1, l: -3, intensity: 100, sigma: 1 }, { h: 1, k: 0, l: 3, intensity: 50, sigma: 1 }];
    const laws = merohedralTwinLaws(rows, tetragonalMetric, buildSpaceGroup("P 1 2/m 1", tetragonalMetric));
    const classOnly = laws.filter((l) => l.notTwoDomain && !l.notTwoDomain.includes("order"));
    expect(classOnly.length).toBeGreaterThan(0);
    const reading = (twinLawsView(laws, { twin: "set_twin" }) as { reading: string }).reading;
    expect(reading).toContain(`For ${classOnly.map((l) => name(l.indices)).join(", ")}, a twin by ${classOnly.length === 1 ? "it" : "each"} exchanges h and R·h, but the law does not map the Laue class onto itself`);
    expect(reading).not.toContain("Their pairs and ⟨H⟩");
    const view = twinLawsView(laws) as { laws: { pairs: number; meanH?: number }[] };
    for (const l of view.laws) expect(l.meanH === undefined, String(l.pairs)).toBe(l.pairs === 0);
  });
});
