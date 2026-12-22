/**
 * Task 034: the Copilot's per-reflection tools (reflection_equivalents,
 * omit_reflections, keep_reflections) took whole indices only, so a satellite
 * could not be named. They take a satellite at its indices in the nuclear
 * cell, as the file writes them; a typed index within 0.001 of the file's
 * (INDEX_TOLERANCE, which tells a satellite from a line) is it, and what is
 * kept is the file's own. Invented data.
 */
import { describe, expect, it } from "vitest";
import { liveTool } from "@/agent/tools";
import { fileIndices, omitPlan } from "@/agent/scTools";
import { laueRotations } from "@/core/diffraction/merge";
import { buildSpaceGroup } from "@/core/crystal/spaceGroups";
import { executor, fakeHost, singleCrystalPort } from "@/testSupport/agentHeadless";
import { corundumPage } from "@/testSupport/scPages";

describe("task 034: a satellite named in the per-reflection tools", () => {
  it("each tool's schema takes a satellite's indices (it took whole numbers only)", () => {
    const one = { h: 1, k: 0, l: 0.3333 };
    expect(liveTool("reflection_equivalents")!.inputSchema.l!.safeParse(0.3333).success).toBe(true);
    for (const [tool, input] of [["omit_reflections", { omit: [one] }], ["keep_reflections", { reflections: [one], reason: "the user's" }]] as const) {
      const shape = liveTool(tool)!.inputSchema as Record<string, { safeParse: (v: unknown) => { success: boolean } }>;
      for (const [key, value] of Object.entries(input)) expect(shape[key]!.safeParse(value).success, `${tool} ${key}`).toBe(true);
    }
    // A number that is not finite is still refused.
    expect(liveTool("reflection_equivalents")!.inputSchema.l!.safeParse(Infinity).success).toBe(false);
  });

  it("a typed satellite is the file's own within 0.001, directly or through a Laue equivalent", () => {
    const rows = [{ h: 1, k: 0, l: 0.3333 }, { h: 2, k: 1, l: 0 }];
    expect(fileIndices(rows, null, 1, 0, 0.333)).toEqual([1, 0, 0.3333]);
    expect(fileIndices(rows, null, 1, 0, 0.332)).toEqual([1, 0, 0.332]);
    expect(fileIndices(rows, null, 2, 1, 0)).toEqual([2, 1, 0]);
    // Through an equivalent (P −1: −h): the measurement's own indices.
    const rot = laueRotations(buildSpaceGroup("P -1").operations);
    expect(fileIndices(rows, rot, -1, 0, -0.333)).toEqual([1, 0, 0.3333]);
  });

  it("omit_reflections leaves a satellite out by the file's indices, typed with fewer decimals, and puts it back", () => {
    // The fitted set as the page has it under a magnetic model: the satellite 1 0 4.3333 in it.
    const state = { dataset: { id: "d", name: "d", radiation: { kind: "neutron", wavelength: 1.5 }, reflections: [{ h: 1, k: 0, l: 4, iObs: 100, sigma: 2 }, { h: 1, k: 0, l: 4.3333, iObs: 50, sigma: 2 }] }, omitted: [] } as never;
    const plan = omitPlan(state, { omit: [{ h: 1, k: 0, l: 4.333 }], reason: "a satellite on a detector edge" });
    expect(plan.added).toEqual([{ h: 1, k: 0, l: 4.3333, reason: "a satellite on a detector edge" }]);
    const back = omitPlan({ ...(state as object), omitted: plan.next } as never, { restore: [{ h: 1, k: 0, l: 4.333 }] });
    expect(back.next).toEqual([]);
  });

  it("a satellite not in the fit (no magnetic model on the page) is refused with the reason", async () => {
    const c = corundumPage();
    const dataset = { ...c.dataset, reflections: [...c.dataset.reflections, { h: 1, k: 0, l: 4.3333, iObs: 50, sigma: 2 }] };
    const { port } = singleCrystalPort(c.structure, dataset);
    const { ex } = executor(fakeHost(port).host, "auto");
    const r = await ex.run("omit_reflections", { omit: [{ h: 1, k: 0, l: 4.333 }] });
    expect(r.text).toContain("a satellite is in it only once a magnetic model is applied on the page");
    expect(port.state().omitted).toEqual([]);
  });
});
