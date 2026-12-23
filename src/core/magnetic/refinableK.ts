/**
 * Refinable propagation vector (Track B1): k becomes a set of ordinary
 * refinement parameters, restricted to the directions symmetry leaves free.
 *
 * Which directions. Moving k must not change the symmetry the magnetic model
 * was built from, so an allowed shift δk keeps the little group G_k intact:
 * Rᵀ·δk = δk for every rotation of G_k (a Rᵀ·k ≡ k + G relation survives the
 * shift only if δk is itself invariant). This is the k-space twin of the
 * site-symmetry rule for `positionShift`: a k on a symmetry line (α,α,0) moves
 * only along the line, a k at a zone-boundary point (½,0,0) does not move.
 *
 * Why absolute components, not a shift. The workbench re-applies the refined
 * parameters onto the already-refined magnetic model, so a "k₀ + value·axis"
 * parameter would be added twice; an absolute component is idempotent. Each
 * allowed direction frees one component (the free column of the null space);
 * a component that follows another is a tie "= f·k_free + c".
 *
 * Guards (plan §B1 step 5):
 *   · a self-conjugate k (k = 0, ½-type) is refused: moving it off its special
 *     value changes the Fourier formalism itself (one arm → two arms);
 *   · a direction along which the symmetry-allowed Fourier mode space changes
 *     is dropped: the model's mode basis was derived at k₀ and is only valid
 *     where the stabilizer phases e^{2πi k·L} are generic;
 *   · bounds keep each free component inside the open interval between the
 *     half-integers around k₀, so a fit cannot walk k onto a special point.
 *
 * k is non-linear in the model, so its Jacobian columns are finite
 * differences, and the per-cycle step is capped absolutely (`maxShift`): a
 * shift larger than a satellite's width loses the minimum.
 */

import type { StructureModel, SymmetryOperation } from "@/core/crystal/types";
import { centringTranslations } from "@/core/crystal/symmetry";
import { momentAnchorPosition } from "@/core/crystal/cellExpansion";
import type { Vec3 } from "@/core/math/types";
import type { ParameterBinding, RefinementParameter } from "@/core/refinement/types";
import { resolveTies, tieReferences } from "@/core/refinement/constraints";
import { littleGroup } from "@/core/magnetic/magneticGroups";
import { allowedFourierModes, nullSpace, quadratureOf } from "@/core/magnetic/allowedMoments";
import { classifyPropagation, kFraction, readK } from "@/core/magnetic/propagation";
import type { MagneticModel } from "@/core/magnetic/types";

/** Binding target keys of the three k components (reciprocal-lattice units). */
export const K_COMPONENT_KEYS = ["k1", "k2", "k3"] as const;

/** Largest k step per refinement cycle (r.l.u.). */
export const K_MAX_SHIFT = 0.005;

/** Parameter id of k component `i` (0-based). */
export function propagationParameterId(i: number): string {
  return `prop_k${i + 1}`;
}

/** Perturbation used to probe whether the mode basis is generic along a direction. */
const PROBE = 1e-3;

/**
 * Symmetry-allowed shift directions of k: the null space of the stacked
 * (Rᵀ − I) over the little group's rotations. Each basis vector has a 1 in
 * its own free component and 0 in every other free component, so it reads
 * directly as "free component f drives the dependent ones by these factors".
 */
export function allowedKShiftDirections(parentOps: readonly SymmetryOperation[], k: Vec3): Vec3[] {
  const rows: number[][] = [];
  for (const op of littleGroup(parentOps, k)) {
    const R = op.rotation;
    for (let i = 0; i < 3; i++) {
      // Row i of Rᵀ − I is column i of R minus e_i.
      const row = [R[0]![i]!, R[1]![i]!, R[2]![i]!];
      row[i]! -= 1;
      if (row.some((x) => Math.abs(x) > 1e-9)) rows.push(row);
    }
  }
  const space = rows.length === 0 ? [[1, 0, 0], [0, 1, 0], [0, 0, 1]] : nullSpace(rows, 3, 1e-6);
  return space.map((v) => [v[0]!, v[1]!, v[2]!] as Vec3);
}

