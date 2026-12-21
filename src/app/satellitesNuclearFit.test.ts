/**
 * Satellites (reflections whose indices are not whole) on the single-crystal
 * page without a magnetic model: the nuclear structure has no intensity there,
 * so they take no part in its fit. Their index was cut to the whole number
 * below, and (1, 0, 1.5) was fitted as (1, 0, 1). Invented crystals.
 */
import { describe, expect, it } from "vitest";
import type { StructureModel } from "@/core/crystal/types";
import type { SingleCrystalDataset, SingleCrystalReflection } from "@/core/diffraction/types";
import { parseSymmetryOperation } from "@/core/crystal/symmetry";
import { scPlan, scStructureFactors } from "@/core/diffraction/scKernel";
import { isSatelliteIndex } from "@/core/diffraction/satellites";
import { buildMagneticModel } from "@/core/magnetic/momentModel";
import { recordStep } from "@/core/project/history";
import { mulberry32 } from "@/core/refinement/multiStart";
import { buildSingleCrystalRefinementProblem, singleCrystalRefinementComparison } from "@/core/workflow/singleCrystalRefinement";
import { refine } from "@/core/refinement/engine";
import { ComputeClient } from "@/workers/computeClient";
import { executor, fakeHost, singleCrystalPort } from "@/testSupport/agentHeadless";
import { handoff } from "@/app/magneticStep";
import { reopenedWorkspace } from "@/app/pdfModeBasis";
import {
  liveStateOf, magneticSupercellOf, momentFitNote, nothingToFit, pageView, reportInputOf, singleCrystalFit, singleCrystalPage, singleCrystalThorough, withDataset, withFit, withMagneticModel, withMerged, withOmitted,
  withOutlierFilter, withRadiation, withResolution, withThorough, workspaceOf, type SingleCrystalPageModel,
} from "@/app/singleCrystalPage";

const T = 60_000;
const structure: StructureModel = {
  id: "s", name: "s", cell: { a: 4, b: 5, c: 6, alpha: 90, beta: 90, gamma: 90 },
  spaceGroup: { hermannMauguin: "P 1", operations: [parseSymmetryOperation("x,y,z")] },
  sites: [
    { label: "Mn1", element: "Mn", position: [0, 0, 0], occupancy: 1, adp: { kind: "isotropic", bIso: 0.5 } },
    { label: "O1", element: "O", position: [0.3, 0.2, 0.4], occupancy: 1, adp: { kind: "isotropic", bIso: 0.8 } },
  ],
};
const set = (reflections: readonly SingleCrystalReflection[], id = "d"): SingleCrystalDataset => ({ id, name: id, radiation: { kind: "neutron", wavelength: 1.1 }, reflections });
/** |F|² by hand (Mn −3.73, O 5.803 fm), scale 20, with noise; and satellites of k = (0, 0, ½), as strong as the lines. */
const f2 = (h: number, k: number, l: number): number => {
  const q = ((h / 4) ** 2 + (k / 5) ** 2 + (l / 6) ** 2) / 4;
  const [mn, o, p] = [-3.73 * Math.exp(-0.5 * q), 5.803 * Math.exp(-0.8 * q), 2 * Math.PI * (0.3 * h + 0.2 * k + 0.4 * l)];
  return (mn + o * Math.cos(p)) ** 2 + (o * Math.sin(p)) ** 2;
};
const NUCLEAR: readonly SingleCrystalReflection[] = (() => {
  const random = mulberry32(4);
  const out: SingleCrystalReflection[] = [];
  for (let h = -3; h <= 3; h++) for (let k = -4; k <= 4; k++) for (let l = -4; l <= 4; l++) if ((h || k || l) && Math.hypot(h / 4, k / 5, l / 6) < 0.85) { const fo = 20 * f2(h, k, l); const sigma = 0.02 * fo + 2; out.push({ h, k, l, iObs: fo + sigma * (random() + random() + random() - 1.5) * 2, sigma }); }
  return out;
})();
const SATELLITES: readonly SingleCrystalReflection[] = NUCLEAR.filter((_, i) => i % 5 === 0).map((r) => ({ h: r.h, k: r.k, l: r.l + 0.5, iObs: 900, sigma: 10 }));
/** Satellites between the lines, as a file sorted by angle has them. */
const MIXED = NUCLEAR.flatMap((r, i) => (i % 5 === 0 ? [r, SATELLITES[i / 5]!] : [r]));
const client = new ComputeClient();
const free = (m: SingleCrystalPageModel): SingleCrystalPageModel => ({ ...m, params: m.params.map((p) => ({ ...p, fixed: !(p.kind === "scale" || p.kind === "bIso" || p.kind === "positionShift") })) });
const fitted = async (m: SingleCrystalPageModel): Promise<SingleCrystalPageModel> => withFit(m, await singleCrystalFit(client, m));
const MODULATED = { modulated: { kText: ["0", "0", "1/2"], ionState: {}, moment: 1, seed: 1, restarts: 1 } } as const;
const build = buildMagneticModel(structure, [0, 0, 0.5], ["Mn1"], structure.spaceGroup.operations, { moment: 2 });
const moments = handoff(build, Object.fromEntries(build.params.map((p, i) => [p.id, i === 0 ? 2 : 0])), null);
const magnetic = (m: SingleCrystalPageModel): SingleCrystalPageModel => withMagneticModel(m, moments.magnetic, moments.params, moments.bindings);
const LEFT_OUT = `${SATELLITES.length} reflections have indices that are not whole numbers. They are satellites, where a nuclear structure has no intensity, so without a magnetic model they are left out of the fit, its scale and every statistic.`;

