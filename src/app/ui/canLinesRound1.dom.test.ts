// @vitest-environment happy-dom
/**
 * Pull request 194, review round 1 (V and Al can lines): each item as the
 * reviewers found it, on invented data. The card's hook is rendered in a DOM
 * (useCanLines), as the powder page renders it.
 *  1. Past the engine's reflection limit the can lines read nothing (no throw).
 *  2. A project file's d-scale: the box's range only.
 *  3. A tick where the line is matched: its apex, with the page's corrections.
 *  4. Extra peaks not looked for are not "none found".
 *  5. Within one FWHM: 1.004 is not.
 *  6. The expansion curve never turns back (flat between equal rows).
 *  7. A temperature only where the line states the sample's.
 *  8. Reflections at one d are one line, both indices named, the intensities summed.
 */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { newSession } from "@/app/powderSession";
import { exampleStructure } from "@/examples/mn3ga";
import { pageFitDiagnosis } from "@/app/powderJudgment";
import { pageExtraPeaks, useCanLines, type CanLinesPage, type CanLinesState } from "@/app/ui/CanLines";
import { AL_DEBYE, debyeB, CAN_PHASES, canLineContext, canLines, expansionScale, matchExtraPeaks, type CanPhaseLines } from "@/core/diagnostics/canLines";
import { unexplainedExcess } from "@/core/diagnostics/backgroundTerms";
import { parseProject } from "@/core/project/io";
import { statedTemperature } from "@/parsers/statedTemperature";
import type { PowderPattern } from "@/core/diffraction/types";

