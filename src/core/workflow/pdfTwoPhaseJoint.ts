/**
 * The two-phase ξ refined jointly with the average model.
 *
 * pdfTwoPhaseXi.ts reads ξ in two steps: the average model is the fit on
 * screen, refined over the whole window with no local term, and only (c, a, ξ)
 * are fitted to G_obs ≈ c·[G_avg + a·γ(r; ξ)·(G_loc − G_avg)]. On G(r) of known
 * ξ (docs/reports/2026-12-11-xi-benchmark.md) that reads ξ short whatever the
 * models: the average fit, made without the local term, takes up part of the
 * local structure. Here the average model's free rows p, ξ and a refine
 * together, through MATERIA's least-squares engine:
 *
 *     G(r) = G_avg(r; p) + a·γ(r; L)·(G_loc(r) − G_avg(r; p))
 *
 * G_avg is the average model at p, its scale standing for c. G_loc is the
 * local model: a separate local structure (a subgroup CIF, refined over the
 * local box), or the average model's own rows with one box's values (the
 * same-rows local of today's two-step reading). Its scale and its instrument
 * and correlated-motion rows (pdfTwoPhaseXi's SHARED_KINDS) follow the
 * average's at every evaluation, so both models carry the same damping and
 * broadening. Its structural rows that are not `fixed` refine too (`localRows:
 * "free"`, the default: the user's decision S2 of 2026-12-12), or all are held
 * at their values (`"hold"`).
 *
 * The Jacobian is analytic where the PDF problems' are: (1 − aγ)·∂G_avg/∂p for
 * the average's rows, with aγ·∂G_loc/∂p added for a shared row; aγ·∂G_loc/∂q
 * for a free local row q; γ·(G_loc − G_avg) for a; a·∂γ/∂L·(G_loc − G_avg) for
 * the length. A column the problems cannot give falls back to the engine's
 * finite difference. jointTwoPhaseFit asks the engine for these columns
 * (`analyticDerivatives`); a caller that refines the problem itself without
 * the option runs on central differences throughout. Every column is as long
 * as the observations: the average's restraint rows follow the data, and a
 * local row's column is 0 there.
 *
 * The length's esd is the engine's (curvature × reduced χ², so the misfit
 * counts), scaled by √(N/N_ind) for the N points' correlation over π/Qmax
 * (N_ind = span·Qmax/π, as the two-step interval counts them); the intervals
 * are L ± esd and L ± 1.96·esd (the user's decision S1 of 2026-12-12: this is
 * the quoted interval; an optional profile-likelihood "check interval" is a
 * planned follow-up, not built here). G_loc's baseline −4πrρ₀ uses the local
 * structure's own density by default (`rho0: "local"`, as today's two-step
 * reading does) or the average's (`"average"`): the hook for Q4 of the ξ
 * review, which decides the default after its measurement.
 *
 * Restraints: the average's are applied (they enter its rows' χ²); the local
 * structure's are not, since G_loc is held at its box fit or refined from it.
 */

import type { PdfPattern } from "@/core/diffraction/types";
import type { StructureModel } from "@/core/crystal/types";
import type { LargeAtomMove, LinearRestraint, ParameterBinding, RefinementParameter } from "@/core/refinement/types";
import { atomMoveReading } from "@/core/diagnostics/atomMoveReading";
import { refine, type RefinementProblem } from "@/core/refinement/engine";
import { resolveTies } from "@/core/refinement/constraints";
import { applyParameters } from "@/core/workflow/apply";
import { buildPdfProblem } from "@/core/workflow/pdf";
import { expandStructureAtoms } from "@/core/diffraction/structureFactor";
import { compositionWeights, numberDensity } from "@/core/totalscattering/weights";
import { sphereEnvelope } from "@/core/pdf/forwardModel";
import { SHARED_KINDS, crossover, type CrossoverForm } from "@/core/workflow/pdfTwoPhaseXi";

/** The local model: a structure, its rows and bindings, at the values G_loc is computed from. */
export interface TwoPhaseLocalModel {
  readonly structure: StructureModel;
  readonly parameters: readonly RefinementParameter[];
  readonly bindings: readonly ParameterBinding[];
}

/** The average model as the page fitted it: its rows (their `fixed` flags say which refine jointly). */
export interface TwoPhaseAverageModel {
  readonly structure: StructureModel;
  readonly pattern: PdfPattern;
  readonly parameters: readonly RefinementParameter[];
  readonly bindings: readonly ParameterBinding[];
  readonly restraints?: readonly LinearRestraint[];
}

