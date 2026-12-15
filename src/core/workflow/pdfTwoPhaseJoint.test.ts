/**
 * The joint two-phase fit (pdfTwoPhaseJoint.ts): its analytic Jacobian against
 * finite differences of its own model, and the density hook. The known-answer
 * checks are in xiBenchmark.test.ts.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { build_pdf_model, fit_two_phase_correlation_length, parse_pdf_data, parse_structure } from "@/mcp/tools";
import type { LinearRestraint, RefinementParameter } from "@/core/refinement/types";
import type { PdfPattern } from "@/core/diffraction/types";
import { refine } from "@/core/refinement/engine";
import { pdfCurves } from "@/core/workflow/pdf";
import { buildJointTwoPhaseProblem, CROSSOVER_FORM_CAUTION, droppedDirectionWarnings, formDeltaChi2, formsNote, jointFromTwoStarts, jointTwoPhaseFit, localStructureParameters, type JointTwoPhaseFit, type JointTwoPhaseOptions } from "./pdfTwoPhaseJoint";
import { B2_P4MM_CIF, B2_SPLIT_PM3M_CIF } from "@/testSupport/xiBenchmark";

// The engine's refine, watched (it runs as it is): the joint fit must ask it for the analytic columns.
vi.mock("@/core/refinement/engine", async (original) => {
  const engine = await original<typeof import("@/core/refinement/engine")>();
  return { ...engine, refine: vi.fn(engine.refine) };
});

const text = readFileSync(new URL("./fixtures/xi-benchmark/xi10_clean.gr", import.meta.url), "utf8");
const { pattern } = parse_pdf_data({ text, filename: "xi10_clean.gr" });
const { structure } = parse_structure({ cif: B2_P4MM_CIF });
const built = build_pdf_model({ structure, pattern });
const RANGE = { min: 1.5, max: 12 };

/** The average's rows: the benchmark's free set, Q_broad free too when asked (a shared row with a column through G_loc). */
function averageRows(freeQbroad: boolean): RefinementParameter[] {
  const free = new Set(["pdfScale", "cell_a", "cell_c", "B_Ni1", "B_Fe1", "pos_Fe1_0", ...(freeQbroad ? ["qbroad"] : [])]);
  const value: Record<string, number> = { qdamp: 0.03, qbroad: 0.01, pos_Fe1_0: 0.02 };
  return built.parameters.map((p) => ({ ...p, value: value[p.id] ?? p.value, initialValue: value[p.id] ?? p.value, fixed: !free.has(p.id) }));
}

/** A local model that differs from the average in its shift, an ADP and c (a separate structure as the problem sees it). */
function localRows(avg: readonly RefinementParameter[]): RefinementParameter[] {
  return localStructureParameters(avg, avg.map((p) => ({ ...p })), { pos_Fe1_0: 0.04, B_Fe1: 0.3, cell_c: 2.92 });
}

function check(form: "exp" | "sphere", opts: Partial<JointTwoPhaseOptions>, freeQbroad = false): void {
  const avg = averageRows(freeQbroad);
  const built2 = buildJointTwoPhaseProblem(
    { structure, pattern, parameters: avg, bindings: built.bindings },
    { structure, parameters: localRows(avg), bindings: built.bindings },
    RANGE,
    { form, start: { length: form === "exp" ? 6 : 20, amplitude: 1.4 }, ...opts },
  );
  const { problem } = built2;
  const free = problem.parameters.filter((p) => !p.fixed);
  const values: Record<string, number> = Object.fromEntries(problem.parameters.map((p) => [p.id, p.value]));
  const columns = problem.analyticColumns!(free, free.map((p) => values[p.id]!));
  // The length and a always have their own columns.
  expect(columns[free.findIndex((p) => p.id === built2.lengthId)]).not.toBeNull();
  expect(columns[free.findIndex((p) => p.id === built2.fractionId)]).not.toBeNull();
  let checked = 0;
  free.forEach((p, j) => {
    const col = columns[j];
    if (!col) return;
    const h = 1e-5 * Math.max(Math.abs(values[p.id]!), 1e-2);
    const up = problem.calculate({ ...values, [p.id]: values[p.id]! + h });
    const down = problem.calculate({ ...values, [p.id]: values[p.id]! - h });
    let num = 0, den = 0;
    for (let i = 0; i < built2.problem.dataLength!; i++) {
      const fd = (up[i]! - down[i]!) / (2 * h);
      num += (col[i]! - fd) ** 2;
      den += fd * fd;
    }
    expect(Math.sqrt(num / den), `${form} ${p.id}`).toBeLessThan(1e-4);
    checked++;
  });
  expect(checked).toBeGreaterThanOrEqual(4);
}

