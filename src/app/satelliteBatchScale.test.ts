/**
 * A batch of satellites alone under a magnetic model (owner, 2026-12-21: "hold
 * it with warning"): its scale is held at the first nuclear batch's, the page,
 * the report and the Copilot say why, the Copilot frees it only on the user's
 * card, and a project saved with it free opens with it held.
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
import { liveStateOf, pageView, reportInputOf, satelliteBatchScales, singleCrystalFit, singleCrystalPage, withFit, withFixed, withMagneticModel, workspaceOf, type SingleCrystalPageModel } from "@/app/singleCrystalPage";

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
const HELD = (batch: number, nuclearBatch: number) => `Batch ${batch} holds satellites alone: its scale is held at the first nuclear batch's (batch ${nuclearBatch}), since the data cannot tell it from the size of the moment.`;
const client = new ComputeClient();

describe("held at the first nuclear batch's scale under a magnetic model", () => {
  it("a later batch of satellites alone: its own row, held at 1", () => {
    const m = withModel(singleCrystalPage(structure, set([...nuclear(1), ...nuclear(2), ...satellites(3)])));
    expect(row(m, "bscale_3")).toMatchObject({ fixed: true, value: 1 });
    expect(satelliteBatchScales(m).map((b) => [b.rowId, b.free, b.line])).toEqual([["bscale_3", false, HELD(3, 1)]]);
  });

  it("batch 1 of satellites alone, which leads: the first nuclear batch's row, held at 1", () => {
    const m = withModel(singleCrystalPage(structure, DATA));
    expect(row(m, "bscale_2")).toMatchObject({ fixed: true, value: 1 });
    expect(satelliteBatchScales(m).map((b) => [b.rowId, b.line])).toEqual([["bscale_2", HELD(1, 2)]]);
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
    expect(satelliteBatchScales(m)[0]!.line).toBe("Batch 1 holds satellites alone, and its scale is free: the data cannot tell it from the size of the moment, so the moment is not determined.");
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
    expect(plan.preview).toMatch(/freeing its scale leaves the moment not determined/);
    const other = SC_PLANS.set_free!({ free: ["B_O1"] } as never, s, port as never) as { alwaysAsk?: boolean };
    expect(other.alwaysAsk).toBeUndefined();
  });
});

describe("a project saved with it free", () => {
  it("opens with it held, at its saved value, and a notice", () => {
    const m = setting(withFixed(withModel(singleCrystalPage(structure, DATA)), [{ id: "bscale_2", fixed: false }]), { bscale_2: 2.5 });
    const ws = JSON.parse(JSON.stringify(workspaceOf(m, { modulated: { kText: ["0", "0", "1/2"], ionState: {}, moment: 1, seed: 1, restarts: 1 } }))) as SingleCrystalWorkspace;
    const { workspace, note } = reopenedWorkspace([structure], ws) as { workspace: SingleCrystalWorkspace; note: string | null };
    expect(workspace.refinement.parameters.find((p) => p.id === "bscale_2")).toMatchObject({ fixed: true, value: 2.5 });
    expect(note).toBe("The scale of batch 1, which holds satellites alone, was free in this project: the data cannot tell it from the size of the moment. It is held now, at the saved value; free it again if you mean to. The file is not changed until you save it.");
  });
});
