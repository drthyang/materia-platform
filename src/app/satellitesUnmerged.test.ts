/**
 * Under a magnetic model, "merge equivalents" merges the nuclear reflections
 * and keeps the satellites as measured (owner, 2026-12-21: "yes, leave
 * satellites unmerged with a magnetic model"): the nuclear Laue class and
 * absences are not the satellites'. The known answer: the moment the data were
 * made with, recovered from merged data as from unmerged. Invented crystal.
 */
import { readFileSync } from "node:fs";
import { reportMarkdown } from "@/core/export/reportMarkdown";
import { equivalentsView, SATELLITE_EQUIVALENTS_READING } from "@/agent/scTools";
import { dSpacing } from "@/core/crystal/unitCell";
import { mergeEquivalents } from "@/core/diffraction/merge";
import { describe, expect, it } from "vitest";
import { parseProject } from "@/core/project/io";
import type { StructureModel } from "@/core/crystal/types";
import type { SingleCrystalDataset, SingleCrystalReflection } from "@/core/diffraction/types";
import type { SingleCrystalWorkspace } from "@/core/project/types";
import { parseSymmetryOperation } from "@/core/crystal/symmetry";
import { buildMagneticModel } from "@/core/magnetic/momentModel";
import { isSatelliteIndex } from "@/core/diffraction/satellites";
import { ComputeClient } from "@/workers/computeClient";
import { executor, fakeHost, singleCrystalPort } from "@/testSupport/agentHeadless";
import { handoff } from "@/app/magneticStep";
import { reopenedWorkspace } from "@/app/pdfModeBasis";
import { liveStateOf, pageValidationOf, pageView, reportInputOf, singleCrystalFit, singleCrystalPage, withFit, withMagneticModel, withMerged, workspaceOf, type SingleCrystalPageModel } from "@/app/singleCrystalPage";

const T = 120_000;
/** P 2₁ (b unique), Mn on a general position, k = (0, ½, 0). */
const structure: StructureModel = {
  id: "s", name: "s", cell: { a: 5, b: 6, c: 7, alpha: 90, beta: 90, gamma: 90 },
  spaceGroup: { hermannMauguin: "P 1 21 1", operations: ["x,y,z", "-x,y+1/2,-z"].map((o) => parseSymmetryOperation(o)) },
  sites: [
    { label: "Mn1", element: "Mn", position: [0.12, 0.23, 0.31], occupancy: 1, adp: { kind: "isotropic", bIso: 0.5 } },
    { label: "O1", element: "O", position: [0.41, 0.07, 0.66], occupancy: 1, adp: { kind: "isotropic", bIso: 0.8 } },
  ],
};
const set = (reflections: readonly SingleCrystalReflection[]): SingleCrystalDataset => ({ id: "d", name: "d", radiation: { kind: "neutron", wavelength: 1.2 }, reflections });
const build = buildMagneticModel(structure, [0, 0.5, 0], ["Mn1"], structure.spaceGroup.operations, { moment: 2 });
/** The moment rows at (3, 1, 0.5) µB, as far as the model's rows go. */
const truthAmps = Object.fromEntries(build.params.map((p, i) => [p.id, [3, 1, 0.5][i] ?? 0]));
const model = (amps: Readonly<Record<string, number>>) => handoff(build, amps, null);
const withModel = (m: SingleCrystalPageModel, amps: Readonly<Record<string, number>>): SingleCrystalPageModel => { const h = model(amps); return withMagneticModel(m, h.magnetic, h.params, h.bindings); };
const hkl: [number, number, number][] = [];
for (let h = -3; h <= 3; h++) for (let k = -3; k <= 3; k++) for (let l = -3; l <= 3; l++) if ((h || k || l) && Math.hypot(h / 5, k / 6, l / 7) < 0.6) hkl.push([h, k, l]);
/** Every equivalent measured, nuclear and satellites at k + ½, F² exactly as the model gives them. */
const DATA: SingleCrystalDataset = (() => {
  const rows: SingleCrystalReflection[] = [...hkl.map(([h, k, l]) => ({ h, k, l, iObs: 1, sigma: 1 })), ...hkl.map(([h, k, l]) => ({ h, k: k + 0.5, l, iObs: 1, sigma: 1 }))];
  const truth = withModel(singleCrystalPage(structure, set(rows)), truthAmps);
  const t = { ...truth, params: truth.params.map((p) => (p.kind === "scale" ? { ...p, value: 10 } : p)) };
  const fc = pageView(t).comparison.rows.map((r) => r.fcSq);
  return set(rows.map((r, i) => ({ ...r, iObs: fc[i]!, sigma: 0.01 * fc[i]! + 0.01 })));
})();
const client = new ComputeClient();
const free = (m: SingleCrystalPageModel): SingleCrystalPageModel => ({ ...m, params: m.params.map((p) => ({ ...p, fixed: !(p.kind === "scale" || build.params.some((q) => q.id === p.id)) })) });
const moment = (m: SingleCrystalPageModel): number[] => build.params.map((p) => m.params.find((q) => q.id === p.id)!.value);

