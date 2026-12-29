/**
 * A batch of satellites alone under a magnetic model (owner, 2026-12-21: "hold
 * it with warning"): its scale is held at the first nuclear batch's, the page,
 * the report and the Copilot say why, the Copilot frees it only on the user's
 * card, and a project saved with it free opens with it free.
 *
 * The known answer: data made at moment 2 µB, overall scale 7, batch 2 (the
 * nuclear reflections) at 3 times batch 1 (the satellites alone). Invented.
 */
import { describe, expect, it } from "vitest";
import type { StructureModel } from "@/core/crystal/types";
import type { SingleCrystalDataset, SingleCrystalReflection } from "@/core/diffraction/types";
import type { SingleCrystalWorkspace } from "@/core/project/types";
import { parseSymmetryOperation } from "@/core/crystal/symmetry";
import { buildMagneticModel } from "@/core/magnetic/momentModel";
import { ComputeClient } from "@/workers/computeClient";
import { executor, fakeHost, singleCrystalPort } from "@/testSupport/agentHeadless";
import { SC_PLANS } from "@/agent/scTools";
import { handoff } from "@/app/magneticStep";
import { reopenedWorkspace } from "@/app/pdfModeBasis";
import { liveStateOf, pageView, reportInputOf, satelliteBatchScales, singleCrystalFit, singleCrystalPage, withDataset, withFit, withFixed, withMagneticModel, workspaceOf, type SingleCrystalPageModel } from "@/app/singleCrystalPage";

const T = 120_000;
const structure: StructureModel = {
  id: "s", name: "s", cell: { a: 4, b: 5, c: 6, alpha: 90, beta: 90, gamma: 90 },
  spaceGroup: { hermannMauguin: "P 1", operations: [parseSymmetryOperation("x,y,z")] },
  sites: [
    { label: "Mn1", element: "Mn", position: [0, 0, 0], occupancy: 1, adp: { kind: "isotropic", bIso: 0.5 } },
    { label: "O1", element: "O", position: [0.3, 0.2, 0.4], occupancy: 1, adp: { kind: "isotropic", bIso: 0.8 } },
  ],
};
const set = (reflections: readonly SingleCrystalReflection[]): SingleCrystalDataset => ({ id: "d", name: "d", radiation: { kind: "neutron", wavelength: 1.1 }, reflections });
const build = buildMagneticModel(structure, [0, 0, 0.5], ["Mn1"], structure.spaceGroup.operations, { moment: 2 });
const at = (moment: number) => handoff(build, Object.fromEntries(build.params.map((p, i) => [p.id, i === 0 ? moment : 0])), null);
const withModel = (m: SingleCrystalPageModel, moment = 2): SingleCrystalPageModel => { const h = at(moment); return withMagneticModel(m, h.magnetic, h.params, h.bindings); };
const row = (m: SingleCrystalPageModel, id: string) => m.params.find((p) => p.id === id);
const setting = (m: SingleCrystalPageModel, values: Readonly<Record<string, number>>): SingleCrystalPageModel => ({ ...m, params: m.params.map((p) => (values[p.id] !== undefined ? { ...p, value: values[p.id]! } : p)) });
const hkl: [number, number, number][] = [];
for (let h = -2; h <= 2; h++) for (let k = -2; k <= 2; k++) for (let l = -3; l <= 3; l++) if ((h || k || l) && Math.hypot(h / 4, k / 5, l / 6) < 0.7) hkl.push([h, k, l]);
const satellites = (batch: number): SingleCrystalReflection[] => hkl.filter(([, , l]) => l >= 0).map(([h, k, l]) => ({ h, k, l: l + 0.5, iObs: 1, sigma: 1, batch }));
const nuclear = (batch: number): SingleCrystalReflection[] => hkl.map(([h, k, l]) => ({ h, k, l, iObs: 1, sigma: 1, batch }));
/** F² exactly as the model gives them, at 2 µB, scale 7, batch 2 at 3. */
const DATA: SingleCrystalDataset = (() => {
  const rows = [...satellites(1), ...nuclear(2)];
  const truth = setting(withModel(singleCrystalPage(structure, set(rows))), { scale: 7, bscale_2: 3 });
  const fc = pageView(truth).comparison.rows.map((r) => r.fcSq);
  return set(rows.map((r, i) => ({ ...r, iObs: fc[i]!, sigma: 0.01 * fc[i]! + 0.01 })));
})();
const HELD = (batch: number, nuclearBatch: number, how = "equal to") => `Batch ${batch} holds satellites alone: its scale is held ${how} that of batch ${nuclearBatch}, since the data cannot tell it from the size of the moment.`;
const client = new ComputeClient();

