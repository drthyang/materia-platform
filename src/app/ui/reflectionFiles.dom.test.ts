// @vitest-environment happy-dom
/**
 * A reflection file the app does not take says why on the page. The reason was
 * in the browser's console only; and an HKLF 5 satellite file, whose column
 * after σ is the twin component, was read as batches where the structure's
 * .ins says HKLF 5, though the main file is refused there. The whole app,
 * its load buttons used as a person does. Invented crystal.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { App } from "@/app/App";
import { GATA4SE8_CIF } from "@/examples/gata4se8PdfData";

const downloadText = vi.hoisted(() => vi.fn());
vi.mock("@/app/download", async (original) => ({ ...(await original<typeof import("@/app/download")>()), downloadText }));
vi.setConfig({ testTimeout: 60_000 });
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// The plot measures its box; happy-dom has no layout.
globalThis.ResizeObserver ??= class { observe(): void {} unobserve(): void {} disconnect(): void {} } as unknown as typeof ResizeObserver;

const ins = (hklf: number): string => `TITL invented\nCELL 0.71073 5 6.3 7.1 90 90 90\nZERR 1 0 0 0 0 0 0\nLATT -1\nSFAC MN O\nUNIT 1 1\nFVAR 1\nMN1 1 0.1 0.2 0.3 11 0.01\nO1 2 0.31 0.22 0.4 11 0.01\nHKLF ${hklf}\nEND\n`;
const HKL = Array.from({ length: 40 }, (_, i) => [i % 4, (i >> 2) % 5, 1 + (i % 7)] as const);
const f = (n: number, w: number): string => String(n).padStart(w);
const shelx = (batch: (i: number) => number): string => [...HKL.map(([h, k, l], i) => `${f(h, 4)}${f(k, 4)}${f(l, 4)}${(100 + i).toFixed(2).padStart(8)}${"2.00".padStart(8)}${f(batch(i), 4)}`), "   0   0   0    0.00    0.00   0", ""].join("\n");
const fullprof = ["invented", "(3i4,2f10.2,i4)", "0.7107 0 0", ...HKL.map(([h, k, l], i) => `${f(h, 4)}${f(k, 4)}${f(l, 4)}${(100 + i).toFixed(2).padStart(10)}${"2.00".padStart(10)}${f(1, 4)}`), ""].join("\n");

/** Files each reader knows by its header, with too little under it. */
const INSTRM6 = ["title", "10.000", "  1  0.10  1.0  2.52", "0", "0", "  1 1", "  -1000", ""].join("\n");
const ILL = ["1", "12-JAN-20 10:00:00 sample", "2 0.0 0.0 0.0 points", " 1 100 1 110", "-1000", ""].join("\n");

let host: HTMLDivElement | null = null;
let root: Root | null = null;
afterEach(async () => { await act(async () => root?.unmount()); host?.remove(); [host, root] = [null, null]; vi.unstubAllGlobals(); downloadText.mockClear(); });

async function app(): Promise<{ load: (label: string, name: string, text: string) => Promise<void>; notice: () => string; click: (text: string) => Promise<void> }> {
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("no network in this test"))));
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(createElement(App)));
  return {
    load: async (label, name, text) => {
      const input = host!.querySelector<HTMLInputElement>(`input[type=file][aria-label="${label}"]`)
        ?? [...host!.querySelectorAll("label")].find((l) => l.textContent?.trim().startsWith(label))?.querySelector<HTMLInputElement>("input[type=file]");
      expect(input, `${label} in ${[...host!.querySelectorAll("label")].map((l) => l.textContent).join(" | ")}`).toBeTruthy();
      Object.defineProperty(input!, "files", { value: [new File([text], name)], configurable: true });
      await act(async () => { input!.dispatchEvent(new Event("change", { bubbles: true })); await new Promise((r) => setTimeout(r, 60)); });
    },
    notice: () => [...host!.querySelectorAll("[role=alert]")].map((a) => a.querySelector("span")?.textContent ?? a.textContent ?? "").join("\n"),
    click: async (text) => {
      const b = [...host!.querySelectorAll("button")].find((x) => x.textContent?.trim() === text);
      expect(b, text).toBeDefined();
      await act(async () => b!.click());
    },
  };
}

