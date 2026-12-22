/**
 * A tied row has the value of its tie at every moment on the powder page: after
 * the tie is made, its leader is edited, a reset, a release, a reopened project.
 * The fit and the calculated curve resolve the ties themselves; the structure
 * the page shows and exports, the Agent's rows and the saved project took the
 * row's own number, which stayed behind until the next fit. O's B tied to Mn's
 * still read 0.5 beside a Mn B edited to 2.5.
 *
 * Invented crystals; every expected value is written by hand.
 */
import { describe, expect, it } from "vitest";
import type { StructureModel } from "@/core/crystal/types";
import type { ZeroAdpProposal } from "@/core/diagnostics/zeroAdp";
import type { MagneticModel } from "@/core/magnetic/types";
import type { PowderPattern } from "@/core/diffraction/types";
import type { PowderWorkspace } from "@/core/project/types";
import type { RefinementParameter } from "@/core/refinement/types";
import { parseSymmetryOperation } from "@/core/crystal/symmetry";
import { refinementBundle } from "@/core/export/bundle";
import { structureToCif } from "@/core/export/cif";
import { parseCif } from "@/parsers/cif";
import { emptyPage, powderPageCurves, refinedPhasesOf, withAnisotropicAdp, withParameter, withParameterTies, withPattern, withInstrumentFile, withMomentRoundRows, withoutPhase, withPhase, withReset, withStructure, withZeroAdpApplied } from "@/app/powderPage";
import { powderWorkspaceFrom, sessionFromPowderWorkspace } from "@/app/projectIo";
import { DEFAULT_INSTRUMENT, type Session } from "@/app/powderSession";
import { pageView, pdfPage, withParameter as pdfWithParameter, withReset as pdfReset, workspaceOf as pdfWorkspaceOf } from "@/app/pdfPage";
import { siteSumRangeWarnings } from "@/core/workflow/structureRefinement";
import { SEMICOLON_CW_INSTPRM } from "@/testSupport/instprmFixtures";
import { executor, fakeHost, sessionPort } from "@/testSupport/agentHeadless";

const crystal = (id: string, a: number, sites: readonly (readonly [string, string, readonly [number, number, number], number, number])[]): StructureModel => ({
  id, name: id, cell: { a, b: a, c: a, alpha: 90, beta: 90, gamma: 90 },
  spaceGroup: { hermannMauguin: "P -1", operations: ["x,y,z", "-x,-y,-z"].map((o) => parseSymmetryOperation(o)) },
  sites: sites.map(([label, element, position, occupancy, bIso]) => ({ label, element, position: [...position] as [number, number, number], occupancy, adp: { kind: "isotropic" as const, bIso } })),
});
/** Mn at the origin, O off it, each with its own B; Fe and Co share one site, 0.6 and 0.4. */
const ONE = crystal("one", 4.4, [["Mn1", "Mn", [0, 0, 0], 1, 0.5], ["O1", "O", [0.2, 0.3, 0.4], 0.9, 0.8], ["O2", "O", [0.7, 0.1, 0.6], 0.3, 0.6], ["Fe1", "Fe", [0.5, 0.5, 0.5], 0.6, 0.4], ["Co1", "Co", [0.5, 0.5, 0.5], 0.4, 0.4]]);
const TWO = crystal("two", 5.1, [["Ni1", "Ni", [0, 0, 0], 1, 0.7]]);
const pattern: PowderPattern = { id: "d", name: "d", xUnit: "twoTheta", radiation: { kind: "neutron", wavelength: 1.5 }, points: Array.from({ length: 400 }, (_, i) => ({ x: 20 + 0.2 * i, yObs: 100, sigma: 10 })) };

