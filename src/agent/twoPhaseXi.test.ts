import { describe, it, expect } from "vitest";
import { executor, fakeHost, pdfPort } from "@/testSupport/agentHeadless";
import { LOCAL_BOX, XI, crossoverPage, fittedDemo } from "@/testSupport/twoPhaseXiPage";
import { gata4se8PdfExample } from "@/examples/gata4se8Pdf";
import { pageView, pdfPage, reportInputOf, twoPhaseXiOf, withCorrelationLength, workspaceOf } from "@/app/pdfPage";
import { validateSnapshot } from "@/core/project/validate";
import { reportHtml } from "@/core/export/report";
import { reportMarkdown } from "@/core/export/reportMarkdown";
import { fit_two_phase_correlation_length } from "@/mcp/tools";

describe("the two-phase ξ on the PDF page", () => {
  it("is blocked before a refinement, and before a scan gives a local model", () => {
    const demo = gata4se8PdfExample();
    const fresh = pdfPage(demo.structure, demo.pattern, { preset: { values: demo.refinedParams, fitRange: demo.fitRange } });
    expect(twoPhaseXiOf(fresh).blocked).toMatch(/Refine the average model over the whole window first/);
    expect(twoPhaseXiOf(fittedDemo()).blocked).toMatch(/Refine per box first/);
  });

  it("recovers the crossover the data were built with, from the lowest-r box, with the fit's scale", () => {
    const { page } = crossoverPage();
    const view = twoPhaseXiOf(page);
    expect(view.blocked).toBeNull();
    expect(view.local).toMatchObject({ min: 1.5, max: 6.5, direction: "up", window: 0 });
    const e = view.estimate!;
    expect(e.issue).toBeNull();
    expect(e.fits!.exp.length).toBeGreaterThan(XI * 0.97);
    expect(e.fits!.exp.length).toBeLessThan(XI * 1.03);
    expect(e.fits!.exp.amplitude).toBeCloseTo(1, 2);
    // The box's own scale (×1.3) was left out of G_loc: the whole model's scale stays 1.
    expect(e.fits!.exp.scale).toBeCloseTo(1, 3);
    // The local model is the truth here, but the crossover falls across its box (exp(−r/6) from 0.78 to 0.34),
    // which no single multiple of G_loc − G_avg matches: the gate stays a little below 1.
    expect(e.gate!.fraction).toBeGreaterThan(0.9);
  });

  it("takes another box when the tab names one: here the fit's own values, which leave nothing to fit", () => {
    const { page } = crossoverPage();
    const view = twoPhaseXiOf(page, { local: { direction: "up", window: 1 } });
    expect(view.local).toMatchObject({ min: 2.5, max: 7.5 });
    expect(view.estimate!.issue).toMatch(/same G\(r\) as the average fit/);
  });

  it("cautions when the fit refines Q_damp or Q_broad against the sample, in the view and the report", () => {
    const { page } = crossoverPage();
    expect(twoPhaseXiOf(page).notes.join(" ")).not.toMatch(/is free in this fit/);
    const freeing = (kinds: readonly string[]) => ({ ...page, params: page.params.map((p) => (kinds.includes(p.kind) ? { ...p, fixed: false } : p)) });
    const qdamp = twoPhaseXiOf(freeing(["qdamp"])).notes;
    expect(qdamp).toHaveLength(1);
    expect(qdamp[0]).toMatch(/^Q_damp is free in this fit, refined against this sample: it can take up a crystallite size, or part of the fading the crossover reads\./);
    const both = twoPhaseXiOf(freeing(["qdamp", "qbroad"])).notes;
    expect(both).toHaveLength(2);
    expect(both[1]).toMatch(/^Q_broad is free in this fit, refined against this sample: it can take up a microstrain, and with it part of a local strain distortion, which then drops out of G_loc − G_avg\./);
    // The estimate itself does not change: the caution is a note beside it.
    expect(twoPhaseXiOf(freeing(["qdamp", "qbroad"])).estimate!.fits!.exp.length).toBe(twoPhaseXiOf(page).estimate!.fits!.exp.length);
    const report = reportInputOf(withCorrelationLength(freeing(["qbroad"]), { local: { direction: "up", window: 0 } }));
    expect(report.twoPhaseXi!.warnings.join(" ")).toMatch(/Q_broad is free in this fit/);
  });

  it("goes into the report once estimated, and its reading and local box into the project file", () => {
    const { page } = crossoverPage();
    expect(reportInputOf(page).twoPhaseXi ?? null).toBeNull();
    const shown = withCorrelationLength(page, { local: { direction: "up", window: 0 } });
    expect(shown.boxcarPlan.xiMethod ?? "twoPhase").toBe("twoPhase");
    const report = reportInputOf(shown);
    expect(report.correlationLength ?? null).toBeNull();
    expect(report.twoPhaseXi).toMatchObject({ range: [1.5, 28], local: [1.5, 6.5] });
    expect(report.twoPhaseXi!.exp!.length).toBeCloseTo(XI, 0);
    const text = reportMarkdown(report);
    // What each length is, and whose model this is.
    expect(text).toMatch(/ξ is γ's 1\/e length and d the regions' diameter \(a sphere of d = 8ξ\/3 has the same ∫γ dr\), and neither is a threshold read off a refined parameter\. The crossover model is MATERIA's own construction; the closest published precedent we found fits a spherical-domain form factor to refined bond lengths \(Qiu et al\., PRL 94, 177203 \(2005\)\)\./);
    expect(text).toMatch(/Correlation length of the local structure/);
    expect(text).toMatch(/ξ = 6(\.\d+)? Å \(/);
    expect(text).toMatch(/1\.50–6\.50 Å boxcar box/);
    expect(reportHtml(report)).toMatch(/id="xi"/);
    const saved = JSON.parse(JSON.stringify(workspaceOf(shown)));
    expect(saved.boxcar.plan.xiLocal).toEqual({ direction: "up", window: 0 });
    expect(() => validateSnapshot([shown.loaded], saved, "snapshot")).not.toThrow();
    expect(() => validateSnapshot([shown.loaded], { ...saved, boxcar: { ...saved.boxcar, plan: { ...saved.boxcar.plan, xiMethod: "decay" } } }, "snapshot")).toThrow(/boxcar\.plan\.xiMethod/);
    expect(() => validateSnapshot([shown.loaded], { ...saved, boxcar: { ...saved.boxcar, plan: { ...saved.boxcar.plan, xiLocal: { direction: "up", window: 0.5 } } } }, "snapshot")).toThrow(/boxcar\.plan\.xiLocal\.window/);
  });
});

describe("the Agent's correlation_length, two-phase by default", () => {
  it("says what is missing without a scan", async () => {
    const { port } = pdfPort({ page: fittedDemo() });
    const { ex, asked } = executor(fakeHost(port).host, true);
    const out = await ex.run("correlation_length", {});
    expect(out.text).toMatch(/Refine per box first/);
    expect(asked).toEqual([]);
  });

  it("passes on the caution for a Q_damp refined against the sample", async () => {
    const { page } = crossoverPage();
    const free = { ...page, params: page.params.map((p) => (p.kind === "qdamp" ? { ...p, fixed: false } : p)) };
    const { port } = pdfPort({ page: free });
    const { ex } = executor(fakeHost(port).host, true);
    const data = JSON.parse((await ex.run("correlation_length", {})).text) as { kind: string; warnings?: string[] };
    expect(data.kind).toBe("twoPhase");
    expect((data.warnings ?? []).join(" ")).toMatch(/Q_damp is free in this fit, refined against this sample: it can take up a crystallite size/);
  });

  it("reads ξ from the crossover, opens the view on it and puts it in the report", async () => {
    const { page } = crossoverPage();
    const { port, calls } = pdfPort({ page });
    const { ex, asked } = executor(fakeHost(port).host, true);
    const out = await ex.run("correlation_length", {});
    expect(asked).toEqual([]);
    const data = JSON.parse(out.text) as { kind: string; local: { box: number[] }; xi: { value: number; interval: unknown[] }; d: { value: number }; gate: { explained: number }; boxes: unknown[]; reading: string };
    expect(data.kind).toBe("twoPhase");
    expect(data.local.box).toEqual([1.5, 6.5]);
    expect(data.xi.value).toBeGreaterThan(XI * 0.97);
    expect(data.xi.value).toBeLessThan(XI * 1.03);
    expect(data.gate.explained).toBeGreaterThan(90);
    expect(data.boxes.length).toBeGreaterThan(3);
    expect(data.reading).toMatch(/c·\[G_avg \+ a·γ\(r\)·\(G_loc − G_avg\)\]/);
    expect(calls).toContain("xi twoPhase 5/2.5 1.5-28");
    expect(port.reportInput!().twoPhaseXi?.exp?.length).toBeCloseTo(data.xi.value, 2);
  });
});

describe("MCP's fit_two_phase_correlation_length", () => {
  it("gives the page's numbers from the average rows and one box's values", () => {
    const { page, local, pattern } = crossoverPage();
    const v = pageView(page);
    const out = fit_two_phase_correlation_length({ structure: v.fitStructure, pattern, parameters: [...page.params], bindings: [...v.bindings], local: { values: local, window: LOCAL_BOX }, range: page.fitRange });
    const onPage = twoPhaseXiOf(page).estimate!.fits!;
    expect(out.issue).toBeNull();
    expect(out.exp!.length).toBeCloseTo(onPage.exp.length, 6);
    expect(out.sphere!.length).toBeCloseTo(onPage.sphere.length, 6);
    expect(out.gate!.fraction).toBeCloseTo(twoPhaseXiOf(page).estimate!.gate!.fraction, 9);
    expect(() => fit_two_phase_correlation_length({ structure: v.fitStructure, pattern, parameters: [...page.params], bindings: [...v.bindings], local: { values: { nope: 1 }, window: LOCAL_BOX } })).toThrow(/nope is not a row/);
  });

  it("warns, as the page does, when `parameters` frees Q_damp or Q_broad", () => {
    const { page, local, pattern } = crossoverPage();
    const v = pageView(page);
    const call = (params: typeof page.params) => fit_two_phase_correlation_length({ structure: v.fitStructure, pattern, parameters: [...params], bindings: [...v.bindings], local: { values: local, window: LOCAL_BOX }, range: page.fitRange });
    expect(call(page.params).warnings.join(" ")).not.toMatch(/is free in this fit/);
    const free = page.params.map((p) => (p.kind === "qdamp" || p.kind === "qbroad" ? { ...p, fixed: false } : p));
    const free2 = { ...page, params: free };
    expect(call(free).warnings.slice(0, 2)).toEqual(twoPhaseXiOf(free2).notes);
  });
});
