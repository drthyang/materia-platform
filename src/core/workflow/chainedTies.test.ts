/**
 * Ties that follow other ties, in the fit: B follows A and C follows B. The
 * derivative with respect to A moves C too. Only A's direct followers were in
 * the analytic columns of the PDF's occupancies and of the single crystal, and
 * no esd went past the first tie, so a fit could stop beside its minimum and
 * say it had converged.
 *
 * Every column is held to central differences of the calculated curve, and a
 * chain to the same model written with every row tied to A directly. Invented
 * structures.
 */
import { describe, expect, it } from "vitest";
import type { AtomSite, StructureModel } from "@/core/crystal/types";
import type { PdfPattern, PowderPattern, SingleCrystalDataset } from "@/core/diffraction/types";
import type { LinearRestraint, ParameterBinding, RefinementParameter, RefinementResult } from "@/core/refinement/types";
import { parseSymmetryOperation } from "@/core/crystal/symmetry";
import { esdsWithTies, resolveTies, tieDependence } from "@/core/refinement/constraints";
import { buildEsdMap } from "@/core/export/cif";
import { siteEsds, structureTable } from "@/agent/structureTable";
import { refine, type RefinementProblem } from "@/core/refinement/engine";
import { mulberry32 } from "@/core/refinement/multiStart";
import { buildMultiPhasePdfProblem, buildPdfProblem } from "@/core/workflow/pdf";
import { buildPowderProblem } from "@/core/workflow/powder";
import { buildMultiPhasePowderProblem } from "@/core/workflow/multiPhase";
import { buildSingleCrystalRefinementProblem, refineSingleCrystal, singleCrystalRefinementComparison } from "@/core/workflow/singleCrystalRefinement";
import { bondEsds } from "@/core/workflow/bondEsds";
import { readCorrelations } from "@/core/diagnostics/correlationGuard";

const T = 120_000;
const site = (label: string, element: string, position: readonly [number, number, number], occupancy: number, bIso: number): AtomSite => ({ label, element, position: [...position] as [number, number, number], occupancy, adp: { kind: "isotropic", bIso } });
const POSITIONS = [[0.03, 0.06, 0.02], [0.31, 0.62, 0.4], [0.7, 0.15, 0.85], [0.55, 0.4, 0.1], [0.2, 0.85, 0.62]] as const;
const NAMES = ["A", "B", "C", "D", "E"] as const;
/** Five atoms; the first four on one site when `shared`. */
const structure = (o: { readonly occupancy?: readonly number[]; readonly b?: readonly number[]; readonly shared?: boolean } = {}): StructureModel => ({
  id: "s", name: "s", cell: { a: 5, b: 6.3, c: 7.1, alpha: 90, beta: 90, gamma: 90 },
  spaceGroup: { hermannMauguin: "P 1", operations: [parseSymmetryOperation("x,y,z")] },
  sites: ["Fe", "Co", "Mn", "Ni", "O"].map((el, i) => site(NAMES[i]!, el, o.shared && i < 4 ? POSITIONS[0] : POSITIONS[i]!, o.occupancy?.[i] ?? 1, o.b?.[i] ?? 0.5)),
});

