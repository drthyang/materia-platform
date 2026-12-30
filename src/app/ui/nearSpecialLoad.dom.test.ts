// @vitest-environment happy-dom
/**
 * The line for an atom almost on a special position, on each path that loads a
 * structure file: the landing's (CIF, magnetic CIF, SHELX), Replace CIF and
 * Add CIF, and the PDF page's local structure and parent. A saved project
 * opened, Back and Forward show none: a fit can have moved its atoms. The
 * counts named are those of the model the page holds right after the load.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { App } from "@/app/App";
import * as Crystal from "@/app/singleCrystalPage";
import * as Pdf from "@/app/pdfPage";
import * as Powder from "@/app/powderPage";
import { DEFAULT_INSTRUMENT } from "@/app/powderSession";
import { NEW_MODULATED, powderWorkspaceFrom, projectFileFor } from "@/app/projectIo";
import type { StructureModel } from "@/core/crystal/types";
import type { PdfPattern, PowderPattern } from "@/core/diffraction/types";
import { expandStructureAtoms } from "@/core/diffraction/structureFactor";
import { recordStep, type ProjectHistory } from "@/core/project/history";
import { parseProject, serializeProject } from "@/core/project/io";
import type { Workspace } from "@/core/project/types";
import { siteMultiplicity } from "@/core/crystal/symmetry";
import { applyParameters } from "@/core/workflow/apply";
import { resolveTies } from "@/core/refinement/constraints";
import type { ParameterBinding, RefinementParameter } from "@/core/refinement/types";
import { parseCif } from "@/parsers/cif";
import { syntheticMcif } from "@/testSupport/syntheticMcif";

vi.setConfig({ testTimeout: 60_000 });
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class { observe(): void {} unobserve(): void {} disconnect(): void {} } as unknown as typeof ResizeObserver;

const cif = (x: string, y: string, symmetry = "_space_group_name_H-M_alt 'P -3 m 1'"): string => `data_x
_cell_length_a 4
_cell_length_b 4
_cell_length_c 6
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 120
${symmetry}
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
_atom_site_U_iso_or_equiv
Fe1 Fe ${x} ${y} 0.25 0.005
O1 O 0 0 0 0.005
`;
const exact = parseCif(cif("1/3", "2/3"), "loaded");
const MAGNETIC = `loop_
_space_group_symop_magn_operation.id
_space_group_symop_magn_operation.xyz
${exact.spaceGroup.operations.map((op, i) => `${i + 1} ${op.xyz},+1`).join("\n")}`;
const INS = "TITL x\nCELL 0.71073 4 4 6 90 90 120\nZERR 1 0 0 0 0 0 0\nLATT 1\nSYMM -Y,X-Y,Z\nSYMM -X+Y,-X,Z\nSYMM Y,X,-Z\nSYMM X-Y,-Y,-Z\nSYMM -X,-X+Y,-Z\nSFAC FE O\nUNIT 2 1\nFVAR 1\nFE1 1 0.333 0.667 0.25 10.166667 0.005\nO1 2 10 10 10 10.083333 0.005\nHKLF 4\nEND\n";
const LINE = /Fe1 is almost on a special position: as written in the file it is counted 6 times in the cell, on the position it would be 2\. If it belongs there/i;

const pattern: PowderPattern = { id: "d", name: "d", xUnit: "twoTheta", radiation: { kind: "neutron", wavelength: 1.5 }, points: Array.from({ length: 300 }, (_, i) => ({ x: 20 + 0.2 * i, yObs: 100, sigma: 10 })) };
const gr: PdfPattern = { id: "g", name: "g", scatteringType: "neutron", points: Array.from({ length: 200 }, (_, i) => ({ r: 1 + 0.05 * i, gObs: Math.sin(i / 7) })) };
const reflections = [[0, 0, 1], [0, 0, 2], [1, 0, 0], [1, 0, 1], [1, 1, 0], [2, 0, 1]].map(([h, k, l]) => ({ h: h!, k: k!, l: l!, iObs: 50, sigma: 2 }));
const workspaces = {
  powder: (s: StructureModel) => powderWorkspaceFrom(Powder.withPattern(Powder.withStructure(Powder.emptyPage(), s), pattern, { name: "d", text: "" }).session, null, DEFAULT_INSTRUMENT, false, { fitRange: null, displayUnit: null, manualPeakD: [] }),
  "single crystal": (s: StructureModel): Workspace => Crystal.workspaceOf(Crystal.singleCrystalPage(s, { id: "d", name: "d", radiation: { kind: "neutron", wavelength: 1.1 }, reflections }), { modulated: { kText: ["0", "0", "0"], ionState: {}, moment: 1, seed: 1, restarts: 8 } }),
  PDF: (s: StructureModel): Workspace => Pdf.workspaceOf(Pdf.pdfPage(s, gr)),
};
type Page = keyof typeof workspaces;
const PAGES = Object.keys(workspaces) as Page[];

let root: Root | null = null;
let host: HTMLDivElement;
afterEach(async () => { await act(async () => root?.unmount()); root = null; document.body.innerHTML = ""; vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const inputs = (): HTMLInputElement[] => [...host.querySelectorAll<HTMLInputElement>("input[type=file]")];
const notice = (): string => [...host.querySelectorAll("[role=alert]")].map((e) => e.textContent ?? "").join("\n");
async function put(input: HTMLInputElement | undefined, text: string, name: string): Promise<void> {
  expect(input, name).toBeDefined();
  Object.defineProperty(input, "files", { value: [new File([text], name)], configurable: true });
  await act(async () => { input!.dispatchEvent(new Event("change", { bubbles: true })); });
  await wait(400);
}
/** The visible page's file button (the powder page stays mounted behind the others, so the last one). */
const button = (label: RegExp): HTMLInputElement | undefined => inputs().filter((i) => label.test(i.closest("label")?.textContent ?? "")).pop();
async function click(text: RegExp): Promise<void> {
  const b = [...host.querySelectorAll<HTMLButtonElement>("button")].filter((x) => text.test((x.textContent ?? "").trim())).pop();
  expect(b, String(text)).toBeDefined();
  await act(async () => b!.click());
  await wait(50);
}
async function press(name: RegExp): Promise<void> {
  const b = [...host.querySelectorAll<HTMLButtonElement>("button")].find((x) => name.test(x.getAttribute("aria-label") ?? x.title ?? ""));
  expect(b, String(name)).toBeDefined();
  await act(async () => b!.click());
  await wait(300);
}
async function start(): Promise<void> {
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("no network"))));
  vi.spyOn(console, "info").mockImplementation(() => {});
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(createElement(App)));
}
async function open(structure: StructureModel, workspace: Workspace, history?: ProjectHistory): Promise<void> {
  await start();
  await put(inputs().find((i) => /json/.test(i.accept)), serializeProject(projectFileFor({ structures: [structure], workspace, title: "old", ...(history ? { history } : {}) })), "old.json");
  expect(host.textContent).not.toContain("Could not open");
}