vi.mock("@/app/powderJudgment", async (original) => ({ ...(await original<typeof import("@/app/powderJudgment")>()), pageFitDiagnosis: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

/** The Mn₃Ga demo page on a neutron pattern of wavelength λ over 2θ from..to, optionally with a sample displacement (°·cos θ). */
function page(wavelength: number, from: number, to: number, displacement = 0): CanLinesPage {
  const s = newSession(exampleStructure());
  const step = 0.02;
  const pattern: PowderPattern = {
    ...s.pattern,
    radiation: { kind: "neutron", wavelength },
    wavelength,
    points: Array.from({ length: Math.round((to - from) / step) + 1 }, (_, i) => ({ x: from + i * step, yObs: 1, sigma: 1 })),
  };
  const displaced = displacement !== 0;
  return {
    structure: s.structure,
    extraPhases: [],
    pattern,
    parameters: displaced ? [...s.powderParams, { id: "sampleDispl", label: "sample displ.", kind: "sampleDisplacement", value: displacement, initialValue: displacement, fixed: true }] : s.powderParams,
    bindings: displaced ? [...s.powderBindings, { parameterId: "sampleDispl", kind: "sampleDisplacement", targetId: pattern.id }] : s.powderBindings,
    profile: s.powderProfile,
    judged: null,
    rawText: null,
    displayUnit: "twoTheta",
    axis: { native: "twoTheta", wavelength, zero: 0 },
    wanted: true,
  };
}

/** The card's state as the page renders it. */
function render(p: CanLinesPage): () => CanLinesState {
  let seen: CanLinesState | null = null;
  function Probe(): null {
    seen = useCanLines(p);
    return null;
  }
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(createElement(Probe)));
  return () => seen!;
}

describe("pull request 194, review round 1", () => {
  it("1: past the engine's reflection limit (λ 0.01 Å, 10–150°) the can lines read nothing, and the card says so", () => {
    const can = render(page(0.01, 10, 150));
    expect(can().ctx).not.toBeNull();
    // Since round 2 the count is estimated first: past what the card draws, it stops before the engine's limit is reached.
    expect(can().overLimit || can().tooMany !== null).toBe(true);
    expect(can().phases).toEqual([]);
    act(() => can().setOn(true));
    expect(can().ticks).toEqual([]);
  });

  it("2: a project file's d-scale is held to the box's range, (0.9, 1.1)", () => {
    const text = readFileSync("src/app/fixtures/canLines/powder-can-lines.materia.json", "utf8");
    const withScale = (v: number): string => { const f = JSON.parse(text); f.workspace.canLines.scales.V = v; return JSON.stringify(f); };
    expect(() => parseProject(withScale(1.05))).not.toThrow();
    for (const v of [1e300, 100, 30, 1.1, 0.9, 0.5]) expect(() => parseProject(withScale(v)), String(v)).toThrow("a d-scale must lie between 0.9 and 1.1, as its box takes it");
  });

  it("3: a tick is where its line is matched, with the page's corrections (λ 1.5 Å, displacement 0.2°·cos θ)", () => {
    const can = render(page(1.5, 10, 120, 0.2));
    act(() => can().setOn(true));
    const al = can().phases.find((p) => p.can.phase === "Al")!;
    const line = al.lines.find((l) => l.hkl === "1 1 1")!;
    const row = can().ticks.find((t) => t.label === "Al can")!;
    const tick = row.ticks.find((t) => t.hkl === "1 1 1")!;
    expect(tick.x).toBe(line.x);
    // The Bragg angle of its d, without the displacement, is a fifth of a degree off.
    const bragg = (2 * Math.asin(1.5 / (2 * line.d)) * 180) / Math.PI;
    expect(line.x - bragg).toBeGreaterThan(0.18);
  });

  it("4: extra peaks not looked for (too few lines or background points) are not \"none found\"", () => {
    const judged = { curves: { x: [1, 2], yBackground: [0, 0] } } as never;
    vi.mocked(pageFitDiagnosis).mockReturnValue({ diagnosis: {} } as never);
    expect(pageExtraPeaks(judged)).toBeNull();
    vi.mocked(pageFitDiagnosis).mockReturnValue({ diagnosis: { excessSearched: true } } as never);
    expect(pageExtraPeaks(judged)).toEqual([]);
    // The search says when it does not run: fewer than 20 background points.
    const few = { x: [1, 2, 3], yObs: [1, 1, 1], yCalc: [1, 1, 1], yBackground: [1, 1, 1], sigma: [1, 1, 1], include: [true, true, true], d: [3, 2, 1] };
    expect(unexplainedExcess(few, [true, true, true], 0.01).searched).toBe(false);
  });

  it("5: within one FWHM, as the page says: 1.000 matches, 1.004 does not", () => {
    const line = { phase: "Al", label: "Al can", hkl: "1 1 1", d: 2.338, d293: 2.338, x: 40, fwhm: 0.5, intensity: 1, relative: 1, height: 1 };
    const phases = [{ can: CAN_PHASES[1]!, scale: 1, lines: [line], perVolume: 1 }] as unknown as CanPhaseLines[];
    expect(matchExtraPeaks(phases, [{ x: 40.5, d: 2.31 }])[0]!.line).toBe(line);
    expect(matchExtraPeaks(phases, [{ x: 40 + 1.004 * 0.5, d: 2.31 }])[0]!.line).toBeNull();
  });

  it("6: the expansion curve never turns back, and is flat between two equal rows (V at 5 and 25 K, read at 20 K between them)", () => {
    for (const can of CAN_PHASES) {
      const table = can.expansion!;
      const last = table.points[table.points.length - 1]!.T;
      let prev = -Infinity;
      for (let T = 0; T <= last; T += 0.25) {
        const s = expansionScale(table, T)!;
        expect(s, `${can.phase} at ${T} K`).toBeGreaterThanOrEqual(prev);
        prev = s;
      }
    }
    const v = CAN_PHASES[0]!.expansion!;
    expect(expansionScale(v, 20)).toBe(expansionScale(v, 5));
    expect(expansionScale(v, 25)).toBe(expansionScale(v, 5));
  });

  it("7: a temperature only where the line states the sample's", () => {
    for (const t of ["# Temperature stability: ±0.05 K", "# ΔT = 0.5 K", "# Temperature range 10 K to 300 K"]) expect(statedTemperature(`${t}\n`), t).toEqual({ kind: "none" });
    expect(statedTemperature("# Temperature: 10 ± 0.05 K\n")).toMatchObject({ kind: "stated", temperature: { kelvin: 10 } });
  });

  it("8: Al 5 1 1 and 3 3 3 at 0.7793 Å are one line, both indices named, the intensities summed", () => {
    const ctx = canLineContext(page(1.5, 10, 150))!;
    const al = canLines(ctx).find((p) => p.can.phase === "Al")!;
    const at = al.lines.filter((l) => Math.abs(l.d - 0.7793) < 1e-3);
    expect(at).toHaveLength(1);
    expect(at[0]!.hkl.split("/").sort()).toEqual(["3 3 3", "5 1 1"]);
    // No two lines at one d.
    const ds = al.lines.map((l) => l.d.toFixed(9));
    expect(new Set(ds).size).toBe(ds.length);
    // Its intensity is the two reflections' together: 1.0953 × Al 1 1 1's at the round-1 U of 0.006 Å² (Claude's figure), and since
    // the owner's new modelling at Al's own B at 293 K (the fitted Debye model, 0.7933 Å²), which lowers it by exp(−2ΔB(s² − s₁₁₁²)), s = 1/2d.
    const top = al.lines.find((l) => l.hkl === "1 1 1")!;
    const dB = debyeB(AL_DEBYE, 293) - 8 * Math.PI ** 2 * 0.006;
    const expected = 1.0953 * Math.exp(-2 * dB * (1 / (4 * at[0]!.d ** 2) - 1 / (4 * top.d ** 2)));
    expect(at[0]!.intensity / top.intensity).toBeCloseTo(expected, 3);
  });
});
