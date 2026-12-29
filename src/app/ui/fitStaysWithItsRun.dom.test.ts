// @vitest-environment happy-dom
/**
 * A fit that is still running when the page takes other data, another
 * structure or another project does not land there: not its values, its
 * agreement, its curve or its History step. The page says so, and the Agent
 * reads why. An edit that leaves a finished fit on the page leaves a running
 * one too. The whole app; the solver's answer is held back and released.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { App } from "@/app/App";
import type { AgentHost } from "@/agent/executor";
import { parseSymmetryOperation } from "@/core/crystal/symmetry";
import type { StructureModel } from "@/core/crystal/types";
import { serializeProject } from "@/core/project/io";
import type { ProjectFile, Workspace } from "@/core/project/types";
import type { RefinementParameter, RefinementResult } from "@/core/refinement/types";
import { powderWorkspaceFrom, projectFileFor } from "@/app/projectIo";
import * as Powder from "@/app/powderPage";
import * as Crystal from "@/app/singleCrystalPage";
import * as Pdf from "@/app/pdfPage";
import { DEFAULT_INSTRUMENT } from "@/app/powderSession";
import { ComputeClient } from "@/workers/computeClient";

const agent = vi.hoisted(() => ({ host: null as unknown }));
vi.mock("@/agent/useAgent", async (original) => {
  const real = await original<typeof import("@/agent/useAgent")>();
  return { ...real, useAgent: (...args: Parameters<typeof real.useAgent>) => { agent.host = args[0]; return real.useAgent(...args); } };
});
const panel = vi.hoisted(() => ({ edit: null as unknown as (id: string, patch: Partial<RefinementParameter>) => void }));
vi.mock("@/app/ui/ParameterPanel", async (original) => {
  const real = await original<typeof import("@/app/ui/ParameterPanel")>();
  return { ...real, ParameterPanel: (props: Parameters<typeof real.ParameterPanel>[0]) => {
    if (props.shown !== false) panel.edit = props.onChange;
    return createElement(real.ParameterPanel, props);
  } };
});
/** The calculated curves handed to the plots. */
const plot = vi.hoisted(() => ({ drawn: [] as (readonly number[])[] }));
vi.mock("@/app/ui/WorkbenchPlot", async (original) => {
  const real = await original<typeof import("@/app/ui/WorkbenchPlot")>();
  return { ...real, WorkbenchPlot: (props: Parameters<typeof real.WorkbenchPlot>[0]) => { plot.drawn.push(props.curves.yCalc); return createElement(real.WorkbenchPlot, props); } };
});
vi.setConfig({ testTimeout: 60_000 });
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class { observe(): void {} unobserve(): void {} disconnect(): void {} } as unknown as typeof ResizeObserver;

type Page = "crystal" | "powder" | "pdf";
const PAGES: readonly Page[] = ["crystal", "powder", "pdf"];
const SAID = "A fit that was still running was not kept: the data or the model changed before it ended.";
const REASON = "the parameter set changed while it ran, so its result was dropped";

const site = (label: string, element: string, position: [number, number, number]): StructureModel["sites"][number] => ({ label, element, position, occupancy: 1, adp: { kind: "isotropic", bIso: 0.6 } });
const structure: StructureModel = {
  id: "s", name: "Invented", cell: { a: 5.2, b: 6.1, c: 7.3, alpha: 90, beta: 90, gamma: 90 },
  spaceGroup: { hermannMauguin: "P 1", operations: [parseSymmetryOperation("x,y,z")] },
  sites: [site("Mn1", "Mn", [0.11, 0.21, 0.32]), site("O1", "O", [0.33, 0.61, 0.42])],
};
const hkl = [-2, -1, 0, 1, 2].flatMap((h) => [-1, 0, 1, 2].flatMap((k) => [0, 1, 2].filter((l) => h || k || l).map((l) => ({ h, k, l, iObs: 50 + 6 * h + 4 * k + l, sigma: 2 }))));
const projects: Record<Page, Workspace> = {
  powder: (() => {
    const pattern = { id: "s-pattern", name: "old", xUnit: "twoTheta" as const, radiation: { kind: "neutron" as const, wavelength: 1.5 }, points: Array.from({ length: 300 }, (_, i) => ({ x: 20 + 0.2 * i, yObs: 100, sigma: 10 })) };
    return powderWorkspaceFrom(Powder.withPattern(Powder.withStructure(Powder.emptyPage(), structure), pattern, { name: "old", text: "" }).session, null, DEFAULT_INSTRUMENT, false, { fitRange: null, displayUnit: null, manualPeakD: [] });
  })(),
  crystal: Crystal.workspaceOf(Crystal.singleCrystalPage(structure, { id: "s-hkl", name: "old", radiation: { kind: "neutron", wavelength: 1.1 }, reflections: hkl }), { modulated: { kText: ["1/2", "0", "0"], ionState: {}, moment: 1, seed: 1, restarts: 1 } }),
  pdf: Pdf.workspaceOf(Pdf.pdfPage(structure, { id: "s-pdf", name: "old", scatteringType: "neutron", points: Array.from({ length: 200 }, (_, i) => ({ r: 1 + 0.05 * i, gObs: Math.sin(i / 7) })) })),
};
const rows = (n: number, f: (i: number) => string): string => `${Array.from({ length: n }, (_, i) => f(i)).join("\n")}\n`;
const reflectionsText = (scale: number): string => `${hkl.map((r) => [r.h, r.k, r.l].map((v) => String(v).padStart(4)).join("") + (scale * (300 - 11 * r.h + 5 * r.l)).toFixed(2).padStart(8) + "2.00".padStart(8)).join("\n")}\n   0   0   0    0.00    0.00\n`;
// The new files have as many points as the old ones, so an old curve would fit on them.
const newFiles: Record<Page, () => File> = {
  powder: () => new File([rows(300, (i) => `${(20 + 0.2 * i).toFixed(2)} ${(200 + 20 * Math.sin(i / 9)).toFixed(2)} 14.00`)], "new.xye"),
  crystal: () => new File([reflectionsText(1)], "new.hkl"),
  pdf: () => new File([rows(200, (i) => `${(1 + 0.05 * i).toFixed(2)} ${Math.cos(i / 5).toFixed(4)}`)], "new.gr"),
};
const CIF = `data_s
_cell_length_a 5.6
_cell_length_b 6.1
_cell_length_c 7.3
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
_symmetry_space_group_name_H-M 'P 1'
loop_
_symmetry_equiv_pos_as_xyz
x,y,z
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
_atom_site_B_iso_or_equiv
Mn1 Mn 0.11 0.21 0.32 0.6
O1 O 0.33 0.61 0.42 0.6
`;