/** Real rank of a set of row vectors. */
function rank(vectors: readonly (readonly number[])[], n: number): number {
  return vectors.length === 0 ? 0 : n - nullSpace(vectors.map((v) => [...v]), n, 1e-6).length;
}

/** Real 6-vectors spanning the site's allowed complex Fourier coefficients. */
function modeSpan(ops: readonly SymmetryOperation[], position: Vec3, k: Vec3): number[][] {
  const out: number[][] = [];
  for (const m of allowedFourierModes(ops, position, k).modes) {
    const q = quadratureOf(m);
    out.push([...m.cos, ...m.sin], [...q.cos, ...q.sin]);
  }
  return out;
}

/** True when every moment's Fourier mode space is the same at k and at k + δ. */
function basisStable(structure: StructureModel, magnetic: MagneticModel, k: Vec3, dir: Vec3): boolean {
  const ops = magnetic.operations ?? structure.spaceGroup.operations;
  const kp: Vec3 = [k[0] + PROBE * dir[0], k[1] + PROBE * dir[1], k[2] + PROBE * dir[2]];
  for (const moment of magnetic.moments) {
    const site = structure.sites.find((s) => s.label === moment.siteLabel);
    if (!site) continue;
    const pos = momentAnchorPosition(structure.spaceGroup.operations, ops, site.position, moment.orbitIndex, moment.position);
    const a = modeSpan(ops, pos, k);
    const b = modeSpan(ops, pos, kp);
    const ra = rank(a, 6);
    if (ra !== rank(b, 6) || rank([...a, ...b], 6) !== ra) return false;
  }
  return true;
}

/** Bounds keeping a free component strictly between the half-integers around
 *  it — and always strictly around its own value. */
export function componentBounds(v: number): { min: number; max: number } {
  const margin = 1e-3;
  // On (or within the margin of) a half-integer along a direction symmetry
  // leaves free: the interval between half-integers would exclude v itself,
  // so allow half a zone either way instead.
  if (Math.abs(v - Math.round(2 * v) / 2) < 2 * margin) {
    return { min: v - 0.5 + margin, max: v + 0.5 - margin };
  }
  const lo = Math.floor(2 * v) / 2;
  return { min: lo + margin, max: lo + 0.5 - margin };
}

/**
 * |x| in the fixed-point form `parseTie` accepts, ALWAYS with a decimal point:
 * the tie grammar's id pattern admits '-' and digits, so "= prop_k1-1" would
 * read as a reference to a parameter named "prop_k1-1". "1.0" cannot be an id.
 */
function fixed(x: number): string {
  return Math.abs(x).toFixed(10).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, ".0");
}

/** Below this a tie factor/constant is written as absent (fixed() would print "0.0"). */
const TIE_EPS = 5e-11;

export interface PropagationKParameters {
  /** k component rows: free components (held fixed until the user frees them)
   *  and tied dependent components. Empty when k cannot be refined. */
  readonly params: RefinementParameter[];
  readonly bindings: ParameterBinding[];
  /** Directions k can move along (free-component form), after the guards. */
  readonly directions: Vec3[];
  /** Why k, or a direction of it, is not refinable. Empty when every
   *  symmetry-allowed direction survived. */
  readonly notes: string[];
}

/**
 * Parameter rows that refine the model's propagation vector. The free
 * components start fixed, like every other row the builders emit; freeing
 * them is the user's (or an agent's) decision.
 */