describe("merged under a magnetic model", () => {
  it("the satellites stay as measured: none averaged, none left out as an absence; the nuclear reflections merged", () => {
    const m = withMerged(withModel(singleCrystalPage(structure, DATA), truthAmps), true);
    const fitted = pageView(m).fittedSet;
    const sats = DATA.reflections.filter((r) => isSatelliteIndex(r.h, r.k, r.l));
    expect(fitted.reflections.filter((r) => isSatelliteIndex(r.h, r.k, r.l))).toEqual(sats);
    expect(fitted.merged?.satellites).toBe(sats.length);
    // (0, 1.5, 0), which P 2₁'s 0k0 rule forbids, is there.
    expect(fitted.reflections.some((r) => r.h === 0 && r.k === 1.5 && r.l === 0)).toBe(true);
    // The nuclear reflections are merged as before: fewer than measured.
    expect(fitted.reflections.filter((r) => !isSatelliteIndex(r.h, r.k, r.l)).length).toBeLessThan(hkl.length);
  });

  it("the known moment, (3, 1, 0.5) µB, comes back from merged data as from unmerged", async () => {
    const start = (merged: boolean) => free(withMerged(withModel(singleCrystalPage(structure, DATA), Object.fromEntries(build.params.map((p) => [p.id, 1]))), merged));
    const fit = async (m: SingleCrystalPageModel) => withFit(m, await singleCrystalFit(client, m));
    const [apart, merged] = [await fit(start(false)), await fit(start(true))];
    moment(apart).forEach((v, i) => expect(Math.abs(v)).toBeCloseTo(Math.abs([3, 1, 0.5][i] ?? 0), 4));
    moment(merged).forEach((v, i) => expect(v).toBeCloseTo(moment(apart)[i]!, 4));
  }, T);

  it("the page, the report and the Copilot say so, with both counts", async () => {
    const m = withMerged(withModel(singleCrystalPage(structure, DATA), truthAmps), true);
    const sats = DATA.reflections.filter((r) => isSatelliteIndex(r.h, r.k, r.l)).length;
    const line = liveStateOf(m, { busy: false }).satellitesKept!;
    expect(line).toMatch(new RegExp(`^Merged under the magnetic model: the ${hkl.length} nuclear measurements are merged into \\d+ reflections, and the ${sats} satellites are kept as measured`));
    expect(JSON.stringify(reportInputOf(m))).toContain(line);
    const { port } = singleCrystalPort(structure, DATA);
    const { ex } = executor(fakeHost({ ...port, state: () => liveStateOf(m, { busy: false }) } as typeof port).host, "auto");
    expect((JSON.parse((await ex.run("get_state", {})).text) as { data: { satellitesMerged?: string } }).data.satellitesMerged).toBe(line);
  });

  it("R_int, the counts and the Copilot's reading are of the nuclear reflections alone, as without the satellites", async () => {
    const nuclearOnly = set(DATA.reflections.filter((r) => !isSatelliteIndex(r.h, r.k, r.l)));
    const m = withMerged(withModel(singleCrystalPage(structure, DATA), truthAmps), true);
    const ref = withMerged(singleCrystalPage(structure, nuclearOnly), true);
    expect(pageView(m).merge.statistics).toEqual(pageView(ref).merge.statistics);
    const reading = async (x: SingleCrystalPageModel) => {
      const { port } = singleCrystalPort(structure, DATA);
      const { ex } = executor(fakeHost({ ...port, state: () => liveStateOf(x, { busy: false }) } as typeof port).host, "auto");
      return JSON.parse((await ex.run("reflection_statistics", {})).text) as { reflections: { unique: number; rInt?: unknown } };
    };
    expect((await reading(m)).reflections.unique).toBe((await reading(ref)).reflections.unique);
  });

  it("without a model, the satellites the exports, Refine moments and the supercell panel take are kept as measured; the fit is as before", () => {
    const none = withMerged(singleCrystalPage(structure, DATA), true);
    const sats = DATA.reflections.filter((r) => isSatelliteIndex(r.h, r.k, r.l));
    expect(pageView(none).measuredDataset.reflections.filter((r) => isSatelliteIndex(r.h, r.k, r.l))).toEqual(sats);
    expect(pageView(none).fittedSet.reflections.some((r) => isSatelliteIndex(r.h, r.k, r.l))).toBe(false);
  });

  it("without a model, or merging off: as before", () => {
    const none = withMerged(singleCrystalPage(structure, DATA), true);
    expect(pageView(none).fittedSet.merged?.satellites).toBeUndefined();
    const off = withModel(singleCrystalPage(structure, DATA), truthAmps);
    expect(pageView(off).fittedSet.reflections).toEqual(DATA.reflections);
  });

  it("a project saved merged with the satellites merged by the nuclear class: its fit is told by its R factors", async () => {
    const m = free(withMerged(withModel(singleCrystalPage(structure, DATA), truthAmps), true));
    const now = withFit(m, await singleCrystalFit(client, m));
    const save = (x: SingleCrystalPageModel) => JSON.parse(JSON.stringify(workspaceOf(x, { modulated: { kText: ["0", "1/2", "0"], ionState: {}, moment: 1, seed: 1, restarts: 1 } }))) as SingleCrystalWorkspace;
    // A fit made now stays.
    expect(reopenedWorkspace([structure], save(now)).note).toBeNull();
    // One whose R factors are not of these reflections (as an earlier version's, of the satellites merged) is not shown.
    const old = save({ ...now, result: { ...now.result!, agreement: { ...now.result!.agreement, rWeighted: now.result!.agreement.rWeighted! * 1.5 } } });
    const { workspace, note } = reopenedWorkspace([structure], old) as { workspace: SingleCrystalWorkspace; note: string | null };
    expect(workspace.refinement.lastResult).toBeUndefined();
    expect(note).toMatch(/kept as measured now; a version before 2026-12-22 merged them by the nuclear Laue class/);
  }, T);
});

