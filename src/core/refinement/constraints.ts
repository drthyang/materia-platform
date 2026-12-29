/**
 * Minimal constraint system (Phase 8): fixed/free and bounds are handled by the
 * engine; this module adds direct parameter *tying* and *grouping*.
 *
 * Deliberately not a symbolic language. A tie expression is one of:
 *   "= id"                    → value equals parameter `id`
 *   "= factor*id"             → value equals factor × parameter `id`
 *   "= factor*id + c"         → value equals factor × parameter `id` plus constant c
 *   "= [±|factor*]hypot(a,b,…)" → value equals ±(factor ×) √(a² + b² + …) — the
 *                               magnitude tie: a moment amplitude equal to the
 *                               size of another sublattice's moment, whose
 *                               amplitudes a, b, … lie along orthonormal modes
 *   "= c ± [factor*]sum(a,b,…)" → value equals c ± (factor ×) (a + b + …) — the
 *                               sum tie: a shared site's last occupancy, its
 *                               total minus the others' (`remainderOf`)
 * Each id can also be a quoted JSON string. Other forms throw.
 */

import type { RefinementParameter, RefinementResult } from "@/core/refinement/types";

export type ParsedTie =
  | { readonly kind: "linear"; readonly factor: number; readonly refId: string; readonly constant: number }
  | { readonly kind: "norm"; readonly factor: number; readonly refIds: readonly string[] }
  | { readonly kind: "sum"; readonly constant: number; readonly factor: number; readonly refIds: readonly string[] };

const bare = String.raw`[A-Za-z_][\w:-]*`;
const quoted = String.raw`"(?:[^"\\]|\\.)*"`;
const wholeId = new RegExp(`^${bare}$`);
const argument = new RegExp(`${bare}|${quoted}`, "g");
const spaces = new RegExp(String.raw`(${quoted})|\s+`, "g");
const linear = new RegExp(String.raw`^(?:([+-]?\d*\.?\d+)\*)?(${argument.source})([+-]\d*\.?\d+)?$`);
const list = /^(?:([+-]?\d*\.?\d+)(?=[+-]))?([+-])?(?:(\d*\.?\d+)\*)?(sum|hypot)\((.+)\)$/s;

/** Keep ordinary ids as written. A quoted id is one JSON string, including any commas or spaces. */
export const tieId = (id: string): string => wholeId.test(id) ? id : JSON.stringify(id);
const readId = (id: string): string => id.startsWith('"') ? JSON.parse(id) : id;

export function parseTie(expression: string): ParsedTie {
  const s = expression.replace(spaces, "$1");
  if (!s.startsWith("=")) throw new Error(`Tie expression must start with "=": "${expression}"`);
  const body = s.slice(1);
  const m = linear.exec(body);
  if (m) return { kind: "linear", factor: Number(m[1] ?? 1), refId: readId(m[2]!), constant: Number(m[3] ?? 0) };
  const t = list.exec(body);
  // Matching whole ids preserves commas inside quotes. Rejoining checks every separator. Only sum allows a constant.
  const ids = t?.[5]!.match(argument);
  if (t && ids && ids.join(",") === t[5] && (t[4] === "sum" || !t[1])) {
    const factor = (t[2] === "-" ? -1 : 1) * Number(t[3] ?? 1);
    const refIds = ids.map(readId);
    return t[4] === "sum" ? { kind: "sum", constant: Number(t[1] ?? 0), factor, refIds } : { kind: "norm", factor, refIds };
  }
  throw new Error(`Unsupported tie expression: "${expression}"`);
}

/**
 * The group tag of a tie the user (or the Agent) made — two ADPs or two
 * occupancies constrained to one refined value. The spec regenerates its own
 * ties (shared sites, symmetry) on every rebuild; this tag marks the ones to
 * carry over, which the spec knows nothing of.
 */
export const USER_TIE_GROUP = "user-tie";

/** Whether a row follows a tie the user made ("= leader", tagged USER_TIE_GROUP). */
export function isUserTie(p: RefinementParameter): boolean {
  return p.group === USER_TIE_GROUP && !!p.expression;
}

/**
 * Whether a row refines: free, and not tied. A tied row takes its value from
 * its tie on every evaluation (`resolveTies`), whatever its `fixed` flag says:
 * counted as free it would be a column of zeros in the Jacobian and one degree
 * of freedom too few in χ²/dof and every esd.
 */
export function refines(p: Pick<RefinementParameter, "fixed" | "expression">): boolean {
  return !p.fixed && !p.expression;
}

/** The parameter ids a tie expression reads. */
export function tieReferences(expression: string): string[] {
  return [...referencesOf(parseTie(expression))];
}