describe("the joint fit's analytic Jacobian against finite differences", () => {
  it.each(["exp", "sphere"] as const)("%s: the average's rows, the length and a; the local rows held", (form) => check(form, { localRows: "hold" }));
  it.each(["exp", "sphere"] as const)("%s: with the local structure's rows free", (form) => check(form, { localRows: "free" }));
  it("with a shared row free (Q_broad), whose column runs through G_loc too", () => check("exp", { localRows: "free" }, true));
  it("with G_loc on the average's density (rows that move a density fall back to finite differences)", () => check("exp", { rho0: "average", localRows: "free" }));
});

describe("the density hook", () => {
  it("moves G_loc's baseline onto the average's density, and nothing else", () => {
    const avg = averageRows(false);
    const a = avg.find((p) => p.id === "cell_a")!.value;
    const c = avg.find((p) => p.id === "cell_c")!.value;
    // The local cell 1 % longer in a: its own density is the average's over 1.01².
    const local = localStructureParameters(avg, avg.map((p) => ({ ...p })), { cell_a: a * 1.01 });
    const at = (rho0: "local" | "average"): Float64Array => {
      const b = buildJointTwoPhaseProblem({ structure, pattern, parameters: avg, bindings: built.bindings }, { structure, parameters: local, bindings: built.bindings }, RANGE, { form: "exp", start: { length: 1e6, amplitude: 1 }, rho0 });
      return b.problem.calculate(Object.fromEntries(b.problem.parameters.map((p) => [p.id, p.value])));
    };
    const own = at("local");
    const shared = at("average");
    const s = avg.find((p) => p.kind === "pdfScale")!.value;
    const rhoAvg = 2 / (a * a * c);
    const rhoLoc = rhoAvg / (1.01 * 1.01);
    let worst = 0;
    pattern.points.forEach((pt, i) => {
      if (pt.r < RANGE.min || pt.r > RANGE.max) return;
      const expected = Math.exp(-pt.r / 1e6) * -s * Math.exp(-0.5 * (0.03 * pt.r) ** 2) * 4 * Math.PI * pt.r * (rhoAvg - rhoLoc);
      worst = Math.max(worst, Math.abs(shared[i]! - own[i]! - expected));
    });
    expect(worst).toBeLessThan(1e-10);
  });
});

describe("the local structure's shared rows", () => {
  it("are taken at the average's values, so the columns match finite differences when the local's Q_damp and δ differ", () => {
    const avg = averageRows(false);
    // A local with its own Q_damp and δ2, held: the joint fit must evaluate it at the average's.
    const local = localRows(avg).map((p) => (p.kind === "qdamp" ? { ...p, value: 0.05 } : p.kind === "delta2" ? { ...p, value: 2 } : p));
    const b = buildJointTwoPhaseProblem({ structure, pattern, parameters: avg, bindings: built.bindings }, { structure, parameters: local, bindings: built.bindings }, RANGE, { form: "exp", start: { length: 6, amplitude: 1.4 }, localRows: "free" });
    const free = b.problem.parameters.filter((p) => !p.fixed);
    const values: Record<string, number> = Object.fromEntries(b.problem.parameters.map((p) => [p.id, p.value]));
    const columns = b.problem.analyticColumns!(free, free.map((p) => values[p.id]!));
    free.forEach((p, j) => {
      const col = columns[j];
      if (!col || !p.id.startsWith(b.localPrefix)) return;
      const h = 1e-5 * Math.max(Math.abs(values[p.id]!), 1e-2);
      const up = b.problem.calculate({ ...values, [p.id]: values[p.id]! + h });
      const down = b.problem.calculate({ ...values, [p.id]: values[p.id]! - h });
      let num = 0, den = 0;
      for (let i = 0; i < b.problem.dataLength!; i++) {
        const fd = (up[i]! - down[i]!) / (2 * h);
        num += (col[i]! - fd) ** 2;
        den += fd * fd;
      }
      expect(Math.sqrt(num / den), p.id).toBeLessThan(1e-4);
    });
  });
});

