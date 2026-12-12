/**
 * The ξ benchmark's twin-laminate toy (scripts/xi-benchmark/twin.py): one G(r)
 * file through MATERIA's two ξ readings, as xiBenchmark.ts runs the domain
 * toy's, with the page model the toy needs.
 *
 * The toy: the B2 cell strained orthorhombically, ε = ±diag(e, −e, 0), in
 * coherent twin layers on (110) planes whose walls fall at random (a mean
 * layer thickness ℓ). The page model is the B2 cell in Pmmm, so a, b and c
 * refine apart: scale, a, b, c and both B_iso are free; Q_damp and Q_broad are
 * held at the instrument's values. The average fit over the window, the
 * boxcar's lowest box as the local model (the view's default), and both
 * readings, as on main. Used by scripts/xi-benchmark/run.ts (`--toy twin`) and
 * xiBenchmark.test.ts.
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
import { BOX, FIT_RANGE, LOCAL_BOX, exactInterval, type Decomposition, type Row, type TruthCurves } from "@/testSupport/xiBenchmark";

/** The B2 cell in Pmmm (scripts/xi-benchmark/b2_pmmm.cif): a, b and c refine apart. */
export const B2_PMMM_CIF = `data_b2_toy_pmmm
_cell_length_a 2.9
_cell_length_b 2.9
_cell_length_c 2.9
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
_symmetry_space_group_name_H-M 'P m m m'
_space_group_IT_number 47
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

const TWIN_FREE = new Set(["pdfScale", "cell_a", "cell_b", "cell_c", "B_Ni1", "B_Fe1"]);
const HELD: Record<string, number> = { qdamp: 0.03, qbroad: 0.01 };

/**
 * The page's rows. The cell starts with a ≠ b by a little: on a = b exactly the
 * twin's split is a stationary point of the fit (a ↔ b give the same G(r)).
 */
function twinRows(params: readonly RefinementParameter[]): RefinementParameter[] {
  return params.map((p) => {
    if (p.id in HELD) return { ...p, value: HELD[p.id]!, initialValue: HELD[p.id]!, fixed: true };
    if (p.id === "cell_a") return { ...p, value: 2.905, initialValue: 2.905, fixed: false };
    if (p.id === "cell_b") return { ...p, value: 2.895, initialValue: 2.895, fixed: false };
    return { ...p, fixed: !TWIN_FREE.has(p.id) };
  });
}

/** The two-phase ξ with each of G_avg and G_loc refined or the truth, as xiBenchmark's `decompose`, on the Pmmm rows. */
function decomposeTwin(pattern: ReturnType<typeof parse_pdf_data>["pattern"], structure: ReturnType<typeof parse_structure>["structure"], built: ReturnType<typeof build_pdf_model>, truth: TruthCurves, row: Row): Decomposition {
  const at = (vals: Record<string, number>): RefinementParameter[] => built.parameters.map((p) => ({ ...p, value: HELD[p.id] ?? vals[p.id] ?? p.value }));
  const avgParams = at(row.avg.values);
  const avg = pdfCurves(structure, pattern, avgParams, built.bindings, FIT_RANGE);
  const loc = pdfCurves(structure, pattern, localModelParameters(avgParams, row.local.values), built.bindings, FIT_RANGE);
  if (truth.gLoc.length !== avg.x.length) throw new Error("truth curves are not on the file's grid");
  const plan = { range: FIT_RANGE, local: LOCAL_BOX, width: BOX.width, step: BOX.step, qmax: pattern.qmax! };
  const fit = (yAvg: ArrayLike<number>, yLoc: ArrayLike<number>) => twoPhaseCorrelationLength({ x: avg.x, yObs: avg.yObs, yAvg, yLoc }, plan).fits?.exp ?? null;
  const xi = (yAvg: ArrayLike<number>, yLoc: ArrayLike<number>): number | null => fit(yAvg, yLoc)?.length ?? null;
  const truthFit = fit(truth.gAvg, truth.gLoc);
  const inWindow = (r: number): boolean => r >= FIT_RANGE.min - 1e-9 && r <= FIT_RANGE.max + 1e-9;
  const misfit = estimate_correlation_length({ residual: { r: [...avg.x], gObs: [...avg.yObs], gCalc: avg.x.map((r, i) => (inWindow(r) ? truth.gAvg[i]! : 0)) }, pattern, range: FIT_RANGE, width: BOX.width, step: BOX.step, qdamp: HELD.qdamp! });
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

/** One twin-laminate file through the readings; `meta.xi` is the toy's mean layer thickness ℓ. */
export async function runTwin(text: string, file: string, meta: { xi: number; snr: number | null; draw: number | null }, truth?: TruthCurves): Promise<Row> {
  const t0 = performance.now();
  const { pattern, summary } = parse_pdf_data({ text, filename: file });
  if (pattern.scatteringType !== "neutron" || summary.qmax !== 25 || summary.qdamp !== 0.03) {
    throw new Error(`${file}: header not read as written (${pattern.scatteringType}, qmax ${summary.qmax}, qdamp ${summary.qdamp})`);
  }
  const { structure } = parse_structure({ cif: B2_PMMM_CIF });
  const built = build_pdf_model({ structure, pattern });
  const missing = [...TWIN_FREE].filter((id) => !built.parameters.some((p) => p.id === id));
  if (missing.length) throw new Error(`rows not built: ${missing.join(", ")}`);
  const parameters = twinRows(built.parameters);
  const avg = await refine_pdf({ structure, pattern, parameters, bindings: built.bindings, restraints: built.restraints, fitRange: FIT_RANGE });
  const avgValues = Object.fromEntries(avg.parameters.map((p) => [p.id, p.value]));
  const misfit = estimate_correlation_length({ residual: avg.residual, pattern, range: FIT_RANGE, width: BOX.width, step: BOX.step, qdamp: HELD.qdamp! });
  // A boxcar needs two boxes: the first, seeded from the average fit, is the local model. Its start splits a and b
  // again, as the page's did: an average fit that closed them would leave the box on the a = b stationary point.
  const boxStart = avg.parameters.map((p) => (p.id === "cell_a" || p.id === "cell_b" ? { ...p, value: p.value + (p.id === "cell_a" ? 0.005 : -0.005) } : p));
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
  const pick = (vals: Record<string, number>): Record<string, number> => Object.fromEntries([...TWIN_FREE].map((id) => [id, vals[id]!]));
  const row: Row = {
    file, ...meta, average: "shared",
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
  if (truth) row.decomposition = decomposeTwin(pattern, structure, built, truth, row);
  row.seconds = (performance.now() - t0) / 1000;
  return row;
}