/** Read a tie where a bad expression is left for resolveTies to report. */
export function savedTie(p: RefinementParameter): ParsedTie | undefined {
  try {
    return p.expression ? parseTie(p.expression) : undefined;
  } catch {
    return undefined;
  }
}

export function savedTieReferences(p: RefinementParameter): readonly string[] | undefined {
  const tie = savedTie(p);
  return tie && referencesOf(tie);
}

/** A tie expression reading the same rows under new ids (its factor and constant kept); unchanged when none is renamed. */
export function renamedTie(expression: string, rename: (id: string) => string): string {
  const tie = parseTie(expression);
  if (referencesOf(tie).every((id) => rename(id) === id)) return expression;
  if (tie.kind === "norm") {
    const sign = tie.factor === 1 ? "" : tie.factor === -1 ? "-" : `${tie.factor}*`;
    return `= ${sign}hypot(${tie.refIds.map(rename).map(tieId).join(", ")})`;
  }
  if (tie.kind === "sum") return sumTie(tie.constant, tie.factor, tie.refIds.map(rename));
  return linearTie(rename(tie.refId), tie.factor, tie.constant);
}

const referencesOf = (tie: ParsedTie): readonly string[] => (tie.kind === "linear" ? [tie.refId] : tie.refIds);

/** What a tie gives from the values it reads. */
function tieValue(tie: ParsedTie, values: Readonly<Record<string, number>>): number {
  if (tie.kind === "linear") return tie.factor * values[tie.refId]! + tie.constant;
  let sum = 0;
  if (tie.kind === "norm") {
    for (const id of tie.refIds) sum += values[id]! * values[id]!;
    return tie.factor * Math.sqrt(sum);
  }
  for (const id of tie.refIds) sum += values[id]!;
  return tie.constant + tie.factor * sum;
}

/**
 * Every tie worked out, each after the ties it reads, whatever order the rows
 * stand in. A tie that cannot be (its expression, a parameter that is not
 * there) keeps its given value and has its reason in `faults`; one that reads
 * it reads that value. A tie in a loop has no value of its own, nor has one
 * that reads a loop: each keeps its given value. `inOrder`: the ties worked
 * out, as they were.
 */
function workOutTies(params: readonly RefinementParameter[], values: Readonly<Record<string, number>>): { readonly values: Record<string, number>; readonly faults: ReadonlyMap<string, string>; readonly inOrder: readonly { readonly row: RefinementParameter; readonly tie: ParsedTie }[] } {
  const out: Record<string, number> = { ...values };
  const faults = new Map<string, string>();
  const inOrder: { row: RefinementParameter; tie: ParsedTie }[] = [];
  const tied = params.filter((p) => p.expression);
  if (tied.length === 0) return { values: out, faults, inOrder };
  const byId = new Map(tied.map((p) => [p.id, p]));
  const seen = new Set<string>();
  /** The rows being worked out, each read by the one before it. */
  const open = new Set<string>();
  /** The rows in a loop, or that read one: a row that reads an open row or one of these. */
  const looped = new Set<string>();
  const visit = (p: RefinementParameter): void => {
    if (seen.has(p.id)) return;
    seen.add(p.id);
    let tie: ParsedTie;
    try {
      tie = parseTie(p.expression!);
    } catch (e) {
      faults.set(p.id, e instanceof Error ? e.message : String(e));
      return;
    }
    open.add(p.id);
    for (const id of referencesOf(tie)) {
      const read = byId.get(id);
      if (read) visit(read);
      if (open.has(id) || looped.has(id)) looped.add(p.id);
      if (out[id] === undefined && !faults.has(p.id)) faults.set(p.id, `Tie for "${p.id}" references unknown parameter "${id}"`);
    }
    open.delete(p.id);
    if (faults.has(p.id) || looped.has(p.id)) return;
    out[p.id] = tieValue(tie, out);
    inOrder.push({ row: p, tie });
  };
  for (const p of tied) visit(p);
  for (const id of looped) if (!faults.has(id)) faults.set(id, loopFrom(id, looped, byId));
  return { values: out, faults, inOrder };
}

/** The loop a row is in, or reads, in words. */
function loopFrom(start: string, looped: ReadonlySet<string>, byId: ReadonlyMap<string, RefinementParameter>): string {
  const path = [start];
  for (;;) {
    const next = tieReferences(byId.get(path[path.length - 1]!)!.expression!).find((id) => looped.has(id))!;
    const from = path.indexOf(next);
    if (from >= 0) return `Tie for "${next}" follows itself: ${[...path.slice(from), next].join(" → ")}`;
    path.push(next);
  }
}