/** The agreement a held fit answers with; no page has it by itself. */
const R = 0.4321;
const answer = (parameters: readonly RefinementParameter[]): RefinementResult => ({
  status: "converged", parameters: Object.fromEntries(parameters.map((p) => [p.id, p.fixed || p.expression ? p.value : p.value * 1.01 + 0.001])), esd: {}, agreement: { rFactor: R, rWeighted: R }, history: [],
});
const METHODS = {
  refine: { crystal: "refineSingleCrystalParallel", powder: "refinePowderParallel", pdf: "refinePdfParallel" },
  thorough: { crystal: "refineSingleCrystalMultiStart", powder: "refinePowderMultiStart", pdf: "refinePdfMultiStart" },
} as const;
type Run = keyof typeof METHODS;
type Live = (yCalc: number[], rWeighted: number) => void;

/** The solver's answer for this run, held until `release` (or `fail`); `live` is the page's per-cycle callback. */
function hold(page: Page, run: Run): { started: () => boolean; release: () => void; fail: (why: string) => void; live: () => Live } {
  let release!: () => void;
  let fail!: (why: string) => void;
  const gate = new Promise<void>((resolve, reject) => { release = resolve; fail = (why) => reject(new Error(why)); });
  let live: Live | undefined;
  let started = false;
  vi.spyOn(ComputeClient.prototype, METHODS[run][page] as "refinePowderParallel").mockImplementation((async (...args: unknown[]) => {
    started = true;
    live = args.find((a) => typeof a === "function") as Live | undefined;
    await gate;
    const final = answer((args[0] as { parameters: RefinementParameter[] }).parameters);
    return run === "refine" ? final : { final, parameters: [], restartsRun: 2, bestStartIndex: 0, improved: false, costByStart: [1, 1, 1], degeneracies: [] };
  }) as never);
  // The Prefit's cell stage has nothing to give here.
  vi.spyOn(ComputeClient.prototype, "leBailPrefit").mockResolvedValue({ refined: false, cellValues: {}, stages: [] } as never);
  return { started: () => started, release, fail, live: () => live! };
}

const newFile = { ...newFiles };
let root: Root | null = null;
afterEach(async () => { Object.assign(newFile, newFiles); await act(async () => root?.unmount()); root = null; document.body.innerHTML = ""; vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const shown = (e: HTMLElement | null): boolean => e === null || (e.style.display !== "none" && shown(e.parentElement));
const pause = (ms = 60): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, ms)); });

async function app() {
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("no network"))));
  vi.stubGlobal("Worker", undefined);
  const said: string[] = [];
  vi.spyOn(console, "info").mockImplementation((t: unknown) => { said.push(String(t)); });
  const saved: Blob[] = [];
  vi.spyOn(URL, "createObjectURL").mockImplementation((b) => { saved.push(b as Blob); return "blob:x"; });
  const host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(createElement(App)));
  const put = async (accept: RegExp, file: File, says = /Loaded|Opened project|Replaced the structure/): Promise<void> => {
    const input = [...host.querySelectorAll<HTMLInputElement>("input[type=file]")].find((i) => accept.test(i.accept) && shown(i.parentElement))!;
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    said.length = 0;
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    for (let i = 0; i < 300 && !said.some((t) => says.test(t)); i++) await pause(20);
    expect(said.join("\n")).toMatch(says);
    await pause();
  };
  const buttons = (): HTMLButtonElement[] => [...host.querySelectorAll<HTMLButtonElement>("button")].filter((b) => shown(b));
  const save = async (): Promise<ProjectFile> => {
    saved.length = 0;
    await act(async () => buttons().find((b) => /save project/i.test(`${b.title} ${b.getAttribute("aria-label") ?? ""}`))!.click());
    return JSON.parse(await saved[0]!.text()) as ProjectFile;
  };
  return {
    save, said, put,
    /** Add CIF: a second phase. */
    addCif: async () => {
      const add = [...host.querySelectorAll<HTMLInputElement>("input[type=file]")].find((i) => /\.mcif/.test(i.accept) && shown(i.parentElement) && /Add CIF/.test(i.parentElement!.textContent ?? ""))!;
      Object.defineProperty(add, "files", { value: [new File([CIF.replace("data_s", "data_t")], "second.cif")], configurable: true });
      await act(async () => { add.dispatchEvent(new Event("change", { bubbles: true })); });
      await pause(200);
    },
    open: (page: Page, title = "old") => put(/json/, new File([serializeProject(projectFileFor({ structures: [structure], workspace: projects[page], title }))], `${title}.materia.json`)),
    load: (page: Page) => put(/[.]dat/, newFile[page]()),
    cif: () => put(/\.mcif/, new File([CIF], "other.cif")),
    partner: (scale: number) => put(/[.]dat/, new File([reflectionsText(scale)], "p_mag.hkl"), /Loaded magnetic/),
    click: async (text: RegExp): Promise<void> => {
      const b = buttons().find((x) => !x.disabled && (text.test(x.textContent!.trim()) || text.test(x.title)));
      expect(b, String(text)).toBeDefined();
      await act(async () => b!.click());
      await pause();
    },
    port: () => (agent.host as AgentHost).port()! as unknown as Record<string, (...a: unknown[]) => unknown>,
    /** The page's text, without the notice bar. */
    text: () => [...host.querySelectorAll<HTMLElement>("main, .wb-main")].filter((m) => shown(m)).map((m) => m.textContent).join("\n"),
    notice: () => [...host.querySelectorAll("[role=alert]")].map((a) => a.textContent ?? "").join("\n"),
    busy: () => buttons().some((b) => /Refining/.test(b.textContent ?? "")),
  };
}
type Opened = Awaited<ReturnType<typeof app>>;