describe("the kernel", () => {
  it("gives a satellite no nuclear intensity: (1, 0, 1.5) was (1, 0, 1)'s, cut", () => {
    const rows = singleCrystalRefinementComparison(structure, set([{ h: 1, k: 0, l: 1, iObs: 10, sigma: 1 }, { h: 1, k: 0, l: 1.5, iObs: 10, sigma: 1 }, { h: -1.5, k: 0, l: 1, iObs: 10, sigma: 1 }]), singleCrystalPage(structure, set(NUCLEAR)).params, []).rows;
    expect(rows[0]!.fcSq).toBeGreaterThan(0);
    expect(rows.slice(1).map((r) => r.fcSq)).toEqual([0, 0]);
    const plan = scPlan(structure, { kind: "neutron", wavelength: 1 }, [{ h: 1, k: 0, l: 1.5 }]);
    const { re, im, dRe } = scStructureFactors(plan, structure, [{ kind: "bIso", site: 0 }]);
    expect([re[0], im[0], dRe[0]![0]]).toEqual([0, 0, 0]);
  });

  it("reads an index within 0.001 of a whole number as that number, from either side", () => {
    const at = (l: number) => scStructureFactors(scPlan(structure, { kind: "neutron", wavelength: 1 }, [{ h: 1, k: 0, l }]), structure).re[0];
    for (const l of [1.0001, 0.9999, 0.999, 1.001]) expect(at(l)).toBe(at(1));
    expect(at(1.002)).toBe(0);
    expect([1.001, 0.999, 1.0011, 1.002].map((l) => isSatelliteIndex(1, 0, l))).toEqual([false, false, true, true]);
  });

  it("a problem built on satellites without a magnetic part gives them no weight", () => {
    const m = free(singleCrystalPage(structure, set(NUCLEAR)));
    const v = pageView(m);
    const at = (reflections: readonly SingleCrystalReflection[]) => refine(buildSingleCrystalRefinementProblem(structure, set(reflections), m.params, v.bindings), { maxIterations: 30 });
    const [without, with_] = [at(NUCLEAR), at([...NUCLEAR, ...SATELLITES])];
    for (const p of m.params.filter((x) => !x.fixed)) expect(with_.parameters[p.id]).toBeCloseTo(without.parameters[p.id]!, 8);
  });
});

