/**
 * What reads a measurement merged within its batches (mergeWithinBatch.test.ts):
 * a project saved merged before, the intensity statistics, the readings of the
 * outliers and the equivalents, and the counts. Invented crystals.
 */
import { describe, expect, it } from "vitest";
import type { StructureModel } from "@/core/crystal/types";
import type { SingleCrystalDataset, SingleCrystalReflection } from "@/core/diffraction/types";
import { parseSymmetryOperation } from "@/core/crystal/symmetry";
import { reflectionStatistics } from "@/core/diagnostics/reflectionStatistics";
import { intensityView } from "@/core/diagnostics/statisticsReading";
import { mulberry32 } from "@/core/refinement/multiStart";
import { recordStep } from "@/core/project/history";
import { buildMagneticModel } from "@/core/magnetic/momentModel";
import { ComputeClient } from "@/workers/computeClient";
import { executor, fakeHost, singleCrystalPort } from "@/testSupport/agentHeadless";
import { isCurrentStep, openStep, untouched } from "@/app/openedStep";
import { liveStateOf, pageView, reportInputOf, singleCrystalFit, singleCrystalPage, withFit, withMagneticModel, withMerged, withOmitted, withOutlierFilter, withResolution, withRestraints, withWeighting, workspaceOf, type SingleCrystalPageModel } from "@/app/singleCrystalPage";
import { handoff } from "@/app/magneticStep";
import { withoutCrossBatchFit } from "@/app/reopenMergedFit";

const T = 60_000;
const CELL = [5, 6.3, 7.1] as const;
const structure = (operations: readonly string[], symbol: string): StructureModel => ({
  id: "s", name: "s", cell: { a: CELL[0], b: CELL[1], c: CELL[2], alpha: 90, beta: 90, gamma: 90 },
  spaceGroup: { hermannMauguin: symbol, operations: operations.map((o) => parseSymmetryOperation(o)) },
  sites: [
    { label: "Mn1", element: "Mn", ionId: "Mn3+", position: [0, 0, 0], occupancy: 1, adp: { kind: "isotropic", bIso: 0.4 } },
    { label: "O1", element: "O", position: [0.31, 0.22, 0.4], occupancy: 1, adp: { kind: "isotropic", bIso: 0.7 } },
  ],
} as StructureModel);
const CENTRIC = structure(["x,y,z", "-x,-y,-z"], "P -1");
const sOf = (h: number, k: number, l: number): number => Math.hypot(h / CELL[0], k / CELL[1], l / CELL[2]);
const f2 = (h: number, k: number, l: number): number => { const s2 = sOf(h, k, l) ** 2 / 4; return (-3.73 * Math.exp(-0.4 * s2) + 2 * 5.803 * Math.exp(-0.7 * s2) * Math.cos(2 * Math.PI * (0.31 * h + 0.22 * k + 0.4 * l))) ** 2; };
const HKL = (() => { const out: [number, number, number][] = []; for (let h = -4; h < 5; h++) for (let k = -5; k < 6; k++) for (let l = -5; l < 6; l++) if ((h || k || l) && sOf(h, k, l) < 0.8) out.push([h, k, l]); return out; })();
interface Run { readonly batch?: number; readonly k: number; readonly keep?: (h: number, k: number, l: number) => boolean }
function measured(runs: readonly Run[], seed = 1): SingleCrystalDataset {
  const random = mulberry32(seed);
  const noise = (): number => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  return { id: "d", name: "d", radiation: { kind: "neutron", wavelength: 1.1 }, reflections: runs.flatMap(({ batch, k, keep }) => HKL.filter((q) => !keep || keep(...q)).map(([h, kk, l]): SingleCrystalReflection => {
    const fo = 30 * k * f2(h, kk, l);
    const sigma = 0.02 * fo + 3;
    return { h, k: kk, l, iObs: fo + sigma * noise(), sigma, ...(batch !== undefined ? { batch } : {}) };
  })) };
}
const LOW = (h: number, k: number, l: number): boolean => sOf(h, k, l) < 0.45;
const TWO: readonly Run[] = [{ batch: 1, k: 1 }, { batch: 2, k: 1.4, keep: LOW }];
const row = (m: SingleCrystalPageModel, id: string) => m.params.find((p) => p.id === id)!;
const free = (m: SingleCrystalPageModel, ...ids: string[]): SingleCrystalPageModel => ({ ...m, params: m.params.map((p) => ({ ...p, fixed: !ids.includes(p.id) })) });
const client = new ComputeClient();
const fit = async (m: SingleCrystalPageModel): Promise<SingleCrystalPageModel> => withFit(m, await singleCrystalFit(client, m));
const save = (m: SingleCrystalPageModel) => JSON.parse(JSON.stringify(workspaceOf(m, { modulated: { kText: ["0", "0", "0"], ionState: {}, moment: 1, seed: 1, restarts: 1 } }))) as ReturnType<typeof workspaceOf>;
const read = async (port: Parameters<typeof fakeHost>[0], tool: string, input: Record<string, unknown> = {}): Promise<Record<string, unknown>> => JSON.parse((await executor(fakeHost(port).host, "auto").ex.run(tool, input)).text) as Record<string, unknown>;