const loaded = (): Session => withPattern(withStructure(emptyPage(), ONE), pattern, { name: "d", text: "" }).session;
const row = (s: Session, id: string): RefinementParameter => s.powderParams.find((p) => p.id === id)!;
/** B and occupancy of a site as the page shows it. */
const shown = (s: Session, label: string): { b: number; occ: number; u?: readonly number[] } => {
  const site = refinedPhasesOf(s).flatMap((p) => p.sites).find((x) => x.label === label)!;
  return { b: site.adp.kind === "isotropic" ? site.adp.bIso : NaN, occ: site.occupancy, ...(site.adp.kind === "anisotropic" ? { u: site.adp.uAniso } : {}) };
};
const tiedB = (): Session => withParameterTies(loaded(), { equal: ["B_Mn1", "B_O1"] });
const reopened = (s: Session): Session => sessionFromPowderWorkspace(JSON.parse(JSON.stringify(powderWorkspaceFrom(s, null, DEFAULT_INSTRUMENT, false, { fitRange: null, displayUnit: null, manualPeakD: [] }))) as PowderWorkspace, [s.structure, ...s.extraPhases]).session;

describe("each kind of tied row, after its leader is edited", () => {
  it("a B tied to another site's", () => {
    const s = withParameter(tiedB(), "B_Mn1", { value: 2.5 });
    expect(shown(s, "O1").b).toBe(2.5);
    expect(row(s, "B_O1").value).toBe(2.5);
    // A row not tied stays: O2's B.
    expect(shown(s, "O2").b).toBe(0.6);
  });

  it("the modes of a U tensor tied to another site's", () => {
    const aniso = withAnisotropicAdp(loaded(), true, DEFAULT_INSTRUMENT);
    const modes = (site: string): string[] => aniso.powderBindings.filter((b) => b.kind === "uAniso" && b.targetKey === site).map((b) => b.parameterId);
    const [mn, o] = [modes("Mn1"), modes("O1")];
    expect(mn).toHaveLength(6);
    const tied = withParameterTies(aniso, { groups: mn.map((id, i) => [id, o[i]!]) });
    const s = mn.reduce((t, id, i) => withParameter(t, id, { value: [0.01, 0.02, 0.03, 0.001, 0.002, 0.003][i]! }), tied);
    expect(shown(s, "O1").u).toEqual(shown(s, "Mn1").u);
    expect([...shown(s, "O1").u!].sort((a, b) => a - b).map((v) => Number(v.toFixed(12)))).toEqual([0.001, 0.002, 0.003, 0.01, 0.02, 0.03]);
  });

  it("the complement of an occupancy: 1 − 0.75", () => {
    const s = withParameter(withParameterTies(loaded(), { complement: ["occ_O1", "occ_O2"] }), "occ_O1", { value: 0.75 });
    expect(shown(s, "O2").occ).toBe(0.25);
  });

  it("the last occupancy of a shared site, the others' complement: 1 − 0.7", () => {
    const s = withParameter(loaded(), "occ_Fe1", { value: 0.7 });
    expect(shown(s, "Co1").occ).toBeCloseTo(0.3, 14);
  });

  it("a B tied across two phases", () => {
    const two = withPhase(loaded(), TWO, DEFAULT_INSTRUMENT);
    expect(row(two, "p1_B_Ni1").value).toBe(0.7);
    const s = withParameter(withParameterTies(two, { equal: ["p0_B_Mn1", "p1_B_Ni1"] }), "p0_B_Mn1", { value: 1.25 });
    expect(shown(s, "Ni1").b).toBe(1.25);
  });

  it("the second axial-asymmetry term, which follows the first", () => {
    const s = loaded();
    const rows = [...s.powderParams, { id: "asymSL", label: "S/L", kind: "asymSL", value: 0.002, initialValue: 0.002, fixed: true }, { id: "asymHL", label: "H/L", kind: "asymHL", value: 0.002, initialValue: 0.002, fixed: true, expression: "= asymSL" }] as RefinementParameter[];
    expect(row(withParameter({ ...s, powderParams: rows }, "asymSL", { value: 0.005 }), "asymHL").value).toBe(0.005);
  });

  it("a component of k and a moment, by their ties: k₂ = −0.5·k₁ + 0.5, m = hypot(3, 4)", () => {
    const s = loaded();
    const held = (id: string, kind: string, value: number, expression?: string): RefinementParameter => ({ id, label: id, kind, value, initialValue: value, fixed: true, ...(expression ? { expression } : {}) }) as RefinementParameter;
    const rows = [...s.powderParams, held("k_1", "propagationK", 0.5), held("k_2", "propagationK", 0.25, "= -0.5*k_1+0.5"), held("m1", "momentMode", 1), held("m2", "momentMode", 4), held("m3", "momentMode", 0, "= hypot(m1, m2)")];
    const t = withParameter(withParameter({ ...s, powderParams: rows }, "k_1", { value: 0.4 }), "m1", { value: 3 });
    expect(row(t, "k_2").value).toBeCloseTo(0.3, 14);
    expect(row(t, "m3").value).toBe(5);
  });
});