const row = (id: string, kind: RefinementParameter["kind"], value: number, expression?: string): RefinementParameter => ({ id, label: id, kind, value, initialValue: value, fixed: !!expression, ...(expression ? { expression } : {}) });
/** Rows "a".."d" of one kind on the atoms A..D, with these ties; tied rows at their value. */
function rowsOf(kind: "bIso" | "occupancy", start: number, ties: Readonly<Record<string, string>>): { params: RefinementParameter[]; bindings: ParameterBinding[] } {
  const raw = ["a", "b", "c", "d"].map((id) => row(id, kind, start, ties[id]));
  const v = resolveTies(raw, Object.fromEntries(raw.map((p) => [p.id, p.value])));
  return { params: raw.map((p) => ({ ...p, value: v[p.id]! })), bindings: NAMES.slice(0, 4).map((label, i) => ({ parameterId: "abcd"[i]!, kind, targetId: "s", targetKey: label })) };
}
interface Chain { readonly name: string; readonly chain: Readonly<Record<string, string>>; readonly direct: Readonly<Record<string, string>> }
/** Chains of 2, 3 and 4 rows after "a", the last with a sum; and each as ties to "a". */
const LINEAR: readonly Chain[] = [
  { name: "2: b = a, c = b", chain: { b: "= a", c: "= b" }, direct: { b: "= a", c: "= a" } },
  { name: "3: b = 0.5a, c = 1 − b, d = 2c", chain: { b: "= 0.5*a", c: "= -1*b+1", d: "= 2*c" }, direct: { b: "= 0.5*a", c: "= -0.5*a+1", d: "= -1*a+2" } },
];
const SUMS: readonly Chain[] = [
  { name: "the review's: b = a, c = 1 − (a + b)", chain: { b: "= a", c: "= 1-sum(a,b)" }, direct: { b: "= a", c: "= -2*a+1" } },
  { name: "4: b = a, c = 1 − (a + b), d = 0.5(b + c)", chain: { b: "= a", c: "= 1-sum(a,b)", d: "= 0.5*sum(b,c)" }, direct: { b: "= a", c: "= -2*a+1", d: "= -0.5*a+0.5" } },
  { name: "rows in the other order: b = c, c = d, d = a", chain: { b: "= c", c: "= d", d: "= a" }, direct: { b: "= a", c: "= a", d: "= a" } },
];

const isFree = (p: RefinementParameter): boolean => !p.fixed && !p.expression;
/** ∂calc/∂p by central differences with Richardson's step, and what the problem gives the engine: its analytic column, else null. */
function columns(problem: RefinementProblem, id: string): { analytic: Float64Array | null; numeric: Float64Array } {
  const free = problem.parameters.filter(isFree);
  const base = Object.fromEntries(problem.parameters.map((p) => [p.id, p.value]));
  const at = (h: number): Float64Array => { const [f, b] = [1, -1].map((s) => problem.calculate({ ...base, [id]: base[id]! + s * h })); return f!.map((v, i) => (v - b![i]!) / (2 * h)); };
  const [h1, h2] = [at(1e-3), at(5e-4)];
  const got = problem.analyticColumns?.(free, free.map((p) => p.value)) ?? free.map(() => null);
  return { analytic: got[free.findIndex((p) => p.id === id)] ?? null, numeric: h2.map((v, i) => (4 * v - h1[i]!) / 3) };
}
/** |analytic − numeric| over |numeric|. */
const off = (a: Float64Array, n: Float64Array): number => Math.sqrt(a.reduce((t, v, i) => t + (v - n[i]!) ** 2, 0) / n.reduce((t, v) => t + v * v, 0));

// ── the four kinds of problem ────────────────────────────────────────────────

const pdfPattern: PdfPattern = { id: "p", name: "p", scatteringType: "neutron", points: Array.from({ length: 300 }, (_, i) => ({ r: 1.5 + 0.03 * i, gObs: 0 })), qdamp: 0.03, qbroad: 0.01 };
const pdfRows = (): { params: RefinementParameter[]; bindings: ParameterBinding[] } => ({
  params: [{ ...row("pscale", "pdfScale", 1), min: 0 }], bindings: [{ parameterId: "pscale", kind: "pdfScale", targetId: "p" }],
});
const powderPattern: PowderPattern = { id: "w", name: "w", xUnit: "twoTheta", radiation: { kind: "neutron", wavelength: 1.5 }, points: Array.from({ length: 400 }, (_, i) => ({ x: 15 + 0.2 * i, yObs: 100, sigma: 10 })) };
const crystal: SingleCrystalDataset = {
  id: "x", name: "x", radiation: { kind: "neutron", wavelength: 1.1 },
  reflections: Array.from({ length: 5 * 9 * 9 }, (_, i) => [Math.floor(i / 81), (Math.floor(i / 9) % 9) - 4, (i % 9) - 4] as const).filter(([h, k, l]) => (h || k || l) && Math.hypot(h / 5, k / 6.3, l / 7.1) < 0.7).map(([h, k, l]) => ({ h, k, l, iObs: 100, sigma: 1 })),
};
const scaleRow = (value = 1): RefinementParameter => ({ ...row("scale", "scale", value), min: 0 });
const scaleOn = (targetId: string): ParameterBinding => ({ parameterId: "scale", kind: "scale", targetId });

