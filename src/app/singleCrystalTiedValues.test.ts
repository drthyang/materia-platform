/**
 * The single-crystal page's tied rows: a row held to another takes its value at
 * once, on an edit, a reset, a new tie and a project opened, as on the powder
 * page (powderTiedValues.test.ts). The fit, the plot and the structure had the
 * tie's value; the row kept its own until the next fit, so a tie released after
 * an edit put the old number into the structure.
 *
 * Invented P1 crystal of four atoms.
 */
import { describe, expect, it, vi } from "vitest";
import { resetPlan } from "@/agent/pages/plans";
import type { StructureModel } from "@/core/crystal/types";
import type { SingleCrystalDataset } from "@/core/diffraction/types";
import type { RefinementParameter } from "@/core/refinement/types";
import { parseSymmetryOperation } from "@/core/crystal/symmetry";
import { mulberry32 } from "@/core/refinement/multiStart";
import { ComputeClient } from "@/workers/computeClient";
import { singleCrystalCifText, withEsds } from "@/app/reportInputs";
import { parseProject, serializeProject } from "@/core/project/io";
import { NEW_MODULATED, projectFileFor } from "@/app/projectIo";
import { esdsWithTies } from "@/core/refinement/constraints";
import { executor, fakeHost, singleCrystalPort } from "@/testSupport/agentHeadless";
import {
  pageView, reportInputOf, singleCrystalFit, singleCrystalPage, withAdpModel, withExtinctionModel, withFit, withFixed, withHand, withParameter, withParameterTies, withRadiation, withReset, withRiding, workspaceOf,
  type SingleCrystalPageModel,
} from "@/app/singleCrystalPage";

const T = 60_000;
const site = (label: string, element: string, position: [number, number, number], occupancy: number, bIso: number): StructureModel["sites"][number] => ({ label, element, position, occupancy, adp: { kind: "isotropic", bIso } });
const structure: StructureModel = {
  id: "s", name: "s", cell: { a: 5, b: 6.3, c: 7.1, alpha: 90, beta: 90, gamma: 90 },
  spaceGroup: { hermannMauguin: "P 1", operations: [parseSymmetryOperation("x,y,z")] },
  sites: [site("Mn1", "Mn", [0.1, 0.2, 0.3], 1, 0.5), site("O1", "O", [0.31, 0.62, 0.4], 1, 0.8), site("O2", "O", [0.7, 0.15, 0.85], 0.6, 0.7), site("O3", "O", [0.55, 0.4, 0.1], 0.4, 0.7)],
};
const blank: SingleCrystalDataset = {
  id: "d", name: "d", radiation: { kind: "neutron", wavelength: 1.1 },
  reflections: Array.from({ length: 7 * 9 * 9 }, (_, i) => [Math.floor(i / 81) - 3, (Math.floor(i / 9) % 9) - 4, (i % 9) - 4] as const).filter(([h, k, l]) => (h || k || l) && Math.hypot(h / 5, k / 6.3, l / 7.1) < 0.7).map(([h, k, l]) => ({ h, k, l, iObs: 1, sigma: 1 })),
};
/** The model's own intensities at a scale of 4, with noise of σ. */
const intensities = (of: StructureModel): SingleCrystalDataset => {
  const m = singleCrystalPage(of, blank);
  const rows = pageView({ ...m, params: m.params.map((p) => (p.kind === "scale" ? { ...p, value: 4 } : p)) }).obsCalc;
  const random = mulberry32(3);
  const noise = (): number => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  return { ...blank, reflections: rows.map((r) => { const sigma = 0.02 * r.iCalc + 1; return { h: r.h, k: r.k, l: r.l, iObs: r.iCalc + sigma * noise(), sigma }; }) };
};
const dataset = intensities(structure);
const loaded = (): SingleCrystalPageModel => withParameter(singleCrystalPage(structure, dataset), "scale", { value: 4 });
const row = (m: SingleCrystalPageModel, id: string): RefinementParameter => m.params.find((p) => p.id === id)!;
/** The atom in the structure the page shows, exports and gives the Agent. */
const atom = (m: SingleCrystalPageModel, label: string): StructureModel["sites"][number] => pageView(m).refinedStructure.sites.find((s) => s.label === label)!;
const bOf = (m: SingleCrystalPageModel, label: string): number => { const { adp } = atom(m, label); return adp.kind === "isotropic" ? adp.bIso : NaN; };
const tiedB = (m = loaded()): SingleCrystalPageModel => withParameterTies(m, { equal: ["B_Mn1", "B_O1"] });
const reopened = (m: SingleCrystalPageModel): SingleCrystalPageModel => singleCrystalPage(structure, dataset, { restore: JSON.parse(JSON.stringify(workspaceOf(m, { modulated: { kText: ["0", "0", "0"], ionState: {}, moment: 1, seed: 1, restarts: 1 } }))) as ReturnType<typeof workspaceOf> });
const free = (m: SingleCrystalPageModel, ...ids: string[]): SingleCrystalPageModel => withFixed(m, m.params.map((p) => ({ id: p.id, fixed: !ids.includes(p.id) })));
const client = new ComputeClient();
const fitted = async (m: SingleCrystalPageModel): Promise<SingleCrystalPageModel> => withFit(m, await singleCrystalFit(client, m));

