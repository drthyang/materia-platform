// @vitest-environment happy-dom
/**
 * A reflection file that names another probe than the page calculates with: the page says so in one sentence.
 * Every case holds the text against the probe in the project the app itself saves.
 */
import { afterEach, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { App } from "@/app/App";
import type { LoadedReflections } from "@/app/loadData";
import type { ProjectFile } from "@/core/project/types";

vi.setConfig({ testTimeout: 60_000 });
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class { observe(): void {} unobserve(): void {} disconnect(): void {} } as unknown as typeof ResizeObserver;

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
const INS = "TITL invented\nCELL 0.71073 5.1 6.2 7.4 90 90 90\nZERR 1 0 0 0 0 0 0\nLATT -1\nSFAC Mn O\nUNIT 1 1\nFVAR 1\nMN1 1 0.12 0.2 0.31 11 0.01\nO1 2 0.31 0.62 0.4 11 0.01\nHKLF 4\nEND\n";
const NEUTRON_IRF = "! invented\nJOBT NEUT\nPROF     7         0.0354      0.0000      0.0000\nWAVE       2.5240      2.5240      1.0000\nGEOM DEBY\nTHRG      10.0000      0.2000     90.0000\n!    U-inst      V-inst      W-inst      X-inst     Y-inst     Z-inst\n     1.61421    -1.07738     0.36345     0.00000     0.00000     0.00000\n";
const list = [-2, -1, 0, 1, 2].flatMap((h) => [-2, -1, 0, 1, 2].flatMap((k) => [-2, -1, 0, 1, 2].filter((l) => h || k || l).map((l) => ({ h, k, l, i: 300 - 11 * h + 5 * l }))));
const HKL = `${list.map((r) => [r.h, r.k, r.l].map((v) => String(v).padStart(4)).join("") + r.i.toFixed(2).padStart(8) + "2.00".padStart(8)).join("\n")}\n   0   0   0    0.00    0.00\n`;
const LOOP = `loop_\n_refln_index_h\n_refln_index_k\n_refln_index_l\n_refln_F_squared_meas\n_refln_F_squared_sigma\n${list.map((r) => `${r.h} ${r.k} ${r.l} ${r.i} 2`).join("\n")}\n`;
const powder = (): File => new File([`${Array.from({ length: 400 }, (_, i) => `${(10 + 0.2 * i).toFixed(2)} ${(200 + 20 * Math.sin(i / 9)).toFixed(2)} 14.00`).join("\n")}\n`], "p.xye");
const bare = (name = "bare.hkl"): File => new File([HKL], name);
/** Reflections with these radiation items: the embedded .hkl of a CIF, or the loop of an .fcf. */
const file = (name: string, probe?: "x-ray" | "neutron", wavelength?: number, hkl = HKL): File => new File([
  `data_m\n${wavelength ? `_diffrn_radiation_wavelength ${wavelength}\n` : ""}${probe ? `_diffrn_radiation_probe ${probe}\n` : ""}${name.endsWith(".fcf") ? LOOP : `_shelx_hkl_file\n;\n${hkl};\n`}`,
], name);

const shown = (e: HTMLElement | null): boolean => e === null || (e.style.display !== "none" && shown(e.parentElement));
const settle = (ms = 50): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, ms)); });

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
  const start = (accept: RegExp, f: File, label = /./): void => {
    const input = [...host.querySelectorAll<HTMLInputElement>("input[type=file]")].find((i) => accept.test(i.accept) && shown(i.parentElement) && label.test(i.parentElement!.textContent!))!;
    Object.defineProperty(input, "files", { value: [f], configurable: true });
    said.length = 0;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const put = async (accept: RegExp, f: File, label = /./): Promise<string> => {
    await act(async () => { start(accept, f, label); });
    for (let i = 0; i < 500 && !said.some((t) => /Loaded|Opened project/.test(t)); i++) await settle(20);
    await settle();
    return said.find((t) => /Loaded|Opened project/.test(t))!;
  };
  const save = async (): Promise<ProjectFile> => {
    saved.length = 0;
    await act(async () => [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => /save project/i.test(`${b.title} ${b.getAttribute("aria-label") ?? ""}`))!.click());
    return JSON.parse(await saved[0]!.text()) as ProjectFile;
  };
  return {
    start,
    said: () => said,
    structure: (f = new File([CIF], "s.cif")) => put(/cif/, f),
    instrument: () => put(/instprm/, new File([NEUTRON_IRF], "d1b.irf")),
    data: (f: File) => put(/[.]dat/, f),
    partner: (f: File) => put(/./, f, /^(Load magnetic|Replace magnetic file)/),
    close: async (): Promise<void> => {
      await act(async () => { host.querySelector<HTMLButtonElement>('button[title^="Close project"]')!.click(); });
      await press("Discard");
    },
    open: (p: ProjectFile) => put(/json/, new File([JSON.stringify(p)], "again.materia.json")),
    alerts: (): string[] => [...host.querySelectorAll('[role="alert"] > span')].map((e) => e.textContent!),
    dismiss: (text: string) => act(async () => { [...host.querySelectorAll('[role="alert"]')].find((e) => e.textContent!.includes(text))!.querySelector<HTMLButtonElement>('button[title="Dismiss"]')!.click(); }),
    /** The probe and the wavelength the page calculates with, as it saves them. */
    page: async () => {
      const ws = (await save()).workspace;
      if (ws.technique !== "singleCrystal") throw new Error("not the crystal page");
      return { probe: ws.probe, wavelength: ws.wavelength ?? ("wavelength" in ws.dataset.radiation ? ws.dataset.radiation.wavelength : null) };
    },
    save,
  };
}
const step = async (dir: "Back" | "Forward"): Promise<void> => {
  const button = [...document.querySelectorAll<HTMLButtonElement>(`button[title^="${dir} one step"]`)].find((b) => !b.disabled);
  expect(button, `${dir} one step`).toBeDefined();
  await act(async () => { button!.click(); });
  await settle();
};
/** The reflection files the app remembers, read from React's own state: what no text on the page shows. */
const remembered = (): LoadedReflections[] => {
  const found: LoadedReflections[] = [];
  const host = document.body.lastElementChild as unknown as Record<string, { stateNode: { current: Fiber } }>;
  const walk = (f: Fiber | null): void => {
    if (!f) return;
    if (typeof f.type === "function") for (let h = f.memoizedState as Hook | null; h && typeof h === "object" && "next" in h; h = h.next) {
      const v = h.memoizedState as { nuclear?: LoadedReflections; partner?: LoadedReflections } | null;
      if (v && typeof v === "object") found.push(...[v.nuclear, v.partner].filter((l): l is LoadedReflections => !!l?.dataset && "kept" in l));
    }
    walk(f.child);
    walk(f.sibling);
  };
  walk(host[Object.keys(host).find((k) => k.startsWith("__reactContainer$"))!]!.stateNode.current);
  return found;
};
interface Hook { memoizedState: unknown; next: Hook | null }
interface Fiber { type: unknown; memoizedState: unknown; child: Fiber | null; sibling: Fiber | null }
type Driven = Awaited<ReturnType<typeof app>>;
const press = async (label: string): Promise<void> => {
  await act(async () => { [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === label && shown(b))!.click(); });
  await settle();
};
const typeWavelength = async (value: string): Promise<void> => {
  const input = [...document.querySelectorAll<HTMLInputElement>("label input")].find((i) => i.parentElement!.textContent === "λÅ" && shown(i))!;
  await act(async () => { input.focus(); input.value = value; input.blur(); });
  await settle();
};

