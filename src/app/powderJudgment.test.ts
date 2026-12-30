import { describe, it, expect, vi } from "vitest";
import { exampleStructure } from "@/examples/mn3ga";
import { powderJudgment } from "@/app/reportJudgment";
import { bundledSession, newSession, type Session } from "@/app/powderSession";
import { executor, fakeHost, sessionPort } from "@/testSupport/agentHeadless";
import { mn3gaPowgenExample } from "@/examples/mn3gaPowgen";
import * as fitDiagnosis from "@/core/diagnostics/fitDiagnosis";
import { pageAssessment, pageFitDiagnosis, pageFittedPoints, pageResidual } from "@/app/powderJudgment";
import { powderPlotDataOf } from "@/app/plotDataPage";
import { powderPageCurves } from "@/app/powderPage";
import { tickDRanges } from "@/app/shortD";
import { nuclearPhaseTicks } from "@/visualization/reflectionTicks";
import type { PowderAgentPort } from "@/agent/port";

/**
 * The Validation view reads the fit through the Agent's own tools: the same
 * page gives the same diagnose_fit causes (ids, shares, evidence) and the same
 * assess_refinement findings, whichever reads it. Run on the bundled demo as
 * it opens, after a refinement, and with its cell put off by 0.3 %.
 */

/** A tool's answer without the executor's bookkeeping. */
function answer(text: string): Record<string, unknown> {
  const { ref: _ref, step: _step, ...rest } = JSON.parse(text) as Record<string, unknown>;
  return rest;
}

/** The demo's page, with its fit window, optionally with some values changed. */
function demoPort(change?: (s: Session) => Session): PowderAgentPort {
  const demo = mn3gaPowgenExample();
  const start = bundledSession(demo);
  const { port } = sessionPort(change ? change(start) : start, demo.instrument, { instrumentOnPage: true });
  port.setFitRange(demo.fitRange);
  return port;
}

async function agrees(port: PowderAgentPort): Promise<void> {
  const { ex } = executor(fakeHost(port).host, true);
  const agent = answer((await ex.run("diagnose_fit", {})).text);
  const page = pageFitDiagnosis(port.state())!;
  // The view's diagnosis, rounded as the tool rounds it, is the tool's answer.
  expect(JSON.parse(JSON.stringify(fitDiagnosis.fitDiagnosisView(page.diagnosis, port.state().pattern.xUnit)))).toEqual(agent);
  if (port.state().result) {
    const assessed = answer((await ex.run("assess_refinement", {})).text);
    expect(JSON.parse(JSON.stringify(pageAssessment(port.state())))).toEqual(assessed);
  } else {
    expect(pageAssessment(port.state())).toBeNull();
  }
}