describe("a tied row follows at once", () => {
  it("uses the full name for an equal ADP and a complementary occupancy", () => {
    const model = { ...structure, sites: structure.sites.map((s, i) => ({ ...s, label: ["Fe", "Fe+2", "O1*", "O1'"][i]! })) };
    const tied = withParameterTies(singleCrystalPage(model, dataset), { equal: ["B_Fe+2", "B_O1*"], complement: ["occ_O1*", "occ_O1'"] });
    const edited = withParameter(withParameter(tied, "B_Fe+2", { value: 1.25 }), "occ_O1*", { value: 0.75 });
    expect(bOf(edited, "O1*")).toBe(1.25);
    expect(atom(edited, "O1'").occupancy).toBe(0.25);
    const workspace = workspaceOf(edited, { modulated: NEW_MODULATED });
    const file = parseProject(serializeProject(projectFileFor({ structures: [model], workspace, title: "ties" })));
    if (file.workspace.technique !== "singleCrystal") throw new Error("technique");
    expect(singleCrystalPage(file.structures[0]!, file.workspace.dataset, { restore: file.workspace }).params).toEqual(edited.params);
  });

  it.each(["Fe", "Mn"])("reads an older unquoted B_Fe+2 with %s present", (first) => {
    const model = { ...structure, sites: structure.sites.map((s, i) => ({ ...s, label: [first, "Fe+2", "O1", "O2"][i]! })) };
    const tied = withParameterTies(singleCrystalPage(model, dataset), { equal: ["B_Fe+2", "B_O1"] });
    const saved = workspaceOf(tied, { modulated: NEW_MODULATED });
    const parameters = saved.refinement.parameters.map((p) => p.id === "B_O1" ? { ...p, expression: "= B_Fe+2" } : p);
    const restore = { ...saved, refinement: { ...saved.refinement, parameters } };
    const follower = row(singleCrystalPage(model, dataset, { restore }), "B_O1");
    expect([follower.expression, follower.fixed, follower.value]).toEqual(first === "Fe" ? ["= B_Fe+2", true, 2.5] : [undefined, true, 0.8]);
  });

  it("an edit of the leader: the row, and the structure when the tie is released", () => {
    const edited = withParameter(tiedB(), "B_Mn1", { value: 2.5 });
    expect(row(edited, "B_O1")).toMatchObject({ value: 2.5, expression: "= B_Mn1", fixed: true });
    const released = withParameterTies(edited, { release: ["B_O1"] });
    expect(row(released, "B_O1")).toMatchObject({ value: 2.5, fixed: true });
    expect(row(released, "B_O1").expression).toBeUndefined();
    expect(pageView(released).refinedStructure).toEqual(pageView(edited).refinedStructure);
    expect(pageView(released).obsCalc).toEqual(pageView(edited).obsCalc);
  });

  it("a disorder's second occupancy at one minus the first", () => {
    const m = withParameter(withParameterTies(loaded(), { complement: ["occ_O2", "occ_O3"] }), "occ_O2", { value: 0.75 });
    expect(row(m, "occ_O3").value).toBe(0.25);
    const released = withParameterTies(m, { release: ["occ_O3"] });
    expect([atom(released, "O2").occupancy, atom(released, "O3").occupancy]).toEqual([0.75, 0.25]);
  });

  it("a reset of all, of the leader alone, and of the tied row alone", () => {
    const edited = withParameter(tiedB(), "B_Mn1", { value: 2.5 });
    for (const m of [withReset(edited), withReset(edited, ["B_Mn1"])]) expect([row(m, "B_Mn1").value, row(m, "B_O1").value]).toEqual([0.5, 0.5]);
    expect(row(withReset(edited, ["B_O1"]), "B_O1").value).toBe(2.5);
  });

  it("a new tie brings along what followed the row it ties", () => {
    const m = withParameterTies(withParameterTies(loaded(), { equal: ["B_O1", "B_O2"] }), { equal: ["B_Mn1", "B_O1"] });
    expect(["B_Mn1", "B_O1", "B_O2"].map((id) => row(m, id).value)).toEqual([0.5, 0.5, 0.5]);
    expect(["Mn1", "O1", "O2"].map((label) => bOf(m, label))).toEqual([0.5, 0.5, 0.5]);
  });

  it("the scale restarted for another wavelength, and an extinction started again, take what follows them", () => {
    const follows = (m: SingleCrystalPageModel, id: string, leader: string): SingleCrystalPageModel => ({ ...m, params: m.params.map((p) => (p.id === id ? { ...p, value: row(m, leader).value, fixed: true, expression: `= ${leader}` } : p)) });
    const s = withRadiation(follows(withParameter(loaded(), "scale", { value: 9 }), "extinction", "scale"), { wavelength: 1.4 });
    expect(row(s, "scale").value).not.toBe(9);
    expect(row(s, "extinction").value).toBe(row(s, "scale").value);
    const e = withExtinctionModel(follows(withParameter(loaded(), "extinction", { value: 0.7 }), "B_O1", "extinction"), "bc-2-gaussian");
    expect([row(e, "extinction").value, row(e, "B_O1").value]).toEqual([0, 0]);
  });

  it("the inverted model and back keeps the rows on their ties", () => {
    const there = withHand(withParameter(tiedB(), "B_Mn1", { value: 2.5 })).model;
    expect(row(there, "B_O1").value).toBe(2.5);
    expect(row(withHand(there).model, "B_O1").value).toBe(2.5);
  });

  it("a row whose tie cannot be worked out keeps its number, and the others follow", () => {
    const m = tiedB();
    const bad: SingleCrystalPageModel = { ...m, params: m.params.map((p) => (p.id === "B_O2" ? { ...p, value: 0.9, fixed: true, expression: "= nobody" } : p)) };
    const edited = withParameter(bad, "B_Mn1", { value: 2.5 });
    expect([row(edited, "B_O1").value, row(edited, "B_O2").value]).toEqual([2.5, 0.9]);
  });
});