describe("the other ways a tied row can be left behind", () => {
  it("a new tie takes the leader's value at once", () => {
    expect(shown(tiedB(), "O1").b).toBe(0.5);
  });

  it("a reset of every row, and of the leader alone: the leader's starting value, not the follower's own 0.8", () => {
    const edited = withParameter(tiedB(), "B_Mn1", { value: 2.5 });
    for (const s of [withReset(edited), withReset(edited, ["B_Mn1"])]) {
      expect(row(s, "B_Mn1").value).toBe(0.5);
      expect(shown(s, "O1").b).toBe(0.5);
    }
    // One occupancy of a shared site reset: 0.6 beside 0.4, where it read 0.6 beside 0.3.
    const occ = withReset(withParameter(loaded(), "occ_Fe1", { value: 0.7 }), ["occ_Fe1"]);
    expect([shown(occ, "Fe1").occ, shown(occ, "Co1").occ]).toEqual([0.6, 0.4]);
  });

  it("a released row keeps the value it had by its tie", () => {
    const s = withParameterTies(withParameter(tiedB(), "B_Mn1", { value: 2.5 }), { release: ["B_O1"] });
    expect(row(s, "B_O1")).toMatchObject({ value: 2.5, fixed: true });
    expect(row(s, "B_O1").expression).toBeUndefined();
    expect(shown(s, "O1").b).toBe(2.5);
  });

  it("a project saved with a row left behind opens with it at its tie's value; the structure and the curve do not move", () => {
    const edited = withParameter(tiedB(), "B_Mn1", { value: 2.5 });
    // As an earlier version saved it, with what that version drew.
    const old = { ...edited, powderParams: edited.powderParams.map((p) => (p.id === "B_O1" ? { ...p, value: 0.5 } : p)) };
    const text = JSON.stringify(powderWorkspaceFrom(old, null, DEFAULT_INSTRUMENT, false, { fitRange: null, displayUnit: null, manualPeakD: [] }));
    const back = reopened(old);
    expect(row(back, "B_O1")).toMatchObject({ value: 2.5, initialValue: 0.8, expression: "= B_Mn1", fixed: true });
    for (const p of old.powderParams) if (p.id !== "B_O1") expect(row(back, p.id)).toEqual(p);
    expect(refinedPhasesOf(back)).toEqual(refinedPhasesOf(old));
    expect(powderPageCurves(back).curves.yCalc).toEqual(powderPageCurves(old).curves.yCalc);
    // The file is not touched by being opened.
    expect(JSON.stringify(powderWorkspaceFrom(old, null, DEFAULT_INSTRUMENT, false, { fitRange: null, displayUnit: null, manualPeakD: [] }))).toBe(text);
  });

  it("a leader held by the B-at-0 rule: the row tied to it is held there too", () => {
    const hold = { parameterId: "B_Mn1", atom: "Mn1", reached: 0, options: [{ rule: "B", rank: "B", value: 0.25, label: "made up", source: "made up" }] } as unknown as ZeroAdpProposal;
    const s = withZeroAdpApplied(tiedB(), hold);
    expect(row(s, "B_Mn1")).toMatchObject({ value: 0.25, fixed: true });
    expect(shown(s, "O1").b).toBe(0.25);
    expect(row(s, "B_O1").value).toBe(0.25);
  });

  it("the magnetic step's moments taken over: a moment tied to another's, 2 × 3", () => {
    const s = loaded();
    const magnetic = { id: "mag", structureId: "one", propagation: [[0, 0, 0]], operations: ONE.spaceGroup.operations, moments: [{ siteLabel: "Mn1", frame: "crystallographic", components: [1, 0, 0] }] } as unknown as MagneticModel;
    const moment = (id: string, value: number, expression?: string): RefinementParameter => ({ id, label: id, kind: "momentMode", value, initialValue: value, fixed: true, ...(expression ? { expression } : {}) });
    const page = { ...s, magnetic, powderParams: [...s.powderParams, moment("m1", 1), moment("m2", 2, "= 2*m1")] };
    const t = withMomentRoundRows(page, {}, { magnetic: { ...magnetic, moments: [{ ...magnetic.moments[0]!, components: [3, 0, 0] }] }, values: { m1: 3, m2: 6 } } as unknown as Parameters<typeof withMomentRoundRows>[2]);
    expect([row(t, "m1").value, row(t, "m2").value]).toEqual([3, 6]);
  });

  it("a tie nothing can work out leaves the rows as they are: the refinement reports it", () => {
    const broken = { ...loaded(), powderParams: loaded().powderParams.map((p) => (p.id === "B_O1" ? { ...p, expression: "= 2 +* B_Mn1" } : p)) };
    expect(row(withParameter(broken, "B_Mn1", { value: 2.5 }), "B_O1").value).toBe(0.8);
    expect(refinedPhasesOf(broken)[0]!.sites).toHaveLength(5);
    expect(() => reopened(broken)).not.toThrow();
  });
});

