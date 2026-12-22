import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { executor, fakeHost, sessionPort } from "@/testSupport/agentHeadless";
import { mn3gaSession } from "@/agent/evals/pages";
import { scopedToolNames } from "@/agent/toolScope";
import { withRefinementKept } from "@/app/bankKeep";
import { pageFitDiagnosis } from "@/app/powderJudgment";
import {
  curvesGoodnessOfFit, pageAgreement, powderPageCurves, profileRequest, weightedR, withAnisotropicAdp, withBackgroundTerms, withBackgroundType, withCalculatedWeights, withCorrections,
  withInstrument, withMustrain, withPattern, withPhase, withStructure, withoutPhase, type PowderPage,
} from "@/app/powderPage";
import { DEFAULT_INSTRUMENT, type Session } from "@/app/powderSession";
import { powderWorkspaceFrom, projectFileFor, sessionFromPowderWorkspace } from "@/app/projectIo";
import { powderReportInput } from "@/app/reportInputs";
import { WeightsSwitch } from "@/app/ui/WeightsSwitch";
import type { PowderPattern } from "@/core/diffraction/types";
import { parseProject, serializeProject } from "@/core/project/io";
import { mulberry32 } from "@/core/refinement/multiStart";
import { build_refinement, evaluate_pattern, refine_powder } from "@/mcp/tools";
import { buildProblemForSpec } from "@/workers/runPowder";
import type { EvaluatorSpec } from "@/workers/protocol";

/**
 * The switch for weights from the calculated curve (docs/LIMITATIONS.md, Low
 * counts), on each surface: off unless the user sets it, kept through what
 * keeps the data, and one wR everywhere with it on. The counts are Poisson,
 * drawn from the demo's own model on a background of 1 count: the truth the
 * refined background is held against. What the weights do is
 * core/refinement/calculatedWeights.test.ts.
 */
const BACKGROUND = 1;
function lowCounts(seed = 5): Session {
  const s = mn3gaSession();
  const calc = powderPageCurves(s).curves.yCalc;
  const f = 300 / Math.max(...calc);
  const u = mulberry32(seed);
  const draw = (mean: number): number => {
    let k = -1;
    for (let p = 1; p > Math.exp(-mean); p *= u()) k++;
    return k;
  };
  const start = (p: Session["powderParams"][number]): number | undefined => (p.kind === "scale" ? p.value * f : p.id === "bkg0" ? BACKGROUND : p.kind === "background" ? 0 : undefined);
  return {
    ...s,
    powderParams: s.powderParams.map((p) => ({ ...p, value: start(p) ?? p.value, initialValue: start(p) ?? p.initialValue })),
    pattern: { ...s.pattern, points: s.pattern.points.map((p, i) => ({ x: p.x, yObs: draw(Math.max(calc[i]! * f, 0) + BACKGROUND) })) },
  };
}
const pageOf = (session: Session): PowderPage => ({ session, instrument: DEFAULT_INSTRUMENT, instrumentLoaded: true, result: null });
const isOn = (s: Session): boolean | undefined => s.powderProfile.calculatedWeights;
const mcpArgs = (s: Session) => ({ structure: s.structure, pattern: s.pattern, parameters: [...s.powderParams], bindings: [...s.powderBindings], profile: s.powderProfile });

