import { describe, it, expect } from "vitest";
import { exampleStructure } from "@/examples/mn3ga";
import { buildSyntheticPowder } from "@/examples/synthetic";
import { DEFAULT_INSTRUMENT, loadedSession, type Session } from "@/app/powderSession";
import { powderPageCurves, weightedR, withParameter } from "@/app/powderPage";
import { executor, fakeHost, sessionPort } from "@/testSupport/agentHeadless";
import { offsetDominated } from "@/core/diagnostics/powderValidation";
import { reportMarkdown } from "@/core/export/reportMarkdown";
import { reportHtml } from "@/core/export/report";
import { pct } from "@/agent/liveCommon";

/**
 * A pattern whose peaks (at most 1) sit on a constant 100, as a NOMAD bank
 * normalised by bin width can: wR's denominator Σw·y_obs² is almost all
 * background, so wR reads a fraction of a per cent whatever the fit. The
 * Agent's state, its assessment and checks, and the report give R_wp′ beside
 * wR and say which figures to read. Two identities hold on any such page:
 * wR/R_wp′ = √(Σw(y_o − y_b)² / Σw·y_o²), both forms sharing the misfit; and a
 * calculated pattern with no peaks (the scale at 0, y_c = y_b) has
 * wR = √(that share), the figure the note and the report quote.
 */

const OFFSET = 100;

/** The synthetic Mn₃Ga pattern, its peaks scaled to at most 1, on a constant 100, σ = 0.02; loaded as a file is (the background seeded from the data). */
function offsetSession(): Session {
  const structure = exampleStructure();
  const raw = buildSyntheticPowder(structure);
  const ys = raw.points.map((p) => p.yObs);
  const lo = Math.min(...ys);
  const hi = Math.max(...ys);
  const points = raw.points.map((p) => ({ x: p.x, yObs: OFFSET + (p.yObs - lo) / (hi - lo), sigma: 0.02 }));
  return loadedSession(structure, { ...raw, points }, DEFAULT_INSTRUMENT);
}

describe("wR on a pattern whose background carries its denominator", () => {
  it("get_state and assess_refinement give R_wp′ beside wR and say wR is low because of the background", async () => {
    const { port } = sessionPort(offsetSession());
    const { ex } = executor(fakeHost(port).host, "auto");
    const refined = await ex.run("refine", {});
    expect(refined.refined, refined.text).toBe(true);

    const live = port.state();
    const a = live.agreement!;
    expect(a.rwpBkg).toBeDefined();
    expect(offsetDominated(a)).toBe(true);
    // One misfit over two denominators.
    expect(live.wR / a.rwpBkg!).toBeCloseTo(Math.sqrt(a.netToTotal!), 12);
    expect(live.wR).toBeLessThan(0.01);

    const state = JSON.parse((await ex.run("get_state", {})).text) as Record<string, unknown>;
    expect(state.wR).toBe(pct(live.wR));
    expect(state.rwpBackgroundSubtracted).toBe(pct(a.rwpBkg!));
    expect(state.wRBelowBackground).toMatch(/wR is low because of the background.*Read Rwp′ and GoF/);
    const assessed = JSON.parse((await ex.run("assess_refinement", {})).text) as Record<string, unknown>;
    expect(assessed.wRBelowBackground).toBe(state.wRBelowBackground);
  }, 120_000);

  it("the report gives R_wp′ in its indices and Result, and the wR a pattern with no peaks would have", async () => {
    const { port, session } = sessionPort(offsetSession());
    const { ex } = executor(fakeHost(port).host, "auto");
    expect((await ex.run("refine", {})).refined).toBe(true);
    const a = port.state().agreement!;

    // The refined page with its scale at 0: no peaks, y_c = y_b. Its wR is √(share above the background), as the report says.
    const scale = port.state().parameters.find((p) => p.kind === "scale")!;
    const flat = withParameter(session(), scale.id, { value: 0 });
    expect(weightedR(flat, powderPageCurves(flat).curves, null)).toBeCloseTo(Math.sqrt(a.netToTotal!), 12);

    const input = port.reportInput!();
    const md = reportMarkdown(input);
    expect(md).toContain(`Rwp′ = ${(100 * a.rwpBkg!).toFixed(2)} %`);
    expect(md).toContain(`a calculated pattern with no peaks would give Rwp = ${(100 * Math.sqrt(a.netToTotal!)).toFixed(2)} %`);
    expect(md).toMatch(/Rwp′ and the GoF are the figures that judge it/);
    const html = reportHtml(input);
    expect(html).toContain("<i>R</i><sub>wp</sub><sup>′</sup>");
  }, 120_000);
});