describe("a project saved merged before", () => {
  /** What the old merge fitted: the equivalents of both batches as one, with no batch and no batch scale. */
  const old = async (data: SingleCrystalDataset) => {
    const across = { ...data, reflections: data.reflections.map(({ batch: _b, ...r }) => r) };
    const m = await fit(free(withMerged(singleCrystalPage(CENTRIC, across), true), "scale", "B_Mn1", "B_O1"));
    return { ...save(m), dataset: data };
  };

  it("opens without the fit of the other reflections, says why and what to do, and keeps the values", async () => {
    const ws = await old(measured(TWO));
    const step = recordStep(null, { structures: [CENTRIC], workspace: ws, kind: "refine", label: "Refine" });
    const { snapshot, note } = openStep(step, step.current);
    expect(snapshot.workspace.refinement.lastResult).toBeUndefined();
    expect(note).toMatch(/^The fit saved in this project is not shown\. It merged the equivalents of batches 1 and 2 together, before the scale of one against the other was known; they merge within a batch now, so its R factors and error bars are of other reflections \(\d+, now \d+\)\. The parameter values are as saved\. Free batch 2 scale, then refine again\. The file is not changed until you save it\.$/);
    const page = singleCrystalPage(CENTRIC, ws.dataset, { restore: ws });
    expect(page.result).toBeNull();
    expect(page.params.every((p) => p.esd === undefined)).toBe(true);
    expect(row(page, "B_O1").value).toBe(ws.refinement.parameters.find((p) => p.id === "B_O1")!.value);
    // Back and Refine see the step, not an edit.
    expect(isCurrentStep(step, { structures: snapshot.structures, workspace: untouched(snapshot.structures, snapshot.workspace) })).toBe(true);
  }, T);

  it("a fit of rows that both merges give stays: batches with no reflection in common", async () => {
    const apart = measured([{ batch: 1, k: 1, keep: LOW }, { batch: 2, k: 1, keep: (h, k, l) => !LOW(h, k, l) }]);
    const ws = await old(apart);
    expect(withoutCrossBatchFit([CENTRIC], ws)).toEqual({ workspace: ws, note: null });
    expect(singleCrystalPage(CENTRIC, apart, { restore: ws }).result).toEqual(ws.refinement.lastResult);
  }, T);

  it("without the first batch's number: today's fit stays under a range, a weighting scheme, a restraint or an omission, and the old one goes; under the σ filter neither can be told", async () => {
    const data = measured([{ k: 1 }, { batch: 2, k: 1.4, keep: LOW }], 3);
    const restraint = [{ kind: "distance", pairs: [{ a: "Mn1", b: "O1" }], target: 2.9, sigma: 0.05 }] as unknown as Parameters<typeof withRestraints>[1];
    const settings: Record<string, (m: SingleCrystalPageModel) => SingleCrystalPageModel> = {
      plain: (m) => m,
      range: (m) => withResolution(m, { dMin: 1.5 }),
      weights: (m) => withWeighting(m, { a: 0.03, b: 0.5 }),
      restraint: (m) => withRestraints(m, restraint),
      omitted: (m) => withOmitted(m, [{ h: 1, k: 1, l: 1 }]),
    };
    const across = { ...data, reflections: data.reflections.map(({ batch: _b, ...r }) => r) };
    for (const [name, set] of Object.entries(settings)) {
      const [today, before] = await Promise.all([data, across].map((d) => fit(free(set(withMerged(singleCrystalPage(CENTRIC, d), true)), "scale", "B_Mn1", "B_O1"))));
      expect([name, withoutCrossBatchFit([CENTRIC], save(today!)).note]).toEqual([name, null]);
      expect([name, withoutCrossBatchFit([CENTRIC], { ...save(before!), dataset: data }).note]).toEqual([name, expect.stringContaining("It merged the equivalents of batch 2 and the reflections without a batch number together")]);
    }
    // The filter picks its reflections by the model the fit started from, which the project does not keep.
    const filtered = (d: SingleCrystalDataset) => fit(free(withOutlierFilter(withMerged(singleCrystalPage(CENTRIC, d), true), { on: true, cutoffSigma: 4 }), "scale", "B_Mn1", "B_O1"));
    for (const m of [await filtered(data), await filtered(across)]) expect(withoutCrossBatchFit([CENTRIC], { ...save(m), dataset: data }).note).toMatch(/cannot be told to be of them/);
  }, T);

  it("a stored fit that matches neither goes too, and the notice says that it cannot be told", async () => {
    const data = measured([{ k: 1 }, { batch: 2, k: 1.4, keep: LOW }], 3);
    const m = await fit(free(withMerged(singleCrystalPage(CENTRIC, data), true), "scale", "B_Mn1", "B_O1"));
    const { note, workspace } = withoutCrossBatchFit([CENTRIC], { ...save(m), resolution: { dMin: 2.5 } });
    expect(workspace.refinement.lastResult).toBeUndefined();
    expect(note).toMatch(/^The fit saved in this project is not shown\. Its R factors are not those of its parameters on the reflections of this page, merged within a batch or across batches/);
  }, T);

  it("one whose first batch has no number too: told by its own R factors", async () => {
    const data = measured([{ k: 1 }, { batch: 2, k: 1.4, keep: LOW }]);
    const ws = await old(data);
    expect(singleCrystalPage(CENTRIC, data, { restore: ws }).result).toBeNull();
    expect(withoutCrossBatchFit([CENTRIC], ws).note).toMatch(/batch 2 and the reflections without a batch number together.*The first batch has no number in this project, so there is no scale between them: load the data file again, then refine\./);
    const now = await fit(free(withMerged(singleCrystalPage(CENTRIC, data), true), "scale", "B_Mn1", "B_O1"));
    expect(singleCrystalPage(CENTRIC, data, { restore: save(now) }).result).toEqual(JSON.parse(JSON.stringify(now.result)));
  }, T);

  it("a fit of today's merge, of every measurement or of one batch stays", async () => {
    const data = measured(TWO);
    for (const m of [withMerged(singleCrystalPage(CENTRIC, data), true), singleCrystalPage(CENTRIC, data), withMerged(singleCrystalPage(CENTRIC, measured([{ batch: 1, k: 1 }])), true)]) {
      const done = await fit(free(m, "scale", "B_Mn1", "B_O1"));
      const ws = save(done);
      expect(singleCrystalPage(CENTRIC, done.dataset, { restore: ws }).result).toEqual(ws.refinement.lastResult);
    }
  }, T);
});

