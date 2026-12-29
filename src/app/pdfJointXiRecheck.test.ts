/**
 * The two-phase ξ's local structure and joint fit on the PDF page, continued
 * from pdfJointXi.test.ts: what the later reviews and the user's decisions
 * settled. A file of its own, so that the two run side by side in CI.
 */
import { describe, expect, it } from "vitest";
import {
  jointXiOf, localStructureWindow, pdfJointXi, reportInputOf, twoPhaseXiOf, withBoxcarPlan, withCorrelationLength, withJointXi,
  withAdpModel, withFixed, withReset, withLocalStructure, withParameter, workspaceOf, pdfPage, type PdfPageModel,
} from "@/app/pdfPage";
import { crossoverPage, LOCAL_BOX } from "@/testSupport/twoPhaseXiPage";
import type { RefinementResult } from "@/core/refinement/types";
import { projectFileFor } from "@/app/projectIo";
import { validateProjectFile } from "@/core/project/validate";
import { reportHtml } from "@/core/export/report";
import { reportMarkdown } from "@/core/export/reportMarkdown";
import { csvCommentText, jointCsvComments, jointBasisOf } from "@/app/pdfPage";
import { jointUncertainty } from "@/core/workflow/pdfTwoPhaseJointReading";
import { fakeClient, withMatchingStructure } from "@/testSupport/jointXiPage";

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
    expect(withReset(m)).toBe(m);
    const movedStart = m.params.map((p) => p.kind === "pdfScale" ? { ...p, initialValue: p.value + 1 } : p);
    const reset = withReset({ ...m, params: movedStart });
    expect(reset.result).toBeNull();
    // One state: the two-step reading is blocked, so the joint row is not current and the report leaves it out.
    expect(twoPhaseXiOf(reset).blocked).toMatch(/Refine the average model/);
    expect(jointXiOf(reset).current).toBe(false);
    expect(reportInputOf(reset).twoPhaseXi!.joint).toBeUndefined();
    for (const text of [reportHtml(reportInputOf(reset)), reportMarkdown(reportInputOf(reset))]) expect(text).not.toMatch(/Joint: /);
    // The same fit back on the same rows: the result describes the page again.
    expect(jointXiOf({ ...reset, params: m.params, result: m.result }).current).toBe(true);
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
