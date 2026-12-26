// @vitest-environment happy-dom
/**
 * New data after a project was opened: what the project holds for its own data
 * (fit, omissions, weights, radiation, range) does not go to them, whichever
 * page was open in between. Read from the project the app itself saves.
 */
import { afterEach, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { App } from "@/app/App";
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
import { gata4se8PdfExample } from "@/examples/gata4se8Pdf";

vi.setConfig({ testTimeout: 60_000 });
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class { observe(): void {} unobserve(): void {} disconnect(): void {} } as unknown as typeof ResizeObserver;

const site = (label: string, element: string, position: [number, number, number], bIso: number): StructureModel["sites"][number] => ({ label, element, position, occupancy: 1, adp: { kind: "isotropic", bIso } });
const structure: StructureModel = {
  id: "s", name: "Invented", cell: { a: 5.1, b: 6.2, c: 7.4, alpha: 90, beta: 90, gamma: 90 },
  spaceGroup: { hermannMauguin: "P 1", operations: [parseSymmetryOperation("x,y,z")] },
  sites: [site("Mn1", "Mn", [0.12, 0.2, 0.31], 0.5), site("O1", "O", [0.31, 0.62, 0.4], 0.9)],
};
const reflections = [-2, -1, 0, 1, 2].flatMap((h) => [-2, -1, 0, 1, 2].flatMap((k) => [-2, -1, 0, 1, 2].filter((l) => h || k || l).map((l) => ({ h, k, l, iObs: 40 + 7 * h + 3 * k + l, sigma: 2 }))));
const fitted = (params: readonly RefinementParameter[]): RefinementResult => ({ status: "converged", parameters: Object.fromEntries(params.map((p) => [p.id, p.value])), esd: {}, agreement: { rFactor: 0.0777 }, history: [] });

/** A project of each page with a fit and settings of its own. */
const projects: Record<"powder" | "crystal" | "pdf", Workspace> = {
  powder: (() => {
    const pattern = { id: "s-pattern", name: "old", xUnit: "twoTheta" as const, radiation: { kind: "neutron" as const, wavelength: 1.5 }, points: Array.from({ length: 300 }, (_, i) => ({ x: 20 + 0.2 * i, yObs: 100, sigma: 10 })) };
    const s = Powder.withPattern(Powder.withStructure(Powder.emptyPage(), structure), pattern, { name: "old", text: "" }).session;
    return powderWorkspaceFrom(s, fitted(s.powderParams), DEFAULT_INSTRUMENT, false, { fitRange: { min: 30, max: 50 }, displayUnit: null, manualPeakD: [2.5] });
  })(),
  crystal: (() => {
    const loaded = Crystal.singleCrystalPage(structure, { id: "s-hkl", name: "old", radiation: { kind: "neutron", wavelength: 1.1 }, reflections });
    const m = Crystal.withOmitted(Crystal.withRadiation(Crystal.withWeighting(loaded, { a: 0.123, b: 0.456 }), { probe: "xray" }), [{ h: 1, k: 0, l: 0 }]);
    return Crystal.workspaceOf({ ...m, result: fitted(m.params) }, { modulated: { kText: ["1/4", "0", "1/4"], ionState: {}, moment: 1, seed: 1, restarts: 8 } });
  })(),
  pdf: (() => {
    const m = Pdf.withFitRange(Pdf.pdfPage(structure, { id: "s-pdf", name: "old", scatteringType: "neutron", points: Array.from({ length: 200 }, (_, i) => ({ r: 1 + 0.05 * i, gObs: Math.sin(i / 7) })) }), { min: 2, max: 5 });
    return Pdf.workspaceOf({ ...m, result: fitted(m.params) });
  })(),
};
const rows = (n: number, f: (i: number) => string): string => Array.from({ length: n }, (_, i) => f(i)).join("\n") + "\n";
const files = {
  powder: () => new File([rows(400, (i) => `${(10 + 0.2 * i).toFixed(2)} ${(200 + 20 * Math.sin(i / 9)).toFixed(2)} 14.00`)], "new.xye"),
  crystal: () => new File([reflections.map((r) => [r.h, r.k, r.l].map((v) => String(v).padStart(4)).join("") + (300 - 11 * r.h + 5 * r.l).toFixed(2).padStart(8) + "2.00".padStart(8)).join("\n") + "\n   0   0   0    0.00    0.00\n"], "new.hkl"),
  pdf: () => new File([rows(300, (i) => `${(1 + 0.05 * i).toFixed(2)} ${Math.cos(i / 5).toFixed(4)}`)], "new.gr"),
};
type Page = keyof typeof files;

/** On the open page: the powder page stays mounted, hidden, beside the others. */
const shown = (e: HTMLElement | null): boolean => e === null || (e.style.display !== "none" && shown(e.parentElement));

let root: Root | null = null;
afterEach(async () => { await act(async () => root?.unmount()); root = null; document.body.innerHTML = ""; vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function app() {
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("no network"))));
  const said: string[] = [];
  vi.spyOn(console, "info").mockImplementation((t: unknown) => { said.push(String(t)); });
  const saved: Blob[] = [];
  vi.spyOn(URL, "createObjectURL").mockImplementation((b) => { saved.push(b as Blob); return "blob:x"; });
  const host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(createElement(App)));
  const put = async (accept: RegExp, file: File): Promise<void> => {
    const input = [...host.querySelectorAll<HTMLInputElement>("input[type=file]")].find((i) => accept.test(i.accept) && shown(i.parentElement))!;
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    said.length = 0;
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    const pause = (): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    for (let i = 0; i < 500 && !said.some((t) => /Loaded|Opened project/.test(t)); i++) await pause();
    expect(said.join("\n")).toMatch(/Loaded|Opened project/);
    await pause();
  };
  return {
    open: (ws: Workspace) => put(/json/, new File([serializeProject(projectFileFor({ structures: [structure], workspace: ws, title: "old" }))], "old.materia.json")),
    cif: (file: File) => put(/cif/, file),
    demo: () => act(async () => { [...host.querySelectorAll("button")].find((b) => b.textContent!.includes("X-ray G(r)"))!.click(); }),
    instrument: (file: File) => put(/instprm/, file),
    reflections: (file: File) => put(/[.]dat/, file),
    load: (page: Page) => put(/[.]dat/, files[page]()),
    save: async (): Promise<ProjectFile> => {
      saved.length = 0;
      await act(async () => [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => /save project/i.test(`${b.title} ${b.getAttribute("aria-label") ?? ""}`))!.click());
      return JSON.parse(await saved[0]!.text()) as ProjectFile;
    },
  };
}

