import { describe, it, expect } from "vitest";
import { executor, fakeHost, pdfPort } from "@/testSupport/agentHeadless";
import { gata4se8PdfExample } from "@/examples/gata4se8Pdf";
import { correlationLengthOf, pdfPage, reportInputOf, withBoxcarPlan, withCorrelationLength, workspaceOf, type PdfPageModel } from "@/app/pdfPage";
import { validateSnapshot } from "@/core/project/validate";
import { reportHtml } from "@/core/export/report";
import { reportMarkdown } from "@/core/export/reportMarkdown";
import type { RefinementResult } from "@/core/refinement/types";

/** The GaTa₄Se₈ demo at its refined values over 1.5–28 Å, with a converged result that describes them. */
function fittedDemo(): PdfPageModel {
  const demo = gata4se8PdfExample();
  const m = pdfPage(demo.structure, demo.pattern, { preset: { values: demo.refinedParams, fitRange: demo.fitRange } });
  const result: RefinementResult = {
    status: "converged",
    parameters: Object.fromEntries(m.params.map((p) => [p.id, p.value])),
    esd: {},
    agreement: { rFactor: 0.1, rWeighted: 0.1 },
    history: [],
  };
  return { ...m, result };
}

describe("the correlation length on the PDF page", () => {
  it("is blocked before a refinement, and outside the fit window", () => {
    const demo = gata4se8PdfExample();
    const fresh = pdfPage(demo.structure, demo.pattern, { preset: { values: demo.refinedParams, fitRange: demo.fitRange } });
    expect(correlationLengthOf(fresh).blocked).toMatch(/Refine the average model first/);
    const m = fittedDemo();
    expect(correlationLengthOf(m, { range: { min: 1.5, max: 40 } }).blocked).toMatch(/inside the fit window \(1\.5–28 Å\)/);
    const view = correlationLengthOf(m, { width: 5, step: 2.5 });
    expect(view.blocked).toBeNull();
    // 1.5–28 Å in 5 Å boxes every 2.5 Å: 9 boxes, each its integrated misfit.
    expect(view.estimate!.boxes).toHaveLength(9);
    expect(view.estimate!.boxes.every((b) => b.integral > 0 && b.points > 0)).toBe(true);
  });

  it("steps 2.5 Å by default, its own step: the scan's is left as it is", () => {
    const m = fittedDemo();
    // The scan's default step is 1 Å; the ξ view's is 2.5 Å, half the default 5 Å box.
    expect(m.boxcarPlan.step).toBe(1);
    const view = correlationLengthOf(m);
    expect(view.estimate!.step).toBe(2.5);
    expect(view.estimate!.boxes).toHaveLength(9);
    // A step set on the scan does not move the ξ view's, nor the other way round.
    expect(correlationLengthOf(withBoxcarPlan(m, { step: 0.5 })).estimate!.step).toBe(2.5);
    const own = withCorrelationLength(m, { step: 2 });
    expect(own.boxcarPlan.xiStep).toBe(2);
    expect(own.boxcarPlan.step).toBe(1);
    expect(correlationLengthOf(own).estimate!.step).toBe(2);
    expect(reportInputOf(withCorrelationLength(m)).correlationLength?.step).toBe(2.5);
  });

  it("goes into the report once estimated, and into the project file", () => {
    const m = fittedDemo();
    expect(reportInputOf(m).correlationLength ?? null).toBeNull();
    const shown = withCorrelationLength(m, { width: 5, step: 2.5, range: { min: 1.5, max: 28 } });
    const report = reportInputOf(shown);
    expect(report.correlationLength).toMatchObject({ width: 5, step: 2.5, range: [1.5, 28], boxes: 9 });
    const text = reportMarkdown(report);
    expect(text).toMatch(/Correlation length of the local misfit/);
    expect(text).toMatch(/ξ = |No correlation length: /);
    expect(reportHtml(report)).toMatch(/id="xi"/);
    expect(workspaceOf(shown).boxcar?.plan.xi).toBe(true);
    expect(workspaceOf(shown).boxcar?.plan.xiStep).toBe(2.5);
    // Saved and reopened: the flag and the view's step come back, and a malformed step is refused.
    const saved = JSON.parse(JSON.stringify(workspaceOf(shown)));
    expect(() => validateSnapshot([shown.loaded], saved, "snapshot")).not.toThrow();
    const back = pdfPage(shown.loaded, shown.pattern, { restore: saved });
    expect(back.boxcarPlan).toMatchObject({ xi: true, xiStep: 2.5, step: 1 });
    expect(() => validateSnapshot([shown.loaded], { ...saved, boxcar: { ...saved.boxcar, plan: { ...saved.boxcar.plan, xiStep: "2.5" } } }, "snapshot")).toThrow(/boxcar\.plan\.xiStep/);
  });
});

describe("the Agent's correlation_length", () => {
  it("refuses before a refinement, at once and without a card", async () => {
    const { port } = pdfPort();
    const { ex, asked } = executor(fakeHost(port).host, true);
    const out = await ex.run("correlation_length", {});
    expect(out.text).toMatch(/Refine the average model first/);
    expect(asked).toEqual([]);
  });

  it("reads ξ from the fit on screen, shows it on the Boxcar tab and puts it in the report", async () => {
    const { port, calls } = pdfPort({ page: fittedDemo() });
    const { ex, asked } = executor(fakeHost(port).host, true);
    const out = await ex.run("correlation_length", {});
    expect(asked).toEqual([]);
    const data = JSON.parse(out.text) as { plan: { width: number; step: number; boxes: number }; boxes: unknown[]; xi?: { value: number }; issue?: string; reading: string };
    expect(data.plan).toMatchObject({ width: 5, step: 2.5, boxes: 9 });
    expect(data.boxes).toHaveLength(9);
    expect(data.xi !== undefined || data.issue !== undefined).toBe(true);
    expect(data.reading).toMatch(/decay length of the average model's misfit/);
    expect(calls).toContain("xi 5/2.5 1.5-28");
    expect(port.reportInput!().correlationLength).toMatchObject({ width: 5, step: 2.5 });
    // A range past the window is the call's to fix.
    const past = await ex.run("correlation_length", { max: 40 });
    expect(past.text).toMatch(/inside the fit window/);
  });
});
