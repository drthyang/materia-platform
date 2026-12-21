import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { RefinementProblem } from "@/core/refinement/engine";
import type { RefinementOptions, RefinementParameter, RefinementResult } from "@/core/refinement/types";
import type { RefinePowderRequest } from "@/workers/protocol";
import type { PowderPattern } from "@/core/diffraction/types";

/**
 * Characterization: what `refine_powder` does with its `staged` option.
 *
 * Two things are recorded, neither of them a final number:
 *  - the request that reaches `runPowderRefinement`;
 *  - every least-squares run the engine executes, with the parameters free in
 *    it. A staged sequence is several runs over a growing free set; a flat fit
 *    is one run with everything free.
 *
 * The controls pin that the recorder sees a staged sequence when one runs, and
 * that on this fixture staged and flat fits end on different numbers. The last
 * two tests state what a `staged: true` call should do; they FAIL at 93c66ef.
 */

const seen = vi.hoisted(() => ({ requests: [] as unknown[], runs: [] as string[][] }));

vi.mock("@/core/refinement/engine", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/core/refinement/engine")>();
  return {
    ...real,
    refine: (problem: RefinementProblem, options?: Partial<RefinementOptions>): RefinementResult => {
      seen.runs.push(problem.parameters.filter((p) => !p.fixed && !p.expression).map((p) => p.id));
      return real.refine(problem, options);
    },
  };
});

vi.mock("@/workers/runPowder", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/workers/runPowder")>();
  return {
    ...real,
    runPowderRefinement: (...args: Parameters<typeof real.runPowderRefinement>): RefinementResult => {
      seen.requests.push(args[0]);
      return real.runPowderRefinement(...args);
    },
  };
});

const { runPowderRefinement } = await import("@/workers/runPowder");
const { TOOL_REGISTRY } = await import("@/mcp/registry");
const { buildPowderSpec } = await import("@/app/powderSpec");
const { powderCurves } = await import("@/core/workflow/powder");
const { DEFAULT_STAGE_KINDS } = await import("@/core/workflow/structureRefinement");
const { exampleStructure } = await import("@/examples/mn3ga");

/**
 * Synthetic, noise-free Mn₃Ga neutron pattern with peaks about 0.4° wide,
 * started from twice the true scale and cell lengths too long by `cellFactor`,
 * with B_iso free too. The start is far enough off that the order in which
 * parameters are freed decides where the fit ends.
 */
function fixture(cellFactor = 1.004, maxIterations = 3) {
  const structure = exampleStructure();
  const instrument = { kind: "constantWavelength" as const, wavelength: 1.54, radiationKind: "neutron" as const, u: 200, v: -100, w: 300, x: 0, y: 5 };
  const grid = Array.from({ length: 900 }, (_, i) => 10 + (i * 80) / 899);
  const empty: PowderPattern = { id: "p", name: "s", xUnit: "twoTheta", radiation: { kind: "neutron", wavelength: 1.54 }, points: grid.map((x) => ({ x, yObs: 0 })) };
  const spec0 = buildPowderSpec(structure, empty, instrument, true, 3, {});
  const sim = powderCurves(structure, empty, spec0.params.map((p) => (p.kind === "scale" ? { ...p, value: 0.004 } : p)), spec0.bindings, spec0.profile);
  const pattern: PowderPattern = { ...empty, points: grid.map((x, i) => ({ x, yObs: (sim.yCalc[i] ?? 0) + 25 })) };
  const spec = buildPowderSpec(structure, pattern, instrument, true, 3, {});
  const parameters: RefinementParameter[] = spec.params.map((p) =>
    p.kind === "scale" ? { ...p, value: 0.008 }
      : p.kind === "cellLength" ? { ...p, value: p.value * cellFactor }
        : p.kind === "bIso" ? { ...p, fixed: false }
          : { ...p });
  return { structure, pattern, parameters, bindings: spec.bindings, profile: spec.profile, maxIterations };
}

