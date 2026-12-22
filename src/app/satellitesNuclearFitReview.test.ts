/**
 * Review round 1 of the satellites left out of a nuclear fit
 * (satellitesNuclearFit.test.ts): a project saved before, a batch of satellites
 * alone, what the Agent says Refine moments fits, and the tolerance on an index.
 *
 * The projects in fixtures/satellitesFit were written by main bfa4b29f, whose
 * kernel cut each index toward zero, with its own fit: an invented crystal in
 * P 1 (Mn at the origin, O at (0.3, 0.2, 0.4), scale 20), its satellites at
 * l + ½. The notices are checked against what that version fitted, known from
 * how the files were made, and the counts against the files themselves.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { StructureModel } from "@/core/crystal/types";
import type { SingleCrystalDataset, SingleCrystalReflection } from "@/core/diffraction/types";
import { parseSymmetryOperation } from "@/core/crystal/symmetry";
import { dSpacing } from "@/core/crystal/unitCell";
import { isSatelliteIndex } from "@/core/diffraction/satellites";
import { buildMagneticModel } from "@/core/magnetic/momentModel";
import { parseProject, serializeProject } from "@/core/project/io";
import type { ProjectFile, SingleCrystalWorkspace } from "@/core/project/types";
import { mulberry32 } from "@/core/refinement/multiStart";
import { ComputeClient } from "@/workers/computeClient";
import { executor, fakeHost, singleCrystalPort } from "@/testSupport/agentHeadless";
import { handoff } from "@/app/magneticStep";
import { reopenedWorkspace } from "@/app/pdfModeBasis";
import { liveStateOf, pageView, singleCrystalFit, singleCrystalPage, withFit, withMagneticModel, withOmitted, withOutlierFilter, withResolution, workspaceOf, type SingleCrystalPageModel } from "@/app/singleCrystalPage";

const T = 60_000;
const file = (name: string): ProjectFile => parseProject(readFileSync(`src/app/fixtures/satellitesFit/${name}.materia.json`, "utf8"));
const workspaceIn = (f: ProjectFile): SingleCrystalWorkspace => f.workspace as SingleCrystalWorkspace;
const reopened = (f: ProjectFile) => reopenedWorkspace(f.structures, f.workspace) as { readonly workspace: SingleCrystalWorkspace; readonly note: string | null };
const isWhole = (r: SingleCrystalReflection): boolean => [r.h, r.k, r.l].every(Number.isInteger);
const satellitesIn = (rs: readonly SingleCrystalReflection[]): SingleCrystalReflection[] => rs.filter((r) => isSatelliteIndex(r.h, r.k, r.l));
const NOT_THEIRS = "The fit saved in this project is not shown: its R factors are not those of its parameters on the reflections this page fits, so its values, R factors and error bars are not of them.";
const notice = (read: string, example: string): string => `${NOT_THEIRS} Of the reflections in its range, ${read}. A version before 2026-12-21 fitted such reflections with each index cut to the whole number toward zero, ${example}. The parameter values are as saved: reset them, then refine again. The file is not changed until you save it.`;
const satellitesRead = (n: number): string => `${n} are satellites (indices that are not whole numbers), left out while there is no magnetic model`;
const asCut = (r: SingleCrystalReflection): string => `(${r.h}, ${r.k}, ${r.l}) as (${Math.trunc(r.h) + 0}, ${Math.trunc(r.k) + 0}, ${Math.trunc(r.l) + 0})`;

const structure: StructureModel = {
  id: "s", name: "s", cell: { a: 4, b: 5, c: 6, alpha: 90, beta: 90, gamma: 90 },
  spaceGroup: { hermannMauguin: "P 1", operations: [parseSymmetryOperation("x,y,z")] },
  sites: [
    { label: "Mn1", element: "Mn", position: [0, 0, 0], occupancy: 1, adp: { kind: "isotropic", bIso: 0.5 } },
    { label: "O1", element: "O", position: [0.3, 0.2, 0.4], occupancy: 1, adp: { kind: "isotropic", bIso: 0.8 } },
  ],
};
/** Whether a fit made now from nearly whole indices with the σ filter on opens without it: what LIMITATIONS.md says. */
const FILTERED_NEAR_CLEARED = true;
const set = (reflections: readonly SingleCrystalReflection[]): SingleCrystalDataset => ({ id: "d", name: "d", radiation: { kind: "neutron", wavelength: 1.1 }, reflections });
const client = new ComputeClient();
const free = (m: SingleCrystalPageModel, kinds: readonly string[] = ["scale", "bIso", "positionShift"]): SingleCrystalPageModel => ({ ...m, params: m.params.map((p) => ({ ...p, fixed: !kinds.includes(p.kind) })) });
const fitted = async (m: SingleCrystalPageModel): Promise<SingleCrystalPageModel> => withFit(m, await singleCrystalFit(client, m));
const MODULATED = { modulated: { kText: ["0", "0", "1/2"], ionState: {}, moment: 1, seed: 1, restarts: 1 } } as const;
/** Saved and read back as a file is. */
const saved = (m: SingleCrystalPageModel): ProjectFile => parseProject(serializeProject({ schemaVersion: 2, metadata: { title: "t", createdAt: "2026-12-21T00:00:00.000Z", modifiedAt: "2026-12-21T00:00:00.000Z", appVersion: "t" }, structures: [structure], workspace: workspaceOf(m, MODULATED) }));
const build = buildMagneticModel(structure, [0, 0, 0.5], ["Mn1"], structure.spaceGroup.operations, { moment: 2 });
const moments = handoff(build, Object.fromEntries(build.params.map((p, i) => [p.id, i === 0 ? 2 : 0])), null);
const magnetic = (m: SingleCrystalPageModel): SingleCrystalPageModel => withMagneticModel(m, moments.magnetic, moments.params, moments.bindings);

