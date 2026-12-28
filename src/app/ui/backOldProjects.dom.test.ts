// @vitest-environment happy-dom
/**
 * Back through a project an earlier version saved, whose tied rows stood at
 * numbers of their own: opening a step corrects them, and that is no edit.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { App } from "@/app/App";
import { buildSpaceGroup } from "@/core/crystal/spaceGroups";
import { parseSymmetryOperation } from "@/core/crystal/symmetry";
import { recordStep, restoreStep, type ProjectHistory, type Snapshot } from "@/core/project/history";
import { serializeProject } from "@/core/project/io";
import type { Workspace } from "@/core/project/types";
import type { RefinementParameter } from "@/core/refinement/types";
import type { StructureModel } from "@/core/crystal/types";
import type { PdfPattern, PowderPattern } from "@/core/diffraction/types";
import { powderWorkspaceFrom, projectFileFor } from "@/app/projectIo";
import * as Powder from "@/app/powderPage";
import * as Crystal from "@/app/singleCrystalPage";
import * as Pdf from "@/app/pdfPage";
import { isCurrentStep, openStep, untouched } from "@/app/openedStep";
import { DEFAULT_INSTRUMENT } from "@/app/powderSession";

vi.setConfig({ testTimeout: 60_000 });
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class { observe(): void {} unobserve(): void {} disconnect(): void {} } as unknown as typeof ResizeObserver;

const site = (label: string, element: string, position: [number, number, number], bIso: number): StructureModel["sites"][number] => ({ label, element, position, occupancy: 1, adp: { kind: "isotropic", bIso } });
const plain: StructureModel = {
  id: "s", name: "Invented", cell: { a: 5.1, b: 6.2, c: 7.4, alpha: 90, beta: 90, gamma: 90 },
  spaceGroup: { hermannMauguin: "P 1", operations: [parseSymmetryOperation("x,y,z")] },
  sites: [site("Mn1", "Mn", [0.12, 0.2, 0.31], 0.5), site("O1", "O", [0.31, 0.62, 0.4], 0.9)],
};
const structure = plain;
const points = Array.from({ length: 300 }, (_, i) => ({ x: 20 + 0.2 * i, yObs: 100, sigma: 10 }));
const pattern: PowderPattern = { id: "d", name: "d", xUnit: "twoTheta", radiation: { kind: "neutron", wavelength: 1.5 }, points };
const gr: PdfPattern = { id: "g", name: "g", scatteringType: "neutron", points: Array.from({ length: 200 }, (_, i) => ({ r: 1 + 0.05 * i, gObs: Math.sin(i / 7) })) };

/** Four steps: loaded, B_O1 tied to B_Mn1, the leader set twice; the tied row of the last three left at its own number, as versions before the fix did. */
function oldProject(first: Workspace, tied: (value: number | null) => Workspace): { readonly text: string; readonly history: ProjectHistory } {
  const stale = (ws: Workspace, value: number): Workspace => ({
    ...ws,
    refinement: { ...ws.refinement, parameters: ws.refinement.parameters.map((p: RefinementParameter) => (p.expression && p.kind === "bIso" ? { ...p, value, esd: 0.05 } : p)) },
  }) as Workspace;
  let h: ProjectHistory | null = null;
  let workspace = first;
  const record = (ws: Workspace, label: string): void => { workspace = ws; h = recordStep(h, { structures: [structure], workspace: ws, kind: "edit", label }); };
  record(first, "Loaded");
  record(stale(tied(null), 0.9), "Tied");
  record(stale(tied(2.5), 0.9), "Edited");
  record(stale(tied(2), 0.9), "Edited again");
  return { text: serializeProject(projectFileFor({ structures: [structure], workspace, title: "old", history: h! })), history: h! };
}

