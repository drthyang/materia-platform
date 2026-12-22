/**
 * A value changed after a fit has no error bar until the next fit (owner,
 * 2026-12-21): its esd goes, and so do those of the rows tied to it, through
 * chains and combinations, and of what is computed from it; rows that did not
 * change keep theirs. Set back to exactly its fitted value, it has it again.
 * On the powder, single-crystal and PDF pages, in the panel's esds, the Agent,
 * the report and the CIF. Invented crystals; the esds are given by hand.
 */
import { describe, expect, it } from "vitest";
import type { StructureModel } from "@/core/crystal/types";
import type { RefinementParameter, RefinementResult } from "@/core/refinement/types";
import { parseSymmetryOperation } from "@/core/crystal/symmetry";
import { structureToCif } from "@/core/export/cif";
import { editedSinceFit, esdParts, esdsForDerived, shownEsds, vectorEsd } from "@/core/refinement/constraints";
import { ComputeClient } from "@/workers/computeClient";
import { executor, fakeHost, pdfPort, singleCrystalPort } from "@/testSupport/agentHeadless";
import { withEsds } from "@/app/reportInputs";
import { emptyPage, refinedPhasesOf, withParameter as powderEdit, withParameterTies as powderTies, withPattern, withStructure } from "@/app/powderPage";
import { liveStateOf, pageView, reportInputOf, singleCrystalFit, singleCrystalPage, withFit, withParameter as scEdit, withParameterTies as scTies, workspaceOf, type SingleCrystalPageModel } from "@/app/singleCrystalPage";
import { pdfPage, withParameter as pdfEdit } from "@/app/pdfPage";
import { gata4se8PdfExample } from "@/examples/gata4se8Pdf";
import type { SingleCrystalWorkspace } from "@/core/project/types";

const T = 60_000;
/** A fit's result as the engine gives it: the values it ended at, the esds of what it refined. */
const fitOf = (params: readonly RefinementParameter[], esd: Readonly<Record<string, number>>): RefinementResult => ({
  status: "converged", iterations: 3, parameters: Object.fromEntries(params.map((p) => [p.id, p.value])), esd: { ...esd },
  agreement: { rFactor: 0.05, rWeighted: 0.06, rExpected: 0.05, goodnessOfFit: 1.2 }, history: [],
} as unknown as RefinementResult);
const row = (params: readonly RefinementParameter[], id: string): RefinementParameter => params.find((p) => p.id === id)!;

describe("the rule, on rows alone", () => {
  // a free, b = a (tied), c = b (a chain), d free, e = a + d (a combination), f free and untouched.
  const rows: RefinementParameter[] = [
    { id: "a", label: "a", kind: "bIso", value: 1, initialValue: 1, fixed: false },
    { id: "b", label: "b", kind: "bIso", value: 1, initialValue: 1, fixed: true, expression: "= a" },
    { id: "c", label: "c", kind: "bIso", value: 1, initialValue: 1, fixed: true, expression: "= b" },
    { id: "d", label: "d", kind: "occupancy", value: 0.3, initialValue: 0.3, fixed: false },
    { id: "e", label: "e", kind: "occupancy", value: 1.3, initialValue: 1.3, fixed: true, expression: "= sum(a, d)" },
    { id: "f", label: "f", kind: "bIso", value: 2, initialValue: 2, fixed: false },
  ];
  const fit = { ...fitOf(rows, { a: 0.1, d: 0.02, f: 0.3 }), combinationEsd: { e: 0.11 } };

  it("no edit: every esd as the fit gives it", () => {
    expect(editedSinceFit(rows, fit).size).toBe(0);
    expect(shownEsds(rows, fit)).toEqual({ a: 0.1, b: 0.1, c: 0.1, d: 0.02, e: 0.11, f: 0.3 });
  });

  it("a edited: a, its tied row b, the chain's c and the combination e lose theirs; d and f keep", () => {
    const edited = rows.map((p) => (p.id === "a" ? { ...p, value: 2.5 } : p));
    expect([...editedSinceFit(edited, fit)].sort()).toEqual(["a", "b", "c", "e"]);
    expect(shownEsds(edited, fit)).toEqual({ d: 0.02, f: 0.3 });
    // Back to exactly its fitted value: all of them again.
    expect(shownEsds(rows.map((p) => ({ ...p })), fit)).toEqual({ a: 0.1, b: 0.1, c: 0.1, d: 0.02, e: 0.11, f: 0.3 });
  });

  it("what is computed from an edited row has none, not the esd of the others", () => {
    // A coordinate that a and f both move: with a edited it has no esd, not f's alone.
    const moves = (esd: Record<string, number>) => vectorEsd(1, [{ axis: [1], parts: esdParts(rows, esd)("a") }, { axis: [1], parts: esdParts(rows, esd)("f") }])[0]!;
    expect(moves(esdsForDerived(rows, fit))).toBeCloseTo(Math.hypot(0.1, 0.3), 12);
    const edited = rows.map((p) => (p.id === "a" ? { ...p, value: 2.5 } : p));
    // NaN: none (0 would read as held, not refined).
    expect(moves(esdsForDerived(edited, fit))).toBeNaN();
  });
});