export interface JointTwoPhaseOptions {
  readonly form: CrossoverForm;
  /** Where the search starts: the two-step fit's length and local fraction. */
  readonly start: { readonly length: number; readonly amplitude: number };
  /** The local structure's structural rows: those not `fixed` refined too (default), or all held at their values. */
  readonly localRows?: "hold" | "free";
  /** G_loc's baseline density: the local structure's own (default) or the average's. */
  readonly rho0?: "local" | "average";
  /** Hold the length at this value (a profile's point): only the average's rows and a refine. */
  readonly fixedLength?: number;
  readonly maxIterations?: number;
}

export interface JointTwoPhaseFit {
  /** The cycles that moved an atom more than 0.5 Å (THY-128), as the engine recorded them; absent when none did. */
  readonly largeAtomMoves?: readonly LargeAtomMove[];
  readonly form: CrossoverForm;
  /** ξ (exp) or d (sphere), Å. */
  readonly length: number;
  /** The length's esd, scaled for the points' correlation (√(N/N_ind)); NaN when the curvature gives none. */
  readonly esd: number;
  /** The engine's esd before that scaling. */
  readonly esdUnscaled: number;
  /** False when the data do not determine the length or a where the fit ended (its final covariance drops a direction that holds them): then esd and the intervals are NaN (null in the MCP tool's JSON). */
  readonly determined: boolean;
  /** length ± esd and length ± 1.96·esd (the lower end at least the search's floor). */
  readonly interval: { readonly lo: number; readonly hi: number };
  readonly interval95: { readonly lo: number; readonly hi: number };
  /** a, the local fraction at r → 0, and its esd, scaled by √(N/N_ind) as the length's is. */
  readonly amplitude: number;
  readonly amplitudeEsd: number;
  /** The average model's scale at the joint fit (c in the two-step form). */
  readonly scale: number;
  /** Rw of the joint model over the window, uniform weights. */
  readonly rw: number;
  readonly status: string;
  readonly iterations: number;
  /** The average model's free rows at the joint fit, by id. */
  readonly average: Readonly<Record<string, number>>;
  /** The local structure's free rows at the joint fit, by id, when they refined. */
  readonly local?: Readonly<Record<string, number>>;
  readonly points: number;
  readonly independent: number;
  readonly warnings: readonly string[];
}

const LENGTH_ID = "twoPhase:length";
const FRACTION_ID = "twoPhase:fraction";
const LOCAL_PREFIX = "local:";
/** A row is named as part of a direction the final covariance dropped when its component there (unit vector, the engine's normalized coordinates) is at least this, as the moments fit counts it. */
const NULL_COMPONENT = 0.1;

/** A structure's number density ρ₀ (Å⁻³) at a set of row values, as the forward model takes it (core/pdf/forwardModel). */
function densityAt(structure: StructureModel, parameters: readonly RefinementParameter[], bindings: readonly ParameterBinding[], values: Readonly<Record<string, number>>, scatteringType: PdfPattern["scatteringType"]): number {
  const resolved = resolveTies(parameters, values);
  const applied = applyParameters(structure, bindings, resolved);
  const atoms = expandStructureAtoms(applied.model);
  return numberDensity(compositionWeights(atoms, scatteringType).nEff, applied.model.cell);
}

/**
 * A separate local structure's rows as G_loc takes them: its structural rows at
 * `values` (by id, else their own), its shared rows (scale, instrument,
 * correlated motion) at the average's row of the same kind.
 */
export function localStructureParameters(average: readonly RefinementParameter[], local: readonly RefinementParameter[], values: Readonly<Record<string, number>> = {}): RefinementParameter[] {
  const sharedOf = new Map<string, RefinementParameter>();
  for (const p of average) if (SHARED_KINDS.has(p.kind) && !sharedOf.has(p.kind)) sharedOf.set(p.kind, p);
  return local.map((p) => {
    const shared = SHARED_KINDS.has(p.kind) ? sharedOf.get(p.kind) : undefined;
    if (shared) return { ...p, value: shared.value };
    return values[p.id] !== undefined ? { ...p, value: values[p.id]! } : p;
  });
}

/** ∂γ/∂L at r: exp(−r/ξ)·r/ξ², or for spheres (3r/2d² − 3r³/2d⁴) inside d, 0 beyond. */
function crossoverSlope(form: CrossoverForm, length: number, r: number): number {
  if (form === "exp") return Math.exp(-r / length) * (r / (length * length));
  if (r >= length) return 0;
  return 1.5 * r / (length * length) - 1.5 * (r * r * r) / (length * length * length * length);
}