export function propagationKParameters(structure: StructureModel, magnetic: MagneticModel): PropagationKParameters {
  const empty = (note: string): PropagationKParameters => ({ params: [], bindings: [], directions: [], notes: [note] });
  const k = magnetic.propagation[0];
  if (!k) return empty("the magnetic model has no propagation vector");
  const cls = classifyPropagation(k, { centrings: centringTranslations(structure.spaceGroup.operations) });
  if (!cls.twoArms) {
    return empty("k is self-conjugate (k = 0 or ½-type): moving it would change the modulation from one arm to two");
  }

  const notes: string[] = [];
  const allowed = allowedKShiftDirections(structure.spaceGroup.operations, k);
  if (allowed.length === 0) return empty("k sits at a point fixed by the little group: no symmetry-allowed shift");
  const directions = allowed.filter((dir) => {
    const ok = basisStable(structure, magnetic, k, dir);
    if (!ok) notes.push(`the moment basis is special at this k along [${dir.map(fixed).join(", ")}] — held fixed`);
    return ok;
  });
  if (directions.length === 0) return { params: [], bindings: [], directions, notes };

  const freeCols = directions.map((d) => d.findIndex((x, i) => x === 1 && directions.every((o) => o === d || o[i] === 0)));
  const magId = magnetic.id;
  const params: RefinementParameter[] = [];
  const bindings: ParameterBinding[] = [];
  const bind = (i: number): void => {
    bindings.push({ parameterId: propagationParameterId(i), kind: "propagationK", targetId: magId, targetKey: K_COMPONENT_KEYS[i]! });
  };

  freeCols.forEach((col) => {
    const v = k[col]!;
    params.push({
      id: propagationParameterId(col), label: `k${col + 1} (r.l.u.)`, kind: "propagationK",
      value: v, initialValue: v, ...componentBounds(v), maxShift: K_MAX_SHIFT, fixed: true,
    });
    bind(col);
  });

  for (let i = 0; i < 3; i++) {
    if (freeCols.includes(i)) continue;
    // Dependent component: k_i = k₀_i + Σ_f d_f[i]·(k_f − k₀_f).
    const drivers = directions
      .map((d, j) => ({ col: freeCols[j]!, f: d[i]! }))
      .filter((t) => Math.abs(t.f) > 1e-9);
    if (drivers.length === 0) continue; // pinned by symmetry: stays at k₀
    if (drivers.length > 1) {
      notes.push(`k${i + 1} depends on several free components — k is held fixed`);
      return { params: [], bindings: [], directions: [], notes };
    }
    const { col, f } = drivers[0]!;
    const c = k[i]! - f * k[col]!;
    const ref = propagationParameterId(col);
    const factor = Math.abs(f - 1) < TIE_EPS ? "" : `${f < 0 ? "-" : ""}${fixed(f)}*`;
    const constant = Math.abs(c) < TIE_EPS ? "" : `${c < 0 ? "-" : "+"}${fixed(c)}`;
    const v = k[i]!;
    params.push({
      id: propagationParameterId(i), label: `k${i + 1} (r.l.u.) = ${factor.replace("*", "·")}k${col + 1}${constant}`,
      kind: "propagationK", value: v, initialValue: v, fixed: true,
      expression: `= ${factor}${ref}${constant}`,
    });
    bind(i);
  }
  return { params, bindings, directions, notes };
}

/**
 * The propagation vector a set of `propagationK` bindings resolves to, or null
 * when no binding carries a value. Components without a binding keep k₀.
 */
export function resolvePropagation(
  k0: Vec3,
  bindings: readonly ParameterBinding[],
  values: Readonly<Record<string, number>>,
): Vec3 | null {
  let out: [number, number, number] | null = null;
  for (const b of bindings) {
    if (b.kind !== "propagationK" || !b.targetKey) continue;
    const v = values[b.parameterId];
    const i = (K_COMPONENT_KEYS as readonly string[]).indexOf(b.targetKey);
    if (v === undefined || i < 0) continue;
    out ??= [k0[0], k0[1], k0[2]];
    out[i] = v;
  }
  return out;
}

/**
 * The k rows a powder page or MCP offers (the owner's decision, 2026-12-22, "a
 * commensurate k is held, never refined"): propagationKParameters' rows, none
 * for a commensurate k, with the reason. Its own reasons (a self-conjugate k,
 * one fixed by the little group) come first.
 */
export function offeredKParameters(structure: StructureModel, magnetic: MagneticModel): PropagationKParameters {
  const rows = propagationKParameters(structure, magnetic);
  const k = magnetic.propagation[0];
  const held = rows.params.length > 0 && k ? commensurateKText(k) : null;
  return held ? { params: [], bindings: [], directions: [], notes: [held] } : rows;
}

/**
 * Why a commensurate k is held, or null for an incommensurate one: each
 * component the fraction p/q (q ≤ 12) it is written as (kFraction, the reading
 * the supercell uses). The owner's decision of 2026-12-22, "a commensurate k is
 * held, never refined", on the powder page.
 */
