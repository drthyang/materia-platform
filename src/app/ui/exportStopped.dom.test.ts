// @vitest-environment happy-dom
/**
 * A cross-check bundle the exporter refuses (a GSAS-II sample term that is
 * not a finite number, a FullProf space group with no symbol) throws inside
 * the export click handler. The powder workbench, mounted as the shell mounts
 * it, says so in the shell's notice bar ("Export stopped: …") and stays up:
 * no error boundary, nothing downloaded, and the next export works. One
 * handler serves the header's Export menu and both programs. Synthetic data;
 * the last case is the whole app on the bundled Mn₃Ga demo, clicked through
 * Export ▾ as a person does.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement, useState, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { StructureModel } from "@/core/crystal/types";
import type { PowderPattern } from "@/core/diffraction/types";
import { buildSpaceGroup } from "@/core/crystal/spaceGroups";
import { parseSymmetryOperation } from "@/core/crystal/symmetry";
import { emptyPage, withPattern, withStructure } from "@/app/powderPage";
import { PowderWorkbench } from "@/app/PowderWorkbench";
import { WorkbenchErrorBoundary } from "@/app/ui/WorkbenchErrorBoundary";
import { ComputeClient } from "@/workers/computeClient";
import type { EngineExportsRef } from "@/app/workbenchEngine";
import { App } from "@/app/App";

const refusal = vi.hoisted(() => ({ message: null as string | null }));
const downloadBlob = vi.hoisted(() => vi.fn());
// The real exporter, but for a refusal on demand: the page's rows are bounded and finite, so no page reaches one.
vi.mock("@/core/export/bundle", async (original) => {
  const real = await original<typeof import("@/core/export/bundle")>();
  return {
    ...real,
    refinementBundle: (...args: Parameters<typeof real.refinementBundle>) => {
      if (refusal.message !== null) throw new Error(refusal.message);
      return real.refinementBundle(...args);
    },
  };
});
// The CIF writer, real but for a refusal on demand, for the header's other items (App.tsx guards every one).
const cifRefusal = vi.hoisted(() => ({ message: null as string | null }));
vi.mock("@/core/export/cif", async (original) => {
  const real = await original<typeof import("@/core/export/cif")>();
  return {
    ...real,
    structureToCif: (...args: Parameters<typeof real.structureToCif>) => {
      if (cifRefusal.message !== null) throw new Error(cifRefusal.message);
      return real.structureToCif(...args);
    },
  };
});
const downloadText = vi.hoisted(() => vi.fn());
vi.mock("@/app/download", async (original) => ({ ...(await original<typeof import("@/app/download")>()), downloadBlob, downloadText }));

vi.setConfig({ testTimeout: 120_000 });
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// The plot measures its box; happy-dom has no layout.
globalThis.ResizeObserver ??= class { observe(): void {} unobserve(): void {} disconnect(): void {} } as unknown as typeof ResizeObserver;

const structure: StructureModel = {
  id: "mno", name: "MnO",
  cell: { a: 4.445, b: 4.445, c: 4.445, alpha: 90, beta: 90, gamma: 90 },
  spaceGroup: buildSpaceGroup(225),
  sites: [
    { label: "Mn1", element: "Mn", position: [0, 0, 0], occupancy: 1, adp: { kind: "isotropic", bIso: 0.5 } },
    { label: "O1", element: "O", position: [0.5, 0.5, 0.5], occupancy: 1, adp: { kind: "isotropic", bIso: 0.5 } },
  ],
};
const pattern: PowderPattern = {
  id: "pat", name: "mno", xUnit: "twoTheta", radiation: { kind: "neutron", wavelength: 1.5 },
  points: Array.from({ length: 400 }, (_, i) => ({ x: 20 + i * 0.2, yObs: 100 + (i % 7), sigma: 10 })),
};

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  refusal.message = null;
  cifRefusal.message = null;
  downloadBlob.mockClear();
  downloadText.mockClear();
});

const exportsRef: EngineExportsRef = { current: null };
const status: string[] = [];

/** The shell's mount, with its notice bar (App.tsx: `notice` in a role="alert" line with a Dismiss button). */
function Shell({ model = structure }: { readonly model?: StructureModel }): ReactElement {
  const [page, setPage] = useState(() => withPattern(withStructure(emptyPage(), model), pattern));
  const [client] = useState(() => new ComputeClient());
  const [notice, setNotice] = useState<string | null>(null);
  return createElement("div", null,
    notice && createElement("div", { role: "alert", "data-testid": "notice" }, notice, createElement("button", { onClick: () => setNotice(null) }, "✕")),
    createElement(WorkbenchErrorBoundary, {
      resetKeys: [page.session],
      children: createElement(PowderWorkbench, {
        page, setPage, ownStructure: true, client, active: true, step: 0, onStep: () => undefined,
        setMessage: (text: string) => { status.push(text); }, onNotice: setNotice,
        exportsRef, onLoadData: () => undefined, onLoadCif: () => undefined, onAddPhase: () => undefined,
        onRemovePhase: () => undefined, onClearStructures: () => undefined, onLoadInstrument: () => undefined,
      }),
    }));
}