const powder = (): ReturnType<typeof oldProject> => {
  const s = Powder.withPattern(Powder.withStructure(Powder.emptyPage(), structure), pattern, { name: "d", text: "" }).session;
  const ws = (x: typeof s): Workspace => powderWorkspaceFrom(x, null, DEFAULT_INSTRUMENT, false, { fitRange: null, displayUnit: null, manualPeakD: [] });
  const t = Powder.withParameterTies(s, { equal: ["B_Mn1", "B_O1"] });
  return oldProject(ws(s), (value) => ws(value === null ? t : Powder.withParameter(t, "B_Mn1", { value })));
};
const crystal = (): ReturnType<typeof oldProject> => {
  const reflections = [];
  for (let h = -2; h <= 2; h++) for (let k = -2; k <= 2; k++) for (let l = -2; l <= 2; l++) if (h || k || l) reflections.push({ h, k, l, iObs: 40 + 7 * h + 3 * k + l, sigma: 2 });
  const m = Crystal.singleCrystalPage(structure, { id: "d", name: "d", radiation: { kind: "neutron", wavelength: 1.1 }, reflections });
  const ws = (x: typeof m): Workspace => Crystal.workspaceOf(x, { modulated: { kText: ["1/4", "0", "1/4"], ionState: {}, moment: 1, seed: 1, restarts: 8 } });
  const t = Crystal.withParameterTies(m, { equal: ["B_Mn1", "B_O1"] });
  return oldProject(ws(m), (value) => ws(value === null ? t : Crystal.withParameter(t, "B_Mn1", { value })));
};
const pdf = (): ReturnType<typeof oldProject> => {
  const m = Pdf.pdfPage(structure, gr);
  const ids = m.params.filter((p) => p.kind === "bIso").map((p) => p.id);
  // The PDF page makes no tie by hand; a file can hold one.
  const tied = (value: number | null): Workspace => Pdf.workspaceOf({ ...m, params: m.params.map((p) => (p.id === ids[1] ? { ...p, fixed: true, expression: `= ${ids[0]}` } : p.id === ids[0] && value !== null ? { ...p, value } : p)) });
  return oldProject(Pdf.workspaceOf(m), tied);
};

let root: Root | null = null;
afterEach(async () => { await act(async () => root?.unmount()); root = null; document.body.innerHTML = ""; vi.unstubAllGlobals(); });

async function open(text: string) {
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("no network"))));
  const said: string[] = [];
  vi.spyOn(console, "info").mockImplementation((t: unknown) => { said.push(String(t)); });
  const host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(createElement(App)));
  const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
  const input = [...host.querySelectorAll<HTMLInputElement>("input[type=file]")].find((i) => /json/.test(i.accept))!;
  Object.defineProperty(input, "files", { value: [new File([text], "old.json")], configurable: true });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
  await wait(600);
  expect(said.join("\n")).toContain("Opened project “old”");
  const back = () => [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => /^(Back one step|Step back|Undo)/i.test(b.getAttribute("aria-label") ?? b.title ?? ""));
  const pressAll = async (): Promise<string[]> => {
    said.length = 0;
    for (let i = 0; i < 8; i++) {
      const b = back();
      if (!b || b.disabled) break;
      await act(async () => b.click());
      await wait(80);
    }
    return said.flatMap((t) => t.match(/Went to step (s\d+)/)?.[1] ?? []);
  };
  /** One press of Back or Forward: the step it went to. */
  const press = async (which: "Back" | "Forward"): Promise<string[]> => {
    said.length = 0;
    await act(async () => [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => (which === "Back" ? /^(Back one step|Step back|Undo)/i : /^(Forward one step|Step forward|Redo)/i).test(b.getAttribute("aria-label") ?? b.title ?? ""))!.click());
    await wait(80);
    return said.flatMap((t) => t.match(/Went to step (s\d+)/)?.[1] ?? []);
  };
  return { host, wait, pressAll, press };
}

describe.each([["powder", powder], ["single crystal", crystal], ["PDF", pdf]] as const)("a %s project with tied rows at old numbers", (_name, project) => {
  it("Back goes to the first step in as many presses as there are steps, and adds none", async () => {
    const { pressAll } = await open(project().text);
    expect(await pressAll()).toEqual(["s3", "s2", "s1"]);
  });

  it("a change made after opening is still kept as a step", async () => {
    const { host, pressAll, wait } = await open(project().text);
    // The "all" box of a group of parameters frees or holds its rows; the powder page, mounted behind the others, comes first.
    const box = [...host.querySelectorAll<HTMLInputElement>(".wb-param-group input[type=checkbox]")].filter((b) => !b.disabled).pop()!;
    expect(box).toBeDefined();
    await act(async () => box.click());
    await wait(80);
    // Back to the step before the change (s4 itself), the change kept as a step of its own; then as before.
    expect(await pressAll()).toEqual(["s4", "s3", "s2", "s1"]);
  });

  it("the page as opened is the step, and an edit of it is not", () => {
    const { history } = project();
    const { snapshot: { structures, workspace } } = openStep(history, history.current);
    const live: Snapshot = { structures, workspace: untouched(structures, workspace) };
    expect(isCurrentStep(history, live)).toBe(true);
    const edited = { ...live.workspace, refinement: { ...live.workspace.refinement, parameters: live.workspace.refinement.parameters.map((p) => (p.id === "B_Mn1" ? { ...p, value: 3 } : p)) } } as Workspace;
    expect(isCurrentStep(history, { structures, workspace: edited })).toBe(false);
  });
});

