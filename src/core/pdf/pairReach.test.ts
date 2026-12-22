import { describe, it, expect } from "vitest";
import type { StructureModel, UnitCell } from "@/core/crystal/types";
import type { PdfPattern } from "@/core/diffraction/types";
import { buildSpaceGroup } from "@/core/crystal/spaceGroups";
import { expandStructureAtoms } from "@/core/diffraction/structureFactor";
import { enumeratePairs } from "@/core/pdf/pairEnumerator";
import { computeGofR, makeRGrid, pairReach, pairReachToBuild, PAIR_REACH_MARGIN, type PdfModelParams } from "@/core/pdf/forwardModel";
import { computePartialsGofR } from "@/core/pdf/partials";
import { buildPdfProblem, buildPdfSpec } from "@/core/workflow/pdf";

/**
 * Pairs are enumerated beyond the grid as far as a peak's ±5σ window reaches
 * back onto it (`pairReach`). The distance was a fixed 1 Å: once 5σ at the
 * grid's end passed it — large ADPs, or Qbroad at large r — the pairs beyond
 * were missing while −4πρ₀r was still subtracted, and G fell at the grid's end.
 */
const cell: UnitCell = { a: 3.524, b: 3.524, c: 3.524, alpha: 90, beta: 90, gamma: 90 };
const nickel = (bIso: number): StructureModel => ({
  id: "ni", name: "Ni", cell, spaceGroup: buildSpaceGroup("F m -3 m", cell),
  sites: [{ label: "Ni", element: "Ni", position: [0, 0, 0], occupancy: 1, adp: { kind: "isotropic", bIso } }],
} as StructureModel);
const model = (qbroad: number, over: Partial<PdfModelParams> = {}): PdfModelParams => ({ scatteringType: "neutron", scale: 1, qdamp: 0, qbroad, delta1: 0, delta2: 0, ...over });

describe("pairReach: how far beyond the grid a model's pairs reach back onto it", () => {
  it("is the 1 Å margin while every window stays inside it, and the root of R = 5σ(r_max + R) beyond", () => {
    const narrow = expandStructureAtoms(nickel(0.5));
    expect(pairReach(cell, narrow, model(0.03), 30)).toBe(PAIR_REACH_MARGIN);
    expect(pairReach(cell, narrow, model(0), 100)).toBe(PAIR_REACH_MARGIN);

    const broad = expandStructureAtoms(nickel(1.5));
    const R = pairReach(cell, broad, model(0.04), 80);
    const msd = 2 * (1.5 / (8 * Math.PI * Math.PI));
    const fiveSigma = (r: number): number => 5 * Math.sqrt(msd * (1 + 0.04 * 0.04 * r * r));
    expect(R).toBeGreaterThan(3);
    expect(R / fiveSigma(80 + R)).toBeCloseTo(1, 6);
    // δ1, δ2 can only narrow a peak beyond the grid by less than 1/r_max: the bound adds them.
    expect(pairReach(cell, broad, model(0.04, { delta1: 1.2 }), 80)).toBeGreaterThan(R);
    // sratio widens only below rcut: it matters when rcut lies beyond the grid.
    expect(pairReach(cell, broad, model(0.04, { sratio: 1.5, rcut: 3 }), 80)).toBe(R);
    expect(pairReach(cell, broad, model(0.04, { sratio: 1.5, rcut: 90 }), 80)).toBeGreaterThan(1.4 * R);
  });

  it("stops at the grid's own length for a width that outruns r, and for values that are not numbers", () => {
    const atoms = expandStructureAtoms(nickel(40)); // √M ≈ 1 Å
    expect(pairReach(cell, atoms, model(0.5), 30)).toBe(30);
    expect(pairReach(cell, atoms, model(Number.NaN), 30)).toBe(30);
    expect(pairReach(cell, atoms, model(0.5), 0.4)).toBe(PAIR_REACH_MARGIN);
  });

  it("a kept list is built with headroom only when more than the margin is needed", () => {
    expect(pairReachToBuild(0.7)).toBe(PAIR_REACH_MARGIN);
    expect(pairReachToBuild(PAIR_REACH_MARGIN)).toBe(PAIR_REACH_MARGIN);
    expect(pairReachToBuild(2)).toBe(2.5);
  });
});