type Kind = "bIso" | "occupancy";
const PROBLEMS: Readonly<Record<string, (kind: Kind, ties: Readonly<Record<string, string>>, start: number) => RefinementProblem>> = {
  "PDF": (kind, ties, start) => { const r = rowsOf(kind, start, ties); const g = pdfRows(); return buildPdfProblem(structure({ shared: kind === "occupancy" }), pdfPattern, [...g.params, ...r.params], [...g.bindings, ...r.bindings]); },
  "single crystal": (kind, ties, start) => { const r = rowsOf(kind, start, ties); return buildSingleCrystalRefinementProblem(structure(), crystal, [scaleRow(4), ...r.params], [scaleOn("s"), ...r.bindings]); },
  "powder": (kind, ties, start) => { const r = rowsOf(kind, start, ties); return buildPowderProblem(structure(), powderPattern, [scaleRow(), ...r.params], [scaleOn("s"), ...r.bindings]); },
  "powder, two phases": (kind, ties, start) => {
    const r = rowsOf(kind, start, ties);
    const second: StructureModel = { ...structure(), id: "t", cell: { ...structure().cell, a: 5.4 } };
    return buildMultiPhasePowderProblem([{ structure: structure(), id: "s" }, { structure: second, id: "t" }], powderPattern, [scaleRow(), ...r.params], [scaleOn("s"), scaleOn("t"), ...r.bindings]);
  },
};

