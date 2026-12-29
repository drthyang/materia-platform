/**
 * The Copilot and MCP say how many points of a powder pattern a fit leaves out,
 * and why, in the page's words. Known answers: the points written into the
 * demo's pattern here, counted by hand.
 */
import { describe, expect, it } from "vitest";
import { MAGNETIC_TRUTH, mn3gaMagneticSession, mn3gaSession } from "@/agent/evals/pages";
import { magneticSubgroupLattice, latticeRepresentatives } from "@/core/magnetic/subgroupLattice";
import { leftOutNote, pointsLeftOutView, selectPoints } from "@/core/refinement/pointSelection";
import { reportHtml } from "@/core/export/report";
import { reportMarkdown } from "@/core/export/reportMarkdown";
import { frozenReportMarkdown } from "@/core/export/reportMarkdownFrozen";
import { mn3gaPowgenExample } from "@/examples/mn3gaPowgen";
import { build_magnetic_model, check_cell_symmetry, evaluate_pattern, rank_next_parameters, refine_magnetic_powder, refine_moments, refine_powder } from "@/mcp/tools";
import { bundledSession, type Session } from "@/app/powderSession";
import { scoredWindow } from "@/app/shortD";
import { buildMagneticPowderProblem } from "@/core/workflow/magneticPowder";
import { buildPowderProblem } from "@/core/workflow/powder";
import { gata4se8NomadExample } from "@/examples/gata4se8Nomad";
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

  const answers = (s: Session) => {
    const { port } = sessionPort(s);
    const { ex } = executor(fakeHost(port).host, "auto");
    return { port, ex, ask: async (name: string, input: object = {}): Promise<Record<string, unknown>> => {
      const out = await ex.run(name, input);
      if (out.isError) throw new Error(`${name}: ${out.text}`);
      return JSON.parse(out.text) as Record<string, unknown>;
    } };
  };

  it("every answer of the Copilot that gives a wR has them, not get_state alone: the refinement, the Prefit, the checks", async () => {
    const { ask } = answers(page);
    for (const [name, input, wR] of [["refine", {}, "wR"], ["assess_refinement", {}, "verdict"], ["diagnose_fit", {}, "agreement"], ["rank_next_parameters", {}, "wrNow"], ["check_cell_symmetry", {}, "leBail"], ["refine", { mode: "thorough" }, "wR"]] as const) {
      const out = await ask(name, input);
      expect(out, name).toHaveProperty(wR);
      // The number and why; what the reasons mean is get_state's.
      expect(out.pointsLeftOut, name).toEqual({ count: 9, why });
    }
  }, 120_000);

  it("the magnetic step's readings too: its state, the ranking, the moments fit", async () => {
    const { ask, ex } = answers(marked(whole(mn3gaMagneticSession())));
    await ex.run("read_skill", { name: "magnetic-analysis" });
    expect((await ask("magnetic_state")).pointsLeftOut).toEqual({ count: 9, why });
    await ask("set_propagation_vector", { k: [0, 0, "1/2"] });
    const ranked = await ask("rank_magnetic_groups");
    expect(ranked.pointsLeftOut).toEqual({ count: 9, why });
    const chosen = await ask("choose_magnetic_group", { id: ranked.best });
    expect(chosen).toHaveProperty("chosen");
    expect(chosen.pointsLeftOut, "choose_magnetic_group").toEqual({ count: 9, why });
    const fitted = await ask("refine_moments");
    expect(String(fitted.note)).toContain("Moments fitted");
    expect(fitted.pointsLeftOut).toEqual({ count: 9, why });
    expect((await ask("continue_magnetic_refinement")).pointsLeftOut, "continue_magnetic_refinement").toEqual({ count: 9, why });
  }, 120_000);

  it("a review's case: 120 invented points, seven −3 and zeros at 40 and 80, σ 30; the group chosen after a ranking at k = (0, 0, ½)", async () => {
    const s = mn3gaMagneticSession();
    const all = s.pattern.points;
    const points = Array.from({ length: 120 }, (_, i): Point => ({ x: all[Math.floor((i * (all.length - 1)) / 119)]!.x, yObs: i < 7 ? -3 : i === 40 || i === 80 ? 0 : 500 + 40 * (i % 9), sigma: 30 }));
    const { ask, ex } = answers({ ...s, pattern: { ...s.pattern, points } });
    await ex.run("read_skill", { name: "magnetic-analysis" });
    await ask("set_propagation_vector", { k: [0, 0, "1/2"] });
    await ask("rank_magnetic_groups");
    const out = await ask("choose_magnetic_group", { id: "G1" });
    expect(out).toHaveProperty("nuclearOnlyWR");
    expect(out.pointsLeftOut).toEqual({ count: 9, why });
  }, 120_000);

  it("counted over the window the points fitted are counted over: where the reflection list ends inside the fit window, a point past it is in neither", async () => {
    // X-rays of 0.2 Å: the form factors end at d = 0.25 Å, 2θ = 2·asin(0.2/0.5) = 47.2°, inside the pattern.
    const s = whole(mn3gaSession());
    const at = (i: number): number => 5 + (75 * i) / 299;
    const xray: Session = { ...s, pattern: { id: "x", name: "x", xUnit: "twoTheta", radiation: { kind: "xray", wavelength: 0.2 }, points: Array.from({ length: 300 }, (_, i): Point => ({ x: at(i), yObs: i < 7 ? -3 : i === 100 || i === 299 ? 0 : 500, sigma: 30 })) } };
    const reached = xray.pattern.points.filter((p) => p.x <= (360 / Math.PI) * Math.asin(0.2 / 0.5)).length;
    const eight = "7 at the repeated value −3 (a mask), 1 zero in data that are not raw counts";
    const data = await dataOf(xray);
    expect(data.reflectionsTo).toContain("the end of the X-ray form-factor table");
    expect(data.pointsLeftOut).toMatchObject({ count: 8, why: eight });
    // The peak at the last d reaches a little to lower angles, so the list's reach ends just below 47.2°.
    expect(Number(data.observations) + 8).toBeLessThanOrEqual(reached);
    expect(Number(data.observations) + 8).toBeGreaterThan(0.8 * reached);
    const { port, ask } = answers(xray);
    expect((await ask("diagnose_fit")).pointsLeftOut).toEqual({ count: 8, why: eight });
    const report = port.reportInput!();
    expect(report.summary).toContain(`over ${data.observations as number} points (8 more left out: ${eight}).`);
  }, 60_000);

  it("MCP's cell check and next-parameter ranking", () => {
    expect(rank_next_parameters(held(page)).pointsLeftOut).toMatchObject({ count: 9, why });
    expect(check_cell_symmetry({ structure: page.structure, pattern: page.pattern }).pointsLeftOut).toMatchObject({ count: 9, why });
  }, 60_000);

  it("the reports count the points fitted, and say how many are left out and why: HTML and both Markdown", async () => {
    const { port, ask } = answers(page);
    await ask("refine");
    const input = port.reportInput!();
    expect(input.stats.find((r) => r.label === "Points")!.value).toBe(String(n - 9));
    expect(input.indices!.find((r) => r.symbol.startsWith("point"))!.value).toBe(String(n - 9));
    expect(input.summary).toContain(`over ${n - 9} points (9 more left out: ${why}).`);
    expect(input.assessment!.result).toContain(`over ${n - 9} points.`);
    for (const text of [reportHtml(input), reportMarkdown(input), frozenReportMarkdown(input)]) {
      expect(text).toContain(`${n - 9} fitted, 9 left out of the fit and wR: ${why}`);
      expect(text).not.toMatch(new RegExp(`over ${n} points`));
    }
    const all = answers(whole(mn3gaSession())).port.reportInput!();
    expect(all.summary).toContain(`over ${n} points.`);
    expect(reportHtml(all)).not.toContain("left out of the fit and wR");
  }, 60_000);

  /** The review's pattern: X-rays of 0.2 Å on Mn₃Ga, whose reflection list ends at 37.156° of 78°. */
  const reviewed = (): Session => {
    const s = mn3gaSession();
    const zeros = new Set([55, 220]);
    return {
      ...s,
      powderParams: s.powderParams.map((p) => ({ ...p, fixed: p.kind !== "scale", ...(p.kind === "peakWidth" ? { value: 0.5, initialValue: 0.5 } : {}) })),
      pattern: { id: "x", name: "x", xUnit: "twoTheta", radiation: { kind: "xray", wavelength: 0.2 }, points: Array.from({ length: 241 }, (_, i): Point => ({ x: 6 + 0.3 * i, yObs: i < 7 ? -3 : zeros.has(i) ? 0 : 620 + 13 * (i % 7), sigma: 30 })) },
    };
  };
  const eightX = "7 at the repeated value −3 (a mask), 1 zero in data that are not raw counts";
  const mcpArgs = (s: Session) => ({ structure: s.structure, pattern: s.pattern, parameters: [...s.powderParams], bindings: [...s.powderBindings], profile: s.powderProfile });
  /** The points the engine weighs, and the Copilot's two counts. */
  const engineCount = (s: Session): number => buildPowderProblem(s.structure, s.pattern, s.powderParams, s.powderBindings, s.powderProfile).weights.slice(0, s.pattern.points.length).filter((w) => w > 0).length;

  it("MCP counts what the fit uses, where the reflection list ends inside the window: the engine's number, and the Copilot's", async () => {
    const s = reviewed();
    const args = mcpArgs(s);
    expect(engineCount(s)).toBe(96);
    const copilot = await dataOf(s);
    expect([copilot.observations, copilot.pointsLeftOut]).toMatchObject([96, { count: 8, why: eightX }]);
    const fit = await refine_powder({ ...args, maxIterations: 1 });
    expect([fit.observationCount, fit.pointsLeftOut]).toMatchObject([96, { count: 8, why: eightX }]);
    expect(rank_next_parameters(args).pointsLeftOut).toMatchObject({ count: 8, why: eightX });
    expect(fit.residual.d).toHaveLength(96);
    // evaluate_pattern: the counts, and the wR over those points, which is the fit's own of the same curve.
    const scored = evaluate_pattern({ ...args, parameters: fit.parameters });
    expect([scored.observationCount, scored.pointsLeftOut]).toMatchObject([96, { count: 8, why: eightX }]);
    expect(scored.agreement.wR / 100).toBeCloseTo(fit.result.agreement.rWeighted!, 12);
    expect(scored.agreement.goodnessOfFit!).toBeCloseTo(fit.result.agreement.goodnessOfFit!, 12);
    // The curves are still the whole pattern's.
    expect(scored.curves.x).toHaveLength(241);
    // The same with weights from the calculated curve (raw counts: whole numbers, no σ).
    const counts = { ...args, profile: { ...args.profile, calculatedWeights: true }, pattern: { ...args.pattern, points: args.pattern.points.map((p) => ({ x: p.x, yObs: Math.max(p.yObs, 600) })) } };
    const byCurve = await refine_powder({ ...counts, maxIterations: 3 });
    const read = evaluate_pattern({ ...counts, parameters: byCurve.parameters });
    expect([read.observationCount, byCurve.observationCount]).toEqual([104, 104]);
    expect(read.agreement.wR / 100).toBeCloseTo(byCurve.result.agreement.rWeighted!, 12);
    // A window that ends before the list: its own points.
    const inner = await refine_powder({ ...args, fitRange: { min: 6, max: 20 }, maxIterations: 1 });
    expect([inner.observationCount, inner.pointsLeftOut]).toMatchObject([40, { count: 7, why: "7 at the repeated value −3 (a mask)" }]);
  }, 60_000);

  it("the magnetic tools too", async () => {
    const m = mn3gaMagneticSession();
    const s = { ...reviewed(), structure: m.structure, powderBindings: m.powderBindings, powderParams: m.powderParams.map((p) => ({ ...p, fixed: p.kind !== "scale" })) };
    const truth = latticeRepresentatives(magneticSubgroupLattice(s.structure.spaceGroup.operations, MAGNETIC_TRUTH.k))[Number(MAGNETIC_TRUTH.id.slice(1)) - 1]!;
    const mm = build_magnetic_model({ structure: s.structure, ionLabels: ["Mn1"], operations: [...truth.candidate.operations], k: [...MAGNETIC_TRUTH.k], moment: 2 });
    const args = { ...mcpArgs(s), magnetic: mm.magnetic, bindings: [...s.powderBindings, ...mm.bindings], parameters: [...mcpArgs(s).parameters, ...mm.parameters] };
    const engine = buildMagneticPowderProblem(s.structure, mm.magnetic, s.pattern, args.parameters, args.bindings, s.powderProfile).weights.filter((w) => w > 0).length;
    expect(engine).toBeLessThan(150);
    const fit = await refine_magnetic_powder({ ...args, staged: false, maxIterations: 1 });
    expect([fit.observationCount, fit.pointsLeftOut]).toMatchObject([engine, { count: 8, why: eightX }]);
    expect(rank_next_parameters(args).pointsLeftOut).toMatchObject({ count: 8, why: eightX });
    expect(evaluate_pattern(args).observationCount).toBe(engine);
    const moments = await refine_moments(args);
    expect([moments.observationCount, moments.pointsLeftOut]).toMatchObject([engine, { count: 8, why: eightX }]);
  }, 60_000);

  it("on time of flight, where the instrument file's profile stops giving a peak: a zero on either side of the reach", async () => {
    const demo = gata4se8NomadExample();
    const base = bundledSession(demo);
    const reach = scoredWindow(base, null)!.min;
    const xs = base.pattern.points.map((p) => p.x);
    const inside = xs.findIndex((v) => v > reach) + 5;
    expect(xs.filter((v) => v < reach).length).toBeGreaterThan(500);
    const s: Session = { ...base, powderParams: base.powderParams.map((p) => ({ ...p, fixed: p.kind !== "scale" })), pattern: { ...base.pattern, points: base.pattern.points.map((p, i): Point => (i === 10 || i === inside ? { ...p, yObs: 0 } : p.yObs === 0 ? { ...p, yObs: 1e-3 } : p)) } };
    const fit = await refine_powder({ ...mcpArgs(s), maxIterations: 1 });
    expect(fit.observationCount).toBe(engineCount(s));
    expect(fit.observationCount + 1).toBe(xs.filter((v) => v >= reach).length);
    expect(fit.pointsLeftOut).toMatchObject({ count: 1, why: "1 zero in data that are not raw counts" });
    const copilot = await dataOf(s);
    expect(copilot.observations).toBe(fit.observationCount);
    expect(copilot.pointsLeftOut).toEqual(fit.pointsLeftOut);
  }, 120_000);

  it("the cell check counts over the points it reads, d ≥ 0.7 Å: MCP and the Copilot the same", async () => {
    // At a wavelength of 0.6 Å d = 0.7 Å is at 2θ = 2·asin(0.6/1.4) = 50.75°: past the zero at 33.6°, before that at 55.2°.
    const d07 = (360 / Math.PI) * Math.asin(0.6 / 1.4);
    const s = marked(whole(mn3gaSession()));
    const short: Session = { ...s, pattern: { ...s.pattern, wavelength: 0.6, radiation: { kind: "neutron", wavelength: 0.6 } } };
    const zerosRead = [100, 200].filter((i) => short.pattern.points[i]!.x <= d07).length;
    const past = short.pattern.points.length - 1;
    const withPast: Session = { ...short, pattern: { ...short.pattern, points: short.pattern.points.map((p, i): Point => (i === past ? { ...p, yObs: 0 } : p)) } };
    expect(short.pattern.points[past]!.x).toBeGreaterThan(d07);
    const instrument = { kind: "constantWavelength" as const, wavelength: 0.6 };
    const check = check_cell_symmetry({ structure: withPast.structure, pattern: withPast.pattern, instrument });
    expect(check.pointsLeftOut!.count).toBe(7 + zerosRead);
    expect((await answers(withPast).ask("check_cell_symmetry")).pointsLeftOut).toEqual({ count: 7 + zerosRead, why: check.pointsLeftOut!.why });
  }, 60_000);

  it("the POWGEN demo has one, outside the window it opens with: said only when the window is widened", () => {
    const { pattern, fitRange } = mn3gaPowgenExample();
    expect(pointsLeftOutView(pattern.points, fitRange)).toEqual({});
    expect(pointsLeftOutView(pattern.points, null).pointsLeftOut).toMatchObject({ count: 1, why: "1 zero in data that are not raw counts" });
  });

  it("says nothing where every point is fitted", async () => {
    const s = whole(mn3gaSession());
    expect(await refine_powder({ ...held(s), maxIterations: 1 })).not.toHaveProperty("pointsLeftOut");
    expect(evaluate_pattern(held(s))).not.toHaveProperty("pointsLeftOut");
    expect(await dataOf(s)).not.toHaveProperty("pointsLeftOut");
  }, 60_000);
});