const NAMES = { "x-ray": "X-rays", neutron: "neutrons" } as const;
const PAGE = { xray: "X-rays", neutron: "neutrons" } as const;
const sentence = (what: string, page: { probe: string }): string =>
  `${what}, but the page is set to ${PAGE[page.probe as "xray"]}. If the file is right, switch the probe on the page.`;
const about = (a: Driven): string[] => a.alerts().filter((t) => t.includes("the page is set to"));

/** The ways to a page on X-rays, and to one on neutrons. */
const ways: Record<string, { probe: "xray" | "neutron"; go: (a: Driven) => Promise<unknown> }> = {
  "the open page switched to X-rays": { probe: "xray", go: async (a) => { await a.structure(); await a.data(bare()); await press("X-ray"); } },
  "an opened X-ray project": { probe: "xray", go: async (a) => {
    await a.structure(); await a.data(bare()); await press("X-ray");
    await a.open(await a.save());
  } },
  "an X-ray project, then powder data": { probe: "xray", go: async (a) => { await ways["an opened X-ray project"]!.go(a); await a.data(powder()); } },
  "an open neutron page": { probe: "neutron", go: async (a) => { await a.structure(); await a.data(bare()); } },
  "a neutron instrument": { probe: "neutron", go: async (a) => { await a.structure(); await a.data(powder()); await a.instrument(); } },
};
const files = [["m.cif", "x-ray", 0.71073], ["m.cif", "neutron", 2.5], ["m.fcf", "x-ray", 0.71073], ["m.fcf", "neutron", 2.5]] as const;

