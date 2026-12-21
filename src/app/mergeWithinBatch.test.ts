/**
 * Equivalents merge only within a batch (the owner's decision, 2026-12-21:
 * "Keep batches separate"). Merged across batches, 100 in batch 1 and 140 in
 * batch 2 became 120 before the scale of one against the other was known, and
 * the batch scales left the fit, refined or not.
 *
 * Invented crystals; the Fo² are worked out here, with no code of the engine
 * (Mn b −3.73 fm, O 5.803 fm).
 */
import { describe, expect, it } from "vitest";
import type { StructureModel } from "@/core/crystal/types";
import type { SingleCrystalDataset, SingleCrystalReflection } from "@/core/diffraction/types";
import { parseSymmetryOperation } from "@/core/crystal/symmetry";
import { mergeEquivalents, measurementMerge } from "@/core/diffraction/merge";
import { parsonsQuotients } from "@/core/diagnostics/absoluteStructure";
import { reflectionStatistics } from "@/core/diagnostics/reflectionStatistics";
import { merohedralTwinLaws } from "@/core/diagnostics/twinLaws";
import { mulberry32 } from "@/core/refinement/multiStart";
import { mergedDataset } from "@/core/workflow/singleCrystalRefinement";
import { ComputeClient } from "@/workers/computeClient";
import { executor, fakeHost, singleCrystalPort } from "@/testSupport/agentHeadless";
import { corundumPage } from "@/testSupport/scPages";
import { magneticSupercellOf, pageView, reportInputOf, singleCrystalFit, singleCrystalPage, withFit, withMerged, withTwinLaws, workspaceOf, type SingleCrystalPageModel } from "@/app/singleCrystalPage";

const T = 60_000;
const CELL = [5, 6.3, 7.1] as const;
const [B_MN, B_O, SCALE] = [0.4, 0.7, 30];
const structure = (operations: readonly string[], symbol: string): StructureModel => ({
  id: "s", name: "s", cell: { a: CELL[0], b: CELL[1], c: CELL[2], alpha: 90, beta: 90, gamma: 90 },
  spaceGroup: { hermannMauguin: symbol, operations: operations.map((o) => parseSymmetryOperation(o)) },
  sites: [
    { label: "Mn1", element: "Mn", position: [0, 0, 0], occupancy: 1, adp: { kind: "isotropic", bIso: B_MN } },
    { label: "O1", element: "O", position: [0.31, 0.22, 0.4], occupancy: 1, adp: { kind: "isotropic", bIso: B_O } },
  ],
});
/** P −1: each reflection and its opposite are equivalents. |F|² by hand. */
const CENTRIC = structure(["x,y,z", "-x,-y,-z"], "P -1");
const ACENTRIC = structure(["x,y,z"], "P 1");
const sOf = (h: number, k: number, l: number): number => Math.hypot(h / CELL[0], k / CELL[1], l / CELL[2]);
const f2 = (h: number, k: number, l: number): number => {
  const s2 = sOf(h, k, l) ** 2 / 4;
  return (-3.73 * Math.exp(-B_MN * s2) + 2 * 5.803 * Math.exp(-B_O * s2) * Math.cos(2 * Math.PI * (0.31 * h + 0.22 * k + 0.4 * l))) ** 2;
};
const HKL = (() => { const out: [number, number, number][] = []; for (let h = -4; h < 5; h++) for (let k = -5; k < 6; k++) for (let l = -5; l < 6; l++) if ((h || k || l) && sOf(h, k, l) < 0.8) out.push([h, k, l]); return out; })();
const gaussian = (random: () => number): number => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
interface Run { readonly batch?: number; readonly k: number; readonly keep?: (s: number) => boolean }
/** Each run measures every reflection it keeps, each opposite too, at its own scale. */
function measured(runs: readonly Run[], seed?: number): SingleCrystalDataset {
  const random = mulberry32(seed ?? 1);
  const reflections = runs.flatMap(({ batch, k, keep }) => HKL.filter((q) => !keep || keep(sOf(...q))).map(([h, kk, l]): SingleCrystalReflection => {
    const fo = SCALE * k * f2(h, kk, l);
    const sigma = 0.02 * fo + 3;
    return { h, k: kk, l, iObs: fo + (seed === undefined ? 0 : sigma * gaussian(random)), sigma, ...(batch !== undefined ? { batch } : {}) };
  }));
  return { id: "d", name: "d", radiation: { kind: "neutron", wavelength: 1.1 }, reflections };
}
const TWO: readonly Run[] = [{ batch: 1, k: 1 }, { batch: 2, k: 1.4, keep: (s) => s < 0.45 }];
const row = (m: SingleCrystalPageModel, id: string) => m.params.find((p) => p.id === id)!;
const free = (m: SingleCrystalPageModel, ...ids: string[]): SingleCrystalPageModel => ({ ...m, params: m.params.map((p) => ({ ...p, fixed: !ids.includes(p.id) })) });
const client = new ComputeClient();
const refined = async (m: SingleCrystalPageModel): Promise<SingleCrystalPageModel> => withFit(m, await singleCrystalFit(client, m));

