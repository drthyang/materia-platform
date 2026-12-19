/**
 * The ξ benchmark's pipeline (scripts/xi-benchmark): one synthetic G(r) file
 * through MATERIA's two ξ readings, as they are on main, by the MCP tools a
 * client would call —
 *
 *   parse_pdf_data → build_pdf_model → refine_pdf over the fit window (the
 *   average model) → estimate_correlation_length (the misfit decay, with the
 *   fit's Q_damp) → refine_pdf_boxcar over the lowest box (the local model, the
 *   view's default box) → fit_two_phase_correlation_length.
 *
 * The page model is the local structure's cell, P4mm, with Fe free along z:
 * scale, a, c, both B_iso and the Fe shift refine; Q_damp and Q_broad are held
 * at the instrument's values (the files' header). Three ways to make the
 * average and local models (`runOne`'s `average`): "shared" and "parent" use
 * the P4mm rows for both (the boxcar's lowest box as the local model), and
 * "separate" refines a split-site Pm-3m average beside a P4mm local structure.
 * Each can also run the joint fit (pdfTwoPhaseJoint.ts).
 * Used by the runner (scripts/xi-benchmark/run.ts) and the known-answer test
 * (src/core/workflow/xiBenchmark.test.ts).
 */
import {
  build_pdf_model,
  estimate_correlation_length,
  fit_two_phase_correlation_length,
  parse_pdf_data,
  parse_structure,
  refine_pdf,
  refine_pdf_boxcar,
} from "@/mcp/tools";
import type { RefinementParameter } from "@/core/refinement/types";
import { pdfCurves } from "@/core/workflow/pdf";
import { localModelParameters, twoPhaseCorrelationLength } from "@/core/workflow/pdfTwoPhaseXi";
import { buildJointTwoPhaseProblem, jointTwoPhaseFit, localStructureParameters, type JointTwoPhaseFit, type TwoPhaseAverageModel, type TwoPhaseLocalModel } from "@/core/workflow/pdfTwoPhaseJoint";
import { refine } from "@/core/refinement/engine";

/** The local structure's cell: Ni at the origin, Fe on (½, ½, z) of P4mm. */
export const B2_P4MM_CIF = `data_b2_toy_p4mm
_cell_length_a 2.9
_cell_length_b 2.9
_cell_length_c 2.9
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
_symmetry_space_group_name_H-M 'P 4 m m'
_space_group_IT_number 99
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
_atom_site_occupancy
_atom_site_U_iso_or_equiv
Ni1 Ni 0 0 0 1 0.005
Fe1 Fe 0.5 0.5 0.5 1 0.005
`;

export const FIT_RANGE = { min: 1.5, max: 60 };
export const BOX = { width: 5, step: 2.5 };
export const LOCAL_BOX = { min: FIT_RANGE.min, max: FIT_RANGE.min + BOX.width };
const FREE = new Set(["pdfScale", "cell_a", "cell_c", "B_Ni1", "B_Fe1", "pos_Fe1_0"]);
/** The Fe shift starts off z = ½: the PDF is even in it, so ½ itself is a stationary point. */
const FE_SHIFT_START = 0.01;

export interface Row {
  file: string;
  xi: number;
  snr: number | null;
  draw: number | null;
  /** How the average model was made (see the module header). */
  average: AverageModel;
  seconds: number;
  avg: { rw: number | null; status: string; values: Record<string, number> };
  local: { rw: number | null; status: string; values: Record<string, number> };
  misfit: {
    xi: number | null;
    esd: number | null;
    plainXi: number | null;
    signalXi: number | null;
    issue: string | null;
    warnings: string[];
  };
  twoPhase: {
    xi: number | null;
    lo: number | null;
    hi: number | null;
    lo95: number | null;
    hi95: number | null;
    unbounded: boolean | null;
    d: number | null;
    dLo: number | null;
    dHi: number | null;
    amplitude: number | null;
    scale: number | null;
    gate: number | null;
    supportNoLocal: number | null;
    supportPersistent: number | null;
    issue: string | null;
    warnings: string[];
  };
  /** With the truth curves: the two-phase ξ with each model refined or true, and the misfit decay on the true average. */
  decomposition?: Decomposition;
  /** The joint fit (exp form) for each mode run (pdfTwoPhaseJoint). */
  joint?: Partial<Record<JointMode, JointSummary>>;
}

export type AverageModel = "shared" | "parent" | "separate";