describe("projects saved by main (045d8d33) with the magnetic model on, this file's crystal and data", () => {
  const file = (name: string) => parseProject(readFileSync(`src/app/fixtures/satellitesUnmerged/${name}.materia.json`, "utf8"));

  it("merged: main merged the satellites by the nuclear Laue class; its fit is not shown, the values are as saved", () => {
    const f = file("merged-with-model");
    const ws = f.workspace as SingleCrystalWorkspace;
    expect([ws.merged, ws.magnetic !== undefined && ws.magnetic !== null, ws.refinement.lastResult !== undefined]).toEqual([true, true, true]);
    const { workspace, note } = reopenedWorkspace(f.structures, ws);
    expect((workspace as SingleCrystalWorkspace).refinement.lastResult).toBeUndefined();
    expect((workspace as SingleCrystalWorkspace).refinement.parameters.map((p) => p.value)).toEqual(ws.refinement.parameters.map((p) => p.value));
    expect(note).toMatch(/Merged under the magnetic model, the 180 satellites are kept as measured now/);
  });

  it("unmerged: the fit is of the same reflections, and is shown", () => {
    const f = file("unmerged-with-model");
    const ws = f.workspace as SingleCrystalWorkspace;
    const { workspace, note } = reopenedWorkspace(f.structures, ws);
    expect((workspace as SingleCrystalWorkspace).refinement.lastResult).toBeDefined();
    expect(note).toBeNull();
  });
});


