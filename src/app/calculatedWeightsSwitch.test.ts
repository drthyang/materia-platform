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
import type { MagneticModel } from "@/core/magnetic/types";
import type { RefinementResult } from "@/core/refinement/types";
import { refineStaged } from "@/core/refinement/staged";
import { buildPowderProblem } from "@/core/workflow/powder";
import { DEFAULT_STAGE_KINDS, stagesFromKindGroups } from "@/core/workflow/structureRefinement";
import {
  build_refinement, check_fit_range, evaluate_pattern, export_bundle, parse_structure, rank_next_parameters, refine_magnetic_powder, refine_moments, refine_powder, sample_posterior,
} from "@/mcp/tools";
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
function lowCounts(seed = 5, strongest = 300, background = BACKGROUND): Session {
  const s = mn3gaSession();
  const calc = powderPageCurves(s).curves.yCalc;
  const f = strongest / Math.max(...calc);
  const u = mulberry32(seed);
  const draw = (mean: number): number => {
    let k = -1;
    for (let p = 1; p > Math.exp(-mean); p *= u()) k++;
    return k;
  };
  const start = (p: Session["powderParams"][number]): number | undefined => (p.kind === "scale" ? p.value * f : p.id === "bkg0" ? background : p.kind === "background" ? 0 : undefined);
  return {
    ...s,
    powderParams: s.powderParams.map((p) => ({ ...p, value: start(p) ?? p.value, initialValue: start(p) ?? p.initialValue })),
    pattern: { ...s.pattern, points: s.pattern.points.map((p, i) => ({ x: p.x, yObs: draw(Math.max(calc[i]! * f, 0) + background) })) },
  };
}
const pageOf = (session: Session): PowderPage => ({ session, instrument: DEFAULT_INSTRUMENT, instrumentLoaded: true, result: null });
const MAGNETIC: MagneticModel = { id: "m", parentStructureId: "s", propagation: [[0, 0, 0]], moments: [] } as never;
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
    const html = (on: boolean, rawCounts: boolean): string => renderToStaticMarkup(createElement(WeightsSwitch, { on, notRawCounts: rawCounts ? undefined : "a value is negative (-3)", onChange: () => undefined }));
    expect(html(false, true)).not.toMatch(/checked|disabled/);
    expect(html(true, true)).toContain("checked");
    expect(html(false, false)).toContain("disabled");
    expect(html(false, false)).toContain("These data are not raw counts: a value is negative (-3). The switch would change nothing.");
    expect(html(false, true)).toContain("The 5σ rule: a point more than 5 × √max(y_calc, 1) from the curve keeps the σ of its observed count");
    expect(html(false, true)).toContain("Raw counts only");
    // The limit of that reading (D-92).
    expect(html(false, true)).toContain("The precision is read from the σ values themselves, as the most decimals any σ in the column shows.");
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
    expect(report(s)).toContain("from the calculated curve (raw counts: σ² = max(y_calc, 1); a point more than 5 × √max(y_calc, 1) from the curve keeps the σ of its observed count)");
    expect(report(withCalculatedWeights(s, false))).not.toContain("calculated curve");
  }, 120_000);
});

describe("weights from the calculated curve: staged fits", () => {
  it("no stage that lowers what the fit minimises is thrown away because its wR rose", () => {
    let wrRose = 0;
    for (let seed = 1; seed <= 6; seed++) {
      const s = withCalculatedWeights(lowCounts(seed, 5, 0.1), true);
      const start = s.powderParams.map((p) => (p.kind === "bIso" || p.kind === "background" ? { ...p, fixed: false } : p));
      const out = refineStaged(start, (rows) => buildPowderProblem(s.structure, s.pattern, rows, s.powderBindings, profileRequest(s)), stagesFromKindGroups(DEFAULT_STAGE_KINDS), { maxIterations: 20 });
      expect(out.stages.filter((g) => g.rejected).map((g) => g.rejected!.reason)).toEqual([]);
      const fits = out.stages.filter((g) => g.result.minimised).map((g) => ({ misfit: g.result.minimised!.misfit, wR: g.result.agreement.rWeighted! }));
      // Each stage is the last one and more: lower, to the 10⁻³ a stage may cost.
      fits.slice(1).forEach((f, i) => expect(f.misfit).toBeLessThanOrEqual(fits[i]!.misfit * 1.001));
      // By more than the 10⁻³ of wR that rejected it.
      if (fits.slice(1).some((f, i) => f.misfit < fits[i]!.misfit && f.wR > fits[i]!.wR * 1.001)) wrRose++;
    }
    expect(wrRose).toBeGreaterThanOrEqual(3);
  }, 120_000);
});

/** One σ of a pattern of √y that is not: the file marks the point down. */
const oneOddSigma = (s: Session): Session => {
  const at = s.pattern.points.findIndex((p) => p.yObs > 20);
  return { ...s, pattern: { ...s.pattern, points: s.pattern.points.map((p, i) => ({ ...p, sigma: (i === at ? 10 : 1) * Math.sqrt(p.yObs) })) } };
};

