// @vitest-environment happy-dom
/**
 * What a SHELX .ins says (its CELL wavelength, its HKLF, its name and its notes) is used while the structure on the
 * page is that file's, and no longer. The whole app; the wavelength is read from the project the app itself saves,
 * the notes from what the Agent is given. Invented crystals.
 */
import { afterEach, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { App } from "@/app/App";
import type { AgentHost } from "@/agent/executor";
import type { ProjectFile } from "@/core/project/types";

const agent = vi.hoisted(() => ({ host: null as unknown }));
vi.mock("@/agent/useAgent", async (original) => {
  const real = await original<typeof import("@/agent/useAgent")>();
  return { ...real, useAgent: (...args: Parameters<typeof real.useAgent>) => { agent.host = args[0]; return real.useAgent(...args); } };
});
vi.setConfig({ testTimeout: 60_000 });
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class { observe(): void {} unobserve(): void {} disconnect(): void {} } as unknown as typeof ResizeObserver;

const insText = (title: string, wavelength: number, a: number, hklf: number, atom = "MN1 1 0.12 0.2 0.31 11 0.01", latt = -1): string =>
  `TITL ${title} in P1\nCELL ${wavelength} ${a} 6.2 7.4 90 90 90\nZERR 1 0 0 0 0 0 0\nLATT ${latt}\nSFAC MN O\nUNIT 1 1\nEXTI 0.02\nFVAR 1 0.0004\n${atom}\nO1 2 0.31 0.62 0.4 11 0.01\nHKLF ${hklf}\nEND\n`;
const cifText = (name: string, a: number): string => `data_${name}
_cell_length_a ${a}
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
Fe1 Fe 0.12 0.2 0.31 0.5
O1 O 0.31 0.62 0.4 0.9
`;
const list = [-2, -1, 0, 1, 2].flatMap((h) => [-2, -1, 0, 1, 2].flatMap((k) => [-2, -1, 0, 1, 2].filter((l) => h || k || l).map((l) => ({ h, k, l, i: 300 - 11 * h + 5 * l }))));
const pad = (v: number | string, n: number): string => String(v).padStart(n);
const HKL = `${list.map((r) => pad(r.h, 4) + pad(r.k, 4) + pad(r.l, 4) + pad(r.i.toFixed(2), 8) + pad("2.00", 8) + pad(1, 4)).join("\n")}\n   0   0   0    0.00    0.00   0\n`;
const INT = `invented\n(3i4,2f10.2,i4)\n1.1 0 0\n${list.map((r) => pad(r.h, 4) + pad(r.k, 4) + pad(r.l, 4) + pad(r.i.toFixed(2), 10) + pad("2.00", 10) + pad(1, 4)).join("\n")}\n`;
const FCF = `data_m\nloop_\n_refln_index_h\n_refln_index_k\n_refln_index_l\n_refln_F_squared_meas\n_refln_F_squared_sigma\n${list.map((r) => `${r.h} ${r.k} ${r.l} ${r.i} 2`).join("\n")}\n`;
const POWDER = `${Array.from({ length: 400 }, (_, i) => `${(10 + 0.2 * i).toFixed(2)} ${(200 + 20 * Math.sin(i / 9)).toFixed(2)} 14.00`).join("\n")}\n`;
const PDF = `${Array.from({ length: 300 }, (_, i) => `${(1 + 0.05 * i).toFixed(2)} ${Math.cos(i / 5).toFixed(4)}`).join("\n")}\n`;

const shown = (e: HTMLElement | null): boolean => e === null || (e.style.display !== "none" && shown(e.parentElement));
const settle = (ms = 30): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
let root: Root | null = null;
const closeApp = async (): Promise<void> => { await act(async () => root?.unmount()); root = null; document.body.innerHTML = ""; };
afterEach(async () => { await closeApp(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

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
  await settle();
  const put = async (accept: RegExp, name: string, text: string, label = /./): Promise<string> => {
    const input = [...host.querySelectorAll<HTMLInputElement>("input[type=file]")].find((i) => accept.test(i.accept) && shown(i.parentElement) && label.test(i.parentElement!.textContent!));
    if (!input) throw new Error(`no input ${accept} ${label}`);
    Object.defineProperty(input, "files", { value: [new File([text], name)], configurable: true });
    said.length = 0;
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    const done = (): string | undefined => said.find((t) => /Loaded|Replaced|Added phase|Opened project|failed|Could not/.test(t));
    for (let i = 0; i < 300 && !done(); i++) {
      // A project opened over unsaved work: the window asks first.
      const discard = [...host.querySelectorAll<HTMLButtonElement>(".wb-close-dialog button")].find((b) => b.textContent === "Discard");
      if (discard) await act(async () => discard.click());
      await settle(20);
    }
    await settle();
    return done() ?? "nothing said";
  };
  const click = async (find: (b: HTMLButtonElement) => boolean, what: string): Promise<void> => {
    const b = [...document.querySelectorAll<HTMLButtonElement>("button")].find((x) => !x.disabled && shown(x) && find(x));
    if (!b) throw new Error(`no button: ${what}`);
    await act(async () => { b.click(); });
    await settle(60);
  };
  const save = async (): Promise<ProjectFile> => {
    saved.length = 0;
    await click((b) => /save project/i.test(`${b.title} ${b.getAttribute("aria-label") ?? ""}`), "Save");
    return JSON.parse(await saved[0]!.text()) as ProjectFile;
  };
  return {
    structure: (name: string, text: string) => put(/cif/, name, text, /^(?!Replace|Add)/),
    replace: (name: string, text: string) => put(/cif/, name, text, /^Replace CIF/),
    phase: (name: string, text: string) => put(/cif/, name, text, /^Add CIF/),
    data: (name: string, text: string) => put(/[.]dat/, name, text),
    open: (p: ProjectFile | string) => put(/json/, "old.materia.json", typeof p === "string" ? p : JSON.stringify(p)),
    step: (dir: "Back" | "Forward") => click((b) => b.title.startsWith(`${dir} one step`), dir),
    press: (text: RegExp) => click((b) => text.test(b.textContent!.trim()) || text.test(b.title), String(text)),
    weight: async (value: string): Promise<void> => {
      const input = host.querySelector<HTMLInputElement>('input[aria-label="WGHT a"]')!;
      await act(async () => { input.focus(); input.value = value; input.blur(); });
      await settle(60);
    },
    anisotropic: async (): Promise<void> => {
      await act(async () => { ((agent.host as AgentHost).port() as unknown as { setAnisotropicAdp: (on: boolean) => void }).setAnisotropicAdp(true); });
      await settle(60);
    },
    antisite: async (): Promise<void> => {
      await act(async () => { ((agent.host as AgentHost).port() as unknown as { addAntisite: (a: string, b: string) => void }).addAntisite("Mn1", "O1"); });
      await settle(60);
    },
    /** The .ins's instructions as the Agent reads them. */
    notes: (): readonly string[] | undefined => {
      const state = (agent.host as AgentHost).port()?.state();
      return state && "structureFile" in state ? (state.structureFile as readonly string[]) : undefined;
    },
    save,
  };
}
type A = Awaited<ReturnType<typeof app>>;

/** The .ins loaded first, and another one: their wavelengths are far from any default, and HKLF 5 refuses a bare .hkl. */
const alpha = (hklf = 4, atom?: string, latt?: number): string => insText("Alpha", 0.4, 5.1, hklf, atom, latt);
const beta = (hklf = 4): string => insText("Beta", 0.9, 8.3, hklf);
/** The same crystal as `alpha` in a CIF. */
const twin = cifText("Alpha", 5.1).replace("Fe1 Fe", "Mn1 Mn");
const keyOf = (structure: string, data: string): string => `${data} ${structure}`;
/** A project the app itself saves, made from this structure file and data. */
const made = new Map<string, ProjectFile>();
async function project(structure: string, data: "crystal" | "powder" | "pdf"): Promise<ProjectFile> {
  const key = keyOf(structure, data);
  if (!made.has(key)) {
    const a = await app();
    await a.structure(structure.startsWith("TITL") ? "old.ins" : "old.cif", structure);
    const [name, text] = ({ crystal: ["old.int", INT], powder: ["old.xye", POWDER], pdf: ["old.gr", PDF] } as const)[data];
    await a.data(name, text);
    made.set(key, await a.save());
    await closeApp();
  }
  return made.get(key)!;
}
const crystal = async (a: A) => { const w = (await a.save()).workspace; if (w.technique !== "singleCrystal") throw new Error(w.technique); return w; };
/** The saved project without its times. */
const timeless = (p: ProjectFile): string => JSON.stringify(p).replace(/"\d{4}-\d\d-\d\dT[^"]*"/g, '"t"');

/** What new files get: with an .ins in force its wavelength, without one the reader's default. */
async function expectInForce(a: A, wavelength: number | null): Promise<void> {
  const radiation = wavelength === null ? { kind: "neutron", wavelength: 1.54 } : { kind: "xray", wavelength };
  await a.data("bare.hkl", HKL);
  expect((await crystal(a)).dataset).toMatchObject({ name: "bare.hkl", radiation });
  const notes = a.notes();
  if (wavelength === null) expect(notes).toBeUndefined();
  else expect(notes!.join()).toMatch(/EXTI/);
  await a.data("bare.fcf", FCF);
  expect((await crystal(a)).dataset).toMatchObject({ name: "bare.fcf", radiation });
}
/** An .ins of HKLF 5 in force refuses a bare .hkl, as the main file and as the partner; a gone one does not. */
async function expectHklf5(a: A, inForce: boolean): Promise<void> {
  await a.data("run.int", INT);
  const partner = await a.data("run_mag.hkl", HKL);
  const main = await a.data("bare.hkl", HKL);
  for (const said of [partner, main]) expect(said).toMatch(inForce ? /failed: This is HKLF 5 data/ : /Loaded/);
  expect((await crystal(a)).dataset.name).toBe(inForce ? "run.int" : "bare.hkl");
}

type Way = (a: A, hklf: number) => Promise<unknown>;
type Made = Parameters<typeof project>;
const start = async (a: A, hklf: number): Promise<void> => { await a.structure("a.ins", alpha(hklf)); };
const withPowder = async (a: A, hklf: number): Promise<void> => { await start(a, hklf); await a.data("p.xye", POWDER); };

/** Projects opened after the .ins: the structure they were made from, and their data. */
const OPENED: Record<string, Made> = {
  "a crystal project of another crystal opened": [cifText("other", 8.3), "crystal"],
  "a powder project of another crystal opened": [cifText("other", 8.3), "powder"],
  "a PDF project of another crystal opened": [cifText("other", 8.3), "pdf"],
  "a project made from another .ins opened": [beta(), "crystal"],
  "a project that differs in its name alone opened": [twin.replace("data_Alpha", "data_Other"), "powder"],
  "a project that differs in its cell alone opened": [twin.replace("_length_a 5.1", "_length_a 5.2"), "powder"],
  "a project that differs in its symmetry alone opened": [twin.replace("'P 1'", "'P -1'").replace("x,y,z\n", "x,y,z\n-x,-y,-z\n"), "powder"],
  "a project that differs in a label alone opened": [twin.replace("Mn1 Mn", "Mn2 Mn"), "powder"],
  "a project that differs in an element alone opened": [twin.replace("Mn1 Mn", "Mn1 Fe"), "powder"],
};
const GONE: Record<string, Way> = {
  ...Object.fromEntries(Object.entries(OPENED).map(([name, of]) => [name, async (a: A, h: number) => { await start(a, h); await a.open(made.get(keyOf(...of))!); }])),
  "Back over the .ins to a CIF": async (a, h) => { await a.structure("o.cif", cifText("other", 8.3)); await a.data("p.xye", POWDER); await a.replace("a.ins", alpha(h)); await a.step("Back"); },
  "Back from a second .ins to the first": async (a, h) => { await withPowder(a, h); await a.replace("b.ins", beta(h)); await a.step("Back"); },
  "Replace CIF": async (a, h) => { await withPowder(a, h); await a.replace("o.cif", cifText("other", 8.3)); },
  "Close": async (a, h) => { await withPowder(a, h); await a.press(/^Close project/); await a.press(/^Discard/); },
};
const HELD: Record<string, { readonly wavelength?: number; readonly way: Way }> = {
  "nothing in between": { way: start },
  "a powder file and a PDF file": { way: async (a, h) => { await withPowder(a, h); await a.data("p.gr", PDF); } },
  "a refused project": { way: async (a, h) => { await start(a, h); expect(await a.open('{"schemaVersion": 1, "structures": []}')).toMatch(/failed/); } },
  "a refused .ins": { way: async (a, h) => { await withPowder(a, h); expect(await a.replace("bad.ins", "TITL x\nCELL 0.9 1 2\nEND\n")).toMatch(/failed/); } },
  "a too large .ins": { way: async (a, h) => { await withPowder(a, h); expect(await a.replace("big.ins", insText("Big", 0.9, 2e5, h))).toMatch(/failed.*too large/); } },
  "a too large CIF": { way: async (a, h) => { await withPowder(a, h); expect(await a.replace("big.cif", cifText("big", 2e5))).toMatch(/failed.*too large/); } },
  "a phase added": { way: async (a, h) => { await withPowder(a, h); await a.phase("o.cif", cifText("other", 8.3)); } },
  "a refinement": { way: async (a, h) => { await start(a, h); await a.data("r.int", INT); await a.press(/^Refine structure/); await vi.waitFor(async () => expect((await crystal(a)).refinement.lastResult).toBeDefined(), { timeout: 20_000, interval: 100 }); } },
  "a changed weight, Back and Forward": { way: async (a, h) => { await start(a, h); await a.data("r.int", INT); await a.weight("0.05"); await a.step("Back"); await a.step("Forward"); } },
  "its own project saved and opened again": { way: async (a, h) => { await withPowder(a, h); await a.open(await a.save()); } },
  "antisite and anisotropic atoms, saved and opened again": { way: async (a, h) => { await withPowder(a, h); await a.antisite(); await a.anisotropic(); await a.open(await a.save()); } },
  "Back to a step that places a tied atom on its axis": { way: async (a, h) => { await a.structure("a.ins", alpha(h, "MN1 1 20.9999 0 0 10.5 0.01", 1)); await a.data("r.int", INT); await a.weight("0.05"); await a.step("Back"); } },
  "another .ins": { wavelength: 0.9, way: async (a, h) => { await withPowder(a, h); await a.replace("b.ins", beta(h)); } },
  "Back and Forward over the .ins": { way: async (a, h) => { await GONE["Back over the .ins to a CIF"]!(a, h); await a.step("Forward"); } },
};

it.each([...Object.keys(GONE), ...Object.keys(HELD)])("%s", async (name) => {
  if (OPENED[name]) await project(...OPENED[name]);
  const { way, wavelength = 0.4 } = HELD[name] ?? { way: GONE[name]!, wavelength: null };
  const a = await app();
  await way(a, 4);
  await expectInForce(a, wavelength);
  await closeApp();
  const five = await app();
  await way(five, 5);
  await expectHklf5(five, wavelength !== null);
});

it.each(["crystal", "powder", "pdf"] as const)("a %s project and a bare .hkl save the same project with an .ins loaded before as without", async (page) => {
  const old = await project(cifText("other", 8.3), page);
  const saved: string[] = [];
  for (const ins of [false, true]) {
    const a = await app();
    if (ins) await a.structure("a.ins", alpha());
    await a.open(old);
    await a.data("bare.hkl", HKL);
    saved.push(timeless(await a.save()));
    await closeApp();
  }
  expect(saved[1]).toBe(saved[0]);
});