/** The page's model, as its project file has it, and the notice as it stood before saving (a save clears it). */
async function saved() {
  const said = notice();
  const blobs: Blob[] = [];
  vi.spyOn(URL, "createObjectURL").mockImplementation((b) => { blobs.push(b as Blob); return "blob:x"; });
  await act(async () => [...host.querySelectorAll<HTMLButtonElement>("button")].find((x) => /^Save/.test((x.getAttribute("aria-label") ?? x.textContent ?? "").trim()))!.click());
  return { ...parseProject(await blobs[0]!.text()), said };
}
/** Fe1's count in the notice, and the engine's two (siteMultiplicity, the expanded cell) with the rows' values applied. */
function counts(said: string, structure: StructureModel, rows: readonly RefinementParameter[], bindings: readonly ParameterBinding[]): number[] {
  const model = applyParameters(structure, bindings, resolveTies(rows, Object.fromEntries(rows.map((r) => [r.id, r.value])))).model as StructureModel;
  const fe = model.sites.find((s) => s.label === "Fe1")!;
  return [Number(/Fe1 is almost .* counted (\d+) times/.exec(said)?.[1]), siteMultiplicity(model.spaceGroup.operations, fe.position), expandStructureAtoms({ ...model, sites: [fe] }).length];
}

async function editScale(): Promise<void> {
  const scale = host.querySelector<HTMLInputElement>('[data-group="Scale"] input:not([type=checkbox])')!;
  await act(async () => { scale.focus(); scale.value = "1.234"; scale.blur(); });
}

