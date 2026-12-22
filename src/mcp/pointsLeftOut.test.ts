/**
 * The Copilot and MCP say how many points of a powder pattern a fit leaves out,
 * and why, in the page's words. Known answers: the points written into the
 * demo's pattern here, counted by hand.
 */
import { describe, expect, it } from "vitest";
import { MAGNETIC_TRUTH, mn3gaMagneticSession, mn3gaSession } from "@/agent/evals/pages";
import { magneticSubgroupLattice, latticeRepresentatives } from "@/core/magnetic/subgroupLattice";
import type { Session } from "@/app/powderSession";
import { leftOutNote, selectPoints } from "@/core/refinement/pointSelection";
import { build_magnetic_model, evaluate_pattern, refine_magnetic_powder, refine_moments, refine_powder } from "@/mcp/tools";
import { executor, fakeHost, sessionPort } from "@/testSupport/agentHeadless";

type Point = Session["pattern"]["points"][number];
/** The page with its first points −3 (GSAS's mark) and two points 0, its errors tripled: not √y, so not raw counts. */
const marked = (s: Session, mask = 7): Session => ({ ...s, pattern: { ...s.pattern, points: s.pattern.points.map((p, i): Point => (i < mask ? { ...p, yObs: -3 } : i === 100 || i === 200 ? { ...p, yObs: 0 } : p.yObs === 0 ? { ...p, yObs: 0.5 } : p)).map((p): Point => (p.sigma === undefined ? p : { ...p, sigma: 3 * p.sigma })) } });
/** The demo's own pattern without what the test does not write. */
const whole = (s: Session): Session => ({ ...s, pattern: { ...s.pattern, points: s.pattern.points.map((p): Point => ({ ...p, yObs: Math.max(p.yObs, 0.5) })) } });
const held = (s: Session) => ({ structure: s.structure, pattern: s.pattern, parameters: s.powderParams.map((p) => ({ ...p, fixed: p.kind !== "scale" })), bindings: [...s.powderBindings], profile: s.powderProfile });
const dataOf = async (s: Session): Promise<Record<string, unknown>> => {
  const { port } = sessionPort(s);
  return (JSON.parse((await executor(fakeHost(port).host, "auto").ex.run("get_state", {})).text) as { data: Record<string, unknown> }).data;
};

describe("points left out of a powder fit", () => {
  const page = marked(whole(mn3gaSession()));
  const n = page.pattern.points.length;
  const x = page.pattern.points.map((p) => p.x);
  const why = "7 at the repeated value −3 (a mask), 2 zeros in data that are not raw counts";

  it("refine_powder and evaluate_pattern give their number and why, beside the count of those fitted", async () => {
    const fit = await refine_powder({ ...held(page), maxIterations: 1 });
    expect(fit.pointsLeftOut).toMatchObject({ count: 9, why });
    expect(fit.pointsLeftOut!.meaning).toMatch(/^A repeated negative value is taken for a mark of points without data.*To fit them, load the raw counts\.$/);
    expect(fit.observationCount).toBe(n - 9);
    const scored = evaluate_pattern(held(page));
    expect(scored.pointsLeftOut).toEqual(fit.pointsLeftOut);
    expect(scored.observationCount).toBe(n - 9);
  }, 60_000);

  it("counts those inside the fit window alone", async () => {
    const fitRange = { min: x[5]!, max: x[150]! };
    const fit = await refine_powder({ ...held(page), fitRange, maxIterations: 1 });
    expect(fit.pointsLeftOut).toMatchObject({ count: 3, why: "2 at the repeated value −3 (a mask), 1 zero in data that are not raw counts" });
  }, 60_000);

  it("the magnetic fits too", async () => {
    const s = marked(whole(mn3gaMagneticSession()));
    const truth = latticeRepresentatives(magneticSubgroupLattice(s.structure.spaceGroup.operations, MAGNETIC_TRUTH.k))[Number(MAGNETIC_TRUTH.id.slice(1)) - 1]!;
    const mm = build_magnetic_model({ structure: s.structure, ionLabels: ["Mn1"], operations: [...truth.candidate.operations], k: [...MAGNETIC_TRUTH.k], moment: 2 });
    const args = { ...held(s), magnetic: mm.magnetic, bindings: [...s.powderBindings, ...mm.bindings], parameters: [...held(s).parameters, ...mm.parameters] };
    const nuclear = await refine_magnetic_powder({ ...args, staged: false, maxIterations: 1 });
    expect(nuclear.pointsLeftOut).toMatchObject({ count: 9, why });
    expect(nuclear.observationCount).toBe(s.pattern.points.length - 9);
    // refine_moments gives the same outputs (magneticPowderOutputs); inside a window that has none of the points, nothing is said.
    expect((await refine_moments({ ...args, fitRange: { min: s.pattern.points[210]!.x, max: s.pattern.points.at(-1)!.x } })))
      .not.toHaveProperty("pointsLeftOut");
    expect((await refine_moments(args)).pointsLeftOut).toMatchObject({ count: 9, why });
  }, 60_000);

  it("the Copilot's get_state has the page's words", async () => {
    const data = await dataOf(page);
    const note = leftOutNote(selectPoints(page.pattern.points.map((p) => p.yObs), page.pattern.points), x, null)!;
    expect(data.pointsLeftOut).toEqual({ count: 9, why, meaning: note.detail });
    expect(note.line).toBe(`9 points are left out of the fit and wR: ${why}.`);
    expect(data.observations).toBe(n - 9);
  }, 60_000);

  it("says nothing where every point is fitted", async () => {
    const s = whole(mn3gaSession());
    expect(await refine_powder({ ...held(s), maxIterations: 1 })).not.toHaveProperty("pointsLeftOut");
    expect(evaluate_pattern(held(s))).not.toHaveProperty("pointsLeftOut");
    expect(await dataOf(s)).not.toHaveProperty("pointsLeftOut");
  }, 60_000);
});