describe("the merge", () => {
  it("100 in batch 1 and 140 in batch 2 stay two reflections, each with its batch; two in one batch become one", () => {
    const at = (h: number, iObs: number, batch: number): SingleCrystalReflection => ({ h, k: 2, l: 1, iObs, sigma: 2, batch });
    const d: SingleCrystalDataset = { ...measured(TWO), reflections: [at(1, 100, 1), at(1, 140, 2), { ...at(-1, 104, 1), k: -2, l: -1 }] };
    const out = mergedDataset(d, CENTRIC.spaceGroup.operations).reflections;
    expect(out.map((r) => [r.h, r.k, r.l, r.iObs, r.batch])).toEqual([[1, 2, 1, 140, 2], [1, 2, 1, 102, 1]]);
  });

  it("reflections without a number beside batch 2 (a project saved before they had one) are a batch of their own", () => {
    const d: SingleCrystalDataset = { ...measured(TWO), reflections: [{ h: 1, k: 0, l: 0, iObs: 100, sigma: 2 }, { h: 1, k: 0, l: 0, iObs: 140, sigma: 2, batch: 2 }] };
    expect(mergedDataset(d, CENTRIC.spaceGroup.operations).reflections).toEqual([{ h: 1, k: 0, l: 0, iObs: 140, sigma: 2, batch: 2 }, { h: 1, k: 0, l: 0, iObs: 100, sigma: 2 }]);
  });

  it("the Friedel mates stay apart in an acentric group, in each batch, and merge in a centric one", () => {
    const d = measured([{ batch: 1, k: 1 }, { batch: 2, k: 1.4 }]);
    expect(mergedDataset(d, ACENTRIC.spaceGroup.operations).reflections).toHaveLength(2 * HKL.length);
    expect(mergedDataset(d, CENTRIC.spaceGroup.operations).reflections).toHaveLength(HKL.length);
  });

  it("a twin law has no part in it: the same merge with one and without", () => {
    const d = measured(TWO, 1);
    const twin = singleCrystalPage(CENTRIC, d);
    const law = [{ matrix: [[1, 0, 0], [0, -1, 0], [0, 0, -1]] as [[number, number, number], [number, number, number], [number, number, number]] }];
    expect(pageView(withMerged(withTwinLaws(twin, law), true)).fittedSet.reflections).toEqual(pageView(withMerged(twin, true)).fittedSet.reflections);
  });
});

