/**
 * Dev-only measurement, run from the browser (it needs WebGPU): how far a fit
 * that takes |F|² from the WebGPU kernel is from the f64 CPU fit, at the
 * engine's own difference step and at the wider one the GPU path now uses
 * (gpuScope.ts `GPU_DIFFERENCE_STEPS`).
 *
 * Run: `npm run dev`, open the app in a browser with WebGPU, and in its console
 *   const m = await import("/materia-platform/scripts/gpuColumnProbe.ts");
 *   await m.measureGpuColumns();
 *
 * Per case (a synthetic constant-wavelength pattern with counting noise):
 *  - the B_iso and occupancy columns, central differences of the pattern with
 *    |F|² from the kernel and from the CPU at the same step, and each against
 *    the closed-form f64 column;
 *  - three fits from one start — CPU pool, kernel at the engine's step, kernel
 *    at the wider step — and the kernel fits' values and esds against the CPU's.
 */

import type { StructureModel } from "@/core/crystal/types";
import type { PowderPattern, Radiation } from "@/core/diffraction/types";
import type { RefinementParameter, RefinementResult } from "@/core/refinement/types";
import type { EvaluatorSpec } from "@/workers/protocol";
import type { InstrumentParameters } from "@/core/diffraction/instrument";
import { buildPowderSpec } from "@/app/powderSpec";
import { powderCurves } from "@/core/workflow/powder";
import { buildProblemForSpec } from "@/workers/runPowder";
import { GpuStructureFactor, gpuStructureFactorValidation } from "@/workers/gpuStructureFactor";
import { nuclearStructureFactorSquared } from "@/core/diffraction/structureFactor";
import { generateReflections } from "@/core/diffraction/reflections";
import { evaluatePowderBatchOnGpu } from "@/workers/gpuPowderEvaluator";
import { ComputeClient } from "@/workers/computeClient";
import { GPU_DIFFERENCE_STEPS } from "@/workers/gpuScope";
import { exampleStructure } from "@/examples/mn3ga";
import { GATA4SE8_NOMAD_CIF } from "@/examples/gata4se8Nomad";
import { parseCif } from "@/parsers/cif";