export function commensurateKText(k: Vec3): string | null {
  const read = readK(k);
  if (!("k" in read)) return null;
  // A rough decimal (0.17) reads as its fraction (⅙): named, so that one who means an incommensurate k writes more decimals.
  const rough = k.some((v, i) => Math.abs(v - read.k[i]!) > 1e-12);
  const asRead = `(${read.k.map((v) => fractionText(v)).join(", ")})`;
  const written = `(${k.map((v) => String(Number(v.toPrecision(10))).replace(/^-/, "−")).join(", ")})`;
  return `k = ${rough ? `${written}, read as ${asRead} (more decimals for an incommensurate k),` : asRead} is commensurate (each component a fraction with denominator ≤ 12): it is held, never refined; k is refined only for an incommensurate k`;
}

/**
 * The commensurate k a model's k rows hold (the owner's rule, 2026-12-22): each
 * component with a k row is the fraction the row was built at (its
 * initialValue, kept in the saved file) where that reads as one (kFraction);
 * the others the model's; as written (readK gives the fractions). A fit that writes a refined k into the model (main's
 * Refine did) leaves the rows' initialValue as built. Null where it is not
 * commensurate.
 */
export function heldK(magnetic: MagneticModel | null, parameters: readonly RefinementParameter[], bindings: readonly ParameterBinding[]): Vec3 | null {
  const k = magnetic?.propagation[0];
  if (!k) return null;
  const out: [number, number, number] = [k[0], k[1], k[2]];
  for (const b of bindings) {
    if (b.kind !== "propagationK" || !b.targetKey) continue;
    const i = (K_COMPONENT_KEYS as readonly string[]).indexOf(b.targetKey);
    const row = parameters.find((p) => p.id === b.parameterId);
    if (i < 0 || !row) continue;
    // As written (0.17), so that the refusal says how it was read (⅙).
    if ("value" in kFraction(row.initialValue)) out[i] = row.initialValue;
  }
  // As written (0.17 stays 0.17, which commensurateKText names as read as ⅙); null where it does not read as a fraction.
  return "k" in readK(out) ? out : null;
}

const GLYPHS: Readonly<Record<string, string>> = { "1/2": "½", "1/3": "⅓", "2/3": "⅔", "1/4": "¼", "3/4": "¾", "1/5": "⅕", "2/5": "⅖", "3/5": "⅗", "4/5": "⅘", "1/6": "⅙", "5/6": "⅚", "1/8": "⅛", "3/8": "⅜", "5/8": "⅝", "7/8": "⅞" };

/** A component of a commensurate k as read (kFraction's p/q, q ≤ 12): "1/3", "-1/4", "0"; `glyph`: "⅓" where one exists. Its decimals where it is no such fraction. */
export function fractionText(v: number, glyph = false): string {
  for (let q = 1; q <= 12; q++) {
    const p = Math.round(v * q);
    if (Math.abs(p / q - v) > 1e-9) continue;
    if (q === 1) return String(p);
    const text = `${Math.abs(p)}/${q}`;
    return `${p < 0 ? "−" : ""}${glyph ? GLYPHS[text] ?? text : text}`;
  }
  return String(Number(v.toPrecision(10)));
}

const SUBSCRIPT = ["₁", "₂", "₃"] as const;

/**
 * A saved k row whose value is off its model's commensurate k (the owner's
 * decision, 2026-12-22): a project saved before k was held keeps its saved
 * calculation on opening (a bound k row overrides the model's k, held or not:
 * core/workflow/magnetic.ts), and the page says so with one click that
 * restores the row to the model's fraction and holds it. Null where every k row
 * is at its model's value, or the model's k is not commensurate.
 */