/** Start a run as the Agent does (the button's own function), and wait until the solver holds it. */
async function start(a: Opened, run: Run, held: ReturnType<typeof hold>): Promise<() => Promise<unknown>> {
  let done: Promise<unknown>;
  await act(async () => { done = a.port()[run]!() as Promise<unknown>; await new Promise((r) => setTimeout(r, 60)); });
  expect(held.started()).toBe(true);
  return async () => { let why: unknown; await act(async () => { why = await done; }); await pause(); return why; };
}
const labels = (f: ProjectFile): string[] => (f.history?.steps ?? []).map((s) => s.label);
const RUN_STEP = /^(Refine|Prefit|Escape minimum)/;

/** Nothing of the old run on the page: what is saved is what was there before it ended. */
async function expectNothingLanded(a: Opened, before: ProjectFile): Promise<void> {
  const notice = a.notice(); // read first: saving clears the bar
  const after = await a.save();
  expect(after.workspace.refinement.lastResult).toBeUndefined();
  expect(notice).toContain(SAID);
  expect(after.workspace).toEqual(before.workspace);
  expect(labels(after).filter((l) => RUN_STEP.test(l))).toEqual([]);
  expect(a.busy()).toBe(false);
  expect(a.text()).not.toContain("43.21");
}

function changeRange(a: Opened, page: Page): void {
  if (page === "crystal") a.port().setOmitted!([{ h: 1, k: 0, l: 0 }]);
  else a.port().setFitRange!(page === "pdf" ? { min: 2, max: 8 } : { min: 30, max: 60 });
}

it("shows the wavelength used on the crystal page after Enter or blur", async () => {
  const a = await app();
  await a.open("crystal");
  const box = () => document.querySelector<HTMLInputElement>('label[title^="Check the wavelength"] input')!;
  for (const [typed, used] of [["5", "1.1"], ["0.1", "1.1"], ["0.71073", "0.71073"], ["", "0.71073"]] as const) {
    const input = box();
    input.focus();
    input.value = typed;
    await act(async () => {
      if (typed === "5") input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      else input.blur();
    });
    expect.soft(box().value, typed).toBe(used);
    const ws = (await a.save()).workspace;
    if (ws.technique !== "singleCrystal") throw new Error(ws.technique);
    expect(ws.wavelength ?? 1.1).toBe(Number(used));
  }
});

it("Back after loading powder data returns to the last hand edit", async () => {
  const a = await app();
  await a.open("powder");
  const scale = projects.powder.refinement.parameters.find((p) => p.kind === "scale")!;
  const value = scale.value + 0.25;
  await act(async () => panel.edit(scale.id, { value }));
  await a.load("powder");
  await a.click(/^Back one step/);
  const { workspace } = await a.save();
  expect(workspace.technique === "powder" && workspace.pattern.name).toBe("old");
  expect(workspace.refinement.parameters.find((p) => p.id === scale.id)!.value).toBe(value);
});

it.each([false, true])("CIF origin buttons leave with their notice (open another project: %s)", async (open) => {
  const a = await app();
  const ambiguous = CIF.replace("'P 1'\nloop_\n_symmetry_equiv_pos_as_xyz\nx,y,z", "'F d -3 m'");
  await a.put(/\.mcif/, new File([ambiguous], "origin.cif"), /CIF parse failed/);
  expect(a.notice()).toContain("Use F d -3 m:1");
  if (open) await a.open("powder");
  await a.put(/[.]dat/, new File(["bad"], "bad.xye"), /Data load failed/);
  expect(a.notice()).toContain("Data load failed");
  expect(a.notice()).not.toContain("Use F d -3 m:");
});