const freeOf = (ps: readonly RefinementParameter[]): string[] => ps.filter((p) => !p.fixed && !p.expression).map((p) => p.id);

/** The tool as an MCP client reaches it: its input schema first, then the registered handler. */
async function callTool(args: Record<string, unknown>): Promise<{ result: RefinementResult; parallel: unknown }> {
  const tool = TOOL_REGISTRY.find((t) => t.name === "refine_powder")!;
  const parsed = z.object(tool.inputSchema).parse(args);
  expect(parsed.staged).toBe(args.staged); // the schema accepts the option and hands it on
  return (await tool.handler(parsed)) as { result: RefinementResult; parallel: unknown };
}

const direct = (f: ReturnType<typeof fixture>, staged?: RefinePowderRequest["staged"]): RefinementResult => {
  const { maxIterations, profile, ...rest } = f;
  return runPowderRefinement({ type: "refinePowder", requestId: 0, ...rest, ...profile, options: { maxIterations }, ...(staged ? { staged } : {}) });
};

describe("refine_powder and its `staged` option", () => {
  beforeEach(() => {
    seen.requests.length = 0;
    seen.runs.length = 0;
  });

  // Two starts, since neither order is always the better one: with 3 cycles from
  // a cell 0.4 % long the stages get home and the flat fit does not; with the
  // tool's default 20 cycles from 1.5 % long it is the other way round.
  it.each([[1.004, 3], [1.015, 20]])("control: a stage list handed to runPowderRefinement runs a growing sequence and ends elsewhere than the flat fit (cell × %f, %i cycles)", (cellFactor, cycles) => {
    const f = fixture(cellFactor, cycles);
    const staged = direct(f, DEFAULT_STAGE_KINDS);
    const stagedRuns = seen.runs.splice(0);
    const flat = direct(f);
    const flatRuns = seen.runs.splice(0);
    const line = (r: RefinementResult, runs: string[][]): string => `${runs.length} run(s), free counts ${runs.map((x) => x.length).join(" ")}; ${r.status}, wR ${(100 * r.agreement.rWeighted!).toFixed(2)} %, a ${r.parameters.cell_a!.toFixed(5)}`;
    console.log(`control, cell × ${cellFactor}, ${cycles} cycles\n  stage list: ${line(staged, stagedRuns)}\n  flat:       ${line(flat, flatRuns)}`);
    expect(stagedRuns.length).toBeGreaterThan(1);
    expect(stagedRuns[0]).toEqual(["scale"]);
    expect(flatRuns).toEqual([freeOf(f.parameters)]);
    // Not a last-bit difference: the two end on fits a user would tell apart.
    expect(Math.abs(staged.agreement.rWeighted! - flat.agreement.rWeighted!)).toBeGreaterThan(0.1);
  });

  it("control: refine_powder without `staged` is one flat run on the serial path", async () => {
    const f = fixture();
    const out = await callTool({ ...f, staged: false });
    expect(out.parallel).toBeNull();
    expect(seen.requests).toHaveLength(1);
    expect(seen.runs).toEqual([freeOf(f.parameters)]);
  });

  it("staged: true reaches runPowderRefinement as a stage list", async () => {
    await callTool({ ...fixture(), staged: true });
    expect(seen.requests).toHaveLength(1);
    const request = seen.requests[0] as RefinePowderRequest;
    console.log(`refine_powder staged: true → request keys: ${Object.keys(request).join(", ")}`);
    expect(request.staged?.length ?? 0, "stages in the request").toBeGreaterThan(0);
  });

  it("staged: true executes a staged sequence", async () => {
    const f = fixture();
    const out = await callTool({ ...f, staged: true });
    const runs = seen.runs.splice(0);
    console.log(`refine_powder staged: true → ${runs.length} run(s), free counts ${runs.map((r) => r.length).join(" ")}; wR ${out.result.agreement.rWeighted}`);
    expect(runs[0], "parameters free in the first run").toEqual(["scale"]);
    expect(runs.length, "least-squares runs executed").toBeGreaterThan(1);
  });
});