/** The joint problem and what reading its result needs (the ids of the length and a, the window's points). */
export interface JointTwoPhaseProblem {
  readonly problem: RefinementProblem;
  readonly lengthId: string;
  readonly fractionId: string;
  readonly localPrefix: string;
  readonly localFreeIds: readonly string[];
  readonly points: number;
  readonly span: number;
  readonly lengthMin: number;
  readonly lengthMax: number;
}

/**
 * The least-squares problem of the joint fit: the average model's rows (their
 * `fixed` flags as given), the local structure's free rows when `localRows` is
 * "free" (ids prefixed "local:"), the length and a.
 *
 *     G(r) = G_avg(r; p) + a·γ(r; L)·(G_loc(r; p_shared, q) − G_avg(r; p))     inside `range`
 *     ∂G/∂p = (1 − aγ)·∂G_avg/∂p   (+ aγ·∂G_loc/∂p for a shared row: the scale, Q_damp, Q_broad, δ1, δ2, …)
 *     ∂G/∂q = aγ·∂G_loc/∂q,   ∂G/∂a = γ·(G_loc − G_avg),   ∂G/∂L = a·(∂γ/∂L)·(G_loc − G_avg)
 *     L_min = max(Δr, r_min/3) (exp), r_min + 1 Å (sphere);   L_max = 100·max(span, r_max);   a ≥ 0
 *     ρ₀ "average":  G_loc += −s·E(r)·4πr·(ρ_avg − ρ_loc),   E(r) = γ₀(r/d_sp)·exp(−(Q_damp·r)²/2)
 *
 * G_avg's scale s stands for c of the two-step form, and G_loc's scale follows
 * it. A column the PDF problems cannot give analytically (and, with ρ₀
 * "average", every row that moves a density or E) is left to the engine's
 * finite difference.
 * Symbols → code: p the average's rows, q the local's (`localFreeIds`, ids
 * "local:…"); L `LENGTH_ID` (ξ or d, Å); a `FRACTION_ID`; γ `gammaAt`
 * (pdfTwoPhaseXi.ts `crossover`), ∂γ/∂L {@link crossoverSlope} (Å⁻¹);
 * G_avg `gA`, G_loc `gL` (Å⁻²); Δr `step`, r_min/r_max `range` (Å);
 * L_min/L_max `lengthMin`/`lengthMax`; s the `pdfScale` row; ρ_avg, ρ_loc
 * `rhoAvg`, `rhoLoc` (Å⁻³); Q_damp `qd` (Å⁻¹); d_sp `spd` (Å), γ₀
 * pdf/forwardModel.ts `sphereEnvelope`.
 * Reference: the two-step model's (pdfTwoPhaseXi.ts); E(r) and the baseline
 * −4πrρ₀ as the forward model forms them (Farrow et al., J. Phys.: Condens.
 * Matter 19 (2007) 335219).
 * The exp(−(Q_damp·r)²/2) in `densityShift` is a copy of the envelope in
 * pdf/forwardModel.ts `computeUnscaledGofR` (docs/EQUATIONS.md §16).
 */