describe("a project saved by main (bfa4b29f) with indices that are not whole", () => {
  it("whole indices: the same workspace, and its fit", () => {
    const f = file("whole-indices");
    const r = reopened(f);
    expect(r.workspace).toBe(f.workspace);
    expect(r.note).toBeNull();
    expect(singleCrystalPage(f.structures[0]!, workspaceIn(f).dataset, { restore: workspaceIn(f) }).result).toEqual(workspaceIn(f).refinement.lastResult);
  });

  it("satellites in its fit: not shown, and the notice counts the satellites that fit took", () => {
    const f = file("satellites-in-fit");
    const all = satellitesIn(workspaceIn(f).dataset.reflections);
    const { workspace, note } = reopened(f);
    expect(note).toBe(notice(satellitesRead(all.length), asCut(all[0]!)));
    expect(workspace.refinement.lastResult).toBeUndefined();
    expect(workspace.refinement.parameters.every((p) => p.esd === undefined)).toBe(true);
    expect(workspace.refinement.parameters.map((p) => p.value)).toEqual(workspaceIn(f).refinement.parameters.map((p) => p.value));
    expect(singleCrystalPage(f.structures[0]!, workspaceIn(f).dataset, { restore: workspaceIn(f) }).result).toBeNull();
  }, T);

  it("satellites all outside its resolution range: the fit was of today's reflections, and stays", () => {
    const f = file("satellites-out-of-range");
    const ws = workspaceIn(f);
    const { dMin } = ws.resolution!;
    // Every satellite of the file is outside the range; the file has them.
    const all = satellitesIn(ws.dataset.reflections);
    expect(all.length).toBeGreaterThan(20);
    expect(all.every((r) => dSpacing(structure.cell, r.h, r.k, r.l) < dMin!)).toBe(true);
    const r = reopened(f);
    expect(r.note).toBeNull();
    expect(r.workspace).toBe(f.workspace);
    const page = singleCrystalPage(f.structures[0]!, ws.dataset, { restore: ws });
    expect(page.result).toEqual(ws.refinement.lastResult);
    expect(pageView(page).comparison.agreement.wr2).toBeCloseTo(ws.refinement.lastResult!.agreement.rWeighted!, 9);
  }, T);

  it("some satellites inside the range: the notice counts those, not the file's", () => {
    const f = file("satellites-partly-in-range");
    const ws = workspaceIn(f);
    const inside = satellitesIn(ws.dataset.reflections).filter((r) => dSpacing(structure.cell, r.h, r.k, r.l) >= ws.resolution!.dMin!);
    const outside = satellitesIn(ws.dataset.reflections).length - inside.length;
    expect([inside.length > 0, outside > 0]).toEqual([true, true]);
    expect(reopened(f).note).toBe(notice(satellitesRead(inside.length), asCut(inside[0]!)));
  }, T);

  it("merged: the same notice, its example one of the merged reflections", () => {
    const f = file("satellites-merged");
    const all = satellitesIn(workspaceIn(f).dataset.reflections);
    const note = reopened(f).note!;
    const example = /toward zero, (\(.*?\)) as/.exec(note)![1]!;
    expect(all.some((r) => `(${r.h}, ${r.k}, ${r.l})` === example || `(${-r.h}, ${-r.k}, ${-r.l})` === example)).toBe(true);
    expect(note).toBe(notice(satellitesRead(all.length), example.replace(/\((.*)\)/, (_, xyz: string) => asCut(Object.fromEntries(xyz.split(", ").map((v, i) => [["h", "k", "l"][i], Number(v)])) as SingleCrystalReflection))));
  }, T);

  it("indices within 0.001 of whole numbers, which main cut to the next lower: that fit was wrong, and is not shown", () => {
    const f = file("near-whole-indices");
    const ws = workspaceIn(f);
    expect(satellitesIn(ws.dataset.reflections)).toHaveLength(0);
    // What main fitted: 2.9997 as 2, the scale far from 20.
    expect(Math.abs(ws.refinement.parameters.find((p) => p.id === "scale")!.value / 20 - 1)).toBeGreaterThan(0.5);
    const notWhole = ws.dataset.reflections.filter((r) => !isWhole(r));
    const e = notWhole[0]!;
    const { workspace, note } = reopened(f);
    expect(note).toBe(notice(`${notWhole.length} have indices within 0.001 of whole numbers, read as those numbers`, asCut(e)));
    expect(workspace.refinement.lastResult).toBeUndefined();
  }, T);

  it("R factors that are not today's, and no index in its range read otherwise: not shown, and the notice says only that", () => {
    const f = file("satellites-out-of-range");
    const ws = workspaceIn(f);
    const lastResult = { ...ws.refinement.lastResult!, agreement: { ...ws.refinement.lastResult!.agreement, rWeighted: ws.refinement.lastResult!.agreement.rWeighted! * 1.01 } };
    expect(reopenedWorkspace(f.structures, { ...ws, refinement: { ...ws.refinement, lastResult } }).note).toBe(`${NOT_THEIRS} The parameter values are as saved. Refine again. The file is not changed until you save it.`);
    // Within SAME_FIT (0.001), the same fit.
    const close = { ...ws.refinement.lastResult!, agreement: { ...ws.refinement.lastResult!.agreement, rWeighted: ws.refinement.lastResult!.agreement.rWeighted! * 1.0005 } };
    expect(reopenedWorkspace(f.structures, { ...ws, refinement: { ...ws.refinement, lastResult: close } }).note).toBeNull();
  }, T);

  it("with the σ filter on: not shown, with the same notice", () => {
    const f = file("satellites-in-fit-filtered");
    const ws = workspaceIn(f);
    expect(ws.outlierFilter?.on).toBe(true);
    const all = satellitesIn(ws.dataset.reflections);
    const { workspace, note } = reopened(f);
    expect(workspace.refinement.lastResult).toBeUndefined();
    expect(note).toBe(notice(satellitesRead(all.length), asCut(all[0]!)));
  }, T);
});