it.each(Object.keys(ways).flatMap((way) => files.map(([name, probe, wavelength]) => ({ way, name, probe, wavelength }))))("$way, then $name naming $probe", async ({ way, name, probe, wavelength }) => {
  const a = await app();
  await ways[way]!.go(a);
  const status = await a.data(file(name, probe, wavelength));
  const alerts = about(a);
  const page = await a.page();
  expect(page).toEqual({ probe: ways[way]!.probe, wavelength });
  const format = name === "m.fcf" ? "fcf" : "shelx-cif";
  if ((probe === "x-ray") === (page.probe === "xray")) {
    expect(alerts).toEqual([]);
    expect(status).toBe(`[status] Loaded single-crystal “${name}” · 124 reflections [${format}] · ${probe === "x-ray" ? "X-ray" : "neutron"}, λ ${wavelength} Å, as the CIF names it. Merge report + F² refinement ready.`);
  } else {
    const says = sentence(`“${name}” names ${NAMES[probe]}`, page);
    expect(alerts).toEqual([says]);
    expect(status).toBe(`[status] Loaded single-crystal “${name}” · 124 reflections [${format}]. Merge report + F² refinement ready. ${says}`);
  }
});

it.each(files)("as the first reflections %s naming %s sets the page: no sentence", async (name, probe, wavelength) => {
  const a = await app();
  await a.structure();
  const status = await a.data(file(name, probe, wavelength));
  expect(a.alerts()).toEqual([]);
  expect(status).toContain("as the CIF names it");
  expect(await a.page()).toEqual({ probe: probe === "x-ray" ? "xray" : "neutron", wavelength });
});

it.each(Object.keys(ways))("%s, then a bare .hkl: no sentence", async (way) => {
  const a = await app();
  await ways[way]!.go(a);
  expect(await a.data(bare("next.hkl"))).toBe("[status] Loaded single-crystal “next.hkl” · 124 reflections [shelx]. Merge report + F² refinement ready.");
  expect(about(a)).toEqual([]);
});

it("the line follows the page's switch; dismissed, it is hidden until the next switch or load", async () => {
  const a = await app();
  await ways["an open neutron page"]!.go(a);
  const xray = file("x.cif", "x-ray", 0.71073);
  const line = [sentence("“x.cif” names X-rays", { probe: "neutron" })];
  await a.data(xray);
  expect(about(a)).toEqual(line);
  await press("X-ray");
  expect(about(a)).toEqual([]);
  await press("Neutron");
  expect(about(a)).toEqual(line);
  await a.dismiss("the page is set to");
  await typeWavelength("0.6");
  expect(about(a)).toEqual([]);
  await press("X-ray");
  await press("Neutron");
  expect(about(a)).toEqual(line);
  await a.dismiss("the page is set to");
  await a.data(xray);
  expect(about(a)).toEqual(line);
});

it("Back and Forward: the line is there wherever the file and the page differ, and nothing of it is saved", async () => {
  const a = await app();
  await ways["an open neutron page"]!.go(a);
  await a.data(file("x.cif", "x-ray", 0.71073));
  const line = about(a);
  expect(line).toHaveLength(1);
  await typeWavelength("0.6");
  await step("Back");
  expect(await a.page()).toEqual({ probe: "neutron", wavelength: 0.71073 });
  expect(about(a)).toEqual(line);
  await step("Forward");
  expect(about(a)).toEqual(line);
  await press("X-ray");
  expect(about(a)).toEqual([]);
  await step("Back");
  expect(about(a)).toEqual(line);
  expect(JSON.stringify(await a.save())).not.toMatch(/probeNamed|noWavelength|is set to/);
});