describe.each(PAGES)("after a real fit on the %s page", (page) => {
  it("saves and reopens the fit, clears it after edits, and brings it back with its rows and window", async () => {
    const a = await app();
    await a.open(page);
    if (page === "powder") await act(async () => { a.port().setFitRange!({ min: 25, max: 75 }); });
    await act(async () => { expect(await a.port().refine!()).toBeNull(); });
    await pause();
    const fitted = await a.save();
    const { parameters, lastResult } = fitted.workspace.refinement;
    expect(lastResult).toBeDefined();
    const free = parameters.find((p) => !p.fixed && !p.expression && p.value !== p.initialValue)!;
    const held = parameters.find((p) => p.fixed && !p.expression)!;
    const reopen = (file: ProjectFile) => a.put(/json/, new File([serializeProject(file)], "saved.materia.json"));
    if (page === "powder") {
      const partial = structuredClone(fitted);
      Reflect.deleteProperty(partial.workspace.refinement.lastResult!.parameters, free.id);
      await reopen(partial);
      await a.click(/^Validation$/);
      expect(a.text()).toContain("Edited since the last refinement: esds stale");
    }
    await reopen(fitted);
    if (page === "powder") await act(async () => { a.port().setFitRange!({ min: 25, max: 75 }); });
    for (const patch of [{ value: held.value }, { fixed: false }, { fixed: true }, { min: held.value - 1, label: "renamed" }]) {
      await act(async () => panel.edit(held.id, patch));
      expect((await a.save()).workspace.refinement.lastResult).toEqual(lastResult);
    }
    // Older projects could retain the result beside an edited held value.
    const stale = structuredClone(fitted);
    Object.assign(stale.workspace.refinement.parameters.find((p) => p.id === held.id)!, { value: held.value + 0.01 });
    await reopen(stale);
    const restored = (await a.save()).workspace.refinement;
    expect(restored.parameters.find((p) => p.id === held.id)!.value).toBe(held.value + 0.01);
    expect(restored.lastResult).toBeUndefined();
    const changes: Record<string, () => void> = {
      range: () => changeRange(a, page),
      value: () => panel.edit(free.id, { value: free.value + 0.01 }),
      held: () => panel.edit(held.id, { value: held.value + 0.01 }),
      reset: () => a.port().reset!([free.id]),
      ...(page === "crystal" ? {
        resolution: () => a.port().setResolution!({ dMin: 1.1 }),
        filter: () => a.port().setOutlierFilter!({ on: true }),
      } : {}),
      ...(page === "pdf" ? {} : { tie: () => a.port().setParameterTies!({ equal: ["B_Mn1", "B_O1"] }) }),
    };
    for (const [name, edit] of Object.entries(changes)) {
      await reopen(fitted);
      await act(async () => { edit(); });
      if (page === "powder" && name === "value") {
        await a.click(/^Validation$/);
        expect(a.text()).toContain("Model changed since its last refinement");
      }
      const edited = await a.save();
      expect.soft(edited.workspace.refinement.lastResult === undefined, name).toBe(true);
      await a.click(/^Back one step/);
      expect((await a.save()).workspace).toEqual(fitted.workspace);
      await reopen(edited);
      expect.soft((await a.save()).workspace.refinement.lastResult === undefined, name).toBe(true);
    }
  });
});

it.each([
  { min: 20, max: 20 + 0.2 * 299, whole: true },
  { min: 25, max: 75, whole: false },
])("a powder range handle dragged back to $min keeps the running fit", async ({ min, max, whole }) => {
  const held = hold("powder", "refine");
  const a = await app();
  await a.open("powder");
  const range = { min, max };
  if (!whole) await act(async () => { a.port().setFitRange!(range); });
  const end = await start(a, "refine", held);
  const drag = a.port().setFitRange!;
  await act(async () => { drag({ min: 30, max }); });
  expect(a.port().state!()).toMatchObject({ fitRange: { min: 30, max } });
  await act(async () => { drag(range); });
  expect(a.port().state!()).toMatchObject({ fitRange: whole ? null : range });
  held.release();
  expect(await end()).toBeNull();
  expect((await a.save()).workspace.refinement.lastResult?.agreement.rFactor).toBe(R);
});