export function savedKOffModel(magnetic: MagneticModel | null, parameters: readonly RefinementParameter[], bindings: readonly ParameterBinding[]): { readonly line: string; readonly label: string; readonly restore: readonly { readonly id: string; readonly value: number; readonly untie: boolean }[]; readonly k: Vec3 } | null {
  const written = heldK(magnetic, parameters, bindings);
  const read = written ? readK(written) : null;
  if (!read || !("k" in read)) return null;
  const k = read.k;
  const off: { id: string; i: number; saved: number; model: number; untie: boolean }[] = [];
  for (const b of bindings) {
    if (b.kind !== "propagationK" || !b.targetKey) continue;
    const i = (K_COMPONENT_KEYS as readonly string[]).indexOf(b.targetKey);
    const row = parameters.find((p) => p.id === b.parameterId);
    if (i < 0 || !row || off.some((o) => o.id === row.id)) continue;
    // A row that reads as the same fraction (0.3333 for ⅓) is no mismatch.
    const own = kFraction(row.value);
    if (!("value" in own) || Math.abs(own.value - k[i]!) > 1e-12) off.push({ id: row.id, i, saved: row.value, model: k[i]!, untie: !!row.expression });
  }
  if (off.length === 0) return null;
  // One rule on the end result (the owner's D-33): Restore sets each k row off its fraction to it; then the whole tie
  // set is resolved with the page's resolver, and any k row whose value is not its fraction loses its tie and is held
  // at the fraction; again until every k row lands. Every other tie stays (a symmetry line's "= prop_k1" with k₁
  // restored too gives ¼; "= 2*prop_k1" would give ½ and goes; a chain is followed to its end).
  const kRows: { id: string; i: number; target: number }[] = [];
  for (const b of bindings) {
    if (b.kind !== "propagationK" || !b.targetKey) continue;
    const i = (K_COMPONENT_KEYS as readonly string[]).indexOf(b.targetKey);
    if (i >= 0 && parameters.some((p) => p.id === b.parameterId) && !kRows.some((r) => r.id === b.parameterId)) kRows.push({ id: b.parameterId, i, target: k[i]! });
  }
  const restoredIds = new Set(off.map((o) => o.id));
  const untie = new Set<string>();
  const resolveWith = (rows: readonly RefinementParameter[]): Record<string, number> | null => {
    try { return resolveTies(rows, Object.fromEntries(rows.map((p) => [p.id, p.value]))); } catch { return null; }
  };
  const restoredRows = (): RefinementParameter[] => parameters.map((p) => {
    const r = kRows.find((x) => x.id === p.id);
    if (!r || !restoredIds.has(p.id)) return p;
    if (untie.has(p.id) || !p.expression) {
      const { expression: _x, ...rest } = p;
      return { ...rest, value: r.target } as RefinementParameter;
    }
    return { ...p, value: r.target };
  });
  let after = resolveWith(restoredRows());
  for (let pass = 0; pass <= kRows.length; pass++) {
    const bad = kRows.filter((r) => !(Math.abs((after?.[r.id] ?? NaN) - r.target) <= 1e-12));
    if (bad.length === 0) break;
    let changed = false;
    for (const r of bad) if (!restoredIds.has(r.id)) { restoredIds.add(r.id); changed = true; }
    // A row that misses its fraction only through another k row that misses it keeps its tie for now: the cause goes
    // first (k₁ "= lead" goes, k₂ "= prop_k1" then lands); where none is the cause alone (a loop), every one goes.
    const badIds = new Set(bad.map((r) => r.id));
    const refsOf = (id: string): string[] => { try { return tieReferences(parameters.find((p) => p.id === id)!.expression ?? ""); } catch { return []; } };
    const tied = bad.filter((r) => parameters.find((p) => p.id === r.id)!.expression && !untie.has(r.id));
    const causes = tied.filter((r) => !refsOf(r.id).some((ref) => badIds.has(ref) && !untie.has(ref)));
    for (const r of causes.length ? causes : tied) { untie.add(r.id); changed = true; }
    if (!changed) break;
    after = resolveWith(restoredRows());
  }
  for (const r of kRows) {
    if (!restoredIds.has(r.id) || off.some((o) => o.id === r.id)) continue;
    off.push({ id: r.id, i: r.i, saved: parameters.find((p) => p.id === r.id)!.value, model: r.target, untie: false });
  }
  for (const o of off) o.untie = untie.has(o.id);
  // "Unchanged" by the resolved values: every row the tie named, before Restore and after.
  const before = resolveWith(parameters);
  const unchangedRefs = new Map<string, boolean>();
  for (const id of untie) {
    const row = parameters.find((p) => p.id === id)!;
    try {
      unchangedRefs.set(id, tieReferences(row.expression!).every((ref) => before && after && Math.abs((before[ref] ?? NaN) - (after[ref] ?? NaN)) <= 1e-12));
    } catch { unchangedRefs.set(id, false); }
  }
  off.sort((x, y) => x.i - y.i);
  const savedText = off.map((o) => `k${SUBSCRIPT[o.i]} = ${String(Number(o.saved.toPrecision(10))).replace(/^-/, "−")}`).join(", ");
  const modelText = off.map((o) => `k${SUBSCRIPT[o.i]} = ${fractionText(o.model, true)}`).join(", ");
  // "Unchanged" only where every row the tie names is left as it is.
  const tiedText = (rows: typeof off): string => rows.map((o) => `k${SUBSCRIPT[o.i]}`).join(", ");
  const keepsRefs = off.filter((o) => o.untie && unchangedRefs.get(o.id) === true);
  const movesRefs = off.filter((o) => o.untie && unchangedRefs.get(o.id) !== true);
  const untieText = [
    ...(keepsRefs.length ? [` Restore removes the tie on ${tiedText(keepsRefs)}; the row${keepsRefs.length === 1 ? "" : "s"} ${keepsRefs.length === 1 ? "it" : "they"} followed ${keepsRefs.length === 1 ? "is" : "are"} unchanged.`] : []),
    ...(movesRefs.length ? [` Restore removes the tie on ${tiedText(movesRefs)}, which would not give the restored fraction.`] : []),
  ].join("");
  return {
    line: `Saved ${savedText}; the model's ${modelText}.${untieText}`,
    // One component: the owner's words ("Restore and hold ¼"); several, each named (the coordinator's decision).
    label: off.length === 1 ? `Restore and hold ${fractionText(off[0]!.model, true)}` : `Restore and hold ${modelText}`,
    restore: off.map((o) => ({ id: o.id, value: o.model, untie: o.untie })),
    k,
  };
}

