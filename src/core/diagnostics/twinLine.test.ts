/**
 * Pull request 288, after round 2 (the owner's decision, 2026-12-22): the
 * likely twin, the law with the lowest ⟨H⟩, is named only where that ⟨H⟩ is at
 * most 60 % of the untwinned value (0.30 for acentric pairs, 0.6 × 2/π ≈ 0.382
 * for centric ones), withheld laws included; otherwise "no law shows
 * twinning", in the reading, reflection_statistics' `likely`, the executor
 * record and so the Agent's report. Every law is still listed. Invented data.
 */
import { describe, expect, it } from "vitest";
import type { StructureModel, UnitCell } from "@/core/crystal/types";
import type { SingleCrystalDataset } from "@/core/diffraction/types";
import type { Mat3 } from "@/core/math/types";
import { buildSpaceGroup } from "@/core/crystal/spaceGroups";
import { canonicalKey, laueRotations } from "@/core/diffraction/merge";
import { merohedralTwinLaws, type TwinLawRow, type TwinLawTest } from "@/core/diagnostics/twinLaws";
import { NO_TWIN, twinLawsView } from "@/core/diagnostics/statisticsReading";
import { mulberry32 } from "@/core/refinement/multiStart";
import { analysisOf } from "@/agent/pages";
import { executor, fakeHost, singleCrystalPort } from "@/testSupport/agentHeadless";

type V = [number, number, number];
const apply = (r: Mat3, h: V): V => [0, 1, 2].map((i) => r[i]![0]! * h[0] + r[i]![1]! * h[1] + r[i]![2]! * h[2] + 0) as V;
const tetragonal: UnitCell = { a: 5, b: 5, c: 7, alpha: 90, beta: 90, gamma: 90 };
const twoFoldZ: Mat3 = [[-1, 0, 0], [0, -1, 0], [0, 0, 1]];

/** Every member measured, each twinned with its own image by `law` at α; Wilson-like (acentric: exponential; centric: a squared normal). */
function data(group: string, law: Mat3, alpha: number, centric: boolean, seed = 9): TwinLawRow[] {
  const laue = laueRotations(buildSpaceGroup(group, tetragonal).operations);
  const random = mulberry32(seed);
  const truth = new Map<string, number>();
  for (let h = -7; h <= 7; h++) for (let k = -7; k <= 7; k++) for (let l = -7; l <= 7; l++) {
    if (!(h || k || l)) continue;
    const c = canonicalKey(laue, h, k, l);
    if (truth.has(c)) continue;
    const z = Math.sqrt(-2 * Math.log(1 - random() * 0.999)) * Math.cos(2 * Math.PI * random());
    truth.set(c, centric ? z * z * 1000 + 30 : -Math.log(1 - random() * 0.999) * 1000 + 30);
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
const view = (laws: readonly TwinLawTest[]) => twinLawsView(laws, { twin: "set_twin" }) as { likely?: unknown; reading: string; laws: unknown[] };

describe("pull request 288, after round 2: the likely twin only at 60 % of the untwinned ⟨H⟩ or below", () => {
  for (const [group, centric, line] of [["P 1", false, 0.3], ["P -1", true, 0.6 * 2 / Math.PI]] as const) {
    it(`${group} (${centric ? "centric" : "acentric"}, line ${line.toFixed(3)}): untwinned, no law named; twinned at 0.25 by −h, −k, l, that law named`, async () => {
      const laws = merohedralTwinLaws(data(group, twoFoldZ, 0, centric), tetragonal, buildSpaceGroup(group, tetragonal));
      expect(laws[0]!.meanH).toBeGreaterThan(line);
      const v = view(laws);
      expect(v.likely).toBe(NO_TWIN);
      expect(v.laws).toHaveLength(laws.length);
      expect(v.reading).toContain("No law shows twinning: the lowest ⟨H⟩ over 20 pairs or more, ");
      expect(v.reading).not.toContain("The likely twin");
      expect(await record(group, data(group, twoFoldZ, 0, centric))).toMatch(/lowest ⟨H⟩ first: [^]*; no law shows twinning(;|$)/);

      const twinned = merohedralTwinLaws(data(group, twoFoldZ, 0.25, centric), tetragonal, buildSpaceGroup(group, tetragonal));
      expect(twinned[0]!.indices).toBe("h, k, l → −h, −k, l");
      expect(twinned[0]!.meanH).toBeLessThan(line);
      expect((view(twinned).likely as { indices: string }).indices).toBe("h, k, l → −h, −k, l");
      expect(await record(group, data(group, twoFoldZ, 0.25, centric))).toMatch(/the likely twin, the lowest ⟨H⟩: \(h, k, l\) → \(−h, −k, l\), α ≈ 0\.2/);
    });
  }

  it("a twin by a withheld law at 0.4 (P 1 2/m 1, tetragonal metric, by k, h, −l) is named", () => {
    const rows = data("P 1 2/m 1", [[0, 1, 0], [1, 0, 0], [0, 0, -1]], 0.4, true);
    const laws = merohedralTwinLaws(rows, tetragonal, buildSpaceGroup("P 1 2/m 1", tetragonal));
    expect(laws[0]!.twoDomain).toBe(false);
    const v = view(laws);
    expect((v.likely as { indices: string }).indices).toBe(laws[0]!.indices);
    expect(v.reading).toContain("its α is not read (below), so refine its fraction with set_twin.");
  });

  it("⟨H⟩ just below the line is named, just above it is not (acentric 0.30, centric 0.6·2/π)", () => {
    const law = (meanH: number, distribution: "acentric" | "centric"): TwinLawTest => ({ matrix: twoFoldZ, indices: "h, k, l → −h, −k, l", pairs: 100, meanH, distribution, twoDomain: true, alpha: 0.5 * (1 - meanH / (distribution === "centric" ? 2 / Math.PI : 0.5)) });
    for (const [d, line] of [["acentric", 0.3], ["centric", 0.6 * 2 / Math.PI]] as const) {
      expect((view([law(line - 1e-6, d)]).likely as { indices: string }).indices, `${d} below`).toBe("h, k, l → −h, −k, l");
      expect(view([law(line, d)]).likely, `${d} at`).not.toBe(NO_TWIN);
      expect(view([law(line + 1e-6, d)]).likely, `${d} above`).toBe(NO_TWIN);
    }
  });
});