it("the next file, and a project opened over it, take the line away, also where the project holds the same data", async () => {
  const a = await app();
  await ways["an open neutron page"]!.go(a);
  await a.data(file("x.cif", "x-ray", 0.71073));
  const project = await a.save();
  expect(about(a)).toHaveLength(1);
  await a.data(bare());
  expect(about(a)).toEqual([]);
  await a.data(file("x.cif", "x-ray", 0.71073));
  expect(about(a)).toHaveLength(1);
  await act(async () => a.start(/json/, new File([JSON.stringify(project)], "again.materia.json")));
  await settle();
  await press("Discard");
  expect((await a.page()).probe).toBe("neutron");
  expect(about(a)).toEqual([]);
});

it("a file of the same name that names the other probe: the line follows the file loaded last", async () => {
  const a = await app();
  await ways["an open neutron page"]!.go(a);
  await a.data(file("s.cif", "x-ray", 0.71073));
  expect(about(a)).toHaveLength(1);
  await a.data(file("s.cif", "neutron", 0.71073));
  expect(about(a)).toEqual([]);
  await press("X-ray");
  expect(about(a)).toEqual([sentence("“s.cif” names neutrons", { probe: "xray" })]);
  await step("Back");
  expect(about(a)).toEqual([]);
  // The same for the partner, where Back does reach the earlier file: it is not remembered, and nothing wrong is said of it.
  await a.data(file("s_mag.cif", "x-ray", 0.71073));
  expect(about(a)).toHaveLength(1);
  await a.data(file("s_mag.cif", "neutron", 0.71073));
  expect(about(a)).toEqual([]);
  await step("Back");
  expect(about(a)).toEqual([]);
});

it.each([["x-ray", "an open neutron page"], ["neutron", "the open page switched to X-rays"]] as const)("a file that names %s without a wavelength on %s: the notice says the wavelength assumed, not a probe the page does not use", async (probe, way) => {
  const a = await app();
  await ways[way]!.go(a);
  await a.data(file("half.cif", probe));
  const wavelength = probe === "x-ray" ? 0.71073 : 1.54;
  const note = `Read “half.cif”: The CIF names ${NAMES[probe]} but gives no wavelength. MATERIA assumed λ ${wavelength} Å. Change it if that is wrong.`;
  const line = sentence(`“half.cif” names ${NAMES[probe]}`, { probe: ways[way]!.probe });
  expect(a.alerts()).toEqual([note, line]);
  await a.dismiss("the page is set to");
  expect(a.alerts()).toEqual([note]);
  await press(probe === "x-ray" ? "X-ray" : "Neutron");
  // The two agree: the reader's own words, as on main.
  expect(a.alerts()).toEqual([`Read “half.cif”: The CIF names ${NAMES[probe]} but gives no wavelength. MATERIA ${probe === "x-ray" ? "assumed X-rays at 0.71073 Å (Mo Kα). Change it if that is wrong" : "used neutrons at 1.54 Å"}.`]);
  await press(probe === "x-ray" ? "Neutron" : "X-ray");
  expect(a.alerts()).toEqual([note, line]);
  // Read last: saving takes the reader's notice away.
  expect(await a.page()).toEqual({ probe: ways[way]!.probe, wavelength });
});

it.each([["x-ray", "an open neutron page", 0.71073], ["neutron", "the open page switched to X-rays", 1.54]] as const)("a file that names %s without a wavelength on %s with a wavelength typed: none is said to be assumed", async (probe, way, assumed) => {
  const a = await app();
  await ways[way]!.go(a);
  await typeWavelength("0.9");
  await a.data(file("half.cif", probe));
  const none = `Read “half.cif”: The CIF names ${NAMES[probe]} but gives no wavelength.`;
  const some = `${none} MATERIA assumed λ ${assumed} Å. Change it if that is wrong.`;
  const line = sentence(`“half.cif” names ${NAMES[probe]}`, { probe: ways[way]!.probe });
  expect(a.alerts()).toEqual([none, line]);
  expect(await a.page()).toEqual({ probe: ways[way]!.probe, wavelength: 0.9 });
  // The same typed after the load, and with Back and Forward.
  await closeApp();
  const b = await app();
  await ways[way]!.go(b);
  await b.data(file("half.cif", probe));
  expect(b.alerts()).toEqual([some, line]);
  await typeWavelength("0.9");
  expect(b.alerts()).toEqual([none, line]);
  await step("Back");
  expect(b.alerts()).toEqual([some, line]);
  await step("Forward");
  expect(b.alerts()).toEqual([none, line]);
  expect((await b.page()).wavelength).toBe(0.9);
});