describe("a failed load keeps the powder page and its unrecorded edit", () => {
  const text = cif("1/3", "2/3").replace("Fe1 Fe", "Pu1 Pu");
  const pu = parseCif(text, "pu");
  const xray = { ...gr, scatteringType: "xray" } as const;
  const crystal = Crystal.singleCrystalPage(pu, { id: "d", name: "d", radiation: { kind: "xray", wavelength: 0.71 }, reflections });
  const reason = "Pu has no natural-abundance neutron scattering length";

  async function refused(load: () => Promise<void>, message: string): Promise<void> {
    const instrument = { kind: "constantWavelength", wavelength: 1.5 } as const;
    await open(exact, { ...workspaces.powder(exact), instrument, instrumentLoaded: true });
    const before = await saved();
    await editScale();
    await load();
    expect(notice()).toContain(message);
    const after = await saved();
    expect(after.structures).toEqual(before.structures);
    expect(after.view).toEqual(before.view);
    expect(after.history?.steps).toEqual([...before.history!.steps, expect.objectContaining({ kind: "edit", parent: before.history!.current })]);
    const { refinement } = before.workspace;
    const parameters = refinement.parameters.map((p) => p.id === "scale" ? { ...p, value: 1.234 } : p);
    expect(after.workspace).toEqual({ ...before.workspace, refinement: { ...refinement, parameters } });
  }

  it("Add CIF", async () => {
    await refused(() => put(button(/^Add CIF/), text, "Pu.cif"), `Add phase failed: ${reason}`);
  });

  it.each([
    ["crystal", [pu], Crystal.workspaceOf(crystal, { modulated: NEW_MODULATED })],
    ["PDF", [pu], Pdf.workspaceOf(Pdf.pdfPage(pu, xray))],
    ["PDF with Pu second", [exact, pu], Pdf.workspaceOf(Pdf.pdfPage(exact, xray, { extraPhases: [pu] }))],
  ] as const)("Open an X-ray %s project", async (_name, structures, workspace) => {
    const project = serializeProject(projectFileFor({ structures, workspace, title: "Pu", step: 1 }));
    await refused(() => put(inputs().find((i) => /json/.test(i.accept)), project, "Pu.json"), `Could not open “Pu.json” — ${reason}`);
  });
});

const secondO = "O1 O 0.2 0 0 0.005\n";
const renamed = "Another atom named O1 is now O1b.";

it("names the moved O1b and stops after six renamings", async () => {
  await start();
  const rows = Array.from({ length: 7 }, (_, i) => `O1 O .${i + 1} 0 .21 .005\n`).join("");
  const text = cif("1/3", "2/3") + "O1 O .3333 .6667 .7 .005\n" + rows;
  await put(inputs().find(i => /cif/.test(i.accept)), text, "split.cif");
  expect.soft(notice()).toContain("O1b moved");
  expect(notice()).toContain("Another atom named O1 is now O1g, and 2 more.");
});

it("saves both O1 atoms, then opens the project without renaming again", async () => {
  await open(exact, workspaces.powder(exact));
  await put(button(/^Replace CIF/), cif("1/3", "2/3") + secondO, "split.cif");
  const { said, ...file } = await saved();
  expect(said).toContain(renamed);
  expect(file.structures[0]!.sites.map(s => s.label)).toEqual(["Fe1", "O1", "O1b"]);
  await put(inputs().find(i => /json/.test(i.accept)), serializeProject(file), "split.json");
  expect(notice()).not.toContain(renamed);
  expect((await saved()).structures).toEqual(file.structures);
});

it.each(["", "Mn1 0 0 1\n"])("matches Mn1 moments and reserves the later Mn1b with extra row %j", async extra => {
  await open(exact, workspaces.powder(exact));
  const text = syntheticMcif().replace("O1 O", "Mn1 Mn2+ 0.25 0 0 1 0.4\nMn1b O");
  await put(button(/^Replace CIF/), text + extra, "split.mcif");
  const { structures, workspace } = await saved();
  expect(structures[0]!.sites.map(s => s.label)).toEqual(["Mn1", "Mn1c", "Mn1b"]);
  const moments = [{ siteLabel: "Mn1", components: [0, 0, 3] }];
  if (extra) moments.push({ siteLabel: "Mn1c", components: [0, 0, 1] });
  expect(workspace.technique === "powder" && workspace.magnetic?.moments).toMatchObject(moments);
});