describe("the Validation view and the Agent read one fit alike", () => {
  // The last complete support ends at 2 asin(0.2 / (2 × 0.25)) − 20 × 0.1° = 45.156°.
  const xrayEnd = 2 * Math.asin(0.4) * 180 / Math.PI - 2;

  function xraySession(edge: number, scale: number, tail: number): Session {
    // At 0.4° steps the first 95 points run from 7.5° through 45.1°.
    const structure = exampleStructure();
    const session = newSession({ ...structure, cell: { ...structure.cell, a: edge, b: edge, c: edge } });
    const points = Array.from({ length: 121 }, (_, i) => ({ x: 7.5 + 0.4 * i, yObs: i < 95 ? 10 : tail, sigma: 1 }));
    return {
      ...session,
      pattern: { id: "x", name: "x", xUnit: "twoTheta", radiation: { kind: "xray", wavelength: 0.2 }, points },
      powderParams: [
        { id: "s", kind: "scale", label: "s", initialValue: scale, value: scale, fixed: true },
        { id: "b", kind: "background", label: "b", initialValue: 9, value: 9, fixed: false },
      ],
      powderBindings: [
        { parameterId: "s", kind: "scale", targetId: "x" },
        { parameterId: "b", kind: "background", targetId: "x" },
      ],
    };
  }

  it("judges only the 95 points reached by the X-ray list", async () => {
    const { port } = sessionPort(xraySession(1, 0, 900));
    const s = port.state();
    // Each fitted point is one σ above the background of 9. Only the background is free.
    const gof = expect.closeTo(Math.sqrt(95 / 94), 10);
    const rexp = expect.closeTo(Math.sqrt(94 / 9500), 10);
    const expected = { n: 95, rwp: 0.1, gof, rexp };
    expect(s.agreement).toMatchObject(expected);
    const v = pageFitDiagnosis(s)!.diagnosis.validation;
    const report = powderJudgment(s, { gof: null, snapshot: true });
    const agent = answer((await executor(fakeHost(port).host, true).ex.run("diagnose_fit", {})).text);
    expect(pageResidual(s)!.yObs).toEqual(Array(95).fill(10));
    expect(v.agreement).toMatchObject(expected);
    expect(report.agreement).toMatchObject({ gof, rexp });
    expect(agent.agreement).toMatchObject({ rwp: 10, rexp: 9.95, gof: 1.01 });
  });

  it("diagnoses only X-ray reflections inside the scored window", ({ onTestFinished }) => {
    const diagnosis = vi.spyOn(fitDiagnosis, "diagnoseFit");
    onTestFinished(() => diagnosis.mockRestore());
    function read(tail: number) {
      pageFitDiagnosis(sessionPort(xraySession(3, 1, tail)).port.state());
      const { include, reflections, xOf } = diagnosis.mock.lastCall![0];
      expect(include).toEqual(Array.from({ length: 121 }, (_, i) => i < 95));
      const centers = reflections.map((r) => xOf(r.d));
      expect.soft(centers.filter((x) => x < 7.5 || x > xrayEnd).length).toBe(0);
      expect.soft(reflections.length).toBe(265);
      return reflections;
    }
    const low = read(10);
    const high = read(900);
    expect(high.filter((r, i) => r.iObs !== low[i]!.iObs).length).toBe(0);
  });

  it("keeps the user's plot range and all X-ray ticks, with intensities only inside the scored window", () => {
    const session = xraySession(3, 1, 900);
    const window = { min: 15, max: 52 };
    const { port } = sessionPort(session);
    port.setFitRange(window);
    const s = port.state();
    const { dMin, dMax } = tickDRanges(session, window)!.nuclear[0]!;
    const row = nuclearPhaseTicks(s.structure, dMin, dMax, (d) => d, { id: s.structure.id, label: "x", color: "black" });
    const data = powderPlotDataOf({
      session, window, rows: [row], curves: powderPageCurves(session, window).curves,
      refinedPhases: s.refinedPhases, axis: s.axis, inFit: pageFittedPoints(s),
      agreement: { wR: null, rExp: null, gof: null },
    });
    expect(data.fitRange).toMatchObject({ ...window, narrowed: true, points: 76 });
    expect(data.pattern.yObs).toEqual(s.curves.yObs);
    expect(data.pattern.inFit).toEqual(s.curves.x.map((x) => x >= window.min && x <= xrayEnd));
    const r = data.phases[0]!.reflections;
    expect(r.x).toHaveLength(row.ticks.length);
    expect(r.iObs.some((v) => v !== null)).toBe(true);
    const reported = r.x.filter((_, i) => r.iObs[i] !== null || r.iCalc[i] !== null);
    expect(reported.every((x) => x !== null && x >= window.min && x <= xrayEnd)).toBe(true);
  });

  it("on the demo as it opens (a converged snapshot, no result)", async () => {
    const port = demoPort();
    await agrees(port);
    const page = pageFitDiagnosis(port.state())!;
    // The demo's story: most of the misfit in the peak tails, the lines no phase explains next.
    expect(page.diagnosis.causes.map((c) => c.id)).toEqual(["peak-tails", "unexplained-peak"]);
    expect(page.diagnosis.causes[0]!.share).toBeGreaterThan(0.65);
    expect(page.magneticNeutron).toBeDefined();
  }, 120_000);

  it("after a refinement, with assess_refinement's findings too", async () => {
    const port = demoPort();
    const { ex } = executor(fakeHost(port).host, true);
    expect(answer((await ex.run("refine", {})).text).status).toBe("converged");
    await agrees(port);
    const findings = pageAssessment(port.state())!.findings;
    // The held occupancy the tab reads as a note is the assessment's warning, worded as an input.
    expect(findings.find((f) => f.category === "physical")).toMatchObject({ severity: "warning", parameterIds: ["p0_occ_Ga1"], evidence: { origin: "input" } });
    // The background's own coefficients correlate: expected, not a warning.
    expect(findings.filter((f) => f.category === "correlation").map((f) => f.severity)).not.toContain("warning");
  }, 120_000);

  it("with the cell put off: the position misfit is read, as the Agent reads it", async () => {
    const port = demoPort((s) => ({ ...s, powderParams: s.powderParams.map((p) => (p.id === "p0_cell_a" ? { ...p, value: p.value * 1.003 } : p)) }));
    await agrees(port);
    expect(pageFitDiagnosis(port.state())!.diagnosis.causes.map((c) => c.id)).toContain("peak-position");
  }, 120_000);
});