/** These values with every tied parameter at what its tie gives; one whose tie cannot be worked out keeps its own (`resolveTies` throws on it). */
export function tiedValues(params: readonly RefinementParameter[], values: Readonly<Record<string, number>>): Record<string, number> {
  return workOutTies(params, values).values;
}

/**
 * The tied rows whose tie cannot be worked out, as resolveTies would refuse them: it does not parse, reads a row that
 * is not there, or follows itself (or reads a row that does).
 */
export function tieFaults(params: readonly RefinementParameter[], values: Readonly<Record<string, number>>): ReadonlySet<string> {
  return new Set(workOutTies(params, values).faults.keys());
}

/**
 * Resolve tie expressions: return an id→value record where every tied parameter
 * takes its computed value, a tie to a tied parameter after the one it reads.
 * Throws on the first tie, in the rows' order, that cannot be worked out.
 */
export function resolveTies(
  params: readonly RefinementParameter[],
  values: Readonly<Record<string, number>>,
): Record<string, number> {
  const worked = workOutTies(params, values);
  if (worked.faults.size > 0) for (const p of params) if (worked.faults.has(p.id)) throw new Error(worked.faults.get(p.id));
  return worked.values;
}

/** One tied row's part in what an untied row moves. */
export interface TieFollower {
  /** The tied row. */
  readonly id: string;
  /** ∂(tied row)/∂(the untied row it follows): exact and constant, through linear and sum ties. */
  readonly factor: number;
  /**
   * What lies on the way: linear ties alone, a sum tie, or a magnitude tie
   * ("hypot"), which is not linear: `factor` is then NaN, and a derivative has
   * to come from differences of the calculated curve, which every tie is in.
   */
  readonly through: "linear" | "sum" | "norm";
}

export interface TieDependence {
  /** Each untied row that others follow, directly or through other tied rows: those rows, in the order the rows stand. */
  readonly followers: ReadonlyMap<string, readonly TieFollower[]>;
  /** Each tied row as Σ factor·(untied row) + a constant, in the order its tie reads them; null through a magnitude tie. */
  readonly of: ReadonlyMap<string, readonly { readonly id: string; readonly factor: number }[] | null>;
}

const NO_TIES: TieDependence = { followers: new Map(), of: new Map() };
/** Below this share of what it was summed from, a factor is round-off: the ways to it cancel. */
const CANCELLED = 1e-12;

/**
 * How every tied row depends on the untied ones, through any chain of ties: the
 * one place it is worked out, for every derivative and esd. A tie that cannot be
 * worked out (`resolveTies` reports it) is not in it.
 */
export function tieDependence(params: readonly RefinementParameter[]): TieDependence {
  if (!params.some((p) => p.expression)) return NO_TIES;
  const { inOrder } = workOutTies(params, Object.fromEntries(params.map((p) => [p.id, p.value])));
  /** `size`: Σ|factor| over the ways to the row, against which a sum of them that cancels is judged. */
  type Terms = Map<string, { factor: number; through: TieFollower["through"]; size: number }>;
  const termsOf = new Map<string, Terms>();
  const worst = (a: TieFollower["through"], b: TieFollower["through"]): TieFollower["through"] => (a === "norm" || b === "norm" ? "norm" : a === "sum" || b === "sum" ? "sum" : "linear");
  for (const { row, tie } of inOrder) {
    const terms: Terms = new Map();
    const own = tie.kind === "norm" ? NaN : tie.factor;
    for (const id of referencesOf(tie)) {
      for (const [root, t] of termsOf.get(id) ?? new Map([[id, { factor: 1, through: "linear" as const, size: 1 }]])) {
        const before = terms.get(root);
        const factor = t.factor === 1 ? own : own * t.factor;
        terms.set(root, { factor: before ? before.factor + factor : factor, through: worst(before?.through ?? "linear", worst(tie.kind, t.through)), size: (before?.size ?? 0) + Math.abs(own) * t.size });
      }
    }
    // Followed and cancelled out (b = a, c = 1 − a, d = sum(b, c)): it does not move with this row.
    for (const [root, t] of terms) if (Math.abs(t.factor) <= CANCELLED * t.size) terms.delete(root);
    termsOf.set(row.id, terms);
  }
  const followers = new Map<string, TieFollower[]>();
  for (const p of params) {
    for (const [root, t] of termsOf.get(p.id) ?? []) {
      (followers.get(root) ?? followers.set(root, []).get(root)!).push({ id: p.id, factor: t.factor, through: t.through });
    }
  }
  const of = new Map([...termsOf].map(([id, terms]) => [id, [...terms.values()].some((t) => t.through === "norm") ? null : [...terms].map(([root, t]) => ({ id: root, factor: t.factor }))] as const));
  return { followers, of };
}

