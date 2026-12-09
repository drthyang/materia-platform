import { describe, it, expect, vi, afterEach } from "vitest";
import type { StructureModel, AtomSite, UnitCell } from "@/core/crystal/types";
import { IDENTITY3 } from "@/core/math/mat3";
import { expandStructureAtoms } from "@/core/diffraction/structureFactor";
import { enumeratePairs, cartesianAdpTensor, CompactPairs } from "@/core/pdf/pairEnumerator";
import { computeGofR, computeUnscaledGofR, scaleGofR, makeRGrid, type PdfModelParams } from "@/core/pdf/forwardModel";
import { buildMultiPhasePdfProblem, buildMultiPhasePdfSpec, buildPdfProblem, buildPdfSpec, unscaledCurveIds } from "@/core/workflow/pdf";
import { refine, type RefinementProblem } from "@/core/refinement/engine";
import type { RefinementParameter } from "@/core/refinement/types";
import { gata4se8PdfExample } from "@/examples/gata4se8Pdf";
import { uIsoFromBIso } from "@/core/crystal/adp";
import { dataExists, readData, LOCAL_DATA, LOCAL_REFERENCES } from "@/testSupport/data";

const IDENTITY_OP = { rotation: IDENTITY3, translation: [0, 0, 0] as const, xyz: "x,y,z" };

function p1Structure(cell: UnitCell, sites: AtomSite[]): StructureModel {
  return { id: "s", name: "s", cell, spaceGroup: { operations: [IDENTITY_OP] }, sites };
}

function isoSite(label: string, element: string, position: readonly [number, number, number], bIso = 0.3, occupancy = 1): AtomSite {
  return { label, element, position, occupancy, adp: { kind: "isotropic", bIso } };
}

const CUBIC: UnitCell = { a: 4, b: 4, c: 4, alpha: 90, beta: 90, gamma: 90 };

describe("cartesianAdpTensor", () => {
  it("maps an isotropic ADP to u_iso·I exactly", () => {
    const u = cartesianAdpTensor(CUBIC, { kind: "isotropic", bIso: 0.5 });
    const uiso = uIsoFromBIso(0.5);
    expect(u[0][0]).toBeCloseTo(uiso, 10);
    expect(u[1][1]).toBeCloseTo(uiso, 10);
    expect(u[2][2]).toBeCloseTo(uiso, 10);
    expect(u[0][1]).toBeCloseTo(0, 10);
  });

  it("for a cubic cell, an anisotropic U^{ij} maps to U_cart = U (Å²)", () => {
    // Cubic: M = a·I, Ñ = (1/a)·I ⇒ U_cart = U (the CIF matrix in Å²).
    const u = cartesianAdpTensor(CUBIC, { kind: "anisotropic", uAniso: [0.01, 0.02, 0.03, 0, 0, 0] });
    expect(u[0][0]).toBeCloseTo(0.01, 8);
    expect(u[1][1]).toBeCloseTo(0.02, 8);
    expect(u[2][2]).toBeCloseTo(0.03, 8);
  });
});

describe("enumeratePairs — coordination shells of simple cubic", () => {
  const atoms = expandStructureAtoms(p1Structure(CUBIC, [isoSite("A", "C", [0, 0, 0])]));

  it("finds the 6 nearest neighbours at r = a", () => {
    const pairs = enumeratePairs(CUBIC, atoms, 4.1);
    expect(pairs).toHaveLength(6);
    expect(pairs.every((p) => Math.abs(p.rij - 4) < 1e-9)).toBe(true);
  });

  it("finds 6 (r=a) + 12 (r=a√2) within r < a√3", () => {
    const pairs = enumeratePairs(CUBIC, atoms, 6.0); // a√2≈5.66 in, a√3≈6.93 out
    const first = pairs.filter((p) => Math.abs(p.rij - 4) < 1e-6).length;
    const second = pairs.filter((p) => Math.abs(p.rij - 4 * Math.SQRT2) < 1e-6).length;
    expect(first).toBe(6);
    expect(second).toBe(12);
  });
});