describe("a project saved with a row left behind", () => {
  const old = (): SingleCrystalPageModel => { const m = withParameter(tiedB(), "B_Mn1", { value: 2.5 }); return { ...m, params: m.params.map((p) => (p.id === "B_O1" ? { ...p, value: 0.5 } : p)) }; };

  it("opens with it at its tie's value; nothing else moves, the structure and the plot included", () => {
    const [before, back] = [old(), reopened(old())];
    expect(row(back, "B_O1")).toMatchObject({ value: 2.5, initialValue: 0.8, expression: "= B_Mn1", fixed: true });
    for (const p of before.params) if (p.id !== "B_O1") expect(row(back, p.id)).toEqual(p);
    expect(pageView(back).refinedStructure).toEqual(pageView(before).refinedStructure);
    expect(pageView(back).obsCalc).toEqual(pageView(before).obsCalc);
    expect(pageView(back).comparison.agreement).toEqual(pageView(before).comparison.agreement);
  });

  it("and what brought the old number back no longer does: a release, then anisotropic ADPs", () => {
    const released = withParameterTies(reopened(old()), { release: ["B_O1"] });
    expect(bOf(released, "O1")).toBe(2.5);
    const { adp } = pageView(withAdpModel(released, true)).fitStructure.sites[1]!;
    expect(adp.kind === "anisotropic" ? adp.uAniso[0] : NaN).toBeCloseTo(2.5 / (8 * Math.PI ** 2), 12);
  });
});

