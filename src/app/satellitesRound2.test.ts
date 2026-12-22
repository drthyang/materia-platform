/**
 * Review round 2 of the satellites left out of a nuclear fit: a batch of
 * satellites alone whose scale is set aside without a magnetic model must reach
 * the moment fits and outlive a saved project; which stored fit is kept; the
 * merge notice with satellites; the Agent's count of what Refine moments fits.
 *
 * The known answer of the first: data made at moment 2 µB, overall scale 7 and
 * batch 2 at 3 times batch 1 (batch 1 the satellites alone). Invented crystal.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseProject } from "@/core/project/io";
import { reopenedWorkspace } from "@/app/pdfModeBasis";
import type { StructureModel } from "@/core/crystal/types";
import type { SingleCrystalDataset, SingleCrystalReflection } from "@/core/diffraction/types";
import { parseSymmetryOperation } from "@/core/crystal/symmetry";
import { buildMagneticModel } from "@/core/magnetic/momentModel";
import type { SingleCrystalWorkspace } from "@/core/project/types";
import { ComputeClient } from "@/workers/computeClient";
import { executor, fakeHost, singleCrystalPort } from "@/testSupport/agentHeadless";
import { fitRows, handoff } from "@/app/magneticStep";
import {
  liveStateOf, momentFit, pageView, singleCrystalFit, singleCrystalPage, supercellMoments, withFit, withMagneticModel, withMerged, workspaceOf, type SingleCrystalPageModel,
} from "@/app/singleCrystalPage";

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
const value = (m: SingleCrystalPageModel, id: string): number | undefined => m.params.find((p) => p.id === id)?.value;
const setting = (m: SingleCrystalPageModel, values: Readonly<Record<string, number>>): SingleCrystalPageModel => ({ ...m, params: m.params.map((p) => (values[p.id] !== undefined ? { ...p, value: values[p.id]! } : p)) });
const client = new ComputeClient();

/** Batch 1: the satellites alone; batch 2: the nuclear reflections. F² exactly as the model gives them at 2 µB, scale 7, batch 2 at 3. */
const DATA: SingleCrystalDataset = (() => {
  const hkl: [number, number, number][] = [];
  for (let h = -2; h <= 2; h++) for (let k = -2; k <= 2; k++) for (let l = -3; l <= 3; l++) if ((h || k || l) && Math.hypot(h / 4, k / 5, l / 6) < 0.7) hkl.push([h, k, l]);
  const rows: SingleCrystalReflection[] = [
    ...hkl.filter(([, , l]) => l >= 0).map(([h, k, l]) => ({ h, k, l: l + 0.5, iObs: 1, sigma: 1, batch: 1 })),
    ...hkl.map(([h, k, l]) => ({ h, k, l, iObs: 1, sigma: 1, batch: 2 })),
  ];
  const truth = setting(withModel(singleCrystalPage(structure, set(rows))), { scale: 7, bscale_2: 3 });
  const fc = pageView(truth).comparison.rows.map((r) => r.fcSq);
  return set(rows.map((r, i) => ({ ...r, iObs: fc[i]!, sigma: 0.01 * fc[i]! + 0.01 })));
})();

describe("item 1: the set-aside batch's scale reaches every moment fit", () => {
  const start = setting(withModel(singleCrystalPage(structure, DATA)), { scale: 7, bscale_2: 3 });
  const orders: [string, (m: SingleCrystalPageModel) => SingleCrystalPageModel][] = [
    ["model off", (m) => withMagneticModel(m, null)],
    ["model off, merged", (m) => withMerged(withMagneticModel(m, null), true)],
    ["merged, model off", (m) => withMagneticModel(withMerged(m, true), null)],
    ["model off, merged, unmerged", (m) => withMerged(withMerged(withMagneticModel(m, null), true), false)],
    ["model off, on, off", (m) => withMagneticModel(withModel(withMagneticModel(m, null)), null)],
  ];
  for (const [name, order] of orders) {
    it(`Refine moments gives 2 µB: ${name}`, async () => {
      const m = order(start);
      expect(m.magnetic).toBeNull();
      const fit = await momentFit(client, m, build.magnetic, fitRows(build, { [build.params[0]!.id]: 1 }), build.bindings, { restarts: 1 });
      expect(Math.abs(fit.values[build.params[0]!.id]!)).toBeCloseTo(2, 6);
    }, T);
  }

  it("the supercell panel gives 2 µB after the model went", async () => {
    const off = withMagneticModel(start, null);
    const fit = await supercellMoments(client, off, set([]), { k: [0, 0, 0.5], ions: [{ site: "Mn1", direction: [1, 0, 0] }], moment: 1, restarts: 2, seed: 1 });
    expect(Math.abs(fit.amplitudes[0]!.amp)).toBeCloseTo(2, 4);
  }, T);
});

