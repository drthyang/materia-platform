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
 * at the instrument's values (the files' header). Two ways to make the
 * average model, both possible on main:
 *   - "shared": the same rows free for the average fit and the local box (the
 *     boxcar's default: it refines what the page refines);
 *   - "parent": the average fit holds the Fe shift at 0 (the undistorted
 *     parent, its B_iso taking up the disorder), and the local box frees it.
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
}

export type AverageModel = "shared" | "parent";

export async function runOne(text: string, file: string, meta: { xi: number; snr: number | null; draw: number | null }, average: AverageModel = "shared", truth?: TruthCurves): Promise<Row> {
  const t0 = performance.now();
  const { pattern, summary } = parse_pdf_data({ text, filename: file });
  if (pattern.scatteringType !== "neutron" || summary.qmax !== 25 || summary.qdamp !== 0.03) {
    throw new Error(`${file}: header not read as written (${pattern.scatteringType}, qmax ${summary.qmax}, qdamp ${summary.qdamp})`);
  }
  const { structure } = parse_structure({ cif: B2_P4MM_CIF });
  const built = build_pdf_model({ structure, pattern });
  const held: Record<string, number> = { qdamp: 0.03, qbroad: 0.01 };
  const parameters: RefinementParameter[] = built.parameters.map((p) => {
    if (p.id in held) return { ...p, value: held[p.id]!, initialValue: held[p.id]!, fixed: true };
    if (p.id === "pos_Fe1_0") {
      const v = average === "parent" ? 0 : FE_SHIFT_START;
      return { ...p, value: v, initialValue: v, fixed: average === "parent" };
    }
    return { ...p, fixed: !FREE.has(p.id) };
  });
  const missing = [...FREE].filter((id) => !parameters.some((p) => p.id === id));
  if (missing.length) throw new Error(`rows not built: ${missing.join(", ")}`);

  const avg = await refine_pdf({ structure, pattern, parameters, bindings: built.bindings, restraints: built.restraints, fitRange: FIT_RANGE });
  const avgValues = Object.fromEntries(avg.parameters.map((p) => [p.id, p.value]));

  const misfit = estimate_correlation_length({ residual: avg.residual, pattern, range: FIT_RANGE, width: BOX.width, step: BOX.step, qdamp: held.qdamp! });

  // A boxcar needs two boxes: the scan's first two, of which the first (seeded from the average fit) is the local model.
  // With the parent average, the box frees the Fe shift, started off ½ as the shared fit's is.
  const boxStart = average === "parent"
    ? avg.parameters.map((p) => (p.id === "pos_Fe1_0" ? { ...p, value: FE_SHIFT_START, fixed: false } : p))
    : avg.parameters;
  const box = await refine_pdf_boxcar({
    structure, pattern, parameters: boxStart, bindings: built.bindings, restraints: built.restraints,
    range: { min: LOCAL_BOX.min, max: LOCAL_BOX.max + BOX.step }, width: BOX.width, step: BOX.step,
  });
  const first = box.boxes[0]!;
  if (first.min !== LOCAL_BOX.min || first.max !== LOCAL_BOX.max) throw new Error(`the first box is ${first.min}-${first.max} Å, not ${LOCAL_BOX.min}-${LOCAL_BOX.max} Å`);
  const localValues: Record<string, number> = { ...avgValues };
  for (const e of box.evolution) {
    const v = e.values[0];
    if (v !== null && v !== undefined) localValues[e.parameterId] = v;
  }
  const two = fit_two_phase_correlation_length({
    structure, pattern, parameters: avg.parameters, bindings: built.bindings,
    local: { values: localValues, window: LOCAL_BOX }, range: FIT_RANGE, width: BOX.width, step: BOX.step,
  });
  const num = (v: number | null | undefined): number | null => (v !== null && v !== undefined && Number.isFinite(v) ? v : null);
  const pick = (vals: Record<string, number>): Record<string, number> => Object.fromEntries([...FREE].map((id) => [id, vals[id]!]));
  const row: Row = {
    file, ...meta, average: average,
    seconds: 0,
    avg: { rw: num(avg.result.agreement.rWeighted), status: avg.result.status, values: pick(avgValues) },
    local: { rw: num(first.rWeighted), status: first.status, values: pick(localValues) },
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
  if (truth) row.decomposition = decompose(text, file, truth, row);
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