describe("a project saved now", () => {
  const MIXED = (() => {
    const random = mulberry32(7);
    const out: SingleCrystalReflection[] = [];
    for (let h = -3; h <= 3; h++) for (let k = -3; k <= 3; k++) for (let l = -3; l <= 3; l++) {
      if (!(h || k || l)) continue;
      const fo = 20 * (1 + random()) * 100;
      out.push({ h, k, l, iObs: fo, sigma: 0.02 * fo + 2 });
      if (Math.hypot(h / 4, k / 5, l / 6) > 0.75) out.push({ h, k, l: l + 0.5, iObs: 500, sigma: 10 });
    }
    return out;
  })();

  it("unmerged, with satellites in the file and all outside its range: the fit stays, from the file as saved", async () => {
    const sats = satellitesIn(MIXED);
    const dMin = Math.max(...sats.map((r) => dSpacing(structure.cell, r.h, r.k, r.l))) + 1e-3;
    const m = await fitted(free(withResolution(singleCrystalPage(structure, set(MIXED)), { dMin })));
    const f = saved(m);
    expect(reopened(f)).toEqual({ workspace: f.workspace, note: null });
    expect(singleCrystalPage(structure, workspaceIn(f).dataset, { restore: workspaceIn(f) }).result).toEqual(workspaceIn(f).refinement.lastResult);
    // And without the note a fit made now carries: told by its R factors alone.
    const { methodNote: _n, ...plain } = workspaceIn(f).refinement.lastResult!;
    const bare = { ...workspaceIn(f), refinement: { ...workspaceIn(f).refinement, lastResult: plain } };
    expect(reopenedWorkspace(f.structures, bare).note).toBeNull();
  }, T);

  it("from nearly whole indices: the fit stays with the σ filter off; with it on, it cannot be worked out again (LIMITATIONS.md)", async () => {
    const near = MIXED.filter(isWhole).map((r) => ({ ...r, h: r.h * 0.9999, k: r.k * 0.9999, l: r.l * 0.9999 }));
    const m = await fitted(free(singleCrystalPage(structure, set(near))));
    expect(m.result!.methodNote).toBeUndefined();
    expect(reopened(saved(m)).note).toBeNull();
    const cutBy = await fitted(free(withOutlierFilter(singleCrystalPage(structure, set(near)), { on: true, cutoffSigma: 2 })));
    expect(pageView(cutBy).excluded).toBeGreaterThan(0);
    expect(reopened(saved(cutBy)).workspace.refinement.lastResult === undefined).toBe(FILTERED_NEAR_CLEARED);
  }, T);
});

