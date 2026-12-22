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
import { parseTie } from "@/core/refinement/constraints";
import { littleGroup } from "@/core/magnetic/magneticGroups";
import { allowedFourierModes, nullSpace, quadratureOf } from "@/core/magnetic/allowedMoments";
import { classifyPropagation, readK } from "@/core/magnetic/propagation";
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
  return "k" in read ? `k = (${read.k.map((v) => fractionText(v)).join(", ")}) is commensurate (each component a fraction with denominator ≤ 12): it is held, never refined; k is refined only for an incommensurate k` : null;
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
export function savedKOffModel(magnetic: MagneticModel | null, parameters: readonly RefinementParameter[], bindings: readonly ParameterBinding[]): { readonly line: string; readonly label: string; readonly restore: readonly { readonly id: string; readonly value: number }[] } | null {
  const k = magnetic?.propagation[0];
  const read = k ? readK(k) : null;
  if (!read || !("k" in read)) return null;
  const off: { id: string; i: number; saved: number; model: number }[] = [];
  for (const b of bindings) {
    if (b.kind !== "propagationK" || !b.targetKey) continue;
    const i = (K_COMPONENT_KEYS as readonly string[]).indexOf(b.targetKey);
    const row = parameters.find((p) => p.id === b.parameterId);
    if (i < 0 || !row || off.some((o) => o.id === row.id)) continue;
    if (Math.abs(row.value - read.k[i]!) > 1e-12) off.push({ id: row.id, i, saved: row.value, model: read.k[i]! });
  }
  if (off.length === 0) return null;
  const savedText = off.map((o) => `k${SUBSCRIPT[o.i]} = ${String(Number(o.saved.toPrecision(10))).replace(/^-/, "−")}`).join(", ");
  const modelText = off.map((o) => `k${SUBSCRIPT[o.i]} = ${fractionText(o.model, true)}`).join(", ");
  return {
    line: `Saved ${savedText}; the model's ${modelText}.`,
    label: `Restore and hold ${off.map((o) => fractionText(o.model, true)).join(", ")}`,
    restore: off.map((o) => ({ id: o.id, value: o.model })),
  };
}

/**
 * A propagation-vector row a fit would move: one free, or one tied (through any
 * chain of ties) to a free row; with that free row. Null when k is held. Where k
 * is fixed by the method (the magnetic PDF, the single-crystal fit) it is refused
 * by name.
 */
export function movingPropagationRow(parameters: readonly RefinementParameter[], bindings: readonly ParameterBinding[] = []): { readonly row: RefinementParameter; readonly by: RefinementParameter } | null {
  const byId = new Map(parameters.map((p) => [p.id, p]));
  // A row moves k when it is bound to k, whatever its own kind (a cellLength or momentMode row bound as propagationK moves it too).
  const boundToK = new Set(bindings.filter((b) => b.kind === "propagationK").map((b) => b.parameterId));
  const freeLeader = (p: RefinementParameter, seen: Set<string>): RefinementParameter | null => {
    if (seen.has(p.id)) return null;
    seen.add(p.id);
    if (!p.expression) return p.fixed ? null : p;
    let refs: readonly string[];
    try {
      const t = parseTie(p.expression);
      // A constant tie ("= 0*scale+0.25") depends on no row: its value is the same whatever the free row does.
      refs = t.factor === 0 ? [] : t.kind === "linear" ? [t.refId] : t.refIds;
    } catch {
      return null;
    }
    for (const id of refs) {
      const ref = byId.get(id);
      const found = ref ? freeLeader(ref, seen) : null;
      if (found) return found;
    }
    return null;
  };
  for (const row of parameters) {
    if (row.kind !== "propagationK" && !boundToK.has(row.id)) continue;
    const by = freeLeader(row, new Set());
    if (by) return { row, by };
  }
  return null;
}