/** How the joint fit treats the local structure's structural rows (pdfTwoPhaseJoint's `localRows`). */
export type JointMode = "hold" | "free";

/** A profile-likelihood interval of the joint fit's length: Δχ² on N_ind = 1 and 3.84, and the profile's points. */
export interface JointProfile {
  readonly lo: number | null;
  readonly hi: number | null;
  readonly lo95: number | null;
  readonly hi95: number | null;
  readonly points: readonly { readonly length: number; readonly dchi2: number }[];
  readonly seconds: number;
}

/**
 * The profile likelihood of a joint fit's length, for the benchmark's S1
 * measurement (not in the product): the average's rows and a refit at fixed
 * lengths stepped out from the best one, half an esd at a time, until Δχ² on
 * N_ind passes 3.84 (at most 12 steps a side). Δχ² is counted as the two-step
 * interval counts it: the best fit's residual variance rss/(n − free rows), the
 * sum cut by N_ind/n. Each crossing is read off √Δχ², linear in ln L between
 * the points that bracket it. Refits start from the best fit's values.
 */
export function jointProfile(avg: TwoPhaseAverageModel, local: TwoPhaseLocalModel, range: { readonly min: number; readonly max: number }, best: JointTwoPhaseFit, localRows: JointMode = "hold"): JointProfile {
  const t0 = performance.now();
  const avgAt = avg.parameters.map((p) => (best.average[p.id] !== undefined ? { ...p, value: best.average[p.id]! } : p));
  const rssAt = (length: number): { rss: number; free: number } => {
    const b = buildJointTwoPhaseProblem({ ...avg, parameters: avgAt }, local, range, { form: best.form, start: { length, amplitude: best.amplitude }, localRows, fixedLength: length });
    const res = refine(b.problem, { maxIterations: 60 });
    const values = Object.fromEntries(b.problem.parameters.map((p) => [p.id, res.parameters[p.id] ?? p.value]));
    const y = b.problem.calculate(values);
    let rss = 0;
    for (let i = 0; i < (b.problem.dataLength ?? y.length); i++) rss += b.problem.weights[i]! * (b.problem.observations[i]! - y[i]!) ** 2;
    return { rss, free: b.problem.parameters.filter((p) => !p.fixed && !p.expression).length + 1 };
  };
  const base = rssAt(best.length);
  const s2 = base.rss / Math.max(1, best.points - base.free);
  const dchi = (rss: number): number => ((rss - base.rss) / s2) * (best.independent / best.points);
  const h = Number.isFinite(best.esd) && best.esd > 0 ? 0.5 * best.esd / best.length : 0.02;
  const points: { length: number; dchi2: number }[] = [{ length: best.length, dchi2: 0 }];
  const side = (dir: 1 | -1): { length: number; dchi2: number }[] => {
    const out = [{ length: best.length, dchi2: 0 }];
    for (let k = 1; k <= 12; k++) {
      const length = best.length * Math.exp(dir * k * h);
      const d = dchi(rssAt(length).rss);
      out.push({ length, dchi2: d });
      if (d > 3.84) break;
    }
    return out;
  };
  const up = side(1), down = side(-1);
  points.push(...up.slice(1), ...down.slice(1));
  const cross = (pts: { length: number; dchi2: number }[], limit: number): number | null => {
    const target = Math.sqrt(limit);
    for (let k = 1; k < pts.length; k++) {
      const a = Math.sqrt(Math.max(0, pts[k - 1]!.dchi2)), b = Math.sqrt(Math.max(0, pts[k]!.dchi2));
      if (b >= target && a < target) {
        const f = (target - a) / (b - a);
        return Math.exp(Math.log(pts[k - 1]!.length) + f * (Math.log(pts[k]!.length) - Math.log(pts[k - 1]!.length)));
      }
    }
    return null;
  };
  return {
    lo: cross(down, 1), hi: cross(up, 1), lo95: cross(down, 3.84), hi95: cross(up, 3.84),
    points: points.sort((p, q) => p.length - q.length),
    seconds: (performance.now() - t0) / 1000,
  };
}

/** One joint fit (exp form) as the benchmark records it. */
export interface JointSummary {
  readonly xi: number;
  readonly esd: number | null;
  readonly lo: number;
  readonly hi: number;
  readonly lo95: number;
  readonly hi95: number;
  readonly a: number;
  readonly scale: number;
  readonly rw: number;
  readonly status: string;
  readonly iterations: number;
  readonly seconds: number;
  /** With `opts.profile`: the profile-likelihood interval of the same fit. */
  readonly profile?: JointProfile;
}

