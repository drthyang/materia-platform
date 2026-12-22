import { describe, expect, it } from "vitest";
import type { RefinementResult } from "@/core/refinement/types";
import type { PowderCompute } from "@/app/powderPage";
import { newSession } from "@/app/powderSession";
import { exampleStructure } from "@/examples/mn3ga";
import { ComputeClient } from "@/workers/computeClient";
import { executor, fakeHost, sessionPort } from "@/testSupport/agentHeadless";
import { ATOM_MOVE_ADVICE } from "@/core/diagnostics/atomMoveReading";
import { ATOM_MOVE_WARNING } from "@/core/diagnostics/thresholds";

/**
 * THY-128: the Agent's refine output states a cycle that moved an atom far,
 * in one line and a sentence, and is the output it was when no cycle did.
 * The far move is put on the engine's own result where the page receives it
 * (the compute client), so everything after it is the app's.
 */

const parse = (text: string): Record<string, unknown> => JSON.parse(text) as Record<string, unknown>;

/** The real client; `mark` may add to the result of a powder refinement before the page sees it. */
function client(mark: (r: RefinementResult) => RefinementResult): PowderCompute {
  const real = new ComputeClient();
  const pass = <K extends keyof PowderCompute>(call: K) => ((...args: unknown[]) => (real[call] as (...a: unknown[]) => unknown).apply(real, args)) as unknown as PowderCompute[K];
  return {
    refinePowderParallel: (async (...args: Parameters<PowderCompute["refinePowderParallel"]>) => mark(await real.refinePowderParallel(...args))) as PowderCompute["refinePowderParallel"],
    refineMagneticPowderParallel: pass("refineMagneticPowderParallel"),
    leBailPrefit: pass("leBailPrefit"),
    refinePowderMultiStart: pass("refinePowderMultiStart"),
    refineMagneticPowderMultiStart: pass("refineMagneticPowderMultiStart"),
    samplePowderPosterior: pass("samplePowderPosterior"),
    sampleMagneticPowderPosterior: pass("sampleMagneticPowderPosterior"),
  };
}

async function refineOutput(mark: (r: RefinementResult) => RefinementResult): Promise<Record<string, unknown>> {
  const start = newSession(exampleStructure());
  const { port } = sessionPort({
    ...start,
    powderParams: start.powderParams.map((p) => ({ ...p, fixed: true, ...(p.kind === "scale" ? { value: p.value * 0.6 } : {}) })),
  }, undefined, { client: client(mark) });
  const { ex } = executor(fakeHost(port).host, "auto");
  await ex.run("set_free", { free: ["scale"] });
  return parse((await ex.run("refine", {})).text);
}

describe("the Agent's refine output and a cycle that moved an atom far", () => {
  it("has no such line for a fit whose atoms moved little", async () => {
    const out = await refineOutput((r) => r);
    expect(out.refined).toBe(true);
    expect("atomMoveWarning" in out).toBe(false);
  });

  it("states the atom, its displacement and the cycle, and changes nothing else", async () => {
    const calm = await refineOutput((r) => r);
    const out = await refineOutput((r) => ({ ...r, diagnostics: { ...r.diagnostics!, largeAtomMoves: [{ cycle: 2, atom: "Mn1", distance: 1.2345 }] } }));
    expect(out.atomMoveWarning).toBe(`Mn1 moved 1.23 Å in cycle 2: more than ${ATOM_MOVE_WARNING} Å in one cycle. ${ATOM_MOVE_ADVICE}`);
    const { atomMoveWarning: _warning, step: _step, ...rest } = out;
    const { step: _calmStep, ...calmRest } = calm;
    expect(rest).toEqual(calmRest);
  });
});