describe("∂calc/∂a with every row that follows a, however far", () => {
  for (const [what, build] of Object.entries(PROBLEMS)) for (const kind of ["occupancy", "bIso"] as const) for (const c of [...LINEAR, ...SUMS]) {
    it(`${what}, ${kind}, ${c.name}`, () => {
      const problem = build(kind, c.chain, 0.3);
      const { analytic, numeric } = columns(problem, "a");
      // No analytic column: the engine takes differences of this curve, which every tie is in.
      if (analytic) expect(off(analytic, numeric)).toBeLessThan(2e-4);
      // The chain is the same curve, and the same column, as the direct ties.
      const direct = build(kind, c.direct, 0.3);
      const base = (p: RefinementProblem): Record<string, number> => Object.fromEntries(p.parameters.map((q) => [q.id, q.value]));
      expect(off(problem.calculate(base(problem)), direct.calculate(base(direct)))).toBeLessThan(1e-12);
      expect(off(numeric, columns(direct, "a").numeric)).toBeLessThan(1e-7);
      expect(numeric.some((v) => Math.abs(v) > 1e-6)).toBe(true);
    });
  }

  it("the PDF's blocks, computed apart for the parallel fit, and the sampler's gradient have the same column", () => {
    const problem = PROBLEMS.PDF!("occupancy", SUMS[0]!.chain, 0.3) as ReturnType<typeof buildPdfProblem>;
    const free = problem.parameters.filter(isFree);
    const values = free.map((p) => p.value);
    const whole = problem.analyticColumns!(free, values);
    const joined = problem.split.finishColumns(free, problem.split.analyticBlock(free, values));
    whole.forEach((c, i) => expect(joined[i]).toEqual(c));
    const shifted = values.map((v, i) => (free[i]!.id === "a" ? v + 0.05 : v));
    const chi2 = (d: number): number => problem.gradChi2(free, shifted.map((v, i) => (free[i]!.id === "a" ? v + d : v))).chi2;
    const at = free.findIndex((p) => p.id === "a");
    const numeric = (chi2(1e-4) - chi2(-1e-4)) / 2e-4;
    expect(problem.gradChi2(free, shifted).grad[at]! / numeric).toBeCloseTo(1, 5);
  });

  it("the fits that offer no analytic column take differences of a curve that has every tie: nuclear and magnetic, several PDF phases", () => {
    const r = rowsOf("bIso", 0.3, LINEAR[0]!.chain);
    const total = buildSingleCrystalRefinementProblem(structure(), crystal, [scaleRow(4), ...r.params], [scaleOn("s"), ...r.bindings], (state) => state.nuclear);
    expect(total.analyticColumns).toBeUndefined();
    const phases = buildMultiPhasePdfProblem([{ structure: structure(), id: "s" }], pdfPattern, [...pdfRows().params, ...r.params], [...pdfRows().bindings, ...r.bindings]);
    expect(phases.analyticColumns).toBeUndefined();
    for (const problem of [total, phases]) {
      const base = Object.fromEntries(problem.parameters.map((p) => [p.id, p.value]));
      const moved = problem.calculate({ ...base, a: 0.4 });
      expect(off(moved, problem.calculate({ ...base, a: 0.4, b: 0.4, c: 0.4 }))).toBe(0);
      expect(off(moved, problem.calculate(base))).toBeGreaterThan(1e-5);
    }
  });

  it("a magnitude tie on a row that follows a: finite differences, not a column without it", () => {
    const ties = { b: "= a", c: "= hypot(b, d)" };
    for (const what of ["PDF", "single crystal"] as const) for (const kind of ["occupancy", "bIso"] as const) {
      expect(columns(PROBLEMS[what]!(kind, ties, 0.3), "a").analytic, `${what}, ${kind}`).toBeNull();
    }
  });

  it("a restraint on a tied row moves with the rows it follows", () => {
    const r = rowsOf("occupancy", 0.3, SUMS[0]!.chain);
    const g = pdfRows();
    const restraint: LinearRestraint = { id: "r", label: "r", terms: [{ parameterId: "c", coefficient: 2 }, { parameterId: "d", coefficient: 1 }], target: 0.7, sigma: 0.01 };
    const problem = buildPdfProblem(structure({ shared: true }), pdfPattern, [...g.params, ...r.params], [...g.bindings, ...r.bindings], [restraint]);
    const { analytic, numeric } = columns(problem, "a");
    expect(numeric[numeric.length - 1]).toBeCloseTo(-4, 8);
    expect(analytic![analytic!.length - 1]).toBeCloseTo(-4, 12);
  });
});

// ── whole fits ───────────────────────────────────────────────────────────────

const gaussian = (random: () => number): number => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
/** Single-crystal data of the model with these B's, with noise. */
function measured(b: readonly number[], seed: number): SingleCrystalDataset {
  const random = mulberry32(seed);
  const rows = singleCrystalRefinementComparison(structure({ b }), crystal, [scaleRow(4)], [scaleOn("s")]).rows;
  return { ...crystal, reflections: rows.map((r) => { const sigma = 0.03 * r.fcSq + 2; return { h: r.h, k: r.k, l: r.l, iObs: r.fcSq + sigma * gaussian(random), sigma }; }) };
}
const fit = (ties: Readonly<Record<string, string>>, data: SingleCrystalDataset, start = 0.8): { result: RefinementResult; params: RefinementParameter[] } => {
  const r = rowsOf("bIso", start, ties);
  const params = [scaleRow(3), ...r.params];
  return { params, result: refineSingleCrystal(structure(), data, params, [scaleOn("s"), ...r.bindings], { maxIterations: 50, convergenceTolerance: 1e-12, shiftTolerance: 0.05, analyticDerivatives: true }) };
};