describe("the count named is the one of the model the page holds after the load", () => {
  it.each(PAGES.flatMap((page) => [0.0004, 0.02].map((shift) => [page, shift] as const)))("Replace CIF on the %s page, whose Fe1 had a fitted shift of %s", async (page, shift) => {
    const general: StructureModel = { ...exact, sites: exact.sites.map((s, i) => (i === 0 ? { ...s, position: [0.31, 0.64, 0.25] } : s)) };
    const ws = workspaces[page](general);
    const moved = ws.refinement.bindings.filter((b) => (b.kind === "positionShift" || b.kind === "atomX" || b.kind === "atomY") && b.targetKey === "Fe1").map((b) => b.parameterId);
    expect(moved.length).toBeGreaterThan(0);
    const fitted = { ...ws, refinement: { ...ws.refinement, parameters: ws.refinement.parameters.map((p) => (moved.includes(p.id) ? { ...p, value: p.value + shift } : p)) } } as Workspace;
    await open(general, fitted);
    // The shift is on the page before the load.
    const before = await saved();
    expect(before.workspace.refinement.parameters.filter((p) => moved.includes(p.id)).map((p) => p.value)).toEqual(fitted.refinement.parameters.filter((p) => moved.includes(p.id)).map((p) => p.value));
    await put(button(page === "single crystal" ? /^Load CIF/ : /^Replace CIF/), cif("0.333", "0.667"), "x.cif");
    const after = await saved();
    expect(counts(after.said, after.structures[0]!, after.workspace.refinement.parameters, after.workspace.refinement.bindings)).toEqual([6, 6, 6]);
  });

  it.each([["a magnetic CIF", "x.mcif", cif("0.333", "0.667", MAGNETIC) + secondO], ["a SHELX file", "x.ins", INS.replace("HKLF", "O1 2 0.2 0 0 11 0.005\nHKLF")]])("%s", async (_what, name, text) => {
    await open(exact, workspaces.powder(exact));
    await put(button(/^Replace CIF/), text, name);
    const after = await saved();
    expect(after.said).toContain(renamed);
    expect(counts(after.said, after.structures[0]!, after.workspace.refinement.parameters, after.workspace.refinement.bindings)).toEqual([6, 6, 6]);
  });

  it("keeps both phases when two Add CIF reads finish in one batch", async () => {
    await open(exact, workspaces.powder(exact));
    let first!: (text: string) => void;
    let second!: (text: string) => void;
    vi.spyOn(File.prototype, "text")
      .mockImplementationOnce(() => new Promise<string>((resolve) => { first = resolve; }))
      .mockImplementationOnce(() => new Promise<string>((resolve) => { second = resolve; }));
    await put(button(/^Add CIF/), "", "first.cif");
    await put(button(/^Add CIF/), "", "second.cif");
    await act(async () => {
      first(cif("0.31", "0.64"));
      await Promise.resolve();
      second(cif("0.27", "0.58"));
    });
    await wait(400);
    const { structures } = await saved();
    expect(structures.slice(1).map((s) => s.sites[0]!.position)).toEqual([[0.31, 0.64, 0.25], [0.27, 0.58, 0.25]]);

    const removals = host.querySelectorAll<HTMLButtonElement>('button[title^="Remove the "][title$=" phase"]');
    expect(removals).toHaveLength(2);
    await act(async () => { removals.forEach((b) => b.click()); });
    await wait(400);
    expect((await saved()).structures).toEqual([structures[0]]);
  });

  it("a further phase keeps a scale edited while the CIF was being read", async () => {
    await open(exact, workspaces.powder(exact));
    let finish!: (text: string) => void;
    vi.spyOn(File.prototype, "text").mockReturnValueOnce(new Promise<string>((resolve) => { finish = resolve; }));
    await put(button(/^Add CIF/), "", "x.cif");
    await editScale();
    await act(async () => finish(cif("0.333", "0.667") + secondO));
    const after = await saved();
    expect(after.workspace.refinement.parameters.find((p) => p.id === "p0_scale")?.value).toBe(1.234);
    const phase = after.structures[1]!;
    expect(after.said).toContain(renamed);
    expect(phase.sites[2]!.label).toBe("O1b");
    expect(counts(after.said, phase, after.workspace.refinement.parameters, after.workspace.refinement.bindings.filter((b) => b.targetId === phase.id))).toEqual([6, 6, 6]);
  });

  it("the PDF page's local structure", async () => {
    await open(exact, workspaces.PDF(exact));
    await click(/^Boxcar$/);
    await click(/^Correlation length/);
    await put(inputs().find((i) => /local|load cif/i.test(`${i.getAttribute("aria-label")} ${i.closest("label")?.textContent}`)), cif("0.333", "0.667") + secondO, "x.cif");
    const { workspace: ws, said } = await saved();
    const local = ws.technique === "pdf" ? ws.localStructure! : null;
    expect(said).toContain(renamed);
    expect(local!.structure.sites[2]!.label).toBe("O1b");
    expect(counts(said, local!.structure, [...ws.refinement.parameters, ...local!.parameters], local!.bindings)).toEqual([6, 6, 6]);
  });
});