const notice = (): string | null => host?.querySelector("[data-testid=notice]")?.firstChild?.textContent ?? null;
const boundary = (): Element[] => [...(host?.querySelectorAll("[role=alert]:not([data-testid=notice])") ?? [])];
const button = (label: string): HTMLButtonElement | undefined => [...(host?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim() === label);

describe("an export the exporter refuses", () => {
  // The two refusals the exporters have (export/gsas2.ts checkedSampleTerms, export/fullprof.ts pcrSpaceGroupSymbol).
  const REFUSALS = {
    gsas2Bundle: "GSAS-II bundle: the sample's Size (um, finite and above 0) is Infinity, which GSAS-II cannot hold; the script is not written.",
    fullprofBundle: "FullProf export: phase \"MnO\" has 3 symmetry operations, no space-group symbol, and they are none of the tabulated settings, so no symbol reproduces them.",
  } as const;
  for (const [menu, program] of [["gsas2Bundle", "GSAS-II"], ["fullprofBundle", "FullProf"]] as const) {
    it(`${program}: the notice bar says why, nothing is downloaded, the page stays, and the next export works`, async () => {
      host = document.createElement("div");
      document.body.appendChild(host);
      root = createRoot(host);
      await act(async () => root!.render(createElement(Shell)));
      expect(button("Refine")).toBeDefined();
      expect(notice()).toBeNull();
      // The header's Export menu calls the handler the page publishes (App.tsx headerExports).
      const refused = REFUSALS[menu];
      refusal.message = refused;
      status.length = 0;
      await act(async () => { expect(() => exportsRef.current![menu]!()).not.toThrow(); });
      expect(notice()).toBe(`Export stopped: ${refused}`);
      expect(status).toEqual([`Export stopped: ${refused}`]);
      expect(downloadBlob).not.toHaveBeenCalled();
      // The page is the page: no error boundary, its controls there.
      expect(boundary()).toEqual([]);
      expect(host.textContent).not.toContain("cannot be calculated");
      expect(button("Refine")).toBeDefined();
      // Once the exporter takes the model, the same click downloads the bundle.
      refusal.message = null;
      await act(async () => { exportsRef.current![menu]!(); });
      expect(downloadBlob).toHaveBeenCalledTimes(1);
      expect(downloadBlob.mock.calls[0]![0]).toBe(`MnO_${menu === "gsas2Bundle" ? "gsas2" : "fullprof"}.zip`);
    });
  }

  it("FullProf, the exporter's own refusal: a phase whose operations no tabulated symbol reproduces", async () => {
    // A CIF with only a symop loop reaches this (export/fullprof.ts pcrSpaceGroupSymbol); nothing mocked.
    const shifted = ["x,y,z", "-x+1/2,-y,-z"].map(parseSymmetryOperation);
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => root!.render(createElement(Shell, { model: { ...structure, spaceGroup: { operations: shifted } } })));
    expect(button("Refine")).toBeDefined();
    status.length = 0;
    await act(async () => { expect(() => exportsRef.current!.fullprofBundle!()).not.toThrow(); });
    expect(notice()).toBe(
      "Export stopped: FullProf export: phase \"MnO\" has 2 symmetry operations, no space-group symbol, and they are none of the tabulated settings, so no symbol reproduces them.",
    );
    expect(downloadBlob).not.toHaveBeenCalled();
    expect(boundary()).toEqual([]);
    expect(button("Refine")).toBeDefined();
    // The same model is one GSAS-II takes (it writes the operations): that export still goes through.
    await act(async () => { exportsRef.current!.gsas2Bundle!(); });
    expect(downloadBlob).toHaveBeenCalledTimes(1);
  });

  it("the app itself: Export ▾ → CIF, refused, shows the notice; the next CIF downloads", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("no network in this test"))));
    try {
      host = document.createElement("div");
      document.body.appendChild(host);
      root = createRoot(host);
      await act(async () => root!.render(createElement(App)));
      const click = async (find: (b: HTMLButtonElement) => boolean): Promise<void> => {
        const b = [...host!.querySelectorAll("button")].find(find);
        expect(b).toBeDefined();
        await act(async () => b!.click());
      };
      await click((b) => (b.textContent ?? "").includes("Mn₃Ga neutron TOF"));
      expect(button("Refine")).toBeDefined();
      cifRefusal.message = "CIF writer refused this model";
      await click((b) => b.textContent?.trim() === "Export ▾");
      await click((b) => b.textContent?.trim() === "CIF");
      const alerts = [...host.querySelectorAll("[role=alert]")];
      expect(alerts.map((a) => a.querySelector("span")?.textContent)).toEqual(["Export stopped: CIF writer refused this model"]);
      expect(downloadText).not.toHaveBeenCalled();
      expect(button("Refine")).toBeDefined();
      cifRefusal.message = null;
      await click((b) => b.textContent?.trim() === "Export ▾");
      await click((b) => b.textContent?.trim() === "CIF");
      expect(downloadText).toHaveBeenCalledTimes(1);
      expect(downloadText.mock.calls[0]![0]).toMatch(/\.cif$/);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("the app itself: Export ▾ → GSAS-II bundle on the bundled demo shows the notice, which Dismiss clears", async () => {
    // The shell offline: its Copilot panel looks for a local model server on mount.
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("no network in this test"))));
    try {
      host = document.createElement("div");
      document.body.appendChild(host);
      root = createRoot(host);
      await act(async () => root!.render(createElement(App)));
      const click = async (find: (b: HTMLButtonElement) => boolean): Promise<void> => {
        const b = [...host!.querySelectorAll("button")].find(find);
        expect(b).toBeDefined();
        await act(async () => b!.click());
      };
      await click((b) => (b.textContent ?? "").includes("Mn₃Ga neutron TOF")); // the landing page's Rietveld demo
      expect(button("Refine")).toBeDefined();
      expect([...host.querySelectorAll("[role=alert]")]).toEqual([]);
      refusal.message = REFUSALS.gsas2Bundle;
      await click((b) => b.textContent?.trim() === "Export ▾");
      await click((b) => b.textContent?.trim() === "GSAS-II bundle (.zip)");
      // The shell's notice bar, and nothing else: the page is not replaced by the error boundary.
      const alerts = [...host.querySelectorAll("[role=alert]")];
      expect(alerts.map((a) => a.querySelector("span")?.textContent)).toEqual([`Export stopped: ${REFUSALS.gsas2Bundle}`]);
      expect(downloadBlob).not.toHaveBeenCalled();
      expect(button("Refine")).toBeDefined();
      await click((b) => b.title === "Dismiss");
      expect([...host.querySelectorAll("[role=alert]")]).toEqual([]);
      // The same menu item once the exporter takes the model.
      refusal.message = null;
      await click((b) => b.textContent?.trim() === "Export ▾");
      await click((b) => b.textContent?.trim() === "GSAS-II bundle (.zip)");
      expect(downloadBlob).toHaveBeenCalledTimes(1);
      expect([...host.querySelectorAll("[role=alert]")]).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