/**
 * A propagation-vector row a fit would move: one free, or one tied (through any
 * chain of ties) to a free row; with that free row. Null when k is held. Where k
 * is fixed by the method (the magnetic PDF, the single-crystal fit) it is refused
 * by name.
 */
export function movingPropagationRow(parameters: readonly RefinementParameter[], bindings: readonly ParameterBinding[] = []): { readonly row: RefinementParameter; readonly by: RefinementParameter } | null {
  // A row moves k when it is bound to a component of k (k1–k3), whatever its own kind (a cellLength or momentMode
  // row bound as propagationK moves it too); a propagationK row with no binding is taken as k; a binding to another
  // key moves nothing.
  const kBindings = bindings.filter((b) => b.kind === "propagationK");
  const valid = (b: ParameterBinding): boolean => b.targetKey !== undefined && (K_COMPONENT_KEYS as readonly string[]).includes(b.targetKey);
  const isK = (p: RefinementParameter): boolean => {
    const own = kBindings.filter((b) => b.parameterId === p.id);
    return own.some(valid) || (p.kind === "propagationK" && own.length === 0);
  };
  for (const row of parameters) {
    if (!isK(row)) continue;
    const by = rowMovedBy(parameters, row);
    if (by) return { row, by };
  }
  return null;
}

/**
 * The free row that moves `row` in a fit: itself when free; for a tied row,
 * judged by value, the first free row whose move (two ways) changes it (a
 * constant tie, "= 0*lead+0.25" or "= 0.25+sum(lead,-lead)", moves nothing).
 * Null when it stays.
 */
export function rowMovedBy(parameters: readonly RefinementParameter[], row: RefinementParameter): RefinementParameter | null {
  if (!row.expression) return row.fixed ? null : row;
  const base: Record<string, number> = Object.fromEntries(parameters.map((p) => [p.id, p.value]));
  const at = (values: Readonly<Record<string, number>>): number => resolveTies(parameters, values)[row.id] ?? NaN;
  const v0 = at(base);
  for (const p of parameters) {
    if (p.fixed || p.expression) continue;
    const moved = [1, -1.7].some((d) => {
      const v = at({ ...base, [p.id]: p.value + d * Math.max(1, Math.abs(p.value)) });
      return !(Math.abs(v - v0) <= 1e-12 * Math.max(1, Math.abs(v0)));
    });
    if (moved) return p;
  }
  return null;
}