describe("a fit along a chain is the fit with direct ties", () => {
  it.each([LINEAR[0]!, SUMS[2]!])("single crystal, B's, $name: the same path, values, esds and correlations", ({ chain, direct }) => {
    const data = measured([0.5, 0.5, 0.5, 0.5, 0.7], 3);
    const [x, y] = [fit(chain, data), fit(direct, data)];
    expect(x.result.status).toBe("converged");
    expect(x.result.history.length).toBe(y.result.history.length);
    x.result.history.forEach((h, i) => expect(h.agreement.rWeighted!).toBeCloseTo(y.result.history[i]!.agreement.rWeighted!, 12));
    for (const id of ["scale", "a", "b", "c", "d"]) expect(x.result.parameters[id]!, id).toBeCloseTo(y.result.parameters[id]!, 10);
    const [ex, ey] = [esdsWithTies(x.params, x.result), esdsWithTies(y.params, y.result)];
    for (const id of ["scale", "a", "b", "c", "d"]) expect(ex[id]!, `esd ${id}`).toBeCloseTo(ey[id]!, 10);
    expect(x.result.diagnostics?.moderateCorrelations?.length).toBe(y.result.diagnostics?.moderateCorrelations?.length);
  }, T);

  it("PDF, occupancies, the review's chain: the same values and esds", () => {
    const at = (ties: Readonly<Record<string, string>>): { params: RefinementParameter[]; result: RefinementResult } => {
      const g = pdfRows();
      const truth = rowsOf("occupancy", 0.35, ties);
      const make = (r: ReturnType<typeof rowsOf>, pattern: PdfPattern): RefinementProblem => buildPdfProblem(structure({ shared: true }), pattern, [...g.params, ...r.params], [...g.bindings, ...r.bindings]);
      const exact = make(truth, pdfPattern);
      const y = exact.calculate(Object.fromEntries(exact.parameters.map((p) => [p.id, p.value])));
      const random = mulberry32(5);
      const pattern: PdfPattern = { ...pdfPattern, points: pdfPattern.points.map((p, i) => ({ r: p.r, gObs: y[i]! + 0.02 * gaussian(random) })) };
      const problem = make(rowsOf("occupancy", 0.2, ties), pattern);
      return { params: [...problem.parameters], result: refine(problem, { maxIterations: 60, analyticDerivatives: true }) };
    };
    const [x, y] = [at(SUMS[0]!.chain), at(SUMS[0]!.direct)];
    const [ex, ey] = [esdsWithTies(x.params, x.result), esdsWithTies(y.params, y.result)];
    for (const id of ["a", "b", "c"]) {
      expect(x.result.parameters[id]!, id).toBeCloseTo(y.result.parameters[id]!, 9);
      expect(ex[id]! / ey[id]!, `esd ${id}`).toBeCloseTo(1, 8);
    }
    expect(ex.c! / ex.a!).toBeCloseTo(2, 8);
  });
});