export function buildJointTwoPhaseProblem(avg: TwoPhaseAverageModel, local: TwoPhaseLocalModel, range: { readonly min: number; readonly max: number }, opts: JointTwoPhaseOptions): JointTwoPhaseProblem {
  const { pattern } = avg;
  const form = opts.form;
  const localRows = opts.localRows ?? "free";
  const rho0Mode = opts.rho0 ?? "local";
  const r = pattern.points.map((p) => p.r);
  const n = r.length;
  const base = buildPdfProblem(avg.structure, pattern, avg.parameters, avg.bindings, avg.restraints ?? [], range);
  // The local rows: shared kinds follow the average's row of the same kind; the rest are the local model's own.
  const sharedOf = new Map<string, RefinementParameter>();
  for (const p of avg.parameters) if (SHARED_KINDS.has(p.kind) && !sharedOf.has(p.kind)) sharedOf.set(p.kind, p);
  const localFreeIds = localRows === "free" ? local.parameters.filter((p) => !p.fixed && !p.expression && !SHARED_KINDS.has(p.kind)).map((p) => p.id) : [];
  // The local's shared rows start at the average's values (by kind): the local problem's analytic columns are
  // evaluated at its own stored values for every row they do not vary, so a local Q_damp or δ left at another
  // value would put the columns off even though calculate() is handed the average's.
  const localRowsNorm = local.parameters.map((p) => {
    const shared = SHARED_KINDS.has(p.kind) ? sharedOf.get(p.kind) : undefined;
    return shared ? { ...p, value: shared.value } : p;
  });
  // The local structure's restraints are not applied: G_loc is held at (or refined from) its box fit, and the joint fit's restraints are the average's.
  const locProblem = buildPdfProblem(local.structure, pattern, localRowsNorm.map((p) => ({ ...p, fixed: !(localFreeIds.includes(p.id) || (SHARED_KINDS.has(p.kind) && sharedOf.has(p.kind) && !sharedOf.get(p.kind)!.fixed)) })), local.bindings, [], range);
  const localBase: Record<string, number> = Object.fromEntries(localRowsNorm.map((p) => [p.id, p.value]));
  const localValuesOf = (values: Readonly<Record<string, number>>): Record<string, number> => {
    const v: Record<string, number> = { ...localBase };
    for (const p of local.parameters) {
      const shared = SHARED_KINDS.has(p.kind) ? sharedOf.get(p.kind) : undefined;
      if (shared) v[p.id] = values[shared.id] ?? shared.value;
      else if (localFreeIds.includes(p.id)) v[p.id] = values[LOCAL_PREFIX + p.id]!;
    }
    return v;
  };

  const inWindow = Uint8Array.from(r, (x, i) => (base.weights[i]! > 0 && x >= range.min - 1e-9 && x <= range.max + 1e-9 ? 1 : 0));
  const scaleRow = avg.parameters.find((p) => p.kind === "pdfScale");
  const qdampRow = sharedOf.get("qdamp");
  const spdRow = sharedOf.get("spdiameter");
  /** −s·E(r)·4πr·(ρ_avg − ρ_loc): what moves G_loc's baseline onto the average's density. */
  const densityShift = (values: Readonly<Record<string, number>>): Float64Array | null => {
    if (rho0Mode !== "average") return null;
    const rhoAvg = densityAt(avg.structure, avg.parameters, avg.bindings, values, pattern.scatteringType);
    const lv = localValuesOf(values);
    const rhoLoc = densityAt(local.structure, local.parameters, local.bindings, lv, pattern.scatteringType);
    const s = scaleRow ? (values[scaleRow.id] ?? scaleRow.value) : 1;
    const qd = qdampRow ? (values[qdampRow.id] ?? qdampRow.value) : 0;
    const spd = spdRow ? (values[spdRow.id] ?? spdRow.value) : 0;
    return Float64Array.from(r, (x, i) => {
      if (!inWindow[i]) return 0;
      let env = qd > 0 ? Math.exp(-0.5 * (x * qd) * (x * qd)) : 1;
      if (spd > 0) env *= sphereEnvelope(x, spd);
      return -s * env * 4 * Math.PI * x * (rhoAvg - rhoLoc);
    });
  };
  const gLocAt = (values: Readonly<Record<string, number>>): Float64Array => {
    const g = locProblem.calculate(localValuesOf(values));
    const shift = densityShift(values);
    if (shift) for (let i = 0; i < n; i++) g[i] = g[i]! + shift[i]!;
    return g;
  };
  const gammaAt = (length: number): Float64Array => Float64Array.from(r, (x) => crossover(form, length, x));

  const span = (() => {
    let lo = Infinity, hi = -Infinity, count = 0;
    for (let i = 0; i < n; i++) if (inWindow[i]) { lo = Math.min(lo, r[i]!); hi = Math.max(hi, r[i]!); count++; }
    return { lo, hi, count };
  })();
  const step = span.count > 1 ? (span.hi - span.lo) / (span.count - 1) : 1;
  // The sphere's γ is 0 from d on: below the window's start it is 0 over the whole window, the length and a
  // drop out of the model, and the fit "converges" on nothing. So d starts 1 Å inside the window.
  // For exp, ξ starts at a third of the window's start (γ ≥ e⁻³ there): far below it γ is all but 0 on the
  // window, and a can run off to compensate.
  const lengthMin = form === "sphere" ? range.min + 1 : Math.max(step, range.min / 3);
  const lengthMax = Math.max(span.hi - span.lo, range.max) * 100;
  // The search starts at or above that floor. The engine clamps a step, not the start: a d given below the floor
  // would be evaluated as given on the first iteration, where its γ is 0 over the window. A held length (a
  // profile's point) is taken as given.
  const lengthStart = opts.fixedLength ?? Math.max(lengthMin, opts.start.length);

  const parameters: RefinementParameter[] = [
    ...avg.parameters.map((p) => ({ ...p })),
    ...localFreeIds.map((id) => {
      const p = local.parameters.find((q) => q.id === id)!;
      return { ...p, id: LOCAL_PREFIX + id, label: `local ${p.label}`, fixed: false };
    }),
    { id: LENGTH_ID, label: form === "exp" ? "ξ" : "d", kind: "corrLength", value: lengthStart, initialValue: lengthStart, min: lengthMin, max: lengthMax, fixed: opts.fixedLength !== undefined },
    // a ≥ 0: a negative local fraction is no crossover (two-step refuses it too).
    { id: FRACTION_ID, label: "a", kind: "scale", value: Math.max(0, opts.start.amplitude), initialValue: Math.max(0, opts.start.amplitude), min: 0, fixed: false, linear: true },
  ];

  // The engine asks for the curve and then the columns at the same values: keep the last pair of curves.
  let kept: { key: string; gA: Float64Array; gL: Float64Array } | null = null;
  const curvesAt = (values: Readonly<Record<string, number>>): { gA: Float64Array; gL: Float64Array } => {
    const key = parameters.map((p) => values[p.id] ?? p.value).join(",");
    if (kept && kept.key === key) return kept;
    kept = { key, gA: base.calculate(values), gL: gLocAt(values) };
    return kept;
  };

  // How far a cycle moved an atom (THY-128): the average's and the local structure's, whichever moved farther, by its phase.
  const avgMove = base.atomMove;
  const locMove = locProblem.atomMove;
  const atomMove: RefinementProblem["atomMove"] = avgMove || locMove
    ? (before, after) => {
        const a = avgMove?.(before, after);
        const l = locMove?.(localValuesOf(before), localValuesOf(after));
        const named = [a && { ...a, phase: "average" }, l && { ...l, phase: "local" }].filter((m): m is NonNullable<typeof m> => !!m);
        return named.reduce<(typeof named)[number] | undefined>((w, m) => (!w || m.distance > w.distance ? m : w), undefined);
      }
    : undefined;
  const problem: RefinementProblem = {
    ...(atomMove ? { atomMove } : {}),
    parameters,
    observations: base.observations,
    weights: base.weights,
    dataLength: base.dataLength ?? n,
    calculate: (values) => {
      const { gA, gL } = curvesAt(values);
      const a = values[FRACTION_ID]!;
      const g = gammaAt(values[LENGTH_ID]!);
      const y = Float64Array.from(gA);
      for (let i = 0; i < n; i++) if (inWindow[i]) y[i] = gA[i]! + a * g[i]! * (gL[i]! - gA[i]!);
      return y;
    },
    analyticColumns: (freeParams, freeValues) => {
      const values: Record<string, number> = Object.fromEntries(parameters.map((p) => [p.id, p.value]));
      freeParams.forEach((p, j) => (values[p.id] = freeValues[j]!));
      const a = values[FRACTION_ID]!;
      const length = values[LENGTH_ID]!;
      const g = gammaAt(length);
      const { gA, gL } = curvesAt(values);
      const avgFree = freeParams.filter((p) => p.id !== LENGTH_ID && p.id !== FRACTION_ID && !p.id.startsWith(LOCAL_PREFIX));
      const avgCols = base.analyticColumns ? base.analyticColumns(avgFree, avgFree.map((p) => values[p.id]!)) : avgFree.map(() => null);
      // The local problem's columns, for its free rows and the shared rows the average frees.
      const lv = localValuesOf(values);
      const locFreeRows = locProblem.parameters.filter((p) => !p.fixed);
      const locCols = locProblem.analyticColumns ? locProblem.analyticColumns(locFreeRows, locFreeRows.map((p) => lv[p.id]!)) : locFreeRows.map(() => null);
      const locColOfKind = (kind: string): Float64Array | null => {
        const k = locFreeRows.findIndex((p) => p.kind === kind && SHARED_KINDS.has(kind));
        return k >= 0 ? (locCols[k] ?? null) : null;
      };
      // With G_loc on the average's density, rows that move either density or the envelope go to finite differences.
      const densityMoves = (p: RefinementParameter): boolean => rho0Mode === "average" && (p.kind === "cellLength" || p.kind === "cellAngle" || p.kind === "occupancy" || p.kind === "qdamp" || p.kind === "spdiameter");
      return freeParams.map((p) => {
        if (p.id === LENGTH_ID) return Float64Array.from(gA, (v, i) => (i < n && inWindow[i] ? a * crossoverSlope(form, length, r[i]!) * (gL[i]! - v) : 0));
        if (p.id === FRACTION_ID) return Float64Array.from(gA, (v, i) => (i < n && inWindow[i] ? g[i]! * (gL[i]! - v) : 0));
        if (p.id.startsWith(LOCAL_PREFIX)) {
          if (densityMoves(p)) return null;
          const k = locFreeRows.findIndex((q) => q.id === p.id.slice(LOCAL_PREFIX.length));
          const col = k >= 0 ? locCols[k] : null;
          if (!col) return null;
          // As long as the observations: the local problem has no restraint rows, the joint problem has the
          // average's after the data, and a local row has no part in them (0). A column left short reads as
          // NaN there, and the engine takes the row for a dead one.
          const out = new Float64Array(base.observations.length);
          for (let i = 0; i < n; i++) if (inWindow[i]) out[i] = a * g[i]! * col[i]!;
          return out;
        }
        if (densityMoves(p)) return null;
        const col = avgCols[avgFree.indexOf(p)];
        if (!col) return null;
        if (p.kind === "pdfScale") {
          // G_loc (and its density shift) is linear in the scale too.
          const s = values[p.id]!;
          return Float64Array.from(col, (v, i) => (i < n && inWindow[i] ? (1 - a * g[i]!) * v + a * g[i]! * (s !== 0 ? gL[i]! / s : 0) : v));
        }
        if (SHARED_KINDS.has(p.kind)) {
          const lc = locColOfKind(p.kind);
          if (!lc) return null;
          return Float64Array.from(col, (v, i) => (i < n && inWindow[i] ? (1 - a * g[i]!) * v + a * g[i]! * lc[i]! : v));
        }
        return Float64Array.from(col, (v, i) => (i < n && inWindow[i] ? (1 - a * g[i]!) * v : v));
      });
    },
  };

  return { problem, lengthId: LENGTH_ID, fractionId: FRACTION_ID, localPrefix: LOCAL_PREFIX, localFreeIds, points: span.count, span: span.hi - span.lo, lengthMin, lengthMax };
}

