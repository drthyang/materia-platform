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
import { buildMagneticModel } from "@/core/magnetic/momentModel";
import { handoff } from "@/app/magneticStep";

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
  const put = async (accept: RegExp, file: File, says = /Loaded|Opened project/): Promise<void> => {
    const input = [...host.querySelectorAll<HTMLInputElement>("input[type=file]")].find((i) => accept.test(i.accept) && shown(i.parentElement))!;
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    said.length = 0;
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    const pause = (): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    for (let i = 0; i < 500 && !said.some((t) => says.test(t)); i++) await pause();
    expect(said.join("\n")).toMatch(says);
    await pause();
  };
  return {
    open: (ws: Workspace) => put(/json/, new File([serializeProject(projectFileFor({ structures: [structure], workspace: ws, title: "old" }))], "old.materia.json")),
    cif: (file: File) => put(/cif/, file),
    instrument: (file: File) => put(/instprm/, file),
    reflections: (file: File, says?: RegExp) => put(/[.]dat/, file, says),
    load: (page: Page) => put(/[.]dat/, files[page]()),
    openFile: (p: unknown) => put(/json/, new File([JSON.stringify(p)], "again.materia.json")),
    step: async (dir: "Back" | "Forward"): Promise<void> => {
      const button = [...host.querySelectorAll<HTMLButtonElement>(`button[title^="${dir} one step"]`)].find((b) => !b.disabled);
      expect(button, `${dir} one step`).toBeDefined();
      await act(async () => { button!.click(); await new Promise((r) => setTimeout(r, 50)); });
    },
    weight: async (value: string): Promise<void> => {
      const input = host.querySelector<HTMLInputElement>('input[aria-label="WGHT a"]')!;
      await act(async () => { input.focus(); input.value = value; input.blur(); });
      await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    },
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

it("a crystal project whose data were loaded before its structure (another id): new data on the open page start a fresh page, without the old fit and omissions", async () => {
  const right = await freshly("crystal");
  const ws = projects.crystal;
  if (ws.technique !== "singleCrystal") throw new Error("not a crystal project");
  const a = await app();
  await a.open({ ...ws, dataset: { ...ws.dataset, id: "empty-hkl" } });
  await a.load("crystal");
  expect(own((await a.save()).workspace)).toEqual(right);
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

it.each(["  _diffrn_radiation_probe neutron", "_DIFFRN_RADIATION_PROBE neutron", "_diffrn_radiation_probe\nneutron"])("a CIF that names neutrons beside a neutron instrument stays neutron data: %j", async (probe) => {
  const a = await app();
  await a.cif(new File([CIF], "s.cif"));
  await a.load("powder");
  await a.instrument(new File([NEUTRON], "d1b.irf"));
  await a.reflections(new File([(await (await xrayCif()).text()).replace("_diffrn_radiation_type MoK\\a", probe)], "n.cif"));
  expect(own((await a.save()).workspace)).toMatchObject({ data: "n.cif", probe: "neutron" });
});

it("reflections that name no radiation take the loaded instrument's", async () => {
  const a = await app();
  await a.cif(new File([CIF], "s.cif"));
  await a.load("powder");
  await a.instrument(new File([NEUTRON.replace("NEUT", "XR")], "tube.irf"));
  await a.load("crystal");
  expect(own((await a.save()).workspace)).toMatchObject({ probe: "xray" });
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

/** A reflection CIF with these radiation items. */
const named = async (name: string, ...items: string[]): Promise<File> => new File([(await (await xrayCif()).text()).replace("_diffrn_radiation_wavelength 0.71073\n_diffrn_radiation_type MoK\\a", items.join("\n"))], name);
const PROBE = "_diffrn_radiation_probe", WAVE = "_diffrn_radiation_wavelength";
const radiation = async (a: Awaited<ReturnType<typeof app>>): Promise<unknown[]> => {
  const ws = (await a.save()).workspace;
  if (ws.technique !== "singleCrystal") throw new Error("not the crystal page");
  return [ws.dataset.name, ws.probe ?? ws.dataset.radiation.kind, ws.wavelength ?? ("wavelength" in ws.dataset.radiation && ws.dataset.radiation.wavelength)];
};

it.each([true, false])("on the open crystal page each file that names its radiation sets it, and the next that names none gets what the page had (instrument: %s)", async (instrument) => {
  const a = await app();
  await a.cif(new File([CIF], "s.cif"));
  await a.load("powder");
  if (instrument) await a.instrument(new File([NEUTRON], "d1b.irf"));
  await a.load("crystal");
  expect(await radiation(a)).toEqual(["new.hkl", "neutron", 1.54]);
  await a.reflections(await xrayCif());
  expect(await radiation(a)).toEqual(["xray.cif", "xray", 0.71073]);
  await a.load("crystal");
  expect(await radiation(a)).toEqual(["new.hkl", "neutron", 1.54]);
});

it("a page opened on an X-ray CIF beside a neutron instrument: the next file gets its own radiation, or the instrument's", async () => {
  const a = await app();
  await a.cif(new File([CIF], "s.cif"));
  await a.load("powder");
  await a.instrument(new File([NEUTRON], "d1b.irf"));
  await a.reflections(await xrayCif());
  await a.reflections(await named("n.cif", `${WAVE} 2.524`, `${PROBE} neutron`));
  expect(await radiation(a)).toEqual(["n.cif", "neutron", 2.524]);
  await a.reflections(await xrayCif());
  await a.load("crystal");
  expect(await radiation(a)).toEqual(["new.hkl", "neutron", 1.54]);
});

it("where a file names half of its radiation, the notice says that the page or the instrument goes first", async () => {
  const a = await app();
  await a.cif(new File([CIF], "s.cif"));
  await a.reflections(await named("half.cif", `${WAVE} 1.3`));
  expect(document.body.textContent).toMatch(/assumed X-rays. Change the probe if that is wrong\.(?! The page's own)/);
  await a.reflections(await named("half.cif", `${WAVE} 1.4`));
  expect(document.body.textContent).toContain("The page's own setting or a loaded instrument file goes before that: check the probe on the page.");
});

it("a page opened on a neutron CIF beside a SHELX .ins: the next file that names nothing is neutron data at the .ins wavelength", async () => {
  const a = await app();
  await a.cif(new File([INS], "s.ins"));
  await a.reflections(await named("n.cif", `${WAVE} 2.524`, `${PROBE} neutron`));
  expect(await radiation(a)).toEqual(["n.cif", "neutron", 2.524]);
  await a.load("crystal");
  expect(await radiation(a)).toEqual(["new.hkl", "neutron", 0.71073]);
});

it("no word of the page going first where the page opens anew", async () => {
  const a = await app();
  await a.load("crystal");
  await a.cif(new File([CIF], "s.cif"));
  await a.reflections(await named("half.cif", `${WAVE} 1.3`));
  expect(document.body.textContent).toMatch(/assumed X-rays. Change the probe if that is wrong\.(?! The page's own)/);
});

/** Reflections, then a CIF that names X-rays: the page keeps what it had before for the next file. */
const namedAfterBare = async (): Promise<Awaited<ReturnType<typeof app>>> => {
  const a = await app();
  await a.cif(new File([CIF], "s.cif"));
  await a.load("crystal");
  await a.reflections(await xrayCif());
  expect(await radiation(a)).toEqual(["xray.cif", "xray", 0.71073]);
  return a;
};

it("after saving and opening, the next file that names none still gets what the page had", async () => {
  const project = await (await namedAfterBare()).save();
  await act(async () => root?.unmount());
  document.body.innerHTML = "";
  const a = await app();
  await a.openFile(project);
  expect(await radiation(a)).toEqual(["xray.cif", "xray", 0.71073]);
  await a.load("crystal");
  expect(await radiation(a)).toEqual(["new.hkl", "neutron", 1.54]);
});

it.each([{ steps: ["Back"] }, { steps: ["Back", "Forward"] }] as const)("after $steps, the next file that names none still gets what the page had", async ({ steps }) => {
  const a = await namedAfterBare();
  await a.weight("0.05");
  for (const step of steps) await a.step(step);
  const ws = (await a.save()).workspace;
  expect(ws.technique === "singleCrystal" && ws.weighting?.a).toBe(steps.length === 2 ? 0.05 : undefined);
  await a.load("crystal");
  expect(await radiation(a)).toEqual(["new.hkl", "neutron", 1.54]);
});

it("a CIF that names neutrons without a wavelength is neutron data, after another neutron CIF beside a SHELX .ins", async () => {
  const a = await app();
  await a.cif(new File([INS], "s.ins"));
  await a.reflections(await named("n.cif", `${WAVE} 2.524`, `${PROBE} neutron`));
  await a.reflections(await named("half.cif", `${PROBE} neutron`));
  expect(await radiation(a)).toEqual(["half.cif", "neutron", 1.54]);
});

it("a CIF that names X-rays without a wavelength is X-ray data beside a neutron instrument, and the notice says so", async () => {
  const a = await app();
  await a.cif(new File([CIF], "s.cif"));
  await a.load("powder");
  await a.instrument(new File([NEUTRON], "d1b.irf"));
  await a.reflections(await named("half.cif", `${PROBE} x-ray`));
  expect(document.body.textContent).toMatch(/assumed X-rays at 0.71073 Å \(Mo Kα\)\. Change it if that is wrong\.(?! A wavelength| The page's own)/);
  expect(await radiation(a)).toEqual(["half.cif", "xray", 0.71073]);
  await a.load("crystal");
  expect(await radiation(a)).toEqual(["new.hkl", "neutron", 1.54]);
});

const INT = `invented\n(3i4,2f8.2,i4,3f8.2)\n 1.0000 0 0\n${reflections.map((r) => [r.h, r.k, r.l].map((v) => String(v).padStart(4)).join("") + (300 - 11 * r.h + 5 * r.l).toFixed(2).padStart(8) + "2.00".padStart(8) + "   1").join("\n")}\n`;
it.each([
  { then: "a FullProf .int", saved: false, ins: true, file: async () => new File([INT], "new.int"), right: ["new.int", "neutron", 1] },
  { then: "a FullProf .int", saved: true, ins: false, file: async () => new File([INT], "new.int"), right: ["new.int", "neutron", 1] },
  { then: "a file that names nothing", saved: false, ins: true, file: async () => files.crystal(), right: ["new.hkl", "neutron", 0.71073] },
  { then: "a file that names nothing, the .ins gone", saved: false, ins: false, file: async () => files.crystal(), right: ["new.hkl", "neutron", 1.54] },
  { then: "a file that names nothing, the .ins gone", saved: true, ins: false, file: async () => files.crystal(), right: ["new.hkl", "neutron", 1.54] },
])("a neutron CIF beside a SHELX .ins, then $then (saved and opened: $saved): its own radiation", async ({ saved, ins, file, right }) => {
  let a = await app();
  await a.cif(new File([INS], "s.ins"));
  await a.reflections(await named("n.cif", `${WAVE} 2.524`, `${PROBE} neutron`));
  if (saved) {
    const project = await a.save();
    await act(async () => root?.unmount());
    document.body.innerHTML = "";
    a = await app();
    await a.openFile(project);
  } else if (!ins) await a.cif(new File([CIF], "s.cif"));
  await a.reflections(await file());
  expect(await radiation(a)).toEqual(right);
});

it("two neutron CIFs beside a SHELX .ins, the second without a wavelength, then a file that names nothing: neutrons at the .ins wavelength", async () => {
  const a = await app();
  await a.cif(new File([INS], "s.ins"));
  await a.reflections(await named("n.cif", `${WAVE} 2.524`, `${PROBE} neutron`));
  await a.reflections(await named("half.cif", `${PROBE} neutron`));
  await a.load("crystal");
  expect(await radiation(a)).toEqual(["new.hkl", "neutron", 0.71073]);
});

it("the notice names the page's setting beside an instrument, and for a magnetic partner file", async () => {
  const a = await app();
  await a.cif(new File([CIF], "s.cif"));
  await a.load("powder");
  await a.instrument(new File([NEUTRON], "d1b.irf"));
  await a.reflections(await named("half.cif", `${WAVE} 1.3`));
  const first = "The page's own setting or a loaded instrument file goes before that";
  expect(document.body.textContent).toContain(first);
  await a.reflections(await named("full.cif", `${WAVE} 1.3`, `${PROBE} neutron`));
  expect(document.body.textContent).not.toContain(first);
  await a.reflections(await named("half_mag.cif", `${WAVE} 1.3`));
  expect(document.body.textContent).toContain(first);
});

/** The page's own switch and wavelength box. */
const press = async (label: string): Promise<void> => {
  const button = [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === label && shown(b))!;
  await act(async () => { button.click(); await new Promise((r) => setTimeout(r, 50)); });
};
const type = async (value: string): Promise<void> => {
  const input = [...document.querySelectorAll<HTMLInputElement>("label input")].find((i) => i.parentElement!.textContent === "λÅ" && shown(i))!;
  await act(async () => { input.focus(); input.value = value; input.blur(); await new Promise((r) => setTimeout(r, 50)); });
};

it.each([false, true])("a wavelength typed for X-rays stays with X-rays, one typed for neutrons with neutrons (saved and opened between the steps: %s)", async (between) => {
  let a = await app();
  const on = async (): Promise<unknown[]> => {
    const now = await radiation(a);
    if (between) {
      const project = await a.save();
      await act(async () => root?.unmount());
      document.body.innerHTML = "";
      a = await app();
      await a.openFile(project);
      expect(await radiation(a)).toEqual(now);
    }
    return now;
  };
  await a.cif(new File([CIF], "s.cif"));
  await a.load("crystal");
  await type("1.1");
  expect(await on()).toEqual(["new.hkl", "neutron", 1.1]);
  await a.reflections(await named("half.cif", `${PROBE} x-ray`));
  expect(await on()).toEqual(["half.cif", "xray", 0.71073]);
  await type("0.5");
  expect(await on()).toEqual(["half.cif", "xray", 0.5]);
  await a.reflections(await named("half.cif", `${PROBE} x-ray`));
  expect(await on()).toEqual(["half.cif", "xray", 0.5]);
  await a.load("crystal");
  expect(await on()).toEqual(["new.hkl", "neutron", 1.1]);
  await press("X-ray");
  expect(await on()).toEqual(["new.hkl", "xray", 0.5]);
  await press("Neutron");
  expect(await on()).toEqual(["new.hkl", "neutron", 1.1]);
});

it.each([[`${WAVE} 0.56`, 0.56], ["", 0.71073]])("a page opened on an X-ray CIF (%s): a bare file is X-ray data at that wavelength, a FullProf .int neutron data", async (wave, right) => {
  const a = await app();
  await a.cif(new File([CIF], "s.cif"));
  await a.reflections(await named("x.cif", wave, `${PROBE} x-ray`));
  await a.load("crystal");
  expect(await radiation(a)).toEqual(["new.hkl", "xray", right]);
  await a.reflections(new File([INT], "new.int"));
  expect(await radiation(a)).toEqual(["new.int", "neutron", 1]);
  await a.load("crystal");
  expect(await radiation(a)).toEqual(["new.hkl", "xray", right]);
});

it("an element without a neutron scattering length: the neutron file and the switch are refused by name, and the page stays", async () => {
  // Natural plutonium gets on the page with an X-ray powder project: a powder page on neutrons takes no such structure.
  const plutonium: StructureModel = { ...structure, sites: structure.sites.map((x) => (x.element === "Mn" ? { ...x, element: "Pu" } : x)) };
  const pattern = { id: "s-pattern", name: "old", xUnit: "twoTheta" as const, radiation: { kind: "xray" as const, wavelength: 0.71073, polarization: 0.5 }, points: Array.from({ length: 300 }, (_, i) => ({ x: 20 + 0.2 * i, yObs: 100, sigma: 10 })) };
  const session = { ...Powder.withPattern(Powder.withStructure(Powder.emptyPage(), structure), pattern, { name: "old", text: "" }).session, structure: plutonium };
  const workspace = powderWorkspaceFrom(session, null, DEFAULT_INSTRUMENT, false, { fitRange: null, displayUnit: null, manualPeakD: [] });
  const line = "MATERIA has no neutron scattering length for Pu, so neutrons cannot be used for this structure. Nothing on the page was changed";
  const neutrons = await named("n.cif", `${WAVE} 2.524`, `${PROBE} neutron`);
  const a = await app();
  await a.openFile(JSON.parse(serializeProject(projectFileFor({ structures: [plutonium], workspace, title: "pu" }))));
  const stays = async (change: () => Promise<void>): Promise<void> => {
    const before = JSON.stringify((await a.save()).workspace);
    await change();
    expect(document.body.textContent).toContain(line);
    expect(JSON.stringify((await a.save()).workspace)).toBe(before);
  };
  // Before the crystal page is open, then on it.
  await stays(() => a.reflections(neutrons, /failed/));
  await a.reflections(await xrayCif());
  expect(document.body.textContent).not.toContain(line);
  await stays(() => a.reflections(neutrons, /failed/));
  await a.reflections(await xrayCif());
  await stays(() => press("Neutron"));
  expect(await radiation(a)).toEqual(["xray.cif", "xray", 0.71073]);
});

it("a deuterated model on an X-ray CIF, by file and by hand: D scatters as H and stays D", async () => {
  const a = await app();
  await a.cif(new File([CIF.replace("O1 O", "D1 D")], "d.cif"));
  await a.load("crystal");
  await a.reflections(await xrayCif());
  expect(await radiation(a)).toEqual(["xray.cif", "xray", 0.71073]);
  await press("Neutron");
  await press("X-ray");
  const project = await a.save();
  expect(project.workspace.technique).toBe("singleCrystal");
  expect(JSON.stringify(project)).toContain('"element":"D"');
});

it("a magnetic model on X-rays: the page says that it is not used, keeps it, and has it again on neutrons, on Back and in a project", async () => {
  const line = "The magnetic model is not used with X-rays: it is kept as it is, left out of the calculation, and used again when the page is on neutrons.";
  const build = buildMagneticModel(structure, [0, 0, 0.5], ["Mn1"], structure.spaceGroup.operations, { moment: 2 });
  const { magnetic, params, bindings } = handoff(build, Object.fromEntries(build.params.map((p) => [p.id, 1.5])), null);
  const data = { id: "s-hkl", name: "old", radiation: { kind: "neutron" as const, wavelength: 1.1 }, reflections: reflections.flatMap((r) => [r, { ...r, l: r.l + 0.5, iObs: 3 }]) };
  const page = Crystal.withFixed(Crystal.withMagneticModel(Crystal.singleCrystalPage(structure, data), magnetic, params, bindings), [{ id: "scale", fixed: true }]);
  const a = await app();
  await a.open(Crystal.workspaceOf(page, { modulated: { kText: ["0", "0", "1/2"], ionState: {}, moment: 1, seed: 1, restarts: 8 } }));
  const model = async () => { const ws = (await a.save()).workspace as Extract<Workspace, { technique: "singleCrystal" }>; return JSON.stringify([ws.magnetic, ws.refinement.parameters.map(({ esd: _e, ...p }) => p)]); };
  const before = await model();
  const r1 = (): string => /([\d.]+ ?%)\s*R1/.exec(document.body.textContent!)![1]!;
  const [saysLine, there] = [() => document.body.textContent!.includes(line), r1()];
  expect(saysLine()).toBe(false);
  await press("X-ray");
  expect(saysLine()).toBe(true);
  expect(document.body.textContent).not.toContain("Mn1 M 1");
  expect(r1()).not.toBe(there);
  expect(await model()).toBe(before);
  await a.openFile(await a.save());
  expect([saysLine(), await model()]).toEqual([true, before]);
  await press("Neutron");
  expect([saysLine(), r1(), await model()]).toEqual([false, there, before]);
  await a.step("Back");
  expect(saysLine()).toBe(true);
});
