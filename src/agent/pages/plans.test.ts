import { describe, it, expect } from "vitest";
import { LIVE_TOOLS } from "@/agent/tools";
import { PDF_PLANS } from "@/agent/pdfTools";
import { SC_PLANS } from "@/agent/scTools";
import { POWDER_PLANS } from "@/agent/powderTools";
import { executor, fakeHost, pdfPort, sessionPort } from "@/testSupport/agentHeadless";
import { mn3gaSession, powderPage, scPage } from "@/agent/evals/pages";
import { parseProject, serializeProject } from "@/core/project/io";
import { projectFileFor } from "@/app/projectIo";
import { pdfPage, workspaceOf } from "@/app/pdfPage";

/**
 * A page's changes as plans (pages/plans.ts): one per change tool of the
 * page, each saying what its card will say and making the change, or why
 * there is nothing to do. Every page is on plans, the powder page's magnetic
 * step too.
 */

describe("the PDF page's changes, planned", () => {
  it("clips a partial window and refuses a window touching only an endpoint before saving", async () => {
    const { port } = pdfPort();
    const { ex, asked } = executor(fakeHost(port).host, true);
    const { extent, phases, pattern } = port.state();
    await ex.run("set_fit_range", { min: 2, max: extent.max + 1 });
    expect(port.state().fitRange).toEqual({ min: 2, max: extent.max });
    for (const range of [{ min: extent.max, max: extent.max + 1 }, { min: extent.min - 1, max: extent.min }]) {
      const reply = await ex.run("set_fit_range", range);
      const workspace = workspaceOf({ ...pdfPage(phases[0]!, pattern), fitRange: port.state().fitRange });
      const file = projectFileFor({ title: "PDF", structures: phases, workspace });
      expect(parseProject(serializeProject(file)).workspace).toMatchObject({ fitRange: { min: 2, max: extent.max } });
      expect(reply.text).toMatch(/is outside the data/);
    }
    expect(asked).toHaveLength(1);
  });

  it("has a plan for every change tool of the page (allow_exception is the executor's)", () => {
    const tools = LIVE_TOOLS.filter((t) => t.effect === "change" && t.pages.includes("pdf") && t.name !== "allow_exception").map((t) => t.name).sort();
    expect(Object.keys(PDF_PLANS).sort()).toEqual(tools);
  });

  it("refuses a change that cannot run before its card, not after the user approved it", async () => {
    const { port } = pdfPort();
    const { ex, asked } = executor(fakeHost(port).host, "auto");
    const window = await ex.run("set_fit_range", { min: 5, max: 3 });
    expect(window.text).toMatch(/the window needs max > min/);
    // Se1 is an anion of GaTa₄Se₈: it has no coordination shell of its own to track.
    const scan = await ex.run("boxcar_scan", { width: 2, step: 1, bonds: ["Se1"] });
    expect(scan.text).toMatch(/has no coordination shell of its own/);
    await ex.run("set_free", { fix: ["*"] });
    const before = asked.length;
    const refine = await ex.run("refine", {});
    expect(refine.text).toMatch(/no parameter is free/);
    expect(asked.map((a) => a.tool)).toEqual(["set_free"]);
    expect(asked.length).toBe(before);
  });
});

describe("the single-crystal page's changes, planned", () => {
  it("has a plan for every change tool of the page", () => {
    const tools = LIVE_TOOLS.filter((t) => t.effect === "change" && t.pages.includes("singleCrystal") && t.name !== "allow_exception").map((t) => t.name).sort();
    expect(Object.keys(SC_PLANS).sort()).toEqual(tools);
  });

  it("refuses a change that cannot run before its card", async () => {
    const port = scPage();
    const { ex, asked } = executor(fakeHost(port).host, "auto");
    // Kept at the user's word only from the failed list: this one was never on it.
    const keep = await ex.run("keep_reflections", { reflections: [{ h: 1, k: 0, l: 4 }], reason: "the user's word" });
    expect(keep.text).toMatch(/not on the failed list/);
    await ex.run("set_free", { fix: ["*"] });
    const refine = await ex.run("refine", {});
    expect(refine.text).toMatch(/no parameter is free/);
    expect(asked.map((a) => a.tool)).toEqual(["set_free"]);
  });
});

describe("the powder page's changes, planned", () => {
  it("has a plan for every change tool of the page, the magnetic step's among them", () => {
    const tools = LIVE_TOOLS.filter((t) => t.effect === "change" && t.pages.includes("powder") && t.name !== "allow_exception").map((t) => t.name).sort();
    expect(Object.keys(POWDER_PLANS).sort()).toEqual(tools);
  });

  it("refuses a change that cannot run before its card", async () => {
    const port = powderPage(mn3gaSession());
    const { ex, asked } = executor(fakeHost(port).host, "auto");
    // The demo's pattern ends below 120° 2θ.
    const window = await ex.run("set_fit_range", { min: 130, max: 140 });
    expect(window.text).toMatch(/is outside the pattern/);
    await ex.run("set_free", { fix: ["*"] });
    const refine = await ex.run("refine", {});
    expect(refine.text).toMatch(/no parameter is free/);
    expect(asked.map((a) => a.tool)).toEqual(["set_free"]);
  });

  it("refuses to refine a view-only pattern before its card", async () => {
    // A TOF pattern without a TOF profile.
    const start = mn3gaSession();
    const { port } = sessionPort({ ...start, pattern: { ...start.pattern, xUnit: "tof" } });
    const { ex, asked } = executor(fakeHost(port).host, "auto");
    expect((await ex.run("refine", {})).text).toMatch(/this pattern is view-only/);
    expect(asked).toEqual([]);
  });
});
