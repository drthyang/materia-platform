import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RefinementProblem } from "@/core/refinement/engine";
import type { ParameterKind, RefinementOptions, RefinementParameter, RefinementResult } from "@/core/refinement/types";
import type { EvaluatorMessage, NodeWorkerLike } from "@/mcp/nodeEvaluator";
import type { EvaluatorSpec } from "@/workers/protocol";
import type { PowderPattern } from "@/core/diffraction/types";

/**
 * `refine_powder` takes one Jacobian, central finite differences, whether it
 * runs on the worker pool or in this thread: the pooled path is the reference,
 * so a machine too small for a pool gives the same numbers bit for bit. The
 * shared serial runner prefers the closed-form occupancy and B_iso columns,
 * which moved the last digits of any fit with one of those free.
 *
 * Real worker threads need the bundled server (nodeEvaluator.ts), so the pool
 * here is the real `poolOver` on workers of this process, each answering with
 * the service a thread runs, across structured clones. The same comparison on
 * real threads is scripts/refine-powder-jacobian/compare.mjs.
 */

const seen = vi.hoisted(() => ({
  pool: false,
  runs: [] as { driver: string; analytic: boolean | undefined; columns: number }[],
}));

vi.mock("@/core/refinement/engine", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/core/refinement/engine")>();
  const recorded = (driver: string, problem: RefinementProblem, options: Partial<RefinementOptions> = {}): RefinementProblem => {
    const run = { driver, analytic: options.analyticDerivatives, columns: 0 };
    seen.runs.push(run);
    const closedForm = problem.analyticColumns;
    if (!closedForm) return problem;
    return { ...problem, analyticColumns: (free, values) => {
      const out = closedForm(free, values);
      run.columns += out.filter((c) => c !== null).length;
      return out;
    } };
  };
  return {
    ...real,
    refine: (problem: RefinementProblem, options?: Partial<RefinementOptions>) => real.refine(recorded("refine", problem, options), options),
    refineParallel: (...[problem, options, ...rest]: Parameters<typeof real.refineParallel>) => real.refineParallel(recorded("refineParallel", problem, options), options, ...rest),
  };
});

vi.mock("@/mcp/nodeEvaluator", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/mcp/nodeEvaluator")>();
  const worker = (spec: EvaluatorSpec): NodeWorkerLike => {
    const emitter = new EventEmitter();
    const answer = real.evaluatorService(structuredClone(spec));
    return {
      postMessage: (msg) => {
        const { id, ...rest } = structuredClone(msg) as EvaluatorMessage & { id: number };
        queueMicrotask(() => emitter.emit("message", structuredClone({ id, ...answer(rest as EvaluatorMessage) })));
      },
      on: (event, cb) => void emitter.on(event, cb as (...a: unknown[]) => void),
      terminate: async () => 0,
    };
  };
  return { ...real, createNodeEvaluatorPool: async (spec: EvaluatorSpec) => (seen.pool ? real.poolOver([worker(spec), worker(spec), worker(spec)], spec) : null) };
});

const { refine_powder } = await import("@/mcp/tools");
const { runPowderRefinement } = await import("@/workers/runPowder");
const { buildPowderSpec } = await import("@/app/powderSpec");
const { powderCurves } = await import("@/core/workflow/powder");
const { exampleStructure } = await import("@/examples/mn3ga");

