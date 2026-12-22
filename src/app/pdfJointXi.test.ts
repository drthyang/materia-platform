/**
 * The two-phase ξ's local structure and joint fit on the PDF page (Q3-2):
 * a CIF loaded as the local model reads the same ξ as the box it matches;
 * "Fit local structure" refines its scale and structural rows over the lowest
 * box with the fit's instrument rows held; "Refine jointly" asks the worker
 * for both forms from the two-step values, keeps the result beside the rows
 * (never on them), says when it no longer describes the page, and travels in
 * the project file and the report.
 */
import { describe, expect, it } from "vitest";
import {
  jointXiOf, localStructureWindow, pdfJointXi, pdfLocalStructureFit, reportInputOf, twoPhaseXiOf, withBoxcarPlan, withCorrelationLength, withJointXi,
  withAdpModel, withFixed, withReset, withLocalStructure, withLocalStructureFit, withParameter, workspaceOf, pdfPage, type PdfCompute, type PdfPageModel,
} from "@/app/pdfPage";
import { crossoverPage, LOCAL_BOX, XI } from "@/testSupport/twoPhaseXiPage";
import type { JointTwoPhaseFit } from "@/core/workflow/pdfTwoPhaseJoint";
import type { RefinementResult } from "@/core/refinement/types";
import { projectFileFor } from "@/app/projectIo";
import { validateProjectFile } from "@/core/project/validate";
import { SHARED_KINDS } from "@/core/workflow/pdfTwoPhaseXi";
import { reportHtml } from "@/core/export/report";
import { reportMarkdown } from "@/core/export/reportMarkdown";
import { jointFromTwoStarts } from "@/core/workflow/pdfTwoPhaseJoint";
import { csvCommentText, jointCsvComments, jointBasisOf } from "@/app/pdfPage";
import { jointUncertainty } from "@/core/workflow/pdfTwoPhaseJointReading";

/** A joint fit as the worker returns it, of the form and length given. */
function jointFit(form: "exp" | "sphere", length: number, average: Record<string, number>): JointTwoPhaseFit {
  return {
    form, length, determined: true, esd: 0.2, esdUnscaled: 0.1, interval: { lo: length - 0.2, hi: length + 0.2 }, interval95: { lo: length - 0.392, hi: length + 0.392 },
    amplitude: 0.9, amplitudeEsd: 0.01, scale: 1, rw: 0.05, status: "converged", iterations: 7, average, points: 100, independent: 40, warnings: [],
  };
}

/** A client that records the requests and answers them without refining. */
function fakeClient(): { client: PdfCompute; asked: { call: string; req: Record<string, unknown> }[] } {
  const asked: { call: string; req: Record<string, unknown> }[] = [];
  const client = {
    refinePdfTwoPhase: async (req: Record<string, unknown>) => {
      asked.push({ call: "refinePdfTwoPhase", req });
      const avg = Object.fromEntries((req.average as { parameters: { id: string; value: number; fixed: boolean }[] }).parameters.filter((p) => !p.fixed).map((p) => [p.id, p.value + 1]));
      return [jointFit("exp", 6.1, avg), jointFit("sphere", 16.2, avg)];
    },
    refinePdfParallel: async (req: Record<string, unknown>): Promise<RefinementResult> => {
      asked.push({ call: "refinePdfParallel", req });
      const params = req.parameters as { id: string; value: number; fixed: boolean }[];
      return { status: "converged", parameters: Object.fromEntries(params.map((p) => [p.id, p.fixed ? p.value : p.value * 1.01])), esd: {}, agreement: { rFactor: 0.05, rWeighted: 0.06 }, history: [] };
    },
  } as unknown as PdfCompute;
  return { client, asked };
}

/** The crossover page with the demo's structure loaded again as the local structure, its rows at the box's local values. */
function withMatchingStructure(): { page: PdfPageModel; box: PdfPageModel } {
  const { page, local } = crossoverPage();
  const loaded = withLocalStructure(page, page.loaded, "GaTa4Se8 local");
  const ls = loaded.localStructure!;
  return { page: { ...loaded, localStructure: { ...ls, parameters: ls.parameters.map((p) => ({ ...p, value: local[p.id] ?? p.value })), window: LOCAL_BOX } }, box: page };
}

