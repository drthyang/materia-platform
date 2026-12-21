/**
 * A chain the powder page can make: three species share a site, so the last
 * occupancy is one minus the others', and the user ties the second to the
 * first. Mn = 1 − (Fe + Co) with Co = Fe is 1 − 2·Fe, and its esd is twice Fe's.
 * It was Fe's alone. The fitted values were right: this page takes a row that
 * others follow by differences. Invented structure.
 */
import { describe, expect, it } from "vitest";
import type { AtomSite, StructureModel } from "@/core/crystal/types";
import type { PowderPattern } from "@/core/diffraction/types";
import type { RefinementResult } from "@/core/refinement/types";
import { parseSymmetryOperation } from "@/core/crystal/symmetry";
import { mulberry32 } from "@/core/refinement/multiStart";
import { ComputeClient } from "@/workers/computeClient";
import { withEsds } from "@/app/reportInputs";
import { DEFAULT_INSTRUMENT, type Session } from "@/app/powderSession";
import { emptyRecord, ruleRefusal } from "@/agent/method";
import { occupancyConstraintsView, siteSumNotes } from "@/agent/liveCommon";
import { emptyPage, powderFit, powderPageCurves, restraintRequest, withFixed, withParameterTies, withPattern, withSiteTies, withStructure, withFitResult } from "@/app/powderPage";

const site = (label: string, element: string, position: [number, number, number], occupancy: number): AtomSite => ({ label, element, position, occupancy, adp: { kind: "isotropic", bIso: 0.6 } });
const structure: StructureModel = {
  id: "s", name: "s", cell: { a: 4.4, b: 4.7, c: 5.1, alpha: 90, beta: 90, gamma: 90 },
  spaceGroup: { hermannMauguin: "P -1", operations: ["x,y,z", "-x,-y,-z"].map((o) => parseSymmetryOperation(o)) },
  sites: [site("Fe1", "Fe", [0, 0, 0], 0.3), site("Co1", "Co", [0, 0, 0], 0.3), site("Mn1", "Mn", [0, 0, 0], 0.4), site("O1", "O", [0.2, 0.3, 0.4], 1)],
};
const blank: PowderPattern = { id: "d", name: "d", xUnit: "twoTheta", radiation: { kind: "neutron", wavelength: 1.5 }, points: Array.from({ length: 500 }, (_, i) => ({ x: 20 + 0.2 * i, yObs: 100, sigma: 10 })) };

describe("the esd of a shared site's last occupancy, with two of the others tied", () => {
  it("is twice the free one's, on the row, in the report and the CIF; a project saved with the old one shows it right", async () => {
    const loaded = (p: PowderPattern): Session => withPattern(withStructure(emptyPage(), structure), p, { name: "d", text: "" }).session;
    // Peaks alone: the model at a scale of 1 on no background.
    const bare = loaded(blank);
    const y = powderPageCurves({ ...bare, powderParams: bare.powderParams.map((p) => (p.kind === "scale" ? { ...p, value: 1 } : p.kind === "background" ? { ...p, value: 0 } : p)) }).curves.yCalc;
    const top = Math.max(...y);
    const random = mulberry32(4);
    const pattern: PowderPattern = { ...blank, points: blank.points.map((p, i) => { const v = 100 + (1000 * y[i]!) / top; const sigma = Math.sqrt(v); return { x: p.x, yObs: v + sigma * Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random()), sigma }; }) };
    let s = withParameterTies(loaded(pattern), { equal: ["occ_Fe1", "occ_Co1"] });
    expect(s.powderParams.find((p) => p.id === "occ_Mn1")!.expression).toMatch(/sum\(/);
    s = withFixed(s, s.powderParams.map((p) => ({ id: p.id, fixed: !(p.kind === "scale" || p.kind === "background" || p.id === "occ_Fe1") })));
    const result = await powderFit(new ComputeClient(), { session: s, instrument: DEFAULT_INSTRUMENT, fitRange: null, result: null }, { maxIterations: 20 });
    const after = withFitResult(s, result);
    const esdOf = (r: RefinementResult, id: string): number => withEsds(after.powderParams, r).find((p) => p.id === id)!.esd!;
    expect(result.esd.occ_Fe1).toBeGreaterThan(0);
    expect(esdOf(result, "occ_Co1")).toBe(result.esd.occ_Fe1);
    expect(esdOf(result, "occ_Mn1") / result.esd.occ_Fe1!).toBeCloseTo(2, 10);
    // As an earlier version saved it: Fe's own.
    expect(esdOf({ ...result, combinationEsd: { occ_Mn1: result.esd.occ_Fe1! } }, "occ_Mn1") / result.esd.occ_Fe1!).toBeCloseTo(2, 10);
  }, 60_000);
});