describe("weights from the calculated curve: the page's switch", () => {
  it("is off on a new page and on new data, and off again leaves the page's profile as it was", () => {
    const s = lowCounts();
    expect("calculatedWeights" in s.powderProfile).toBe(false);
    const on = withCalculatedWeights(s, true);
    expect(isOn(on)).toBe(true);
    expect(withCalculatedWeights(on, false).powderProfile).toEqual(s.powderProfile);
    expect("calculatedWeights" in withCalculatedWeights(on, false).powderProfile).toBe(false);
    expect(isOn(withPattern(pageOf(on), { ...s.pattern, id: "next" }).session)).toBeUndefined();
  });

  it("stays through every change that keeps the data, and through a project file; one saved before it opens with it off", () => {
    const on = withCalculatedWeights(lowCounts(), true);
    const inst = DEFAULT_INSTRUMENT;
    const second = { ...on.structure, id: "second", name: "second" };
    const twoPhases = withPhase(on, second, inst);
    const changed: Record<string, Session> = {
      terms: withBackgroundTerms(on, 6, inst),
      basis: withBackgroundType(on, "logInterpolate"),
      microstrain: withMustrain(on, "generalized", inst),
      corrections: withCorrections(on, { peak: ["displacement"] }, inst),
      adps: withAnisotropicAdp(on, true, inst),
      phase: twoPhases,
      "phase out": withoutPhase(twoPhases, "second", inst),
      structure: withStructure(pageOf({ ...on, powderSource: "counts.xye" }), { ...on.structure, id: "other" }).session,
      instrument: withInstrument(pageOf(on), inst).session,
      bank: withRefinementKept(pageOf(on), withPattern(pageOf(on), { ...on.pattern, id: "bank 2" })).session,
    };
    for (const [what, s] of Object.entries(changed)) expect(isOn(s), what).toBe(true);
    const reopened = (s: Session): Session => {
      const ws = powderWorkspaceFrom(s, null, inst, true, { fitRange: null, displayUnit: null, manualPeakD: [] });
      const file = parseProject(serializeProject(projectFileFor({ structures: [s.structure], workspace: ws, title: "t" })));
      if (file.workspace.technique !== "powder") throw new Error("technique");
      return sessionFromPowderWorkspace(file.workspace, file.structures).session;
    };
    expect(isOn(reopened(on))).toBe(true);
    expect("calculatedWeights" in reopened(lowCounts()).powderProfile).toBe(false);
  });

  it("reaches the problem of every kind of fit the page and MCP ask for; without it none has curve weights", () => {
    const s = lowCounts();
    const specs = (session: Session): EvaluatorSpec[] => {
      const shared = { pattern: session.pattern, parameters: [...session.powderParams], bindings: [...session.powderBindings], ...profileRequest(session) };
      return [
        { kind: "powder", structure: session.structure, ...shared },
        { kind: "multiPhasePowder", phases: [{ structure: session.structure, id: session.structure.id }], ...shared },
        { kind: "magneticPowder", structure: session.structure, magnetic: { id: "m", parentStructureId: session.structure.id, propagation: [[0, 0, 0]], moments: [] } as never, ...shared },
      ];
    };
    for (const spec of specs(withCalculatedWeights(s, true))) expect(buildProblemForSpec(spec).weightsAt, spec.kind).toBeDefined();
    for (const spec of specs(s)) expect("weightsAt" in buildProblemForSpec(spec), spec.kind).toBe(false);
  });

  it("the box: off and usable on raw counts, greyed with the reason on other data, the 5σ rule behind its \"?\"", () => {
    const html = (on: boolean, rawCounts: boolean): string => renderToStaticMarkup(createElement(WeightsSwitch, { on, rawCounts, onChange: () => undefined }));
    expect(html(false, true)).not.toMatch(/checked|disabled/);
    expect(html(true, true)).toContain("checked");
    expect(html(false, false)).toContain("disabled");
    expect(html(false, false)).toContain("These data are not raw counts, so the switch would change nothing.");
    expect(html(false, true)).toContain("The 5σ rule: a point more than 5σ from the curve");
    expect(html(false, true)).toContain("Raw counts only");
  });
});