/**
 * The warnings on the directions the fit's final covariance dropped (the engine's `nullDirections`: unit vectors,
 * row id → component). Any component of the length or a in one leaves them undetermined (`determined`); what the
 * warning names as the cause depends on whose direction it is:
 *   - the length's or a's own (a component of NULL_COMPONENT or more): the crossover is not in the model there;
 *   - other rows', with only a small part of the length or a: those rows are what the fit cannot resolve (two cell
 *     lengths of a nearly cubic cell trading off), so they are named, and the crossover is not said to vanish;
 *   - a direction that holds neither (positions freed together along a polar axis): its rows are named, and the
 *     length's esd stands.
 */
export function droppedDirectionWarnings(form: CrossoverForm, directions: readonly Readonly<Record<string, number>>[], labelOf: (id: string) => string): string[] {
  const part = (d: Readonly<Record<string, number>>, id: string): number => Math.abs(d[id] ?? 0);
  const holds = (d: Readonly<Record<string, number>>): boolean => LENGTH_ID in d || FRACTION_ID in d;
  const own = (d: Readonly<Record<string, number>>): boolean => part(d, LENGTH_ID) >= NULL_COMPONENT || part(d, FRACTION_ID) >= NULL_COMPONENT;
  const rowsOf = (ds: readonly Readonly<Record<string, number>>[]): string[] =>
    [...new Set(ds.flatMap((d) => Object.keys(d).filter((id) => id !== LENGTH_ID && id !== FRACTION_ID && part(d, id) >= NULL_COMPONENT)))].map(labelOf);
  const name = form === "exp" ? "length ξ" : "diameter d";
  const out: string[] = [];
  if (directions.some((d) => holds(d) && own(d))) out.push(`The data do not determine the ${name} or the amplitude a: the fit holds them in a direction it cannot resolve (the crossover vanishes over the window). ξ is not determined.`);
  const others = directions.filter((d) => holds(d) && !own(d));
  if (others.length) {
    const rows = rowsOf(others);
    const small = [...(others.some((d) => LENGTH_ID in d) ? ["the length"] : []), ...(others.some((d) => FRACTION_ID in d) ? ["the amplitude a"] : [])];
    out.push(`The data do not determine the ${name} or the amplitude a: the fit cannot resolve a direction made mostly of ${rows.length ? rows.join(", ") : "several other rows"} (rows that trade off against each other where the fit ended), and ${small.join(" and ")} ${small.length > 1 ? "have" : "has"} a small part in it, so no esd can be given. ξ is not determined.`);
  }
  const apart = rowsOf(directions.filter((d) => !holds(d)));
  if (apart.length) out.push(`The data do not determine these rows where the fit ended: ${apart.join(", ")}. They move in a direction the fit cannot resolve (as positions freed together along a polar axis do), so their values are not determined. The length and the amplitude a are not in that direction.`);
  return out;
}

