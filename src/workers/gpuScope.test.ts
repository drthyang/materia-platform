import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ComputeClient } from "@/workers/computeClient";
import { GPU_DIFFERENCE_STEPS, gpuServesPowderPattern } from "@/workers/gpuScope";
import { buildProblemForSpec } from "@/workers/runPowder";
import { buildPowderSpec } from "@/app/powderSpec";
import { exampleStructure } from "@/examples/mn3ga";
import { powderCurves } from "@/core/workflow/powder";
import type { InstrumentParameters } from "@/core/diffraction/instrument";
import type { PowderPattern } from "@/core/diffraction/types";
import type { RefinementProblem } from "@/core/refinement/engine";
import type { ComputeRequest } from "@/workers/protocol";

/**
 * The kernel's single-precision |F|² must not reach a time-of-flight fit's
 * derivative columns (gpuScope.ts). The client is run with a stand-in for the
 * browser: workers that answer from the f64 problem and record what they were
 * asked for, and a browser that says it has WebGPU.
 */
describe("which powder fits take the WebGPU |F|² kernel", () => {
  /** Every evaluator the client set up, by whether it asked for the kernel. */
  let asked: boolean[] = [];
  /** Every batch of value-sets an evaluator was asked for, in order. */
  let batches: Record<string, number>[][] = [];

  class StandInWorker {
    private problem: RefinementProblem | null = null;
    private readonly listeners: ((e: { data: unknown }) => void)[] = [];
    addEventListener(type: string, f: (e: { data: unknown }) => void): void {
      if (type === "message") this.listeners.push(f);
    }
    postMessage(req: ComputeRequest): void {
      queueMicrotask(() => {
        let data: unknown = { requestId: req.requestId, ok: false, error: `unexpected ${req.type}` };
        if (req.type === "initEvaluator") {
          asked.push(req.useGpu === true);
          this.problem = buildProblemForSpec(req.spec);
          data = { requestId: req.requestId, ok: true, ready: true, gpu: req.useGpu === true };
        } else if (req.type === "evaluate") {
          batches.push(req.sets);
          data = { requestId: req.requestId, ok: true, results: req.sets.map((v) => this.problem!.calculate(v)) };
        }
        for (const f of this.listeners) f({ data });
      });
    }
    terminate(): void {}
  }

  beforeEach(() => {
    asked = [];
    batches = [];
    vi.stubGlobal("Worker", StandInWorker);
    vi.stubGlobal("navigator", { hardwareConcurrency: 4, gpu: {} });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function fit(instrument: InstrumentParameters, xUnit: PowderPattern["xUnit"], from: number, to: number): Promise<string> {
    const structure = exampleStructure();
    const grid = Array.from({ length: 400 }, (_, i) => from + (i * (to - from)) / 399);
    const radiation: PowderPattern["radiation"] = { kind: "neutron", wavelength: xUnit === "tof" ? 1 : 1.54 };
    const empty: PowderPattern = { id: "p", name: "s", xUnit, radiation, points: grid.map((x) => ({ x, yObs: 0 })) };
    const s0 = buildPowderSpec(structure, empty, instrument, true, 2, {});
    const sim = powderCurves(structure, empty, s0.params.map((p) => (p.kind === "scale" ? { ...p, value: 1 } : p)), s0.bindings, s0.profile);
    const pattern: PowderPattern = { ...empty, points: grid.map((x, i) => ({ x, yObs: sim.yCalc[i]! + 10, sigma: 1 })) };
    const s = buildPowderSpec(structure, pattern, instrument, true, 2, {});
    const parameters = s.params.map((p) => ({ ...p, value: p.kind === "scale" ? 1 : p.value, fixed: !["scale", "background", "bIso"].includes(p.kind) }));
    const client = new ComputeClient();
    const r = await client.refinePowderParallel({ structure, pattern, parameters, bindings: s.bindings, ...s.profile, options: { maxIterations: 2 }, useGpu: true });
    client.dispose();
    return r.status;
  }

  it("a constant-wavelength fit asked to use it does, in one evaluator", async () => {
    await fit({ kind: "constantWavelength", wavelength: 1.54, radiationKind: "neutron", u: 60, v: -12, w: 230, x: 8, y: 2 }, "twoTheta", 20, 120);
    expect(asked).toEqual([true]);
  });

  it("a time-of-flight fit asked to use it does not: every evaluator of its pool is the f64 one", async () => {
    await fit({ kind: "tof", difC: 9000, difA: 0, zero: 0 }, "tof", 6000, 30000);
    expect(asked.length).toBeGreaterThan(1);
    expect(asked).not.toContain(true);
  });

  /** The half-spread of a row's values over the first Jacobian's sets, as a fraction of its value: the relative difference step. */
  const relativeStep = (id: string): number => {
    const seen = [...new Set(batches.slice(0, asked.length).flat().map((set) => set[id]!))].sort((a, b) => a - b);
    expect(seen.length).toBe(3); // p − h, p, p + h
    return (seen[2]! - seen[0]!) / 2 / seen[1]!;
  };

  it("the kernel's B_iso columns are differenced over the wide step, the f64 pool's over the engine's", async () => {
    await fit({ kind: "constantWavelength", wavelength: 1.54, radiationKind: "neutron", u: 60, v: -12, w: 230, x: 8, y: 2 }, "twoTheta", 20, 120);
    const bRow = Object.keys(batches[0]![0]!).find((id) => id.startsWith("B_"))!;
    expect(relativeStep(bRow)).toBeCloseTo(GPU_DIFFERENCE_STEPS.bIso!.relative, 9);
    asked = [];
    batches = [];
    await fit({ kind: "tof", difC: 9000, difA: 0, zero: 0 }, "tof", 6000, 30000);
    expect(relativeStep(bRow)).toBeCloseTo(1e-5, 9);
  });

  it("the wide step covers the rows that move a pattern only through |F|², and not the cell", () => {
    expect(Object.keys(GPU_DIFFERENCE_STEPS).sort()).toEqual(["bIso", "occupancy", "positionShift", "uAniso"]);
    // A position shift of 1e-4 of the cell: its truncation error (2π·|H|·h)²/6 stays below 3e-5 to |H| = 20.
    expect((2 * Math.PI * 20 * GPU_DIFFERENCE_STEPS.positionShift!.floor) ** 2 / 6).toBeLessThan(3e-5);
  });

  it("goes by the pattern's axis alone", () => {
    expect(gpuServesPowderPattern({ xUnit: "tof" })).toBe(false);
    for (const xUnit of ["twoTheta", "q", "dSpacing"] as const) expect(gpuServesPowderPattern({ xUnit }), xUnit).toBe(true);
  });
});