/** What a page holds beside its data and rows. */
function own(ws: Workspace): Record<string, unknown> {
  const fit = ws.refinement.lastResult?.agreement;
  if (ws.technique === "singleCrystal") return { data: ws.dataset.name, fit, omitted: ws.omitted ?? [], weighting: ws.weighting, probe: ws.probe ?? ws.dataset.radiation.kind };
  if (ws.technique === "pdf") return { data: ws.pattern.name, fit, range: ws.fitRange };
  return { data: ws.pattern.name, fit, range: ws.fitRange, peaks: ws.manualPeaks ?? [] };
}
const fresh = new Map<Page, Record<string, unknown>>();
/** The new file on a page that never had a project's data: the right answer. */
async function freshly(page: Page): Promise<Record<string, unknown>> {
  if (!fresh.has(page)) {
    const a = await app();
    await a.cif(new File([CIF], "s.cif"));
    await a.load(page);
    fresh.set(page, own((await a.save()).workspace));
    await act(async () => root?.unmount());
    document.body.innerHTML = "";
  }
  return fresh.get(page)!;
}
const CIF = `data_s
_cell_length_a 5.1
_cell_length_b 6.2
_cell_length_c 7.4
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
Mn1 Mn 0.12 0.2 0.31 0.5
O1 O 0.31 0.62 0.4 0.9
`;

const pages: Page[] = ["powder", "crystal", "pdf"];
const orders = pages.flatMap((of) => [[], ...pages.filter((p) => p !== of).map((p) => [p])].map((between) => ({ of, between, way: between[0] ?? "nothing" })));

it.each(orders)("a $of project, $way in between, then new $of data: they come without the project's fit and settings", async ({ of, between }) => {
  const right = await freshly(of);
  const a = await app();
  await a.open(projects[of]);
  expect(own((await a.save()).workspace)).toMatchObject({ data: "old", fit: { rFactor: 0.0777 } });
  for (const page of between) await a.load(page);
  await a.load(of);
  // On the crystal page itself another file keeps the page's weights and probe (withDataset), as without a project.
  const kept = of === "crystal" && between.length === 0 ? { weighting: { a: 0.123, b: 0.456 }, probe: "xray" } : {};
  expect(own((await a.save()).workspace)).toEqual({ ...right, ...kept });
});

it.each(pages)("a %s project opens with its fit and settings", async (of) => {
  const a = await app();
  await a.open(projects[of]);
  expect(own((await a.save()).workspace)).toEqual(own(projects[of]));
});