describe.each(PAGES)("a fit still running on the %s page", (page) => {
  it.each(["refine", "thorough"] as const)("%s: does not land on a new file", async (run) => {
    const held = hold(page, run);
    const a = await app();
    await a.open(page);
    const end = await start(a, run, held);
    await a.load(page);
    const before = await a.save();
    held.release();
    const why = await end();
    await expectNothingLanded(a, before);
    expect(why).toBe(REASON);
  });

  it("does not land on another structure", async () => {
    const held = hold(page, "refine");
    const a = await app();
    await a.open(page);
    const end = await start(a, "refine", held);
    await a.cif();
    const before = await a.save();
    held.release();
    const why = await end();
    await expectNothingLanded(a, before);
    expect(why).toBe(REASON);
  });

  it("does not land on another project, nor leave a step in its history", async () => {
    const held = hold(page, "refine");
    const a = await app();
    await a.open(page);
    const end = await start(a, "refine", held);
    await a.open(page, "second");
    const before = await a.save();
    // An edit of the second project that no step holds yet (saving would record it): the old run must not record it as its own.
    const rows = before.workspace.refinement.parameters;
    await act(async () => a.port().setFixed!([{ id: rows.find((p) => !p.expression && !p.fixed)!.id, fixed: true }]));
    held.release();
    const why = await end();
    const notice = a.notice();
    const after = await a.save();
    expect(labels(after).filter((l) => RUN_STEP.test(l))).toEqual([]);
    expect(after.workspace.refinement.lastResult).toBeUndefined();
    expect(after.workspace.refinement.parameters.map((p) => p.value)).toEqual(rows.map((p) => p.value));
    expect(notice).toContain(SAID);
    expect(why).toBe(REASON);
  });

  it("does not land on the step gone back to", async () => {
    const held = hold(page, "refine");
    const a = await app();
    await a.open(page);
    const id = (await a.save()).workspace.refinement.parameters.find((p) => !p.expression && !p.fixed)!.id;
    await act(async () => a.port().setFixed!([{ id, fixed: true }]));
    await pause();
    const end = await start(a, "refine", held);
    await a.click(/^Back one step/);
    const before = await a.save();
    held.release();
    const why = await end();
    await expectNothingLanded(a, before);
    expect(why).toBe(REASON);
  });

  it.each([
    ["refine", "range"], ["refine", "value"], ["thorough", "value"],
    ["refine", "tie"], ["thorough", "release"],
  ] as const)("drops %s after a change of %s", async (run, edit) => {
    const held = hold(page, run);
    const a = await app();
    await a.open(page);
    const rows = projects[page].refinement.parameters;
    const free = rows.find((p) => !p.fixed && !p.expression)!;
    const [leader, follower] = rows.filter((p) => p.kind === "bIso");
    const tie = () => {
      if (page === "pdf") panel.edit(follower!.id, { expression: `= ${leader!.id}` });
      else a.port().setParameterTies!({ equal: [leader!.id, follower!.id] });
    };
    if (edit === "release") await act(async () => tie());
    const end = await start(a, run, held);
    await act(async () => {
      if (edit === "range") changeRange(a, page);
      else if (edit === "value") panel.edit(free.id, { value: free.value + 0.01 });
      else if (edit === "tie") tie();
      else if (page === "pdf") panel.edit(follower!.id, { expression: "" });
      else a.port().setParameterTies!({ release: [follower!.id] });
    });
    const before = await a.save();
    held.release();
    expect(await end()).toBe(REASON);
    await expectNothingLanded(a, before);
  });

  it.each(["refine", "thorough"] as const)("%s lands after the same range or omissions, row settings and a partner file", async (run) => {
    const held = hold(page, run);
    const a = await app();
    await a.open(page);
    await act(async () => changeRange(a, page));
    const end = await start(a, run, held);
    const row = projects[page].refinement.parameters.find((p) => p.fixed && !p.expression)!;
    const free = projects[page].refinement.parameters.find((p) => !p.fixed && !p.expression)!;
    const patch = { fixed: false, label: "renamed", min: row.value - 1 };
    await act(async () => panel.edit(row.id, patch));
    await act(async () => panel.edit(free.id, { fixed: true }));
    await act(async () => changeRange(a, page));
    if (page === "crystal") {
      await act(async () => { a.port().setOmitted!([{ h: 1, k: 0, l: 0, reason: "beam stop" }]); });
      await a.partner(1);
    }
    held.release();
    expect(await end()).toBeNull();
    expect(a.notice()).not.toContain(SAID);
    const after = await a.save();
    expect(after.workspace.refinement.lastResult?.agreement.rWeighted).toBe(R);
    const landed = after.workspace.refinement.parameters.find((p) => p.id === row.id);
    expect(landed).toMatchObject(patch);
    expect(after.workspace.refinement.parameters.find((p) => p.id === free.id)).toMatchObject({
      fixed: true, value: after.workspace.refinement.lastResult!.parameters[free.id],
    });
    if (page === "crystal") expect(after.workspace).toMatchObject({ omitted: [{ reason: "beam stop" }] });
    expect(labels(after).filter((l) => RUN_STEP.test(l))).toEqual([run === "refine" ? "Refine" : "Prefit"]);
  });

  it("a fit that fails after the new file leaves no word on its page", async () => {
    const held = hold(page, "thorough");
    const a = await app();
    await a.open(page);
    const end = await start(a, "thorough", held);
    await a.load(page);
    vi.spyOn(console, "error").mockImplementation(() => {});
    held.fail("no such luck");
    expect(await end()).toBe("failed: no such luck");
    expect(a.text()).not.toContain("no such luck");
    expect(a.busy()).toBe(false);
  });
});

describe("the curve of a running fit", () => {
  /** The running fit's curve jumps between two levels, as no page's own does. */
  const drawn = (): boolean => plot.drawn.some((y) => y[0] === 1e4 && y[1] === 2e4);
  it.each(["powder", "pdf"] as const)("is not drawn on the %s page's new data", async (page) => {
    const held = hold(page, "refine");
    const a = await app();
    await a.open(page);
    const end = await start(a, "refine", held);
    const n = page === "powder" ? 300 : 200;
    const cycle = async (): Promise<void> => { await act(async () => held.live()(Array.from({ length: n }, (_, i) => (i % 2 ? 2e4 : 1e4)), R)); await pause(80); };
    const plain = a.text();
    plot.drawn = [];
    await cycle();
    expect(a.text()).not.toBe(plain); // drawn on its own data
    expect(drawn()).toBe(true);
    await a.load(page);
    const fresh = a.text();
    plot.drawn = [];
    await cycle();
    expect(a.text()).toBe(fresh);
    expect(drawn()).toBe(false);
    held.release();
    await end();
    // The new file's own readout, not the old curve's, also while the old fit still ran.
    const readout = (text: string): string | undefined => text.match(/(?:wR|Rw)[^\d]{0,12}([\d.]+)\s*%/)?.[1];
    expect(readout(a.text())).toBeDefined();
    expect(readout(fresh)).toBe(readout(a.text()));
  });
});

