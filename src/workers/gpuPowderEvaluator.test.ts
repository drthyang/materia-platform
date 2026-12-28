import { describe, it, expect } from "vitest";
import { evaluatePowderBatchOnGpu } from "@/workers/gpuPowderEvaluator";
import { buildProblemForSpec } from "@/workers/runPowder";
import type { EvaluatorSpec } from "@/workers/protocol";
import type { GpuStructureFactor, SfReflection } from "@/workers/gpuStructureFactor";
import type { ExpandedAtom } from "@/core/diffraction/structureFactor";
import { buildPowderSpec } from "@/app/powderSpec";
import { exampleStructure } from "@/examples/mn3ga";
import { applyParameters } from "@/core/workflow/apply";
import { powderCurves, reflectionDRange, reflectionsOf } from "@/core/workflow/powder";
import { generateReflections } from "@/core/diffraction/reflections";
import { neutronAmplitude } from "@/core/scattering/neutron";
import type { PowderPattern } from "@/core/diffraction/types";

/**
 * The GPU powder evaluator's PLUMBING — grouping columns by cell, aligning the
 * batched |F|² back to each column, and injecting through the forward model —
 * validated in node with a STUB GPU that returns the CPU's own |F|² (through the
 * real Float32Array interface). The actual kernel numerics are validated on
 * hardware (gpuValidationHarness); here a plumbing bug (wrong column order,
 * mis-grouping, misaligned injection) would swap strong/weak reflections and blow
 * the deviation far past the f32 contract, so it is caught without a GPU.
 */