describe("esds along a chain", () => {
  /** y = a·x + b's and c's and d's own curves: linear, so the covariance is exact. */
  const linear = (params: RefinementParameter[], noise: number, seed: number): RefinementProblem => {
    const curves: Readonly<Record<string, (i: number) => number>> = { a: () => 1, b: (i) => i / 10, c: (i) => Math.sin(i), d: (i) => Math.cos(i / 3), e: (i) => (i % 5) / 5 };
    const calc = (v: Readonly<Record<string, number>>): Float64Array => { const r = resolveTies(params, v); return Float64Array.from({ length: 60 }, (_, i) => Object.entries(curves).reduce((t, [id, f]) => t + (r[id] ?? 0) * f(i), 0)); };
    const random = mulberry32(seed);
    const observations = calc(Object.fromEntries(params.map((p) => [p.id, p.value]))).map((v) => v + noise * gaussian(random));
    return { parameters: params, observations, weights: new Float64Array(60).fill(1 / noise ** 2), calculate: calc };
  };
  const chained = [row("a", "bIso", 0.3), row("b", "bIso", 0.3, "= a"), row("c", "bIso", 0.4, "= 1-sum(a,b)"), row("d", "bIso", 0.3, "= b"), row("e", "bIso", 0.2)];

  it("a; b = a; c = 1 − (a + b); d = b: σ(c) = 2σ(a), σ(d) = σ(a)", () => {
    const result = refine(linear(chained, 0.05, 2));
    const esd = esdsWithTies(chained, result);
    expect(esd.b).toBe(result.esd.a);
    expect(esd.d).toBe(result.esd.a);
    expect(esd.c! / result.esd.a!).toBeCloseTo(2, 12);
  });

  it("through two free rows, against the scatter of 400 noisy sets", () => {
    // f = 0.5·c − reads c = 1 − (a + e); g = a − … through f: covariances and signs both count.
    const params = [row("a", "bIso", 0.3), row("e", "bIso", 0.2), row("b", "bIso", 0.5, "= 1-sum(a,e)"), row("c", "bIso", 0.8, "= sum(b,a)"), row("d", "bIso", -0.4, "= -0.5*c")];
    const found: Record<string, number[]> = { a: [], e: [], b: [], c: [], d: [] };
    const said: Record<string, number[]> = { a: [], e: [], b: [], c: [], d: [] };
    for (let seed = 1; seed <= 400; seed++) {
      const result = refine(linear(params, 0.05, seed));
      const esd = esdsWithTies(params, result);
      for (const id of Object.keys(found)) { found[id]!.push(result.parameters[id]!); said[id]!.push(esd[id] ?? NaN); }
    }
    for (const id of Object.keys(found)) {
      const mean = found[id]!.reduce((a, b) => a + b, 0) / 400;
      const scatter = Math.sqrt(found[id]!.reduce((a, b) => a + (b - mean) ** 2, 0) / 399);
      const esd = Math.sqrt(said[id]!.reduce((a, b) => a + b * b, 0) / 400);
      expect(esd / scatter, `${id}: esd ${esd}, scatter ${scatter}`).toBeGreaterThan(0.88);
      expect(esd / scatter, `${id}: esd ${esd}, scatter ${scatter}`).toBeLessThan(1.12);
    }
    // c = 1 − e whatever a is.
    const one = refine(linear(params, 0.05, 1));
    expect(esdsWithTies(params, one).c! / one.esd.e!).toBeCloseTo(1, 10);
  }, T);

  it("single crystal, three B's in a chain, 60 noisy sets: the esd is the scatter, and the mean the truth", () => {
    const b: number[] = [];
    const esds: number[] = [];
    for (let seed = 1; seed <= 60; seed++) {
      const { result, params } = fit(LINEAR[0]!.chain, measured([0.5, 0.5, 0.5, 0.5, 0.5], seed));
      expect(result.status).toBe("converged");
      b.push(result.parameters.c!);
      esds.push(esdsWithTies(params, result).c!);
    }
    const mean = b.reduce((x, y) => x + y, 0) / b.length;
    const scatter = Math.sqrt(b.reduce((x, y) => x + (y - mean) ** 2, 0) / (b.length - 1));
    const esd = Math.sqrt(esds.reduce((x, y) => x + y * y, 0) / esds.length);
    expect(Math.abs(mean - 0.5)).toBeLessThan((4 * scatter) / Math.sqrt(b.length));
    expect(esd / scatter).toBeGreaterThan(0.75);
    expect(esd / scatter).toBeLessThan(1.3);
  }, T);

  it("two rows that one chain holds to the same free rows are not reported as a correlated pair", () => {
    const params = [row("a", "occupancy", 0.3), row("e", "occupancy", 0.2), row("b", "occupancy", 0.3, "= a"), row("c", "occupancy", 0.5, "= 1-sum(b,e)")];
    const result = { esd: {}, diagnostics: { highCorrelations: [{ parameterIdA: "a", parameterIdB: "e", coefficient: 0.99 }] } } as unknown as RefinementResult;
    expect(readCorrelations(result, params).correlated).toEqual([]);
    expect(readCorrelations(result, params.slice(0, 2)).correlated).toHaveLength(1);
  });

  it("a restraint or a sum that comes down to nothing on a row does not exempt its pairs", () => {
    // d = 1 − b and c = b: c + d + e = 1 + e, whatever a is.
    const params = [row("a", "occupancy", 0.3), row("e", "occupancy", 0.2), row("b", "occupancy", 0.3, "= a"), row("c", "occupancy", 0.3, "= b"), row("d", "occupancy", 0.7, "= -1*b+1")];
    const restraint: LinearRestraint = { id: "r", label: "r", target: 1.2, sigma: 0.01, terms: ["c", "d", "e"].map((parameterId) => ({ parameterId, coefficient: 1 })) };
    const result = { esd: {}, diagnostics: { highCorrelations: [{ parameterIdA: "a", parameterIdB: "e", coefficient: -0.9999 }] } } as unknown as RefinementResult;
    expect(readCorrelations(result, params, [restraint]).correlated).toHaveLength(1);
    // One that does touch both still holds them together.
    expect(readCorrelations(result, params, [{ ...restraint, terms: restraint.terms.slice(1) }]).correlated).toEqual([]);
    // Cancelled but for rounding: 0.1·b + 0.2·b − 0.3·b.
    const rounding = tieDependence([row("a", "bIso", 1), row("b", "bIso", 0.1, "= 0.1*a"), row("c", "bIso", 0.2, "= 0.2*a"), row("d", "bIso", -0.3, "= -0.3*a"), row("f", "bIso", 0, "= sum(b, c, d)")]);
    expect(rounding.of.get("f")).toEqual([]);
    expect(rounding.followers.get("a")!.map((x) => x.id)).toEqual(["b", "c", "d"]);
  });

  it("two modes of one atom that follow the same row add before they are squared, in the structure table and the CIF", () => {
    // Along (½, ½, 0) and (½, −½, 0), both at √2·a: the atom moves along x alone, by √2·a.
    const r2 = Math.SQRT2;
    const params = [{ ...row("a", "positionShift", 0.01), esd: 0.01 }, { ...row("m1", "positionShift", 0.01, "= a"), esd: 0.01 }, { ...row("m2", "positionShift", 0.01, "= m1"), esd: 0.01 }];
    const bindings: ParameterBinding[] = [[1 / r2, 1 / r2, 0], [1 / r2, -1 / r2, 0]].map((axis, i) => ({ parameterId: `m${i + 1}`, kind: "positionShift", targetId: "s", targetKey: "B", axis: axis as [number, number, number] }));
    const table = structureTable(structure(), 0, params, bindings, { a: 0.01 });
    const [x, y] = siteEsds(table, "B")!.position;
    expect(x).toBeCloseTo(0.01 * r2, 12);
    expect(y).toBeUndefined();
    const pos = buildEsdMap(params, bindings).pos.get("B")!;
    expect(pos[0]).toBeCloseTo(0.01 * r2, 12);
    expect(pos[1]).toBeCloseTo(0, 12);
    // The same for a tensor's modes, U11 and U22 from one row: U_eq's esd is of their sum.
    const aniso: StructureModel = { ...structure(), sites: structure().sites.map((x2) => (x2.label === "B" ? { ...x2, adp: { kind: "anisotropic" as const, uAniso: [0.01, 0.01, 0.01, 0, 0, 0] as const } } : x2)) };
    const u = [row("u", "uAniso", 0.01), row("v", "uAniso", 0.01, "= u")];
    const ub: ParameterBinding[] = [{ parameterId: "u", kind: "uAniso", targetId: "s", targetKey: "B", uBasis: [1, 0, 0, 0, 0, 0] }, { parameterId: "v", kind: "uAniso", targetId: "s", targetKey: "B", uBasis: [0, 1, 0, 0, 0, 0] }];
    expect(siteEsds(structureTable(aniso, 0, u, ub, { u: 0.003 }), "B")!.value.adpEsd).toBeCloseTo(0.002, 12);
    // One that follows two refined rows has its own, from their covariance: it is used whole.
    const two = [row("a", "positionShift", 0), row("e", "positionShift", 0), row("m", "positionShift", 0, "= sum(a, e)")];
    const along: ParameterBinding[] = [{ parameterId: "m", kind: "positionShift", targetId: "s", targetKey: "B", axis: [1, 0, 0] }];
    expect(siteEsds(structureTable(structure(), 0, two, along, { a: 0.003, e: 0.004, m: 0.001 }), "B")!.position[0]).toBeCloseTo(0.001, 12);
    // Two that follow the same combination, or a multiple of it, move together too: 0.00104 along (½, ½) and (½, −½) is √2·0.00104 along x.
    for (const [second, factor] of [["= m1", 1], ["= sum(a, e)", 1], ["= -0.5*sum(a, e)", -0.5]] as const) {
      const both = [row("a", "positionShift", 0), row("e", "positionShift", 0), row("m1", "positionShift", 0, "= sum(a, e)"), row("m2", "positionShift", 0, second)];
      const e = { a: 0.003, e: 0.004, m1: 0.00104, m2: 0.00104 * Math.abs(factor) };
      const [px, py] = siteEsds(structureTable(structure(), 0, both, bindings, e), "B")!.position;
      expect(px).toBeCloseTo((0.00104 * (1 + factor)) / r2, 12);
      expect(py ?? 0).toBeCloseTo((0.00104 * (1 - factor)) / r2, 12);
      const cif = buildEsdMap(both.map((p) => ({ ...p, esd: e[p.id as keyof typeof e] })), bindings).pos.get("B")!;
      expect([cif[0], cif[1]]).toEqual([px ?? 0, py ?? 0].map((v) => expect.closeTo(v, 12)));
    }
    // Rows that refine on their own add in quadrature, as before.
    const own = params.slice(1).map(({ expression: _e, ...p }) => ({ ...p, fixed: false }));
    const [ox, oy] = siteEsds(structureTable(structure(), 0, own, bindings, { m1: 0.01, m2: 0.01 }), "B")!.position;
    expect([ox, oy].map((v) => v!.toFixed(12))).toEqual(["0.010000000000", "0.010000000000"]);
  });

  it("a bond between two atoms that move together along a chain has no esd from it", () => {
    const params = [row("x1", "positionShift", 0.01), row("x2", "positionShift", 0.01, "= x1"), row("x3", "positionShift", 0.01, "= x2")];
    const bindings: ParameterBinding[] = ["A", "B", "C"].map((label, i) => ({ parameterId: `x${i + 1}`, kind: "positionShift", targetId: "s", targetKey: label, axis: [1, 0, 0] }));
    const between = (a: string, b: string) => (m: StructureModel): { from: string; to: string; distance: number }[] => {
      const [p, q] = [a, b].map((l) => m.sites.find((s) => s.label === l)!.position);
      return [{ from: a, to: b, distance: Math.hypot((p![0]! - q![0]!) * 5, (p![1]! - q![1]!) * 6.3, (p![2]! - q![2]!) * 7.1) }];
    };
    for (const to of ["B", "C"]) expect([...bondEsds(structure(), bindings, params, { x1: 0.002 }, between("A", to)).values()][0]).toBeCloseTo(0, 12);
    expect([...bondEsds(structure(), bindings, params, { x1: 0.002 }, between("C", "D")).values()][0]).toBeGreaterThan(0.001);
  });
});