describe("a change of the problem while the fit runs", () => {
  const changes: Record<string, { page: Page; change: (a: Opened) => unknown }> = {
    "the crystal page's limits": { page: "crystal", change: (a) => a.port().setResolution!({ dMin: 1.1 }) },
    "the crystal page's filter": { page: "crystal", change: (a) => a.port().setOutlierFilter!({ on: true }) },
    "the crystal page's weights": { page: "crystal", change: (a) => a.port().setWeighting!({ a: 0.1, b: 0 }) },
    "the crystal page's probe": { page: "crystal", change: (a) => a.port().setRadiation!({ probe: "xray" }) },
    "the crystal page's extinction model": { page: "crystal", change: (a) => a.port().setExtinctionModel!("bc-1-gaussian") },
    "the crystal page's ADP model": { page: "crystal", change: (a) => a.port().setAdpModel!(true) },
    "the crystal page's twin laws": { page: "crystal", change: (a) => a.port().setTwinLaws!([{ matrix: [[-1, 0, 0], [0, -1, 0], [0, 0, -1]] }]) },
    "the crystal page's merge": { page: "crystal", change: (a) => a.port().setMerged!(true) },
    "the crystal page's hand": { page: "crystal", change: (a) => a.port().invertStructure!() },
    "the powder page's weights": { page: "powder", change: (a) => a.port().setCalculatedWeights!(true) },
    "the powder page's background function": { page: "powder", change: (a) => a.port().setBackgroundType!("cosine") },
    "the powder page's background terms": { page: "powder", change: (a) => a.port().setBackgroundTerms!(6) },
    "the powder page's phases": { page: "powder", change: (a) => a.port().addPhase!({ ...structure, id: "second", name: "Second" }) },
  };
  it.each(Object.keys(changes))("drops it: %s", async (name) => {
    const { page, change } = changes[name]!;
    const held = hold(page, "refine");
    const a = await app();
    await a.open(page);
    const end = await start(a, "refine", held);
    await act(async () => { await change(a); });
    await pause();
    const before = await a.save();
    held.release();
    const why = await end();
    await expectNothingLanded(a, before);
    expect(why).toBe(REASON);
  });
});

describe("the other runs whose answer comes back late", () => {
  const nothingStored = { degeneracies: [], parameters: [], restartsRun: 1, bestStartIndex: 0, improved: false, costByStart: [1, 1] };

  it.each([true, false])("the supercell panel's moments stay off another partner file (new file: %s)", async (another) => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const solver = vi.spyOn(ComputeClient.prototype, "refineMagneticSingleCrystalMultiStart").mockImplementation((async (request: { parameters: RefinementParameter[] }) => {
      await gate;
      return { ...nothingStored, final: answer(request.parameters) };
    }) as never);
    const a = await app();
    await a.open("crystal");
    await a.partner(1);
    await a.click(/^Refine magnetic supercell/);
    expect(solver).toHaveBeenCalled();
    if (another) await a.partner(2);
    release();
    await pause();
    expect(a.text().includes("wR = 43.2%")).toBe(!another);
    expect(a.notice().includes(SAID)).toBe(another);
  });

  it.each([
    ["powder", "file"], ["powder", "display"], ["powder", "value"], ["pdf", "range"], ["pdf", "value"],
    ["powder", "value after sampling"], ["pdf", "value after sampling"],
  ] as const)("the %s posterior after a change of %s", async (page, edit) => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const solver = vi.spyOn(ComputeClient.prototype, page === "pdf" ? "samplePdfPosterior" : "samplePowderPosterior").mockImplementation((async () => {
      await gate;
      return { status: "ok", freeIds: [], posterior: { parameters: [] }, chains: [], diagnostics: { maxRHat: 1, minEss: 900, nSamples: 77 }, resume: { stepIndex: 10, logP: [], q: [] } };
    }) as never);
    const a = await app();
    await a.open(page);
    let done!: Promise<unknown>;
    await act(async () => { done = a.port().samplePosterior!({ continue: false, steps: 10 }) as Promise<unknown>; await new Promise((r) => setTimeout(r, 60)); });
    expect(solver).toHaveBeenCalled();
    const row = projects[page].refinement.parameters.find((p) => !p.fixed && !p.expression)!;
    if (edit === "value after sampling") {
      release();
      await act(async () => { await done; });
      await act(async () => panel.edit(row.id, { fixed: true, min: row.value - 1, label: "renamed" }));
      expect(a.text()).toContain("77 samples");
      await act(async () => panel.edit(row.id, { value: row.value + 0.01 }));
      expect(a.text()).not.toContain("77 samples");
      return;
    }
    if (edit === "file") await a.load(page);
    else await act(async () => {
      if (edit === "value") panel.edit(row.id, { value: row.value + 0.01 });
      else if (edit === "range") changeRange(a, page);
      else a.port().showPeaks!([]);
    });
    release();
    let out: unknown;
    await act(async () => { out = await done; });
    if (page === "pdf") {
      expect(out).toBe("discarded: the parameters changed while it ran");
      expect(a.said.some((t) => /posterior result discarded/.test(t))).toBe(true);
      return;
    }
    const kept = edit === "display";
    expect(a.notice().includes(SAID)).toBe(!kept);
    expect(a.said.some((t) => /Posterior sampled/.test(t))).toBe(kept);
    if (!kept) expect(out).toBe(REASON);
    else {
      expect(out).toMatchObject({ diagnostics: { nSamples: 77 } });
      await act(async () => { a.port().setFitRange!(null); });
      expect(a.text()).toContain("77 samples");
      await act(async () => changeRange(a, page));
      expect(a.text()).not.toContain("77 samples");
    }
  });
});

