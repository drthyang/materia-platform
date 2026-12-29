// @vitest-environment happy-dom
/**
 * New data after a project was opened: the project's fit, omissions, weights and
 * range do not go to them, whichever page was open in between. New reflections
 * keep the project's probe and typed wavelength, for now on purpose. Read from
 * the project the app itself saves.
 */
import { afterEach, expect, it, vi } from "vitest";
import { act, createElement, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { App } from "@/app/App";
import { parseSymmetryOperation } from "@/core/crystal/symmetry";
import type { StructureModel } from "@/core/crystal/types";
import { INVERSION_TWIN } from "@/core/diffraction/types";
import { buildMagneticModel } from "@/core/magnetic/momentModel";
import { serializeProject } from "@/core/project/io";
import type { ProjectFile, Workspace } from "@/core/project/types";
import type { RefinementParameter, RefinementResult } from "@/core/refinement/types";
import { handoff } from "@/app/magneticStep";
import { powderWorkspaceFrom, projectFileFor } from "@/app/projectIo";
import * as Powder from "@/app/powderPage";
import * as Crystal from "@/app/singleCrystalPage";
import * as Pdf from "@/app/pdfPage";
import { DEFAULT_INSTRUMENT } from "@/app/powderSession";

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
type Answer = "Save" | "Discard" | "Cancel";
afterEach(async () => { await act(async () => root?.unmount()); root = null; document.body.innerHTML = ""; vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function app(strict = false) {
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("no network"))));
  const said: string[] = [];
  vi.spyOn(console, "info").mockImplementation((t: unknown) => { said.push(String(t)); });
  const saved: Blob[] = [];
  vi.spyOn(URL, "createObjectURL").mockImplementation((b) => { saved.push(b as Blob); return "blob:x"; });
  const host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(strict ? createElement(StrictMode, null, createElement(App)) : createElement(App)));
  const put = async (accept: RegExp, file: File, says = /Loaded|Opened project/, answer?: Answer): Promise<void> => {
    const input = [...host.querySelectorAll<HTMLInputElement>("input[type=file]")].find((i) => accept.test(i.accept) && shown(i.parentElement))!;
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    said.length = 0;
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    const pause = (): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    for (let i = 0; i < 500 && !said.some((t) => says.test(t)) && !host.querySelector(".wb-close-dialog"); i++) await pause();
    const dialog = host.querySelector(".wb-close-dialog");
    if (answer) {
      expect(dialog?.querySelector("#wb-close-title")?.textContent).toBe("Open another project?");
      expect(dialog?.querySelector("#wb-close-text")?.textContent).toMatch(/^The project on the page has changes/);
      const buttons = [...dialog!.querySelectorAll("button")];
      expect(buttons.map((b) => b.textContent)).toEqual(["Save", "Discard", "Cancel"]);
      await act(async () => buttons.find((b) => b.textContent === answer)!.click());
      expect(host.querySelector(".wb-close-dialog")).toBeNull();
      if (answer === "Cancel") return;
    } else expect(dialog).toBeNull();
    expect(said.join("\n")).toMatch(says);
    await pause();
  };
  return {
    open: (ws: Workspace, of = structure, answer?: Answer, accept = /json/) => put(accept, new File([serializeProject(projectFileFor({ structures: [of], workspace: ws, title: "old" }))], "old.materia.json"), /Opened project/, answer),
    saved,
    cif: (file: File, says?: RegExp) => put(/cif/, file, says),
    instrument: (file: File) => put(/instprm/, file),
    /** A file whose reading ends only when the returned function is called: another can land before it. */
    slowly: async (file: File): Promise<() => Promise<void>> => {
      const text = await file.text();
      let read!: (t: string) => void;
      const slow = Object.assign(new File([], file.name), { text: () => new Promise<string>((r) => { read = r; }) });
      const input = [...host.querySelectorAll<HTMLInputElement>("input[type=file]")].find((i) => /[.]dat/.test(i.accept) && shown(i.parentElement))!;
      Object.defineProperty(input, "files", { value: [slow], configurable: true });
      await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
      return async () => {
        said.length = 0;
        await act(async () => { read(text); await new Promise((r) => setTimeout(r, 20)); });
        await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
        expect(said.join("\n")).toContain(file.name);
      };
    },
    reflections: (file: File, says?: RegExp) => put(/[.]dat/, file, says),
    partner: (file: File) => put(/[.]dat/, file, /Loaded magnetic/),
    load: (page: Page) => put(/[.]dat/, files[page]()),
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
    alerts: (): string[] => [...host.querySelectorAll('[role="alert"] > span')].map((e) => e.textContent!),
    click: async (label: string, inAlert?: string) => {
      const within = inAlert ? [...host.querySelectorAll('[role="alert"]')].find((e) => e.textContent!.includes(inAlert))! : document;
      await act(async () => [...within.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === label || b.title.startsWith(label))!.click());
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
  if (ws.technique === "singleCrystal") return { data: ws.dataset.name, fit, omitted: ws.omitted ?? [], weighting: ws.weighting, probe: ws.probe, wavelength: ws.wavelength ?? ("wavelength" in ws.dataset.radiation && ws.dataset.radiation.wavelength) };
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

const FRESH = "The new data start from the structure. Earlier refined values and settings are only in a project file saved before.";
/** How often the notices say it. */
const saysFresh = (a: Awaited<ReturnType<typeof app>>): number => a.alerts().join("\n").split(FRESH).length - 1;

const pages: Page[] = ["powder", "crystal", "pdf"];
it.each([/json/, /[.]dat/])("opening a project through %s asks before replacing unsaved data", async (accept) => {
  const a = await app();
  await a.cif(new File([CIF], "s.cif"));
  await a.load("powder");
  await a.open(projects.pdf, structure, "Cancel", accept);
  expect(a.saved).toHaveLength(0);
  await a.open(projects.pdf, structure, "Save", accept);
  expect(JSON.parse(await a.saved[0]!.text()).workspace.technique).toBe("powder");
  expect((await a.save()).workspace.technique).toBe("pdf");
  await a.open(projects.crystal);
});

const orders = pages.flatMap((of) => [[], ...pages.filter((p) => p !== of).map((p) => [p])].map((between) => ({ of, between, way: between[0] ?? "nothing" })));

it.each(orders)("a $of project, $way in between, then new $of data: they come without the project's fit and settings", async ({ of, between }) => {
  const right = await freshly(of);
  const a = await app();
  await a.open(projects[of]);
  expect(own((await a.save()).workspace)).toMatchObject({ data: "old", fit: { rFactor: 0.0777 } });
  expect(saysFresh(a)).toBe(0);
  for (const page of between) {
    await a.load(page);
    expect(saysFresh(a), page).toBe(0); // the project held nothing for it
  }
  await a.load(of);
  // The powder page is never mounted anew; the others are, after another page.
  const starts = of !== "powder" && between.length > 0 ? 1 : 0;
  expect(saysFresh(a)).toBe(starts);
  // New reflections keep the project's probe; on the crystal page itself its weights too (withDataset), as without a project.
  const kept = of !== "crystal" ? {} : { probe: "xray", ...(between.length === 0 ? { weighting: { a: 0.123, b: 0.456 } } : {}) };
  expect(own((await a.save()).workspace)).toEqual({ ...right, ...kept });
  expect(saysFresh(a), "saving leaves it").toBe(starts);
  await a.load(of);
  expect(saysFresh(a), "a second file keeps what the page has").toBe(0);
});

it.each(pages)("a %s project opens with its fit and settings", async (of) => {
  const a = await app();
  await a.open(projects[of]);
  expect(own((await a.save()).workspace)).toEqual(own(projects[of]));
});

it.each(["crystal", "pdf"] as const)("a %s project whose data were loaded before its structure (another id): new data on the open page come without its fit and settings", async (of) => {
  const right = await freshly(of);
  const ws = projects[of];
  const early: Workspace = ws.technique === "singleCrystal" ? { ...ws, dataset: { ...ws.dataset, id: "empty-hkl" } } : ws.technique === "pdf" ? { ...ws, pattern: { ...ws.pattern, id: "empty-pdf" } } : ws;
  const a = await app();
  await a.open(early);
  await a.load(of);
  expect(own((await a.save()).workspace)).toEqual({ ...right, ...(of === "crystal" ? { probe: "xray" } : {}) });
  expect(saysFresh(a)).toBe(1);
  await a.open(early);
  expect(saysFresh(a), "the project opened again").toBe(0);
  await a.load(of);
  await a.click("Dismiss", FRESH);
  expect(saysFresh(a), "✕").toBe(0);
  await a.open(early, structure, "Discard");
  await a.load(of);
  expect(saysFresh(a)).toBe(1);
  await a.click("Close project");
  await a.click("Discard");
  expect(saysFresh(a), "Close").toBe(0);
  await a.cif(new File([CIF], "s.cif"));
  await a.load(of);
  expect(saysFresh(a), "no project before").toBe(0);
});

it.each(["crystal", "pdf"] as const)("a %s project, powder data, then new data with a row that cannot be read: one notice says both, once also under StrictMode; powder data take it away", async (of) => {
  const a = await app(true);
  await a.open(projects[of]);
  await a.load("powder");
  const text = of === "pdf" ? `${await files.pdf().text()}20.00 xx\n` : `h,k,l,I,sigma\n${reflections.map((r) => `${r.h},${r.k},${r.l},${r.iObs},2`).join("\n")}\n1,1,x,10,2\n`;
  await a.reflections(new File([text], of === "pdf" ? "new.gr" : "new.csv"));
  expect(saysFresh(a)).toBe(1);
  const both = [expect.stringMatching(/^The new data start from .* saved before\. Not every row was read of “new\./)];
  expect(a.alerts().slice(0, 1)).toEqual(both);
  if (of === "pdf") {
    await a.click("It is neutron data");
    expect(a.alerts()).toEqual(both);
  }
  await a.reflections(new File(["h,k,l,I,sigma\n1,1,x,10,2\n"], "refused.hkl"), /Data load failed/);
  expect(a.alerts()[0], "a refused file: its reason has no full stop, so it stands last").toMatch(/saved before\. Data load failed: .*[^.]$/);
  await a.load("powder");
  expect(saysFresh(a)).toBe(0);
});

it("the project's own reflections keep their fit and settings on Save, and on Back and Forward", async () => {
  const a = await app();
  await a.open(projects.crystal);
  await a.save();
  await a.weight("0.05");
  const before = own(projects.crystal), changed = own((await a.save()).workspace);
  expect(changed).toMatchObject({ weighting: { a: 0.05 } });
  await a.step("Back");
  expect(own((await a.save()).workspace)).toEqual(before);
  await a.step("Forward");
  expect(own((await a.save()).workspace)).toEqual(changed);
});

it("a magnetic partner file leaves the project's own reflections their fit and settings", async () => {
  const a = await app();
  await a.open(projects.crystal);
  await a.partner(new File([await files.crystal().text()], "new_mag.hkl"));
  const ws = (await a.save()).workspace;
  expect(own(ws)).toEqual(own(projects.crystal));
  expect(ws.technique === "singleCrystal" && ws.magneticDataset?.name).toBe("new_mag.hkl");
});

/** A crystal project with a fit, an omission and weights, its wavelength the file's or typed on the page. */
const crystalProject = (probe: "xray" | "neutron", wavelength: number, typed: boolean): Workspace => {
  const inFile = typed ? (probe === "xray" ? 0.71073 : 1.54) : wavelength;
  const loaded = Crystal.singleCrystalPage(structure, { id: "s-hkl", name: "old", radiation: probe === "xray" ? { kind: "xray", wavelength: inFile, polarization: 0.5 } : { kind: "neutron", wavelength: inFile }, reflections });
  const m = Crystal.withOmitted(Crystal.withWeighting(typed ? Crystal.withRadiation(loaded, { wavelength }) : loaded, { a: 0.123, b: 0.456 }), [{ h: 1, k: 0, l: 0 }]);
  return Crystal.workspaceOf({ ...m, result: fitted(m.params) }, { modulated: { kText: ["1/4", "0", "1/4"], ionState: {}, moment: 1, seed: 1, restarts: 8 } });
};
const reflectionCif = async (name: string, ...items: string[]): Promise<File> => new File([`data_new\n${items.join("\n")}\n_shelx_hkl_file\n;\n${await files.crystal().text()};\n`], name);
const newFiles = {
  "a bare hkl": async () => files.crystal(),
  "an X-ray CIF": () => reflectionCif("xray.cif", "_diffrn_radiation_wavelength 0.71073", "_diffrn_radiation_type MoK\\a"),
  "a neutron CIF": () => reflectionCif("n.cif", "_diffrn_radiation_wavelength 2.5", "_diffrn_radiation_probe neutron"),
};
const NEUTRON_IRF = "! invented\nJOBT NEUT\nPROF     7         0.0354      0.0000      0.0000\nWAVE       2.5240      2.5240      1.0000\nGEOM DEBY\nTHRG      10.0000      0.2000     90.0000\n!    U-inst      V-inst      W-inst      X-inst     Y-inst     Z-inst\n     1.61421    -1.07738     0.36345     0.00000     0.00000     0.00000\n";
/** Measured on main dbc25319, the same with and without the instrument: the wavelength (Å) of each new file. The probe is always the project's. */
const onMain = [
  { project: "X-rays, 0.56 Å from the file", probe: "xray", wavelength: 0.56, typed: false, right: { "a bare hkl": 1.54, "an X-ray CIF": 0.71073, "a neutron CIF": 2.5 } },
  { project: "X-rays, 0.56 Å typed", probe: "xray", wavelength: 0.56, typed: true, right: { "a bare hkl": 0.56, "an X-ray CIF": 0.56, "a neutron CIF": 0.56 } },
  { project: "neutrons, 1.1 Å from the file", probe: "neutron", wavelength: 1.1, typed: false, right: { "a bare hkl": 1.54, "an X-ray CIF": 0.71073, "a neutron CIF": 2.5 } },
  { project: "neutrons, 1.1 Å typed", probe: "neutron", wavelength: 1.1, typed: true, right: { "a bare hkl": 1.1, "an X-ray CIF": 1.1, "a neutron CIF": 1.1 } },
] as const;
const cases = onMain.flatMap((c) => (Object.keys(newFiles) as (keyof typeof newFiles)[]).flatMap((file) => [false, true].map((instrument) => ({ ...c, file, instrument, expected: c.right[file] }))));

it.each(cases)("a project on $project, powder data (neutron instrument: $instrument), then $file: the project's probe at $expected Å, and nothing of its fit", async ({ probe, wavelength, typed, file, instrument, expected }) => {
  const a = await app();
  await a.open(crystalProject(probe, wavelength, typed));
  await a.load("powder");
  if (instrument) await a.instrument(new File([NEUTRON_IRF], "invented.irf"));
  const next = await newFiles[file]();
  await a.reflections(next);
  expect(own((await a.save()).workspace)).toEqual({ data: next.name, fit: undefined, omitted: [], weighting: undefined, probe, wavelength: expected });
});

it.each(["crystal", "pdf"] as const)("a %s project, powder data, then other data under the file name of the project's: they come without its fit and settings", async (of) => {
  const right = await freshly(of);
  const ws = projects[of], name = right["data"] as string;
  const a = await app();
  await a.open(ws.technique === "singleCrystal" ? { ...ws, dataset: { ...ws.dataset, name } } : ws.technique === "pdf" ? { ...ws, pattern: { ...ws.pattern, name } } : ws);
  expect(own((await a.save()).workspace)).toMatchObject({ data: name, fit: { rFactor: 0.0777 } });
  await a.load("powder");
  await a.load(of);
  expect(own((await a.save()).workspace)).toEqual({ ...right, ...(of === "crystal" ? { probe: "xray" } : {}) });
});

it.each([
  { way: "PDF data in between", id: "s-hkl", between: ["pdf"] },
  { way: "nothing in between, its data loaded before its structure", id: "empty-hkl", between: [] },
] as const)("a project on X-rays, 0.56 Å typed, $way: new reflections take the probe and the typed wavelength, and nothing of its fit", async ({ id, between }) => {
  const ws = crystalProject("xray", 0.56, true);
  const a = await app();
  await a.open(ws.technique === "singleCrystal" ? { ...ws, dataset: { ...ws.dataset, id } } : ws);
  for (const page of between) await a.load(page);
  await a.load("crystal");
  expect(own((await a.save()).workspace)).toEqual({ data: "new.hkl", fit: undefined, omitted: [], weighting: undefined, probe: "xray", wavelength: 0.56 });
});

/** The same crystal with a C–H group, for a riding hydrogen. */
const withHydrogen: StructureModel = { ...structure, sites: [...structure.sites, site("C1", "C", [2.5 / 5.1, 0.5, 5.6 / 7.4], 1), site("C2", "C", [3.704 / 5.1, 2.405 / 6.2, 5.6 / 7.4], 1), site("C3", "C", [1.296 / 5.1, 2.405 / 6.2, 5.6 / 7.4], 1), site("H1", "H", [2.5 / 5.1, 4.05 / 6.2, 5.6 / 7.4], 1.2)] };
/** Every setting of the crystal page that a project can carry, changed; 0.56 Å typed. */
function everySetting(): Workspace {
  const build = buildMagneticModel(withHydrogen, [0, 0, 0], ["Mn1"], withHydrogen.spaceGroup.operations, { moment: 2 });
  const { magnetic, params, bindings } = handoff(build, Object.fromEntries(build.params.map((p) => [p.id, 1.5])), null);
  let m = Crystal.singleCrystalPage(withHydrogen, { id: "s-hkl", name: "old", radiation: { kind: "neutron", wavelength: 1.1 }, reflections });
  m = Crystal.withRadiation(m, { probe: "xray", wavelength: 0.56 });
  m = Crystal.withMagneticModel(m, magnetic, params, bindings);
  m = Crystal.withRiding(Crystal.withAdpModel(m, true), true).model;
  m = Crystal.withRestraints(Crystal.withTwinLaws(m, [INVERSION_TWIN]), [{ kind: "dfix", target: 1.39, sigma: 0.02, pairs: [{ from: "C1", to: "C2", op: 0, cell: [0, 0, 0] }] }]);
  m = Crystal.withResolution(Crystal.withOutlierFilter(Crystal.withMerged(m, true), { on: true, cutoffSigma: 5 }), { dMin: 1.2 });
  m = Crystal.withOmitted(Crystal.withWeighting(Crystal.withExtinctionModel(m, "bc-1-gaussian"), { a: 0.123, b: 0.456 }), [{ h: 1, k: 0, l: 0 }]);
  m = { ...m, params: m.params.map((p) => (p.kind === "positionShift" && !p.expression ? { ...p, value: 0.004 } : p)) };
  return Crystal.workspaceOf({ ...m, result: fitted(m.params) }, { modulated: { kText: ["1/4", "0", "1/4"], ionState: {}, moment: 1, seed: 1, restarts: 8 } });
}
/** What a saved crystal page holds of these settings. */
function settings(ws: Workspace): Record<string, unknown> {
  if (ws.technique !== "singleCrystal") throw new Error(ws.technique);
  const rows = ws.refinement.parameters;
  return {
    fit: ws.refinement.lastResult?.agreement?.rFactor, omitted: ws.omitted?.length ?? 0, weights: ws.weighting,
    movedPositions: rows.filter((p) => p.kind === "positionShift" && p.value !== 0).length,
    anisotropic: ws.adpModel === "anisotropic" || rows.some((p) => p.kind === "uAniso"),
    twinLaws: ws.twinLaws?.length ?? 0, riding: ws.riding?.length ?? 0, restraints: ws.restraints?.length ?? 0,
    filter: ws.outlierFilter, merged: ws.merged ?? false, range: ws.resolution, extinction: ws.extinctionModel,
    magnetic: ws.magnetic?.moments.length ?? 0, momentRows: rows.filter((p) => /moment/i.test(p.kind)).length,
  };
}

it("a crystal project with every setting changed, powder data, then new reflections: only its probe and typed wavelength go to them", async () => {
  const none = settings(Crystal.workspaceOf(Crystal.singleCrystalPage(withHydrogen, { id: "x", name: "x", radiation: { kind: "xray", wavelength: 0.56, polarization: 0.5 }, reflections }), { modulated: { kText: ["0", "0", "0"], ionState: {}, moment: 1, seed: 1, restarts: 8 } }));
  expect(none).toMatchObject({ fit: undefined, omitted: 0, weights: undefined, movedPositions: 0, anisotropic: false, twinLaws: 0, riding: 0, restraints: 0, merged: false, range: undefined, magnetic: 0, momentRows: 0 });
  const a = await app();
  await a.open(everySetting(), withHydrogen);
  const old = settings((await a.save()).workspace);
  for (const key of Object.keys(none)) expect(old[key], `the project has its own ${key}`).not.toEqual(none[key]);
  await a.load("powder");
  await a.load("crystal");
  const ws = (await a.save()).workspace;
  expect(settings(ws)).toEqual(none);
  expect(own(ws)).toMatchObject({ data: "new.hkl", probe: "xray", wavelength: 0.56 });
});

it("the notices after a project and powder data: a file without a wavelength and another probe; PDF data without a radiation, read again as neutron data", async () => {
  const a = await app();
  await a.open(projects.crystal);
  await a.load("powder");
  await a.reflections(await reflectionCif("n.cif", "_diffrn_radiation_probe neutron"));
  expect(a.alerts()).toEqual([
    `${FRESH} Read “n.cif”: The CIF names neutrons but gives no wavelength. MATERIA assumed λ 1.54 Å. Change it if that is wrong.`,
    "“n.cif” names neutrons, but the page is set to X-rays. If the file is right, switch the probe on the page.",
  ]);
  await a.open(projects.pdf, structure, "Discard");
  await a.load("powder");
  await a.load("pdf");
  expect(a.alerts()).toEqual([FRESH, expect.stringMatching(/^“new\.gr” names no radiation/)]);
  await a.click("It is neutron data");
  expect((await a.save()).workspace).toMatchObject({ technique: "pdf", pattern: { scatteringType: "neutron" } });
  expect(a.alerts()).toEqual([FRESH]);
  // Dismissed before the file is read again, it stays away.
  await a.open(projects.pdf);
  await a.load("powder");
  await a.load("pdf");
  // A structure file without operations is refused with the settings to pick from; its notice goes on Save, and the buttons with it.
  const uses = (): number => [...document.querySelectorAll("button")].filter((b) => /^Use F d -3 m/.test(b.textContent!)).length;
  await a.cif(new File([CIF.replace("P 1", "F d -3 m").replace(/loop_\n_symmetry_equiv_pos_as_xyz\nx,y,z\n/, "").replace(/(_length_[bc]) .*/g, "$1 5.1")], "fd3m.cif"), /CIF parse failed/);
  expect(uses()).toBe(2);
  await a.save();
  expect(a.alerts()[0]).toBe(FRESH);
  expect(uses()).toBe(0);
  await a.click("Dismiss", FRESH);
  await a.click("It is neutron data");
  expect(a.alerts()).toEqual([]);
});

it("without a project file: after Back, another page and new reflections, the page starts from the structure and says so", async () => {
  const a = await app();
  await a.cif(new File([CIF], "s.cif"));
  await a.load("crystal");
  await a.weight("0.05");
  await a.weight("0.07");
  await a.step("Back");
  expect(own((await a.save()).workspace)).toMatchObject({ weighting: { a: 0.05 } });
  await a.load("powder");
  await a.load("crystal");
  expect(own((await a.save()).workspace)["weighting"]).toBeUndefined();
  expect(saysFresh(a)).toBe(1);
});

/** A project with a setting that new data on its open page keep. */
const keeps = {
  crystal: { ws: projects.crystal, kept: (ws: Workspace) => ws.technique === "singleCrystal" && ws.weighting?.a === 0.123 },
  pdf: { ws: Pdf.workspaceOf(Pdf.withAdpModel(Pdf.pdfPage(structure, { id: "s-pdf", name: "old", scatteringType: "xray", points: Array.from({ length: 200 }, (_, i) => ({ r: 1 + 0.05 * i, gObs: Math.sin(i / 7) })) }), true)), kept: (ws: Workspace) => ws.refinement.parameters.some((p) => p.kind === "uAniso") },
};

it("new PDF data, then a project opened: read again as neutron data, the file keeps the project's settings", async () => {
  const a = await app();
  await a.open(keeps.pdf.ws);
  await a.load("powder");
  await a.load("pdf");
  expect(saysFresh(a)).toBe(1);
  await a.open(keeps.pdf.ws, structure, "Discard");
  await a.click("It is neutron data");
  const ws = (await a.save()).workspace;
  expect(ws).toMatchObject({ technique: "pdf", pattern: { name: "new", scatteringType: "neutron" } });
  expect(keeps.pdf.kept(ws)).toBe(true);
  expect(saysFresh(a)).toBe(0);
});

it("new PDF data, a setting changed, then Back: the line goes, and the file read again as neutron data does not bring it back", async () => {
  const a = await app();
  await a.open(keeps.pdf.ws);
  await a.load("powder");
  await a.load("pdf");
  expect(saysFresh(a)).toBe(1);
  const inputs = [...document.querySelectorAll<HTMLInputElement>("input")].filter(shown); // the cell a, fixed
  await act(async () => { inputs[inputs.findIndex((i) => i.value === "5.1") - 1]!.click(); await new Promise((r) => setTimeout(r, 50)); });
  await a.save(); // records the change as a step
  await a.step("Back");
  expect(saysFresh(a)).toBe(0);
  await a.click("It is neutron data");
  expect((await a.save()).workspace).toMatchObject({ technique: "pdf", pattern: { name: "new", scatteringType: "neutron" } });
  expect(saysFresh(a)).toBe(0);
});

it.each(["crystal", "pdf"] as const)("two %s files read at once: the second lands on the page the first one opened, and keeps what it has", async (of) => {
  const a = await app();
  await a.open(keeps[of].ws);
  await a.load("powder");
  const second = await a.slowly(new File([await files[of]().text()], of === "pdf" ? "slow.gr" : "slow.hkl"));
  await a.load(of);
  expect(saysFresh(a)).toBe(1);
  await second();
  expect(saysFresh(a)).toBe(0);
});

it.each(["crystal", "pdf"] as const)("a %s file whose reading began on the open project, landing after powder data: it comes without the project's settings", async (of) => {
  const { ws, kept } = keeps[of];
  const a = await app();
  await a.open(ws);
  const late = await a.slowly(new File([await files[of]().text()], of === "pdf" ? "late.gr" : "late.hkl"));
  await a.load("powder");
  await late();
  expect(kept((await a.save()).workspace)).toBe(false);
  expect(saysFresh(a)).toBe(1);
});