/** Synthetic Mn₃Ga neutron pattern with a fixed ripple in place of noise, so that the fit ends on a real misfit. */
function fixture(alsoFree: readonly ParameterKind[]) {
  const structure = exampleStructure();
  const instrument = { kind: "constantWavelength" as const, wavelength: 1.54, radiationKind: "neutron" as const, u: 200, v: -100, w: 300, x: 0, y: 5 };
  const grid = Array.from({ length: 900 }, (_, i) => 10 + (i * 80) / 899);
  const empty: PowderPattern = { id: "p", name: "s", xUnit: "twoTheta", radiation: { kind: "neutron", wavelength: 1.54 }, points: grid.map((x) => ({ x, yObs: 0 })) };
  const spec0 = buildPowderSpec(structure, empty, instrument, true, 3, {});
  const sim = powderCurves(structure, empty, spec0.params.map((p) => (p.kind === "scale" ? { ...p, value: 0.004 } : p)), spec0.bindings, spec0.profile);
  const pattern: PowderPattern = { ...empty, points: grid.map((x, i) => ({ x, yObs: ((sim.yCalc[i] ?? 0) + 25) * (1 + 0.03 * Math.sin(1.7 * i)) })) };
  const spec = buildPowderSpec(structure, pattern, instrument, true, 3, {});
  const parameters: RefinementParameter[] = spec.params.map((p) =>
    p.kind === "scale" ? { ...p, value: 0.005 }
      : p.kind === "bIso" ? { ...p, value: p.value * 1.5, fixed: !alsoFree.includes("bIso") }
        : p.id === "occ_Mn1" ? { ...p, value: 0.9, fixed: !alsoFree.includes("occupancy") }
          : { ...p });
  return { structure, pattern, parameters, bindings: spec.bindings, profile: spec.profile };
}

async function fit(pool: boolean, args: Parameters<typeof refine_powder>[0]) {
  seen.pool = pool;
  seen.runs.length = 0;
  const out = await refine_powder(args);
  expect(seen.runs).toHaveLength(1);
  return { ...out, run: seen.runs[0]! };
}

describe("refine_powder's Jacobian, pooled and serial", () => {
  beforeEach(() => { seen.runs.length = 0; });

  it.each([
    ["no B or occupancy", []],
    ["B", ["bIso"]],
    ["B and an occupancy", ["bIso", "occupancy"]],
  ] as [string, ParameterKind[]][])("is finite differences on both paths, and the results are the same bits: %s free", async (_name, kinds) => {
    const pooled = await fit(true, fixture(kinds));
    const serial = await fit(false, fixture(kinds));
    expect(pooled.parallel).toEqual({ workers: 3 });
    expect(serial.parallel).toBeNull();
    // toStrictEqual compares numbers with Object.is: every value, esd, χ² and diagnostic, to the last bit.
    expect(serial.result).toStrictEqual(pooled.result);
    expect(serial.residual).toStrictEqual(pooled.residual);
    expect(pooled.run).toMatchObject({ driver: "refineParallel", columns: 0 });
    expect(serial.run).toMatchObject({ driver: "refine", columns: 0 });
    expect(serial.run.analytic).toBe(pooled.run.analytic);
  });

  it("does not move a multi-phase fit, which never pooled and has no closed-form columns", async () => {
    const { profile, ...rest } = fixture(["bIso"]);
    const second = { ...rest.structure, id: "second", name: "second" };
    const args = { ...rest, extraPhases: [second] };
    const tool = await fit(true, { ...args, profile });
    expect(tool.parallel).toBeNull();
    const direct = runPowderRefinement({ type: "refinePowder", requestId: 0, ...args, ...profile, options: { maxIterations: 20 } });
    expect(seen.runs.map((r) => r.columns)).toEqual([0, 0]);
    expect(tool.result).toStrictEqual(direct);
  });

  it("leaves the shared serial runner's own default alone: closed-form columns", () => {
    const { profile, ...rest } = fixture(["bIso"]);
    const direct: RefinementResult = runPowderRefinement({ type: "refinePowder", requestId: 0, ...rest, ...profile, options: { maxIterations: 20 } });
    expect(direct.agreement.rWeighted).toBeGreaterThan(0);
    expect(seen.runs).toHaveLength(1);
    expect(seen.runs[0]!.analytic).toBe(true);
    expect(seen.runs[0]!.columns).toBeGreaterThan(0);
  });
});