/**
 * The joint fit of one crossover form over `range` (inside the window the
 * average was fitted over): the average's free rows, the length and a refined
 * together, G_loc from `local`.
 *
 *     esd(L) = esd_engine(L)·√(N/N_ind),   N_ind = max(1, min(N, span·Qmax/π))
 *     interval: [max(L_min, L − esd), L + esd],   95 %: L ± 1.96·esd (the same floor)
 *
 * esd_engine is the engine's (the curvature × the reduced χ²); a's esd is
 * scaled the same way. NaN for both when the final covariance drops a
 * direction holding L or a (`determined` false).
 * Symbols → code: L `length` (Å); esd `esd`, esd_engine `esdUnscaled` (Å);
 * N `count` (the window's points); N_ind `independent`; Qmax
 * `avg.pattern.qmax` (Å⁻¹); span `built.span` (Å).
 */
export function jointTwoPhaseFit(avg: TwoPhaseAverageModel, local: TwoPhaseLocalModel, range: { readonly min: number; readonly max: number }, opts: JointTwoPhaseOptions): JointTwoPhaseFit {
  const built = buildJointTwoPhaseProblem(avg, local, range, opts);
  const { lengthMin, lengthMax, localFreeIds } = built;
  const form = opts.form;
  const scaleRow = avg.parameters.find((p) => p.kind === "pdfScale");
  const res = refine(built.problem, { maxIterations: opts.maxIterations ?? 60, analyticDerivatives: true });
  const length = res.parameters[LENGTH_ID] ?? opts.start.length;
  const qmax = avg.pattern.qmax;
  const count = built.points;
  const independent = qmax !== undefined && qmax > 0 ? Math.max(1, Math.min(count, (built.span * qmax) / Math.PI)) : count;
  // A length or a in a direction the FINAL covariance dropped is not determined by the data, whatever the status
  // says. Only the end point counts: the diagnostics' `singularParameterIds` also gathers what any earlier
  // iteration dropped (the length's column is 0 while a sits at 0, at a start or on a step onto its bound), and
  // that says nothing about where the fit ended. `nullDirections` holds the final covariance's dropped directions
  // alone, a dead column among them.
  const finalNull = res.diagnostics?.nullDirections ?? [];
  const determined = !finalNull.some((d) => LENGTH_ID in d || FRACTION_ID in d);
  const esdUnscaled = determined ? (res.esd[LENGTH_ID] ?? NaN) : NaN;
  const esd = esdUnscaled * Math.sqrt(count / independent);
  const bound = (k: number) => ({ lo: Math.max(lengthMin, length - k * esd), hi: length + k * esd });
  const avgFreeIds = avg.parameters.filter((p) => !p.fixed && !p.expression).map((p) => p.id);
  const warnings: string[] = [];
  if (!(qmax !== undefined && qmax > 0)) warnings.push("No Qmax is known for these data: the esd counts every point as independent, so the interval is too narrow.");
  const labelOf = new Map(built.problem.parameters.map((p) => [p.id, p.label]));
  warnings.push(...droppedDirectionWarnings(form, finalNull, (id) => labelOf.get(id) ?? id));
  if (res.status !== "converged") warnings.push(`The joint fit stopped ${res.status === "maxIterations" ? "at its iteration limit" : `with status "${res.status}"`}: its ξ is not a converged value.`);
  if (length <= lengthMin * 1.0001 || length >= lengthMax * 0.9999) warnings.push("The length ran to the end of its range: the data do not hold a crossover inside it.");
  if (Number.isFinite(esd) && esd > length / 2) warnings.push("The length's esd is more than half its value: the crossover is poorly determined.");
  const amplitude = res.parameters[FRACTION_ID] ?? opts.start.amplitude;
  if (amplitude <= 1e-9) warnings.push("a ran to 0: the fit takes no local term, so there is no crossover to read.");
  else if (amplitude > 1.5) warnings.push(`a = ${amplitude.toPrecision(3)}, above 1.5: the local model holds much less of the local structure than the data, or the length is at its floor. Read ξ with care.`);
  // A cycle that moved an atom far (THY-128): the one line among the warnings the ξ panel, the worker and the MCP tool give, and the records.
  const atomMove = atomMoveReading(res);
  if (atomMove) warnings.push(atomMove.summary);
  return {
    ...(res.diagnostics?.largeAtomMoves?.length ? { largeAtomMoves: res.diagnostics.largeAtomMoves } : {}),
    form,
    length,
    determined,
    esd,
    esdUnscaled,
    interval: bound(1),
    interval95: bound(1.96),
    amplitude,
    amplitudeEsd: determined ? (res.esd[FRACTION_ID] ?? NaN) * Math.sqrt(count / independent) : NaN,
    scale: scaleRow ? (res.parameters[scaleRow.id] ?? scaleRow.value) : 1,
    rw: res.agreement.rWeighted ?? NaN,
    status: res.status,
    iterations: res.history.length,
    average: Object.fromEntries(avgFreeIds.map((id) => [id, res.parameters[id]!])),
    ...(localFreeIds.length ? { local: Object.fromEntries(localFreeIds.map((id) => [id, res.parameters[LOCAL_PREFIX + id]!])) } : {}),
    points: count,
    independent,
    warnings,
  };
}