/**
 * The average model of the "separate" workflow: Pm-3m with Fe split over 6f at
 * 1/6, the six off-centre sites of the toy's Fe (it describes the true average
 * G(r) to Rw 0.05 % at the true shift). Fe starts at x = 0.53, the true 0.5414
 * not given.
 */
export const B2_SPLIT_PM3M_CIF = B2_P4MM_CIF.replace("data_b2_toy_p4mm", "data_b2_split_pm3m")
  .replace("'P 4 m m'", "'P m -3 m'")
  .replace("_space_group_IT_number 99", "_space_group_IT_number 221")
  .replace("Fe1 Fe 0.5 0.5 0.5 1 0.005", "Fe1 Fe 0.53 0.5 0.5 0.1666667 0.005");
const SPLIT_FREE = new Set(["pdfScale", "cell_a", "B_Ni1", "B_Fe1", "pos_Fe1_0"]);

/**
 * One file through the readings. `average` chooses how the average and local
 * models are made:
 *   - "shared": the P4mm rows free for the average fit and the boxcar's lowest box;
 *   - "parent": the average fit holds the Fe shift at 0, the box frees it;
 *   - "separate": the page's model is the split-site Pm-3m average, and the
 *     local model a separate P4mm structure refined over the lowest box
 *     (refine_pdf over 1.5–6.5 Å): G_loc from a structure of its own, as the
 *     two-phase fit's `localStructure` takes it.
 * `opts.joint`: also the joint fit (exp form) for each mode given.
 */