/** The rows a refinement moves: the free ones, and every row that follows one, through any chain of ties. */
export function movingRows(params: readonly RefinementParameter[]): Set<string> {
  const { followers } = tieDependence(params);
  const moving = new Set<string>();
  for (const p of params) {
    if (p.fixed || p.expression) continue;
    moving.add(p.id);
    for (const f of followers.get(p.id) ?? []) moving.add(f.id);
  }
  return moving;
}

/**
 * What each row's uncertainty is made of, for a quantity that several rows move
 * (an atom's coordinate and its modes): the refined rows it follows, each with
 * its esd times the row's factor, sign kept. Two rows that follow one refined
 * row move together, so their parts with the same `from` add before they are
 * squared. Different refined rows are taken as independent. `esd`: every row's
 * (`esdsWithTies`). A row that follows several refined rows goes by its own esd,
 * which has their covariance in it, and under the combination it follows: rows
 * of the same one, or a multiple of it, move together. A row with an esd and no
 * refined row behind it stands for itself.
 */
export function esdParts(params: readonly RefinementParameter[], esd: Readonly<Record<string, number | undefined>>): (id: string) => readonly { readonly from: string; readonly esd: number }[] {
  const { of } = tieDependence(params);
  const free = new Set(params.filter((p) => !p.fixed && !p.expression).map((p) => p.id));
  const known = (e: number | undefined): e is number => e !== undefined && Number.isFinite(e) && e > 0;
  return (id) => {
    // A row edited since the fit, or one it follows (NaN, `esdsForDerived`): what moves with it has no esd.
    if (Number.isNaN(esd[id]) || (of.get(id) ?? []).some((t) => Number.isNaN(esd[t.id]))) return [{ from: id, esd: Number.NaN }];
    const parts = (of.get(id) ?? []).flatMap((t) => { const e = free.has(t.id) ? esd[t.id] : undefined; return known(e) ? [{ from: t.id, esd: t.factor * e }] : []; });
    const own = esd[id];
    if (parts.length === 1 || (parts.length > 1 && !known(own))) return parts;
    if (!known(own)) return [];
    const terms = [...(of.get(id) ?? [])].filter((t) => free.has(t.id)).sort((a, b) => (a.id < b.id ? -1 : 1));
    const lead = terms[0]?.factor;
    // The factors over the first one's, to 12 digits: the round-off of a chain does not part two of the same.
    return lead === undefined ? [{ from: id, esd: own }] : [{ from: terms.map((t) => `${(t.factor / lead).toPrecision(12)}*${t.id}`).join("+"), esd: Math.sign(lead) * own }];
  };
}

/** The esds of a vector that rows move along their axes: Σ over the refined rows of (Σ axis·esd)², under the root; 0 where nothing moves it, NaN where a row edited since the fit moves it (a NaN part): none. */
export function vectorEsd(size: number, moves: readonly { readonly axis: readonly number[]; readonly parts: readonly { readonly from: string; readonly esd: number }[] }[]): number[] {
  const byRow = new Map<string, number[]>();
  for (const { axis, parts } of moves) {
    for (const p of parts) {
      const sum = byRow.get(p.from) ?? byRow.set(p.from, new Array<number>(size).fill(0)).get(p.from)!;
      // A component this axis does not reach is not this row's (0·NaN would poison it).
      for (let i = 0; i < size; i++) if (axis[i] !== 0) sum[i]! += axis[i]! * p.esd;
    }
  }
  const variance = new Array<number>(size).fill(0);
  for (const sum of byRow.values()) for (let i = 0; i < size; i++) variance[i]! += sum[i]! ** 2;
  return variance.map(Math.sqrt);
}

/**
 * Every row's esd from a refinement, a tied row's included: a free row's own;
 * one that follows a single untied row, directly or through others, |f| times
 * that row's (exact: a complement occupancy carries its leader's); one that
 * follows several the combination's, which the engine works out from the full
 * covariance (`combinationEsd`, by the row's id). A row with none is absent.
 */
