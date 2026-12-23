/**
 * Pull request 288, the last round (the owner's decisions, 2026-12-22):
 *  1. laws the H-test cannot tell apart (a law and its inverse pair the same
 *     classes: one ⟨H⟩) are named together;
 *  4. a likely twin only from a law with 20 pairs or more; fewer: "too few
 *     pairs to tell";
 *  5. wherever a law of order 3, 4 or 6 is listed, a line that its ⟨H⟩ is not
 *     on the two-fold scale;
 *  6. at the line, figures enough that the comparison reads true.
 * Invented data.
 */
import { describe, expect, it } from "vitest";
import type { StructureModel, UnitCell } from "@/core/crystal/types";
import type { SingleCrystalDataset } from "@/core/diffraction/types";
import type { Mat3 } from "@/core/math/types";
import { buildSpaceGroup } from "@/core/crystal/spaceGroups";
import { canonicalKey, laueRotations } from "@/core/diffraction/merge";
import { merohedralTwinLaws, type TwinLawRow, type TwinLawTest } from "@/core/diagnostics/twinLaws";
import { MIN_TWIN_PAIRS, NO_TWIN, twinLawsView } from "@/core/diagnostics/statisticsReading";
import { mulberry32 } from "@/core/refinement/multiStart";
import { analysisOf } from "@/agent/pages";
import { executor, fakeHost, singleCrystalPort } from "@/testSupport/agentHeadless";

type V = [number, number, number];
const apply = (r: Mat3, h: V): V => [0, 1, 2].map((i) => r[i]![0]! * h[0] + r[i]![1]! * h[1] + r[i]![2]! * h[2] + 0) as V;
const tetragonal: UnitCell = { a: 5, b: 5, c: 7, alpha: 90, beta: 90, gamma: 90 };
const fourFold: Mat3 = [[0, -1, 0], [1, 0, 0], [0, 0, 1]];

/** Every member measured, each twinned with its own image by `law` at α. */
function data(group: string, law: Mat3, alpha: number, seed = 11): TwinLawRow[] {
  const laue = laueRotations(buildSpaceGroup(group, tetragonal).operations);
  const random = mulberry32(seed);
  const truth = new Map<string, number>();
  for (let h = -7; h <= 7; h++) for (let k = -7; k <= 7; k++) for (let l = -7; l <= 7; l++) {
    if (!(h || k || l)) continue;
    const c = canonicalKey(laue, h, k, l);
    if (!truth.has(c)) { const z = Math.sqrt(-2 * Math.log(1 - random() * 0.999)) * Math.cos(2 * Math.PI * random()); truth.set(c, z * z * 1000 + 30); }
  }
  const I = (h: V): number | undefined => truth.get(canonicalKey(laue, ...h));
  const rows: TwinLawRow[] = [];
  for (let h = -7; h <= 7; h++) for (let k = -7; k <= 7; k++) for (let l = -7; l <= 7; l++) {
    if (!(h || k || l)) continue;
    const [a, b] = [I([h, k, l]), I(apply(law, [h, k, l]))];
    if (a !== undefined && b !== undefined) rows.push({ h, k, l, intensity: (1 - alpha) * a + alpha * b, sigma: 1 });
  }
  return rows;
}
async function record(group: string, rows: readonly TwinLawRow[]): Promise<string> {
  const structure = { id: "s", name: "s", cell: tetragonal, spaceGroup: buildSpaceGroup(group, tetragonal), sites: [{ label: "Mn1", element: "Mn", position: [0.1, 0.2, 0.3], occupancy: 1, adp: { kind: "isotropic", bIso: 0.5 } }] } as unknown as StructureModel;
  const dataset: SingleCrystalDataset = { id: "d", name: "d", radiation: { kind: "neutron", wavelength: 1.5 }, reflections: rows.map((r) => ({ h: r.h, k: r.k, l: r.l, iObs: r.intensity, sigma: r.sigma })) };
  const { port } = singleCrystalPort(structure, dataset);
  const { host, records } = fakeHost(port);
  await executor(host, "auto").ex.run("reflection_statistics", {});
  return records.get(analysisOf(port))!.dataCheck!.summary;
}
const view = (laws: readonly TwinLawTest[]) => twinLawsView(laws, { twin: "set_twin" }) as { likely?: unknown; reading: string; laws: Record<string, unknown>[] };
const law = (indices: string, meanH: number, pairs: number, matrix: Mat3 = [[-1, 0, 0], [0, -1, 0], [0, 0, 1]]): TwinLawTest => ({ matrix, indices, pairs, meanH, distribution: "acentric", twoDomain: true, alpha: 0.5 * (1 - meanH / 0.5) });