describe("a batch that holds satellites alone", () => {
  const random = mulberry32(11);
  const f2 = (h: number, k: number, l: number): number => {
    const q = ((h / 4) ** 2 + (k / 5) ** 2 + (l / 6) ** 2) / 4;
    const [mn, o, p] = [-3.73 * Math.exp(-0.5 * q), 5.803 * Math.exp(-0.8 * q), 2 * Math.PI * (0.3 * h + 0.2 * k + 0.4 * l)];
    return (mn + o * Math.cos(p)) ** 2 + (o * Math.sin(p)) ** 2;
  };
  const hkl: [number, number, number][] = [];
  for (let h = -3; h <= 3; h++) for (let k = -3; k <= 3; k++) for (let l = -4; l <= 4; l++) if ((h || k || l) && Math.hypot(h / 4, k / 5, l / 6) < 0.8) hkl.push([h, k, l]);
  // Each batch with its own scale; the satellites of the first eighty, at l + ½.
  const nuclear = (batch: number, kb: number): SingleCrystalReflection[] => hkl.map(([h, k, l]) => {
    const fo = kb * 20 * f2(h, k, l);
    const sigma = 0.02 * fo + 2;
    return { h, k, l, iObs: fo + sigma * (random() - 0.5), sigma, batch };
  });
  const satellites = (batch: number): SingleCrystalReflection[] => hkl.slice(0, 80).map(([h, k, l]) => ({ h, k, l: l + 0.5, iObs: 300 + 100 * random(), sigma: 12, batch }));
  const [n1, n2] = [nuclear(1, 1), nuclear(2, 1.3)];
  const [m2, m3] = [nuclear(2, 1), nuclear(3, 1.3)];
  const s1 = satellites(1);
  const s3 = satellites(3);
  // The batch scale rows the fit binds; a batch not fitted keeps its row, held and bound to nothing (round 2).
  const ids = (m: SingleCrystalPageModel): string[] => pageView(m).bindings.filter((b) => b.kind === "batchScale").map((b) => b.parameterId);

  it("first: without a model it has no row and is not the reference; the fit is that of the file without it", async () => {
    const page = (rs: readonly SingleCrystalReflection[]) => free(singleCrystalPage(structure, set(rs)), ["scale", "batchScale", "bIso"]);
    const [withIt, without] = [page([...s1, ...m2, ...m3]), page([...m2, ...m3])];
    expect([ids(withIt), ids(without)]).toEqual([["bscale_3"], ["bscale_3"]]);
    const [a, b] = await Promise.all([fitted(withIt), fitted(without)]);
    const { methodNote: _n, ...result } = a.result!;
    expect(JSON.stringify([a.params, result])).toBe(JSON.stringify([b.params, b.result]));
    // The known answer: batch 3 measured at 1.3 times batch 2.
    expect(Math.abs(a.params.find((p) => p.id === "bscale_3")!.value / 1.3 - 1)).toBeLessThan(0.01);
  }, T);

  it("later: its scale is not counted among the free parameters; esds and GooF those of the file without it", async () => {
    const page = (rs: readonly SingleCrystalReflection[]) => free(singleCrystalPage(structure, set(rs)), ["scale", "batchScale", "bIso"]);
    const [withIt, without] = [page([...n1, ...n2, ...s3]), page([...n1, ...n2])];
    expect([ids(withIt), ids(without)]).toEqual([["bscale_2"], ["bscale_2"]]);
    const [a, b] = await Promise.all([fitted(withIt), fitted(without)]);
    expect([a.result!.esd, a.result!.agreement.goodnessOfFit]).toEqual([b.result!.esd, b.result!.agreement.goodnessOfFit]);
  }, T);

  it("its scale comes back with the model, each batch's absolute scale k·k_b kept across the switch", () => {
    const at = (m: SingleCrystalPageModel, id: string): number | undefined => m.params.find((p) => p.id === id)?.value;
    const absolute = (m: SingleCrystalPageModel, b: number): number => at(m, "scale")! * (at(m, `bscale_${b}`) ?? 1);
    // Later batch: set its scale under the model, take the model off and put it back.
    const on = magnetic(singleCrystalPage(structure, set([...n1, ...n2, ...s3])));
    expect(ids(on)).toEqual(["bscale_2", "bscale_3"]);
    const tuned = { ...on, params: on.params.map((p) => (p.id === "bscale_3" ? { ...p, value: 1.7 } : p.id === "bscale_2" ? { ...p, value: 1.25 } : p)) };
    const off = withMagneticModel(tuned, null);
    expect(ids(off)).toEqual(["bscale_2"]);
    expect([absolute(off, 1), absolute(off, 2)]).toEqual([absolute(tuned, 1), absolute(tuned, 2)]);
    const back = magnetic(off);
    for (const b of [1, 2, 3]) expect(absolute(back, b)).toBeCloseTo(absolute(tuned, b), 12);
    // First batch: the next one leads without it, and gives the lead back.
    const first = magnetic(singleCrystalPage(structure, set([...s1, ...m2, ...m3])));
    const set1 = { ...first, params: first.params.map((p) => (p.id === "bscale_2" ? { ...p, value: 1.2 } : p.id === "bscale_3" ? { ...p, value: 0.9 } : p)) };
    const off1 = withMagneticModel(set1, null);
    expect(ids(off1)).toEqual(["bscale_3"]);
    for (const b of [2, 3]) expect(absolute(off1, b)).toBeCloseTo(absolute(set1, b), 12);
    const back1 = magnetic(off1);
    for (const b of [1, 2, 3]) expect(absolute(back1, b)).toBeCloseTo(absolute(set1, b), 12);
  });
});