export function esdsWithTies(params: readonly RefinementParameter[], result: (Pick<RefinementResult, "esd" | "combinationEsd"> & Partial<Pick<RefinementResult, "parameters">>) | null | undefined): Record<string, number> {
  const out: Record<string, number> = { ...(result?.esd ?? {}) };
  if (!result) return out;
  const { of } = tieDependence(params);
  const tied = new Set(params.filter((p) => p.expression).map((p) => p.id));
  for (const p of params) {
    if (!p.expression || out[p.id] !== undefined) continue;
    const tie = savedTie(p);
    if (!tie) continue;
    // A leader that is not among these rows still has its esd in the result.
    const terms = of.has(p.id) ? of.get(p.id) : tie.kind === "linear" ? [{ id: tie.refId, factor: tie.factor }] : null;
    if (!terms) continue;
    // A sum of untied rows is the engine's; a sum that comes down to one row through its chain is that row's.
    const one = terms.length === 1 && (tie.kind === "linear" || tie.refIds.some((id) => tied.has(id))) ? terms[0]! : null;
    const e = one ? (result.esd[one.id] !== undefined ? Math.abs(one.factor) * result.esd[one.id]! : undefined) : result.combinationEsd?.[p.id];
    if (e !== undefined && Number.isFinite(e)) out[p.id] = e;
  }
  return out;
}

/** The esds a page shows beside its rows: `esdsWithTies`, less a row edited since the fit and every row that follows it (`editedSinceFit`). */
export function shownEsds(params: readonly RefinementParameter[], result: (Pick<RefinementResult, "esd" | "combinationEsd"> & Partial<Pick<RefinementResult, "parameters">>) | null | undefined): Record<string, number> {
  const out = esdsWithTies(params, result);
  for (const id of editedSinceFit(params, result)) delete out[id];
  return out;
}

const NONE: ReadonlySet<string> = new Set();

/**
 * The rows edited since a fit: the untied ones whose value is not the fitted
 * one now (by hand, a reset, the Agent), and every row that follows one of
 * them, through chains and combinations. None of them has an esd of that fit, and nothing
 * computed from them has one. A row set back to exactly its fitted value is not
 * edited. None without a fit, or a fit that does not give its values.
 */
export function editedSinceFit(params: readonly RefinementParameter[], result: Partial<Pick<RefinementResult, "parameters">> | null | undefined): ReadonlySet<string> {
  const fitted = result?.parameters;
  if (!fitted) return NONE;
  // An untied row whose value moved. A tied row's value is its tie's: it is edited when a row it follows is (a tie made
  // after the fit gives the leader's value and esd, and the engine's and the page's evaluation of a chain can part in the last digit).
  const changed = params.filter((p) => !p.expression && fitted[p.id] !== undefined && fitted[p.id] !== p.value);
  if (changed.length === 0) return NONE;
  const { followers } = tieDependence(params);
  const out = new Set<string>();
  for (const p of changed) {
    out.add(p.id);
    for (const f of followers.get(p.id) ?? []) out.add(f.id);
  }
  return out;
}

/**
 * The esds for quantities computed from the rows (coordinates, U and U_eq,
 * bond lengths, the cell volume, phase fractions): `esdsWithTies`, and NaN for
 * a row edited since the fit, so that what is computed from it has no esd
 * rather than the esd of the rows that were not edited.
 */
export function esdsForDerived(params: readonly RefinementParameter[], result: (Pick<RefinementResult, "esd" | "combinationEsd"> & Partial<Pick<RefinementResult, "parameters">>) | null | undefined): Record<string, number> {
  const out = esdsWithTies(params, result);
  for (const id of editedSinceFit(params, result)) out[id] = Number.NaN;
  return out;
}

/** Parameters with the last result's esds merged in, a tied row's from its leader's: what the CIF exports, the bundles and the report print. */
export function withEsds(params: readonly RefinementParameter[], result: RefinementResult | null | undefined): RefinementParameter[] {
  // A tied row (e.g. "= hypot(…)") reports what its tie evaluates to.
  let resolved: Record<string, number> | null = null;
  if (params.some((p) => p.expression)) {
    const values: Record<string, number> = {};
    for (const p of params) values[p.id] = p.value;
    try { resolved = resolveTies(params, values); } catch { resolved = null; }
  }
  // A row tied linearly to a free one ("= f·leader + c") carries |f| times the leader's esd, one
  // tied to a sum of free ones (a shared site's last occupancy) the sum's, from the covariance.
  // A row edited since the fit gets NaN: no esd, and none for what the CIF and the report compute from it.
  const esds = esdsForDerived(params, result);
  return params.map((p) => {
    const e = esds[p.id];
    const value = p.expression && resolved ? resolved[p.id] ?? p.value : p.value;
    return { ...p, value, ...(e !== undefined && (Number.isFinite(e) || Number.isNaN(e)) ? { esd: e } : {}) };
  });
}

/**
 * A row edited by hand (the panel, a value patch): its esd goes when its value
 * changes, unless the patch gives one. The rows that follow it take its esd, or
 * none, when the ties are applied (`withCurrentTies`).
 */