describe("the two-phase ξ with a separate local structure", () => {
  it("loading a CIF makes it the local model: one structure, its rows built as the page's, the plan's choice the structure", () => {
    const { page } = crossoverPage();
    const m = withLocalStructure(page, page.loaded, "GaTa4Se8 local");
    expect(m.localStructure?.name).toBe("GaTa4Se8 local");
    expect(m.localStructure?.parameters.length).toBe(page.params.length);
    expect(m.boxcarPlan.xiLocalSource).toBe("structure");
    expect(m.boxcarPlan.xiLocal).toBeUndefined();
    expect(m.params).toBe(page.params);
    const v = twoPhaseXiOf(m);
    expect(v.source).toBe("structure");
    expect(v.local).toBeNull();
    expect(v.localStructure).toMatchObject({ name: "GaTa4Se8 local", window: null });
    // Not fitted yet: said so.
    expect(v.notes.join(" ")).toMatch(/The local structure's rows are the CIF's/);
  });

  it("reads the same ξ as the box when its structural rows are the box's values (known answer: ξ = 6 Å)", () => {
    const { page, box } = withMatchingStructure();
    const fromBox = twoPhaseXiOf(box).estimate!.fits!.exp.length;
    const fromStructure = twoPhaseXiOf(page).estimate!.fits!.exp.length;
    expect(fromStructure).toBeCloseTo(fromBox, 9);
    expect(fromStructure).toBeCloseTo(XI, 1);
    // Picking a box again goes back to the box's local model; the structure stays loaded.
    const back = twoPhaseXiOf(withBoxcarPlan(page, { xiLocal: { direction: "up", window: 0 }, xiLocalSource: "box" }));
    expect(back.source).toBe("box");
    expect(back.localStructure?.name).toBe("GaTa4Se8 local");
  });

  it("Fit local structure refines its scale and structural rows over the lowest box, the fit's instrument rows held", async () => {
    const { page } = crossoverPage();
    const m = withLocalStructure(page, page.loaded, "GaTa4Se8 local");
    const { client, asked } = fakeClient();
    const out = await pdfLocalStructureFit(client, m);
    expect(asked).toHaveLength(1);
    const req = asked[0]!.req as { fitRange: { min: number; max: number }; parameters: { id: string; kind: string; value: number; fixed: boolean }[] };
    expect(req.fitRange).toEqual(localStructureWindow(m));
    expect(req.fitRange.max - req.fitRange.min).toBeCloseTo(m.boxcarPlan.width, 9);
    for (const p of req.parameters.filter((q) => SHARED_KINDS.has(q.kind) && q.kind !== "pdfScale")) {
      expect(p.fixed).toBe(true);
      expect(p.value).toBe(page.params.find((q) => q.kind === p.kind)!.value);
    }
    expect(req.parameters.find((p) => p.kind === "pdfScale")!.fixed).toBe(false);
    // The cell, positions and ADPs are freed whatever the CIF's rows said; occupancies are held.
    for (const p of req.parameters.filter((q) => !(q as { expression?: string }).expression)) {
      if (["cellLength", "atomX", "atomY", "atomZ", "positionShift", "bIso", "uAniso"].includes(p.kind)) expect(p.fixed, p.id).toBe(false);
      if (p.kind === "occupancy") expect(p.fixed, p.id).toBe(true);
    }
    expect(req.parameters.some((p) => p.kind === "uAniso" || p.kind === "bIso")).toBe(true);
    const fitted = withLocalStructureFit(m, out);
    expect(fitted.localStructure!.window).toEqual(localStructureWindow(m));
    expect(fitted.localStructure!.rw).toBe(0.06);
    expect(fitted.params).toBe(m.params);
    // A fit that lands after another structure was loaded is dropped.
    const other = withLocalStructure(m, { ...page.loaded }, "another");
    expect(withLocalStructureFit(other, out)).toBe(other);
  });
});