describe("the esd beside a tied row", () => {
  it("is its leader's times the tie's factor, in the panel, the report, the CIF and for the Agent; the row's own from before the tie is gone", async () => {
    const both = await fitted(free(loaded(), "scale", "B_Mn1", "B_O1", "occ_O2"));
    const before = both.result!.esd;
    expect(before.B_O1).toBeGreaterThan(0);
    expect(before.B_O1).not.toBeCloseTo(before.B_Mn1!, 6);
    const tied = withParameterTies(both, { equal: ["B_Mn1", "B_O1"], complement: ["occ_O2", "occ_O3"] });
    expect(tied.result).toBeNull();
    const m = await fitted(tied);
    const esd = m.result!.esd;
    expect(esd.B_O1).toBeUndefined();
    expect(esd.B_Mn1).toBeGreaterThan(0);
    const at = (delta: number) => reopened({ ...m, params: m.params.map((p) => p.id === "B_O1" ? { ...p, value: p.value + delta } : p) });
    expect(at(Number.EPSILON).result).not.toBeNull();
    expect(at(0.01).result).toBeNull();
    const shown = esdsWithTies(m.params, m.result);
    expect([shown.B_O1, shown.occ_O3]).toEqual([esd.B_Mn1, esd.occ_O2]);
    expect(withEsds(m.params, m.result).find((p) => p.id === "B_O1")!.esd).toBe(esd.B_Mn1);
    const cif = singleCrystalCifText({ structure: pageView(m).refinedStructure, params: m.params, result: m.result, bindings: pageView(m).bindings, refinement: {} });
    const u = (label: string): string => cif.split("\n").find((line) => line.trim().startsWith(`${label} `))!.trim().split(/\s+/).pop()!;
    expect(u("Mn1")).toMatch(/^0\.\d+\(\d+\)$/);
    expect(u("O1")).toBe(u("Mn1"));
    expect(JSON.stringify(reportInputOf(m))).not.toContain("NaN");
    // Released, it has the leader's value and no esd of its own: not the one from before the tie.
    const released = withParameterTies(m, { release: ["B_O1"] });
    expect(released.result).toBeNull();
    expect(row(released, "B_O1").value).toBe(row(m, "B_Mn1").value);
    expect(esdsWithTies(released.params, released.result).B_O1).toBeUndefined();
    expect(row(released, "B_O1").esd).toBeUndefined();
  }, T);

  it("a saved tie that moves a fitted row clears the fit on opening", async () => {
    const both = await fitted(free(loaded(), "scale", "B_Mn1", "B_O1"));
    const saved: SingleCrystalPageModel = { ...both, params: both.params.map((p) => (p.id === "B_O1" ? { ...p, fixed: true, expression: "= B_Mn1", group: row(tiedB(), "B_O1").group! } : p)) };
    const back = reopened(saved);
    expect(row(back, "B_O1").value).toBe(row(both, "B_Mn1").value);
    expect(back.result).toBeNull();
    expect(esdsWithTies(back.params, back.result).B_O1).toBeUndefined();
    expect(reopened(both).result).toEqual(both.result);
  }, T);

  it("one stored on the row is the leader's while tied, and none after a release, in a project opened too", () => {
    const m = loaded();
    const stored = { ...m, params: m.params.map((p) => (p.id === "B_Mn1" ? { ...p, esd: 0.12 } : p.id === "B_O1" ? { ...p, esd: 0.08 } : p)) };
    const tied = withParameterTies(stored, { equal: ["B_Mn1", "B_O1"] });
    expect(row(tied, "B_O1").esd).toBe(0.12);
    const back = reopened({ ...tied, params: tied.params.map((p) => (p.id === "B_O1" ? { ...p, esd: 0.08 } : p)) });
    expect(row(back, "B_O1").esd).toBe(row(back, "B_Mn1").esd);
    for (const x of [tied, back]) {
      const released = withParameterTies(x, { release: ["B_O1"] });
      expect([row(released, "B_O1").esd, row(released, "B_Mn1").esd]).toEqual([undefined, row(x, "B_Mn1").esd]);
    }
  });

  it("the Agent's reset of a tied row alone changes nothing and says why; with its leader, it says that it follows", async () => {
    vi.setConfig({ testTimeout: T });
    const m = await fitted(withParameterTies(withFixed(loaded(), [{ id: "B_Mn1", fixed: false }]), { equal: ["B_Mn1", "B_O1"] }));
    const reset = vi.fn();
    const plan = (parameters?: string[]) => resetPlan({ ...(parameters ? { parameters } : {}) }, { parameters: m.params, result: m.result } as never, { reset } as never) as { noOp?: string; preview?: string };
    expect(plan(["B_O1"])).toEqual({ noOp: "B_O1 is tied (= B_Mn1) and has the value its tie gives: reset what it follows, or release the tie first. Nothing is changed, and the last fit stays" });
    expect(plan(["B_*"]).preview).toMatch(/^Reset B_Mn1.* to the starting value; B_O1 is tied \(= B_Mn1\) and follows$/);
    expect(plan(["B_Mn1"]).preview).toBe("Reset B_Mn1 to the starting value");
    expect(plan().preview).toBe("Reset every parameter to its starting value");
    expect(plan(["occ_O2"])).toEqual({ noOp: "occ_O2 is at its starting value already. Nothing is changed, and the last fit stays" });
    expect(reset).not.toHaveBeenCalled();
    // Without a fit none is named; a tie of the model's own cannot be released, so that is not offered.
    const say = (parameters: string[], rows: readonly RefinementParameter[]) => (resetPlan({ parameters }, { parameters: rows, result: null } as never, { reset } as never) as { noOp?: string }).noOp;
    expect(say(["B_O1"], m.params)).toBe("B_O1 is tied (= B_Mn1) and has the value its tie gives: reset what it follows, or release the tie first. Nothing is changed");
    const site = m.params.map((p) => (p.id === "occ_O3" ? { ...p, fixed: true, expression: "= 1 - occ_O2" } : p));
    expect(say(["occ_O3"], site)).toBe("occ_O3 is tied (= 1 - occ_O2) and has the value its tie gives: reset what it follows. Nothing is changed");
    expect(say(["occ_O3", "B_O1"], site)).toBe("B_O1 is tied (= B_Mn1), occ_O3 is tied (= 1 - occ_O2) and have the values their ties give: reset what they follow, or release B_O1 first. Nothing is changed");
    // The page's own function agrees.
    expect(withReset(m, ["B_O1"])).toBe(m);
  });

  it("a reset drops it with the value", () => {
    const m = tiedB();
    const withRowEsds: SingleCrystalPageModel = { ...m, params: m.params.map((p) => (p.id === "B_Mn1" || p.id === "B_O1" ? { ...p, value: 1.1, esd: 0.05 } : p)) };
    const reset = withReset(withRowEsds, ["B_Mn1"]);
    expect([row(reset, "B_Mn1").esd, row(reset, "B_O1").esd]).toEqual([undefined, undefined]);
  });
});

