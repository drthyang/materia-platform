import { describe, expect, it } from "vitest";
import type { Session } from "@/app/powderSession";
import { mn3gaSession } from "@/agent/evals/pages";
import { curvesGoodnessOfFit, observationsIn, pageAgreement, powderPageCurves, weightedR } from "@/app/powderPage";
import { pageFitDiagnosis } from "@/app/powderJudgment";
import { powderResidual } from "@/core/diagnostics/powderResidual";
import { mulberry32 } from "@/core/refinement/multiStart";
import { evaluate_pattern, refine_powder } from "@/mcp/tools";
import { sessionPort } from "@/testSupport/agentHeadless";

/**
 * A page of photon counts at about one count a point, most of them 0 or 1,
 * in a file with no errors. Every zero is a measurement: the fit, the page's
 * wR, GoF and point count, the diagnostics and MCP all count every point,
 * and give one wR. The counts are Poisson, drawn from the demo's own model.
 */

/** The demo's calculated pattern scaled to 300 counts at its strongest point, on a background of 1 count, as Poisson counts. */
function lowCounts(s: Session, change: (y: number) => number = (y) => y): Session {
  const calc = powderPageCurves(s).curves.yCalc;
  const f = 300 / Math.max(...calc);
  const u = mulberry32(5);
  const draw = (mean: number): number => {
    const floor = Math.exp(-mean);
    let k = -1;
    for (let p = 1; p > floor; p *= u()) k++;
    return k;
  };
  const start = (p: Session["powderParams"][number]): number | undefined => (p.kind === "scale" ? p.value * f : p.id === "bkg0" ? 1 : p.kind === "background" ? 0 : undefined);
  return {
    ...s,
    powderParams: s.powderParams.map((p) => ({ ...p, value: start(p) ?? p.value, initialValue: start(p) ?? p.initialValue })),
    pattern: { ...s.pattern, points: s.pattern.points.map((p, i) => ({ x: p.x, yObs: change(draw(Math.max(calc[i]! * f, 0) + 1)) })) },
  };
}

describe("zero counts: one selection on every surface", () => {
  it("a low-count pattern: the fit, the page, the diagnostics and MCP count every point and give one wR", async () => {
    const { port, session } = sessionPort(lowCounts(mn3gaSession()));
    const n = session().pattern.points.length;
    const zeros = session().pattern.points.filter((p) => p.yObs === 0).length;
    expect(zeros).toBeGreaterThan(50);
    expect(await port.refine()).toBeNull();
    const s = session();
    const state = port.state();
    const wR = state.result!.agreement.rWeighted!;
    const curves = powderPageCurves(s).curves;
    expect(weightedR(s, curves, null)).toBeCloseTo(wR, 9);
    expect(pageAgreement(s, curves, null).rwp).toBeCloseTo(wR, 9);
    expect(pageAgreement(s, curves, null).n).toBe(n);
    expect(curvesGoodnessOfFit(s, curves, null)).toBeCloseTo(state.result!.agreement.goodnessOfFit!, 9);
    expect(observationsIn(curves, null, s)).toBe(n);
    expect(state.observationCount).toBe(n);
    expect(pageFitDiagnosis(state)!.diagnosis.validation.agreement.rwp).toBeCloseTo(wR, 9);
    expect(powderResidual({ curves: state.curves, d: state.d!, pattern: state.pattern, phases: state.refinedPhases, fitRange: null }).observationCount).toBe(n);
    const args = { structure: s.structure, pattern: s.pattern, parameters: [...s.powderParams], bindings: [...s.powderBindings], profile: s.powderProfile };
    const scored = evaluate_pattern(args);
    expect(scored.agreement.wR / 100).toBeCloseTo(wR, 9);
    expect(scored.observationCount).toBe(n);
    expect((await refine_powder(args)).observationCount).toBe(n);
  }, 120_000);

  it("fractional intensities with no errors: evaluate_pattern and the diagnosis weigh them √y, as the fit does", async () => {
    const { port, session } = sessionPort(lowCounts(mn3gaSession(), (y) => (y + 1) / 40));
    expect(session().pattern.points.filter((p) => p.yObs < 1).length).toBeGreaterThan(100);
    expect(await port.refine()).toBeNull();
    const s = session();
    const wR = port.state().result!.agreement.rWeighted!;
    expect(evaluate_pattern({ structure: s.structure, pattern: s.pattern, parameters: [...s.powderParams], bindings: [...s.powderBindings], profile: s.powderProfile }).agreement.wR / 100).toBeCloseTo(wR, 9);
    expect(pageFitDiagnosis(port.state())!.diagnosis.validation.agreement.rwp).toBeCloseTo(wR, 9);
  }, 120_000);
});