describe("what the page shows and writes after the leader's edit is one model", () => {
  const edited = withParameter(tiedB(), "B_Mn1", { value: 2.5 });
  /** The same model with no tie: both B's typed. */
  const typed = withParameter(withParameter(loaded(), "B_Mn1", { value: 2.5 }), "B_O1", { value: 2.5 });

  it("the structure is the calculated curve's", () => {
    expect(refinedPhasesOf(edited)).toEqual(refinedPhasesOf(typed));
    expect(powderPageCurves(edited).curves.yCalc).toEqual(powderPageCurves(typed).curves.yCalc);
  });

  it("the CIF, and the GSAS-II and FullProf bundles", () => {
    const cif = (s: Session): StructureModel => parseCif(structureToCif(refinedPhasesOf(s)[0]!, { params: s.powderParams, bindings: s.powderBindings }));
    const adp = cif(edited).sites.find((x) => x.label === "O1")!.adp;
    expect(adp.kind === "isotropic" ? adp.bIso : NaN).toBeCloseTo(2.5, 3);
    const files = (s: Session, program: "gsas2" | "fullprof"): string => refinementBundle(program, s.structure, s.pattern, { name: "m", params: s.powderParams, bindings: s.powderBindings }).filter((e) => /\.(cif|pcr|py)$/.test(e.name)).map((e) => String(e.data)).join("\n");
    for (const program of ["gsas2", "fullprof"] as const) expect(files(edited, program), program).toBe(files(typed, program));
  });

  it("the Agent's structure_table and parameter rows", async () => {
    const ask = async (s: Session, tool: string, input: object): Promise<string> => (await executor(fakeHost(sessionPort(s).port).host, true).ex.run(tool, input)).text;
    const rows = JSON.parse(await ask(edited, "get_state", { parameters: ["B_*"] })) as { parameterRows: { id: string; value: number }[] };
    expect(rows.parameterRows.find((r) => r.id === "B_O1")!.value).toBe(2.5);
    const table = await ask(edited, "structure_table", {});
    expect(table).toBe(await ask(typed, "structure_table", {}));
  }, 60_000);
});