describe("Refine structure frees the positions and the ADPs and no other row", () => {
  it("held occupancies, scale and extinction and a tied B stay as set: in the counts, the report, a saved project and the next Refine", async () => {
    const held = { occ_O2: 0.9, occ_O3: 0.8, scale: 4, extinction: 0 };
    // The tied row marked free, as an earlier version saved it.
    const freeTie: SingleCrystalPageModel = { ...tiedB(), params: tiedB().params.map((p) => (p.id === "B_O1" ? { ...p, fixed: false } : p)) };
    const set = withFixed(Object.entries(held).reduce((m, [id, value]) => withParameter(m, id, { value }), freeTie), Object.keys(held).map((id) => ({ id, fixed: true })));
    const m = withFit(set, await singleCrystalFit(client, set, true));
    // By hand: 4 atoms × 3 coordinates and 4 B less the tied one refine, 15 rows.
    const { rows, agreement } = pageView(m).comparison;
    const chi2 = rows.reduce((sum, r) => sum + ((r.foSq - r.fcSq) / r.sigma) ** 2, 0);
    expect(Object.keys(m.result!.esd)).toHaveLength(15);
    expect(agreement.goof).toBeCloseTo(Math.sqrt(chi2 / (rows.length - 15)), 8);
    expect(m.params.filter((p) => !p.fixed)).toHaveLength(15);
    expect(JSON.stringify(reportInputOf(m))).toContain("with 15 free parameters over");
    for (const after of [m, reopened(m), await fitted(m)]) {
      for (const [id, value] of Object.entries(held)) expect(row(after, id)).toMatchObject({ value, fixed: true });
      expect(row(after, "B_O1")).toMatchObject({ value: row(after, "B_Mn1").value, fixed: true, expression: "= B_Mn1" });
    }
  }, T);

  it("riding groups share the tied U's esd in the report and rotate only when freed", async () => {
    const h = (label: string, position: [number, number, number]) => site(label, "H", position, 1, 1.5);
    const alcohol: StructureModel = { ...structure, cell: { ...structure.cell, a: 10, b: 10 }, sites: [site("C1", "C", [0.25, 0.4, 0.4], 1, 1), site("C2", "C", [0.4, 0.4, 0.4], 1, 1), site("O1", "O", [0.45, 0.534, 0.4], 1, 1), h("H1", [0.215, 0.494, 0.4]), h("H2", [0.215, 0.353, 0.481]), h("H3", [0.215, 0.353, 0.319]), h("H4", [0.51, 0.55, 0.47])] };
    const riding = withRiding(singleCrystalPage(alcohol, intensities(alcohol)), true, { sharedU: [["methyl"], ["hydroxyl"]] }).model;
    const hydrogenText = (model: SingleCrystalPageModel) => reportInputOf(model).data.find((r) => r.label === "Hydrogens")!.value;
    expect(row(riding, "B_shared_1").fixed).toBe(true);
    expect(hydrogenText(riding)).toContain("one shared U_iso (B_shared_1)");
    expect(hydrogenText(riding)).not.toContain("refined");
    const m = withParameterTies(withParameter(riding, "scale", { value: 4 }), { equal: ["B_shared_1", "B_shared_2"] });
    const held = withFit(m, await singleCrystalFit(client, m, true));
    const text = hydrogenText(held);
    expect(row(held, "B_shared_1").fixed).toBe(false);
    expect(text).toContain("one shared U_iso (B_shared_1)");
    expect(text).not.toContain("refined");
    expect(text).toContain("methyl hydrogens rotating about the parent's bond (AFIX 137)");
    expect(text).toContain("hydroxyl hydrogens rotating about the parent's bond (AFIX 147)");
    const uOf = (key: number): string => new RegExp(`B_shared_${key}: U_iso (\\S+)`).exec(text)![1]!;
    expect(uOf(1)).toMatch(/\(\d+\)$/);
    expect(uOf(2)).toBe(uOf(1));

    for (const id of ["rot_C1", "rot_O1"]) {
      expect(row(held, id)).toMatchObject({ fixed: true, value: row(m, id).value });
      expect(held.result!.esd[id]).toBeUndefined();
    }
    const turning = withFixed(m, [{ id: "rot_C1", fixed: false }, { id: "rot_O1", fixed: false }]);
    const fit = withFit(turning, await singleCrystalFit(client, turning, true));
    expect(hydrogenText(fit)).not.toContain("refined");
    for (const id of ["rot_C1", "rot_O1"]) {
      expect(row(fit, id).fixed).toBe(false);
      expect(row(fit, id).value).not.toBeCloseTo(row(m, id).value, 5);
      expect(fit.result!.esd[id]).toBeGreaterThan(0);
    }
  }, T);

  it("a tied batch scale stays held", async () => {
    const batches = singleCrystalPage(structure, { ...dataset, reflections: dataset.reflections.map((r, i) => ({ ...r, batch: 1 + (i % 3) })) });
    const m = { ...batches, params: batches.params.map((p) => (p.id === "bscale_3" ? { ...p, fixed: true, expression: "= bscale_2" } : p)) };
    expect(row(withFit(m, await singleCrystalFit(client, m, true)), "bscale_3")).toMatchObject({ value: 1, fixed: true, expression: "= bscale_2" });
  }, T);
});