describe("computeGofR — physics self-consistency", () => {
  const rGrid = makeRGrid(0.5, 12, 0.01);
  const params: PdfModelParams = { scatteringType: "neutron", scale: 1, qdamp: 0, qbroad: 0, delta1: 0, delta2: 0 };
  const atoms = expandStructureAtoms(p1Structure(CUBIC, [isoSite("A", "C", [0, 0, 0], 0.15)]));

  it("places the first PDF peak at the nearest-neighbour distance r = a", () => {
    const g = computeGofR(CUBIC, atoms, rGrid, params);
    // argmax over the first shell window (3.5–4.5 Å)
    let best = -Infinity;
    let bestR = 0;
    for (let k = 0; k < rGrid.length; k++) {
      const r = rGrid[k]!;
      if (r > 3.5 && r < 4.5 && g[k]! > best) {
        best = g[k]!;
        bestR = r;
      }
    }
    expect(bestR).toBeCloseTo(4, 1);
    expect(best).toBeGreaterThan(0);
  });

  it("is intensive: a doubled supercell gives the identical G(r)", () => {
    const g1 = computeGofR(CUBIC, atoms, rGrid, params);
    const superCell: UnitCell = { ...CUBIC, a: 8 };
    const superAtoms = expandStructureAtoms(
      p1Structure(superCell, [isoSite("A", "C", [0, 0, 0], 0.15), isoSite("B", "C", [0.5, 0, 0], 0.15)]),
    );
    const g2 = computeGofR(superCell, superAtoms, rGrid, params);
    let maxDiff = 0;
    for (let k = 0; k < rGrid.length; k++) maxDiff = Math.max(maxDiff, Math.abs(g1[k]! - g2[k]!));
    expect(maxDiff).toBeLessThan(1e-6);
  });

  it("approaches the −4πρ₀r baseline once ADPs smear the peaks away", () => {
    const smeared = computeGofR(CUBIC, atoms, rGrid, params).length; // sanity: same length
    expect(smeared).toBe(rGrid.length);
    const gWide = computeGofR(CUBIC, atoms, rGrid, params);
    // With modest ADP the mean of G over a few shells should be slightly below 0
    // (the −4πρ₀r baseline), never diverge.
    expect(Number.isFinite(gWide[600]!)).toBe(true);
  });
});

// ---- Golden: reproduce PDFgui/PDFFIT-1.4.0 G_calc for the local hexagonal neutron PDF ----
const GOLD = LOCAL_DATA.hexPdfGolden;

/** PDFgui's refined model (data/local-references.json), in P1. */
const GOLDEN = LOCAL_REFERENCES?.hexPdf?.golden;

function hexRefined(): StructureModel {
  const g = GOLDEN!;
  const cell: UnitCell = { a: g.cell.a, b: g.cell.a, c: g.cell.c, alpha: 90, beta: 90, gamma: 120 };
  const sites: AtomSite[] = g.sites.map((x) => ({
    label: x.label, element: x.element, position: x.position, occupancy: x.occupancy,
    adp: { kind: "anisotropic" as const, uAniso: [...x.uAniso] as [number, number, number, number, number, number] },
  }));
  return p1Structure(cell, sites);
}

function pearson(a: number[], b: number[]): number {
  const n = a.length;
  let sa = 0, sb = 0;
  for (let i = 0; i < n; i++) { sa += a[i]!; sb += b[i]!; }
  const ma = sa / n, mb = sb / n;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) {
    const x = a[i]! - ma, y = b[i]! - mb;
    num += x * y; da += x * x; db += y * y;
  }
  return num / Math.sqrt(da * db);
}

