import { describe, it, expect } from "vitest";
import { executor, fakeHost, pdfPort } from "@/testSupport/agentHeadless";
import { gata4se8PdfExample } from "@/examples/gata4se8Pdf";
import { correlationLengthOf, pdfPage, reportInputOf, withBoxcarPlan, withCorrelationLength, workspaceOf, type PdfPageModel } from "@/app/pdfPage";
import { validateSnapshot } from "@/core/project/validate";
import { reportHtml } from "@/core/export/report";
import { reportMarkdown } from "@/core/export/reportMarkdown";
import type { RefinementResult } from "@/core/refinement/types";
import type { PdfPattern } from "@/core/diffraction/types";
import { estimate_correlation_length } from "@/mcp/tools";
import { pageView } from "@/app/pdfPage";

/** The GaTa₄Se₈ demo at its refined values over 1.5–28 Å, with a converged result that describes them. */
function fittedDemo(pattern?: PdfPattern): PdfPageModel {
  const demo = gata4se8PdfExample();
  const m = pdfPage(demo.structure, pattern ?? demo.pattern, { preset: { values: demo.refinedParams, fitRange: demo.fitRange } });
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
    expect(reportInputOf(withCorrelationLength(m, { method: "misfit" })).correlationLength?.step).toBe(2.5);
  });

  it("goes into the report once estimated, and into the project file", () => {
    const m = fittedDemo();
    expect(reportInputOf(m).correlationLength ?? null).toBeNull();
    const shown = withCorrelationLength(m, { width: 5, step: 2.5, range: { min: 1.5, max: 28 }, method: "misfit" });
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
    expect(back.boxcarPlan).toMatchObject({ xi: true, xiStep: 2.5, step: 1, xiMethod: "misfit" });
    expect(() => validateSnapshot([shown.loaded], { ...saved, boxcar: { ...saved.boxcar, plan: { ...saved.boxcar.plan, xiStep: "2.5" } } }, "snapshot")).toThrow(/boxcar\.plan\.xiStep/);
  });
});