export async function runOne(text: string, file: string, meta: { xi: number; snr: number | null; draw: number | null }, average: AverageModel = "shared", truth?: TruthCurves, opts: { readonly joint?: readonly JointMode[]; readonly profile?: boolean } = {}): Promise<Row> {
  const t0 = performance.now();
  const { pattern, summary } = parse_pdf_data({ text, filename: file });
  if (pattern.scatteringType !== "neutron" || summary.qmax !== 25 || summary.qdamp !== 0.03) {
    throw new Error(`${file}: header not read as written (${pattern.scatteringType}, qmax ${summary.qmax}, qdamp ${summary.qdamp})`);
  }
  const held: Record<string, number> = { qdamp: 0.03, qbroad: 0.01 };
  const { structure: p4 } = parse_structure({ cif: B2_P4MM_CIF });
  const p4Built = build_pdf_model({ structure: p4, pattern });
  /** The P4mm rows: the free set FREE, the Fe shift started at `shift` (held when `shiftFree` is false). */
  const p4Rows = (shift: number, shiftFree: boolean): RefinementParameter[] => p4Built.parameters.map((p) => {
    if (p.id in held) return { ...p, value: held[p.id]!, initialValue: held[p.id]!, fixed: true };
    if (p.id === "pos_Fe1_0") return { ...p, value: shift, initialValue: shift, fixed: !shiftFree };
    return { ...p, fixed: !FREE.has(p.id) };
  });
  const missing = [...FREE].filter((id) => !p4Built.parameters.some((p) => p.id === id));
  if (missing.length) throw new Error(`rows not built: ${missing.join(", ")}`);

  // The average model and its fit over the window.
  const split = average === "separate" ? parse_structure({ cif: B2_SPLIT_PM3M_CIF }).structure : null;
  const splitBuilt = split ? build_pdf_model({ structure: split, pattern }) : null;
  const avgStructure = split ?? p4;
  const avgBuilt = splitBuilt ?? p4Built;
  const avgFree = split ? SPLIT_FREE : FREE;
  const avgRows: RefinementParameter[] = splitBuilt
    ? splitBuilt.parameters.map((p) => (p.id in held ? { ...p, value: held[p.id]!, initialValue: held[p.id]!, fixed: true } : { ...p, fixed: !SPLIT_FREE.has(p.id) }))
    : p4Rows(average === "parent" ? 0 : FE_SHIFT_START, average !== "parent");
  const avg = await refine_pdf({ structure: avgStructure, pattern, parameters: avgRows, bindings: avgBuilt.bindings, restraints: avgBuilt.restraints, fitRange: FIT_RANGE });
  const avgValues = Object.fromEntries(avg.parameters.map((p) => [p.id, p.value]));

  const misfit = estimate_correlation_length({ residual: avg.residual, pattern, range: FIT_RANGE, width: BOX.width, step: BOX.step, qdamp: held.qdamp! });

  // The local model, and the two-step reading with it.
  let localValues: Record<string, number>;
  let localFit: { rw: number | null; status: string };
  let localModel: TwoPhaseLocalModel;
  let two: ReturnType<typeof fit_two_phase_correlation_length>;
  if (split) {
    const loc = await refine_pdf({ structure: p4, pattern, parameters: p4Rows(FE_SHIFT_START, true), bindings: p4Built.bindings, restraints: p4Built.restraints, fitRange: LOCAL_BOX });
    localValues = Object.fromEntries(loc.parameters.map((p) => [p.id, p.value]));
    localFit = { rw: loc.result.agreement.rWeighted ?? null, status: loc.result.status };
    localModel = { structure: p4, parameters: localStructureParameters(avg.parameters, loc.parameters), bindings: p4Built.bindings };
    two = fit_two_phase_correlation_length({
      structure: avgStructure, pattern, parameters: avg.parameters, bindings: avgBuilt.bindings,
      local: { window: LOCAL_BOX }, localStructure: { structure: p4, parameters: loc.parameters, bindings: p4Built.bindings },
      range: FIT_RANGE, width: BOX.width, step: BOX.step,
    });
  } else {
    // A boxcar needs two boxes: the scan's first two, of which the first (seeded from the average fit) is the local model.
    // With the parent average, the box frees the Fe shift, started off ½ as the shared fit's is.
    const boxStart = average === "parent"
      ? avg.parameters.map((p) => (p.id === "pos_Fe1_0" ? { ...p, value: FE_SHIFT_START, fixed: false } : p))
      : avg.parameters;
    const box = await refine_pdf_boxcar({
      structure: p4, pattern, parameters: boxStart, bindings: p4Built.bindings, restraints: p4Built.restraints,
      range: { min: LOCAL_BOX.min, max: LOCAL_BOX.max + BOX.step }, width: BOX.width, step: BOX.step,
    });
    const first = box.boxes[0]!;
    if (first.min !== LOCAL_BOX.min || first.max !== LOCAL_BOX.max) throw new Error(`the first box is ${first.min}-${first.max} Å, not ${LOCAL_BOX.min}-${LOCAL_BOX.max} Å`);
    localValues = { ...avgValues };
    for (const e of box.evolution) {
      const v = e.values[0];
      if (v !== null && v !== undefined) localValues[e.parameterId] = v;
    }
    localFit = { rw: first.rWeighted, status: first.status };
    localModel = { structure: p4, parameters: localModelParameters(boxStart, localValues), bindings: p4Built.bindings };
    two = fit_two_phase_correlation_length({
      structure: p4, pattern, parameters: avg.parameters, bindings: p4Built.bindings,
      local: { values: localValues, window: LOCAL_BOX }, range: FIT_RANGE, width: BOX.width, step: BOX.step,
    });
  }
  const num = (v: number | null | undefined): number | null => (v !== null && v !== undefined && Number.isFinite(v) ? v : null);
  const pick = (vals: Record<string, number>, ids: ReadonlySet<string>): Record<string, number> => Object.fromEntries([...ids].map((id) => [id, vals[id]!]));
  const row: Row = {
    file, ...meta, average: average,
    seconds: 0,
    avg: { rw: num(avg.result.agreement.rWeighted), status: avg.result.status, values: pick(avgValues, avgFree) },
    local: { rw: num(localFit.rw), status: localFit.status, values: pick(localValues, FREE) },
    misfit: {
      xi: num(misfit.fit?.xi), esd: num(misfit.fit?.esd.xi),
      plainXi: num(misfit.plain?.xi), signalXi: num(misfit.signal?.xi),
      issue: misfit.issue, warnings: misfit.warnings,
    },
    twoPhase: {
      xi: num(two.exp?.length), lo: num(two.exp?.interval.lo), hi: num(two.exp?.interval.hi),
      lo95: num(two.exp?.interval95.lo), hi95: num(two.exp?.interval95.hi), unbounded: two.exp ? two.exp.unbounded : null,
      d: num(two.sphere?.length), dLo: num(two.sphere?.interval.lo), dHi: num(two.sphere?.interval.hi),
      amplitude: num(two.exp?.amplitude), scale: num(two.exp?.scale), gate: num(two.gate?.fraction),
      supportNoLocal: num(two.support?.noLocal), supportPersistent: num(two.support?.persistent),
      issue: two.issue, warnings: two.warnings,
    },
  };
  // The joint fit, exp form, from the two-step crossover.
  if (opts.joint?.length && two.exp) {
    const start = { length: two.exp.unbounded || two.exp.interval.hi === null ? two.exp.interval.lo : two.exp.length, amplitude: two.exp.amplitude };
    const joint: Partial<Record<JointMode, JointSummary>> = {};
    for (const mode of opts.joint) {
      const tj = performance.now();
      const avgModel = { structure: avgStructure, pattern, parameters: avg.parameters, bindings: avgBuilt.bindings };
      const f = jointTwoPhaseFit(avgModel, localModel, FIT_RANGE, { form: "exp", start, localRows: mode });
      joint[mode] = {
        xi: f.length, esd: num(f.esd), lo: f.interval.lo, hi: f.interval.hi, lo95: f.interval95.lo, hi95: f.interval95.hi,
        a: f.amplitude, scale: f.scale, rw: f.rw, status: f.status, iterations: f.iterations, seconds: (performance.now() - tj) / 1000,
        ...(opts.profile ? { profile: jointProfile(avgModel, localModel, FIT_RANGE, f, mode) } : {}),
      };
    }
    row.joint = joint;
  }
  if (truth && !split) row.decomposition = decompose(text, file, truth, row);
  row.seconds = (performance.now() - t0) / 1000;
  return row;
}

