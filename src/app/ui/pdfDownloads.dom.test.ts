// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { App } from "@/app/App";
import { pdfPage, workspaceOf } from "@/app/pdfPage";
import { projectFileFor } from "@/app/projectIo";
import { buildSpaceGroup } from "@/core/crystal/spaceGroups";
import type { StructureModel } from "@/core/crystal/types";
import { serializeProject } from "@/core/project/io";
import type { RefinementResult } from "@/core/refinement/types";
import type { BoxcarRun, XiMethod } from "@/core/workflow/pdfBoxcar";
import { correlationLengthOfFit } from "@/core/workflow/pdfCorrelationLength";
import { twoPhaseCorrelationLength } from "@/core/workflow/pdfTwoPhaseXi";

const downloadText = vi.hoisted(() => vi.fn<typeof import("@/app/download").downloadText>());
vi.mock("@/app/download", async (original) => ({ ...(await original<typeof import("@/app/download")>()), downloadText }));
// The project saves the scan. The two length estimates are computed when their views open.
vi.mock(import("@/core/workflow/pdfCorrelationLength"), async (original) => ({ ...await original(), correlationLengthOfFit: vi.fn() }));
vi.mock(import("@/core/workflow/pdfTwoPhaseXi"), async (original) => ({ ...await original(), twoPhaseCorrelationLength: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const structure: StructureModel = {
  id: "cell", name: "Test cell", spaceGroup: buildSpaceGroup(1),
  cell: { a: 10, b: 11, c: 12, alpha: 90, beta: 90, gamma: 90 },
  sites: [{ label: "Si1", element: "Si", position: [0, 0, 0], occupancy: 1, adp: { kind: "isotropic", bIso: 0.2 } }],
};
const points = Array.from({ length: 11 }, (_, i) => ({ r: 1 + i / 2, gObs: 13 - 2.75 * i }));
const range = { min: 1, max: 6 };
const windows = [{ min: 1, max: 4, center: 2.5 }, { min: 3, max: 6, center: 4.5 }];

function project(xiMethod: XiMethod): string {
  const page = pdfPage(structure, { id: "sample", name: "Sample", scatteringType: "xray", points, qdamp: 0 },
    { preset: { fitRange: range, values: { pdfScale: 2 } } });
  const result: RefinementResult = {
    status: "converged", agreement: { rFactor: 0.16, rWeighted: 0.17 }, history: [], esd: {},
    parameters: Object.fromEntries(page.params.map((p) => [p.id, p.value])),
  };
  const evolution = [
    { parameterId: "pdfScale", values: [1.2, 1.4], esd: [0.03, 0.05] },
    { parameterId: "cell_a", values: [9.8, 10.1], esd: [0.07, 0.09] },
  ];
  const steps = (["converged", "maxIterations"] as const).map((status, i) => {
    const parameters = { ...result.parameters, ...Object.fromEntries(evolution.map((e) => [e.parameterId, e.values[i]!])) };
    const esd = Object.fromEntries(evolution.map((e) => [e.parameterId, e.esd[i]!]));
    return {
      datasetId: `box${i}`, carried: true, parameters: page.params.map((p) => ({ ...p, value: parameters[p.id]! })),
      result: { ...result, status, parameters, esd, agreement: { rFactor: 0.08, rWeighted: [0.11, 0.13][i]! } },
    };
  });
  const boxcarRun: BoxcarRun = {
    windows, width: 3, restarts: 0, freeIds: ["pdfScale", "cell_a"],
    series: [{ direction: "up", result: { steps, evolution } }],
  };
  const boxcarPlan = { ...page.boxcarPlan, width: 3, step: 2, xiStep: 2, xiMethod };
  const workspace = workspaceOf({ ...page, result, boxcarPlan, boxcarRun });
  return serializeProject(projectFileFor({ structures: [structure], workspace, title: "Sample" }));
}

let root: Root | undefined;
let host: HTMLDivElement;
afterEach(async () => {
  await act(async () => root?.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

async function csv(buttons: string[], xiMethod: XiMethod = "twoPhase") {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root!.render(createElement(App)));
  const input = host.querySelector<HTMLInputElement>('input[accept*=".materia.json"]')!;
  Object.defineProperty(input, "files", { value: [new File([project(xiMethod)], "sample.materia.json")] });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
  for (const label of buttons) {
    const button = [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
    expect(button, label).toBeDefined();
    await act(async () => button!.click());
  }
  expect(downloadText).toHaveBeenCalledTimes(1);
  const lines = downloadText.mock.calls[0]![1].trimEnd().split(/\r?\n/).filter((line) => !line.startsWith("#"));
  return lines.map((line) => line.split(",").map((s) => s.trim() && Number.isFinite(Number(s)) ? Number(s) : s));
}

describe("PDF downloads", () => {
  it("exports the observed curve, calculated curve and residual", async () => {
    const rows = await csv(["Export ▾", "CSV"]);
    // EQUATIONS.md §13. No pairs below 10 Å, no damping, one atom per cell, scale 2.
    const expected = points.map(({ r, gObs }) => {
      const calc = -2 * 4 * Math.PI * r / (10 * 11 * 12);
      return [r, gObs, expect.closeTo(calc, 12), expect.closeTo(gObs - calc, 12)];
    });
    expect(rows).toEqual([["r", "Gobs", "Gcalc", "diff"], ...expected]);
  });

  it("pairs each boxcar value with its own esd", async () => {
    const rows = await csv(["Boxcar", "Export CSV"]);
    // Midpoints (1 + 4)/2 and (3 + 6)/2, then the saved steps and tracks in window order.
    expect(rows).toEqual([
      ["rCenter", "rMin", "rMax", "Rw", "status", "PDF scale", "PDF scale_esd", "a (Å)", "a (Å)_esd"],
      [2.5, 1, 4, 0.11, "converged", 1.2, 0.03, 9.8, 0.07],
      [4.5, 3, 6, 0.13, "maxIterations", 1.4, 0.05, 10.1, 0.09],
    ]);
  });

  it("exports the integrated misfit separately from the signal", async () => {
    vi.mocked(correlationLengthOfFit).mockReturnValue({
      blocked: null, notes: [], estimate: {
        range, width: 3, step: 2, warnings: [], issue: null, errorBars: "Data sigma", signal: null, plain: null,
        envelope: { qdamp: null, alone: null, line: "" },
        fit: { amplitude: 8, xi: 5, floor: 0.3, esd: { amplitude: 0.2, xi: 0.4, floor: 0.1 }, rss: 0.05, dof: 1 },
        boxes: [
          { ...windows[0]!, points: 7, integral: 5.2, esd: 0.12, signal: 14.8, noModel: false },
          { ...windows[1]!, points: 9, integral: 3.6, esd: 0.14, signal: 12.3, noModel: false },
        ],
        fitted: [5.1, 3.5],
      },
    });
    const rows = await csv(["Boxcar", "Correlation length Beta", "Export CSV"], "misfit");
    // Copy each box's integral and signal, inserting the fitted value at the same index.
    expect(rows).toEqual([
      ["rCenter", "rMin", "rMax", "points", "integral", "esd", "fitted", "signal"],
      [2.5, 1, 4, 7, 5.2, 0.12, 5.1, 14.8],
      [4.5, 3, 6, 9, 3.6, 0.14, 3.5, 12.3],
    ]);
  });

  it("exports gamma, its esd and both fitted crossovers", async () => {
    const interval = { lo: 2, hi: 12 };
    const fit = { interval, interval95: interval, unbounded: false, scale: 1, rw: 0.15 };
    vi.mocked(twoPhaseCorrelationLength).mockReturnValue({
      fits: {
        exp: { ...fit, form: "exp", length: 5, amplitude: 0.9 },
        sphere: { ...fit, form: "sphere", length: 10, amplitude: 0.8 },
      },
      boxes: [{ ...windows[0]!, gamma: 0.54, esd: 0.02 }, { ...windows[1]!, gamma: 0.36, esd: 0.04 }],
      gate: null, support: null, rwAverage: 0.21, points: 11, independent: 9, issue: null, warnings: [], intervalNote: "",
    });
    const rows = await csv(["Boxcar", "Correlation length Beta", "Export CSV"]);
    // Keep each projection and esd. At the center use a exp(−r/ξ) and a(1 − 3u/2 + u³/2), u = r/d.
    const fitted = (r: number) => [expect.closeTo(0.9 * Math.exp(-r / 5), 12), expect.closeTo(0.8 * (1 - 3 * r / 20 + (r / 10) ** 3 / 2), 12)];
    expect(rows).toEqual([
      ["rCenter", "rMin", "rMax", "gamma", "esd", "fittedExp", "fittedSphere"],
      [2.5, 1, 4, 0.54, 0.02, ...fitted(2.5)],
      [4.5, 3, 6, 0.36, 0.04, ...fitted(4.5)],
    ]);
  });
});