describe("item 2: the set-aside scale outlives a saved project", () => {
  it("saved without the model, opened, the model applied: scale 7, batch 2 at 3", () => {
    const off = withMagneticModel(setting(withModel(singleCrystalPage(structure, DATA)), { scale: 7, bscale_2: 3 }), null);
    expect([value(off, "scale"), value(off, "bscale_2")]).toEqual([21, undefined]);
    const ws = JSON.parse(JSON.stringify(workspaceOf(off, { modulated: { kText: ["0", "0", "1/2"], ionState: {}, moment: 1, seed: 1, restarts: 1 } }))) as SingleCrystalWorkspace;
    const back = withModel(singleCrystalPage(structure, ws.dataset, { restore: ws }));
    expect(value(back, "scale")).toBeCloseTo(7, 12);
    expect(value(back, "bscale_2")).toBeCloseTo(3, 12);
  });

  it("the held row takes no part in the nuclear fit's count", () => {
    const off = withMagneticModel(setting(withModel(singleCrystalPage(structure, DATA)), { scale: 7, bscale_2: 3 }), null);
    const held = off.params.filter((p) => p.kind === "batchScale");
    expect(held.every((p) => p.fixed)).toBe(true);
    expect(pageView(off).bindings.some((b) => held.some((p) => p.id === b.parameterId))).toBe(false);
  });
});

describe("a batch of absences alone, which a merge leaves without reflections (#275)", () => {
  it("keeps its scale through a merge, a saved project and an unmerge", () => {
    const P21 = { ...structure, spaceGroup: { hermannMauguin: "P 1 21 1", operations: ["x,y,z", "-x,y+1/2,-z"].map((o) => parseSymmetryOperation(o)) } } as StructureModel;
    const nuclear = (batch: number): SingleCrystalReflection[] => [[1, 0, 0], [0, 2, 0], [1, 1, 1], [0, 0, 1], [1, 2, 0], [2, 1, 1]].map(([h, k, l]) => ({ h: h!, k: k!, l: l!, iObs: 100, sigma: 2, batch }));
    const absences = [1, 3, -1, -3].map((k) => ({ h: 0, k, l: 0, iObs: 0.5, sigma: 1, batch: 1 }));
    const m = setting(singleCrystalPage(P21, set([...absences, ...nuclear(2), ...nuclear(3)])), { scale: 30, bscale_2: 1.28, bscale_3: 1.92 });
    const on = withMerged(m, true);
    const ws = JSON.parse(JSON.stringify(workspaceOf(on, { modulated: { kText: ["0", "0", "0"], ionState: {}, moment: 1, seed: 1, restarts: 1 } }))) as SingleCrystalWorkspace;
    const off = withMerged(singleCrystalPage(P21, ws.dataset, { restore: ws }), false);
    for (const [id, v] of [["scale", 30], ["bscale_2", 1.28], ["bscale_3", 1.92]] as const) expect(value(off, id)).toBeCloseTo(v, 10);
  });
});