describe("the Agent on this page", () => {
  it("get_state and structure_table give the tie's value, its esd after refining, and no esd after release", async () => {
    const { port } = singleCrystalPort(structure, dataset);
    const { ex } = executor(fakeHost(port).host, "auto");
    const read = async (tool: string, input: Record<string, unknown> = {}): Promise<Record<string, unknown>> => JSON.parse((await ex.run(tool, input)).text) as Record<string, unknown>;
    port.setFixed([...port.state().parameters.map((p) => ({ id: p.id, fixed: !["scale", "B_Mn1", "B_O1", "occ_O2"].includes(p.id) }))]);
    await port.refine();
    await read("tie_parameters", { equal: ["B_Mn1", "B_O1"] });
    expect(port.state().result).toBeNull();
    expect(await port.refine()).toBeNull();
    const rows = (await read("get_state", { parameters: ["B_*"] })).parameterRows as { id: string; value: number; esd?: number; state: string }[];
    const [lead, tied] = ["B_Mn1", "B_O1"].map((id) => rows.find((r) => r.id === id)!);
    expect(tied!.state).toBe("tied = B_Mn1");
    expect(lead!.esd).toBeGreaterThan(0);
    expect([tied!.value, tied!.esd]).toEqual([lead!.value, lead!.esd]);
    const table = JSON.stringify(await read("structure_table"));
    await read("tie_parameters", { release: ["B_O1"] });
    const freed = ((await read("get_state", { parameters: ["B_O1"] })).parameterRows as { value: number; esd?: number }[])[0]!;
    expect(freed.value).toBe(lead!.value);
    expect(freed.esd).toBeUndefined();
    expect(table).toContain("O1");
  }, T);
});