describe("the same moment, and what is left on the page", () => {
  // The solver's answer and the file arrive in one tick, no render between them; the file `after` microtasks later.
  it.each([[0, 300], [0, 100_000], [8, 300]])("powder: an old fit is not on the new file (file %s microtasks later, %s points)", async (after, n) => {
    const text = rows(n, (i) => `${(20 + (60 * i) / n).toFixed(4)} ${(200 + 20 * Math.sin(i / 9)).toFixed(2)} 14.00`);
    const only = await app(); // the file alone, no fit
    await only.open("powder");
    newFile.powder = () => new File([text], "new.xye");
    await only.load("powder");
    const alone = (await only.save()).workspace.refinement.parameters;
    await act(async () => root!.unmount());
    document.body.innerHTML = "";
    const held = hold("powder", "refine");
    const a = await app();
    await a.open("powder");
    const end = await start(a, "refine", held);
    let letFile!: () => void;
    const gate = new Promise<void>((resolve) => { letFile = resolve; });
    const file = newFile.powder();
    file.text = async () => { await gate; for (let i = 0; i < after; i++) await Promise.resolve(); return text; };
    newFile.powder = () => file;
    const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const input = [...document.querySelectorAll<HTMLInputElement>("input[type=file]")].find((i) => /[.]dat/.test(i.accept) && shown(i.parentElement))!;
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    env.IS_REACT_ACT_ENVIRONMENT = false; // act would render between the two
    try {
      letFile();
      held.release();
      for (let i = 0; i < 300 && !a.said.some((t) => /Loaded .*new\.xye/.test(t)); i++) await new Promise((r) => setTimeout(r, 20));
      await new Promise((r) => setTimeout(r, 300));
    } finally { env.IS_REACT_ACT_ENVIRONMENT = true; }
    await end();
    const now = (await a.save()).workspace.refinement;
    expect(now.lastResult).toBeUndefined();
    // The file first: the old run's values are nowhere. The fit first: it ended before the load, which carries values over.
    if (after === 0) expect(now.parameters.map((p) => p.value)).toEqual(alone.map((p) => p.value));
  });

  it("a supercell run that fails late leaves no error on another partner file", async () => {
    let fail!: (e: Error) => void;
    const gate = new Promise<never>((_, reject) => { fail = reject; });
    vi.spyOn(ComputeClient.prototype, "refineMagneticSingleCrystalMultiStart").mockImplementation((() => gate) as never);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const a = await app();
    await a.open("crystal");
    await a.partner(1);
    await a.click(/^Refine magnetic supercell/);
    await a.partner(2);
    fail(new Error("no such luck"));
    await pause();
    expect(a.text()).not.toContain("no such luck");
  });

  it.each(PAGES)("%s: the notice goes with the next file", async (page) => {
    const held = hold(page, "refine");
    const a = await app();
    await a.open(page);
    const end = await start(a, "refine", held);
    await a.cif(); // a structure leaves no notice of its own
    held.release();
    await end();
    expect(a.notice()).toContain(SAID);
    await a.load(page);
    expect(a.notice()).not.toContain(SAID);
  });
});