describe("the page without a magnetic model", () => {
  it("opens, fits and reads the same with satellites in the file as without, to the last digit", async () => {
    const results = [];
    for (const data of [NUCLEAR, MIXED]) {
      const start = free(singleCrystalPage(structure, set(data)));
      const m = await fitted(start);
      const search = await singleCrystalThorough(client, start);
      const view = pageView(m);
      const { methodNote, ...result } = m.result!;
      expect(methodNote).toBe(data === MIXED ? LEFT_OUT : undefined);
      const cut = pageView(withOutlierFilter(m, { on: true, cutoffSigma: 2 }));
      results.push(JSON.stringify([start.params, m.params, result, view.comparison, view.merge.statistics, view.activeDataset, cut.activeDataset, cut.comparison, withRadiation(m, { probe: "xray", wavelength: 0.71 }).params,
        search.values, pageView(withThorough(start, search)).comparison.agreement, pageView(withMerged(m, true)).activeDataset, pageView(withMerged(m, true)).merge.statistics, pageView(withResolution(m, { dMin: 1.5 })).comparison]));
    }
    expect(results[1]).toBe(results[0]);
  }, T);

  it("recovers the structure, which the cut indices spoiled", async () => {
    const m = await fitted(free(singleCrystalPage(structure, set(MIXED))));
    const at = (id: string): number => m.params.find((p) => p.id === id)!.value;
    expect(Math.abs(at("scale") / 20 - 1)).toBeLessThan(0.03);
    expect(Math.abs(at("B_Mn1") - 0.5)).toBeLessThan(5 * m.result!.esd.B_Mn1!);
    expect(Math.abs(at("B_O1") - 0.8)).toBeLessThan(5 * m.result!.esd.B_O1!);
  }, T);

  it("every count agrees, and says how many are left out and why", async () => {
    const m = await fitted(free(singleCrystalPage(structure, set(MIXED))));
    const v = pageView(m);
    expect([v.satellitesLeftOut, v.activeDataset.reflections.length, v.comparison.agreement.total, v.merge.statistics.observations, v.omittedCount]).toEqual([SATELLITES.length, NUCLEAR.length, NUCLEAR.length, NUCLEAR.length, 0]);
    const report = JSON.stringify(reportInputOf(m));
    expect(report).toContain(`${MIXED.length} measured · ${NUCLEAR.length} used · ${SATELLITES.length} satellites left out`);
    expect(report).toContain(LEFT_OUT);
    expect(report).not.toContain("omitted by hand");
    const { port } = singleCrystalPort(structure, set(MIXED));
    const { ex } = executor(fakeHost({ ...port, state: () => liveStateOf(m, { busy: false }) } as typeof port).host, "auto");
    const { data } = JSON.parse((await ex.run("get_state", {})).text) as { data: Record<string, unknown> };
    expect([data.reflectionsInFile, data.fitted, data.satellites]).toEqual([MIXED.length, NUCLEAR.length, `${LEFT_OUT} The magnetic page's Refine moments, which the user runs, fits them.`]);
    expect((JSON.parse((await ex.run("reflection_statistics", {})).text) as { reflections: { measured: number } }).reflections.measured).toBe(NUCLEAR.length);
    expect(JSON.parse((await ex.run("assess_refinement", {})).text)).toMatchObject({ methodNote: LEFT_OUT });
    // Whole indices only: nothing of it.
    expect(JSON.stringify(reportInputOf(singleCrystalPage(structure, set(NUCLEAR))))).not.toContain("satellite");
  }, T);

  it("a file of satellites alone says that there is nothing nuclear to fit, and stands", () => {
    const m = singleCrystalPage(structure, set(SATELLITES));
    expect(nothingToFit(m)).toBe(`There is nothing nuclear to fit: all ${SATELLITES.length} reflections are satellites (their indices are not whole numbers), which need a magnetic model.`);
    expect(() => JSON.stringify([reportInputOf(m), liveStateOf(m, { busy: false })])).not.toThrow();
    expect(m.params.every((p) => Number.isFinite(p.value))).toBe(true);
  });

  it("nearly whole indices are whole ones: merged, omitted and fitted as such", () => {
    const near = NUCLEAR.map((r, i) => (i % 3 === 0 ? { ...r, h: r.h + 1e-4, l: r.l - 1e-4 } : r));
    const [a, b] = [NUCLEAR, near].map((d) => withMerged(withOmitted(singleCrystalPage(structure, set(d)), [{ h: 1, k: 0, l: 1 }]), false));
    expect(JSON.stringify([pageView(b!).comparison, pageView(b!).omittedCount])).toBe(JSON.stringify([pageView(a!).comparison, 1]));
  });
});