describe("the Agent's correlation_length", () => {
  it("refuses before a refinement, at once and without a card", async () => {
    const { port } = pdfPort();
    const { ex, asked } = executor(fakeHost(port).host, true);
    const out = await ex.run("correlation_length", {});
    expect(out.text).toMatch(/Refine the average model/);
    expect(asked).toEqual([]);
  });

  it("reads ξ from the fit on screen, shows it on the Boxcar tab and puts it in the report", async () => {
    const { port, calls } = pdfPort({ page: fittedDemo() });
    const { ex, asked } = executor(fakeHost(port).host, true);
    const out = await ex.run("correlation_length", { kind: "misfit" });
    expect(asked).toEqual([]);
    const data = JSON.parse(out.text) as { plan: { width: number; step: number; boxes: number }; boxes: unknown[]; xi?: { value: number }; issue?: string; reading: string };
    expect(data.plan).toMatchObject({ width: 5, step: 2.5, boxes: 9 });
    expect(data.boxes).toHaveLength(9);
    expect(data.xi !== undefined || data.issue !== undefined).toBe(true);
    expect(data.reading).toMatch(/decay length of the average model's misfit/);
    expect(calls).toContain("xi misfit 5/2.5 1.5-28");
    expect(port.reportInput!().correlationLength).toMatchObject({ width: 5, step: 2.5 });
    // A range past the window is the call's to fix.
    const past = await ex.run("correlation_length", { max: 40, kind: "misfit" });
    expect(past.text).toMatch(/inside the fit window/);
  });
});

describe("the ξ view's error bars on the page and in the tools", () => {
  const demo = gata4se8PdfExample();
  // The demo's G(r) has no dG column; give every point σ = 0.002 Å⁻² (its Qmax, 27 Å⁻¹, is in the file).
  const withSigma: PdfPattern = { ...demo.pattern, points: demo.pattern.points.map((p) => ({ ...p, sigma: 0.002 })) };

  it("has none on the demo, which carries no σ, and says so", () => {
    const e = correlationLengthOf(fittedDemo()).estimate!;
    expect(e.boxes.every((b) => b.esd === undefined)).toBe(true);
    expect(e.errorBars).toMatch(/^No error bars/);
  });

  it("has them from the data's σ and Qmax, and the same ξ as without", () => {
    expect(demo.pattern.qmax).toBe(27);
    const barred = correlationLengthOf(fittedDemo(withSigma)).estimate!;
    // 5 Å · 27 Å⁻¹ / π = 43 independent points per box.
    expect(barred.errorBars).toMatch(/about 43 independent points per 5 Å box at Qmax 27 Å⁻¹/);
    for (const b of barred.boxes) expect(b.esd).toBeCloseTo(0.01 * Math.sqrt(b.points * 0.002 ** 2) * Math.sqrt(b.points / ((5 * 27) / Math.PI)), 12);
    expect(barred.fit).toEqual(correlationLengthOf(fittedDemo()).estimate!.fit);
  });

  it("are in the Agent's answer, box by box, with the caption", async () => {
    const { port } = pdfPort({ page: fittedDemo(withSigma) });
    const { ex } = executor(fakeHost(port).host, true);
    const data = JSON.parse((await ex.run("correlation_length", { kind: "misfit" })).text) as { boxes: { esd?: number }[]; errorBars: string };
    expect(data.boxes.every((b) => typeof b.esd === "number" && b.esd > 0)).toBe(true);
    expect(data.errorBars).toMatch(/^Error bars: the data's σ\(G\)/);
  });

  it("are in MCP's answer when the pattern is passed, and not without it", () => {
    const m = fittedDemo(withSigma);
    const curves = pageView(m).curves;
    const residual = { r: [...curves.x], gObs: [...curves.yObs], gCalc: [...curves.yCalc] };
    const barred = estimate_correlation_length({ residual, pattern: withSigma });
    expect(barred.boxes.every((b) => b.esd !== undefined)).toBe(true);
    expect(barred.boxes[0]!.esd).toBeCloseTo(correlationLengthOf(m).estimate!.boxes[0]!.esd!, 12);
    // Each box also carries the data's own amplitude, ∫|G_obs| dr, for the signal check.
    expect(barred.boxes.every((b) => b.signal > b.integral)).toBe(true);
    const bare = estimate_correlation_length({ residual });
    expect(bare.boxes.every((b) => b.esd === undefined)).toBe(true);
    expect(bare.errorBars).toMatch(/^No error bars/);
  });
});

describe("the instrument's envelope on the page and in the tools", () => {
  /** The fit's Q_damp row: the demo's refined 0.0414 Å⁻¹, held. */
  const qdampOf = (m: PdfPageModel): number => m.params.find((p) => p.kind === "qdamp")!.value;

  it("puts the fit's Q_damp inside the model, in the view and the report", () => {
    const m = fittedDemo();
    expect(qdampOf(m)).toBeCloseTo(0.0414, 4);
    const e = correlationLengthOf(m).estimate!;
    expect(e.envelope.qdamp).toBe(qdampOf(m));
    expect(e.envelope.line).toMatch(/Q_damp = 0\.041 Å⁻¹, is inside the fitted model/);
    if (e.fit) expect(e.fit.envelope?.qdamp).toBe(qdampOf(m));
    const report = reportInputOf(withCorrelationLength(m, { method: "misfit" })).correlationLength!;
    expect(report.qdamp).toBe(qdampOf(m));
    expect(reportMarkdown(reportInputOf(withCorrelationLength(m, { method: "misfit" })))).toMatch(/the fit's Q_damp = 0\.0414\d* Å⁻¹/);
    expect(reportMarkdown(reportInputOf(withCorrelationLength(m, { method: "misfit" })))).toMatch(/ξ is the misfit's 1\/e decay length, not a refined region size, and not the same length as a threshold read off a refined parameter\./);
  });

  it("says so when the fit refines Q_damp against the sample", () => {
    const m = fittedDemo();
    const free = { ...m, params: m.params.map((p) => (p.kind === "qdamp" ? { ...p, fixed: false } : p)) };
    expect(correlationLengthOf(m).notes.join(" ")).not.toMatch(/Q_damp is free/);
    expect(correlationLengthOf(free).notes.join(" ")).toMatch(/Q_damp is free in this fit, refined against this sample/);
  });

  it("says so when the fit refines Q_broad against the sample, on the page and in the Agent's answer", async () => {
    const m = fittedDemo();
    const free = { ...m, params: m.params.map((p) => (p.kind === "qbroad" ? { ...p, fixed: false } : p)) };
    expect(correlationLengthOf(m).notes.join(" ")).not.toMatch(/Q_broad is free/);
    expect(correlationLengthOf(free).notes.join(" ")).toMatch(/Q_broad is free in this fit, refined against this sample: it can take up a microstrain/);
    const { port } = pdfPort({ page: free });
    const { ex } = executor(fakeHost(port).host, true);
    const data = JSON.parse((await ex.run("correlation_length", { kind: "misfit" })).text) as { warnings?: string[] };
    expect((data.warnings ?? []).join(" ")).toMatch(/Q_broad is free in this fit/);
  });

  it("is in the Agent's answer, with the plain ξ to compare", async () => {
    const m = fittedDemo();
    const { port } = pdfPort({ page: m });
    const { ex } = executor(fakeHost(port).host, true);
    const data = JSON.parse((await ex.run("correlation_length", { kind: "misfit" })).text) as { envelope: { qdamp: number; line: string }; reading: string };
    expect(data.envelope.qdamp).toBe(qdampOf(m));
    expect(data.reading).toMatch(/the instrument's envelope E\(r\) = exp\(−\(Q_damp·r\)²\/2\) is inside the model/);
  });

  it("is MCP's from `qdamp`, else from the pattern's header, and 0 turns it off", () => {
    const m = fittedDemo();
    const curves = pageView(m).curves;
    const residual = { r: [...curves.x], gObs: [...curves.yObs], gCalc: [...curves.yCalc] };
    expect(estimate_correlation_length({ residual, qdamp: 0.03 }).envelope.qdamp).toBe(0.03);
    expect(estimate_correlation_length({ residual, pattern: { ...m.pattern, qdamp: 0.05 } }).envelope.qdamp).toBe(0.05);
    expect(estimate_correlation_length({ residual, pattern: { ...m.pattern, qdamp: 0.05 }, qdamp: 0 }).envelope.qdamp).toBeNull();
    const { qdamp: _q, ...noHeader } = m.pattern;
    const bare = estimate_correlation_length({ residual, pattern: noHeader });
    expect(bare.envelope).toMatchObject({ qdamp: null, line: expect.stringMatching(/^No instrument envelope/) });
    expect(bare.plain).toBeNull();
  });
});