export function patchedRow(p: RefinementParameter, patch: Partial<RefinementParameter>): RefinementParameter {
  const next = { ...p, ...patch };
  return patch.value !== undefined && patch.value !== p.value && patch.esd === undefined ? withoutEsd(next) : next;
}

/**
 * The rows after values changed outside a fit (an edit, a reset, values
 * adopted), their ties applied: a row whose value is not what it was before has
 * no esd of its own any more (a saved project's, or one a tie copied).
 */
export function withoutMovedEsds(before: readonly RefinementParameter[], after: readonly RefinementParameter[]): RefinementParameter[] {
  const was = new Map(before.map((p) => [p.id, p.value]));
  return after.map((p) => (p.esd !== undefined && was.has(p.id) && was.get(p.id) !== p.value ? withoutEsd(p) : p));
}

/** The last fit less the esds that rows tied now had when they refined on their own: a tied row's is its leader's (esdsWithTies). */
export function withoutTiedEsds<R extends Pick<RefinementResult, "esd">>(result: R | null, params: readonly RefinementParameter[]): R | null {
  if (!result) return null;
  const gone = new Set(params.filter((p) => p.expression && result.esd[p.id] !== undefined).map((p) => p.id));
  return gone.size === 0 ? result : { ...result, esd: Object.fromEntries(Object.entries(result.esd).filter(([id]) => !gone.has(id))) };
}

/** A fit's own esds (`result.esd`, a refined row's) less those of rows edited since it (`editedSinceFit`). */
export function fittedEsds(params: readonly RefinementParameter[], result: Pick<RefinementResult, "esd" | "parameters"> | null | undefined): Record<string, number> {
  if (!result) return {};
  const edited = editedSinceFit(params, result);
  return edited.size === 0 ? { ...result.esd } : Object.fromEntries(Object.entries(result.esd).filter(([id]) => !edited.has(id)));
}

/** An esd that can be shown: a number above 0. Absent, 0 and NaN (a row edited since the fit, `esdsForDerived`) are none. */
export const shownEsd = (esd: number | undefined): esd is number => esd !== undefined && Number.isFinite(esd) && esd > 0;

/**
 * Grouped (equal-value) refinement (Phase 8): within each named group the first
 * member is the free "leader" and the rest are tied equal to it. Returns a new
 * parameter list with tie expressions applied, so only one value per group is
 * refined (e.g. equal occupancies or equal displacement parameters). A follower
 * is held fixed, as every tied row is ({@link refines}).
 */
export function applyEqualValueGroups(
  params: readonly RefinementParameter[],
): RefinementParameter[] {
  const leaders = new Map<string, string>();
  return params.map((p) => {
    if (!p.group) return { ...p };
    const leader = leaders.get(p.group);
    if (leader !== undefined && leader !== p.id) return { ...p, fixed: true, expression: linearTie(leader) };
    leaders.set(p.group, p.id);
    return { ...p };
  });
}

/** A change of the user's ties (ids already expanded from globs). */
export interface EqualTieUpdate {
  /** The leader first; the others take its value and follow it. */
  readonly equal?: readonly string[];
  /** More such ties at once, each the leader first: an ADP's modes held equal to another site's (SHELXL's EADP). */
  readonly groups?: readonly (readonly string[])[];
  /** Two occupancies, the alternatives of one disorder: the second is one minus the first (SHELXL's 21 and −21). */
  readonly complement?: readonly [string, string];
  /** Rows whose user tie to release. */
  readonly release?: readonly string[];
}

/** A History step's label for a tie update: each tie it makes, in a few words. */
export function tieStepLabel(update: EqualTieUpdate): string {
  const parts = [
    ...(update.complement ? [`${update.complement[1]} = 1 − ${update.complement[0]}`] : []),
    ...(update.groups?.length ? [`EADP (${update.groups.length} ADP row${update.groups.length === 1 ? "" : "s"} tied)`] : []),
    ...(update.equal?.length ? [`${update.equal.slice(1).join(", ")} = ${update.equal[0]}`] : []),
    ...(update.release?.length ? [`Released ${update.release.join(", ")}`] : []),
  ];
  return parts.length ? parts.join("; ") : "Parameters tied";
}

/** The kinds a user may tie to one value: an ADP's B or U modes, an occupancy. */
const TIEABLE_KINDS: ReadonlySet<RefinementParameter["kind"]> = new Set<RefinementParameter["kind"]>(["bIso", "uAniso", "occupancy"]);