describe("what does not move", () => {
  it("rows and structures with no tie, or with every tied row at its tie's value", () => {
    const s = loaded();
    const plain = { ...s, powderParams: s.powderParams.filter((p) => !p.expression) };
    expect(plain.powderParams.length).toBeLessThan(s.powderParams.length);
    const after = withParameter(plain, "B_Mn1", { value: 1.1 });
    after.powderParams.forEach((p, i) => { if (p.id !== "B_Mn1") expect(p).toBe(plain.powderParams[i]); });
    const same = withParameter(tiedB(), "B_Mn1", { fixed: false });
    expect(same.powderParams.map((p) => p.value)).toEqual(tiedB().powderParams.map((p) => p.value));
  });
});

describe("the PDF page's shared site", () => {
  it("one occupancy reset alone: 0.6 beside 0.4, where it read 0.6 beside 0.3", () => {
    const gr = { id: "g", name: "g", radiation: { kind: "neutron" as const, wavelength: 1 }, qmax: 25, points: Array.from({ length: 200 }, (_, i) => ({ r: 1.5 + 0.05 * i, gObs: 0 })) };
    const m = pdfReset(pdfWithParameter(pdfPage(ONE, gr as unknown as Parameters<typeof pdfPage>[1]), "occ_Fe1", { value: 0.7 }), ["occ_Fe1"]);
    const occ = (label: string): number => pageView(m).refinedPhases[0]!.sites.find((x) => x.label === label)!.occupancy;
    expect([occ("Fe1"), occ("Co1")]).toEqual([0.6, 0.4]);
  });
});

describe("after a project with a row left behind is opened, what used to bring the old value back", () => {
  /** B of O1 left at 0.5 beside a leader at 2.5, as an earlier version saved it. */
  const opened = (s: Session, follower: string): Session => reopened({ ...s, powderParams: s.powderParams.map((p) => (p.id === follower ? { ...p, value: 0.5 } : p)) });
  const one = (): Session => opened(withParameter(tiedB(), "B_Mn1", { value: 2.5 }), "B_O1");

  it("switching to anisotropic ADPs: both tensors start from B = 2.5, U = 0.03166 Å²", () => {
    const u = shown(withAnisotropicAdp(one(), true, DEFAULT_INSTRUMENT), "O1").u!;
    for (const i of [0, 1, 2]) expect(u[i]!).toBeCloseTo(2.5 / (8 * Math.PI ** 2), 12);
  });

  it("another data file, and another instrument file", () => {
    const page = { ...withPattern(withStructure(emptyPage(), ONE), pattern, { name: "d", text: "" }), session: { ...one(), powderSource: "d" } };
    const data = withPattern(page, { ...pattern, id: "e", name: "e" }, { name: "e", text: "" }).session;
    expect([row(data, "B_Mn1").value, row(data, "B_O1").value]).toEqual([2.5, 2.5]);
    const instrument = withInstrumentFile(page, "a.instprm", SEMICOLON_CW_INSTPRM).page.session;
    expect([row(instrument, "B_Mn1").value, row(instrument, "B_O1").value]).toEqual([2.5, 2.5]);
  });

  it("removing the leader's phase", () => {
    const two = withParameterTies(withPhase(loaded(), TWO, DEFAULT_INSTRUMENT), { equal: ["p1_B_Ni1", "p0_B_O1"] });
    const back = opened(withParameter(two, "p1_B_Ni1", { value: 2.5 }), "p0_B_O1");
    const left = withoutPhase(back, "two", DEFAULT_INSTRUMENT);
    expect(row(left, "B_O1")).toMatchObject({ value: 2.5, fixed: true });
    expect(row(left, "B_O1").expression).toBeUndefined();
  });

  it("the PDF page opens such a project the same way", () => {
    const gr = { id: "g", name: "g", radiation: { kind: "neutron" as const, wavelength: 1 }, qmax: 25, points: Array.from({ length: 200 }, (_, i) => ({ r: 1.5 + 0.05 * i, gObs: 0 })) } as unknown as Parameters<typeof pdfPage>[1];
    const m = pdfWithParameter(pdfPage(ONE, gr), "occ_Fe1", { value: 0.7 });
    const saved = JSON.parse(JSON.stringify(pdfWorkspaceOf({ ...m, params: m.params.map((p) => (p.id === "occ_Co1" ? { ...p, value: 0.4 } : p)) }))) as ReturnType<typeof pdfWorkspaceOf>;
    const back = pdfPage(ONE, gr, { restore: saved });
    expect(back.params.find((p) => p.id === "occ_Co1")!.value).toBeCloseTo(0.3, 14);
    expect(pageView(back).curves.yCalc).toEqual(pageView(m).curves.yCalc);
  });
});