/** The caution wherever a two-phase length is reported (the user's decision on the γ form, 2026-12-12). */
export const CROSSOVER_FORM_CAUTION = "ξ assumes a crossover form; it is not a domain or twin size.";

/**
 * Δχ² between the two forms fitted to the same data: χ²(sphere) − χ²(exp), counted as the two-step reading counts
 * its `support`: on the better fit's residual variance (its rss over N − the free rows), the difference cut by
 * N_ind/N for the points' correlation. Both Rw are over the same points and weights, so rss ∝ Rw². Positive:
 * exp(−r/ξ) fits better; negative: the spherical regions. Null when either Rw is not a positive finite number.
 */
export function formDeltaChi2(exp: { readonly rw: number }, sphere: { readonly rw: number }, count: { readonly points: number; readonly independent: number; readonly free: number }): number | null {
  const best = Math.min(exp.rw, sphere.rw) ** 2;
  if (!Number.isFinite(exp.rw) || !Number.isFinite(sphere.rw) || !(best > 0) || !(count.points > 0)) return null;
  return ((sphere.rw ** 2 - exp.rw ** 2) / best) * Math.max(1, count.points - count.free) * (count.independent / count.points);
}

/** The forms' note of a result: the caution, and Δχ² between the forms where both were fitted. */
export function formsNote(twoStep: number | null, joint: number | null, independent: number): string {
  const signed = (x: number): string => `${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(1)}`;
  const parts = [...(twoStep !== null ? [`two-step ${signed(twoStep)}`] : []), ...(joint !== null ? [`joint ${signed(joint)}`] : [])];
  if (!parts.length) return `${CROSSOVER_FORM_CAUTION} No Δχ² between the forms: both were not fitted.`;
  return `${CROSSOVER_FORM_CAUTION} Δχ² between the forms fitted, sphere − exp, on about ${Math.round(independent)} independent points: ${parts.join(", ")}. Positive: exp(−r/ξ) fits better; negative: the spherical regions do.`;
}