/** A linear tie as written: `= leader`, `= factor*leader+constant`. */
export const linearTie = (leader: string, factor = 1, constant = 0): string =>
  `= ${factor === 1 ? "" : `${factor}*`}${tieId(leader)}${constant === 0 ? "" : `${constant > 0 ? "+" : ""}${constant}`}`;

/** The tie of the second of two occupancies to one minus the first. */
export const complementOf = (leader: string): string => linearTie(leader, -1, 1);

/** A sum tie as written: `= c - f*sum(a, b, …)`, the constant and the factor left out when 0 and 1. */
function sumTie(constant: number, factor: number, refIds: readonly string[]): string {
  const f = Math.abs(factor) === 1 ? "" : `${Math.abs(factor)}*`;
  const sign = factor < 0 ? "-" : constant !== 0 ? "+" : "";
  return `= ${constant !== 0 ? `${constant} ` : ""}${sign}${constant !== 0 ? " " : ""}${f}sum(${refIds.map(tieId).join(", ")})`;
}

/**
 * The tie of a shared site's last occupancy to the site's total (1 unless a
 * vacancy is set) minus the others', so the site's occupancies sum to exactly
 * that total and the others refine: for one other the complement
 * (`= -1*a+1`, or `+0.95`), for more `= 1 - sum(a, b, …)`.
 */
export const remainderOf = (others: readonly string[], total = 1): string =>
  others.length === 1 ? linearTie(others[0]!, -1, total) : sumTie(total, -1, others);

/**
 * The rows with each of `ids`, a tied row, at the value its tie gives now.
 * `reopened` (rows a project file left untied): they also take their starting
 * value from the others' and are held fixed, as a tied row never refines.
 * The same array when nothing changes.
 */
export function withTieValues(params: readonly RefinementParameter[], ids: ReadonlySet<string>, reopened = false): RefinementParameter[] {
  if (!params.some((p) => p.expression && ids.has(p.id))) return [...params];
  const now = resolveTies(params, Object.fromEntries(params.map((p) => [p.id, p.value])));
  const start = reopened ? resolveTies(params, Object.fromEntries(params.map((p) => [p.id, p.initialValue]))) : null;
  return params.map((p) => {
    if (!p.expression || !ids.has(p.id)) return p;
    if (start) return { ...p, value: now[p.id]!, initialValue: start[p.id]!, fixed: true };
    return now[p.id] === p.value ? p : { ...p, value: now[p.id]! };
  });
}

/**
 * The rows with every tied one at the value its tie gives now: what the fit and
 * the calculated curve take. A page applies it wherever a row's value changes
 * by hand (an edit, a reset, a new tie, a project opened), so that what else
 * reads the rows (the structure shown and exported, the Agent, the saved
 * project, a released tie) has the same model.
 *
 * An esd on a row goes with its value: a row that moves takes |f| times its
 * leader's, or none where the leader has none or the tie reads several. A row
 * whose tie cannot be worked out stays as it is, and the refinement reports it.
 */
export function withCurrentTies(params: readonly RefinementParameter[]): RefinementParameter[] {
  const { values, inOrder } = workOutTies(params, Object.fromEntries(params.map((p) => [p.id, p.value])));
  if (inOrder.length === 0) return [...params];
  const now = new Map(params.map((p) => [p.id, p]));
  for (const { row, tie } of inOrder) {
    const value = values[row.id]!;
    const leader = tie.kind === "linear" ? now.get(tie.refId)?.esd : undefined;
    const esd = tie.kind === "linear" && leader !== undefined ? Math.abs(tie.factor) * leader : undefined;
    const moved = value !== row.value;
    if (!moved && (tie.kind !== "linear" || row.esd === undefined || row.esd === esd)) continue;
    now.set(row.id, { ...withoutEsd(row), value, ...(esd !== undefined ? { esd } : {}) });
  }
  return params.map((p) => now.get(p.id)!);
}

const equalGroups = (update: EqualTieUpdate): (readonly string[])[] => [...(update.equal ? [update.equal] : []), ...(update.groups ?? [])];

/**
 * Check a tie change against the rows: throws on one that cannot be made
 * (fewer than two rows, mixed kinds, a kind that is not tied this way, a
 * leader that is itself tied, a row the model already ties, a release of a
 * row no user tie holds), each tie after the ones before it. Returns whether
 * it would change nothing.
 */