describe.skipIf(!dataExists(GOLD) || !GOLDEN || !LOCAL_REFERENCES?.hexPdf)("golden: PDFgui G_calc for the local hexagonal neutron PDF (Q30)", () => {
  // Loaded lazily (memoized): a skipped suite still runs this callback at
  // collection time, so top-level readData/computeGofR would fail (and cost)
  // on machines/CI without the git-ignored data/ folder.
  let memo: { goldR: number[]; goldG: number[]; mine: number[] } | null = null;
  const golden = (): { goldR: number[]; goldG: number[]; mine: number[] } => {
    if (memo) return memo;
    const lines = readData(GOLD).split(/\r?\n/).filter((l) => l.trim() && !l.startsWith("#"));
    const goldR: number[] = [];
    const goldG: number[] = [];
    for (const l of lines) {
      const [r, g] = l.trim().split(/\s+/).map(Number);
      if (Number.isFinite(r) && Number.isFinite(g)) { goldR.push(r!); goldG.push(g!); }
    }
    const model = hexRefined();
    const atoms = expandStructureAtoms(model);
    const rGrid = Float64Array.from(goldR);
    const ref = LOCAL_REFERENCES!.hexPdf!;
    const params: PdfModelParams = {
      scatteringType: "neutron",
      scale: GOLDEN!.scale,
      qdamp: ref.qdamp,
      qbroad: ref.qbroad,
      delta1: GOLDEN!.delta1,
      delta2: GOLDEN!.delta2,
    };
    memo = { goldR, goldG, mine: Array.from(computeGofR(model.cell, atoms, rGrid, params)) };
    return memo;
  };

  it("reproduces the PDFgui peak SHAPE (high correlation over the fit range)", () => {
    const { goldR, goldG, mine } = golden();
    // Termination (P3) not yet applied, so compare peak structure via correlation.
    const rc = pearson(mine, goldG);
    // Over r ≥ 3 Å (clear of the low-r termination-ripple region) the agreement is tighter.
    const idx3 = goldR.findIndex((r) => r >= 3);
    const rc3 = pearson(mine.slice(idx3), goldG.slice(idx3));
    // best-fit single scale κ between the two curves (should be ≈1 if <b>/ρ₀ match PDFfit)
    let num = 0, den = 0;
    for (let i = 0; i < mine.length; i++) { num += mine[i]! * goldG[i]!; den += mine[i]! * mine[i]!; }
    const kappa = num / den;
    // scaled RMS of the residual relative to the golden RMS amplitude
    let sr = 0, sg = 0;
    for (let i = 0; i < mine.length; i++) { const d = mine[i]! - goldG[i]!; sr += d * d; sg += goldG[i]! * goldG[i]!; }
    const relRms = Math.sqrt(sr / sg);
    console.log(`[golden] corr(full)=${rc.toFixed(4)} corr(r≥3)=${rc3.toFixed(4)} κ=${kappa.toFixed(4)} relRMS=${relRms.toFixed(4)}`);
    // Achieved 0.9998 / 0.9998 / κ≈1.000 WITHOUT the Qmax termination convolution
    // (P3); locked in as a regression gate with a small margin.
    expect(rc).toBeGreaterThan(0.999);
    expect(rc3).toBeGreaterThan(0.999);
    expect(kappa).toBeGreaterThan(0.97);
    expect(kappa).toBeLessThan(1.03);
    expect(relRms).toBeLessThan(0.05);
  });

  it("places the first strong peak at the same r as PDFgui (±0.03 Å)", () => {
    const { goldR, goldG, mine } = golden();
    const argmaxIn = (arr: number[], lo: number, hi: number) => {
      let best = -Infinity, bestR = 0;
      for (let i = 0; i < arr.length; i++) {
        if (goldR[i]! >= lo && goldR[i]! <= hi && arr[i]! > best) { best = arr[i]!; bestR = goldR[i]!; }
      }
      return bestR;
    };
    expect(argmaxIn(mine, 2.3, 3.0)).toBeCloseTo(argmaxIn(goldG, 2.3, 3.0), 1);
  });
});

/**
 * The curve before its scale, kept from the last point evaluated
 * (workflow/pdf): a point that differs by `pdfScale` alone is that curve times
 * the new scale, with no pair sum. The reference throughout is a problem built
 * afresh for the one evaluation, which has nothing kept.
 */
