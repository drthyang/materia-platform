// @vitest-environment happy-dom
/**
 * A project whose atom stands at 0.333, 0.667 for 1/3, 2/3 opens as it was
 * saved on every page, and the page says so; saved again it holds the same
 * model; its structure file in its place puts the atom there. The PDF page's
 * own loads, a local structure's and a parent's, say what the others say.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { App } from "@/app/App";
import * as Crystal from "@/app/singleCrystalPage";
import * as Pdf from "@/app/pdfPage";
import * as Powder from "@/app/powderPage";
import { DEFAULT_INSTRUMENT } from "@/app/powderSession";
import { powderWorkspaceFrom, projectFileFor } from "@/app/projectIo";
import type { StructureModel } from "@/core/crystal/types";
import type { PdfPattern, PowderPattern } from "@/core/diffraction/types";
import { parseProject, serializeProject } from "@/core/project/io";
import type { ProjectFile, Workspace } from "@/core/project/types";
import { parseCif } from "@/parsers/cif";

vi.setConfig({ testTimeout: 60_000 });
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class { observe(): void {} unobserve(): void {} disconnect(): void {} } as unknown as typeof ResizeObserver;

const cif = (x: string, y: string): string => `data_x
_cell_length_a 4
_cell_length_b 4
_cell_length_c 6
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 120
_space_group_name_H-M_alt 'P -3 m 1'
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
/** The same structure as SHELX writes it: Fe1 on 2d, sof 2/12. */
const INS = "TITL x\nCELL 0.71073 4 4 6 90 90 120\nZERR 1 0 0 0 0 0 0\nLATT 1\nSYMM -Y,X-Y,Z\nSYMM -X+Y,-X,Z\nSYMM Y,X,-Z\nSYMM X-Y,-Y,-Z\nSYMM -X,-X+Y,-Z\nSFAC FE O\nUNIT 2 1\nFVAR 1\nFE1 1 0.333 0.667 0.25 10.166667 0.005\nO1 2 10 10 10 10.083333 0.005\nHKLF 4\nEND\n";
const exact = parseCif(cif("1/3", "2/3"), "loaded");
const asWritten = (occupancy: number): StructureModel => ({ ...exact, sites: exact.sites.map((s, i) => (i === 0 ? { ...s, position: [0.333, 0.667, 0.25], occupancy } : s)) });

const pattern: PowderPattern = { id: "d", name: "d", xUnit: "twoTheta", radiation: { kind: "neutron", wavelength: 1.5 }, points: Array.from({ length: 300 }, (_, i) => ({ x: 20 + 0.2 * i, yObs: 100, sigma: 10 })) };
const gr: PdfPattern = { id: "g", name: "g", scatteringType: "neutron", points: Array.from({ length: 200 }, (_, i) => ({ r: 1 + 0.05 * i, gObs: Math.sin(i / 7) })) };
const reflections = [[0, 0, 1], [0, 0, 2], [1, 0, 0], [1, 0, 1], [1, 1, 0], [2, 0, 1]].map(([h, k, l]) => ({ h: h!, k: k!, l: l!, iObs: 50, sigma: 2 }));

const workspaces: Record<string, (s: StructureModel) => Workspace> = {
  powder: (s) => powderWorkspaceFrom(Powder.withPattern(Powder.withStructure(Powder.emptyPage(), s), pattern, { name: "d", text: "" }).session, null, DEFAULT_INSTRUMENT, false, { fitRange: null, displayUnit: null, manualPeakD: [] }),
  "single crystal": (s) => Crystal.workspaceOf(Crystal.singleCrystalPage(s, { id: "d", name: "d", radiation: { kind: "neutron", wavelength: 1.1 }, reflections }), { modulated: { kText: ["0", "0", "0"], ionState: {}, moment: 1, seed: 1, restarts: 8 } }),
  PDF: (s) => Pdf.workspaceOf(Pdf.pdfPage(s, gr)),
};
const NOTE = "1 atom in this project is almost on a special position and stays as saved: Fe1 is counted 6 times in the cell (on the special position: 2). Replacing the structure with its file may place it, but the model then starts again from that file.";

let root: Root | null = null;
afterEach(async () => { await act(async () => root?.unmount()); root = null; document.body.innerHTML = ""; vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
async function put(input: HTMLInputElement, text: string, name: string): Promise<void> {
  Object.defineProperty(input, "files", { value: [new File([text], name)], configurable: true });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
  await wait(400);
}

async function open(structure: StructureModel, ws: Workspace) {
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("no network"))));
  vi.spyOn(console, "info").mockImplementation(() => {});
  const saved: Blob[] = [];
  vi.spyOn(URL, "createObjectURL").mockImplementation((b) => { saved.push(b as Blob); return "blob:x"; });
  const host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(createElement(App)));
  const inputs = () => [...host.querySelectorAll<HTMLInputElement>("input[type=file]")];
  await put(inputs().find((i) => /json/.test(i.accept))!, serializeProject(projectFileFor({ structures: [structure], workspace: ws, title: "old" })), "old.json");
  const save = async (): Promise<ProjectFile> => {
    saved.length = 0;
    const b = [...host.querySelectorAll<HTMLButtonElement>("button")].find((x) => /^Save/.test((x.getAttribute("aria-label") ?? x.textContent ?? "").trim()))!;
    await act(async () => b.click());
    return parseProject(await saved[0]!.text());
  };
  return { host, inputs, save };
}