describe("what stands around the fit follows a chain too", () => {
  /** X alone; Fe1/Mn1 and Co2/Mn2 share a site each; the composition held. Fe1 and Co2 tied to X, so each Mn is one minus a tied row. */
  const shared: StructureModel = {
    ...structure,
    sites: [site("X1", "O", [0.2, 0.3, 0.4], 0.4), site("Fe1", "Fe", [0, 0, 0], 0.4), site("Mn1", "Mn", [0, 0, 0], 0.6), site("Co2", "Co", [0.5, 0.5, 0.5], 0.4), site("Mn2", "Mn", [0.5, 0.5, 0.5], 0.6)],
  };
  const loaded = (of: StructureModel, p: PowderPattern): Session => withPattern(withStructure(emptyPage(), of), p, { name: "d", text: "" }).session;
  const held = (p: PowderPattern): Session => {
    const s = withParameterTies(withSiteTies(loaded(shared, p), { composition: true }, DEFAULT_INSTRUMENT), { equal: ["occ_X1", "occ_Fe1", "occ_Co2"] });
    return withFixed(s, s.powderParams.map((q) => ({ id: q.id, fixed: !(q.kind === "scale" || q.id === "occ_X1") })));
  };

  it("the composition is held where only a chain moves it, in the fit as with direct ties", async () => {
    const s = held(blank);
    expect(s.powderParams.filter((q) => q.kind === "occupancy").map((q) => q.expression ?? "")).toEqual(["", "= occ_X1", expect.stringMatching(/occ_Fe1/), "= occ_X1", expect.stringMatching(/occ_Co2/)]);
    const mn = restraintRequest(s).restraints!.filter((r) => /Mn/.test(r.label));
    expect(mn).toHaveLength(1);
    // Data that ask for X = 0.55, so for Mn 0.9 in all: held, the total stays by its σ.
    const truth = { ...shared, sites: shared.sites.map((q) => ({ ...q, occupancy: q.element === "Mn" ? 0.45 : 0.55 })) };
    const bare = loaded(truth, blank);
    const y = powderPageCurves({ ...bare, powderParams: bare.powderParams.map((q) => (q.kind === "scale" ? { ...q, value: 1 } : q.kind === "background" ? { ...q, value: 0 } : q)) }).curves.yCalc;
    // Weak enough that the restraint, σ 0.01 on the total, outweighs them.
    const top = Math.max(...y);
    const pattern: PowderPattern = { ...blank, points: blank.points.map((q, i) => ({ x: q.x, yObs: (300 * y[i]!) / top + 100, sigma: 20 })) };
    const start = held(pattern);
    const at = { ...start, powderParams: start.powderParams.map((q) => (q.kind === "scale" ? { ...q, value: 300 / top } : q.id === "bkg0" ? { ...q, value: 100 } : q.kind === "background" ? { ...q, value: 0 } : q)) };
    const fitOf = async (x: Session): Promise<number> => { const r = await powderFit(new ComputeClient(), { session: x, instrument: DEFAULT_INSTRUMENT, fitRange: null, result: null }, { maxIterations: 30 }); return r.parameters.occ_Mn1! + r.parameters.occ_Mn2!; };
    const direct = { ...at, powderParams: at.powderParams.map((q) => (/^occ_Mn/.test(q.id) ? { ...q, expression: "= -1*occ_X1+1" } : q)) };
    const [chain, straight] = [await fitOf(at), await fitOf(direct)];
    expect(chain).toBeCloseTo(straight, 8);
    expect(chain).toBeGreaterThan(1.15);
    // Not held, the data have their way: the total goes to 0.9.
    expect(await fitOf({ ...at, siteTies: { ...at.siteTies, composition: false } })).toBeCloseTo(0.9, 1);
  }, 60_000);

  it("the Agent's rule against a bare occupancy sees the chain, and its words say what refines", () => {
    const s = held(blank);
    const free = s.powderParams.filter((q) => !q.fixed && !q.expression);
    expect(ruleRefusal("powder", free, restraintRequest(s).restraints ?? [], emptyRecord("k"), s.powderParams)).toBeNull();
    // Without the composition: each Mn is one minus what X carries, which holds the sums.
    expect(ruleRefusal("powder", free, [], emptyRecord("k"), s.powderParams)).toBeNull();
    const view = occupancyConstraintsView(s.powderParams).occupancyConstraints as string[];
    expect(view[0]).toBe("occ_Mn1 = 1 − occ_Fe1: one site's occupancies, summing to exactly 1 (a constraint, not a restraint); occ_Fe1 is itself tied (= occ_X1) and occ_Mn1 follows it, its esd from the rows that refine");
    expect(siteSumNotes(s.powderParams)).toHaveLength(2);
    // With no chain, the words it had.
    const plain = occupancyConstraintsView(loaded(shared, blank).powderParams).occupancyConstraints as string[];
    expect(plain[0]).toBe("occ_Mn1 = 1 − occ_Fe1: one site's occupancies, summing to exactly 1 (a constraint, not a restraint); the other refines and occ_Mn1 follows, its esd from their covariance");
  });
});