describe("|E² − 1| of batches on scales of their own", () => {
  it("is each batch's own: a 50:50 twin at scales 1 and 3 reads as a twin", () => {
    // Acentric intensities by Wilson's distribution, each the mean of two (a perfect twin).
    const random = mulberry32(9);
    const cell = { ...CENTRIC.cell, a: 12, b: 13, c: 14 };
    const base: { h: number; k: number; l: number; i: number }[] = [];
    for (let h = 0; h < 9; h++) for (let k = -9; k < 10; k++) for (let l = 1; l < 10; l++) base.push({ h, k, l, i: (-Math.log(1 - random()) - Math.log(1 - random())) / 2 });
    const group = { hermannMauguin: "P 1", operations: [parseSymmetryOperation("x,y,z")] };
    const at = (k: number, batch: number, keep = 1) => base.filter((_, i) => i % keep === 0).map((r) => ({ h: r.h, k: r.k, l: r.l, intensity: 100 * k * r.i, sigma: 1, batch }));
    const one = reflectionStatistics(at(1, 1), cell, group).intensities;
    const two = reflectionStatistics([...at(1, 1), ...at(3, 2)], cell, group).intensities;
    expect(one.meanAbsE2Minus1).toBeCloseTo(0.541, 1);
    expect(two.meanAbsE2Minus1).toBeCloseTo(one.meanAbsE2Minus1, 10);
    expect(two.fractionWeak).toBeCloseTo(one.fractionWeak, 10);
    expect(two.reading).toMatch(/look for twinning/);
    // A batch too small for a mean of its own is left out beside one that is not.
    expect(reflectionStatistics([...at(1, 1), ...at(3, 2, 100)], cell, group).intensities).toEqual(one);
  });

  it("batches all too small to normalize are too few to read, not a twin", () => {
    const cell = { ...CENTRIC.cell, a: 12, b: 13, c: 14 };
    const group = { hermannMauguin: "P 1", operations: [parseSymmetryOperation("x,y,z")] };
    for (const size of [1, 5, 40]) {
      const random = mulberry32(size);
      const rows = Array.from({ length: 200 }, (_, i) => ({ h: 1 + (i % 7), k: Math.floor(i / 7) % 9, l: 1 + Math.floor(i / 63), intensity: -100 * Math.log(1 - random()), sigma: 1, batch: Math.floor(i / size) }));
      const st = reflectionStatistics(rows, cell, group).intensities;
      expect([size, st.reading, st.meanAbsE2Minus1]).toEqual([size, "too few reflections in any one batch to read", NaN]);
      expect(intensityView(st, false)).toBe("too few reflections in any one batch to read");
    }
  });

  it("an absence's intensity is against its own batch's allowed ones", () => {
    const P21 = structure(["x,y,z", "-x,y+1/2,-z"], "P 21");
    const data = measured([{ batch: 1, k: 1 }, { batch: 2, k: 10 }]).reflections.map((r) => ({ h: r.h, k: r.k, l: r.l, intensity: r.h === 0 && r.l === 0 && r.k % 2 ? 50 * (r.batch === 2 ? 10 : 1) : r.iObs, sigma: 1, batch: r.batch! }));
    const v = reflectionStatistics(data, CENTRIC.cell, P21.spaceGroup).absences.violated.filter((x) => x.k === 3);
    expect(v).toHaveLength(2);
    expect(v[0]!.ofAllowed! / v[1]!.ofAllowed!).toBeCloseTo(1, 0);
  });
});