describe("evaluatePowderBatchOnGpu (plumbing, stub GPU)", () => {
  const structure = exampleStructure();
  const inst = { kind: "constantWavelength" as const, wavelength: 1.54, radiationKind: "neutron" as const, u: 60, v: -12, w: 230, x: 8, y: 2 };

  // Stub kernel: |F_N|² from the expanded atom list + reflection, mirroring the
  // WGSL formula in f64 (then truncated to f32 by the Float32Array return, like
  // real hardware). Neutron isotropic is enough to exercise the plumbing.
  function stubF2(atoms: readonly ExpandedAtom[], r: SfReflection): number {
    let fr = 0;
    let fi = 0;
    for (const a of atoms) {
      const amp = neutronAmplitude(a.element, a.isotope);
      const dw = a.adp.kind === "isotropic" ? Math.exp(-a.adp.bIso * r.s * r.s) : 1;
      const w = a.occupancy * dw;
      const arg = r.h * a.position[0]! + r.k * a.position[1]! + r.l * a.position[2]!;
      const phase = 2 * Math.PI * (arg - Math.floor(arg));
      fr += w * (amp.re * Math.cos(phase) - amp.im * Math.sin(phase));
      fi += w * (amp.re * Math.sin(phase) + amp.im * Math.cos(phase));
    }
    return fr * fr + fi * fi;
  }
  const stubGpu = {
    computeIntensities: (models: readonly (readonly ExpandedAtom[])[], reflections: readonly SfReflection[]) =>
      Promise.resolve(models.map((atoms) => Float32Array.from(reflections.map((r) => stubF2(atoms, r))))),
  } as unknown as GpuStructureFactor;

  function makeSpec(from = 10, to = 90, model = structure): { spec: Extract<EvaluatorSpec, { kind: "powder" }>; params: ReturnType<typeof buildPowderSpec>["params"] } {
    const grid = Array.from({ length: 900 }, (_, i) => from + (i * (to - from)) / 899);
    let pattern: PowderPattern = { id: "p", name: "s", xUnit: "twoTheta", radiation: { kind: "neutron", wavelength: 1.54 }, points: grid.map((x) => ({ x, yObs: 0 })) };
    const spec0 = buildPowderSpec(model, pattern, inst, true, 3, {});
    const sim = powderCurves(model, pattern, spec0.params.map((p) => (p.kind === "scale" ? { ...p, value: 4 } : p)), spec0.bindings, spec0.profile);
    pattern = { ...pattern, points: grid.map((x, i) => ({ x, yObs: (sim.yCalc[i] ?? 0) + 15 })) };
    const spec = buildPowderSpec(model, pattern, inst, true, 3, {});
    const params = spec.params.map((p) => ({ ...p, value: p.kind === "scale" ? 4 : p.value }));
    const evalSpec: Extract<EvaluatorSpec, { kind: "powder" }> = {
      kind: "powder", structure: model, pattern, parameters: params, bindings: spec.bindings, shape: spec.profile.shape,
      ...(spec.profile.eta !== undefined ? { eta: spec.profile.eta } : {}),
    };
    return { spec: evalSpec, params };
  }

  it("GPU-injected batch matches the CPU forward model within the f32 contract", async () => {
    const { spec, params } = makeSpec();
    const problem = buildProblemForSpec(spec);
    const base: Record<string, number> = {};
    for (const p of params) base[p.id] = p.value;

    // A realistic Jacobian batch: baseline + perturbations of several kinds,
    // including a CELL perturbation (its own reflection group) to exercise the
    // multi-group path and the same-cell grouping of the rest.
    const bump = (kinds: string[], d: number): Record<string, number> => {
      const s = { ...base };
      for (const p of params) if (kinds.includes(p.kind)) s[p.id] = p.value + d;
      return s;
    };
    const sets = [base, bump(["occupancy"], -0.02), bump(["bIso"], 0.3), bump(["positionShift"], 1e-3), bump(["cellLength"], 5e-3), bump(["scale"], 1)];

    const gpuOut = await evaluatePowderBatchOnGpu(spec, problem, stubGpu, sets);
    const cpuOut = sets.map((s) => problem.calculate(s));

    expect(gpuOut.length).toBe(sets.length);
    for (let c = 0; c < sets.length; c++) {
      let scale = 1e-30;
      for (const v of cpuOut[c]!) scale = Math.max(scale, Math.abs(v));
      let maxRel = 0;
      for (let i = 0; i < cpuOut[c]!.length; i++) maxRel = Math.max(maxRel, Math.abs(gpuOut[c]![i]! - cpuOut[c]![i]!) / scale);
      expect(maxRel, `column ${c}`).toBeLessThan(1e-4);
    }
  });

  it("draws the peak of a reflection just outside the data, as the CPU does", async () => {
    // (110) of Mn₃Ga lies at 33.1° here; the data start 0.1° above it, and the zero shift moves it.
    const d110 = structure.cell.a / 2;
    const from = (2 * Math.asin(1.54 / (2 * d110)) * 180) / Math.PI + 0.1;
    const { spec, params } = makeSpec(from);
    const problem = buildProblemForSpec(spec);
    const base: Record<string, number> = {};
    for (const p of params) base[p.id] = p.value;
    const zero = params.find((p) => p.kind === "zeroShift")!.id;
    for (const shift of [0, 0.2]) {
      const set = { ...base, [zero]: shift };
      const [gpu] = await evaluatePowderBatchOnGpu(spec, problem, stubGpu, [set]);
      const cpu = problem.calculate(set);
      const top = Math.max(...cpu);
      cpu.forEach((v, i) => expect(Math.abs(gpu![i]! - v) / top).toBeLessThan(1e-4));
      // Not the background alone at the first point.
      expect(cpu[0]!).toBeGreaterThan(0.01 * top);
    }
  });

  it("lines up with the CPU's list where that has a gap: data from 171.5°, without the lines between 170° and them", async () => {
    // (006) at 170.7°, between the 170° limit and the data.
    const model = { ...structure, cell: { ...structure.cell, c: (6 * 1.54) / (2 * Math.sin((170.7 * Math.PI) / 360)) } };
    const { spec, params } = makeSpec(171.5, 175, model);
    const set: Record<string, number> = {};
    for (const p of params) set[p.id] = p.kind === "background" ? 0 : p.value;
    const applied = applyParameters(model, spec.bindings, set);
    const range = reflectionDRange(spec.pattern, applied);
    expect(reflectionsOf(applied, range).length).toBeLessThan(generateReflections(applied.model.cell, model.spaceGroup, range.dMin, range.dMax).length);
    const problem = buildProblemForSpec(spec);
    // Twice the |F|², so that a list of another length, which the CPU then computes itself, shows.
    const twice = { computeIntensities: async (...args: Parameters<GpuStructureFactor["computeIntensities"]>) => (await stubGpu.computeIntensities(...args)).map((f) => f.map((v) => 2 * v)) } as unknown as GpuStructureFactor;
    const [gpu] = await evaluatePowderBatchOnGpu(spec, problem, twice, [set]);
    const cpu = problem.calculate(set);
    const top = Math.max(...cpu);
    expect(top).toBeGreaterThan(0);
    cpu.forEach((v, i) => expect(Math.abs(gpu![i]! / 2 - v) / top).toBeLessThan(1e-4));
  });
});