describe("with a magnetic model", () => {
  it("the satellites are fitted; adding and removing the model keeps the file's reflections and the rows", () => {
    // Batch 2 holds satellites alone: its scale is there with and without the model.
    const data = set(MIXED.map((r) => ({ ...r, batch: Number.isInteger(r.l) ? 1 : 2 })));
    const m = singleCrystalPage(structure, data);
    const on = magnetic(m);
    expect(pageView(on).activeDataset.reflections).toEqual(data.reflections);
    expect(pageView(on).satellitesLeftOut).toBe(0);
    expect(pageView(on).comparison.parts!.nuclear.filter((_, i) => !Number.isInteger(data.reflections[i]!.l)).every((v) => v === 0)).toBe(true);
    const off = withMagneticModel(on, null);
    expect(off.params).toEqual(m.params);
    expect(pageView(off).activeDataset.reflections).toEqual(pageView(m).activeDataset.reflections);
    expect(m.params.some((p) => p.id === "bscale_2")).toBe(true);
  });

  it("the last fit goes when the model comes or goes, being of other reflections", async () => {
    const m = await fitted(free(singleCrystalPage(structure, set(MIXED))));
    expect(magnetic(m).result).toBeNull();
    const plain = await fitted(free(singleCrystalPage(structure, set(NUCLEAR))));
    expect(magnetic(plain).result).toBe(plain.result);
  }, T);

  it("the magnetic step's moment fit has the satellites before a model is applied, and says so", () => {
    const m = singleCrystalPage(structure, set(MIXED));
    expect(momentFitNote(m)).toBe(`Refine moments and the ranking of the groups fit ${MIXED.length} reflections. Among them are ${SATELLITES.length} satellites, which the refinement page leaves out while it has no magnetic model.`);
    expect(momentFitNote(singleCrystalPage(structure, set(NUCLEAR)))).toBeNull();
    expect(momentFitNote(withResolution(m, { dMin: 1.5 }))).toMatch(/satellites/);
  });

  it("the supercell panel and the exports take every reflection of the file", () => {
    const m = singleCrystalPage(structure, set(MIXED));
    expect(pageView(m).measuredDataset.reflections).toEqual(MIXED);
    const fit = magneticSupercellOf(m, set([]), { k: [0, 0, 0.5], ions: [{ site: "Mn1", direction: [1, 0, 0] }], moment: 1 });
    expect(fit.dataset.reflections).toHaveLength(MIXED.length);
  });
});

describe("a project saved with satellites in its nuclear fit", () => {
  const save = (m: SingleCrystalPageModel) => JSON.parse(JSON.stringify(workspaceOf(m, MODULATED))) as ReturnType<typeof workspaceOf>;

  it("opens without that fit and says why; one of today's stays", async () => {
    const now = await fitted(free(singleCrystalPage(structure, set(MIXED))));
    expect(reopenedWorkspace([structure], save(now))).toEqual({ workspace: save(now), note: null });
    const { methodNote: _n, ...of } = now.result!;
    const old = save({ ...now, params: now.params.map((p) => (p.id === "scale" ? { ...p, esd: 0.1 } : p)), result: of });
    const { workspace, note } = reopenedWorkspace([structure], old);
    expect(note).toBe(`The fit saved in this project is not shown. It took ${SATELLITES.length} satellites (reflections whose indices are not whole numbers) for nuclear reflections, so its values, R factors and error bars are wrong. They are left out now while there is no magnetic model. The parameter values are as saved: reset them, then refine again. The file is not changed until you save it.`);
    expect(workspace.refinement.lastResult).toBeUndefined();
    expect(workspace.refinement.parameters.every((p) => p.esd === undefined)).toBe(true);
    expect(singleCrystalPage(structure, old.dataset, { restore: old }).result).toBeNull();
    expect(recordStep(null, { structures: [structure], workspace, kind: "open", label: "x" }).steps).toHaveLength(1);
  }, T);

  it("a fit with a magnetic model, or without satellites, stays", async () => {
    const plain = await fitted(free(singleCrystalPage(structure, set(NUCLEAR))));
    expect(reopenedWorkspace([structure], save(plain)).note).toBeNull();
    const joint = await fitted(magnetic(free(singleCrystalPage(structure, set(MIXED)))));
    expect(reopenedWorkspace([structure], save(joint)).workspace.refinement.lastResult).toBeDefined();
    // Another file on the page.
    expect(withDataset(joint, set(NUCLEAR, "e")).result).toBeNull();
  }, T);
});