describe("the readings by batch", () => {
  it("an outlier of a merge with a magnetic model has its measurements behind it", async () => {
    // Twice in each batch beyond the opposite, one of batch 2 failed.
    const twice = measured([{ batch: 1, k: 1 }, { batch: 2, k: 1.4 }, { batch: 2, k: 1.4 }], 3);
    const at = twice.reflections.findIndex((r) => r.batch === 2 && r.iObs > 1500);
    const data = { ...twice, reflections: twice.reflections.map((r, i) => (i === at ? { ...r, iObs: 0.1 * r.iObs } : r)) };
    let m = withMerged(singleCrystalPage(CENTRIC, data), true);
    const build = buildMagneticModel(CENTRIC, [0, 0, 0], ["Mn1"], CENTRIC.spaceGroup.operations, { moment: 2 });
    const h = handoff(build, Object.fromEntries(build.params.map((p) => [p.id, 0.2])), null);
    m = withMagneticModel(m, h.magnetic, h.params.map((p) => ({ ...p, fixed: true })), h.bindings);
    m = await fit(free(m, "scale", "bscale_2"));
    const { port } = singleCrystalPort(CENTRIC, data);
    const text = JSON.stringify(await read({ ...port, state: () => liveStateOf(m, { busy: false }) } as typeof port, "assess_refinement"));
    expect(text).toContain("a measurement that failed inside the merge");
    expect(text).not.toContain("no measurement behind it");
    expect(pageView(m).obsCalc.every((r) => r.batch !== undefined)).toBe(true);
  }, T);

  it("reflection_equivalents puts the batches on one scale before it compares them", async () => {
    const { port } = singleCrystalPort(CENTRIC, measured([{ batch: 1, k: 1 }, { batch: 2, k: 1.4 }]));
    port.setFixed(port.state().parameters.map((p) => ({ id: p.id, fixed: !["scale", "bscale_2"].includes(p.id) })));
    await port.refine();
    const [h, k, l] = HKL.reduce((a, b) => (f2(...b) > f2(...a) ? b : a));
    const out = await read(port, "reflection_equivalents", { h, k, l });
    expect(out.batchScales).toMatch(/^Each batch's Fo², σ and Fc² are divided by its scale \(batch 2 × 1\.\d+\), so that they compare$/);
    expect(out.scatterInSigma as number).toBeLessThan(2.5);
    expect(Math.abs((out.medianFoSq as number) / (30 * f2(h, k, l)) - 1)).toBeLessThan(0.05);
  }, T);

  it("reflection_equivalents takes a tied batch scale at its tie's value", async () => {
    const { port } = singleCrystalPort(CENTRIC, measured([{ batch: 1, k: 1 }, { batch: 2, k: 1.5 }, { batch: 3, k: 1.5 }]));
    const params = port.state().parameters.map((p) => (p.id === "bscale_2" ? { ...p, value: 1.5 } : p.id === "bscale_3" ? { ...p, value: 1.3, expression: "= bscale_2" } : p));
    const out = await read({ ...port, state: () => ({ ...port.state(), parameters: params }) } as typeof port, "reflection_equivalents", { h: 1, k: 1, l: 1 });
    expect(out.batchScales).toContain("(batch 2 × 1.5, batch 3 × 1.5)");
  });

  it("the page, the Agent and the shells keep the batches apart by the probe chosen", async () => {
    const { port } = singleCrystalPort(CENTRIC, measured([{ batch: 1, k: 1 }, { batch: 2, k: 1.4 }]));
    const rInts = async (): Promise<number[]> => {
      const r = (await read(port, "reflection_statistics")) as { reflections: { rInt: number }; shells: { rInt?: number }[] };
      return [r.reflections.rInt, Math.max(...r.shells.map((s) => s.rInt ?? 0))];
    };
    const [apart, shells] = await rInts();
    expect([apart! < 5, shells! < 10]).toEqual([true, true]);
    port.setRadiation({ probe: "neutron-tof" });
    const [together, tof] = await rInts();
    expect([together! > 10, tof! > 10]).toEqual([true, true]);
  });

  it("the Agent and the page count the same Bijvoet quotients after an omission in one batch", async () => {
    const xray = { ...measured([{ batch: 1, k: 1 }, { batch: 2, k: 1.4 }]), radiation: { kind: "xray" as const, wavelength: 1.5406, polarization: 0.5 } };
    const { port } = singleCrystalPort(structure(["x,y,z"], "P 1"), xray);
    port.setFixed(port.state().parameters.map((p) => ({ id: p.id, fixed: p.id !== "scale" })));
    const quotients = async (): Promise<number> => { await port.refine(); return ((await read(port, "assess_refinement")).absoluteStructure as { quotients: number }).quotients; };
    const before = await quotients();
    await read(port, "omit_reflections", { omit: [{ h: 1, k: 1, l: 1, batch: 2 }], reason: "x" });
    expect(await quotients()).toBe(before - 1);
  }, T);
});

describe("the counts, and a batch without a number", () => {
  it("unique means different reflections; those counted apart by batch are named so", async () => {
    const data = measured([{ batch: 1, k: 1 }, { batch: 2, k: 1.4 }]);
    const st = pageView(singleCrystalPage(CENTRIC, data)).merge.statistics;
    expect([st.unique, st.distinct]).toEqual([HKL.length, HKL.length / 2]);
    const report = JSON.stringify(reportInputOf(singleCrystalPage(CENTRIC, data)));
    expect(report).toContain(`${HKL.length / 2} unique`);
    expect(report).not.toContain(`${HKL.length} unique`);
    const { port } = singleCrystalPort(CENTRIC, data);
    const { data: seen } = (await read(port, "get_state")) as { data: { merging: { unique: number; uniqueNote: string } } };
    expect([seen.merging.unique, seen.merging.uniqueNote]).toEqual([HKL.length / 2, expect.stringContaining(`${HKL.length} counted apart by batch`)]);
    // One batch: as it was.
    expect(pageView(singleCrystalPage(CENTRIC, measured([{ k: 1 }]))).merge.statistics.distinct).toBeUndefined();
  });

  it("reflections with no number beside batch 2 are named, and that they have no scale", async () => {
    const { port } = singleCrystalPort(CENTRIC, measured([{ k: 1 }, { batch: 2, k: 1.4 }]));
    const text = (await executor(fakeHost(port).host, "auto").ex.run("merge_equivalents", { on: true })).text;
    expect(text).toContain("Equivalents are merged within a batch only (batch 2 and the reflections without a batch number): a reflection measured in more than one stays one per batch. The file was read without the first batch's number, so there is no scale between them: load it again.");
  });

  it("a batch the merge leaves without reflections comes back with its scale, free or held", () => {
    // P 2₁/c, batch 1 of absences alone.
    const P21C = structure(["x,y,z", "-x,-y,-z", "-x,y+1/2,-z+1/2", "x,-y+1/2,z+1/2"], "P 21/c");
    const m0 = singleCrystalPage(P21C, measured([{ batch: 1, k: 1, keep: (_h, k, l) => k === 0 && l % 2 !== 0 }, { batch: 2, k: 1.4 }, { batch: 3, k: 2 }]));
    const values: Record<string, number> = { scale: 30, bscale_2: 1.28, bscale_3: 1.92 };
    const m = { ...m0, params: m0.params.map((p) => (values[p.id] !== undefined ? { ...p, value: values[p.id]!, fixed: false } : p)) };
    const fc = (x: SingleCrystalPageModel): number[] => pageView(x).comparison.rows.map((r) => r.fcSq);
    const on = withMerged(m, true);
    // Batch 1's scale is held, bound to nothing, while the merge leaves it no reflection: a saved project keeps it (#278).
    expect(on.params.filter((p) => p.kind === "batchScale").map((p) => [p.id, p.fixed])).toEqual([["bscale_3", false], ["bscale_1", true]]);
    expect(row(on, "bscale_1").value).toBeCloseTo(1 / 1.28, 10);
    expect(pageView(on).bindings.some((b) => b.parameterId === "bscale_1")).toBe(false);
    // Batch 2 leads now, on the overall scale; the calculated intensities are those of before.
    expect(row(on, "scale").value).toBeCloseTo(38.4, 10);
    expect(row(on, "bscale_3").value).toBeCloseTo(1.5, 10);
    const off = withMerged(on, false);
    for (const id of Object.keys(values)) {
      expect(row(off, id).value).toBeCloseTo(values[id]!, 10);
      expect(row(off, id).fixed).toBe(false);
    }
    fc(off).forEach((v, i) => expect(v).toBeCloseTo(fc(m)[i]!, 8));
  });
});