describe("weights from the calculated curve: files for other programs", () => {
  const files = (s: Session, target: "fullprof" | "gsas2", minimised: boolean): Record<string, string> => {
    const result: RefinementResult = { status: "converged", parameters: Object.fromEntries(s.powderParams.map((p) => [p.id, p.value])), esd: {}, agreement: { rFactor: 0.1, rWeighted: 0.2, goodnessOfFit: 1 }, history: [], ...(minimised ? { minimised: { misfit: 1, dof: 1 } } : {}) };
    return Object.fromEntries(export_bundle({ target, structure: s.structure, pattern: s.pattern, parameters: [...s.powderParams], bindings: [...s.powderBindings], instrument: DEFAULT_INSTRUMENT, result }).files.map((f) => [f.name.replace(/^.*\./, ""), f.text]));
  };
  const flat = (text: string): string => text.replace(/\s+/g, " ");

  it.each(["fullprof", "gsas2"] as const)("%s: the README says what the fit was weighed by and that the files carry the observed σ", (target) => {
    const s = lowCounts();
    const on = files(s, target, true);
    const off = files(s, target, false);
    expect(flat(on.txt!)).toContain("MATERIA fitted these data with weights from the calculated curve, σ² = max(y_calc, 1); a point more than 5 × √max(y_calc, 1) from the curve keeps the σ of its observed count.");
    expect(flat(on.txt!)).toMatch(/carries the observed σ, and (FullProf|GSAS-II) weighs by it/);
    for (const text of Object.values(on)) expect(flat(text)).not.toMatch(/as MATERIA fits them|MATERIA fits every point/);
    for (const text of Object.values(off)) expect(text).not.toContain("calculated curve");
    if (target === "gsas2") {
      expect(flat(off.txt!)).toContain("every point at 1/esd^2, as MATERIA fits them");
      // The data are the same: only the line above them differs.
      const rows = (t: string): string => t.split("\n").filter((l) => !l.startsWith("#")).join("\n");
      expect(rows(on.xye!)).toBe(rows(off.xye!));
    }
  });

  it("the CIF names the weights of its wR and GoF, and says nothing with the switch off", () => {
    const s = lowCounts();
    const cif = files(s, "gsas2", true).cif!;
    expect(cif).toContain("_refine_ls_weighting_scheme   calc");
    expect(flat(cif)).toContain("w = 1/max(y_calc, 1), in counts; a point more than 5 x sqrt(max(y_calc, 1)) from the curve has w = 1/sigma^2 of its observed count.");
    expect(files(s, "gsas2", false).cif!).not.toContain("weighting");
    // The project's own reader takes it.
    expect(parse_structure({ cif }).structure.sites).toHaveLength(s.structure.sites.length);
  });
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
    expect(asked[0]).toMatchObject({ tool: "set_weights", alwaysAsk: true, preview: "Weights from the calculated curve (σ² = max(y_calc, 1); a point more than 5 × √max(y_calc, 1) from the curve keeps the σ of its observed count)" });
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
    expect(out.text).toContain("weights from the calculated curve are for raw counts (whole numbers with no σ, or with σ = √y at every point); this pattern is not: a value is not a whole number (");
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
    expect(() => build_refinement({ ...args, pattern: oneOddSigma(s).pattern, calculatedWeights: true })).toThrow(/^build_refinement: calculatedWeights is for raw counts \(whole numbers with no σ, or with σ = √y at every point\); this pattern is not: σ is not √y at one point \(y = \d+ with σ = [\d.]+\)$/);
  });

  it("every tool given the profile refuses it on data that are not raw counts, and without the switch does not", async () => {
    for (const odd of [fractional(lowCounts()), oneOddSigma(lowCounts())]) {
      const on = mcpArgs(withCalculatedWeights(odd, true));
      const calls: Record<string, () => unknown> = {
        refine_powder: () => refine_powder({ ...on, maxIterations: 1 }),
        evaluate_pattern: () => evaluate_pattern(on),
        rank_next_parameters: () => rank_next_parameters(on),
        check_fit_range: () => check_fit_range({ ...on, instrument: DEFAULT_INSTRUMENT }),
        sample_posterior: () => sample_posterior({ ...on, nSteps: 1 }),
        refine_magnetic_powder: () => refine_magnetic_powder({ ...on, magnetic: MAGNETIC, maxIterations: 1 }),
        refine_moments: () => refine_moments({ ...on, magnetic: MAGNETIC }),
      };
      for (const [tool, call] of Object.entries(calls)) await expect((async () => call())(), tool).rejects.toThrow(`${tool}: calculatedWeights is for raw counts`);
      expect(evaluate_pattern(mcpArgs(odd)).agreement.wR).toBeGreaterThan(0);
    }
  });
});