describe("item 3: a stored fit with more observations than the page is not kept", () => {
  const open = (name: string) => {
    const f = parseProject(readFileSync(`src/app/fixtures/satellitesFit/${name}.materia.json`, "utf8"));
    const ws = f.workspace as SingleCrystalWorkspace;
    const { lastResult, ...refinement } = ws.refinement;
    const page = singleCrystalPage(f.structures[0]!, ws.dataset, { restore: { ...ws, refinement } });
    const v = pageView({ ...page, params: page.params.map((p) => ({ ...p, value: lastResult!.parameters[p.id] ?? p.value })) });
    return { f, ws, lastResult: lastResult!, agreement: v.comparison.agreement, n: v.activeDataset.reflections.length };
  };

  it("one observation more than the page fits, R and wR the same: not kept; none more: kept", async () => {
    const f = parseProject(readFileSync("src/app/fixtures/satellitesFit/one-satellite.materia.json", "utf8"));
    const ws = f.workspace as SingleCrystalWorkspace;
    const page = singleCrystalPage(f.structures[0]!, ws.dataset);
    const free = { ...page, params: page.params.map((p) => ({ ...p, fixed: !(p.kind === "scale" || p.kind === "bIso") })) };
    const m = withFit(free, await singleCrystalFit(client, free));
    const n = pageView(m).activeDataset.reflections.length;
    const p = Object.keys(m.result!.esd).length;
    const { methodNote: _n, ...bare } = m.result!;
    // R_exp = √((N − P)/Σw·y²): one more observation is a factor √((N − P + 1)/(N − P)).
    const more = { ...bare, agreement: { ...bare.agreement, rExpected: bare.agreement.rExpected! * Math.sqrt((n - p + 1) / (n - p)) } };
    const saved = (result: typeof bare) => { const w = JSON.parse(JSON.stringify(workspaceOf({ ...m, result }, { modulated: { kText: ["0", "0", "1/2"], ionState: {}, moment: 1, seed: 1, restarts: 1 } }))) as SingleCrystalWorkspace; return reopenedWorkspace(f.structures, w).workspace as SingleCrystalWorkspace; };
    expect(saved(bare).refinement.lastResult).toBeDefined();
    expect(saved(more).refinement.lastResult).toBeUndefined();
  }, T);

  it("60 reflections and one weak satellite main fitted: not kept", () => {
    const { f } = open("one-satellite");
    expect((reopenedWorkspace(f.structures, f.workspace).workspace as SingleCrystalWorkspace).refinement.lastResult).toBeUndefined();
  });

  it("50 satellites at F² = 0 main cut onto absences of P 2₁: R and wR the same, GooF and esds not; not kept", () => {
    const { f, ws, lastResult, agreement } = open("absent-satellites");
    expect(ws.dataset.reflections.filter((r) => !Number.isInteger(r.h) || !Number.isInteger(r.l))).toHaveLength(50);
    expect(agreement.wr2).toBeCloseTo(lastResult.agreement.rWeighted!, 12);
    const { note, workspace } = reopenedWorkspace(f.structures, f.workspace);
    expect((workspace as SingleCrystalWorkspace).refinement.lastResult).toBeUndefined();
    expect(note).toMatch(/Of the reflections in its range, 50 are satellites/);
  });

});