it("one file as the nuclear and again as the partner: the notice is the partner's, without a wavelength; as the nuclear again, with it", async () => {
  const a = await app();
  await ways["an open neutron page"]!.go(a);
  const line = sentence("“half.cif” names X-rays", { probe: "neutron" });
  const none = "Read “half.cif”: The CIF names X-rays but gives no wavelength.";
  const some = `${none} MATERIA assumed λ 0.71073 Å. Change it if that is wrong.`;
  await a.data(file("half.cif", "x-ray"));
  expect(a.alerts()).toEqual([some, line]);
  await a.partner(file("half.cif", "x-ray"));
  expect(a.alerts()).toEqual([none, line]);
  await a.data(file("half.cif", "x-ray"));
  expect(a.alerts()).toEqual([some, line]);
});

it("a time-of-flight page: neutrons of one wavelength are said, neutrons without one are no contradiction", async () => {
  const a = await app();
  await ways["an open neutron page"]!.go(a);
  await press("TOF");
  await a.data(file("n.cif", "neutron", 2.5));
  expect(about(a)).toEqual(["“n.cif” names neutrons of one wavelength, but the page is set to time-of-flight neutrons. If the file is right, switch the probe on the page."]);
  expect((await a.page()).probe).toBe("neutron-tof");
  // The page takes no wavelength from the file.
  await a.data(file("half.cif", "x-ray"));
  expect(a.alerts()).toEqual(["Read “half.cif”: The CIF names X-rays but gives no wavelength.", "“half.cif” names X-rays, but the page is set to time-of-flight neutrons. If the file is right, switch the probe on the page."]);
  await a.data(file("n.cif", "neutron"));
  expect(about(a)).toEqual([]);
});

it("the nuclear and the magnetic partner file each have their line", async () => {
  const a = await app();
  await ways["an open neutron page"]!.go(a);
  await a.data(file("x.cif", "x-ray", 0.71073));
  const [nuclear, partner] = [sentence("“x.cif” names X-rays", { probe: "neutron" }), sentence("“x_mag.cif” names X-rays", { probe: "neutron" })];
  const status = await a.data(file("x_mag.cif", "x-ray", 0.71073));
  expect(status).toMatch(/^\[status\] Loaded magnetic “x_mag\.cif” .*co-refinement ready\.$/);
  expect((await a.page()).probe).toBe("neutron");
  expect(about(a)).toEqual([nuclear, partner]);
  await a.dismiss(nuclear);
  expect(about(a)).toEqual([partner]);
  // The page calculates the partner with its own wavelength, so none is said to be assumed.
  await a.data(file("half_mag.cif", "x-ray"));
  expect(a.alerts()).toEqual(["Read “half_mag.cif”: The CIF names X-rays but gives no wavelength.", nuclear, sentence("“half_mag.cif” names X-rays", { probe: "neutron" })]);
  await step("Back");
  expect(about(a)).toEqual([nuclear]);
  await step("Forward");
  expect(about(a)).toEqual([nuclear, sentence("“half_mag.cif” names X-rays", { probe: "neutron" })]);
  await a.data(file("n_mag.cif", "neutron", 1.54));
  expect(about(a)).toEqual([nuclear]);
});

it("a bare .hkl after a SHELX .ins: no line, and the console message as on main", async () => {
  const a = await app();
  await a.structure(new File([INS], "s.ins"));
  const says = "[status] Loaded single-crystal “bare.hkl” · 124 reflections [shelx] · X-ray, λ 0.71073 Å, as the structure file's CELL gives it. Merge report + F² refinement ready.";
  expect(await a.data(bare())).toBe(says);
  await press("Neutron");
  expect(await a.data(bare())).toBe(says);
  expect((await a.page()).probe).toBe("neutron");
  expect(about(a)).toEqual([]);
});

it("Back to an earlier partner of the same name: nothing is said of it from the later one, whether the radiation or the number of rows tells them apart", async () => {
  const a = await app();
  await ways["an open neutron page"]!.go(a);
  const few = `${HKL.split("\n").slice(0, 60).join("\n")}\n   0   0   0    0.00    0.00\n`;
  for (const earlier of [file("s_mag.cif", "neutron", 0.71073), file("s_mag.cif", undefined, 0.71073, few)]) {
    await a.data(earlier);
    expect(about(a)).toEqual([]);
    await a.data(file("s_mag.cif", "x-ray", 0.71073));
    expect(about(a)).toHaveLength(1);
    await step("Back");
    expect(about(a)).toEqual([]);
  }
});