describe("held at the first nuclear batch's scale under a magnetic model", () => {
  it("a later batch of satellites alone: its own row, held at 1", () => {
    const m = withModel(singleCrystalPage(structure, set([...nuclear(1), ...nuclear(2), ...satellites(3)])));
    expect(row(m, "bscale_3")).toMatchObject({ fixed: true, value: 1 });
    expect(satelliteBatchScales(m).map((b) => [b.rowIds, b.free, b.line])).toEqual([[["bscale_3"], false, HELD(3, 1)]]);
  });

  it("batch 1 of satellites alone, which leads: the first nuclear batch's row, held at 1", () => {
    const m = withModel(singleCrystalPage(structure, DATA));
    expect(row(m, "bscale_2")).toMatchObject({ fixed: true, value: 1 });
    expect(satelliteBatchScales(m).map((b) => [b.rowIds, b.line])).toEqual([[["bscale_2"], HELD(1, 2)]]);
    // Without a model, nothing to say.
    expect(satelliteBatchScales(singleCrystalPage(structure, DATA))).toEqual([]);
  });

  it("the ratio typed: the moment of the data comes back, 2 µB; held at 1, it is not", async () => {
    const start = (ratio: number) => {
      const m = setting(withModel(singleCrystalPage(structure, DATA), 1), { bscale_2: ratio });
      return { ...m, params: m.params.map((p) => ({ ...p, fixed: !(p.kind === "scale" || p.id === build.params[0]!.id) })) };
    };
    const moment = async (ratio: number): Promise<number> => { const m = start(ratio); return Math.abs(withFit(m, await singleCrystalFit(client, m)).params.find((p) => p.id === build.params[0]!.id)!.value); };
    expect(await moment(3)).toBeCloseTo(2, 5);
    expect(await moment(1)).toBeCloseTo(2 * Math.sqrt(7 / 21), 5);
  }, T);

  it("freed by the user: the fit runs, and the warning says the moment is not determined", () => {
    const m = withFixed(withModel(singleCrystalPage(structure, DATA)), [{ id: "bscale_2", fixed: false }]);
    expect(satelliteBatchScales(m)[0]!.line).toBe("Batch 1 holds satellites alone, and no held scale ties it to the nuclear reflections: the data cannot tell its scale from the size of the moment, so the moment is not determined.");
  });

  it("a file without such a batch: nothing held, nothing said", () => {
    const m = withModel(singleCrystalPage(structure, set([...nuclear(1), ...nuclear(2), ...satellites(2)])));
    expect(satelliteBatchScales(m)).toEqual([]);
    expect(JSON.stringify(reportInputOf(m))).not.toMatch(/holds satellites alone/);
  });
});