describe("a reflection file the app does not take", () => {
  it("shows a missing diagonal by name", async () => {
    const a = await app();
    await a.load("Load CIF", "bad.cif", GATA4SE8_CIF.replace("Ga1\t 0.00280", "Ga1\t ?"));
    expect(a.notice()).toContain("Ga1 _atom_site_aniso_U_11");
  });

  it("shows a bad wavelength in a short reflection loop named .cif", async () => {
    const a = await app();
    await a.load("Load CIF", "s.ins", ins(4));
    await a.load("Load data", "short.cif", `data_short
_diffrn_radiation_wavelength 1,54
loop_
_refln_index_h _refln_index_k _refln_index_l _refln_F_squared_meas
1 2 3 100
`);
    expect(a.notice()).toContain('_diffrn_radiation_wavelength "1,54" is not a CIF number');
  });

  it("shows a bad wavelength and then the fraction it read", async () => {
    const a = await app();
    await a.load("Load CIF", "s.ins", ins(4));
    const file = `data_x\n_diffrn_radiation_wavelength 1,54\n_shelx_hkl_file\n;\n${shelx(() => 1)};\n`;
    await a.load("Load data", "bad.cif", file);
    expect(a.notice()).toContain('_diffrn_radiation_wavelength "1,54" is not a CIF number');
    await a.load("Load data", "good.cif", file.replace("1,54", "3/2"));
    expect(a.notice()).toContain("_diffrn_radiation_wavelength 3/2 as 1.5");
  });

  it("HKLF 5 as the satellite file is refused as the main file is, and the page says why", async () => {
    const a = await app();
    await a.load("Load CIF", "s.ins", ins(5));
    await a.load("Load data", "run.int", fullprof);
    expect(a.notice()).not.toMatch(/HKLF 5 data/);
    await a.load("Load data", "run_mag.hkl", shelx((i) => 1 + (i % 2)));
    expect(a.notice()).toMatch(/^Magnetic data load failed: This is HKLF 5 data \(the structure's instructions say HKLF 5\)/m);
  });

  it("the main file says why too; a file it takes clears it", async () => {
    const a = await app();
    await a.load("Load CIF", "s.ins", ins(4));
    await a.load("Load data", "run.hkl", shelx((i) => (i === 3 ? -2 : 1)));
    expect(a.notice()).toMatch(/^Data load failed: The number after σ is negative in this file \(3 0 4 has -2\)/m);
    await a.load("Load data", "run.hkl", shelx((i) => 1 + (i % 2)));
    expect(a.notice()).not.toMatch(/Data load failed/);
    // Its two batches are not in a FullProf .int, and the page says so when it writes one.
    await a.click("Export ▾");
    await a.click(".int");
    expect(downloadText).toHaveBeenCalledTimes(1);
    expect(a.notice()).toMatch(/A FullProf \.int file has no batch numbers: batches 1 and 2 are written as measured/);
  });

  it("an old refusal goes once a good magnetic file is loaded", async () => {
    const a = await app();
    await a.load("Load CIF", "s.ins", ins(4));
    await a.load("Load data", "run.hkl", shelx(() => 1));
    await a.load("Load data", "run_mag.hkl", shelx((i) => (i === 3 ? -2 : 1)));
    expect(a.notice()).toMatch(/^Magnetic data load failed/m);
    await a.load("Load data", "run_mag.hkl", shelx(() => 1));
    expect(a.notice()).not.toMatch(/load failed/);
    // By the magnetic card's own button too, whichever file was refused.
    await a.load("Load data", "run.hkl", shelx((i) => (i === 3 ? -2 : 1)));
    expect(a.notice()).toMatch(/^Data load failed/m);
    await a.load("Replace magnetic file", "run_mag.hkl", shelx(() => 1));
    expect(a.notice()).not.toMatch(/load failed/);
  });
});

describe("a data file that is refused leaves the page as it was", () => {
  const single = /Refinement quality — single crystal/i;
  const BROKEN: readonly (readonly [string, string, string])[] = [
    ["a powder file of two points", "broken.xye", "10 100 2\n11 110 2\n"],
    ["a G(r) of two rows", "broken.gr", "1.0 0.1\n1.1 0.2\n"],
    ["reflections with nothing usable", "broken.hkl", "no reflections here\n"],
    ["a FullProf INSTRM = 6 file cut short", "broken.dat", INSTRM6],
    ["an ILL numor file cut short", "broken.dat", ILL],
  ];
  it.each(BROKEN)("single-crystal data loaded, then %s", async (_what, name, text) => {
    const a = await app();
    await a.load("Load CIF", "s.ins", ins(4));
    await a.load("Load data", "run.hkl", shelx((i) => 1 + (i % 2)));
    const before = host!.textContent!;
    expect(before).toMatch(single);
    await a.load("Load data", name, text);
    expect(a.notice()).toMatch(/^Data load failed: /m);
    expect(host!.textContent).toMatch(single);
    expect(host!.textContent).toMatch(/40 obs/);
    // A powder file it can read takes the page to the powder data.
    await a.load("Load data", "good.xye", Array.from({ length: 50 }, (_, i) => `${10 + 0.1 * i} ${100 + i} 10`).join("\n"));
    expect(a.notice()).not.toMatch(/load failed/);
    expect(host!.textContent).not.toMatch(single);
    expect(host!.textContent).toMatch(/50 points/);
  });

  it("a local CIF with no notes clears the PDF page's refusal", async () => {
    const a = await app();
    await act(async () => { [...host!.querySelectorAll("button")].find((b) => b.textContent!.includes("X-ray G(r)"))!.click(); });
    await a.click("Boxcar");
    await a.click("Correlation length Beta");
    const label = "Load a local structure (CIF)";
    await a.load(label, "bad.cif", GATA4SE8_CIF.replace("10.3631", "10,3631"));
    expect(a.notice()).toContain("local structure CIF failed to load");
    await a.load(label, "good.cif", GATA4SE8_CIF);
    expect(a.notice()).not.toContain("local structure CIF failed to load");
  });

  it("the PDF demo, then a powder file of two points: the demo's G(r) and its values stay", async () => {
    const a = await app();
    await act(async () => { [...host!.querySelectorAll("button")].find((b) => b.textContent!.includes("X-ray G(r)"))!.click(); });
    /** The page less its notice bar. */
    const shown = (): string => { const all = host!.cloneNode(true) as HTMLElement; all.querySelectorAll("[role=alert]").forEach((x) => x.remove()); return all.textContent!; };
    const before = shown();
    expect(before).toMatch(/G\(r\)/);
    await a.load("Load data", "broken.xye", "10 100 2\n11 110 2\n");
    expect(a.notice()).toMatch(/^Data load failed: /m);
    expect(shown()).toBe(before);
  });
});