describe("the batch scales on the page", () => {
  it("stay through the merge and back, refined value and free or held", async () => {
    const m = await refined(free(singleCrystalPage(CENTRIC, measured(TWO, 2)), "scale", "bscale_2"));
    const [value, on] = [row(m, "bscale_2").value, withMerged(m, true)];
    expect(value).toBeCloseTo(1.4, 1);
    for (const x of [on, withMerged(on, false)]) expect(row(x, "bscale_2")).toMatchObject({ value, fixed: false });
    const held = withMerged({ ...m, params: m.params.map((p) => ({ ...p, fixed: true })) }, true);
    expect(row(held, "bscale_2")).toMatchObject({ value, fixed: true });
    expect(new Set(pageView(on).fittedSet.reflections.map((r) => r.batch))).toEqual(new Set([1, 2]));
    // And in a project saved merged.
    const back = singleCrystalPage(CENTRIC, m.dataset, { restore: JSON.parse(JSON.stringify(workspaceOf(on, { modulated: { kText: ["0", "0", "0"], ionState: {}, moment: 1, seed: 1, restarts: 1 } }))) as ReturnType<typeof workspaceOf> });
    expect(row(back, "bscale_2")).toMatchObject({ value, fixed: false });
  }, T);

  it("the scale, the B's and the GooF from merged noisy data: the truth within the error bars, over 30 seeds", async () => {
    const pulls: number[] = [];
    const goofs: number[] = [];
    for (let seed = 1; seed <= 30; seed++) {
      const m = await refined(free(withMerged(singleCrystalPage(CENTRIC, measured(TWO, seed)), true), "scale", "bscale_2", "B_Mn1", "B_O1"));
      for (const [id, truth] of [["scale", SCALE], ["bscale_2", 1.4], ["B_Mn1", B_MN], ["B_O1", B_O]] as const) pulls.push((row(m, id).value - truth) / m.result!.esd[id]!);
      goofs.push(m.result!.agreement.goodnessOfFit!);
    }
    const rms = Math.sqrt(pulls.reduce((t, p) => t + p * p, 0) / pulls.length);
    expect(rms).toBeGreaterThan(0.7);
    expect(rms).toBeLessThan(1.35);
    // A merged σ is the larger of the propagated one and the pair's spread, so a merged set's GooF is a little under 1 with one batch too.
    const goof = goofs.reduce((a, b) => a + b, 0) / 30;
    const one = await refined(free(withMerged(singleCrystalPage(CENTRIC, measured([{ k: 1 }], 1)), true), "scale", "B_Mn1", "B_O1"));
    expect(goof).toBeGreaterThan(0.85);
    expect(goof).toBeLessThan(1.05);
    expect(Math.abs(goof - one.result!.agreement.goodnessOfFit!)).toBeLessThan(0.1);
  }, T);

  it("the supercell panel has them from a merged file", () => {
    const m = withMerged(singleCrystalPage(CENTRIC, measured(TWO)), true);
    const at = { ...m, params: m.params.map((p) => (p.id === "bscale_2" ? { ...p, value: 1.4 } : p)) };
    const fit = magneticSupercellOf(at, { ...m.dataset, reflections: [] }, { k: [0, 0, 0.5], ions: [{ site: "Mn1", direction: [0, 0, 1] }], moment: 1 });
    expect(fit.parameters.filter((p) => p.kind === "batchScale").map((p) => [p.id, p.value])).toEqual([["bscale_2", 1.4]]);
    expect(new Set(fit.dataset.reflections.map((r) => r.batch))).toEqual(new Set([1, 2]));
  });
});

describe("what the measurement's statistics compare", () => {
  const rows = (d: SingleCrystalDataset) => d.reflections.map((r) => ({ h: r.h, k: r.k, l: r.l, intensity: r.iObs, sigma: r.sigma!, ...(r.batch !== undefined ? { batch: r.batch } : {}) }));

  it("R_int is 0 for two exact runs on scales of 1 and 1.4, by batch; it was 0.17 across them", () => {
    const d = measured([{ batch: 1, k: 1 }, { batch: 2, k: 1.4 }]);
    const st = pageView(singleCrystalPage(CENTRIC, d)).merge.statistics;
    expect(st.rInt).toBeCloseTo(0, 12);
    expect(st).toMatchObject({ observations: 2 * HKL.length, unique: HKL.length, redundancy: 2, batches: 2 });
    expect(measurementMerge(rows(d).map(({ batch: _b, ...r }) => r), CENTRIC.spaceGroup.operations).statistics.rInt).toBeCloseTo(0.4 / 2.4, 1);
  });

  it("a time-of-flight measurement's runs, which come on one scale and are never merged, are compared as before", () => {
    const c = corundumPage({ laue: true, batches: [1, 1, 1] });
    expect(c.dataset.radiation.kind).toBe("neutron-tof");
    const st = pageView(singleCrystalPage(c.structure, c.dataset)).merge.statistics;
    expect(st.redundancy).toBeGreaterThan(2.5);
    expect(st).not.toHaveProperty("batches");
  });

  it("the Bijvoet quotients pair mates of one batch: x as from each run alone, whatever the scales", () => {
    const random = mulberry32(3);
    const base = HKL.flatMap(([h, k, l]) => { const s = Math.sign(h || k || l); const fc = 100 + 40 * Math.sin(3 * h + 5 * k + 7 * l) ** 2 + 6 * s * Math.sin(Math.abs(h) + 2 * k * s + 3 * l * s); return [{ h, k, l, fcSq: fc }]; });
    const run = (batch: number, k: number, keep: (h: number, kk: number, l: number) => boolean) => base.filter((r) => keep(r.h, r.k, r.l)).map((r) => ({ ...r, fcSq: r.fcSq, foSq: k * (r.fcSq + gaussian(random)), sigma: k, batch }));
    // Batch 2 has only some mates, at 1.4: paired across batches, they read as Bijvoet differences.
    const [one, two] = [run(1, 1, () => true), run(2, 1.4, (h) => h > 0)];
    const both = parsonsQuotients([...one, ...two], ACENTRIC.spaceGroup.operations)!;
    const alone = parsonsQuotients(one, ACENTRIC.spaceGroup.operations)!;
    expect(both.quotients).toBe(alone.quotients);
    expect(both.x).toBeCloseTo(alone.x, 12);
  });

  it("the twin test pairs reflections of one batch; the absences and |E² − 1| merge within one", () => {
    const d = rows(measured([{ batch: 1, k: 1 }, { batch: 2, k: 1.4 }]));
    const ORTHO = { ...CENTRIC.cell };
    const [both, one] = [d, d.filter((r) => r.batch === 1)].map((x) => merohedralTwinLaws(x, ORTHO, CENTRIC.spaceGroup));
    expect(both!.map((l) => l.pairs)).toEqual(one!.map((l) => 2 * l.pairs));
    both!.forEach((l, i) => expect(l.alpha).toBeCloseTo(one![i]!.alpha, 10));
    expect(reflectionStatistics(d, ORTHO, CENTRIC.spaceGroup).intensities.reflections).toBe(HKL.length);
  });
});