describe("weights from the calculated curve: with the switch on", () => {
  it("the fit, the page, the diagnosis and MCP give one wR, the report names the weights, and the background is nearer the truth", async () => {
    const background = (s: Session): number => {
      const b = powderPageCurves(s).curves.yBackground!;
      return b.reduce((x, y) => x + y, 0) / b.length;
    };
    const { port, session } = sessionPort(lowCounts());
    expect(await port.refine()).toBeNull();
    const off = background(session());
    port.setCalculatedWeights!(true);
    // As every setting: the last fit no longer describes the page.
    expect(port.state().result).toBeNull();
    expect(await port.refine()).toBeNull();
    const s = session();
    const state = port.state();
    const wR = state.result!.agreement.rWeighted!;
    const curves = powderPageCurves(s).curves;
    expect(weightedR(s, curves, null)).toBeCloseTo(wR, 9);
    expect(pageAgreement(s, curves, null).rwp).toBeCloseTo(wR, 9);
    expect(curvesGoodnessOfFit(s, curves, null)).toBeCloseTo(state.result!.agreement.goodnessOfFit!, 9);
    expect(pageFitDiagnosis(state)!.diagnosis.validation.agreement.rwp).toBeCloseTo(wR, 9);
    expect(evaluate_pattern(mcpArgs(s)).agreement.wR / 100).toBeCloseTo(wR, 9);
    // The same curve by the observed counts is another number: the readers above do read the switch.
    expect(Math.abs(weightedR(withCalculatedWeights(s, false), curves, null) - wR)).toBeGreaterThan(0.01);
    const mcp = await refine_powder(mcpArgs(s));
    expect(mcp.result.agreement.rWeighted!).toBeCloseTo(wR, 3);
    expect(off).toBeLessThan(0.85 * BACKGROUND);
    expect(Math.abs(background(s) - BACKGROUND)).toBeLessThan(0.1 * BACKGROUND);
    const report = (page: Session): string => JSON.stringify(powderReportInput({
      session: page, refinedPhases: [page.structure], params: page.powderParams, bindings: page.powderBindings, result: null,
      instrument: DEFAULT_INSTRUMENT, instrumentLoaded: false, wR, rExp: null, gof: null, curves: { x: [1, 2], yObs: [1, 1], yCalc: [1, 1] },
      xLabel: "2θ", ticks: [], fitRange: null, pointsInWindow: 2, tofViewOnly: false, explored: null, judgment: null,
    } as unknown as Parameters<typeof powderReportInput>[0]));
    expect(report(s)).toContain("from the calculated curve (raw counts: σ² = y_calc");
    expect(report(withCalculatedWeights(s, false))).not.toContain("calculated curve");
  }, 120_000);
});

describe("weights from the calculated curve: the Copilot", () => {
  const read = (text: string) => JSON.parse(text) as { settings: Record<string, unknown> };

  it("set_weights asks the user even in Auto, sets the page's switch, and get_state names it only while it is on", async () => {
    const { port, session } = sessionPort(lowCounts());
    const { ex, asked } = executor(fakeHost(port).host, "auto");
    expect("calculatedWeights" in read((await ex.run("get_state", {})).text).settings).toBe(false);
    expect((await ex.run("set_weights", { calculated: false })).text).toContain("the weights are already from the observed counts");
    expect(asked).toHaveLength(0);
    expect((await ex.run("set_weights", { calculated: true })).isError).toBeFalsy();
    expect(asked[0]).toMatchObject({ tool: "set_weights", alwaysAsk: true, preview: "Weights from the calculated curve (σ² = y_calc; a point more than 5σ from it keeps its own)" });
    expect(isOn(session())).toBe(true);
    expect(read((await ex.run("get_state", {})).text).settings.calculatedWeights).toBe(true);
    await ex.run("set_weights", { calculated: false });
    expect(isOn(session())).toBeUndefined();
  });

  it("refuses it on data that are not raw counts, before asking", async () => {
    const { port, session } = sessionPort(fractional(lowCounts()));
    const { ex, asked } = executor(fakeHost(port).host, "auto");
    const out = await ex.run("set_weights", { calculated: true });
    expect(out.isError).toBe(true);
    expect(out.text).toContain("these data do not read as raw counts");
    expect(asked).toHaveLength(0);
    expect(isOn(session())).toBeUndefined();
  });

  it("a local model is offered it when the user speaks of weights", () => {
    const at = (...asked: string[]) => scopedToolNames({ page: "powder", stage: "base", magnetic: false, asked, called: new Set() }).has("set_weights");
    expect(at("Refine it")).toBe(false);
    expect(at("Take the weights from the calculated curve")).toBe(true);
  });
});

const fractional = (s: Session): Session => ({ ...s, pattern: { ...s.pattern, points: s.pattern.points.map((p) => ({ x: p.x, yObs: (p.yObs + 1) / 40 })) } });

describe("weights from the calculated curve: MCP", () => {
  it("build_refinement puts the switch in the profile when asked, and refuses it on data that are not raw counts", () => {
    const s = lowCounts();
    const pattern: PowderPattern = s.pattern;
    const args = { structure: s.structure, pattern, instrument: DEFAULT_INSTRUMENT };
    expect("calculatedWeights" in build_refinement(args).profile).toBe(false);
    expect("calculatedWeights" in build_refinement({ ...args, calculatedWeights: false }).profile).toBe(false);
    expect(build_refinement({ ...args, calculatedWeights: true })).toEqual({ ...build_refinement(args), profile: { ...build_refinement(args).profile, calculatedWeights: true } });
    expect(() => build_refinement({ ...args, pattern: fractional(s).pattern, calculatedWeights: true })).toThrow("calculatedWeights is for raw counts");
  });
});