/** A seeded standard normal (mulberry32 + Box–Muller): the same noise on every run. */
function gaussian(seed: number): () => number {
  let a = seed >>> 0;
  const uniform = (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return () => Math.sqrt(-2 * Math.log(Math.max(uniform(), 1e-300))) * Math.cos(2 * Math.PI * uniform());
}

const FREE_KINDS = new Set(["scale", "background", "cellLength", "bIso", "positionShift", "zeroShift", "profileW"]);
const pct = (x: number): number => +(100 * x).toPrecision(3);

interface ColumnError {
  readonly row: string;
  readonly step: "engine" | "wide";
  readonly h: number;
  /** Kernel column against the CPU column at the same step: largest deviation over the column's largest value, %. */
  readonly kernelVsCpuMaxPct: number;
  /** The same, as the weighted norm of the difference over the weighted norm of the column, %. */
  readonly kernelVsCpuNormPct: number;
  /** Kernel column against the closed-form f64 column (round-off and truncation together), weighted norm, %. */
  readonly kernelVsAnalyticNormPct: number | null;
  /** CPU difference column against the closed-form one (truncation alone), weighted norm, %. */
  readonly cpuVsAnalyticNormPct: number | null;
}

async function measureCase(name: string, structure: StructureModel, radiation: Radiation & { wavelength: number }, client: ComputeClient) {
  const grid = Array.from({ length: 5501 }, (_, i) => 10 + i * 0.02);
  const instrument = {
    kind: "constantWavelength", wavelength: radiation.wavelength, radiationKind: radiation.kind === "xray" ? "xray" : "neutron",
    u: 60, v: -12, w: 230, x: 8, y: 2,
  } as unknown as InstrumentParameters;
  const empty: PowderPattern = { id: "probe", name, xUnit: "twoTheta", radiation, wavelength: radiation.wavelength, points: grid.map((x) => ({ x, yObs: 0 })) };

  // The truth: the structure as given, its tallest peak at 20 000 counts on a flat 200.
  const spec0 = buildPowderSpec(structure, empty, instrument, true, 3, {});
  let firstBackground = true;
  const truthAt = (scale: number): RefinementParameter[] => {
    firstBackground = true;
    return spec0.params.map((p) => {
      if (p.kind === "scale") return { ...p, value: scale };
      if (p.kind === "background") {
        const value = firstBackground ? 200 : 0;
        firstBackground = false;
        return { ...p, value };
      }
      return p;
    });
  };
  const unit = powderCurves(structure, empty, truthAt(1), spec0.bindings, spec0.profile).yCalc;
  const scale = 20000 / Math.max(...unit.map((v) => v - 200));
  const truth = powderCurves(structure, empty, truthAt(scale), spec0.bindings, spec0.profile).yCalc;
  const normal = gaussian(20261208);
  const pattern: PowderPattern = { ...empty, points: grid.map((x, i) => ({ x, yObs: Math.max(1, truth[i]! + Math.sqrt(Math.max(truth[i]!, 1)) * normal()) })) };

  // The fit: scale, background, cell, B_iso, positions, zero and W free; B_iso started a quarter high.
  const spec = buildPowderSpec(structure, pattern, instrument, true, 3, {});
  const start: RefinementParameter[] = spec.params.map((p) => ({
    ...p,
    fixed: p.expression ? true : !FREE_KINDS.has(p.kind),
    value: p.kind === "bIso" ? p.value * 1.25 : p.value,
  }));
  const request = {
    structure, pattern, parameters: start, bindings: spec.bindings, shape: spec.profile.shape,
    ...(spec.profile.eta !== undefined ? { eta: spec.profile.eta } : {}),
    ...(spec.profile.lorentz !== undefined ? { lorentz: spec.profile.lorentz } : {}),
    ...(spec.profile.backgroundType !== undefined ? { backgroundType: spec.profile.backgroundType } : {}),
  };
  const timed = async (options: Record<string, unknown>, useGpu: boolean): Promise<{ result: RefinementResult; seconds: number }> => {
    const t0 = performance.now();
    const result = await client.refinePowderParallel({ ...request, options: { maxIterations: 40, ...options }, useGpu });
    return { result, seconds: +((performance.now() - t0) / 1000).toFixed(2) };
  };
  const cpu = await timed({}, false);
  const kernelEngineStep = await timed({ differenceSteps: {} }, true);
  const kernelWideStep = await timed({}, true);

  const freeIds = start.filter((p) => !p.fixed).map((p) => p.id);
  const against = (fit: RefinementResult) => {
    let value = { row: "", over: 0 };
    let esd = { row: "", off: 0 };
    const bRows: Record<string, { valueOverEsd: number; esdOffPct: number }> = {};
    for (const id of freeIds) {
      const s = cpu.result.esd[id];
      if (!(s !== undefined && s > 0)) continue;
      const over = Math.abs(fit.parameters[id]! - cpu.result.parameters[id]!) / s;
      const off = Math.abs((fit.esd[id] ?? 0) / s - 1);
      if (over > value.over) value = { row: id, over };
      if (off > esd.off) esd = { row: id, off };
      if (start.find((p) => p.id === id)?.kind === "bIso") bRows[id] = { valueOverEsd: +over.toPrecision(3), esdOffPct: pct(off) };
    }
    return {
      status: fit.status, iterations: fit.history.length, wRpct: pct(fit.agreement.rWeighted ?? NaN),
      largestValueError: { row: value.row, esds: +value.over.toPrecision(3) },
      largestEsdError: { row: esd.row, pct: pct(esd.off) },
      bIso: bRows,
    };
  };

  // The columns, at the CPU fit's minimum.
  const atMinimum = start.map((p) => ({ ...p, value: cpu.result.parameters[p.id] ?? p.value }));
  const evaluatorSpec = { kind: "powder", ...request, parameters: atMinimum } as EvaluatorSpec;
  const problem = buildProblemForSpec(evaluatorSpec);
  const values: Record<string, number> = Object.fromEntries(atMinimum.map((p) => [p.id, p.value]));
  const free = atMinimum.filter((p) => !p.fixed && !p.expression);
  const analytic = problem.analyticColumns?.(free, free.map((p) => p.value));
  const w = problem.weights;
  const norm = (c: Float64Array): number => {
    let t = 0;
    for (let i = 0; i < c.length; i++) t += w[i]! * c[i]! * c[i]!;
    return Math.sqrt(t);
  };
  const diff = (a: Float64Array, b: Float64Array): Float64Array => a.map((v, i) => v - b[i]!);
  const largest = (c: Float64Array): number => c.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  const gpu = await GpuStructureFactor.create();
  const columns: ColumnError[] = [];
  if (gpu) {
    try {
      const rows = atMinimum.filter((p) => p.kind === "bIso" || p.kind === "occupancy" || p.kind === "positionShift").filter((p) => !p.expression);
      for (const p of rows) {
        const j = free.findIndex((f) => f.id === p.id);
        const exact = j >= 0 ? analytic?.[j] ?? null : null;
        const wide = GPU_DIFFERENCE_STEPS[p.kind]!;
        const steps: ["engine" | "wide", number][] = [
          ["engine", Math.max(1e-6, Math.abs(p.value) * 1e-5)],
          ["wide", Math.max(wide.floor, Math.abs(p.value) * wide.relative)],
        ];
        for (const [step, h] of steps) {
          const sets = [{ ...values, [p.id]: p.value + h }, { ...values, [p.id]: p.value - h }];
          const [kp, km] = await evaluatePowderBatchOnGpu(evaluatorSpec as Extract<EvaluatorSpec, { kind: "powder" }>, problem, gpu, sets);
          const cp = problem.calculate(sets[0]!);
          const cm = problem.calculate(sets[1]!);
          const kernel = kp!.map((v, i) => (v - km![i]!) / (2 * h));
          const cpuColumn = cp.map((v, i) => (v - cm[i]!) / (2 * h));
          columns.push({
            row: p.id, step, h,
            kernelVsCpuMaxPct: pct(largest(diff(kernel, cpuColumn)) / largest(cpuColumn)),
            kernelVsCpuNormPct: pct(norm(diff(kernel, cpuColumn)) / norm(cpuColumn)),
            kernelVsAnalyticNormPct: exact ? pct(norm(diff(kernel, exact)) / norm(exact)) : null,
            cpuVsAnalyticNormPct: exact ? pct(norm(diff(cpuColumn, exact)) / norm(exact)) : null,
          });
        }
      }
    } finally {
      gpu.dispose();
    }
  }

  return {
    case: name,
    points: grid.length,
    freeRows: freeIds.length,
    cpu: { status: cpu.result.status, iterations: cpu.result.history.length, wRpct: pct(cpu.result.agreement.rWeighted ?? NaN), seconds: cpu.seconds },
    kernelEngineStep: { ...against(kernelEngineStep.result), seconds: kernelEngineStep.seconds },
    kernelWideStep: { ...against(kernelWideStep.result), seconds: kernelWideStep.seconds },
    kernelAvailable: gpu !== null,
    columns,
  };
}

export async function measureGpuColumns(only?: number) {
  const gata4se8: StructureModel = { ...parseCif(GATA4SE8_NOMAD_CIF, "gata4se8"), id: "gata4se8", name: "GaTa4Se8" };
  const cases: [string, StructureModel, Radiation & { wavelength: number }][] = [
    ["GaTa4Se8, CW neutron 1.54 A", gata4se8, { kind: "neutron", wavelength: 1.54 }],
    ["GaTa4Se8, CW X-ray 1.5406 A", gata4se8, { kind: "xray", wavelength: 1.5406 }],
    ["Mn3Ga, CW neutron 1.54 A", exampleStructure(), { kind: "neutron", wavelength: 1.54 }],
  ];
  const client = new ComputeClient();
  const out = [];
  for (let i = 0; i < cases.length; i++) {
    if (only !== undefined && only !== i) continue;
    const [name, structure, radiation] = cases[i]!;
    out.push(await measureCase(name, structure, radiation, client));
  }
  return out;
}

/**
 * The kernel's |F|² against the CPU's on GaTa₄Se₈ (F-43m, no inversion) with
 * X-rays at Cu Kα, on each reflection and on its Friedel mate: with f′ in the
 * form factor and f″ as its imaginary part the two differ, and the kernel must
 * give each.
 */
export async function measureKernelFriedel() {
  const model: StructureModel = { ...parseCif(GATA4SE8_NOMAD_CIF, "gata4se8"), id: "gata4se8", name: "GaTa4Se8" };
  const radiation: Radiation = { kind: "xray", wavelength: 1.5406 };
  const direct = generateReflections(model.cell, model.spaceGroup, 0.9, 8).map((r) => ({ h: r.h, k: r.k, l: r.l }));
  const hkls = [...direct, ...direct.map(({ h, k, l }) => ({ h: -h, k: -k, l: -l }))];
  const cpu = (h: number, k: number, l: number): number => nuclearStructureFactorSquared(model, radiation, h, k, l);
  let largestPairDifference = 0;
  for (const { h, k, l } of direct) largestPairDifference = Math.max(largestPairDifference, Math.abs(cpu(h, k, l) - cpu(-h, -k, -l)) / Math.max(cpu(h, k, l), 1e-30));
  const report = await gpuStructureFactorValidation(model, radiation, hkls, cpu);
  return { reflections: hkls.length, largestFriedelDifferencePct: pct(largestPairDifference), kernel: report };
}