describe("each part of what a run is checked against", () => {
  const withHydrogen: StructureModel = { ...structure, sites: [...structure.sites, site("C1", "C", [0.6, 0.3, 0.7]), site("H1", "H", [0.78, 0.3, 0.7])] };
  const withH = Crystal.workspaceOf(Crystal.singleCrystalPage(withHydrogen, { id: "s-hkl", name: "old", radiation: { kind: "neutron", wavelength: 1.1 }, reflections: hkl }), { modulated: { kText: ["1/2", "0", "0"], ionState: {}, moment: 1, seed: 1, restarts: 1 } });
  const magnetic = (a: Opened) => a.port().magnetic!() as Record<string, (...x: unknown[]) => unknown>;
  /** The powder page's symmetry panel with a group chosen, nothing shown yet. */
  const chooseGroup = async (a: Opened): Promise<void> => {
    await act(async () => { magnetic(a).selectIons!(["Mn1"]); });
    await act(async () => { magnetic(a).setK!([0, 0, 0.5]); });
    await pause(300);
    await act(async () => { magnetic(a).choose!((magnetic(a).state!() as { candidates: { id: string }[] }).candidates[0]!.id); });
    await pause();
  };
  const changes: Record<string, { page: Page; open?: (a: Opened) => Promise<void>; ready?: (a: Opened) => Promise<void>; load?: true; change: (a: Opened) => unknown }> = {
    "crystal: riding hydrogens": { page: "crystal", open: (a) => a.put(/json/, new File([serializeProject(projectFileFor({ structures: [withHydrogen], workspace: withH, title: "h" }))], "h.materia.json")), change: (a) => { expect(a.port().setRiding!(true)).toBeNull(); } },
    "crystal: restraints": { page: "crystal", change: (a) => a.port().setDistanceRestraints!([{ kind: "dfix", target: 2, sigma: 0.02, pairs: [{ a: "Mn1", b: "O1" }] }]) },
    "crystal: wavelength": { page: "crystal", change: (a) => a.port().setRadiation!({ wavelength: 0.9 }) },
    "crystal: magnetic model": { page: "crystal", ready: async (a) => { await a.click(/^Magnetic$/); await pause(300); await a.click(/^type I · P1/); }, change: (a) => a.click(/^Continue in refinement page/) },
    "powder: magnetic model": { page: "powder", ready: chooseGroup, change: (a) => magnetic(a).apply!(true) },
    "powder: the page left for a crystal one": { page: "powder", load: true, change: (a) => a.load("crystal") },
    "pdf: ADP model": { page: "pdf", change: (a) => a.port().setAdpModel!(true) },
    "pdf: a second phase": { page: "pdf", change: (a) => a.addCif() },
  };
  it.each(Object.keys(changes))("%s", async (name) => {
    const { page, open, ready, load, change } = changes[name]!;
    const held = hold(page, "refine");
    const a = await app();
    await (open ?? ((b: Opened) => b.open(page)))(a);
    await ready?.(a);
    const end = await start(a, "refine", held);
    // A load waits for its message, which the page says in an effect: an outer act would hold that back.
    if (load) await change(a);
    else await act(async () => { await change(a); });
    await pause(150);
    const before = await a.save();
    held.release();
    const why = await end();
    await expectNothingLanded(a, before);
    expect(why).toBe(REASON);
  });

  it("the PDF page's key: every entry", () => {
    const m = Pdf.pdfPage(structure, { id: "s-pdf", name: "old", scatteringType: "neutron", points: Array.from({ length: 200 }, (_, i) => ({ r: 1 + 0.05 * i, gObs: Math.sin(i / 7) })) });
    const spin = { magnetic: { propagation: [[0, 0, 0]], moments: [] }, params: [], bindings: [] } as never;
    const others: Partial<Pdf.PdfPageModel>[] = [{ loaded: { ...structure } }, { extraPhases: [structure] }, { pattern: { ...m.pattern } }, { positionMode: "irreps", modes: { set: { modes: [{}] } } as never }, { adp: { ...(m.adp as object) } as never }, { spinModel: spin }, { siteTotals: { x: 1 } }];
    expect(Pdf.landsOn({ ...m }, Pdf.specKeyOf(m))).toBe(true);
    for (const o of others) expect([Object.keys(o)[0], Pdf.landsOn({ ...m, ...o }, Pdf.specKeyOf(m))]).toEqual([Object.keys(o)[0], false]);
  });

  it("powder: a Refine with a magnetic model on the pattern", async () => {
    const a = await app();
    await a.open("powder");
    await chooseGroup(a);
    await act(async () => { magnetic(a).apply!(true); });
    await pause();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const solver = vi.spyOn(ComputeClient.prototype, "refineMagneticPowderParallel").mockImplementation((async (request: { parameters: RefinementParameter[] }) => { await gate; return answer(request.parameters); }) as never);
    const end = await start(a, "refine", { started: () => solver.mock.calls.length > 0 } as never);
    await a.load("powder");
    const before = await a.save();
    release();
    const why = await end();
    await expectNothingLanded(a, before);
    expect(why).toBe(REASON);
  });

  it.each(["structure", "reflection file"])("the supercell panel: another %s", async (what) => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    vi.spyOn(ComputeClient.prototype, "refineMagneticSingleCrystalMultiStart").mockImplementation((async (request: { parameters: RefinementParameter[] }) => {
      await gate;
      return { final: answer(request.parameters), degeneracies: [], parameters: [], restartsRun: 1, bestStartIndex: 0, improved: false, costByStart: [1, 1] };
    }) as never);
    const a = await app();
    await a.open("crystal");
    await a.partner(1);
    await a.click(/^Refine magnetic supercell/);
    await (what === "structure" ? a.cif() : a.load("crystal"));
    release();
    await pause();
    expect(a.notice()).toContain(SAID);
    expect(a.text()).not.toContain("wR = 43.2%");
  });

  it("the sentence joins a notice already shown, and goes with the next data file", async () => {
    const held = hold("crystal", "refine");
    const a = await app();
    await a.open("crystal");
    const end = await start(a, "refine", held);
    await a.put(/\.mcif/, new File(["no structure here"], "bad.cif"), /./);
    const refusal = a.notice();
    expect(refusal).not.toBe("");
    await act(async () => a.port().setWeighting!({ a: 0.1, b: 0 }));
    held.release();
    await end();
    expect(a.notice()).toContain(SAID);
    expect(a.notice().length).toBeGreaterThan(SAID.length + 10);
    await a.load("crystal");
    expect(a.notice()).not.toContain(SAID);
  });

  it("pdf: a box's values adopted during a Refine stay", async () => {
    const a = await app();
    await a.open("pdf");
    vi.spyOn(ComputeClient.prototype, "refinePdfBoxcar").mockImplementation((async (request: { parameters: RefinementParameter[] }, windows: { min: number; max: number }[]) => {
      const values = Object.fromEntries(request.parameters.map((p) => [p.id, p.fixed || p.expression ? p.value : p.value * 1.2]));
      return {
        steps: windows.map((w, i) => ({ id: String(i), label: String(i), variable: (w.min + w.max) / 2, result: { ...answer(request.parameters), agreement: { rFactor: 0.1, rWeighted: 0.1 }, parameters: values } })),
        evolution: request.parameters.map((p) => ({ parameterId: p.id, values: windows.map(() => values[p.id]), esd: windows.map(() => undefined) })),
      };
    }) as never);
    await act(async () => { await a.port().boxcar!({ width: 4, step: 2, direction: "up" }); });
    await pause(200);
    await a.click(/box table$/);
    const held = hold("pdf", "refine");
    const end = await start(a, "refine", held);
    await a.click(/^Adopt/);
    const before = await a.save();
    held.release();
    const why = await end();
    await expectNothingLanded(a, before);
    expect(why).toBe(REASON);
  });
});