describe("review round 1", () => {
  /** Data from the model: nuclear and satellites, with the batches given, batch 2 at `ratio` times batch 1's scale. */
  const made = (amps: Readonly<Record<string, number>>, batchOf: (satellite: boolean) => number | undefined, ratio = 1): SingleCrystalDataset => {
    const rows: SingleCrystalReflection[] = [...hkl.map(([h, k, l]) => ({ h, k, l, iObs: 1, sigma: 1 })), ...hkl.map(([h, k, l]) => ({ h, k: k + 0.5, l, iObs: 1, sigma: 1 }))]
      .map((r) => { const b = batchOf(isSatelliteIndex(r.h, r.k, r.l)); return b === undefined ? r : { ...r, batch: b }; });
    const truth = withModel(singleCrystalPage(structure, set(rows)), amps);
    const t = { ...truth, params: truth.params.map((p) => (p.kind === "scale" ? { ...p, value: 7 } : p.id === "bscale_2" ? { ...p, value: ratio } : p)) };
    const fc = pageView(t).comparison.rows.map((r) => r.fcSq);
    return set(rows.map((r, i) => ({ ...r, iObs: fc[i]!, sigma: 0.01 * fc[i]! + 0.01 })));
  };
  const fitOf = async (m: SingleCrystalPageModel) => withFit(m, await singleCrystalFit(client, m));

  it("1: satellites in batch 1, nuclear reflections in batch 2 at 3 times its scale, held: merged, the moment as unmerged, (3, 1, 0.5)", async () => {
    const data = made(truthAmps, (sat) => (sat ? 1 : 2), 3);
    const start = (merged: boolean) => {
      const m = free(withMerged(withModel(singleCrystalPage(structure, data), Object.fromEntries(build.params.map((p) => [p.id, 1]))), merged));
      return { ...m, params: m.params.map((p) => (p.id === "bscale_2" ? { ...p, value: 3, fixed: true } : p)) };
    };
    const merged = start(true);
    expect(pageView(merged).fittedSet.reflections.filter((r) => !isSatelliteIndex(r.h, r.k, r.l)).every((r) => r.batch === 2)).toBe(true);
    const [a, b] = [await fitOf(start(false)), await fitOf(merged)];
    moment(a).forEach((v, i) => expect(Math.abs(v)).toBeCloseTo([3, 1, 0.5][i] ?? 0, 4));
    moment(b).forEach((v, i) => expect(v).toBeCloseTo(moment(a)[i]!, 4));
  }, T);

  it("2: a fit stored on fewer observations, with the same R and wR (zero satellites main left out as absences), is not shown", async () => {
    // Moment along b: the 0k0 satellites, which P 2₁'s rule left out on main, have no intensity, so R and wR do not tell them.
    const alongB = Object.fromEntries(build.params.map((p, i) => [p.id, [0, 2, 0][i] ?? 0]));
    const data = made(alongB, () => undefined);
    const zero = data.reflections.filter((r) => r.h === 0 && r.l === 0 && isSatelliteIndex(r.h, r.k, r.l));
    expect(zero.length).toBeGreaterThan(0);
    expect(zero.every((r) => Math.abs(r.iObs) < 1e-9)).toBe(true);
    const without = set(data.reflections.filter((r) => !zero.includes(r)));
    const old = await fitOf(free(withMerged(withModel(singleCrystalPage(structure, without), alongB), true)));
    const now = withMerged(withModel(singleCrystalPage(structure, data), alongB), true);
    const ws = JSON.parse(JSON.stringify(workspaceOf({ ...now, params: old.params, result: old.result }, { modulated: { kText: ["0", "1/2", "0"], ionState: {}, moment: 1, seed: 1, restarts: 1 } }))) as SingleCrystalWorkspace;
    const { workspace, note } = reopenedWorkspace([structure], ws);
    expect((workspace as SingleCrystalWorkspace).refinement.lastResult).toBeUndefined();
    expect(note).toMatch(/kept as measured now/);
    // A fit made on these reflections stays.
    const fresh = await fitOf(free(now));
    const ws2 = JSON.parse(JSON.stringify(workspaceOf(fresh, { modulated: { kText: ["0", "1/2", "0"], ionState: {}, moment: 1, seed: 1, restarts: 1 } }))) as SingleCrystalWorkspace;
    expect(reopenedWorkspace([structure], ws2).note).toBeNull();
  }, T);

  it("3: with a model on, the Copilot's R_int and counts are of the nuclear reflections, before and after merging, with the satellites beside", async () => {
    const nuclearOnly = set(DATA.reflections.filter((r) => !isSatelliteIndex(r.h, r.k, r.l)));
    const ask = async (x: SingleCrystalPageModel, tool: string, input: Record<string, unknown> = {}) => {
      const { port } = singleCrystalPort(structure, DATA);
      const { ex } = executor(fakeHost({ ...port, state: () => liveStateOf(x, { busy: false }), setMerged: () => {} } as typeof port).host, "auto");
      return (await ex.run(tool, input)).text;
    };
    const unmerged = withModel(singleCrystalPage(structure, DATA), truthAmps);
    const merged = withMerged(unmerged, true);
    const ref = pageView(withMerged(singleCrystalPage(structure, nuclearOnly), true)).merge.statistics;
    // Before merging, the same statistics as after: the nuclear reflections'.
    expect(pageView(unmerged).merge.statistics).toEqual(ref);
    expect(pageView(merged).merge.statistics).toEqual(ref);
    // Exact data: the nuclear equivalents agree, R_int 0 (the satellites, which the model makes unequal, gave 10.88 % before).
    expect(ref.rInt).toBeLessThan(1e-12);
    const said = await ask(unmerged, "merge_equivalents", { on: true });
    expect(said).toContain(`${nuclearOnly.reflections.length} nuclear measurements merged into ${pageView(merged).fittedSet.reflections.length - 180} reflections`);
    expect(said).toContain("R_int 0 % for this merge");
    for (const x of [unmerged, merged]) {
      const st = JSON.parse(await ask(x, "reflection_statistics")) as { reflections: { measured: number; satellites: number; unique: number }; shells: { n: number }[] };
      expect(st.reflections.measured).toBe(nuclearOnly.reflections.length);
      expect(st.reflections.satellites).toBe(DATA.reflections.length - nuclearOnly.reflections.length);
      // The shells hold the nuclear reflections fitted: merged, those of the merge (the Friedel opposites apart, P 2₁ being acentric).
      const fittedNuclear = pageView(x).fittedSet.reflections.filter((r) => !isSatelliteIndex(r.h, r.k, r.l)).length;
      expect(st.shells.reduce((s, sh) => s + sh.n, 0)).toBe(fittedNuclear);
    }
  }, T);

  it("4: the R_int by shell of the page and its report: nuclear only, no shell of satellites alone with an R_int", () => {
    const m = withMerged(withModel(singleCrystalPage(structure, DATA), truthAmps), true);
    const shells = pageValidationOf(m)!.shells;
    expect(shells.every((sh) => sh.rInt === undefined || sh.rInt < 1e-9)).toBe(true);
  });
});