export function checkEqualTies(params: readonly RefinementParameter[], update: EqualTieUpdate): { readonly unchanged: boolean } {
  // The rows as the ties checked so far leave them.
  let rowsNow = params;
  const row = (id: string): RefinementParameter => {
    const p = rowsNow.find((q) => q.id === id);
    if (!p) throw new Error(`no parameter ${id}`);
    return p;
  };
  let unchanged = true;
  if (update.release) {
    if (update.release.length === 0) throw new Error("name the tied parameters to release");
    for (const id of update.release) {
      if (!isUserTie(row(id))) throw new Error(`${id} is not held by a tie made with tie_parameters`);
    }
    unchanged = false;
  }
  for (const ids of equalGroups(update)) {
    if (ids.length < 2) throw new Error("a tie needs at least two parameters: the leader first, then the ones that follow it");
    if (new Set(ids).size !== ids.length) throw new Error("a parameter is named twice");
    const rows = ids.map(row);
    const leader = rows[0]!;
    const kinds = new Set(rows.map((p) => p.kind));
    if (kinds.size > 1) throw new Error(`a tie joins parameters of one kind; these are ${[...kinds].join(" and ")}`);
    if (!TIEABLE_KINDS.has(leader.kind)) throw new Error(`${leader.kind} parameters are not tied this way: tie ADPs (B or U) or occupancies`);
    if (leader.expression) throw new Error(`${leader.id} is itself tied (${leader.expression}): lead with a parameter that refines`);
    for (const f of rows.slice(1)) {
      if (f.expression && !isUserTie(f)) throw new Error(`${f.id} is already tied by the model (${f.expression})`);
      if (!(isUserTie(f) && f.expression === linearTie(leader.id))) unchanged = false;
    }
    rowsNow = withEqualTies(rowsNow, { equal: ids });
  }
  if (update.complement) {
    const [a, b] = update.complement;
    if (a === b) throw new Error("a complement ties two different occupancies");
    const [leader, follower] = [row(a), row(b)];
    if (leader.kind !== "occupancy" || follower.kind !== "occupancy") throw new Error(`a complement ties two occupancies (occ_ rows); ${leader.kind !== "occupancy" ? leader.id : follower.id} is not one`);
    if (leader.expression) throw new Error(`${leader.id} is itself tied (${leader.expression}): lead with an occupancy that refines`);
    if (follower.expression && !isUserTie(follower)) throw new Error(`${follower.id} is already tied by the model (${follower.expression})`);
    if (follower.expression !== complementOf(leader.id)) unchanged = false;
  }
  if (equalGroups(update).length === 0 && !update.complement && !update.release) throw new Error("pass `equal`, `release`, or both");
  return { unchanged };
}

/** A row without the esd stored on it: a released one carries its leader's, which is not its own any more. */
export const withoutEsd = ({ esd: _esd, ...row }: RefinementParameter): RefinementParameter => row;

/** A row with its tie taken off: it comes back fixed at its value. */
export const untied = ({ expression: _e, group: _g, ...row }: RefinementParameter): RefinementParameter => ({ ...row, fixed: true });

/**
 * The rows with the tie change applied. `equal`'s first id leads (and each
 * group's): the others take its value and follow it ("= leader", fixed,
 * tagged USER_TIE_GROUP). A complement's second occupancy becomes one minus the
 * first. A row that followed a new follower now follows the leader, by what
 * the two ties give together (ties are not chained). A released row keeps its
 * value, fixed, without an esd. Check with checkEqualTies first.
 */
export function withEqualTies(params: readonly RefinementParameter[], update: EqualTieUpdate): RefinementParameter[] {
  let out: RefinementParameter[] = [...params];
  const released = new Set(update.release ?? []);
  // Each tie as follower = factor·leader + constant.
  const ties: { readonly ids: readonly string[]; readonly factor: number; readonly constant: number }[] = equalGroups(update).map((ids) => ({ ids, factor: 1, constant: 0 }));
  if (update.complement) ties.push({ ids: update.complement, factor: -1, constant: 1 });
  for (const { ids, factor, constant } of ties) {
    const leader = out.find((p) => p.id === ids[0]);
    if (!leader) continue;
    const followers = new Set(ids.slice(1));
    const follow = (p: RefinementParameter, f: number, c: number): RefinementParameter =>
      ({ ...p, value: f * leader.value + c, fixed: true, expression: linearTie(leader.id, f, c), group: USER_TIE_GROUP });
    out = out.map((p) => {
      if (followers.has(p.id)) return follow(p, factor, constant);
      const tie = isUserTie(p) && !released.has(p.id) ? parseTie(p.expression!) : null;
      // K = 1 − Na and Li = 1 − K give Li = Na.
      return tie?.kind === "linear" && followers.has(tie.refId) ? follow(p, tie.factor * factor, tie.factor * constant + tie.constant) : p;
    });
  }
  return out.map((p) => (released.has(p.id) && isUserTie(p) ? untied(withoutEsd(p)) : p));
}