describe("what the Agent says Refine moments fits", () => {
  const nuclear = (() => { const out: SingleCrystalReflection[] = []; for (let h = -2; h <= 2; h++) for (let k = -2; k <= 2; k++) for (let l = -3; l <= 3; l++) if (h || k || l) out.push({ h, k, l, iObs: 1000, sigma: 20 }); return out; })();
  const sats = nuclear.filter((r) => r.l >= 0).map((r) => ({ ...r, l: r.l + 0.5, iObs: 200, sigma: 10 }));
  const data = set([...nuclear, ...sats]);
  const satText = async (m: SingleCrystalPageModel): Promise<string> => {
    const { port } = singleCrystalPort(structure, data);
    const { ex } = executor(fakeHost({ ...port, state: () => liveStateOf(m, { busy: false }) } as typeof port).host, "auto");
    return ((JSON.parse((await ex.run("get_state", {})).text) as { data: { satellites: string } }).data.satellites);
  };
  const ds = sats.map((r) => dSpacing(structure.cell, r.h, r.k, r.l)).sort((a, b) => a - b);

  it("those the resolution range and the omissions leave out, it does not fit", async () => {
    const m = singleCrystalPage(structure, data);
    expect(await satText(m)).toMatch(/Refine moments, which the user runs, fits them\.$/);
    const none = withResolution(m, { dMin: ds.at(-1)! + 1e-3 });
    expect(await satText(none)).toMatch(/Refine moments, which the user runs, does not fit them either: the resolution range and the omissions leave them all out\.$/);
    const some = withResolution(m, { dMin: ds[10]! + 1e-9 });
    const inside = sats.filter((r) => dSpacing(structure.cell, r.h, r.k, r.l) >= ds[10]! + 1e-9).length;
    expect(await satText(some)).toMatch(new RegExp(`fits ${inside} of them; the resolution range and the omissions leave out the other ${sats.length - inside}\\.$`));
    const omitted = withOmitted(m, [{ h: sats[0]!.h, k: sats[0]!.k, l: sats[0]!.l }]);
    expect(await satText(omitted)).toMatch(new RegExp(`fits ${sats.length - 1} of them; the resolution range and the omissions leave out the other 1\\.$`));
  });
});

describe("the tolerance on an index", () => {
  it("is on the index: 33 × 0.3333 = 10.9989 is a satellite, and the page counts it", () => {
    expect(isSatelliteIndex(0, 0, 33 * 0.3333)).toBe(true);
    expect(isSatelliteIndex(0, 0, 3 * 0.3333)).toBe(false);
    const m = singleCrystalPage(structure, set([{ h: 1, k: 0, l: 0, iObs: 10, sigma: 1 }, { h: 0, k: 0, l: 33 * 0.3333, iObs: 10, sigma: 1 }]));
    expect(pageView(m).satellitesLeftOut).toBe(1);
  });
});