describe("review round 2", () => {
  const made = (amps: Readonly<Record<string, number>>, ratio: number): SingleCrystalDataset => {
    const rows: SingleCrystalReflection[] = [...hkl.map(([h, k, l]) => ({ h, k, l, iObs: 1, sigma: 1, batch: 2 })), ...hkl.map(([h, k, l]) => ({ h, k: k + 0.5, l, iObs: 1, sigma: 1, batch: 1 }))];
    const truth = withModel(singleCrystalPage(structure, set(rows)), amps);
    const t = { ...truth, params: truth.params.map((p) => (p.kind === "scale" ? { ...p, value: 7 } : p.id === "bscale_2" ? { ...p, value: ratio } : p)) };
    const fc = pageView(t).comparison.rows.map((r) => r.fcSq);
    return set(rows.map((r, i) => ({ ...r, iObs: fc[i]!, sigma: 0.01 * fc[i]! + 0.01 })));
  };
  const bscale = (m: SingleCrystalPageModel) => m.params.filter((p) => p.kind === "batchScale").map((p) => [p.id, p.value, p.fixed]);
  const batches = (m: SingleCrystalPageModel) => [...new Set(pageView(m).fittedSet.reflections.map((r) => r.batch))];

  it("1: model off, merge, model on: batch 2's held ratio 4 survives every order, and the moment refits", async () => {
    const amps = Object.fromEntries(build.params.map((p, i) => [p.id, [2.7, 1.1, 0.6][i] ?? 0]));
    const data = made(amps, 4);
    const on = withModel(singleCrystalPage(structure, data), amps);
    const held = { ...on, params: on.params.map((p) => (p.id === "bscale_2" ? { ...p, value: 4, fixed: true } : p)) };
    const off = withMagneticModel(held, null);
    const offMerged = withMerged(off, true);
    const back = withModel(offMerged, amps);
    expect(batches(back)).toEqual([2, 1]);
    expect(bscale(back)).toEqual([["bscale_2", 4, true]]);
    const start = free({ ...back, params: back.params.map((p) => (build.params.some((q) => q.id === p.id) ? { ...p, value: 1 } : p)) });
    const fitted = withFit(start, await singleCrystalFit(client, start));
    moment(fitted).forEach((v, i) => expect(Math.abs(v)).toBeCloseTo([2.7, 1.1, 0.6][i] ?? 0, 4));
    // Every order of model off/on and merge on/off comes back to the held ratio.
    const steps: Record<string, (m: SingleCrystalPageModel) => SingleCrystalPageModel> = { off: (m) => withMagneticModel(m, null), on: (m) => withModel(m, amps), merge: (m) => withMerged(m, true), unmerge: (m) => withMerged(m, false) };
    for (const order of [["merge", "off", "on"], ["off", "merge", "on", "unmerge"], ["merge", "off", "unmerge", "on"], ["off", "merge", "unmerge", "on", "merge"]]) {
      const end = order.reduce<SingleCrystalPageModel>((m, step) => steps[step]!(m), held);
      expect(bscale(end), order.join(" → ")).toEqual([["bscale_2", 4, true]]);
    }
  }, T);

  it("2: one zero satellite main left out as an absence: the stored fit is not shown (σ weights: the count is told exactly)", async () => {
    const alongB = Object.fromEntries(build.params.map((p, i) => [p.id, [0, 2, 0][i] ?? 0]));
    const data = (() => {
      const rows: SingleCrystalReflection[] = [...hkl.map(([h, k, l]) => ({ h, k, l, iObs: 1, sigma: 1 })), ...hkl.map(([h, k, l]) => ({ h, k: k + 0.5, l, iObs: 1, sigma: 1 }))];
      const truth = withModel(singleCrystalPage(structure, set(rows)), alongB);
      const fc = pageView({ ...truth, params: truth.params.map((p) => (p.kind === "scale" ? { ...p, value: 7 } : p)) }).comparison.rows.map((r) => r.fcSq);
      return set(rows.map((r, i) => ({ ...r, iObs: fc[i]!, sigma: 0.01 * fc[i]! + 0.01 })));
    })();
    const one = data.reflections.find((r) => r.h === 0 && r.l === 0 && isSatelliteIndex(r.h, r.k, r.l))!;
    expect(Math.abs(one.iObs)).toBeLessThan(1e-9);
    const old = withFit(free(withMerged(withModel(singleCrystalPage(structure, set(data.reflections.filter((r) => r !== one))), alongB), true)), await singleCrystalFit(client, free(withMerged(withModel(singleCrystalPage(structure, set(data.reflections.filter((r) => r !== one))), alongB), true))));
    const now = withMerged(withModel(singleCrystalPage(structure, data), alongB), true);
    const ws = JSON.parse(JSON.stringify(workspaceOf({ ...now, params: old.params, result: old.result }, { modulated: { kText: ["0", "1/2", "0"], ionState: {}, moment: 1, seed: 1, restarts: 1 } }))) as SingleCrystalWorkspace;
    expect((reopenedWorkspace([structure], ws).workspace as SingleCrystalWorkspace).refinement.lastResult).toBeUndefined();
  }, T);

  it("3: the R_int by shell, merged: the page and the Copilot read the nuclear measurements as loaded, and agree", async () => {
    // One nuclear pair of equivalents measured 100(2) and 120(2): an R_int of 9.09 % for it.
    const pair = hkl.find(([h, , l]) => h !== 0 && l !== 0)!;
    const rows = DATA.reflections.map((r) => (r.h === pair[0] && r.k === pair[1] && r.l === pair[2] ? { ...r, iObs: 100, sigma: 2 } : r.h === -pair[0] && r.k === pair[1] && r.l === -pair[2] ? { ...r, iObs: 120, sigma: 2 } : r));
    const m = withMerged(withModel(singleCrystalPage(structure, set(rows)), truthAmps), true);
    // Each of the page's shells: the R_int of the nuclear measurements as loaded in its d range, merged independently here.
    const shells = pageValidationOf(m)!.shells;
    const nuclear = rows.filter((r) => !isSatelliteIndex(r.h, r.k, r.l));
    let seen = 0;
    for (const sh of shells) {
      const inShell = nuclear.filter((r) => { const d = dSpacing(structure.cell, r.h, r.k, r.l); return d <= sh.dMax + 1e-9 && d >= sh.dMin - 1e-9; });
      const st = mergeEquivalents(inShell.map((r) => ({ h: r.h, k: r.k, l: r.l, intensity: r.iObs, sigma: r.sigma ?? 0 })), structure.spaceGroup.operations).statistics;
      if (st.redundancy > 1) { expect(sh.rInt).toBeCloseTo(st.rInt, 12); seen += st.rInt > 0.05 ? 1 : 0; }
    }
    expect(seen).toBe(1);
    // The Copilot gives an R_int by shell too (of its nuclear-only shells).
    const { port } = singleCrystalPort(structure, set(rows));
    const { ex } = executor(fakeHost({ ...port, state: () => liveStateOf(m, { busy: false }) } as typeof port).host, "auto");
    const st = JSON.parse((await ex.run("reflection_statistics", {})).text) as { shells: { rInt?: number | string }[] };
    expect(st.shells.some((sh) => Number(sh.rInt) > 5)).toBe(true);
  });

  it("4: with a model on, merging off: get_state, reflection_statistics and the report name the scope and the satellites alike", async () => {
    const m = withModel(singleCrystalPage(structure, DATA), truthAmps);
    const scope = "of the nuclear reflections only: the 180 satellites are not averaged by the nuclear Laue class";
    const { port } = singleCrystalPort(structure, DATA);
    const { ex } = executor(fakeHost({ ...port, state: () => liveStateOf(m, { busy: false }) } as typeof port).host, "auto");
    expect((JSON.parse((await ex.run("get_state", {})).text) as { data: { merging: { scope: string } } }).data.merging.scope).toBe(scope);
    expect((JSON.parse((await ex.run("reflection_statistics", {})).text) as { reflections: { scope: string; satellites: number } }).reflections).toMatchObject({ scope, satellites: 180 });
    expect(reportMarkdown(reportInputOf(m))).toContain(scope);
  });

  it("5: reflection_equivalents on a satellite under the model: not compared as equivalents, each against its Fc²", async () => {
    // The tool's schema takes whole indices (a task of its own); its reading is called as the reviewers called it.
    const m = withModel(singleCrystalPage(structure, DATA), truthAmps);
    const out = equivalentsView(liveStateOf(m, { busy: false }), 1, 0.5, 1) as { scatterInSigma?: unknown; reading: string; measured: number };
    expect(out.measured).toBeGreaterThan(1);
    expect(out.scatterInSigma).toBeUndefined();
    // The owner's decision (2026-12-22, pull request 298 round 1): its equivalents are itself and its Friedel mate alone; the nuclear-class relatives are listed apart.
    expect(out.measured).toBe(2);
    expect(out.reading).toBe(SATELLITE_EQUIVALENTS_READING);
    expect((out as unknown as { relatedNotEquivalent: string[] }).relatedNotEquivalent.length).toBeGreaterThan(0);
  });
});