/** The two limits the domain picture mixes, on the files' grid: every pair local (γ = 1) and every pair average (γ = 0). */
export interface TruthCurves {
  readonly gLoc: readonly number[];
  readonly gAvg: readonly number[];
}

/** The two-phase ξ (exp form) with each of G_avg and G_loc either refined (as the app makes them) or the truth. */
export interface Decomposition {
  readonly bothTrue: number | null;
  /** The intervals of the fit with both true curves (Δχ² = 1 and 3.84), as the module gives them: the interval's own coverage, with no model error. */
  readonly bothTrueInterval: { readonly lo: number; readonly hi: number | null; readonly lo95: number; readonly hi95: number | null } | null;
  /** The same intervals from the exact profile (`exactInterval`), not the module's grid. */
  readonly bothTrueExact: { readonly lo: number; readonly hi: number; readonly lo95: number; readonly hi95: number } | null;
  readonly trueAverage: number | null;
  readonly trueLocal: number | null;
  readonly bothRefined: number | null;
  /** The misfit decay on G_obs − G_avg(true): the reading with a perfect average model. */
  readonly misfitTrueAverage: number | null;
  /** rms over the first box of G(γ=1) − G(γ=0) and of the refined G_loc − G_avg. */
  readonly dTrueRms: number;
  readonly dRefinedRms: number;
}

/** Each G(r) column of a benchmark file (r, G, σ), in order. */
export function readGr(text: string): { r: number[]; g: number[] } {
  const start = text.indexOf("#### start data");
  const rows = text.slice(start).split("\n").slice(1).map((l) => l.trim().split(/\s+/).map(Number)).filter((v) => v.length >= 2 && v.every(Number.isFinite));
  return { r: rows.map((v) => v[0]!), g: rows.map((v) => v[1]!) };
}

/**
 * The two-phase fit's Δχ² intervals found on the exact profile: χ²(ξ) of the
 * two-column least squares y ≈ c·G_avg + e·γ(r; ξ)·D at each ξ, the crossing of
 * Δχ² = limit found by bisection, with the module's own scaling (residual
 * variance rss/(n − 3), the N points counted as N_ind = span·Qmax/π). The module
 * reads the crossing off a 480-node log grid; this does not.
 */