describe("Refine jointly", () => {
  it("asks for both forms from the two-step values, the local rows free by default, and never writes to the rows", async () => {
    const { page } = withMatchingStructure();
    const { client, asked } = fakeClient();
    const two = twoPhaseXiOf(page).estimate!.fits!;
    const out = await pdfJointXi(client, page);
    const req = asked[0]!.req as { fits: { form: string; start: { length: number; amplitude: number } }[]; localRows: string; average: { parameters: unknown[] }; local: { structure: unknown } };
    expect(req.fits.map((f) => f.form)).toEqual(["exp", "sphere"]);
    expect(req.fits[0]!.start.amplitude).toBe(two.exp.amplitude);
    expect(req.fits[0]!.start.length).toBe(two.exp.unbounded || two.exp.interval.hi === null ? two.exp.interval.lo : two.exp.length);
    expect(req.localRows).toBe("free");
    expect(req.average.parameters).toHaveLength(page.params.length);
    expect(req.local.structure).toBe(page.localStructure!.structure);
    const m = withJointXi(page, out);
    expect(m.params).toBe(page.params);
    expect(m.result).toBe(page.result);
    const j = jointXiOf(m);
    expect(j.current).toBe(true);
    expect(j.run?.exp?.length).toBe(6.1);
    expect(j.run?.local).toEqual({ source: "structure" });
  });

  it("holds the local rows when the plan says hold", async () => {
    const { page } = withMatchingStructure();
    const { client, asked } = fakeClient();
    const out = await pdfJointXi(client, withBoxcarPlan(page, { xiJointRows: "hold" }));
    expect((asked[0]!.req as { localRows: string }).localRows).toBe("hold");
    expect(out.joint.localRows).toBe("hold");
  });

  it("is marked as from an earlier fit once a row, the local model or the range moves", async () => {
    const { page } = withMatchingStructure();
    const m = withJointXi(page, await pdfJointXi(fakeClient().client, page));
    const scale = m.params.find((p) => p.kind === "pdfScale")!;
    expect(jointXiOf(withParameter(m, scale.id, { value: scale.value * 1.1 })).current).toBe(false);
    expect(jointXiOf(withBoxcarPlan(m, { xiLocal: { direction: "up", window: 0 }, xiLocalSource: "box" })).current).toBe(false);
    expect(jointXiOf(withBoxcarPlan(m, { range: { min: 2, max: 20 } })).current).toBe(false);
    const ls = m.localStructure!;
    expect(jointXiOf({ ...m, localStructure: { ...ls, parameters: ls.parameters.map((p) => (p.kind === "pdfScale" ? p : { ...p, value: p.value + 1e-3 })) } }).current).toBe(false);
  });

  it("cannot run before the two-step reading can", () => {
    const { page } = crossoverPage();
    const blocked = jointXiOf({ ...page, result: null });
    expect(blocked.blocked).toMatch(/Refine the average model over the whole window first/);
    expect(jointXiOf(page).blocked).toBeNull();
  });

  it("travels in the project file, validated, and back onto the page", async () => {
    const { page } = withMatchingStructure();
    const m = withJointXi(withBoxcarPlan(page, { xiJointRows: "hold" }), await pdfJointXi(fakeClient().client, page));
    const file = validateProjectFile(JSON.parse(JSON.stringify(projectFileFor({ structures: [m.loaded], workspace: workspaceOf(m), title: "joint" }))));
    const ws = file.workspace as ReturnType<typeof workspaceOf>;
    expect(ws.localStructure?.name).toBe("GaTa4Se8 local");
    expect(ws.boxcar?.joint?.exp?.length).toBe(6.1);
    expect(ws.boxcar?.plan.xiLocalSource).toBe("structure");
    expect(ws.boxcar?.plan.xiLocal).toBeUndefined();
    expect(ws.boxcar?.plan.xiJointRows).toBe("hold");
    const back = pdfPage(m.loaded, m.pattern, { restore: ws });
    expect(back.localStructure?.name).toBe("GaTa4Se8 local");
    expect(back.jointXi?.sphere?.length).toBe(16.2);
    expect(twoPhaseXiOf(back).source).toBe("structure");
  });

  it("puts the joint row and the local structure's name in the report while it describes the page", async () => {
    const { page } = withMatchingStructure();
    const m = withJointXi(withCorrelationLength(page), await pdfJointXi(fakeClient().client, page));
    const r = reportInputOf(m).twoPhaseXi!;
    expect(r.localStructure).toBe("GaTa4Se8 local");
    expect(r.local).toEqual([LOCAL_BOX.min, LOCAL_BOX.max]);
    expect(r.joint?.exp?.length).toBe(6.1);
    expect(r.joint?.localRows).toBe("free");
    const scale = m.params.find((p) => p.kind === "pdfScale")!;
    expect(reportInputOf(withParameter(m, scale.id, { value: scale.value * 1.1 })).twoPhaseXi!.joint).toBeUndefined();
    // Both renderings: the two-step and joint lines, the local structure named in the note.
    for (const text of [reportHtml(reportInputOf(m)), reportMarkdown(reportInputOf(m))]) {
      expect(text).toMatch(/Two-step: ξ = /);
      expect(text).toMatch(/Joint: ξ = 6\.1 Å \(5\.9–6\.3; 95 % 5\.71–6\.49\) for exp\(−r\/ξ\) · d = 16\.2 Å \(16–16\.4; 95 % 15\.8–16\.6\) for spherical regions · a = 0\.9 · Rw 5\.00 % · local rows refined/);
      expect(text).toMatch(/the local structure GaTa4Se8 local, refined over the 1\.50–6\.50 Å box/);
      expect(text).toMatch(/The joint fit refines the average model's free rows/);
    }
  });
});

describe("the joint fit's local rows and starts, as #252 settled them", () => {
  it("with a box of the scan, frees only the rows that box refined (never the shared ones)", async () => {
    const { page } = crossoverPage();
    const { client, asked } = fakeClient();
    await pdfJointXi(client, withBoxcarPlan(page, { xiJointRows: "free" }));
    // The fixture's scan refined nothing: every local row is held, whatever the average frees.
    const rows = (asked[0]!.req as { local: { parameters: { id: string; kind: string; fixed: boolean }[] } }).local.parameters;
    expect(rows.every((p) => p.fixed)).toBe(true);
    const pos = page.params.find((p) => p.kind === "atomX" || p.kind === "positionShift" || p.kind === "atomZ")!;
    const scale = page.params.find((p) => p.kind === "pdfScale")!;
    const scanned = { ...page, boxcarRun: { ...page.boxcarRun!, freeIds: [pos.id, scale.id] } };
    const again = fakeClient();
    await pdfJointXi(again.client, withBoxcarPlan(scanned, { xiJointRows: "free" }));
    const freed = (again.asked[0]!.req as { local: { parameters: { id: string; fixed: boolean }[] } }).local.parameters.filter((p) => !p.fixed).map((p) => p.id);
    expect(freed).toEqual([pos.id]);
  });

  it("keeps the lower Rw of two starts, and says so when they end apart", () => {
    const at = (length: number, rw: number): JointTwoPhaseFit => ({ ...jointFit("exp", length, {}), rw, esd: 0.1 });
    const close = jointFromTwoStarts((l) => (l === 3 ? at(4, 0.08) : at(4.05, 0.07)), 3);
    expect(close.length).toBe(4.05);
    expect(close.warnings).toEqual([]);
    const apart = jointFromTwoStarts((l) => (l === 3 ? at(4, 0.06) : at(9, 0.07)), 3);
    expect(apart.length).toBe(4);
    expect(apart.warnings.at(-1)).toBe("The joint fit depends on its start: from 3 and 6 Å it ended at 4 and 9 Å (the lower Rw is kept). The local model may match the data poorly; read ξ with care.");
  });

  it("reports an undetermined length as such, with no interval", async () => {
    const { page } = withMatchingStructure();
    const out = await pdfJointXi(fakeClient().client, page);
    const exp = { ...out.joint.exp!, determined: false, esd: NaN, interval: { lo: NaN, hi: NaN }, interval95: { lo: NaN, hi: NaN } };
    const m = withJointXi(withCorrelationLength(page), { ...out, joint: { ...out.joint, exp } });
    for (const text of [reportHtml(reportInputOf(m)), reportMarkdown(reportInputOf(m))]) expect(text).toMatch(/Joint: ξ = 6\.1 Å \(not determined\) for exp\(−r\/ξ\)/);
  });
});


describe("review findings (Codex, 573868bf)", () => {
  /** The crossover page (box up/0 as the local model) with a joint fit made on it. */
  async function boxJoint(): Promise<PdfPageModel> {
    const { page } = crossoverPage();
    return withJointXi(page, await pdfJointXi(fakeClient().client, page));
  }

  it("1: a new scan, a changed free flag or hold/free makes the joint result earlier", async () => {
    const m = await boxJoint();
    expect(jointXiOf(m).current).toBe(true);
    const run = m.boxcarRun!;
    // The same box (up/0) refined to other values by a second scan.
    const s0 = run.series[0]!;
    const step0 = s0.result.steps[0]!;
    const moved = Object.fromEntries(Object.entries(step0.result.parameters).map(([k, v]) => [k, v * 1.001]));
    const rescanned = { ...run, series: [{ ...s0, result: { ...s0.result, steps: [{ ...step0, result: { ...step0.result, parameters: moved } }, ...s0.result.steps.slice(1)] } }] };
    expect(jointXiOf({ ...m, boxcarRun: rescanned }).current).toBe(false);
    // The same index, another window.
    expect(jointXiOf({ ...m, boxcarRun: { ...run, windows: [{ min: 1.6, max: 6.6, center: 4.1 }, ...run.windows.slice(1)] } }).current).toBe(false);
    // Another free set for the scan: a structural row (a shared one, the scale, is never freed in the local model, so it changes nothing).
    const pos = m.params.find((p) => p.kind === "atomX" || p.kind === "positionShift" || p.kind === "atomZ")!;
    expect(jointXiOf({ ...m, boxcarRun: { ...run, freeIds: [pos.id] } }).current).toBe(false);
    expect(jointXiOf({ ...m, boxcarRun: { ...run, freeIds: [m.params.find((p) => p.kind === "pdfScale")!.id] } }).current).toBe(true);
    // A row of the average freed or fixed.
    const held = m.params.find((p) => p.fixed && !p.expression)!;
    expect(jointXiOf(withFixed(m, [{ id: held.id, fixed: false }])).current).toBe(false);
    // free → hold.
    expect(jointXiOf(withBoxcarPlan(m, { xiJointRows: "hold" })).current).toBe(false);
    // And the report drops it.
    expect(reportInputOf(withCorrelationLength(withBoxcarPlan(m, { xiJointRows: "hold" }))).twoPhaseXi!.joint).toBeUndefined();
  });

  it("3: a finite Rw beats a non-finite one, and one start's failure does not lose the other", () => {
    const at = (length: number, rw: number): JointTwoPhaseFit => ({ ...jointFit("exp", length, {}), rw, esd: 0.1 });
    expect(jointFromTwoStarts((l) => (l === 3 ? at(4, NaN) : at(4.05, 0.05)), 3).length).toBe(4.05);
    expect(jointFromTwoStarts((l) => (l === 3 ? at(4, 0.05) : at(4.05, NaN)), 3).length).toBe(4);
    const firstThrows = jointFromTwoStarts((l) => { if (l === 3) throw new Error("engine failed"); return at(4.05, 0.05); }, 3);
    expect(firstThrows.length).toBe(4.05);
    expect(firstThrows.warnings.at(-1)).toBe("The joint fit from 3 Å failed (engine failed); the fit from 6 Å is kept.");
    const secondThrows = jointFromTwoStarts((l) => { if (l === 6) throw new Error("engine failed"); return at(4, 0.05); }, 3);
    expect(secondThrows.length).toBe(4);
    expect(secondThrows.warnings.at(-1)).toBe("The joint fit from 6 Å failed (engine failed); the fit from 3 Å is kept.");
    expect(() => jointFromTwoStarts(() => { throw new Error("engine failed"); }, 3)).toThrow("engine failed");
  });

  it("4: a project whose xiLocal and xiLocalSource are null opens and reads them as absent", async () => {
    const { page } = withMatchingStructure();
    const m = withJointXi(page, await pdfJointXi(fakeClient().client, page));
    const ws = JSON.parse(JSON.stringify(workspaceOf(m)));
    ws.boxcar.plan.xiLocal = null;
    ws.boxcar.plan.xiLocalSource = null;
    const file = validateProjectFile(JSON.parse(JSON.stringify(projectFileFor({ structures: [m.loaded], workspace: ws, title: "null" }))));
    const back = pdfPage(m.loaded, m.pattern, { restore: file.workspace as ReturnType<typeof workspaceOf> });
    expect(back.boxcarPlan.xiLocal).toBeUndefined();
    expect(back.boxcarPlan.xiLocalSource).toBeUndefined();
    expect(twoPhaseXiOf(back).source).toBe("box");
    expect(() => jointXiOf(back)).not.toThrow();
    // Consumers take null as absent too, whatever built the plan.
    const raw = { ...back, boxcarPlan: { ...back.boxcarPlan, xiLocal: null as never, xiLocalSource: null as never } };
    expect(twoPhaseXiOf(raw).source).toBe("box");
  });

  it("5: a project with a sphere result in joint.exp (or the reverse) is refused", async () => {
    const { page } = withMatchingStructure();
    const m = withJointXi(page, await pdfJointXi(fakeClient().client, page));
    const ws = JSON.parse(JSON.stringify(workspaceOf(m)));
    const swapped = { ...ws, boxcar: { ...ws.boxcar, joint: { ...ws.boxcar.joint, exp: ws.boxcar.joint.sphere, sphere: ws.boxcar.joint.exp } } };
    const file = (w: unknown) => JSON.parse(JSON.stringify(projectFileFor({ structures: [m.loaded], workspace: w as ReturnType<typeof workspaceOf>, title: "swap" })));
    expect(() => validateProjectFile(file(swapped))).toThrow(/boxcar\.joint\.exp\.form/);
    expect(() => validateProjectFile(file(ws))).not.toThrow();
  });

  it("6: a local structure left as loaded is reported as loaded, not refined", () => {
    const { page } = crossoverPage();
    const m = withCorrelationLength(withLocalStructure(page, page.loaded, "GaTa4Se8 local"));
    const r = reportInputOf(m).twoPhaseXi!;
    expect(r.localStructure).toBe("GaTa4Se8 local");
    for (const text of [reportHtml(reportInputOf(m)), reportMarkdown(reportInputOf(m))]) {
      expect(text).not.toMatch(/refined over/);
      expect(text).toMatch(/the local structure GaTa4Se8 local as loaded, its rows not refined against these data/);
    }
  });

  it("7: the CSV says when a joint length is not determined, gives no interval for it, and carries the warnings", () => {
    const base = jointFit("exp", 2.4, {});
    const undetermined = { ...base, determined: false, esd: NaN, interval: { lo: NaN, hi: NaN }, interval95: { lo: NaN, hi: NaN }, warnings: ["The data do not determine the length ξ or the amplitude a."] };
    const run = { localRows: "hold" as const, range: { min: 1.5, max: 12 }, local: { source: "structure" as const }, basis: { average: {} }, exp: undetermined, sphere: jointFit("sphere", 7, {}) };
    for (const r of [run, JSON.parse(JSON.stringify(run))]) {
      const lines = jointCsvComments(r).join("\n");
      expect(lines).toMatch(/xi 2\.4 A not determined \(no esd or interval\)/);
      expect(lines).not.toMatch(/NaN|null/);
      expect(lines).toMatch(/d 7 A \(esd 0\.2; 1-sigma 6\.8-7\.2; 95% 6\.608-7\.392\)/);
      expect(lines).toMatch(/# joint warning \(xi\): The data do not determine the length ξ or the amplitude a\./);
    }
  });

  it("8: the Markdown report shows a local structure's name and stored warnings as text, not markup", async () => {
    const { page } = withMatchingStructure();
    const named = { ...page, localStructure: { ...page.localStructure!, name: "<b>LOCAL</b> *x*" } };
    const out = await pdfJointXi(fakeClient().client, named);
    const exp = { ...out.joint.exp!, warnings: ["<img src=x> [link](y)"] };
    const m = withJointXi(withCorrelationLength(named), { ...out, joint: { ...out.joint, exp } });
    const md = reportMarkdown(reportInputOf(m));
    expect(md).not.toMatch(/<b>LOCAL<\/b>/);
    expect(md).not.toMatch(/<img src=x>/);
    expect(md).toMatch(/&lt;b&gt;LOCAL&lt;\/b&gt; \\\*x\\\*/);
    expect(md).toMatch(/&lt;img src=x&gt; \\\[link\\\]\(y\)/);
  });

  it("9: a stored undetermined result with finite interval ends is reported with no interval", async () => {
    const { page } = withMatchingStructure();
    const out = await pdfJointXi(fakeClient().client, page);
    // determined: false, but the interval ends left finite (a hand-edited or foreign file).
    const exp = { ...out.joint.exp!, determined: false };
    const m = withJointXi(withCorrelationLength(page), { ...out, joint: { ...out.joint, exp } });
    for (const text of [reportHtml(reportInputOf(m)), reportMarkdown(reportInputOf(m))]) {
      expect(text).toMatch(/Joint: ξ = 6\.1 Å \(not determined\) for exp/);
      expect(text).not.toMatch(/ξ = 6\.1 Å \(not determined\) \(5\.9/);
    }
    expect(jointCsvComments(m.jointXi!).join("\n")).toMatch(/xi 6\.1 A not determined \(no esd or interval\)/);
  });
});

describe("review re-check (Codex, 70b9723d)", () => {
  async function structureJoint(): Promise<PdfPageModel> {
    const { page } = withMatchingStructure();
    return withJointXi(withCorrelationLength(page), await pdfJointXi(fakeClient().client, page));
  }
  const fileOf = (m: PdfPageModel, ws: unknown) => JSON.parse(JSON.stringify(projectFileFor({ structures: [m.loaded], workspace: ws as ReturnType<typeof workspaceOf>, title: "t" })));
  /** Every reader of the page's joint state: the view, the two-phase reading, the report (both renderings) and the CSV. */
  const readAll = (m: PdfPageModel): void => {
    twoPhaseXiOf(m);
    const j = jointXiOf(m);
    reportHtml(reportInputOf(m));
    reportMarkdown(reportInputOf(m));
    if (j.run) jointCsvComments(j.run);
  };

  it("R1: every new optional stored field may be null: it validates as absent (or is refused), and nothing that reads it throws", async () => {
    const m = await structureJoint();
    const paths: (readonly string[])[] = [
      ["boxcar", "joint", "basis", "averageFree"], ["boxcar", "joint", "basis", "localFree"], ["boxcar", "joint", "basis", "localWindow"], ["boxcar", "joint", "basis", "local"],
      ["boxcar", "joint", "exp", "determined"], ["boxcar", "joint", "exp", "local"], ["boxcar", "joint", "exp", "esd"], ["boxcar", "joint", "exp", "amplitudeEsd"], ["boxcar", "joint", "exp", "rw"],
      ["boxcar", "joint", "exp"], ["boxcar", "joint"], ["boxcar", "plan", "xiJointRows"], ["boxcar", "plan", "xiLocal"], ["boxcar", "plan", "xiLocalSource"],
      ["localStructure", "window"], ["localStructure", "rw"], ["localStructure"],
    ];
    for (const path of paths) {
      const ws = JSON.parse(JSON.stringify(workspaceOf(m)));
      let at = ws;
      for (const k of path.slice(0, -1)) at = at[k];
      at[path.at(-1)!] = null;
      let file;
      try {
        file = validateProjectFile(fileOf(m, ws));
      } catch {
        continue; // refused cleanly
      }
      const back = withCorrelationLength(pdfPage(m.loaded, m.pattern, { restore: file.workspace as ReturnType<typeof workspaceOf> }));
      expect(() => readAll(back), path.join(".")).not.toThrow();
      if (path[2] === "basis") expect(jointXiOf(back).current, path.join(".")).toBe(false);
    }
  });

  it("R3: a stored status outside the engine's set is refused", async () => {
    const m = await structureJoint();
    const ws = JSON.parse(JSON.stringify(workspaceOf(m)));
    ws.boxcar.joint.exp.status = "<img src=x onerror=alert(1)>";
    expect(() => validateProjectFile(fileOf(m, ws))).toThrow(/boxcar\.joint\.exp\.status/);
  });

  it("R4: a reversed interval or a negative esd is refused; one reading decides determined and the interval for the page, the report and the CSV", async () => {
    const m = await structureJoint();
    for (const edit of [(x: Record<string, unknown>) => (x.interval = { lo: 9, hi: -2 }), (x: Record<string, unknown>) => (x.interval95 = { lo: 9, hi: 2 }), (x: Record<string, unknown>) => (x.esd = -0.1)]) {
      const ws = JSON.parse(JSON.stringify(workspaceOf(m)));
      edit(ws.boxcar.joint.exp);
      expect(() => validateProjectFile(fileOf(m, ws))).toThrow(/boxcar\.joint\.exp/);
    }
    // determined unset, no esd, finite ends: not determined, everywhere.
    const f = { ...m.jointXi!.exp!, determined: null as unknown as boolean, esd: null as unknown as number };
    expect(jointUncertainty(f)).toEqual({ determined: false, esd: null, interval: null, interval95: null });
    const odd = { ...m, jointXi: { ...m.jointXi!, exp: f } };
    expect(jointCsvComments(odd.jointXi).join("\n")).toMatch(/xi 6\.1 A not determined/);
    const r = reportInputOf(odd).twoPhaseXi!.joint!.exp!;
    expect(r.determined).toBe(false);
    for (const text of [reportHtml(reportInputOf(odd)), reportMarkdown(reportInputOf(odd))]) expect(text).toMatch(/Joint: ξ = 6\.1 Å \(not determined\) for exp/);
    // A determined one keeps its interval in all three.
    const e = m.jointXi!.exp!;
    expect(jointUncertainty(e)).toEqual({ determined: true, esd: 0.2, interval: e.interval, interval95: e.interval95 });
  });

  it("R5: no stored string can start a CSV record: every comment line is one physical line", async () => {
    const m = await structureJoint();
    const exp = { ...m.jointXi!.exp!, warnings: ["check\n1,2,3,4,5,6,7", "a\r\nb"] };
    const lines = jointCsvComments({ ...m.jointXi!, exp }).flatMap((l) => l.split(/\r?\n|\r/));
    expect(lines.every((l) => l.startsWith("# "))).toBe(true);
    expect(csvCommentText("name\n1,2,3")).toBe("name 1,2,3");
  });

  it("R6: free sets are compared as sets", async () => {
    const m = await structureJoint();
    const basis = m.jointXi!.basis;
    const reordered = { ...m, jointXi: { ...m.jointXi!, basis: { ...basis, averageFree: [...(basis.averageFree ?? [])].reverse(), localFree: [...(basis.localFree ?? [])].reverse() } } };
    expect((basis.averageFree ?? []).length).toBeGreaterThan(1);
    expect(jointXiOf(reordered).current).toBe(true);
  });

  it("R2: a tie, a bound, or another local structure with the same rows makes the joint result earlier", async () => {
    const m = await structureJoint();
    expect(jointXiOf(m).current).toBe(true);
    const free = m.params.find((p) => !p.fixed && !p.expression && p.kind !== "pdfScale")!;
    // Two ADP rows of one kind (the demo frees only the scale and the cell): tie the second to the first.
    const adps = m.params.filter((p) => (p.kind === "bIso" || p.kind === "uAniso") && !p.expression);
    const [tieTo, tied] = [adps[0]!, adps.find((p) => p.kind === adps[0]!.kind && p.id !== adps[0]!.id)!];
    expect(jointXiOf({ ...m, params: m.params.map((p) => (p.id === tied.id ? { ...p, expression: `= ${tieTo.id}` } : p)) }).current).toBe(false);
    // A bound.
    expect(jointXiOf({ ...m, params: m.params.map((p) => (p.id === free.id ? { ...p, min: p.value - 1 } : p)) }).current).toBe(false);
    // The same rows on another local structure (one atom's element changed).
    const ls = m.localStructure!;
    const other = { ...ls.structure, sites: ls.structure.sites.map((st, i) => (i === 0 ? { ...st, element: st.element === "Ga" ? "Al" : "Ga" } : st)) };
    expect(jointXiOf({ ...m, localStructure: { ...ls, structure: other } }).current).toBe(false);
    expect(jointBasisOf(m)!.averageModel).toBe(m.jointXi!.basis.averageModel);
    // A reopened project matches its own fingerprints: the result stays current.
    const back = pdfPage(m.loaded, m.pattern, { restore: validateProjectFile(fileOf(m, JSON.parse(JSON.stringify(workspaceOf(m))))).workspace as ReturnType<typeof workspaceOf> });
    expect(jointXiOf(back).current).toBe(true);
  });
});

describe("final pass (Codex, 4bfe2ce6)", () => {
  it("F1: an ADP-model switch, then save and reopen, keeps an unchanged joint result current", async () => {
    const { page } = withMatchingStructure();
    // The refined anisotropic model switched to isotropic: the switch seeds the structure from the refined ADPs.
    const iso = withAdpModel(page, false);
    expect(iso.params.some((p) => p.kind === "bIso")).toBe(true);
    // The average refined there (a result that describes the rows as they are).
    const result: RefinementResult = { status: "converged", parameters: Object.fromEntries(iso.params.map((p) => [p.id, p.value])), esd: {}, agreement: { rFactor: 0.1, rWeighted: 0.1 }, history: [] };
    const fitted = { ...iso, result };
    const m = withJointXi(fitted, await pdfJointXi(fakeClient().client, fitted));
    expect(jointXiOf(m).current).toBe(true);
    // Saved and reopened through the serializer, the validator and restore: the seeds are not saved, the rows are.
    const file = validateProjectFile(JSON.parse(JSON.stringify(projectFileFor({ structures: [m.loaded], workspace: workspaceOf(m), title: "adp" }))));
    const back = pdfPage(m.loaded, m.pattern, { restore: file.workspace as ReturnType<typeof workspaceOf> });
    expect(back.params.map((p) => [p.id, p.value])).toEqual(m.params.map((p) => [p.id, p.value]));
    expect(jointXiOf(back).current).toBe(true);
  });
});


describe("second review (Claude, 5f996ba2)", () => {
  /** A result that describes the rows as they are (the average refined there). */
  const refined = (m: PdfPageModel): PdfPageModel =>
    ({ ...m, result: { status: "converged", parameters: Object.fromEntries(m.params.map((p) => [p.id, p.value])), esd: {}, agreement: { rFactor: 0.1, rWeighted: 0.1 }, history: [] } });
  const jointOn = async (m: PdfPageModel): Promise<PdfPageModel> => withJointXi(m, await pdfJointXi(fakeClient().client, m));
  /** Saved and reopened through the serializer, the validator and restore. */
  const reopened = (m: PdfPageModel): PdfPageModel => {
    const file = validateProjectFile(JSON.parse(JSON.stringify(projectFileFor({ structures: [m.loaded], workspace: workspaceOf(m), title: "t" }))));
    return pdfPage(m.loaded, m.pattern, { restore: file.workspace as ReturnType<typeof workspaceOf> });
  };

  it("1: the ADP model switched away and back, then save and reopen, keeps an unchanged joint result current", async () => {
    const { page } = withMatchingStructure();
    // Anisotropic → isotropic → anisotropic: the tensor rows are built again around the refined ADPs (the seeds),
    // so a row's bounds are not the ones a reopened page builds around the loaded structure's.
    const back = refined(withAdpModel(refined(withAdpModel(page, false)), true));
    const boundsOf = (m: PdfPageModel) => m.params.filter((p) => p.kind === "uAniso").map((p) => [p.id, p.min, p.max]);
    const m = await jointOn(back);
    expect(jointXiOf(m).current).toBe(true);
    const again = reopened(m);
    expect(again.params.map((p) => [p.id, p.value, p.fixed])).toEqual(m.params.map((p) => [p.id, p.value, p.fixed]));
    expect(boundsOf(again)).not.toEqual(boundsOf(m));
    expect(jointXiOf(again).current).toBe(true);
    // The same with the tensor rows freed, which the joint fit then refines.
    const freed = await jointOn(refined(withFixed(back, back.params.filter((p) => p.kind === "uAniso").map((p) => ({ id: p.id, fixed: false })))));
    expect(jointXiOf(freed).current).toBe(true);
    expect(jointXiOf(reopened(freed)).current).toBe(true);
    // A bound set on a free row (the Agent's route) still makes the result earlier.
    const free = freed.params.find((p) => p.kind === "uAniso" && !p.fixed && !p.expression)!;
    expect(jointXiOf(withParameter(freed, free.id, { min: (free.min ?? 0) - 1 })).current).toBe(false);
  });

  it("2: the joint result is from an earlier fit whenever the last fit is cleared (a Reset of every row)", async () => {
    const { page } = withMatchingStructure();
    const m = withJointXi(withCorrelationLength(page), await pdfJointXi(fakeClient().client, page));
    expect(jointXiOf(m).current).toBe(true);
    // A Reset of some rows is an edit of those rows (#281): rows already at their start change nothing, and the fit stays.
    const some = withReset(m, m.params.filter((p) => Object.is(p.value, p.initialValue)).map((p) => p.id));
    expect([some.result, jointXiOf(some).current]).toEqual([m.result, true]);
    const reset = withReset(m);
    expect(reset.result).toBeNull();
    // One state: the two-step reading is blocked, so the joint row is not current and the report leaves it out.
    expect(twoPhaseXiOf(reset).blocked).toMatch(/Refine the average model/);
    expect(jointXiOf(reset).current).toBe(false);
    expect(reportInputOf(reset).twoPhaseXi!.joint).toBeUndefined();
    for (const text of [reportHtml(reportInputOf(reset)), reportMarkdown(reportInputOf(reset))]) expect(text).not.toMatch(/Joint: /);
    // The same fit back on the same rows: the result describes the page again.
    expect(jointXiOf({ ...reset, result: m.result }).current).toBe(true);
  });

  it("3: the box width does not make a joint result earlier when the local structure is as loaded (the request reads no box)", async () => {
    const { page } = withMatchingStructure();
    // As loaded: no box it was refined over.
    const { window: _fitted, ...asLoaded } = page.localStructure!;
    const loaded: PdfPageModel = { ...page, localStructure: asLoaded };
    const m = withJointXi(loaded, await pdfJointXi(fakeClient().client, loaded));
    expect(jointXiOf(m).current).toBe(true);
    const wider = withBoxcarPlan(m, { width: m.boxcarPlan.width + 1 });
    expect(localStructureWindow(wider)).not.toEqual(localStructureWindow(m));
    expect(jointXiOf(wider).current).toBe(true);
    expect(m.jointXi!.basis.localWindow).toBeUndefined();
    expect(jointXiOf(reopened(wider)).current).toBe(true);
    // Refined over a box, the box is part of what the local model is: another box's fit is another model.
    const fitted = withJointXi(page, await pdfJointXi(fakeClient().client, page));
    expect(fitted.jointXi!.basis.localWindow).toEqual(LOCAL_BOX);
    expect(jointXiOf({ ...fitted, localStructure: { ...fitted.localStructure!, window: { min: LOCAL_BOX.min, max: LOCAL_BOX.max + 1 } } }).current).toBe(false);
    // A stored result with the window nulled or missing, on a page whose local structure has one, is from before.
    const { localWindow: _w, ...noWindow } = fitted.jointXi!.basis;
    expect(jointXiOf({ ...fitted, jointXi: { ...fitted.jointXi!, basis: noWindow } }).current).toBe(false);
  });

  it("4: the report says which form gave each joint warning, as the page and the CSV do", async () => {
    const { page } = withMatchingStructure();
    const out = await pdfJointXi(fakeClient().client, page);
    const both = "No Qmax is known for these data.";
    const exp = { ...out.joint.exp!, warnings: ["a = 15.0, above 1.5. Read ξ with care.", both] };
    const sphere = { ...out.joint.sphere!, warnings: ["a = 4.26, above 1.5. Read ξ with care.", both] };
    const m = withJointXi(withCorrelationLength(page), { ...out, joint: { ...out.joint, exp, sphere } });
    expect(reportInputOf(m).twoPhaseXi!.joint!.warnings).toEqual(["ξ: a = 15.0, above 1.5. Read ξ with care.", both, "d: a = 4.26, above 1.5. Read ξ with care."]);
    for (const text of [reportHtml(reportInputOf(m)), reportMarkdown(reportInputOf(m))]) {
      expect(text).toMatch(/ξ: a = 15\.0, above 1\.5\. Read ξ with care\. No Qmax is known for these data\. d: a = 4\.26, above 1\.5/);
      expect(text.match(/No Qmax is known/g)).toHaveLength(1);
    }
  });

  it("5: the Markdown report folds line breaks in a stored warning or name, so the note stays one paragraph", async () => {
    const { page } = withMatchingStructure();
    const named = { ...page, localStructure: { ...page.localStructure!, name: "LOCAL\n\n# heading" } };
    const out = await pdfJointXi(fakeClient().client, named);
    const exp = { ...out.joint.exp!, warnings: ["first line\r\n\r\nsecond line\u2028third"] };
    const m = withJointXi(withCorrelationLength(named), { ...out, joint: { ...out.joint, exp } });
    const md = reportMarkdown(reportInputOf(m));
    expect(md).toMatch(/ξ: first line second line third/);
    expect(md).toMatch(/LOCAL \\# heading/);
    // The section: its heading, the two lines, the forms' caution and one note, each its own paragraph and the note one emphasis.
    const section = md.slice(md.indexOf("**Correlation length of the local structure**")).split("\n\n").slice(0, 5);
    expect(section[1]).toMatch(/^Two-step: /);
    expect(section[2]).toMatch(/^Joint: /);
    expect(section[3]).toMatch(/^\*ξ assumes a crossover form[^\n]*\*$/);
    expect(section[4]).toMatch(/^\*[^\n]*third[^\n]*\*$/);
  });
});

describe("the user's decisions for the page (2026-12-12)", () => {
  const fileOf = (m: PdfPageModel) => JSON.parse(JSON.stringify(projectFileFor({ structures: [m.loaded], workspace: workspaceOf(m), title: "t" })));
  const reopened = (m: PdfPageModel): PdfPageModel =>
    pdfPage(m.loaded, m.pattern, { restore: validateProjectFile(fileOf(m)).workspace as ReturnType<typeof workspaceOf> });

  it("a: the local-structure choice is a field of its own, and xiLocal keeps the shape earlier builds read", () => {
    const { page } = crossoverPage();
    // A box picked, then a local structure loaded: the box stays in xiLocal, the choice is xiLocalSource.
    const picked = withCorrelationLength(page, { local: { direction: "up", window: 1 } });
    expect(picked.boxcarPlan).toMatchObject({ xiLocal: { direction: "up", window: 1 }, xiLocalSource: "box" });
    const m = withLocalStructure(picked, page.loaded, "GaTa4Se8 local");
    const plan = fileOf(m).workspace.boxcar.plan;
    expect(plan.xiLocal).toEqual({ direction: "up", window: 1 });
    expect(plan.xiLocalSource).toBe("structure");
    expect(twoPhaseXiOf(m).source).toBe("structure");
    // Reopened here, the choice is the structure; a build that ignores xiLocalSource reads the box.
    expect(twoPhaseXiOf(reopened(m)).source).toBe("structure");
    const { xiLocalSource: _ignored, ...asEarlierBuildsReadIt } = reopened(m).boxcarPlan;
    const earlier = twoPhaseXiOf({ ...reopened(m), boxcarPlan: asEarlierBuildsReadIt });
    expect(earlier.source).toBe("box");
    expect(earlier.local).toMatchObject({ direction: "up", window: 1 });
    // With no box picked before, xiLocal is simply absent.
    expect("xiLocal" in fileOf(withLocalStructure(page, page.loaded, "local")).workspace.boxcar.plan).toBe(false);
    // Picking a box again says so; the structure stays loaded.
    const again = withCorrelationLength(m, { local: { direction: "up", window: 0 } });
    expect(again.boxcarPlan).toMatchObject({ xiLocal: { direction: "up", window: 0 }, xiLocalSource: "box" });
    expect(twoPhaseXiOf(again).source).toBe("box");
    // The structure's shape in xiLocal itself (earlier commits of this branch) is refused, as released builds refuse it.
    const old = fileOf(m);
    old.workspace.boxcar.plan.xiLocal = { source: "structure" };
    expect(() => validateProjectFile(old)).toThrow(/xiLocal\.direction/);
    const bad = fileOf(m);
    bad.workspace.boxcar.plan.xiLocalSource = "cif";
    expect(() => validateProjectFile(bad)).toThrow(/xiLocalSource/);
  });

  it("b: the joint fit's local rows are free unless the plan says hold, also for a file that does not say", () => {
    const { page } = withMatchingStructure();
    expect(page.boxcarPlan.xiJointRows).toBeUndefined();
    expect(jointXiOf(page).localRows).toBe("free");
    expect(jointXiOf(reopened(page)).localRows).toBe("free");
    expect(jointXiOf(reopened(withBoxcarPlan(page, { xiJointRows: "hold" }))).localRows).toBe("hold");
  });

  it("c: the report carries the caution and Δχ² between the forms, for the two-step fits and the joint ones it shows", async () => {
    const { page } = withMatchingStructure();
    const out = await pdfJointXi(fakeClient().client, page);
    // Known Rw: exp 0.05, spheres 0.06, on 100 points counted as 40.
    const sphere = { ...out.joint.sphere!, rw: 0.06 };
    const m = withJointXi(withCorrelationLength(page), { ...out, joint: { ...out.joint, sphere } });
    const r = reportInputOf(m).twoPhaseXi!;
    const e = twoPhaseXiOf(m).estimate!;
    // By hand: (Rw_s² − Rw_e²)/min² × (N − free) × N_ind/N.
    const freeJoint = Object.keys(out.joint.exp!.average).length + 2;
    expect(r.forms!.joint).toBeCloseTo(((0.06 ** 2 - 0.05 ** 2) / 0.05 ** 2) * (100 - freeJoint) * 0.4, 9);
    const [re, rs] = [e.fits!.exp.rw, e.fits!.sphere.rw];
    expect(r.forms!.twoStep).toBeCloseTo(((rs ** 2 - re ** 2) / Math.min(re, rs) ** 2) * (e.points - 3) * (e.independent / e.points), 9);
    expect(r.forms!.note).toMatch(/^ξ assumes a crossover form; it is not a domain or twin size\. Δχ² between the forms fitted, sphere − exp, on about \d+ independent points: two-step [+−]\d+\.\d, joint \+\d+\.\d\./);
    for (const text of [reportHtml(reportInputOf(m)), reportMarkdown(reportInputOf(m))]) {
      expect(text).toContain("ξ assumes a crossover form; it is not a domain or twin size.");
      expect(text).toMatch(/sphere − exp, on about \d+ independent points: two-step [+−]\d+\.\d, joint \+\d+\.\d\. Positive: exp\(−r\/ξ\) fits better/);
    }
    // The joint row dropped (a row moved): the caution stays with the two-step ξ, without the joint Δχ².
    const scale = m.params.find((p) => p.kind === "pdfScale")!;
    const moved = reportInputOf(withParameter(m, scale.id, { value: scale.value * 1.0001 })).twoPhaseXi!;
    if (moved.exp) {
      expect(moved.forms!.joint).toBeNull();
      expect(moved.forms!.note).not.toMatch(/joint/);
      expect(moved.forms!.note).toContain("ξ assumes a crossover form; it is not a domain or twin size.");
    }
    // No ξ, no caution.
    expect(reportInputOf({ ...m, result: null }).twoPhaseXi!.forms).toBeUndefined();
  });
});