describe("what is said", () => {
  const APART = "Equivalents are merged within a batch only (batches 1 and 2): a reflection measured in more than one stays one per batch, and the batch scales stay in the fit.";
  const COUNTED = "R_int, the redundancy and the unique count are of equivalents measured in the same batch (batches 1 and 2). Measurements in different batches are not compared: their scales can differ.";

  it("the Agent's card and result, get_state, reflection_statistics and the report", async () => {
    const { port } = singleCrystalPort(CENTRIC, measured(TWO, 1));
    const seen: string[] = [];
    const { ex } = executor(fakeHost(port).host, (entry) => { seen.push(entry.preview ?? ""); return true; });
    expect((await ex.run("get_state", {})).text).toContain(COUNTED);
    expect((await ex.run("reflection_statistics", {})).text).toContain(COUNTED);
    const out = (await ex.run("merge_equivalents", { on: true })).text;
    expect(seen.join("\n")).toContain(APART);
    expect(out).toContain(APART);
    expect(out).not.toContain("before the scale of one against the other is known");
    expect(JSON.stringify(port.reportInput!())).toContain(COUNTED);
    // One batch: nothing of it.
    const plain = singleCrystalPort(CENTRIC, measured([{ k: 1 }], 1)).port;
    expect(JSON.stringify(plain.reportInput!())).not.toContain("same batch");
  });

  it("each batch measured each reflection once: no R_int, and why", async () => {
    const half = measured([{ batch: 1, k: 1 }, { batch: 2, k: 1.4 }]);
    const once = { ...half, reflections: half.reflections.filter((r) => r.h > 0 || (r.h === 0 && (r.k > 0 || (r.k === 0 && r.l > 0)))) };
    const { port } = singleCrystalPort(CENTRIC, once);
    const { ex } = executor(fakeHost(port).host, "auto");
    expect((await ex.run("reflection_statistics", {})).text).toContain("n/a (no reflection was measured twice in one batch)");
    expect(JSON.stringify(reportInputOf(singleCrystalPage(CENTRIC, once)))).toContain("no reflection was measured twice in one batch");
  });
});

describe("files with one batch or none", () => {
  it("merge as they did: the same reflections, with no batch, whatever its number", () => {
    const none = measured([{ k: 1 }, { k: 1 }], 4);
    const one: SingleCrystalDataset = { ...none, reflections: none.reflections.map((r) => ({ ...r, batch: 4 })) };
    const ops = CENTRIC.spaceGroup.operations;
    expect(mergedDataset(one, ops).reflections).toEqual(mergedDataset(none, ops).reflections);
    expect(mergeEquivalents(rowsOf(one), ops)).toEqual(mergeEquivalents(rowsOf(none), ops));
  });
});
const rowsOf = (d: SingleCrystalDataset) => d.reflections.map((r) => ({ h: r.h, k: r.k, l: r.l, intensity: r.iObs, sigma: r.sigma!, ...(r.batch !== undefined ? { batch: r.batch } : {}) }));