describe("G(r) at the end of the grid does not depend on where the grid ends", () => {
  const compare = (bIso: number, qbroad: number, rLo: number, rHi: number): { worst: number; atEnd: number; reference: number } => {
    const atoms = expandStructureAtoms(nickel(bIso));
    const short = computeGofR(cell, atoms, makeRGrid(rLo, rHi, 0.01), model(qbroad));
    const long = computeGofR(cell, atoms, makeRGrid(rLo, rHi + 8, 0.01), model(qbroad));
    let worst = 0;
    for (let k = 0; k < short.length; k++) worst = Math.max(worst, Math.abs(short[k]! - long[k]!));
    return { worst, atEnd: short[short.length - 1]!, reference: long[short.length - 1]! };
  };

  it("fcc Ni to 80 Å, B = 1.5 Å², Qbroad = 0.04 Å⁻¹ (5σ ≈ 3.3 Å): it fell to −6.5 for +0.47 Å⁻²", () => {
    const { worst, atEnd, reference } = compare(1.5, 0.04, 75, 80);
    expect(reference).toBeCloseTo(0.4663, 3);
    expect(atEnd).toBeCloseTo(reference, 9);
    expect(worst).toBeLessThan(1e-9);
  });

  it("large ADPs alone (B = 2.5 Å², 5σ ≈ 1.3 Å) and a mid-range Qbroad fit", () => {
    expect(compare(2.5, 0, 1, 20).worst).toBeLessThan(1e-9);
    expect(compare(0.5, 0.03, 40, 60).worst).toBeLessThan(1e-9);
  });

  it("the partials take the same pairs: they still sum to the total at the grid's end", () => {
    const atoms = expandStructureAtoms(nickel(1.5));
    const grid = makeRGrid(75, 80, 0.01);
    const total = computeGofR(cell, atoms, grid, model(0.04));
    const partials = computePartialsGofR(cell, atoms, grid, model(0.04));
    const summed = partials.reduce((sum, part) => sum + part.g[grid.length - 1]!, 0);
    expect(summed).toBeCloseTo(total[grid.length - 1]!, 9);
  });

  it("a model inside the margin gets the list it always got: bit-identical to the pairs out to r_max + 1 Å", () => {
    const atoms = expandStructureAtoms(nickel(0.5));
    const grid = makeRGrid(1, 30, 0.01);
    const p = model(0.03);
    expect(computeGofR(cell, atoms, grid, p)).toEqual(computeGofR(cell, atoms, grid, p, enumeratePairs(cell, atoms, 30 + PAIR_REACH_MARGIN)));
  });
});

describe("a refinement's kept pair list follows the widths", () => {
  const structure = nickel(1.5);
  const grid = Array.from(makeRGrid(70, 80, 0.01));
  const pattern: PdfPattern = { id: "pdf", name: "pdf", scatteringType: "neutron", points: grid.map((r) => ({ r, gObs: 0 })) };
  const spec = buildPdfSpec(structure, pattern);
  const values = (qbroad: number): Record<string, number> => ({ ...Object.fromEntries(spec.params.map((p) => [p.id, p.value])), qdamp: 0, qbroad });

  it("Qbroad is not in the list's key: raising it rebuilds the list, and the curve is a fresh problem's", () => {
    const kept = buildPdfProblem(structure, pattern, spec.params, spec.bindings);
    const first = kept.calculate(values(0)); // 5σ ≈ 0.98 Å: the list ends at r_max + 1 Å
    const raised = kept.calculate(values(0.04)); // 5σ ≈ 3.3 Å: it must be rebuilt
    const fresh = buildPdfProblem(structure, pattern, spec.params, spec.bindings).calculate(values(0.04));
    expect(raised).toEqual(fresh);
    // And lowering it again reuses the longer list: the same curve as at first.
    expect(kept.calculate(values(0))).toEqual(first);
    // The curve's end is the one a longer grid gives.
    const atoms = expandStructureAtoms(structure);
    const long = computeGofR(cell, atoms, makeRGrid(70, 88, 0.01), model(0.04, { scale: values(0.04).pdfScale! }));
    expect(raised[grid.length - 1]!).toBeCloseTo(long[grid.length - 1]!, 9);
  });
});