export function exactInterval(x: ArrayLike<number>, y: ArrayLike<number>, gAvg: ArrayLike<number>, gLoc: ArrayLike<number>, range: { min: number; max: number }, qmax: number, best: number): { lo: number; hi: number; lo95: number; hi95: number } {
  const idx: number[] = [];
  for (let i = 0; i < x.length; i++) if (x[i]! >= range.min - 1e-6 && x[i]! <= range.max + 1e-6) idx.push(i);
  const n = idx.length;
  const rss = (xi: number): number => {
    let aa = 0, ax = 0, xx = 0, ay = 0, xy = 0, yy = 0;
    for (const i of idx) {
      const A = gAvg[i]!, X = Math.exp(-x[i]! / xi) * (gLoc[i]! - gAvg[i]!), v = y[i]!;
      aa += A * A; ax += A * X; xx += X * X; ay += A * v; xy += X * v; yy += v * v;
    }
    const det = aa * xx - ax * ax;
    return yy - ((ay * xx - xy * ax) / det) * ay - ((xy * aa - ay * ax) / det) * xy;
  };
  const r0 = rss(best);
  const s2 = r0 / (n - 3);
  const nEff = Math.min(n, ((x[idx[n - 1]!]! - x[idx[0]!]!) * qmax) / Math.PI);
  const dchi = (xi: number): number => ((rss(xi) - r0) / s2) * (nEff / n);
  const cross = (limit: number, up: boolean): number => {
    let inside = best;
    let outside = up ? best * 2 : best / 2;
    while (dchi(outside) < limit && outside < best * 1e4 && outside > best * 1e-4) outside = up ? outside * 2 : outside / 2;
    for (let k = 0; k < 100; k++) {
      const m = Math.sqrt(inside * outside);
      if (dchi(m) < limit) inside = m;
      else outside = m;
    }
    return Math.sqrt(inside * outside);
  };
  return { lo: cross(1, false), hi: cross(1, true), lo95: cross(3.84, false), hi95: cross(3.84, true) };
}

export function decompose(text: string, file: string, truth: TruthCurves, row: Row): Decomposition {
  const { pattern } = parse_pdf_data({ text, filename: file });
  const { structure } = parse_structure({ cif: B2_P4MM_CIF });
  const built = build_pdf_model({ structure, pattern });
  const at = (vals: Record<string, number>): RefinementParameter[] =>
    built.parameters.map((p) => ({ ...p, value: p.id === "qdamp" ? 0.03 : p.id === "qbroad" ? 0.01 : (vals[p.id] ?? p.value) }));
  const avgParams = at(row.avg.values);
  const avg = pdfCurves(structure, pattern, avgParams, built.bindings, FIT_RANGE);
  const loc = pdfCurves(structure, pattern, localModelParameters(avgParams, row.local.values), built.bindings, FIT_RANGE);
  if (truth.gLoc.length !== avg.x.length) throw new Error("truth curves are not on the file's grid");
  const plan = { range: FIT_RANGE, local: LOCAL_BOX, width: BOX.width, step: BOX.step, qmax: pattern.qmax! };
  const fit = (yAvg: ArrayLike<number>, yLoc: ArrayLike<number>) => twoPhaseCorrelationLength({ x: avg.x, yObs: avg.yObs, yAvg, yLoc }, plan).fits?.exp ?? null;
  const xi = (yAvg: ArrayLike<number>, yLoc: ArrayLike<number>): number | null => fit(yAvg, yLoc)?.length ?? null;
  const truthFit = fit(truth.gAvg, truth.gLoc);
  const misfit = estimate_correlation_length({ residual: { r: [...avg.x], gObs: [...avg.yObs], gCalc: avg.x.map((r, i) => (r >= FIT_RANGE.min - 1e-9 && r <= FIT_RANGE.max + 1e-9 ? truth.gAvg[i]! : 0)) }, pattern, range: FIT_RANGE, width: BOX.width, step: BOX.step, qdamp: 0.03 });
  const box = avg.x.map((r, i) => (r >= LOCAL_BOX.min - 1e-9 && r <= LOCAL_BOX.max + 1e-9 ? i : -1)).filter((i) => i >= 0);
  const rms = (f: (i: number) => number): number => Math.sqrt(box.reduce((s, i) => s + f(i) ** 2, 0) / box.length);
  return {
    bothTrue: truthFit?.length ?? null,
    bothTrueInterval: truthFit ? { lo: truthFit.interval.lo, hi: truthFit.interval.hi, lo95: truthFit.interval95.lo, hi95: truthFit.interval95.hi } : null,
    bothTrueExact: truthFit ? exactInterval(avg.x, avg.yObs, truth.gAvg, truth.gLoc, FIT_RANGE, pattern.qmax!, truthFit.length) : null,
    trueAverage: xi(truth.gAvg, loc.yCalc),
    trueLocal: xi(avg.yCalc, truth.gLoc),
    bothRefined: xi(avg.yCalc, loc.yCalc),
    misfitTrueAverage: misfit.fit?.xi ?? null,
    dTrueRms: rms((i) => truth.gLoc[i]! - truth.gAvg[i]!),
    dRefinedRms: rms((i) => loc.yCalc[i]! - avg.yCalc[i]!),
  };
}