/** The project's workspace with a value of the user's on Fe1's B. */
const withB = (ws: Workspace): Workspace => ({ ...ws, refinement: { ...ws.refinement, parameters: ws.refinement.parameters.map((p) => (p.id === "B_Fe1" ? { ...p, value: 1.7 } : p)) } }) as Workspace;
const row = (f: ProjectFile, id: string): number | undefined => f.workspace.refinement.parameters.find((p) => p.id === id)?.value;

describe.each(Object.keys(workspaces))("a %s project with an atom at 0.333, 0.667", (page) => {
  it.each([["a CIF", 1], ["a SHELX file", 1 / 3]] as const)("from %s: opens as saved and says so; its file in its place puts the atom on 1/3, 2/3 with the file's occupancy and starts the model again", async (_from, occupancy) => {
    const s = asWritten(occupancy);
    const { host, inputs, save } = await open(s, withB(workspaces[page]!(s)));
    expect(host.textContent).toContain(NOTE);
    expect(host.textContent).not.toContain("from its own symmetry copy");
    const same = await save();
    expect(same.structures).toEqual([s]);
    expect(row(same, "B_Fe1")).toBe(1.7);
    // The visible page's Structure card is the last one (the powder page stays mounted behind the others).
    const load = inputs().filter((i) => new RegExp(page === "single crystal" ? "^Load CIF" : "^Replace CIF").test(i.closest("label")?.textContent ?? "")).pop()!;
    await put(load, occupancy === 1 ? cif("0.333", "0.667") : INS, occupancy === 1 ? "x.cif" : "x.ins");
    expect(host.textContent).toContain("Placed 1 site exactly on its special position");
    expect(host.textContent).not.toContain("stays as saved");
    const placed = await save();
    expect(placed.structures).toHaveLength(1);
    expect(placed.structures[0]!.sites[0]!.position).toEqual([1 / 3, 2 / 3, 0.25]);
    expect(placed.structures[0]!.sites[0]!.occupancy).toBeCloseTo(1, 5);
    expect(row(placed, "B_Fe1")).toBeCloseTo(8 * Math.PI ** 2 * 0.005, 10);
  });
});

describe("the PDF page's own structure loads", () => {
  /** Fe1 to place; Al1, with two decimals, to warn about. */
  const two = cif("0.333", "0.667").replace(/O1 O.*\n/, "Al1 Al 0.33 0.67 0.75 0.005\n");
  const placed = (of = "") => `Placed 1 site exactly on its special position (x.cif rounds it): Fe1${of} moved 0.0023 Å.`;
  const near = (of = "") => `1 atom is almost on a special position: Al1${of}, 0.0400 Å from its own symmetry copy, is counted 6 times in the cell (on the special position: 2). Write its coordinates with more decimals, or ignore this if the atom is truly split.`;
  const click = async (host: HTMLElement, text: RegExp): Promise<void> => {
    const b = [...host.querySelectorAll<HTMLButtonElement>("button")].filter((x) => text.test((x.textContent ?? "").trim())).pop();
    expect(b, String(text)).toBeDefined();
    await act(async () => b!.click());
    await wait(50);
  };

  it("a local structure's: both lines, each atom marked as its", async () => {
    const { host, inputs, save } = await open(exact, workspaces.PDF!(exact));
    await click(host, /^Boxcar$/);
    await click(host, /^Correlation length/);
    await put(inputs().find((i) => /local|load cif/i.test(`${i.getAttribute("aria-label")} ${i.closest("label")?.textContent}`))!, two, "x.cif");
    expect(host.textContent).toContain(`${placed(" (local structure)")} ${near(" (local structure)")}`);
    const ws = (await save()).workspace;
    expect(ws.technique === "pdf" && ws.localStructure?.structure.sites[0]!.position).toEqual([1 / 3, 2 / 3, 0.25]);
  });

  it("a parent structure's: both lines", async () => {
    // The page's structure is the parent with Fe1 moved along z.
    const child = parseCif(two.replace("0.333 0.667 0.25", "1/3 2/3 0.26").replace("0.33 0.67", "1/3 2/3"), "child");
    const { host, inputs } = await open(child, workspaces.PDF!(child));
    await click(host, /^(3D|Structure)/);
    await click(host, /^Import/);
    await put(inputs().find((i) => i.getAttribute("aria-label") === "parent CIF file")!, two, "x.cif");
    expect(host.textContent).toContain(`${placed()} ${near()}`);
  });

  it("an opened project's local structure gets the warning too", async () => {
    const ws = { ...workspaces.PDF!(exact), localStructure: { name: "l", structure: parseCif(two, "l"), parameters: [], bindings: [] } } as Workspace;
    const { host } = await open(exact, ws);
    expect(host.textContent).toContain(near(" (local structure)"));
  });
});