describe("the report and the Copilot", () => {
  const m = withModel(singleCrystalPage(structure, DATA));
  it("the report says it", () => {
    expect(JSON.stringify(reportInputOf(m))).toContain(HELD(1, 2));
  });

  it("get_state says it", async () => {
    const { port } = singleCrystalPort(structure, DATA);
    const { ex } = executor(fakeHost({ ...port, state: () => liveStateOf(m, { busy: false }) } as typeof port).host, "auto");
    const out = JSON.parse((await ex.run("get_state", {})).text) as { data: { satelliteBatchScale?: string[] } };
    expect(out.data.satelliteBatchScale?.[0]).toMatch(new RegExp(`^${HELD(1, 2).replace(/[()]/g, "\\$&")} Doubling batch 1's scale`));
  });

  it("the Copilot's set_free on it always shows the user the card; on another row, as before", () => {
    const { port } = singleCrystalPort(structure, DATA);
    const s = liveStateOf(m, { busy: false });
    const plan = SC_PLANS.set_free!({ free: ["bscale_2"] } as never, s, port as never) as { alwaysAsk?: boolean; preview: string };
    expect(plan.alwaysAsk).toBe(true);
    expect(plan.preview).toMatch(/Freeing these leaves no held scale between the satellites and the nuclear reflections: the data cannot tell the satellites' scale from the size of the moment, so the moment is not determined\.$/);
    const other = SC_PLANS.set_free!({ free: ["B_O1"] } as never, s, port as never) as { alwaysAsk?: boolean };
    expect(other.alwaysAsk).toBeUndefined();
  });
});

describe("review round 1", () => {
  const momentId = build.params[0]!.id;
  const fitWith = async (m: SingleCrystalPageModel, free: readonly string[]): Promise<SingleCrystalPageModel> => {
    const f = { ...m, params: m.params.map((p) => ({ ...p, fixed: !(p.kind === "scale" || free.includes(p.id)) })) };
    return withFit(f, await singleCrystalFit(client, f));
  };

  it("1: a fitted batch holds nuclear reflections and satellites: the data fix the moment; nothing held, said or asked", async () => {
    // Batch 1: nuclear and satellites; batch 2: satellites alone, measured at 2.5 times batch 1; moment 3 µB, scale 7.
    const rows = [...nuclear(1), ...satellites(1), ...satellites(2)];
    const truth = setting(withModel(singleCrystalPage(structure, set(rows)), 3), { scale: 7, bscale_2: 2.5 });
    const fc = pageView(truth).comparison.rows.map((r) => r.fcSq);
    const data = set(rows.map((r, i) => ({ ...r, iObs: fc[i]!, sigma: 0.01 * fc[i]! + 0.01 })));
    const m = setting(withModel(singleCrystalPage(structure, data), 1.5), { bscale_2: 1 });
    expect(satelliteBatchScales(m)).toEqual([]);
    const { port } = singleCrystalPort(structure, data);
    expect((SC_PLANS.set_free!({ free: ["bscale_2"] } as never, liveStateOf(m, { busy: false }), port as never) as { alwaysAsk?: boolean }).alwaysAsk).toBeUndefined();
    // Freed, the fit finds both: 2.5 and 3 µB.
    const fit = await fitWith(m, ["bscale_2", momentId]);
    expect(row(fit, "bscale_2")!.value).toBeCloseTo(2.5, 5);
    expect(Math.abs(row(fit, momentId)!.value)).toBeCloseTo(3, 5);
  }, T);

  it("2: judged on the reflections the fit takes: the one nuclear reflection of batch 2 omitted, batch 2 holds satellites alone", () => {
    const rows = [...nuclear(1), ...satellites(2), { h: 1, k: 0, l: 0, iObs: 5, sigma: 1, batch: 2 }];
    const m = withModel(singleCrystalPage(structure, set(rows)));
    expect(satelliteBatchScales(m)).toEqual([]);
    const omitted = { ...m, omitted: [{ h: 1, k: 0, l: 0, batch: 2 }] };
    expect(satelliteBatchScales(omitted).map((b) => b.batch)).toEqual([2]);
  });

  it("3: a project saved with the row freed opens as saved; the page says the moment is not determined", () => {
    const m = withFixed(withModel(singleCrystalPage(structure, DATA)), [{ id: "bscale_2", fixed: false }]);
    const ws = JSON.parse(JSON.stringify(workspaceOf(m, { modulated: { kText: ["0", "0", "1/2"], ionState: {}, moment: 1, seed: 1, restarts: 1 } }))) as SingleCrystalWorkspace;
    const { workspace, note } = reopenedWorkspace([structure], ws) as { workspace: SingleCrystalWorkspace; note: string | null };
    expect([workspace.refinement.parameters.find((p) => p.id === "bscale_2")!.fixed, note]).toEqual([false, null]);
    expect(satelliteBatchScales(singleCrystalPage(structure, workspace.dataset, { restore: workspace }))[0]!.free).toBe(true);
  });

  it("reloading the same reflections keeps a freed scale even when the satellite was omitted", () => {
    const satellite = satellites(2)[0]!;
    const data = set([...nuclear(1), satellite]);
    const m = withFixed(withModel(singleCrystalPage(structure, data)), [{ id: "bscale_2", fixed: false }]);
    expect(row(withDataset(m, { ...data }), "bscale_2")!.fixed).toBe(false);
    const omitted = { ...m, omitted: [satellite] };
    expect(pageView(omitted).activeDataset.reflections).toHaveLength(data.reflections.length - 1);
    expect(row(withDataset(omitted, { ...data }), "bscale_2")!.fixed).toBe(false);
  });

  it("4: the words give the ratio; reflections without a number lead", () => {
    const typed = setting(withModel(singleCrystalPage(structure, set([...nuclear(1), ...satellites(3)]))), { bscale_3: 3 });
    expect(satelliteBatchScales(typed)[0]!.line).toBe(HELD(3, 1, "at 3 times"));
    // Nuclear reflections without a batch number and satellites in batch 1 share the overall scale: the data tie them (round 2).
    const unnumbered = withModel(singleCrystalPage(structure, set([...nuclear(1).map(({ batch: _b, ...r }) => r), ...satellites(1)])));
    expect(satelliteBatchScales(unnumbered)).toEqual([]);
  });

  it("5: a batch new to the page starts held at the first nuclear batch's; Refine structure leaves it held", async () => {
    // Batch 1 satellites (the lead), batch 2 nuclear at 3, then batch 3 of satellites added: held at batch 2's, 3.
    const two = setting(withModel(singleCrystalPage(structure, set([...satellites(1), ...nuclear(2)]))), { bscale_2: 3 });
    const three = withDataset(two, set([...satellites(1), ...nuclear(2), ...satellites(3)]));
    expect(row(three, "bscale_3")).toMatchObject({ fixed: true, value: 3 });
    // Nuclear batch 2, freed, replaced by satellites: held.
    const freed = withFixed(withModel(singleCrystalPage(structure, set([...nuclear(1), ...nuclear(2)]))), [{ id: "bscale_2", fixed: false }]);
    expect(row(withDataset(freed, set([...nuclear(1), ...satellites(2)])), "bscale_2")).toMatchObject({ fixed: true });
    // Refine structure (the guided fit) refines the structure, not a held batch scale or moment.
    const moment = build.params[0]!.id;
    const m = withFixed(withModel(singleCrystalPage(structure, DATA)), [{ id: moment, fixed: true }]);
    const fit = withFit(m, await singleCrystalFit(client, m, true));
    expect(row(fit, "bscale_2")).toMatchObject({ value: 1, fixed: true });
    expect(row(fit, moment)).toMatchObject({ value: 2, fixed: true });
  }, T);
});

describe("review round 2", () => {
  const momentId = build.params[0]!.id;
  const made = (rows: readonly SingleCrystalReflection[], truth: Readonly<Record<string, number>>, moment: number): SingleCrystalDataset => {
    const t = setting(withModel(singleCrystalPage(structure, set(rows)), moment), truth);
    const fc = pageView(t).comparison.rows.map((r) => r.fcSq);
    return set(rows.map((r, i) => ({ ...r, iObs: fc[i]!, sigma: 0.01 * fc[i]! + 0.01 })));
  };

  it("1: batch 2 held ties the moment; batch 3 freed is told by the data, said nothing of, and freed without a card", async () => {
    const data = made([...nuclear(1), ...satellites(2), ...satellites(3)], { scale: 7, bscale_2: 1, bscale_3: 1.7 }, 3);
    const m = withFixed(withModel(singleCrystalPage(structure, data), 2), [{ id: "bscale_3", fixed: false }]);
    expect(satelliteBatchScales(m).map((b) => b.batch)).toEqual([2]);
    const { port } = singleCrystalPort(structure, data);
    expect((SC_PLANS.set_free!({ free: ["bscale_3"] } as never, liveStateOf(m, { busy: false }), port as never) as { alwaysAsk?: boolean }).alwaysAsk).toBeUndefined();
    expect((SC_PLANS.set_free!({ free: ["bscale_2"] } as never, liveStateOf(m, { busy: false }), port as never) as { alwaysAsk?: boolean }).alwaysAsk).toBe(true);
    const f = { ...m, params: m.params.map((p) => ({ ...p, fixed: !(p.kind === "scale" || p.id === "bscale_3" || p.id === momentId) })) };
    const fit = withFit(f, await singleCrystalFit(client, f));
    expect(row(fit, "bscale_3")!.value).toBeCloseTo(1.7, 5);
    expect(Math.abs(row(fit, momentId)!.value)).toBeCloseTo(3, 5);
  }, T);

  it("1: nuclear reflections without a number and satellites in batches 1 and 2: the overall scale holds both; nothing said or asked", () => {
    const m = withModel(singleCrystalPage(structure, set([...nuclear(1).map(({ batch: _b, ...r }) => r), ...satellites(1), ...satellites(2)])));
    expect(satelliteBatchScales(m)).toEqual([]);
    const { port } = singleCrystalPort(structure, m.dataset);
    expect((SC_PLANS.set_free!({ free: ["bscale_2"] } as never, liveStateOf(m, { busy: false }), port as never) as { alwaysAsk?: boolean }).alwaysAsk).toBeUndefined();
  });

  it("2: the batch that leads omitted: the ratio against the nuclear batch the fit takes, the default at its scale, the card on its row", () => {
    const rows = [...nuclear(1), ...nuclear(2), ...satellites(3)];
    const omit = nuclear(1).map(({ h, k, l }) => ({ h, k, l, batch: 1 }));
    const m = setting({ ...withModel(singleCrystalPage(structure, set(rows))), omitted: omit }, { bscale_2: 2.5, bscale_3: 4 });
    expect(satelliteBatchScales(m).map((b) => b.line)).toEqual([HELD(3, 2, "at 1.6 times")]);
    const later = withModel(setting({ ...singleCrystalPage(structure, set(rows)), omitted: omit }, { bscale_2: 2.5 }));
    expect(row(later, "bscale_3")).toMatchObject({ fixed: true, value: 2.5 });
    const { port } = singleCrystalPort(structure, set(rows));
    expect((SC_PLANS.set_free!({ free: ["bscale_2"] } as never, liveStateOf(m, { busy: false }), port as never) as { alwaysAsk?: boolean }).alwaysAsk).toBe(true);
  });

  it("3: Refine structure fits the second batch scale only when the user frees it", async () => {
    const data = made([...nuclear(1), ...nuclear(2)], { scale: 7, bscale_2: 1.7 }, 0);
    const m = setting(singleCrystalPage(structure, data), { bscale_2: 1.2 });
    const held = withFit(m, await singleCrystalFit(client, m, true));
    expect(row(held, "bscale_2")).toMatchObject({ fixed: true, value: 1.2 });
    expect(held.result!.esd.bscale_2).toBeUndefined();
    // The rows the page, the report and the CIF count as free are the rows fitted.
    expect(held.params.filter((p) => !p.fixed).map((p) => p.id).sort()).toEqual(Object.keys(held.result!.esd).sort());

    const free = withFixed(m, [{ id: "bscale_2", fixed: false }]);
    const fit = withFit(free, await singleCrystalFit(client, free, true));
    expect(row(fit, "bscale_2")!.fixed).toBe(false);
    expect(row(fit, "bscale_2")!.value).toBeCloseTo(1.7, 5);
  }, T);

  it("4: plain words with reflections without a number", () => {
    // Satellites in batch 2, the first numbered batch, share the overall scale with the nuclear reflections without a number: the data tie them.
    const shared = withModel(singleCrystalPage(structure, set([...nuclear(1).map(({ batch: _b, ...r }) => r), ...satellites(2), ...nuclear(3)])));
    expect(satelliteBatchScales(shared)).toEqual([]);
    // Satellites in batch 3, with a row of their own: said against the overall scale, plainly.
    const own = withModel(singleCrystalPage(structure, set([...nuclear(1).map(({ batch: _b, ...r }) => r), ...nuclear(2), ...satellites(3)])));
    expect(satelliteBatchScales(own).map((b) => b.line)).toEqual([HELD(3, 2)]);
  });
});

