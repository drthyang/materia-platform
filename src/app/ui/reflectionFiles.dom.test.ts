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
      const input = [...host!.querySelectorAll("label")].find((l) => l.textContent?.trim().startsWith(label))?.querySelector<HTMLInputElement>("input[type=file]");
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
});