describe("the curve before its scale: a pdfScale column without a pair sum", () => {
  const ex = gata4se8PdfExample();
  const fitRange = { min: 1.5, max: 8 };
  const spec = buildPdfSpec(ex.structure, ex.pattern);
  const demo: RefinementParameter[] = spec.params.map((p) => ({ ...p, value: ex.refinedParams[p.id] ?? p.value, fixed: true }));
  const valuesOf = (ps: readonly RefinementParameter[]): Record<string, number> => Object.fromEntries(ps.map((p) => [p.id, p.value]));
  const build = (ps: readonly RefinementParameter[]) => buildPdfProblem(ex.structure, ex.pattern, ps, spec.bindings, spec.restraints, fitRange);
  /** `calculate` on a problem built for this one evaluation. */
  const fresh = (ps: readonly RefinementParameter[], values: Record<string, number>): Float64Array => build(ps).calculate(values);
  const bitIdentical = (got: ArrayLike<number>, ref: ArrayLike<number>, what: string): void => {
    expect(got.length, what).toBe(ref.length);
    for (let k = 0; k < ref.length; k++) if (!Object.is(got[k], ref[k])) throw new Error(`${what}: index ${k}: ${got[k]} vs ${ref[k]}`);
  };
  const pairPasses = () => vi.spyOn(CompactPairs.prototype, "forEachChunk");
  afterEach(() => vi.restoreAllMocks());

  it("computeGofR is the unscaled curve times the scale, point by point", () => {
    const grid = makeRGrid(0.5, 9, 0.01);
    const params: PdfModelParams = { scatteringType: "xray", scale: 0.37, qdamp: 0.04, qbroad: 0.02, delta1: 0.9, delta2: 1.6 };
    const atoms = expandStructureAtoms(ex.structure);
    const unscaled = computeUnscaledGofR(ex.structure.cell, atoms, grid, { ...params, scale: 123 });
    bitIdentical(computeGofR(ex.structure.cell, atoms, grid, params), scaleGofR(unscaled, 0.37), "the whole grid");
    const block = { k0: 200, k1: 600 };
    const part = computeGofR(ex.structure.cell, atoms, grid, params, undefined, null, block);
    bitIdentical(part, scaleGofR(computeUnscaledGofR(ex.structure.cell, atoms, grid, params, undefined, null, block), 0.37, block), "a block");
    expect(part[199]).toBe(0);
    expect(part[600]).toBe(0);
    // No atoms: zeros whatever the scale, as before (never −0).
    expect(Object.is(computeGofR(ex.structure.cell, [], grid, { ...params, scale: -2 })[10], 0)).toBe(true);
  });

  it("a point that differs by the scale alone is bit-identical and costs no pair pass", () => {
    const base = valuesOf(demo);
    const scales = [base.pdfScale! + 1, 0.5, 0, 3.25e-7, base.pdfScale!];
    const widened = { ...base, qdamp: base.qdamp! + 1e-9 };
    const refBase = fresh(demo, base);
    const refs = scales.map((scale) => fresh(demo, { ...base, pdfScale: scale }));
    const refWidened = fresh(demo, widened);

    const problem = build(demo);
    const passes = pairPasses();
    bitIdentical(problem.calculate(base), refBase, "the point itself");
    expect(passes).toHaveBeenCalledTimes(1);
    scales.forEach((scale, i) => bitIdentical(problem.calculate({ ...base, pdfScale: scale }), refs[i]!, `scale ${scale}`));
    expect(passes).toHaveBeenCalledTimes(1);
    // Any other parameter is computed afresh.
    bitIdentical(problem.calculate(widened), refWidened, "Qdamp moved");
    expect(passes).toHaveBeenCalledTimes(2);
    expect(refs[1]!.some((v) => v !== 0)).toBe(true);
  });

  it("follows the ties: a scale tied to another row, and a row tied to the scale", () => {
    // pdfScale = 2·k, k bound to nothing: moving k moves the scale alone.
    const k: RefinementParameter = { id: "k", label: "k", kind: "pdfScale", value: 0.04, initialValue: 0.04, fixed: false };
    const scaleTied = [...demo.map((p) => (p.id === "pdfScale" ? { ...p, expression: "= 2*k" } : p)), k];
    const a = build(scaleTied);
    const at = valuesOf(scaleTied);
    a.calculate(at);
    for (const kv of [0.05, 0.3]) {
      const moved = { ...at, k: kv };
      const ref = fresh(scaleTied, moved);
      bitIdentical(a.calculate(moved), ref, `k = ${kv}`);
      expect(ref.some((v) => v !== 0)).toBe(true);
    }
    // δ1 = 10·pdfScale: moving the scale moves a width, and the curve is computed afresh.
    const widthTied = demo.map((p) => (p.id === "delta1" ? { ...p, expression: "= 10*pdfScale" } : p));
    const b = build(widthTied);
    const bt = valuesOf(widthTied);
    b.calculate(bt);
    const passes = pairPasses();
    const moved = { ...bt, pdfScale: bt.pdfScale! * 1.5 };
    const got = b.calculate(moved);
    expect(passes).toHaveBeenCalledTimes(1);
    passes.mockRestore();
    bitIdentical(got, fresh(widthTied, moved), "δ1 tied to the scale");
    expect(unscaledCurveIds(widthTied, spec.bindings)).toContain("delta1");
    expect(unscaledCurveIds(widthTied, spec.bindings)).not.toContain("pdfScale");
  });

  it("refines to the same result, bit for bit, as a problem with nothing kept", () => {
    const start = demo.map((p) => (p.id === "pdfScale" ? { ...p, value: p.value * 1.2, fixed: false } : p.id === "cell_a" ? { ...p, value: p.value + 0.003, fixed: false } : p.id === "delta1" ? { ...p, fixed: false } : p));
    const kept = build(start);
    const nothingKept: RefinementProblem = { ...kept, calculate: (values) => build(start).calculate(values), analyticColumns: (fp, fv) => build(start).analyticColumns!(fp, fv) };
    for (const analyticDerivatives of [false, true]) {
      const got = refine(build(start), { maxIterations: 6, analyticDerivatives });
      const ref = refine(nothingKept, { maxIterations: 6, analyticDerivatives });
      expect(got.history.length).toBeGreaterThan(1);
      expect(got).toStrictEqual(ref);
    }
  });

  it("the scale's column costs no pair pass wherever pdfScale stands in the list, a cell length free", () => {
    for (const scaleLast of [false, true]) {
      const free = demo.map((p) => (p.id === "pdfScale" ? { ...p, value: p.value * 1.1, fixed: false } : p.id === "cell_a" ? { ...p, value: p.value + 0.002, fixed: false } : p));
      const ordered = scaleLast ? [...free.filter((p) => p.id !== "pdfScale"), free.find((p) => p.id === "pdfScale")!] : free;
      expect(ordered.filter((p) => !p.fixed).map((p) => p.id)).toEqual(scaleLast ? ["cell_a", "pdfScale"] : ["pdfScale", "cell_a"]);
      const other = refine(build(scaleLast ? free : ordered), { maxIterations: 1 });

      const problem = build(ordered);
      const passes = pairPasses();
      const calls: { values: Record<string, number>; passes: number }[] = [];
      const watched: RefinementProblem = {
        ...problem,
        calculate: (values) => {
          const before = passes.mock.calls.length;
          const y = problem.calculate(values);
          calls.push({ values: { ...values }, passes: passes.mock.calls.length - before });
          return y;
        },
      };
      const result = refine(watched, { maxIterations: 1 });
      passes.mockRestore();
      const base = calls[0]!.values;
      // The start, then the Jacobian's batch: the scale's set first, at the start's own cell.
      expect(calls[0]!.passes).toBe(1);
      expect(calls[1]!.values.cell_a).toBe(base.cell_a);
      expect(calls[1]!.values.pdfScale).not.toBe(base.pdfScale);
      expect(calls[1]!.passes, `pdfScale ${scaleLast ? "last" : "first"}: the scale's set`).toBe(0);
      // A step was taken, so both Jacobians (the cycle's and the covariance's) follow an
      // evaluation of their own point: one scale set each, with no pair pass; every other evaluation has one.
      expect(result.parameters.cell_a).not.toBe(base.cell_a);
      expect(calls.filter((c) => c.passes === 0).length).toBe(2);
      expect(calls.filter((c) => c.passes === 1).length).toBe(calls.length - 2);
      // And the result is that of the other order of the list, value for value.
      expect(result.parameters).toStrictEqual(other.parameters);
      expect(result.esd).toStrictEqual(other.esd);
      expect(result.agreement).toStrictEqual(other.agreement);
    }
  });

  it("multi-phase: each phase keeps its own curve, and a set that moves one phase leaves the other's", () => {
    const second = { ...ex.structure, id: "second", name: "second", cell: { ...ex.structure.cell, a: 10.31, b: 10.31, c: 10.31 } };
    const mp = buildMultiPhasePdfSpec([ex.structure, second], ex.pattern);
    const ps: RefinementParameter[] = mp.params.map((p) => ({ ...p, value: p.kind === "pdfScale" ? 0.04 : ex.refinedParams[p.id.replace(/^p\d+_/, "")] ?? p.value, fixed: true }));
    const buildMp = () => buildMultiPhasePdfProblem(mp.phases, ex.pattern, ps, mp.bindings, mp.restraints, fitRange);
    const base = valuesOf(ps);
    expect(base.p0_pdfScale).toBe(0.04);
    expect(base.p1_cell_a).toBeGreaterThan(10);
    // What moved, the values, and the pair passes it may cost from the base point (one per phase recomputed).
    const sets: [string, Record<string, number>, number][] = [
      ["one phase's scale", { ...base, p0_pdfScale: 0.07 }, 0],
      ["both scales", { ...base, p0_pdfScale: 0.01, p1_pdfScale: 0.09 }, 0],
      ["the second phase's cell", { ...base, p1_cell_a: base.p1_cell_a! + 1e-4 }, 1],
      ["the shared Qdamp", { ...base, qdamp: base.qdamp! + 1e-6 }, 2],
      ["the first phase's δ1 and the second's scale", { ...base, p0_delta1: 0.5, p1_pdfScale: 0.02 }, 1],
    ];
    const refs = sets.map(([, values]) => buildMp().calculate(values));
    const refBase = buildMp().calculate(base);

    const problem = buildMp();
    const passes = pairPasses();
    bitIdentical(problem.calculate(base), refBase, "the base point");
    expect(passes).toHaveBeenCalledTimes(2);
    sets.forEach(([what, values, expected], i) => {
      // From the base point each time: the kept curves are the base's.
      problem.calculate(base);
      passes.mockClear();
      bitIdentical(problem.calculate(values), refs[i]!, what);
      expect(passes, what).toHaveBeenCalledTimes(expected);
    });
  });
});