describe("the powder page", () => {
  const crystal: StructureModel = {
    id: "one", name: "one", cell: { a: 4.4, b: 4.4, c: 4.4, alpha: 90, beta: 90, gamma: 90 },
    spaceGroup: { hermannMauguin: "P -1", operations: ["x,y,z", "-x,-y,-z"].map((o) => parseSymmetryOperation(o)) },
    sites: [
      { label: "Mn1", element: "Mn", position: [0, 0, 0], occupancy: 1, adp: { kind: "isotropic", bIso: 0.5 } },
      { label: "O1", element: "O", position: [0.2, 0.3, 0.4], occupancy: 1, adp: { kind: "isotropic", bIso: 0.8 } },
      { label: "O2", element: "O", position: [0.7, 0.1, 0.6], occupancy: 1, adp: { kind: "isotropic", bIso: 0.6 } },
    ],
  };
  const pattern = { id: "d", name: "d", xUnit: "twoTheta", radiation: { kind: "neutron", wavelength: 1.5 }, points: Array.from({ length: 200 }, (_, i) => ({ x: 20 + 0.4 * i, yObs: 100, sigma: 10 })) } as never;
  const loaded = powderTies(withPattern(withStructure(emptyPage(), crystal), pattern, { name: "d", text: "" }).session, { equal: ["B_Mn1", "B_O1"] });
  // The fit refined Mn's and O2's B.
  const tied = { ...loaded, powderParams: loaded.powderParams.map((p) => (p.id === "B_Mn1" || p.id === "B_O2" ? { ...p, fixed: false } : p)) };
  const fit = fitOf(tied.powderParams, { B_Mn1: 0.03, B_O2: 0.05 });

  it("Mn's B edited: no esd for it or O1's tied to it, in the panel and the CIF; O2's kept", () => {
    const edited = powderEdit(tied, "B_Mn1", { value: 2.5 });
    expect(shownEsds(edited.powderParams, fit)).toEqual({ B_O2: 0.05 });
    const cif = structureToCif(refinedPhasesOf(edited)[0]!, { params: withEsds(edited.powderParams, fit), bindings: edited.powderBindings });
    const uiso = (label: string): string => new RegExp(`^\\s*${label}\\s.*$`, "m").exec(cif)![0]!;
    expect(uiso("Mn1")).not.toMatch(/\(/);
    expect(uiso("O1")).not.toMatch(/\(/);
    expect(uiso("O2")).toMatch(/\(\d+\)/);
    // Set back: the esds are back.
    expect(shownEsds(powderEdit(edited, "B_Mn1", { value: 0.5 }).powderParams, fit)).toEqual({ B_Mn1: 0.03, B_O1: 0.03, B_O2: 0.05 });
  });
});

describe("the single-crystal page", () => {
  const structure: StructureModel = {
    id: "s", name: "s", cell: { a: 4, b: 5, c: 6, alpha: 90, beta: 90, gamma: 90 },
    spaceGroup: { hermannMauguin: "P 1", operations: [parseSymmetryOperation("x,y,z")] },
    sites: [
      { label: "Mn1", element: "Mn", position: [0, 0, 0], occupancy: 1, adp: { kind: "isotropic", bIso: 0.5 } },
      { label: "O1", element: "O", position: [0.3, 0.2, 0.4], occupancy: 1, adp: { kind: "isotropic", bIso: 0.8 } },
      { label: "O2", element: "O", position: [0.6, 0.7, 0.1], occupancy: 1, adp: { kind: "isotropic", bIso: 0.7 } },
    ],
  };
  const data = (() => {
    const out = [];
    for (let h = -3; h <= 3; h++) for (let k = -3; k <= 3; k++) for (let l = -3; l <= 3; l++) if ((h || k || l) && Math.hypot(h / 4, k / 5, l / 6) < 0.8) out.push({ h, k, l, iObs: 50 + 30 * Math.cos(h + 2 * k + 3 * l) ** 2, sigma: 2 });
    return { id: "d", name: "d", radiation: { kind: "neutron" as const, wavelength: 1.1 }, reflections: out };
  })();
  const client = new ComputeClient();
  let fitted: SingleCrystalPageModel;
  const ready = async (): Promise<SingleCrystalPageModel> => {
    if (fitted) return fitted;
    const start = scTies(singleCrystalPage(structure, data), { equal: ["B_O1", "B_O2"] });
    const free = { ...start, params: start.params.map((p) => ({ ...p, fixed: p.expression ? true : !(p.kind === "scale" || p.kind === "bIso" || (p.kind === "positionShift" && p.id.includes("O1"))) })) };
    fitted = withFit(free, await singleCrystalFit(client, free));
    return fitted;
  };
  const state = async (m: SingleCrystalPageModel, tool: string): Promise<Record<string, unknown>> => {
    const { port } = singleCrystalPort(structure, data);
    const { ex } = executor(fakeHost({ ...port, state: () => liveStateOf(m, { busy: false }) } as typeof port).host, "auto");
    return JSON.parse((await ex.run(tool, {})).text) as Record<string, unknown>;
  };
  const posId = (m: SingleCrystalPageModel): string => m.params.find((p) => p.kind === "positionShift" && p.id.includes("O1"))!.id;

  it("O1's B edited: it and O2's tied to it lose their esds in the Agent's rows and the report; Mn's keeps", async () => {
    const m = await ready();
    expect(Object.keys(shownEsds(m.params, m.result))).toEqual(expect.arrayContaining(["B_Mn1", "B_O1", "B_O2"]));
    const edited = scEdit(m, "B_O1", { value: 2.8 });
    const esds = shownEsds(edited.params, edited.result);
    expect([esds.B_Mn1 !== undefined, esds.B_O1, esds.B_O2]).toEqual([true, undefined, undefined]);
    const rows = (await state(edited, "get_state") as { parameterRows?: { id: string; esd?: number }[] }).parameterRows ?? [];
    expect(rows.find((r) => r.id === "B_Mn1")?.esd).toBeDefined();
    expect(rows.find((r) => r.id === "B_O1")?.esd).toBeUndefined();
    const report = JSON.stringify(reportInputOf(edited));
    expect(report).not.toMatch(/2\.8\d*\(\d+\)/);
  }, T);

  it("O1 moved by hand: its bonds lose their esds, the others keep theirs", async () => {
    const m = await ready();
    const id = posId(m);
    const before = reportInputOf(m) as unknown as { phases?: unknown };
    const moved = scEdit(m, id, { value: m.params.find((p) => p.id === id)!.value + 0.01 });
    const text = (x: unknown) => JSON.stringify(x);
    // In the report's bond table, a distance to O1 has no esd now; Mn1–O2 has the one it had.
    expect(text(reportInputOf(moved))).not.toEqual(text(before));
    const table = ((await state(moved, "structure_table")) as { phases?: { sites?: { label: string; x?: string; y?: string; z?: string }[] }[] }).phases?.[0]?.sites ?? [];
    const o1 = table.find((s) => s.label === "O1");
    // The row moved x: x has no esd; y and z, which it does not reach, keep theirs (#281 round 1).
    expect([o1?.x, o1?.y, o1?.z].map((c) => /\(/.test(c ?? ""))).toEqual([false, true, true]);
  }, T);

  it("Back: the step before the edit has its esds, the edited one none; a project saved edited is recognised", async () => {
    const m = await ready();
    const save = (x: SingleCrystalPageModel): SingleCrystalWorkspace => JSON.parse(JSON.stringify(workspaceOf(x, { modulated: { kText: ["0", "0", "0"], ionState: {}, moment: 1, seed: 1, restarts: 1 } }))) as SingleCrystalWorkspace;
    const [before, after] = [save(m), save(scEdit(m, "B_O1", { value: 2.8 }))];
    const reopen = (ws: SingleCrystalWorkspace) => singleCrystalPage(structure, ws.dataset, { restore: ws });
    expect(shownEsds(reopen(before).params, reopen(before).result).B_O1).toBeDefined();
    expect(shownEsds(reopen(after).params, reopen(after).result).B_O1).toBeUndefined();
    expect(pageView(reopen(after)).refinedStructure.sites.find((s) => s.label === "O1")!.adp).toMatchObject({ bIso: 2.8 });
  }, T);
});

describe("the PDF page", () => {
  const demo = gata4se8PdfExample();
  const page = pdfPage(demo.structure, demo.pattern, { preset: { values: demo.refinedParams, fitRange: { min: 1.5, max: 6 } } });
  const freeIds = ["pdfScale", "delta2", "cell_a"];
  const fit = fitOf(page.params, Object.fromEntries(freeIds.map((id, i) => [id, 0.01 * (i + 1)])));
  const m = { ...page, params: page.params.map((p) => (freeIds.includes(p.id) ? { ...p, fixed: false } : p)), result: fit };

  it("one value edited: its esd goes in the Agent's rows; the others keep", async () => {
    const edited = pdfEdit(m, freeIds[0]!, { value: row(m.params, freeIds[0]!).value * 1.5 });
    const esds = shownEsds(edited.params, edited.result);
    expect(esds[freeIds[0]!]).toBeUndefined();
    for (const id of freeIds.slice(1)) expect(esds[id]).toBe(fit.esd[id]);
    const { port } = pdfPort({ page: edited });
    const { ex } = executor(fakeHost(port).host, "auto");
    const rows = (JSON.parse((await ex.run("get_state", {})).text) as { parameterRows?: { id: string; esd?: number }[] }).parameterRows ?? [];
    expect(rows.map((x) => x.id)).toEqual(expect.arrayContaining(freeIds));
    expect(rows.find((x) => x.id === freeIds[0])!.esd).toBeUndefined();
    expect(rows.find((x) => x.id === freeIds[1])!.esd).toBeDefined();
  });
});
