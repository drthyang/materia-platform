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
import { emptyPage, powderFit, powderPageCurves, withFixed, withParameterTies, withPattern, withStructure, withFitResult } from "@/app/powderPage";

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