it.each(["crystal", "pdf"] as const)("a %s project whose data were loaded before its structure (another id): new data on the open page do as after any project, without the old fit", async (of) => {
  const ws = projects[of];
  const refined = ws.refinement.parameters.find((p) => p.id.startsWith("B_"))!.id;
  // The PDF page's own setting that new data keep: one U per site, or the tensor.
  const settings = of === "pdf" ? { adpModel: "anisotropic" as const } : {};
  const refinement = { ...ws.refinement, parameters: ws.refinement.parameters.map((p) => (p.id === refined ? { ...p, value: 0.777 } : p)) };
  const saved = async (id: string): Promise<Workspace> => {
    const a = await app();
    await a.open(ws.technique === "singleCrystal" ? { ...ws, refinement, dataset: { ...ws.dataset, id } } : ws.technique === "pdf" ? { ...ws, ...settings, refinement, pattern: { ...ws.pattern, id } } : ws);
    await a.load(of);
    const after = (await a.save()).workspace;
    await act(async () => root?.unmount());
    document.body.innerHTML = "";
    return after;
  };
  const before = await saved(of === "crystal" ? "empty-hkl" : "empty-pdf");
  // The PDF page builds its rows afresh for new data and keeps its settings; the crystal page keeps the refined values too.
  if (of === "crystal") expect(before.refinement.parameters.find((p) => p.id === refined)?.value).toBe(0.777);
  expect(before.refinement.lastResult).toBeUndefined();
  const usual = await saved(of === "crystal" ? "s-hkl" : "s-pdf");
  expect(own(before)).toEqual(own(usual));
  expect(before).toMatchObject(settings);
  expect(before.refinement.parameters).toEqual(usual.refinement.parameters);
});

const NEUTRON = "! invented\nJOBT NEUT\nPROF     7         0.0354      0.0000      0.0000\nWAVE       2.5240      2.5240      1.0000\nGEOM DEBY\nTHRG      10.0000      0.2000     90.0000\n!    U-inst      V-inst      W-inst      X-inst     Y-inst     Z-inst\n     1.61421    -1.07738     0.36345     0.00000     0.00000     0.00000\n";
const xrayCif = async (): Promise<File> => new File([`data_new\n_diffrn_radiation_wavelength 0.71073\n_diffrn_radiation_type MoK\\a\n_shelx_hkl_file\n;\n${await files.crystal().text()};\n`], "xray.cif");

it.each([true, false])("reflections whose CIF names X-rays are X-ray data although a neutron powder instrument is loaded (after a project: %s)", async (project) => {
  const a = await app();
  if (project) await a.open(projects.crystal);
  else await a.cif(new File([CIF], "s.cif"));
  await a.load("powder");
  await a.instrument(new File([NEUTRON], "d1b.irf"));
  await a.reflections(await xrayCif());
  const ws = (await a.save()).workspace;
  expect(ws.technique === "singleCrystal" && ws.dataset.radiation).toMatchObject({ kind: "xray", wavelength: 0.71073 });
  expect(own(ws)).toMatchObject({ data: "xray.cif", probe: "xray" });
});

it("reflections that name no radiation take the loaded instrument's", async () => {
  const a = await app();
  await a.cif(new File([CIF], "s.cif"));
  await a.load("powder");
  await a.instrument(new File([NEUTRON.replace("NEUT", "XR")], "tube.irf"));
  await a.load("crystal");
  expect(own((await a.save()).workspace)).toMatchObject({ probe: "xray" });
});

it("the PDF demo's values do not go to a G(r) loaded on its page", async () => {
  const a = await app();
  await a.demo();
  await a.load("pdf");
  const { pattern, refinement } = (await a.save()).workspace as Extract<Workspace, { technique: "pdf" }>;
  expect(pattern.name).toBe("new");
  expect(refinement.parameters).toEqual(Pdf.pdfPage(gata4se8PdfExample().structure, pattern).params);
});

const INS = "TITL invented\nCELL 0.71073 5.1 6.2 7.4 90 90 90\nZERR 1 0 0 0 0 0 0\nLATT -1\nSFAC Mn O\nUNIT 1 1\nFVAR 1\nMN1 1 0.12 0.2 0.31 11 0.01\nO1 2 0.31 0.62 0.4 11 0.01\nHKLF 4\nEND\n";

it("reflections, then a SHELX .ins, then reflections: X-rays at the .ins wavelength, as the page says", async () => {
  const a = await app();
  await a.load("crystal");
  await a.cif(new File([INS], "s.ins"));
  await a.load("crystal");
  expect(own((await a.save()).workspace)).toMatchObject({ data: "new.hkl", probe: "xray" });
});

it("reflections, then their structure, then a CIF that names X-rays: X-rays", async () => {
  const a = await app();
  await a.load("crystal");
  await a.cif(new File([CIF], "s.cif"));
  await a.reflections(await xrayCif());
  expect(own((await a.save()).workspace)).toMatchObject({ data: "xray.cif", probe: "xray" });
});