/** A length as the two-start warnings write it (three decimals, trailing zeros dropped). */
const fmtR = (x: number): string => String(+x.toFixed(3));

/**
 * One form's joint fit from two starts: the length given and twice it (the two-step's length and twice it, as
 * the MCP tool and the page run it). Each start is run on its own: one that throws leaves the other's result,
 * with a warning that names the failed start (both throwing rethrows the first's error). Of two results the
 * lower Rw is kept, a finite Rw before a non-finite one; ends that disagree by more than two combined esds or
 * 5 % add a warning (the fit has more than one minimum near its start).
 */
export function jointFromTwoStarts(fit: (length: number) => JointTwoPhaseFit, length0: number): JointTwoPhaseFit {
  const lengths = [length0, 2 * length0] as const;
  const tried = lengths.map((length) => {
    try {
      return { length, fit: fit(length) };
    } catch (e) {
      return { length, error: e };
    }
  });
  const ok = tried.filter((t): t is { length: number; fit: JointTwoPhaseFit } => "fit" in t);
  if (ok.length === 0) throw tried[0]!.error;
  if (ok.length === 1) {
    const failed = tried.find((t) => !("fit" in t))! as { length: number; error: unknown };
    const why = failed.error instanceof Error ? failed.error.message : String(failed.error);
    const kept = ok[0]!;
    return { ...kept.fit, warnings: [...kept.fit.warnings, `The joint fit from ${fmtR(failed.length)} Å failed (${why}); the fit from ${fmtR(kept.length)} Å is kept.`] };
  }
  const [a, b] = [ok[0]!.fit, ok[1]!.fit];
  const best = Number.isFinite(b.rw) && (!Number.isFinite(a.rw) || b.rw < a.rw) ? b : a;
  const spread = Math.abs(a.length - b.length);
  const tolerance = Math.max(2 * Math.hypot(Number.isFinite(a.esd) ? a.esd : 0, Number.isFinite(b.esd) ? b.esd : 0), 0.05 * best.length);
  if (!(spread <= tolerance)) {
    return { ...best, warnings: [...best.warnings, `The joint fit depends on its start: from ${fmtR(length0)} and ${fmtR(2 * length0)} Å it ended at ${fmtR(a.length)} and ${fmtR(b.length)} Å (the lower Rw is kept). The local model may match the data poorly; read ξ with care.`] };
  }
  return best;
}