describe("pull request 288, the last round", () => {
  it("1: P −1 twinned at 0.45 by (−k, h, l): the law and its inverse tie, and are named together, on every surface", async () => {
    const rows = data("P -1", fourFold, 0.45);
    const laws = merohedralTwinLaws(rows, tetragonal, buildSpaceGroup("P -1", tetragonal));
    const tied = laws.filter((l) => Math.abs(l.meanH - laws[0]!.meanH) <= 1e-9 * laws[0]!.meanH).map((l) => l.indices).sort();
    expect(tied).toEqual(["h, k, l → k, −h, l", "h, k, l → −k, h, l"]);
    const v = view(laws);
    const likely = v.likely as { indices: string; tiedWith: string[] };
    expect([likely.indices, ...likely.tiedWith].sort()).toEqual(tied);
    expect(v.reading).toMatch(/The likely twin, the law with the lowest ⟨H⟩: \(h, k, l\) → \((k, −h|−k, h), l\) or \(h, k, l\) → \((−k, h|k, −h), l\) \(the H-test cannot tell them apart\)/);
    expect(await record("P -1", rows)).toMatch(/the likely twin, the lowest ⟨H⟩: \(h, k, l\) → \((k, −h|−k, h), l\) or \(h, k, l\) → \((−k, h|k, −h), l\) \(the H-test cannot tell them apart\)/);
  });

  it("4: a law with fewer than 20 pairs is not named, and is said too few to tell; the lowest with 20 or more below the line is", () => {
    const v = view([law("h, k, l → −h, −k, l", 0.1, 10), law("h, k, l → k, h, −l", 0.2, 50), law("h, k, l → −k, −h, −l", 0.45, 60)]);
    expect((v.likely as { indices: string }).indices).toBe("h, k, l → k, h, −l");
    expect(v.laws[0]!.note).toBe("too few pairs to tell");
    expect(v.reading).toContain(`(h, k, l) → (−h, −k, l) has fewer than ${MIN_TWIN_PAIRS} pairs: too few pairs to tell.`);
    // None with 20 pairs or more below the line: none named.
    expect(view([law("h, k, l → −h, −k, l", 0.1, 10), law("h, k, l → k, h, −l", 0.45, 50)]).likely).toBe(NO_TWIN);
    expect(view([law("h, k, l → −h, −k, l", 0.1, 10)]).reading).toContain(`No law shows twinning: no law has the ${MIN_TWIN_PAIRS} pairs it takes to tell.`);
  });

  it("4: sparse untwinned data (2 % of P −1's reflections kept): no twin named", () => {
    const random = mulberry32(5);
    for (let seed = 1; seed <= 10; seed++) {
      const rows = data("P -1", fourFold, 0, seed).filter(() => random() < 0.02);
      const v = view(merohedralTwinLaws(rows, tetragonal, buildSpaceGroup("P -1", tetragonal)));
      expect(v.likely ?? NO_TWIN, `seed ${seed}`).toBe(NO_TWIN);
    }
  });

  it("5: a law of order 3, 4 or 6 listed brings the line, in the reading and the record", async () => {
    const rows = data("P -1", fourFold, 0.3);
    const v = view(merohedralTwinLaws(rows, tetragonal, buildSpaceGroup("P -1", tetragonal)));
    expect(v.reading).toMatch(/are laws of order 3, 4 or 6: their ⟨H⟩ is not on the two-fold scale, so a twin by one can read as weaker, or a two-fold can be named in its place; refining the candidate laws \(set_twin\) decides\./);
    expect(await record("P -1", rows)).toMatch(/of order 3, 4 or 6: not on the two-fold scale, refining the candidates \(set_twin\) decides/);
    // Only two-folds: no line.
    expect(view([law("h, k, l → −h, −k, l", 0.2, 50)]).reading).not.toContain("order 3, 4 or 6");
  });

  it("6: ⟨H⟩ 0.30004 against the line 0.3 is written with the figures that show it above", () => {
    const v = view([law("h, k, l → −h, −k, l", 0.30004, 50)]);
    expect(v.likely).toBe(NO_TWIN);
    expect(v.reading).toContain("No law shows twinning: the lowest ⟨H⟩ over 20 pairs or more, 0.30004 for (h, k, l) → (−h, −k, l), is above 60 % of the untwinned value (0.3).");
    const below = view([law("h, k, l → −h, −k, l", 0.29996, 50)]);
    expect(below.reading).toContain("⟨H⟩ 0.29996 over 50 pairs");
  });
});