describe("the joint fit runs on its analytic columns, with an average restraint and the local rows free", () => {
  // A G(r) of known ξ = 6 Å, built here from the PDF calculator's two curves and γ = exp(−r/ξ), a = 0.8, with
  // white noise (σ = 0.02): a split-site Pm-3m average and a P4mm local structure, over 1.5–20 Å.
  const sA = parse_structure({ cif: B2_SPLIT_PM3M_CIF }).structure;
  const bA = build_pdf_model({ structure: sA, pattern });
  const WINDOW = { min: 1.5, max: 20 };
  const set = (rows: readonly RefinementParameter[], v: Record<string, number>, free: string[]): RefinementParameter[] =>
    rows.map((p) => ({ ...p, value: v[p.id] ?? p.value, initialValue: v[p.id] ?? p.value, fixed: !free.includes(p.id) }));
  const AT = { pdfScale: 0.93, qdamp: 0.03, qbroad: 0.01, cell_a: 2.9, B_Ni1: 0.39, B_Fe1: 0.39, pos_Fe1_0: 0.02 };
  const LT = { ...AT, cell_c: 2.9, pos_Fe1_0: 0.04, pos_Ni1_0: 0 };
  const AS = { ...AT, pdfScale: 0.9, cell_a: 2.902, B_Ni1: 0.45, B_Fe1: 0.33, pos_Fe1_0: 0.025 };
  const LS = { ...LT, B_Fe1: 0.45, pos_Fe1_0: 0.035, cell_c: 2.905 };
  const AFREE = ["pdfScale", "cell_a", "B_Ni1", "B_Fe1", "pos_Fe1_0"];
  const LFREE = ["B_Fe1", "pos_Fe1_0", "cell_c"];
  const noise = (seed: number): (() => number) => {
    let s = seed >>> 0;
    const u = (): number => { s += 0x6d2b79f5; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    return () => Math.sqrt(-2 * Math.log(u() + 1e-300)) * Math.cos(2 * Math.PI * u());
  };
  const synthetic = ((): PdfPattern => {
    const gA = pdfCurves(sA, pattern, set(bA.parameters, AT, []), bA.bindings, WINDOW).yCalc;
    const gL = pdfCurves(structure, pattern, set(built.parameters, LT, []), built.bindings, WINDOW).yCalc;
    const next = noise(5);
    return { ...pattern, points: pattern.points.map((p, i) => ({ ...p, gObs: gA[i]! + 0.8 * Math.exp(-p.r / 6) * (gL[i]! - gA[i]!) + 0.02 * next() })) };
  })();
  const restraint: LinearRestraint = { id: "r_B", label: "B equal", target: 0, sigma: 0.05, terms: [{ parameterId: "B_Ni1", coefficient: 1 }, { parameterId: "B_Fe1", coefficient: -1 }] };
  const avg = { structure: sA, pattern: synthetic, parameters: set(bA.parameters, AS, AFREE), bindings: bA.bindings, restraints: [restraint] };
  const local = { structure, parameters: set(built.parameters, LS, LFREE), bindings: built.bindings };
  const opts: JointTwoPhaseOptions = { form: "exp", start: { length: 3, amplitude: 0.5 }, localRows: "free" };

  it("every analytic column is as long as the observations, restraint rows included, and matches finite differences there", () => {
    const b = buildJointTwoPhaseProblem(avg, local, WINDOW, opts);
    const { problem } = b;
    const m = problem.observations.length;
    expect(m).toBe(problem.dataLength! + 1);
    const free = problem.parameters.filter((p) => !p.fixed);
    const values: Record<string, number> = Object.fromEntries(problem.parameters.map((p) => [p.id, p.value]));
    const columns = problem.analyticColumns!(free, free.map((p) => values[p.id]!));
    let localColumns = 0;
    free.forEach((p, j) => {
      const col = columns[j];
      if (!col) return;
      expect(col.length, p.id).toBe(m);
      const h = 1e-5 * Math.max(Math.abs(values[p.id]!), 1e-2);
      const up = problem.calculate({ ...values, [p.id]: values[p.id]! + h });
      const down = problem.calculate({ ...values, [p.id]: values[p.id]! - h });
      // The restraint row: B_Ni1 − B_Fe1, so ±1 for the average's two ADPs and 0 for every other row, the local ones too.
      expect(col[m - 1]!, p.id).toBeCloseTo((up[m - 1]! - down[m - 1]!) / (2 * h), 8);
      if (p.id.startsWith(b.localPrefix)) localColumns++;
    });
    // The local ADP and position have columns of their own (the local cell length goes to finite differences).
    expect(localColumns).toBeGreaterThanOrEqual(2);
  });

  it("reads the finite-difference fit's ξ (6.02 Å for the 6 Å put in), the local rows refined", () => {
    vi.mocked(refine).mockClear();
    const f = jointTwoPhaseFit(avg, local, WINDOW, opts);
    // The fit asked the engine for its analytic columns.
    expect(vi.mocked(refine).mock.calls.at(-1)![1]).toMatchObject({ analyticDerivatives: true });
    // The same problem by central differences (the engine's default).
    const b = buildJointTwoPhaseProblem(avg, local, WINDOW, opts);
    const fd = refine(b.problem, { maxIterations: 60 });
    expect(fd.parameters[b.lengthId]!).toBeCloseTo(6.02, 2);
    expect(f.status).toBe("converged");
    expect(f.determined).toBe(true);
    expect(Math.abs(f.length - fd.parameters[b.lengthId]!)).toBeLessThan(1e-4);
    expect(Math.abs(f.amplitude - fd.parameters[b.fractionId]!)).toBeLessThan(1e-4);
    // The local rows moved off their starts, onto the finite-difference fit's values.
    for (const id of LFREE) {
      expect(Math.abs(f.local![id]! - fd.parameters[b.localPrefix + id]!), id).toBeLessThan(1e-4);
      expect(Math.abs(f.local![id]! - LS[id as keyof typeof LS]), id).toBeGreaterThan(1e-3);
    }
  }, 120_000);

  it("Δχ² between the forms says the data were made with exp(−r/ξ): positive, sphere − exp", () => {
    const free = AFREE.length + LFREE.length + 2;
    const fit = (form: "exp" | "sphere"): JointTwoPhaseFit => jointTwoPhaseFit({ ...avg, restraints: [] }, local, WINDOW, { form, start: { length: form === "exp" ? 3 : 8, amplitude: 0.5 } });
    const exp = fit("exp");
    const sphere = fit("sphere");
    expect(exp.status).toBe("converged");
    expect(sphere.status).toBe("converged");
    const d = formDeltaChi2(exp, sphere, { points: exp.points, independent: exp.independent, free })!;
    expect(d).toBeGreaterThan(4);
  }, 120_000);
});

describe("the local structure's rows refine by default", () => {
  it("frees the local rows that are not fixed unless `localRows` is \"hold\"", () => {
    const avg = averageRows(false);
    const model = { structure, pattern, parameters: avg, bindings: built.bindings };
    const local = { structure, parameters: localRows(avg), bindings: built.bindings };
    const ids = (o: Partial<JointTwoPhaseOptions>): readonly string[] => buildJointTwoPhaseProblem(model, local, RANGE, { form: "exp", start: { length: 6, amplitude: 1 }, ...o }).localFreeIds;
    expect(ids({}).length).toBeGreaterThan(0);
    expect(ids({})).toEqual(ids({ localRows: "free" }));
    expect(ids({ localRows: "hold" })).toEqual([]);
  });
});

describe("the joint fit's guards", () => {
  const avg = averageRows(false);
  const local = { structure, parameters: localRows(avg), bindings: built.bindings };
  const model = { structure, pattern, parameters: avg, bindings: built.bindings };

  it("starts the sphere's d inside the window, so γ cannot vanish over it", () => {
    const f = jointTwoPhaseFit(model, local, RANGE, { form: "sphere", start: { length: 0.5, amplitude: 1 } });
    expect(f.length).toBeGreaterThanOrEqual(RANGE.min + 1);
    expect(typeof f.determined).toBe("boolean");
    if (!f.determined) expect(f.warnings.join(" ")).toMatch(/do not determine/);
  });

  it("starts the length at or above its floor: a start below it is moved onto it, a held length is taken as given", () => {
    const lengthAt = (form: "exp" | "sphere", opts: Partial<JointTwoPhaseOptions>) => {
      const b = buildJointTwoPhaseProblem(model, local, RANGE, { form, start: { length: 1.2, amplitude: 1 }, ...opts });
      return { row: b.problem.parameters.find((p) => p.id === b.lengthId)!, min: b.lengthMin };
    };
    const sphere = lengthAt("sphere", {});
    expect(sphere.min).toBe(RANGE.min + 1);
    expect(sphere.row.value).toBe(sphere.min);
    expect(sphere.row.initialValue).toBe(sphere.min);
    const exp = lengthAt("exp", { start: { length: 0.01, amplitude: 1 } });
    expect(exp.row.value).toBe(exp.min);
    expect(exp.min).toBeCloseTo(RANGE.min / 3, 12);
    // A start inside the range is not moved, and a held length (a profile's point) is not either.
    expect(lengthAt("sphere", { start: { length: 20, amplitude: 1 } }).row.value).toBe(20);
    const held = lengthAt("sphere", { fixedLength: 1.2 }).row;
    expect(held.value).toBe(1.2);
    expect(held.fixed).toBe(true);
  });

  it("keeps a at 0 or above, and says so when it ends there", () => {
    const f = jointTwoPhaseFit(model, local, RANGE, { form: "exp", start: { length: 6, amplitude: -5 } });
    expect(f.amplitude).toBeGreaterThanOrEqual(0);
    if (f.amplitude <= 1e-9) expect(f.warnings.join(" ")).toMatch(/a ran to 0/);
  });
});

describe("`determined` is read where the fit ended, not along its path", () => {
  // The local rows held (the default when these were written): with the same rows free in both models, these
  // starts (a = 0, a d below the window) leave the fit on a = 0 or undetermined, which is not what is tested here.
  const avg = averageRows(false);
  const local = { structure, parameters: localRows(avg), bindings: built.bindings };
  const model = { structure, pattern, parameters: avg, bindings: built.bindings };
  /** The same fit started at its own end point: no earlier iteration can mark its length or a. */
  const restarted = (f: JointTwoPhaseFit, form: "exp" | "sphere"): JointTwoPhaseFit => jointTwoPhaseFit(
    { ...model, parameters: avg.map((p) => (f.average[p.id] !== undefined ? { ...p, value: f.average[p.id]!, initialValue: f.average[p.id]! } : p)) },
    local,
    RANGE,
    { form, start: { length: f.length, amplitude: f.amplitude }, localRows: "hold" },
  );
  /** A fit gives the verdict, esd and interval of a restart from its end point, which stays there (within a tenth of the esd). */
  const sameVerdict = (f: JointTwoPhaseFit, form: "exp" | "sphere"): void => {
    const again = restarted(f, form);
    expect(Math.abs(again.length - f.length)).toBeLessThan(0.1 * again.esd);
    expect(again.determined).toBe(true);
    expect(f.determined).toBe(true);
    expect(Number.isFinite(f.esd) && f.esd > 0).toBe(true);
    expect(f.esd / again.esd).toBeCloseTo(1, 1);
    expect(Number.isFinite(f.interval.lo) && Number.isFinite(f.interval.hi)).toBe(true);
    expect(f.warnings.join(" ")).not.toMatch(/do not determine/);
  };

  it("from a = 0, where the length's column is 0 on the first iteration only", () => {
    const f = jointTwoPhaseFit(model, local, RANGE, { form: "exp", start: { length: 6, amplitude: 0 }, localRows: "hold" });
    expect(f.amplitude).toBeGreaterThan(1e-3);
    sameVerdict(f, "exp");
  });

  it("the sphere from a = 0", () => {
    const f = jointTwoPhaseFit(model, local, RANGE, { form: "sphere", start: { length: 20, amplitude: 0 }, localRows: "hold" });
    expect(f.amplitude).toBeGreaterThan(1e-3);
    sameVerdict(f, "sphere");
  });

  it("from a d below the window (the start is moved inside it; before that, γ was 0 over the window on the first iteration)", () => {
    const f = jointTwoPhaseFit(model, local, RANGE, { form: "sphere", start: { length: 1.2, amplitude: 1 }, localRows: "hold" });
    expect(f.amplitude).toBeGreaterThan(1e-3);
    sameVerdict(f, "sphere");
  });

  it("still says so when the end point does not hold them: a local model that is the average's", () => {
    // Only the scale free, and the local model the average's own rows: G_loc − G_avg is 0 at every step, so
    // neither the length nor a is in the model where the fit ends.
    const scaleOnly = avg.map((p) => ({ ...p, fixed: p.kind !== "pdfScale" }));
    const same = { structure, parameters: localStructureParameters(scaleOnly, scaleOnly.map((p) => ({ ...p }))), bindings: built.bindings };
    const f = jointTwoPhaseFit({ ...model, parameters: scaleOnly }, same, RANGE, { form: "exp", start: { length: 6, amplitude: 1 } });
    expect(f.determined).toBe(false);
    expect(Number.isNaN(f.esd)).toBe(true);
    expect(f.warnings.join(" ")).toMatch(/do not determine/);
  });
});

describe("local rows the data cannot tell apart", () => {
  it("names both z positions freed in the polar local model, and keeps the length's esd: a translation is not in ξ", () => {
    const avg = averageRows(false);
    // P4mm is polar along z: Ni and Fe shifted together along z is the same structure, an exact null direction.
    const boxFree = new Set(["pos_Ni1_0", "pos_Fe1_0", "B_Fe1", "cell_c"]);
    const local = { structure, parameters: localRows(avg).map((p) => ({ ...p, fixed: !boxFree.has(p.id) })), bindings: built.bindings };
    const f = jointTwoPhaseFit({ structure, pattern, parameters: avg, bindings: built.bindings }, local, RANGE, { form: "exp", start: { length: 6, amplitude: 1.4 }, localRows: "free" });
    expect(Object.keys(f.local!).sort()).toEqual([...boxFree].sort());
    const label = (id: string): string => `local ${avg.find((p) => p.id === id)!.label}`;
    const note = f.warnings.find((w) => /do not determine these rows/.test(w));
    expect(note).toBeDefined();
    expect(note).toContain(label("pos_Ni1_0"));
    expect(note).toContain(label("pos_Fe1_0"));
    expect(note).not.toContain(label("B_Fe1"));
    expect(note).not.toContain(label("cell_c"));
    // The length and a are not in that direction: determined, with an esd.
    expect(f.determined).toBe(true);
    expect(Number.isFinite(f.esd) && f.esd > 0).toBe(true);
    expect(f.warnings.join(" ")).not.toMatch(/do not determine the length/);
  });

  it("says nothing of the kind when one position holds the origin", () => {
    const avg = averageRows(false);
    const boxFree = new Set(["pos_Fe1_0", "B_Fe1", "cell_c"]);
    const local = { structure, parameters: localRows(avg).map((p) => ({ ...p, fixed: !boxFree.has(p.id) })), bindings: built.bindings };
    const f = jointTwoPhaseFit({ structure, pattern, parameters: avg, bindings: built.bindings }, local, RANGE, { form: "exp", start: { length: 6, amplitude: 1.4 }, localRows: "free" });
    expect(f.warnings.join(" ")).not.toMatch(/do not determine these rows/);
  });
});

describe("the warnings on the directions the final covariance dropped", () => {
  const avg = averageRows(false);
  const b = buildJointTwoPhaseProblem({ structure, pattern, parameters: avg, bindings: built.bindings }, { structure, parameters: localRows(avg), bindings: built.bindings }, RANGE, { form: "exp", start: { length: 6, amplitude: 1 } });
  const L = b.lengthId, A = b.fractionId;
  const label = (id: string): string => `<${id}>`;

  it("names the rows that make up the direction when the length and a have only a small part in it, and does not say the crossover vanishes", () => {
    // The average's two cell lengths of a nearly cubic cell trading off, the length and a far below a tenth: the
    // length is undetermined all the same, and the cause is the cell.
    const w = droppedDirectionWarnings("exp", [{ cell_a: 0.7, cell_c: -0.7, B_Fe1: 0.05, [L]: -0.004, [A]: -0.009 }], label);
    expect(w).toHaveLength(1);
    expect(w[0]).toMatch(/do not determine the length ξ or the amplitude a:/);
    expect(w[0]).toContain("<cell_a>, <cell_c>");
    expect(w[0]).toMatch(/the length and the amplitude a have a small part in it/);
    expect(w[0]).toMatch(/ξ is not determined/);
    expect(w[0]).not.toContain("<B_Fe1>");
    expect(w[0]).not.toMatch(/crossover vanishes/);
    // Only a in it, the sphere's name.
    const onlyA = droppedDirectionWarnings("sphere", [{ cell_a: 0.7, cell_c: -0.7, [A]: 0.02 }], label);
    expect(onlyA[0]).toMatch(/do not determine the diameter d or the amplitude a:/);
    expect(onlyA[0]).toMatch(/, and the amplitude a has a small part in it/);
  });

  it("says the crossover vanishes when the direction is the length's or a's own", () => {
    for (const d of [{ [L]: 1 }, { [A]: 1 }, { [L]: 0.6, [A]: -0.8 }, { [L]: 0.11, cell_a: 0.99 }]) {
      const w = droppedDirectionWarnings("exp", [d], label);
      expect(w).toHaveLength(1);
      expect(w[0]).toMatch(/do not determine the length ξ or the amplitude a: the fit holds them in a direction it cannot resolve \(the crossover vanishes over the window\)/);
    }
  });

  it("names the rows of a direction that holds neither, and gives each kind of direction its own line", () => {
    const apart = { "local:pos_Ni1_0": -0.707, "local:pos_Fe1_0": -0.707 };
    const w = droppedDirectionWarnings("exp", [apart], label);
    expect(w).toHaveLength(1);
    expect(w[0]).toMatch(/do not determine these rows where the fit ended: <local:pos_Ni1_0>, <local:pos_Fe1_0>\./);
    expect(w[0]).toMatch(/The length and the amplitude a are not in that direction/);
    expect(droppedDirectionWarnings("exp", [apart, { [L]: 1 }, { cell_a: 0.7, cell_c: -0.7, [L]: 0.01 }], label)).toHaveLength(3);
    expect(droppedDirectionWarnings("exp", [], label)).toEqual([]);
  });
});

describe("one form's joint fit from two starts (the length given and twice it)", () => {
  /** A fit as a start returns it: only the fields the choice reads matter here. */
  const at = (length: number, rw: number, esd = 0.1): JointTwoPhaseFit => ({
    form: "exp", length, esd, esdUnscaled: esd, determined: true, interval: { lo: length - esd, hi: length + esd }, interval95: { lo: length - 1.96 * esd, hi: length + 1.96 * esd },
    amplitude: 1, amplitudeEsd: 0.01, scale: 1, rw, status: "converged", iterations: 5, average: {}, points: 100, independent: 50, warnings: [],
  });

  it("keeps the lower Rw, and says when the two ends disagree", () => {
    expect(jointFromTwoStarts((l) => (l === 3 ? at(4, 0.06) : at(4.05, 0.05)), 3).length).toBe(4.05);
    expect(jointFromTwoStarts((l) => (l === 3 ? at(4, 0.05) : at(4.05, 0.06)), 3).warnings).toEqual([]);
    const apart = jointFromTwoStarts((l) => (l === 3 ? at(4, 0.05) : at(9, 0.06)), 3);
    expect(apart.length).toBe(4);
    expect(apart.warnings.at(-1)).toMatch(/depends on its start: from 3 and 6 Å it ended at 4 and 9 Å \(the lower Rw is kept\)/);
  });

  it("a finite Rw beats a non-finite one, whichever start gave it", () => {
    expect(jointFromTwoStarts((l) => (l === 3 ? at(4, NaN) : at(4.05, 0.05)), 3).length).toBe(4.05);
    expect(jointFromTwoStarts((l) => (l === 3 ? at(4, 0.05) : at(4.05, NaN)), 3).length).toBe(4);
    expect(jointFromTwoStarts((l) => (l === 3 ? at(4, Infinity) : at(4.05, 0.05)), 3).length).toBe(4.05);
  });

  it("one start's failure leaves the other's result, with a warning that names the failed start; both failing throws", () => {
    const calls: number[] = [];
    const firstThrows = jointFromTwoStarts((l) => { calls.push(l); if (l === 3) throw new Error("engine failed"); return at(4.05, 0.05); }, 3);
    expect(calls).toEqual([3, 6]);
    expect(firstThrows.length).toBe(4.05);
    expect(firstThrows.warnings.at(-1)).toBe("The joint fit from 3 Å failed (engine failed); the fit from 6 Å is kept.");
    const secondThrows = jointFromTwoStarts((l) => { if (l === 6) throw new Error("engine failed"); return at(4, 0.05); }, 3);
    expect(secondThrows.length).toBe(4);
    expect(secondThrows.warnings.at(-1)).toBe("The joint fit from 6 Å failed (engine failed); the fit from 3 Å is kept.");
    expect(() => jointFromTwoStarts((l) => { throw new Error(`engine failed at ${l}`); }, 3)).toThrow("engine failed at 3");
  });
});

describe("Δχ² between the two forms (sphere − exp)", () => {
  it("is the rss difference over the better fit's residual variance, cut by N_ind/N", () => {
    // rss ∝ Rw²: exp 0.03² = 9, sphere 0.05² = 25 (× 1e-4). On the better fit's variance 9/(1000 − 8), cut by 200/1000:
    // (25 − 9)/9 × 992 × 0.2 = 352.71.
    expect(formDeltaChi2({ rw: 0.03 }, { rw: 0.05 }, { points: 1000, independent: 200, free: 8 })!).toBeCloseTo(352.7111, 3);
    // The sphere better: negative, on the sphere's variance. (9 − 25)/9 × 992 × 0.2.
    expect(formDeltaChi2({ rw: 0.05 }, { rw: 0.03 }, { points: 1000, independent: 200, free: 8 })!).toBeCloseTo(-352.7111, 3);
    expect(formDeltaChi2({ rw: 0.04 }, { rw: 0.04 }, { points: 1000, independent: 200, free: 8 })).toBe(0);
    expect(formDeltaChi2({ rw: NaN }, { rw: 0.04 }, { points: 1000, independent: 200, free: 8 })).toBeNull();
    expect(formDeltaChi2({ rw: 0 }, { rw: 0.04 }, { points: 1000, independent: 200, free: 8 })).toBeNull();
  });

  it("is written under the caution, with its sign's meaning", () => {
    expect(formsNote(12.34, -3.21, 83.6)).toBe(`${CROSSOVER_FORM_CAUTION} Δχ² between the forms fitted, sphere − exp, on about 84 independent points: two-step +12.3, joint −3.2. Positive: exp(−r/ξ) fits better; negative: the spherical regions do.`);
    expect(formsNote(null, null, 84)).toBe(`${CROSSOVER_FORM_CAUTION} No Δχ² between the forms: both were not fitted.`);
    expect(CROSSOVER_FORM_CAUTION).toBe("ξ assumes a crossover form; it is not a domain or twin size.");
  });
});

describe("MCP's fit_two_phase_correlation_length with the joint fit", () => {
  // The B2 fixture, its P4mm rows as the average, a separate P4mm local structure with the box's values.
  const avg = averageRows(false);
  const args = {
    structure, pattern, parameters: avg, bindings: built.bindings,
    local: { values: { pos_Fe1_0: 0.04, B_Fe1: 0.3, cell_c: 2.92 }, window: { min: 1.5, max: 6.5 } },
    localStructure: { structure, parameters: avg.map((p) => ({ ...p })), bindings: built.bindings },
    range: RANGE,
  };

  it("refines both forms jointly, each from two starts, with its interval, a ≥ 0 and the average's joint rows (local rows held)", () => {
    const out = fit_two_phase_correlation_length({ ...args, joint: true, localRows: "hold" });
    expect(out.joint).not.toBeNull();
    for (const form of ["exp", "sphere"] as const) {
      const j = out.joint![form];
      expect(j, form).not.toBeNull();
      expect(j!.form).toBe(form);
      expect(j!.amplitude).toBeGreaterThanOrEqual(0);
      expect(Object.keys(j!.average).sort()).toEqual(avg.filter((p) => !p.fixed).map((p) => p.id).sort());
      expect(j!.local).toBeUndefined();
      if (j!.determined) {
        expect(j!.interval.lo).toBeLessThanOrEqual(j!.length);
        expect(j!.interval.hi).toBeGreaterThanOrEqual(j!.length);
      }
    }
    expect(out.joint!.sphere!.length).toBeGreaterThanOrEqual(RANGE.min + 1);
    // The caution, and Δχ² between the forms (sphere − exp) of the two-step fits and of the joint fits.
    expect(out.forms.note.startsWith(CROSSOVER_FORM_CAUTION)).toBe(true);
    const jx = out.joint!.exp!;
    expect(out.forms.twoStep).toBe(formDeltaChi2(out.exp!, out.sphere!, { points: jx.points, independent: jx.independent, free: 3 }));
    expect(out.forms.joint).toBe(formDeltaChi2(jx, out.joint!.sphere!, { points: jx.points, independent: jx.independent, free: Object.keys(jx.average).length + 2 }));
    expect(Number.isFinite(out.forms.twoStep!) && Number.isFinite(out.forms.joint!)).toBe(true);
    expect(out.forms.note).toMatch(/two-step [+−]\d+\.\d, joint [+−]\d+\.\d\./);
  });

  it("refines the local structure's rows too by default (`localRows: \"free\"`)", () => {
    const out = fit_two_phase_correlation_length({ ...args, joint: true });
    const local = out.joint!.exp!.local!;
    expect(Object.keys(local).sort()).toEqual(avg.filter((p) => !p.fixed && p.kind !== "pdfScale").map((p) => p.id).sort());
  });

  it("warns that localRows and rho0 need the joint fit, and returns joint: null without it", () => {
    const out = fit_two_phase_correlation_length({ ...args, localRows: "free", rho0: "average" });
    expect(out.joint).toBeNull();
    expect(out.forms.joint).toBeNull();
    expect(out.forms.note).toMatch(/two-step [+−]\d+\.\d\. Positive/);
    expect(out.warnings.join(" ")).toMatch(/apply to the joint fit only/);
  });
});

describe("MCP's joint fit with the same rows: the local rows `localRows: \"free\"` frees", () => {
  const avg = averageRows(false);
  // refine_pdf_boxcar's evolution at one box names EVERY row, the held ones too (occupancies, the instrument's):
  // here the average's values, with the three the box moved.
  const evolution: Record<string, number> = { ...Object.fromEntries(avg.map((p) => [p.id, p.value])), pos_Fe1_0: 0.04, B_Fe1: 0.3, cell_c: 2.92 };
  const window = { min: 1.5, max: 6.5 };
  const args = { structure, pattern, parameters: avg, bindings: built.bindings, range: RANGE, joint: true, localRows: "free" as const };

  it("frees the rows `local.free` names and no other, with the full evolution map as `local.values`", () => {
    expect(Object.keys(evolution).length).toBeGreaterThan(avg.filter((p) => !p.fixed).length);
    // The box's free rows as a client has them: its scale among them, which stays the average's.
    const out = fit_two_phase_correlation_length({ ...args, local: { values: evolution, free: ["pdfScale", "cell_c", "B_Fe1", "pos_Fe1_0"], window } });
    for (const form of ["exp", "sphere"] as const) expect(Object.keys(out.joint![form]!.local!).sort(), form).toEqual(["B_Fe1", "cell_c", "pos_Fe1_0"]);
    expect(out.warnings.join(" ")).not.toMatch(/local\.free|held every local row/);
  });

  it("frees none without `local.free`, and says so: the map does not say which rows the box refined", () => {
    const out = fit_two_phase_correlation_length({ ...args, local: { values: evolution, window } });
    for (const form of ["exp", "sphere"] as const) expect(out.joint![form]!.local, form).toBeUndefined();
    expect(out.warnings.join(" ")).toMatch(/None is named, so the joint fit held every local row/);
  });

  it("frees none when `local.free` names only shared rows, and says they are never freed (not that none is named)", () => {
    const out = fit_two_phase_correlation_length({ ...args, local: { values: evolution, free: ["qdamp", "pdfScale"], window } });
    for (const form of ["exp", "sphere"] as const) expect(out.joint![form]!.local, form).toBeUndefined();
    const text = out.warnings.join(" ");
    expect(text).toMatch(/`local\.free` names only rows that are never freed \(qdamp, pdfScale\)/);
    expect(text).toMatch(/held every local row/);
    expect(text).not.toMatch(/None is named/);
  });

  it("refuses a `local.free` id that is not a row, and says when `local.free` is not used", () => {
    expect(() => fit_two_phase_correlation_length({ ...args, local: { values: evolution, free: ["nope"], window } })).toThrow(/local\.free: nope is not a row/);
    const twoStep = fit_two_phase_correlation_length({ structure, pattern, parameters: avg, bindings: built.bindings, range: RANGE, local: { values: evolution, free: ["cell_c"], window } });
    expect(twoStep.warnings.join(" ")).toMatch(/`local\.free` applies to the joint fit/);
  });
});
