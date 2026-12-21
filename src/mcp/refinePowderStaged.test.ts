import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { RefinementProblem } from "@/core/refinement/engine";
import type { RefinementOptions, RefinementParameter, RefinementResult } from "@/core/refinement/types";
import type { RefinePowderRequest } from "@/workers/protocol";
import type { PowderPattern } from "@/core/diffraction/types";

/**
 * `refine_powder` is one least-squares run over the parameters the caller
 * freed; it has no `staged` option. (It had one that did nothing but turn the
 * worker pool off: the caller got a flat fit and was not told.) The agent
 * stages a fit by choosing what to free in each call.
 *
 * What is recorded is not a final number but every least-squares run the
 * engine executes, with the parameters free in it: a staged sequence is
 * several runs over a growing free set, a flat fit one run with everything
 * free. The first test pins that the recorder tells the two apart, and that
 * on this fixture they end on different fits.
 */

const seen = vi.hoisted(() => ({ runs: [] as string[][], poolsAsked: 0 }));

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

vi.mock("@/mcp/nodeEvaluator", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/mcp/nodeEvaluator")>();
  return {
    ...real,
    createNodeEvaluatorPool: (...args: Parameters<typeof real.createNodeEvaluatorPool>) => {
      seen.poolsAsked++;
      return real.createNodeEvaluatorPool(...args);
    },
  };
});

const { runPowderRefinement } = await import("@/workers/runPowder");
const { TOOL_REGISTRY } = await import("@/mcp/registry");
const { createMateriaServer } = await import("@/mcp/host");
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

const direct = (f: ReturnType<typeof fixture>, staged?: RefinePowderRequest["staged"]): RefinementResult => {
  const { maxIterations, profile, ...rest } = f;
  return runPowderRefinement({ type: "refinePowder", requestId: 0, ...rest, ...profile, options: { maxIterations }, ...(staged ? { staged } : {}) });
};

/** A real MCP client on the server, over the in-memory transport. */
async function connected(): Promise<Client> {
  const client = new Client({ name: "refine-powder-test", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([createMateriaServer({ roots: [] }).connect(a), client.connect(b)]);
  return client;
}

describe("refine_powder is one flat fit", () => {
  beforeEach(() => {
    seen.runs.length = 0;
    seen.poolsAsked = 0;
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

  it("offers no `staged` option; the tools that run stages keep theirs", async () => {
    expect(TOOL_REGISTRY.filter((t) => "staged" in t.inputSchema).map((t) => t.name).sort()).toEqual(["refine_magnetic_powder", "refine_mpdf", "refine_pdf"]);
    const client = await connected();
    const { tools } = await client.listTools();
    expect(JSON.stringify(tools.find((t) => t.name === "refine_powder"))).not.toMatch(/staged/i);
    await client.close();
  });

  it("makes one run with every freed parameter free, and asks for the pool", async () => {
    const f = fixture();
    const tool = TOOL_REGISTRY.find((t) => t.name === "refine_powder")!;
    await tool.handler(z.object(tool.inputSchema).parse(f));
    expect(seen.runs).toEqual([freeOf(f.parameters)]);
    expect(seen.poolsAsked).toBe(1);
  });

  // The transport drops an argument no tool declares, for every tool: an old
  // caller gets the flat fit it always got, under the pool rule of any other.
  it("a caller that still sends `staged: true` gets that same flat fit, with no error", async () => {
    const f = JSON.parse(JSON.stringify(fixture())) as Record<string, unknown>;
    const client = await connected();
    const agreement = async (args: Record<string, unknown>): Promise<unknown> => {
      const r = await client.callTool({ name: "refine_powder", arguments: args });
      expect(r.isError, JSON.stringify(r.content)).toBeFalsy();
      return (r.structuredContent as unknown as { result: RefinementResult }).result.agreement;
    };
    expect(await agreement({ ...f, staged: true })).toEqual(await agreement(f));
    const all = freeOf(fixture().parameters);
    expect(seen.runs).toEqual([all, all]);
    expect(seen.poolsAsked).toBe(2);
    await client.close();
  });
});