describe("the warning about atoms taken as one site", () => {
  it("shows when a project that carries the mark is opened, not again at each step", async () => {
    const { history } = powder();
    const workspace = history.steps.map((x) => restoreStep(history, x.id).workspace);
    const marked = { ...structure, takenAsOneSite: [{ labels: ["Mn1", "O1"], kinds: ["bIso"] }] };
    let h: ProjectHistory | null = null;
    for (const ws of workspace) h = recordStep(h, { structures: [marked], workspace: ws, kind: "edit" });
    const { host, pressAll } = await open(serializeProject(projectFileFor({ structures: [marked], workspace: workspace.at(-1)!, title: "old", history: h! })));
    const warned = () => host.textContent!.includes("Mn1 and O1 were treated as one site by mistake in an earlier save of this project.");
    expect(warned()).toBe(true);
    await act(async () => host.querySelector<HTMLButtonElement>("button[title=Dismiss]")!.click());
    expect(warned()).toBe(false);
    expect(await pressAll()).toEqual(["s3", "s2", "s1"]);
    expect(warned()).toBe(false);
  });

  it("says only what the local structure has at a step, and both once at the opening", async () => {
    const { history } = pdf();
    const apart = { ...structure, sites: [structure.sites[0]!, { ...structure.sites[1]!, position: [1.37, 0.2, 0.31] as const }] };
    const spec = Pdf.pageView(Pdf.pdfPage({ ...structure, sites: structure.sites.map((x) => ({ ...x, position: [0.12, 0.2, 0.31] as const })) }, gr)).spec;
    const localStructure = { name: "Invented", structure: apart, parameters: spec.params, bindings: spec.bindings, window: { min: 1, max: 3 }, rw: 0.12 };
    const marked = { ...structure, takenAsOneSite: [{ labels: ["Mn1", "O1"], kinds: ["bIso"] }] };
    const workspace = history.steps.map((x) => ({ ...restoreStep(history, x.id).workspace, localStructure }) as Workspace);
    let h: ProjectHistory | null = null;
    for (const ws of workspace) h = recordStep(h, { structures: [marked], workspace: ws, kind: "edit" });
    const { host, pressAll } = await open(serializeProject(projectFileFor({ structures: [marked], workspace: workspace.at(-1)!, title: "old", history: h! })));
    const said = (where: string) => host.textContent!.split(`In the ${where} structure, Mn1 and O1 were treated as one site by mistake`).length - 1;
    expect([said("main"), said("local")]).toEqual([1, 1]);
    await act(async () => host.querySelector<HTMLButtonElement>("button[title=Dismiss]")!.click());
    expect(await pressAll()).toEqual(["s3", "s2", "s1"]);
    expect([said("main"), said("local")]).toEqual([0, 1]);
  });

  it("goes with Back to a step it does not hold for, and the note on a placed site stays", async () => {
    const { history } = powder();
    const workspace = history.steps.map((x) => restoreStep(history, x.id).workspace);
    const pair = { labels: ["Mn1", "O1"], kinds: ["bIso"] };
    const marks = [[], [], [pair], [pair]];
    // A site just off a special position: the opening says that it placed it, in the same notice.
    const structure: StructureModel = { ...plain, spaceGroup: buildSpaceGroup(2), sites: [...plain.sites, site("Ni1", "Ni", [0.0004, 0, 0], 0.5)] };
    let h: ProjectHistory | null = null;
    workspace.forEach((ws, i) => { h = recordStep(h, { structures: [marks[i]!.length ? { ...structure, takenAsOneSite: marks[i]! } : structure], workspace: ws, kind: "edit" }); });
    const { host, press } = await open(serializeProject(projectFileFor({ structures: [{ ...structure, takenAsOneSite: [pair] }], workspace: workspace.at(-1)!, title: "old", history: h! })));
    const warned = () => host.textContent!.includes("Mn1 and O1 were treated as one site by mistake in an earlier save of this project.");
    expect(warned()).toBe(true);
    const notice = () => host.querySelector("button[title=Dismiss]")!.parentElement!.textContent!;
    expect(notice()).toMatch(/special position/);
    // The placing is a step of its own (s5), and the two before it carry the mark too.
    for (const step of ["s4", "s3"]) {
      expect(await press("Back")).toEqual([step]);
      expect(warned()).toBe(true);
    }
    expect(await press("Back")).toEqual(["s2"]);
    expect(warned()).toBe(false);
    expect(host.textContent).not.toContain("by mistake");
    expect(host.textContent).toContain("Ni1 ");
    expect(notice()).toMatch(/special position/);
  });

  it("shows beside the line for an atom that is not moved: at the opening, after a save, and at each step what holds there", async () => {
    // Fe1 at 0.001 0.001 0.001 in P -1 has its copy 0.002 away: a project keeps it there, two atoms.
    const near: StructureModel = { ...plain, spaceGroup: buildSpaceGroup(2), sites: [...plain.sites, site("Fe1", "Fe", [0.001, 0.001, 0.001], 0.5)] };
    const away: StructureModel = { ...near, sites: [...plain.sites, site("Fe1", "Fe", [0.3, 0.4, 0.45], 0.5)] };
    const mark = [{ labels: ["Mn1", "O1"], kinds: ["bIso"] }];
    const session = (s: StructureModel) => Powder.withPattern(Powder.withStructure(Powder.emptyPage(), s), pattern, { name: "d", text: "" }).session;
    const ws = (s: StructureModel): Workspace => powderWorkspaceFrom(session(s), null, DEFAULT_INSTRUMENT, false, { fitRange: null, displayUnit: null, manualPeakD: [] });
    // Neither, the line alone, the warning alone, both.
    const steps = [away, near, { ...away, takenAsOneSite: mark }, { ...near, takenAsOneSite: mark }];
    let h: ProjectHistory | null = null;
    for (const s of steps) h = recordStep(h, { structures: [s], workspace: ws(s), kind: "edit" });
    const text = serializeProject(projectFileFor({ structures: [steps[3]!], workspace: ws(steps[3]!), title: "old", history: h! }));
    const saved: Blob[] = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation((b) => { saved.push(b as Blob); return "blob:x"; });
    const said = (host: HTMLElement): number[] => ["Mn1 and O1 were treated as one site by mistake", "is not moved onto it: Fe1 is counted 2 times"].map((t) => host.textContent!.split(t).length - 1);
    const first = await open(text);
    expect(said(first.host)).toEqual([1, 1]);
    await act(async () => [...first.host.querySelectorAll<HTMLButtonElement>("button")].find((b) => /^Save/.test((b.getAttribute("aria-label") ?? b.textContent ?? "").trim()))!.click());
    const again = await saved[0]!.text();
    await act(async () => root!.unmount());
    document.body.innerHTML = "";
    const { host, press } = await open(again);
    expect(said(host)).toEqual([1, 1]);
    for (const [which, step, lines] of [["Back", "s3", [1, 0]], ["Back", "s2", [0, 1]], ["Back", "s1", [0, 0]], ["Forward", "s2", [0, 1]]] as const) {
      expect(await press(which)).toEqual([step]);
      expect([step, said(host)]).toEqual([step, lines]);
    }
  });

  it("names on going Forward only the atoms of the step", async () => {
    const three = { ...structure, sites: [...structure.sites, site("Ni1", "Ni", [0.6, 0.1, 0.8], 0.5), site("Co1", "Co", [0.8, 0.4, 0.1], 0.5)] };
    const [first, second] = [{ labels: ["Mn1", "O1"], kinds: ["bIso"] }, { labels: ["Ni1", "Co1"], kinds: ["bIso"] }];
    const s = Powder.withPattern(Powder.withStructure(Powder.emptyPage(), three), pattern, { name: "d", text: "" }).session;
    const ws = (value: number): Workspace => powderWorkspaceFrom(Powder.withParameter(s, "B_Mn1", { value }), null, DEFAULT_INSTRUMENT, false, { fitRange: null, displayUnit: null, manualPeakD: [] });
    let h: ProjectHistory | null = null;
    [[first, second], [first], []].forEach((takenAsOneSite, i) => { h = recordStep(h, { structures: [takenAsOneSite.length ? { ...three, takenAsOneSite } : three], workspace: ws(1 + i), kind: "edit" }); });
    h = { ...h!, current: "s1" };
    const { host, press } = await open(serializeProject(projectFileFor({ structures: [{ ...three, takenAsOneSite: [first, second] }], workspace: ws(1), title: "old", history: h })));
    const both = "Mn1 and O1, and Ni1 and Co1 were grouped into shared sites by mistake in an earlier save of this project.";
    const one = "Mn1 and O1 were treated as one site by mistake in an earlier save of this project.";
    const said = () => [both, one].filter((t) => host.textContent!.includes(t));
    expect(said()).toEqual([both]);
    expect(await press("Forward")).toEqual(["s2"]);
    expect(said()).toEqual([one]);
    expect(await press("Forward")).toEqual(["s3"]);
    expect(said()).toEqual([]);
  });
});