/** An .fcf of this many rows, without σ; from F where `f`. */
const many = (name: string, probe: string, rows: number, wavelength?: number, f = false): File => new File([
  `data_a\n_diffrn_radiation_probe ${probe}\n${wavelength ? `_diffrn_radiation_wavelength ${wavelength}\n` : ""}loop_\n_refln_index_h\n_refln_index_k\n_refln_index_l\n_refln_F_${f ? "" : "squared_"}meas\n${Array.from({ length: rows }, (_, i) => `${1 + Math.floor(i / 400)} ${Math.floor(i / 20) % 20} ${i % 20} ${100 + (i % 10)}`).join("\n")}\n`,
], name);
/** What the alerts say beside the probe the page shows, at every change of the page while `go` runs as in the browser, outside act. */
async function watched(a: Driven, go: () => void, until: () => boolean): Promise<{ said: string[]; wrong: string[] }> {
  const said = new Set<string>(), wrong = new Set<string>();
  const look = (): void => {
    const on = [...document.querySelectorAll<HTMLButtonElement>('button[aria-pressed="true"]')].map((b) => b.textContent).find((t) => t === "X-ray" || t === "Neutron");
    for (const t of a.alerts()) {
      said.add(t);
      const probe = /is set to X-rays|assumed X-rays at/.test(t) ? "X-ray" : /is set to neutrons|used neutrons at/.test(t) ? "Neutron" : on;
      if (probe !== on) wrong.add(`${t} [page: ${on}]`);
    }
  };
  const observer = new MutationObserver(look);
  observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  try {
    go();
    for (let i = 0; i < 500 && !until(); i++) await new Promise((r) => setTimeout(r, 20));
    await new Promise((r) => setTimeout(r, 200));
    look();
  } finally {
    observer.disconnect();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  }
  return { said: [...said], wrong: [...wrong] };
}

it("no alert speaks of a probe before the page's own has been read: a load, Back, Forward, a project opened", async () => {
  const a = await app();
  const load = (f: File, lines: number): Promise<{ said: string[]; wrong: string[] }> => watched(a, () => a.start(/[.]dat/, f), () => a.said().some((t) => t.includes("Loaded single")) && a.alerts().length === lines);
  const button = (dir: string): HTMLButtonElement | undefined => [...document.querySelectorAll<HTMLButtonElement>(`button[title^="${dir} one step"]`)].find((b) => !b.disabled);
  // Each waits for what the page shows once it is done, not for a time.
  const go = (dir: "Back" | "Forward", done: () => boolean): Promise<{ said: string[]; wrong: string[] }> => watched(a, () => button(dir)!.click(), done);
  // Reflections before the structure: the next file opens another page, which takes the file's probe.
  await a.data(many("first.fcf", "neutron", 1, 1.6));
  await a.structure();
  expect(await load(many("x.fcf", "x-ray", 5000, 1.1), 0)).toEqual({ said: [], wrong: [] });
  await press("Neutron");
  const line = sentence("“x.fcf” names X-rays", { probe: "neutron" });
  expect(await go("Back", () => !!button("Forward"))).toEqual({ said: [], wrong: [] });
  expect(await go("Forward", () => a.alerts().includes(line))).toEqual({ said: [line], wrong: [] });
  // The page stays on neutrons: the reader's own words, which claim X-rays, never show.
  const half = await load(many("half.fcf", "x-ray", 5000), 2);
  expect(half.wrong).toEqual([]);
  expect(half.said.some((t) => t.includes("MATERIA assumed X-rays"))).toBe(false);
  expect(a.alerts()).toHaveLength(2);
  const project = new File([JSON.stringify(await a.save())], "again.materia.json");
  expect((await watched(a, () => a.start(/json/, project), () => a.said().some((t) => t.includes("Opened")) && a.alerts().length === 0)).wrong).toEqual([]);
  expect(a.alerts()).toEqual([]);
});