describe("ties that reach further than one row", () => {
  it("a new tie brings along what followed the row it ties: Co's 1 − Fe, with Fe tied to O2 at 0.3", () => {
    const s = withParameterTies(loaded(), { equal: ["occ_O2", "occ_Fe1"] });
    expect(row(s, "occ_Fe1").value).toBe(0.3);
    expect(row(s, "occ_Co1").value).toBe(0.7);
    expect([shown(s, "Fe1").occ, shown(s, "Co1").occ]).toEqual([0.3, 0.7]);
    // And an edit of the leader reaches both.
    const t = withParameter(s, "occ_O2", { value: 0.45 });
    expect([row(t, "occ_Fe1").value, row(t, "occ_Co1").value]).toEqual([0.45, 0.55]);
  });

  it("the warning of an occupancy outside [0, 1] sees it: 1 − 1.2", () => {
    const s = withParameterTies(withParameter(loaded(), "occ_O2", { value: 1.2 }), { equal: ["occ_O2", "occ_Fe1"] });
    expect(row(s, "occ_Co1").value).toBeCloseTo(-0.2, 14);
    expect(siteSumRangeWarnings(s.powderParams).join(" ")).toMatch(/Co1/);
  });

  it("the old esd goes with the old value: the leader's, times the tie's factor, or none", () => {
    const esds: Record<string, number> = { B_Mn1: 0.03, B_O1: 0.05, occ_Fe1: 0.004, occ_Co1: 0.004 };
    const fitted = { ...loaded(), powderParams: loaded().powderParams.map((p) => (esds[p.id] !== undefined ? { ...p, esd: esds[p.id]! } : p)) };
    // A new tie: O's B is Mn's now, and so is its uncertainty.
    const tied = withParameterTies(fitted, { equal: ["B_Mn1", "B_O1"] });
    expect(row(tied, "B_O1")).toMatchObject({ value: 0.5, esd: 0.03 });
    // Released, it is nobody's.
    expect(row(withParameterTies(tied, { release: ["B_O1"] }), "B_O1").esd).toBeUndefined();
    // An edit drops the leader's esd, and the follower's with it, until the next fit (esdAfterEdit.test.ts).
    const edited = withParameter(tied, "B_Mn1", { value: 2.5 });
    expect([row(edited, "B_Mn1").esd, row(edited, "B_O1").esd]).toEqual([undefined, undefined]);
    // A reset drops the leader's, and the follower's with it.
    const reset = withReset(edited, ["B_Mn1"]);
    expect([row(reset, "B_Mn1").esd, row(reset, "B_O1").esd]).toEqual([undefined, undefined]);
    // The shared site's last: |−1| times the other's.
    expect(row(withParameter(fitted, "occ_Fe1", { value: 0.7, esd: 0.01 }), "occ_Co1").esd).toBeCloseTo(0.01, 14);
  });
});