describe("item 4: the merge notice with satellites", () => {
  const CENTRIC = { ...structure, spaceGroup: { hermannMauguin: "P -1", operations: ["x,y,z", "-x,-y,-z"].map((o) => parseSymmetryOperation(o)) } } as StructureModel;

  it("a fit made now, batch 1 of 12 satellites, batch 2 their equivalents and 60 nuclear: kept, and no advice for a row that does not exist", async () => {
    const hkl: [number, number, number][] = [];
    for (let h = -3; h <= 3; h++) for (let k = -3; k <= 3; k++) for (let l = 0; l <= 3; l++) if ((h || k || l) && hkl.length < 60) hkl.push([h, k, l]);
    const sats = hkl.slice(0, 12).map(([h, k, l]) => ({ h, k, l: l + 0.5, iObs: 20, sigma: 1 }));
    const nuclear = hkl.map(([h, k, l]) => ({ h, k, l, iObs: 100 + 10 * ((h * 7 + k * 3 + l) % 5), sigma: 2, batch: 2 }));
    const data = set([...sats.map((r) => ({ ...r, batch: 1 })), ...sats.map((r) => ({ ...r, h: -r.h + 0, k: -r.k + 0, l: -r.l, batch: 2 })), ...nuclear]);
    const start = { ...withMerged(singleCrystalPage(CENTRIC, data), true) };
    const free = { ...start, params: start.params.map((p) => ({ ...p, fixed: !(p.kind === "scale" || p.kind === "bIso") })) };
    const m = withFit(free, await singleCrystalFit(client, free));
    expect(pageView(m).activeDataset.reflections).toHaveLength(60);
    const ws = JSON.parse(JSON.stringify(workspaceOf(m, { modulated: { kText: ["0", "0", "1/2"], ionState: {}, moment: 1, seed: 1, restarts: 1 } }))) as SingleCrystalWorkspace;
    const { workspace, note } = reopenedWorkspace([CENTRIC], ws);
    expect(note).toBeNull();
    expect((workspace as SingleCrystalWorkspace).refinement.lastResult).toEqual(ws.refinement.lastResult);
  }, T);

  it("three batches and 8 satellites merged by main: the count main fitted, 123, and the satellites said", () => {
    const f = parseProject(readFileSync("src/app/fixtures/satellitesFit/merged-three-batches.materia.json", "utf8"));
    const ws = f.workspace as SingleCrystalWorkspace;
    const { lastResult: _r, ...refinement } = ws.refinement;
    const now = pageView(singleCrystalPage(f.structures[0]!, ws.dataset, { restore: { ...ws, refinement } })).activeDataset.reflections.length;
    const { note } = reopenedWorkspace(f.structures, ws);
    expect(note).toContain(`(123, now ${now})`);
    expect(note).toMatch(/Free batch 2 scale and batch 3 scale, then refine again\. The file is not changed until you save it\. Of the reflections in its range, 8 are satellites/);
  });
});

describe("item 5: the Agent counts both sides on one set", () => {
  // P −1: a satellite and its Friedel opposite are one reflection merged.
  const CENTRIC = { ...structure, spaceGroup: { hermannMauguin: "P -1", operations: ["x,y,z", "-x,-y,-z"].map((o) => parseSymmetryOperation(o)) } } as StructureModel;
  const sats = [[1, 0, 0.5], [0, 1, 0.5], [1, 1, 0.5], [2, 0, 0.5]].flatMap(([h, k, l]) => [{ h: h!, k: k!, l: l!, iObs: 10, sigma: 1 }, { h: -h! + 0, k: -k! + 0, l: -l!, iObs: 10, sigma: 1 }]);
  const nuclear = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 0], [1, 0, 1], [0, 1, 1]].map(([h, k, l]) => ({ h: h!, k: k!, l: l!, iObs: 100, sigma: 1 }));
  const text = async (m: SingleCrystalPageModel): Promise<string> => {
    const { port } = singleCrystalPort(CENTRIC, m.dataset);
    const { ex } = executor(fakeHost({ ...port, state: () => liveStateOf(m, { busy: false }) } as typeof port).host, "auto");
    return (JSON.parse((await ex.run("get_state", {})).text) as { data: { satellites: string } }).data.satellites;
  };

  it("merged: the 8 satellites are fitted as measured, all of them (task 023: never merged by the nuclear Laue class)", async () => {
    const m = withMerged(singleCrystalPage(CENTRIC, set([...nuclear, ...sats])), true);
    expect(await text(m)).toBe(`8 reflections have indices that are not whole numbers. They are satellites, where a nuclear structure has no intensity, so without a magnetic model they are left out of the fit, its scale and every statistic. The magnetic page's Refine moments, which the user runs, fits them.`);
  });

  it("unmerged: all 8", async () => {
    expect(await text(singleCrystalPage(CENTRIC, set([...nuclear, ...sats])))).toMatch(/Refine moments, which the user runs, fits them\.$/);
  });
});

