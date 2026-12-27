/**
 * X-rays do not see the moments: on X-rays the page keeps its magnetic model
 * and leaves it out of everything it calculates, counts and writes, and has it
 * back on neutrons (rule R6 of docs/reports/2026-12-26-new-data-after-project.md).
 *
 * The data: satellites alone in batch 1, nuclear reflections in batch 2, made at
 * 2 µB, scale 7 and batch 2 at 3 times batch 1. Invented.
 */
import { describe, expect, it } from "vitest";
import type { StructureModel } from "@/core/crystal/types";
import { INVERSION_TWIN, type SingleCrystalDataset, type SingleCrystalReflection } from "@/core/diffraction/types";
import { parseSymmetryOperation } from "@/core/crystal/symmetry";
import { buildMagneticModel } from "@/core/magnetic/momentModel";
import { ComputeClient } from "@/workers/computeClient";
import { executor, fakeHost, singleCrystalPort } from "@/testSupport/agentHeadless";
import { handoff } from "@/app/magneticStep";
import { reopenedWorkspace } from "@/app/pdfModeBasis";
import {
  liveStateOf, magneticCifNote, magneticModelIdleText, momentFit, pageValidationOf, pageView, reportInputOf, satelliteBatchScales, singleCrystalFit, singleCrystalPage, singleCrystalProbe, singleCrystalThorough,
  suggestedWeighting, withDataset, withFit, withFixed, withMagneticModel, withMerged, withOmitted, withOutlierFilter, withRadiation, withReset, withThorough, withTwinLaws, withWeighting, workspaceOf, type SingleCrystalPageModel as Page,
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
const NEUTRON = { kind: "neutron", wavelength: 1.1 } as const;
const XRAY = { kind: "xray", wavelength: 0.5, polarization: 0.5 } as const;
const set = (reflections: readonly SingleCrystalReflection[], id = "d"): SingleCrystalDataset => ({ id, name: id, radiation: NEUTRON, reflections });
const build = buildMagneticModel(structure, [0, 0, 0.5], ["Mn1"], structure.spaceGroup.operations, { moment: 2 });
const moments = new Set(build.params.map((p) => p.id));
const withModel = (m: Page): Page => { const h = handoff(build, Object.fromEntries(build.params.map((p, i) => [p.id, i === 0 ? 2 : 0])), null); return withMagneticModel(m, h.magnetic, h.params, h.bindings); };
const setting = (m: Page, values: Readonly<Record<string, number>>): Page => ({ ...m, params: m.params.map((p) => (values[p.id] !== undefined ? { ...p, value: values[p.id]! } : p)) });
const hkl: [number, number, number][] = [];
for (let h = -2; h <= 2; h++) for (let k = -2; k <= 2; k++) for (let l = -3; l <= 3; l++) if ((h || k || l) && Math.hypot(h / 4, k / 5, l / 6) < 0.7) hkl.push([h, k, l]);
const satellites = (batch?: number): SingleCrystalReflection[] => hkl.map(([h, k, l]) => ({ h, k, l: l + 0.5, iObs: 1, sigma: 1, ...(batch ? { batch } : {}) }));
const nuclear = (batch?: number): SingleCrystalReflection[] => hkl.map(([h, k, l]) => ({ h, k, l, iObs: 1, sigma: 1, ...(batch ? { batch } : {}) }));
/** These reflections as the model gives them at these values, 1 % off, with that σ. */
const measured = (rows: readonly SingleCrystalReflection[], values: Readonly<Record<string, number>>): SingleCrystalDataset => {
  const fc = pageView(setting(withModel(singleCrystalPage(structure, set(rows))), values)).comparison.rows.map((r) => r.fcSq);
  return set(rows.map((r, i) => ({ ...r, iObs: fc[i]! * (1 + 0.01 * Math.sin(7 * i)), sigma: 0.01 * fc[i]! + 0.01 })));
};
const VALUES = { scale: 7, bscale_2: 3 };
const LED = measured([...satellites(1), ...nuclear(2)], VALUES);
const ONE = measured([...nuclear(), ...satellites()], VALUES);
const page = (data = LED): Page => setting(withModel(singleCrystalPage(structure, data)), VALUES);
const xray = (m: Page): Page => withRadiation(m, { probe: "xray", wavelength: 0.5 });
const neutron = (m: Page): Page => withRadiation(m, { probe: "neutron" });
const saved = (m: Page) => JSON.parse(JSON.stringify(workspaceOf(m, { modulated: { kText: ["0", "0", "1/2"], ionState: {}, moment: 1, seed: 1, restarts: 8 } }))) as ReturnType<typeof workspaceOf>;
const again = (m: Page): Page => { const ws = saved(m); return singleCrystalPage(m.loaded, ws.dataset, { restore: ws }); };
const fc = (m: Page) => pageView(m).comparison.rows.map((r) => r.fcSq);
const value = (m: Page, id: string) => m.params.find((p) => p.id === id)?.value;
const close = (a: readonly number[], b: readonly number[]): void => { expect(a.length).toBe(b.length); a.forEach((x, i) => expect(Math.abs(x - b[i]!)).toBeLessThanOrEqual(1e-9 * Math.abs(b[i]!) + 1e-12)); };
const isSatellite = (r: { readonly l: number }) => !Number.isInteger(r.l);
const client = new ComputeClient();
const LINE = "The magnetic model is not used with X-rays: it is kept as it is, left out of the calculation, and used again when the page is on neutrons.";

/** The page as it is, with the model taken off by hand: what the numbers on X-rays must be. */
const without = (m: Page): Page => withMagneticModel(m, null);
const held = (m: Page): Page => withFixed(m, [{ id: "scale", fixed: true }]);
const settings: readonly (readonly [string, (m: Page) => Page])[] = [
  ["a free scale", (m) => m],
  ["a held scale", held],
  ["merged", (m) => withMerged(m, true)],
  ["WGHT", (m) => withWeighting(m, { a: 0.05, b: 0.1 })],
  ["an inversion twin", (m) => withTwinLaws(m, [INVERSION_TWIN])],
  ["the filter at 3σ", (m) => withOutlierFilter(m, { on: true, cutoffSigma: 3 })],
  ["omissions", (m) => withOmitted(m, [{ h: 0, k: 0, l: 1.5 }, { h: 1, k: 0, l: 0 }])],
];

describe.each([["satellites in the leading batch", LED], ["one batch", ONE]] as const)("a magnetic model on X-rays: %s", (_, data) => {
  it.each(settings)("%s: every number is that of the page without it, by hand and by file", (_name, set) => {
    const start = set(page(data));
    const file: SingleCrystalDataset = { ...data, id: "x", radiation: XRAY };
    for (const to of [xray, (m: Page) => withDataset(m, file, "full")]) {
      const [m, bare] = [to(start), to(without(start))];
      expect(m.magnetic).toBe(start.magnetic);
      expect(m.params.filter((p) => moments.has(p.id))).toEqual(start.params.filter((p) => moments.has(p.id)));
      close(fc(m), fc(bare));
      const [a, b] = [pageView(m), pageView(bare)];
      expect(a.comparison.agreement).toEqual(b.comparison.agreement);
      expect(a.merge.statistics).toEqual(b.merge.statistics);
      expect([a.satellitesLeftOut, a.excluded, a.omittedCount, a.activeDataset.reflections.length]).toEqual([b.satellitesLeftOut, b.excluded, b.omittedCount, b.activeDataset.reflections.length]);
      expect(a.obsCalc).toEqual(b.obsCalc);
      expect(a.obsCalc.some((r) => r.kind === "magnetic" || isSatellite(r))).toBe(false);
      // The report, the validation, the suggested weights, the CIF's note; what the Copilot reads.
      const explored = { magnetic: start.magnetic! } as unknown as NonNullable<Parameters<typeof reportInputOf>[1]>["explored"];
      expect(reportInputOf(m, { explored: explored ?? null })).toEqual(reportInputOf(bare));
      expect(pageValidationOf(m)).toEqual(pageValidationOf(bare));
      expect(suggestedWeighting(m)).toEqual(suggestedWeighting(bare));
      expect(magneticCifNote(m)).toBeNull();
      expect(satelliteBatchScales(m)).toEqual([]);
      // But for what the magnetic page's own moment fit would take, which keeps the satellites' omissions.
      const read = (x: Page) => JSON.stringify({ ...liveStateOf(x, { busy: false }), satellitesMomentFit: 0 });
      expect(read(m)).toBe(read(bare));
      expect([magneticModelIdleText(m), magneticModelIdleText(bare), magneticModelIdleText(start)]).toEqual([LINE, null, null]);
    }
  });

  it.each(settings)("%s: back on neutrons it is as it was, also saved and opened on X-rays", (_name, set) => {
    const start = set(page(data));
    const free = !start.params.find((p) => p.id === "scale")!.fixed;
    // A free scale is worked out afresh: against the page that has been given its best value the same way.
    const first = free ? neutron(xray(start)) : start;
    for (const m of [neutron(xray(first)), neutron(again(xray(first))), neutron(withRadiation(xray(first), { wavelength: 0.7 }))]) {
      expect(m.params.map(({ id, fixed }) => ({ id, fixed }))).toEqual(start.params.map(({ id, fixed }) => ({ id, fixed })));
      close(m.params.map((p) => p.value), first.params.map((p) => p.value));
      expect(m.omitted).toEqual(start.omitted);
      close(fc(m), fc(first));
      expect(pageView(m).comparison.agreement.r1).toBeCloseTo(pageView(first).comparison.agreement.r1, 12);
      expect(satelliteBatchScales(m).map((b) => b.line)).toEqual(satelliteBatchScales(start).map((b) => b.line));
      expect(pageView(m).comparison.rows.some(isSatellite)).toBe(true);
    }
    expect(Math.abs(value(first, "scale")! - 7)).toBeLessThan(0.1);
  });

  it("by file and back: the rows, the batches and the intensities return; the omissions named the other file", () => {
    for (const set of [settings[0]![1], settings[1]![1]]) {
      const start = set(page(data));
      const m = withDataset(withDataset(start, { ...data, id: "x", radiation: XRAY }, "full"), { ...data, id: "n" }, "full");
      expect(m.params.map(({ id, fixed }) => ({ id, fixed }))).toEqual(start.params.map(({ id, fixed }) => ({ id, fixed })));
      expect(value(m, "bscale_2") ?? 3).toBeCloseTo(3, 12);
      expect(Math.abs(value(m, "scale")! - 7)).toBeLessThan(0.1);
      expect(pageView(m).comparison.agreement.r1).toBeLessThan(0.02);
    }
  });

  it("fits on X-rays leave the moments' rows alone, bit for bit, and take no part of them", async () => {
    const start = xray(withFixed(page(data), [{ id: "O1_x", fixed: false }]));
    const rows = JSON.stringify(start.params.filter((p) => moments.has(p.id)));
    const fits = [withFit(start, await singleCrystalFit(client, start)), withFit(start, await singleCrystalFit(client, start, true)), withThorough(start, await singleCrystalThorough(client, start))];
    for (const m of [...fits, withReset(start)]) {
      expect(JSON.stringify(m.params.filter((p) => moments.has(p.id)))).toBe(rows);
      expect(m.magnetic).toBe(start.magnetic);
      expect(m.params.map((p) => p.id)).toEqual(start.params.map((p) => p.id));
    }
    const bare = xray(without(withFixed(page(data), [{ id: "O1_x", fixed: false }])));
    expect(fits[0]!.result!.agreement).toEqual((await singleCrystalFit(client, bare)).result.agreement);
    expect((await singleCrystalProbe(client, start, {})).agreement).toEqual((await singleCrystalProbe(client, bare, {})).agreement);
    expect(Object.keys(fits[0]!.result!.parameters).some((id) => moments.has(id))).toBe(false);
    // The fit is of the page as it is saved and opened.
    expect(again(fits[0]!).result?.agreement).toEqual(fits[0]!.result!.agreement);
    expect(reopenedWorkspace([structure], saved(fits[0]!)).note).toBeNull();
  }, T);
});

describe("on X-rays with a magnetic model", () => {
  it("a held scale is the leading batch's: 7 with the satellites' batch, 21 without it, 7 again", () => {
    const m = xray(held(page()));
    expect([value(m, "scale"), value(m, "bscale_1"), value(m, "bscale_2")]).toEqual([21, 1 / 3, undefined]);
    expect(value(neutron(m), "scale")).toBeCloseTo(7, 12);
  });

  it("the omissions edited there leave those of the satellites, not shown there", () => {
    const start = withOmitted(page(), [{ h: 0, k: 0, l: 1.5 }, { h: 1, k: 0, l: 0 }]);
    const m = xray(start);
    expect(liveStateOf(m, { busy: false }).omitted).toEqual([{ h: 1, k: 0, l: 0 }]);
    expect(neutron(withOmitted(m, [{ h: 2, k: 0, l: 0 }])).omitted).toEqual([{ h: 2, k: 0, l: 0 }, { h: 0, k: 0, l: 1.5 }]);
    expect(withMagneticModel(m, null).omitted).toEqual([{ h: 1, k: 0, l: 0 }]);
  });

  it("a model applied there changes nothing until the page is on neutrons: then its satellites' batch starts held", () => {
    const before = xray(singleCrystalPage(structure, LED));
    const m = withModel(before);
    expect(fc(m)).toEqual(fc(before));
    expect(m.params.slice(0, before.params.length)).toEqual(before.params);
    const on = neutron(m);
    expect(on.params.find((p) => p.id === "bscale_2")).toMatchObject({ fixed: true });
    expect(satelliteBatchScales(on)).toHaveLength(1);
    expect(satelliteBatchScales(on)[0]!.ratio).toBeCloseTo(1, 12);
    // As a model applied on neutrons.
    const there = neutron(xray(withModel(singleCrystalPage(structure, LED))));
    expect(on.params.map(({ id, fixed }) => ({ id, fixed }))).toEqual(there.params.map(({ id, fixed }) => ({ id, fixed })));
  });

  it("another file there with other batches: each batch keeps its scale back on neutrons, and in a project", () => {
    const x = (data: SingleCrystalDataset, id: string): SingleCrystalDataset => ({ ...data, id, radiation: XRAY });
    const both = measured([...nuclear(1), ...nuclear(2), ...satellites(3)], VALUES);
    // From satellites in batch 1 to nuclear reflections in it: the scale its held row had does not count any more.
    const m = held(withDataset(xray(page()), x(both, "x1"), "full"));
    const on = neutron(m);
    expect([value(on, "scale"), value(on, "bscale_2")]).toEqual([value(m, "scale"), value(m, "bscale_2")]);
    // From nuclear reflections in batch 1 to satellites in it: batch 2 leads, at the overall scale, also when opened.
    const led = held(withDataset(xray(page(both)), x(LED, "x2"), "full"));
    expect(again(led).params).toEqual(led.params);
  });

  it("a moment fit there runs on the same reflections as with the model in use", async () => {
    const m = page(ONE);
    const h = handoff(build, Object.fromEntries(build.params.map((p, i) => [p.id, i === 0 ? 1 : 0])), null);
    const data: number[] = [];
    const spy = { ...client, refineMagneticSingleCrystalMultiStart: (p: { dataset: SingleCrystalDataset }) => { data.push(p.dataset.reflections.length); return Promise.reject(new Error("stop")); } } as unknown as ComputeClient;
    for (const x of [m, xray(m)]) await expect(momentFit(spy, x, h.magnetic!, h.params, h.bindings)).rejects.toThrow("stop");
    expect(data).toEqual([ONE.reflections.length, ONE.reflections.length]);
  });

  it("the Copilot's get_state has no magnetic model and no satellite in its numbers", async () => {
    const state = async (m: Page) => { const { port } = singleCrystalPort(structure, LED); const { ex } = executor(fakeHost({ ...port, state: () => liveStateOf(m, { busy: false }) } as typeof port).host, "auto"); return (await ex.run("get_state", {})).text; };
    expect(await state(xray(page()))).toBe(await state(xray(without(page()))));
    expect(await state(page())).toContain('"magneticModel":true');
  });

  it("an older project saved on X-rays with the model used there: its fit is not shown, its values are kept", async () => {
    // As main left it: the satellites fitted on X-rays, batch 1 leading, a result of the magnetic calculation.
    const start = held(page());
    const fit = withFit(start, await singleCrystalFit(client, start));
    const ws = { ...saved(fit), probe: "xray" as const };
    const opened = reopenedWorkspace([structure], ws);
    expect(opened.note).toBe("The fit saved in this project is not shown: its R factors are not those of its parameters without the magnetic model, which is not used with X-rays now. The model is kept and the parameter values are as saved: refine again. The file is not changed until you save it.");
    const m = singleCrystalPage(structure, LED, { restore: ws });
    expect(m.result).toBeNull();
    // Batch 2 leads without the satellites, at its own scale; back on neutrons as it was saved.
    expect(value(m, "scale")).toBeCloseTo(value(fit, "scale")! * value(fit, "bscale_2")!, 9);
    const back = neutron(m);
    close(back.params.map((p) => p.value), fit.params.map((p) => p.value));
    // Saved now and opened: the same.
    expect(again(m).params).toEqual(m.params);
  }, T);
});