it("Close: no alert speaks of a probe while the page goes", async () => {
  // Without a project: after one was opened, Close may take the new page for the saved one for a moment, on main too.
  const a = await app();
  await ways["an open neutron page"]!.go(a);
  await a.data(many("x.fcf", "x-ray", 5000, 1.1));
  expect(about(a)).toHaveLength(1);
  await act(async () => document.querySelector<HTMLButtonElement>('button[title^="Close project"]')!.click());
  const discard = [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Discard")!;
  expect((await watched(a, () => discard.click(), () => a.alerts().length === 0)).wrong).toEqual([]);
  expect(a.alerts()).toEqual([]);
});

it("the first reflections beside a neutron instrument, naming X-rays without a wavelength: the reader's own words, which claim X-rays, never show", async () => {
  const a = await app();
  await ways["a neutron instrument"]!.go(a);
  const { said, wrong } = await watched(a, () => a.start(/[.]dat/, many("half.fcf", "x-ray", 5000)), () => a.said().some((t) => t.includes("Loaded single")) && a.alerts().length === 2);
  expect(wrong).toEqual([]);
  expect(said.filter((t) => t.includes("MATERIA assumed X-rays"))).toEqual([]);
  expect(a.alerts()).toEqual([expect.stringMatching(/^Read “half\.fcf”: The CIF names X-rays but gives no wavelength\./), expect.stringMatching(/^“half\.fcf” names X-rays, but the page is set to neutrons/)]);
});

it("a partner that Back takes away takes its notice along; Forward brings both", async () => {
  const a = await app();
  await a.structure();
  await a.data(file("a.fcf", "neutron", 1.6));
  await press("TOF");
  const nuclear = "“a.fcf” names neutrons of one wavelength, but the page is set to time-of-flight neutrons. If the file is right, switch the probe on the page.";
  const partner = "“a.fcf” names X-rays, but the page is set to time-of-flight neutrons. If the file is right, switch the probe on the page.";
  const note = "Read “a.fcf”: The CIF names X-rays but gives no wavelength.";
  await a.partner(file("a.fcf", "x-ray"));
  expect(a.alerts()).toEqual([note, nuclear, partner]);
  await step("Back");
  expect(a.alerts()).toEqual([nuclear]);
  await step("Forward");
  expect(a.alerts()).toEqual([note, nuclear, partner]);
});

it("one file as the nuclear and the partner: after Back the notice reads as the nuclear file's again", async () => {
  const a = await app();
  await ways["an open neutron page"]!.go(a);
  await a.data(file("a.fcf", "x-ray"));
  const [some, line] = a.alerts();
  expect(some).toBe("Read “a.fcf”: The CIF names X-rays but gives no wavelength. MATERIA assumed λ 0.71073 Å. Change it if that is wrong.");
  await a.partner(file("a.fcf", "x-ray"));
  expect(a.alerts()).toEqual(["Read “a.fcf”: The CIF names X-rays but gives no wavelength.", line]);
  await step("Back");
  expect(a.alerts()).toEqual([some, line]);
  await step("Forward");
  expect(a.alerts()).toEqual(["Read “a.fcf”: The CIF names X-rays but gives no wavelength.", line]);
});

it("an .fcf that names X-rays without a wavelength after an .ins, on a neutron page: its line, the CELL's wavelength, and what else the reader said", async () => {
  const a = await app();
  await a.structure(new File([INS.replace("0.71073", "0.56")], "s.ins"));
  await a.data(bare());
  await press("Neutron");
  await a.data(many("f.fcf", "x-ray", 40, undefined, true));
  const [note, ...rest] = a.alerts();
  expect(rest).toEqual([sentence("“f.fcf” names X-rays", { probe: "neutron" })]);
  expect(note).toMatch(/^Read “f\.fcf”: The CIF names X-rays but gives no wavelength\. MATERIA assumed λ 0\.56 Å\. Change it if that is wrong\. .*F/);
  expect(await a.page()).toEqual({ probe: "neutron", wavelength: 0.56 });
});

it("the app keeps of a file what it names, not its rows, and nothing after Close", async () => {
  const a = await app();
  await ways["an open neutron page"]!.go(a);
  await a.data(file("x.cif", "x-ray", 0.71073));
  await a.data(file("x_mag.cif", "x-ray", 0.71073));
  expect(remembered().map((l) => [l.dataset.name, l.kept, l.dataset.reflections, l.leftOut])).toEqual([["x.cif", 124, [], []], ["x_mag.cif", 124, [], []]]);
  await a.close();
  expect(remembered()).toEqual([]);
});