describe("a structure file's load names an atom almost on a special position", () => {
  it.each([
    ["a CIF", "x.cif", cif("0.333", "0.667")],
    ["a magnetic CIF", "x.mcif", cif("0.333", "0.667", MAGNETIC)],
    ["a SHELX file", "x.ins", INS],
  ])("%s, as the first file and in place of a loaded one", async (_what, name, text) => {
    await start();
    await put(inputs().find((i) => /cif/.test(i.accept)), text, name);
    expect(notice()).toMatch(LINE);
    // An exact file in its place takes the line away; the first one again brings it back.
    await put(button(/^Replace CIF/), cif("1/3", "2/3"), "y.cif");
    expect(notice()).not.toMatch(LINE);
    await put(button(/^Replace CIF/), text, name);
    expect(notice()).toMatch(LINE);
  });

  it.each(PAGES)("on the %s page", async (page) => {
    await open(exact, workspaces[page](exact));
    expect(notice()).not.toMatch(LINE);
    await put(button(page === "single crystal" ? /^Load CIF/ : /^Replace CIF/), cif("0.333", "0.667"), "x.cif");
    expect(notice()).toMatch(LINE);
  });

  it("a further phase", async () => {
    await open(exact, workspaces.powder(exact));
    await put(button(/^Add CIF/), cif("0.333", "0.667"), "x.cif");
    expect(notice()).toMatch(LINE);
  });

  it("beside the line of the sites placed, which stays", async () => {
    await start();
    await put(inputs().find((i) => /cif/.test(i.accept)), cif("0.333", "0.667").replace("O1 O 0 0 0", "O1 O 0.3333 0.6667 0.7"), "x.cif");
    expect(notice()).toMatch(/Placed 1 site exactly on its special position \(x\.cif rounds it\): O1 moved .* Å\. Fe1 is almost on a special position/);
  });

  it("the PDF page's local structure", async () => {
    await open(exact, workspaces.PDF(exact));
    await click(/^Boxcar$/);
    await click(/^Correlation length/);
    await put(inputs().find((i) => /local|load cif/i.test(`${i.getAttribute("aria-label")} ${i.closest("label")?.textContent}`)), cif("0.333", "0.667"), "x.cif");
    expect(notice()).toMatch(LINE);
  });

  it("the PDF page's parent", async () => {
    // The page's structure is the parent with Fe1 moved along z.
    const child = parseCif(cif("1/3", "2/3").replace("0.25", "0.26") + secondO.replace("O1", "O1b"), "child");
    await open(child, workspaces.PDF(child));
    await click(/^(3D|Structure)/);
    await click(/^Import/);
    // The page goes on holding the child, whose O1 is on the origin: the line gives no counts.
    // O1 of the parent is written almost on the origin: 0.002 of c off its inversion centre.
    await put(inputs().find((i) => i.getAttribute("aria-label") === "parent CIF file"), cif("1/3", "2/3").replace("O1 O 0 0 0", "O1 O 0 0 0.002") + secondO, "x.cif");
    expect(notice()).toContain(renamed);
    expect(notice()).toMatch(/O1 is almost on a special position: as written in the file it is counted more times in the cell than on that position\. If it belongs there/);
  });
});

describe.each(PAGES)("a saved %s project with such an atom", (page) => {
  it("opened, and Back and Forward, show no line", async () => {
    const stored: StructureModel = { ...exact, sites: exact.sites.map((s, i) => (i === 0 ? { ...s, position: [0.333, 0.667, 0.25] } : s)) };
    const first = { structures: [exact], workspace: workspaces[page](exact), kind: "load", label: "First" } as const;
    const second = { structures: [stored], workspace: workspaces[page](stored), kind: "load", label: "Second" } as const;
    await open(stored, second.workspace, recordStep(recordStep(null, first), second));
    expect(host.textContent).not.toContain("almost on a special position");
    await press(/^(Back one step|Step back|Undo)/i);
    expect(host.textContent).not.toContain("almost on a special position");
    await press(/^(Forward one step|Step forward|Redo)/i);
    expect(host.textContent).not.toContain("almost on a special position");
  });
});
