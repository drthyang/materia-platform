/**
 * Reflection generation for powder work: enumerate allowed (hkl) within a
 * d-spacing range, remove systematic absences, and group symmetry-equivalent
 * reflections into families with a multiplicity.
 */

import type { UnitCell, SpaceGroup, SymmetryOperation } from "@/core/crystal/types";
import type { Mat3, Vec3 } from "@/core/math/types";
import { reciprocalTensorA } from "@/core/crystal/unitCell";
import { isReflectionAbsent } from "@/core/crystal/symmetry";
import { ModelDomainError } from "@/core/refinement/types";

export interface Reflection {
  readonly h: number;
  readonly k: number;
  readonly l: number;
  readonly d: number;
  readonly q: number;
  /** Number of symmetry-equivalent reflections (incl. Friedel pairs). */
  readonly multiplicity: number;
}

/** Transpose-apply a rotation to Miller indices: h' = Rᵀ·h. */
function transformIndices(rot: Mat3, h: number, k: number, l: number): Vec3 {
  return [
    rot[0][0] * h + rot[1][0] * k + rot[2][0] * l,
    rot[0][1] * h + rot[1][1] * k + rot[2][1] * l,
    rot[0][2] * h + rot[1][2] * k + rot[2][2] * l,
  ];
}

// Pack a Miller index triple into one integer for fast Set membership.
// Safe for |index| < 2048 — generateReflections refuses larger index ranges.
const PACK_OFFSET = 2048;
const PACK_BASE = 4096;
function pack(h: number, k: number, l: number): number {
  return ((h + PACK_OFFSET) * PACK_BASE + (k + PACK_OFFSET)) * PACK_BASE + (l + PACK_OFFSET);
}

/**
 * Numeric Miller indices equivalent to (hkl) under the Laue group (rotation
 * parts of the space-group operations plus Friedel −(hkl)), as packed integers.
 */
function equivalentPacked(sg: SpaceGroup, h: number, k: number, l: number): Set<number> {
  const set = new Set<number>();
  for (const op of sg.operations) {
    const t = transformIndices(op.rotation, h, k, l);
    const th = Math.round(t[0]);
    const tk = Math.round(t[1]);
    const tl = Math.round(t[2]);
    set.add(pack(th, tk, tl));
    set.add(pack(-th, -tk, -tl)); // Friedel
  }
  return set;
}

/** The Laue-group equivalents of (hkl), Friedel mates included, each once. */
export function lauEquivalents(sg: SpaceGroup, h: number, k: number, l: number): Vec3[] {
  return [...equivalentPacked(sg, h, k, l)].map((p): Vec3 => [
    Math.floor(p / (PACK_BASE * PACK_BASE)) - PACK_OFFSET,
    (Math.floor(p / PACK_BASE) % PACK_BASE) - PACK_OFFSET,
    (p % PACK_BASE) - PACK_OFFSET,
  ]);
}

/** Canonical representative (lexicographically greatest) from packed indices. */
function canonicalPacked(indices: Set<number>): { h: number; k: number; l: number } {
  let bh = -Infinity, bk = -Infinity, bl = -Infinity;
  for (const p of indices) {
    const h = Math.floor(p / (PACK_BASE * PACK_BASE)) - PACK_OFFSET;
    const k = (Math.floor(p / PACK_BASE) % PACK_BASE) - PACK_OFFSET;
    const l = (p % PACK_BASE) - PACK_OFFSET;
    if (h > bh || (h === bh && k > bk) || (h === bh && k === bk && l > bl)) {
      bh = h; bk = k; bl = l;
    }
  }
  return { h: bh, k: bk, l: bl };
}

/** Bounded memo of reflection lists keyed on cell + range + space group. */
const reflCache = new Map<string, Reflection[]>();
const REFL_CACHE_MAX = 24;

/**
 * A number naming an operation list by its content (rotations and
 * translations): two lists get the same number only when they are the same
 * operations in the same order. The list's families and absences depend on
 * nothing else of the space group, so this is what the cache keys on. The
 * symbol and the count are not enough: two groups without a symbol and with
 * as many operations (P2₁ and Pm read from symop loops) shared one entry, and
 * the second got the first's absences. Worked out once per array.
 */
const operationsIdByArray = new WeakMap<readonly SymmetryOperation[], number>();
const operationsIdBySignature = new Map<string, number>();
function operationsId(operations: readonly SymmetryOperation[]): number {
  let id = operationsIdByArray.get(operations);
  if (id === undefined) {
    const signature = operations.map((op) => `${op.rotation.map((row) => row.join(",")).join(",")}/${op.translation.join(",")}`).join(";");
    id = operationsIdBySignature.get(signature);
    if (id === undefined) {
      id = operationsIdBySignature.size;
      operationsIdBySignature.set(signature, id);
    }
    operationsIdByArray.set(operations, id);
  }
  return id;
}

function reflectionCacheKey(cell: UnitCell, sg: SpaceGroup, dMin: number, dMax: number, absences: boolean, without?: { readonly from: number; readonly to: number }): string {
  // Full-precision cell values so cell-derivative Jacobian columns don't collide
  // with the base cell; other (non-cell) parameters reuse the same key → hits.
  return `${cell.a},${cell.b},${cell.c},${cell.alpha},${cell.beta},${cell.gamma}|${dMin},${dMax}|${operationsId(sg.operations)}|${absences ? "" : "noabs"}${without ? `|${without.from},${without.to}` : ""}`;
}

/** Upper limit on the Miller-index box the enumeration scans (cells). */
export const MAX_INDEX_BOX = 60_000_000;
/** Upper limit on the reflection families returned. */
export const MAX_REFLECTION_FAMILIES = 300_000;

/**
 * The reflection list cannot be listed for this cell and range: a cell length
 * that is not positive and finite, or a list too large to enumerate — a cell
 * or d-range that is wrong (a typo such as 54.2 → 542 Å, a diverged
 * refinement) or far outside what this tool targets. The list is never
 * truncated instead: a truncated list silently drops reflections and gives a
 * wrong pattern. A {@link ModelDomainError}: a refinement's trial step that
 * reaches such a cell is rejected, not the refinement.
 */
export class ReflectionLimitError extends ModelDomainError {
  /** Which limit the list passed, and by how much; absent for a cell length that is not a length. */
  readonly over?: ReflectionLimitOver;
  constructor(message: string, over?: ReflectionLimitOver) {
    super(message);
    this.name = "ReflectionLimitError";
    if (over) this.over = over;
  }
}

/**
 * The limit a reflection list passed: `scan`, the Miller-index cells to scan
 * (`count` of {@link MAX_INDEX_BOX}); `index`, the largest Miller index
 * (`count` of 2047); `families`, the reflection families
 * listed before stopping (`count` > {@link MAX_REFLECTION_FAMILIES}).
 */
export interface ReflectionLimitOver {
  /**
   * The list's short-d end (Å), as generateReflections throws it. The powder
   * page's reading (app/reflectionLimit.ts pageReflectionLimit) puts the d the
   * data reach here instead, the fit window's short-d edge, which is what its
   * sentence names; `count` stays the list's, which reaches one peak support
   * below that d.
   */
  readonly dMin: number;
  readonly limit: "scan" | "index" | "families";
  readonly count: number;
  readonly max: number;
}

/**
 * Generate unique powder reflection families with dMin ≤ d ≤ dMax.
 * Sorted by decreasing d (increasing |Q|).
 *
 * The reciprocal tensor is computed once (not a matrix inversion per hkl), and
 * results are memoized on the cell — reflections only change when the cell (or
 * range) changes, so refinements of scale/width/ADP/positions reuse the list.
 *
 * `options.absences: false` keeps systematically-absent families in the list
 * (still grouped, with their Laue multiplicity). The NUCLEAR extinction rules
 * come from the spatial ops' translations, but they do not bind the MAGNETIC
 * structure factor: in a gray anti-translation lattice (e.g. BNS P_c 6/mcc)
 * the (0,0,½)′ op looks like a nuclear centring, yet every
 * magnetic satellite lives exactly at those l-odd "absent" positions —
 * filtering them silently deletes the entire magnetic signal.
 *
 * `options.without` leaves out the families strictly between two d (a list with
 * a gap): they are not listed, so they do not count towards the limit below.
 *
 * Completeness: the index search is exact — h = a·g with |g| ≤ 1/dMin, so
 * |h| ≤ ⌊a/dMin⌋ (and likewise k, l). The list is never truncated: a cell and
 * range needing more than {@link MAX_INDEX_BOX} index cells, an index of 2048
 * or more, or more than {@link MAX_REFLECTION_FAMILIES} families throw a
 * {@link ReflectionLimitError}, as does a cell length that is not positive and
 * finite (no lattice: its index box would have a negative or NaN size).
 */
export function generateReflections(
  cell: UnitCell,
  sg: SpaceGroup,
  dMin: number,
  dMax: number,
  options: { readonly absences?: boolean; readonly without?: { readonly from: number; readonly to: number } } = {},
): Reflection[] {
  const absences = options.absences ?? true;
  const cacheKey = reflectionCacheKey(cell, sg, dMin, dMax, absences, options.without);
  const cached = reflCache.get(cacheKey);
  if (cached) return cached;

  for (const axis of ["a", "b", "c"] as const) {
    const length = cell[axis];
    if (!(length > 0 && Number.isFinite(length))) {
      throw new ReflectionLimitError(`Cell length ${axis} = ${+length.toPrecision(6)} Å is not a positive, finite length: there is no lattice to list reflections for. Check the cell.`);
    }
  }

  // Precompute the reciprocal tensor once: 1/d² = A11 h² + A22 k² + A33 l²
  // + A12 hk + A13 hl + A23 kl. Avoids a 3×3 inversion per candidate hkl.
  const A = reciprocalTensorA(cell);
  const invDMax2 = 1 / (dMax * dMax); // lower bound on 1/d²
  const invDMin2 = 1 / (dMin * dMin); // upper bound on 1/d²
  // The gap's bounds on 1/d²; none leaves nothing out.
  const gap = options.without ? { lo: 1 / (options.without.to * options.without.to), hi: 1 / (options.without.from * options.without.from) } : null;

  // Exact Miller-index half-widths: h = a·g and |g| ≤ 1/dMin ⇒ |h| ≤ a/dMin.
  const nH = Math.floor(cell.a / dMin + 1e-9);
  const nK = Math.floor(cell.b / dMin + 1e-9);
  const nL = Math.floor(cell.c / dMin + 1e-9);
  const spanH = 2 * nH + 1;
  const spanK = 2 * nK + 1;
  const spanL = 2 * nL + 1;
  const box = spanH * spanK * spanL;
  const tooLarge = (why: string, over: Omit<ReflectionLimitOver, "dMin">): ReflectionLimitError =>
    new ReflectionLimitError(
      `Reflection list too large for d ≥ ${+dMin.toPrecision(4)} Å with a = ${cell.a}, b = ${cell.b}, c = ${cell.c} Å: ${why}. ` +
        `Check the cell, or raise d_min.`,
      { dMin, ...over },
    );
  const maxIndex = Math.max(nH, nK, nL);
  if (maxIndex >= PACK_OFFSET) throw tooLarge(`Miller indices up to ${maxIndex} (limit ${PACK_OFFSET - 1})`, { limit: "index", count: maxIndex, max: PACK_OFFSET - 1 });
  if (!(box <= MAX_INDEX_BOX)) throw tooLarge(`${box.toExponential(2)} index triples to scan (limit ${MAX_INDEX_BOX.toExponential(0)})`, { limit: "scan", count: box, max: MAX_INDEX_BOX });

  // Every (hkl) already assigned to a family, as one bit per cell of the index
  // box: symmetry-equivalent reflections share d, so they stay inside it.
  const seen = new Uint8Array(Math.ceil(box / 8));
  const cellIndex = (h: number, k: number, l: number): number => ((h + nH) * spanK + (k + nK)) * spanL + (l + nL);
  const inBox = (h: number, k: number, l: number): boolean => Math.abs(h) <= nH && Math.abs(k) <= nK && Math.abs(l) <= nL;
  const reflections: Reflection[] = [];

  for (let h = -nH; h <= nH; h++) {
    for (let k = -nK; k <= nK; k++) {
      for (let l = -nL; l <= nL; l++) {
        if (h === 0 && k === 0 && l === 0) continue;
        const idx = cellIndex(h, k, l);
        if (seen[idx >> 3]! & (1 << (idx & 7))) continue; // family already emitted — cheap skip
        const invd2 = A.a11 * h * h + A.a22 * k * k + A.a33 * l * l + A.a12 * h * k + A.a13 * h * l + A.a23 * k * l;
        if (invd2 < invDMax2 || invd2 > invDMin2) continue;
        if (gap && invd2 > gap.lo && invd2 < gap.hi) continue;

        // First time we meet this family: expand once, mark all members seen.
        const family = equivalentPacked(sg, h, k, l);
        for (const p of family) {
          const mh = Math.floor(p / (PACK_BASE * PACK_BASE)) - PACK_OFFSET;
          const mk = (Math.floor(p / PACK_BASE) % PACK_BASE) - PACK_OFFSET;
          const ml = (p % PACK_BASE) - PACK_OFFSET;
          if (!inBox(mh, mk, ml)) continue; // a metric that breaks the symmetry slightly
          const j = cellIndex(mh, mk, ml);
          seen[j >> 3] = seen[j >> 3]! | (1 << (j & 7));
        }
        const rep = canonicalPacked(family);
        if (absences && isReflectionAbsent(sg.operations, rep.h, rep.k, rep.l)) continue;

        const repInvd2 = A.a11 * rep.h * rep.h + A.a22 * rep.k * rep.k + A.a33 * rep.l * rep.l + A.a12 * rep.h * rep.k + A.a13 * rep.h * rep.l + A.a23 * rep.k * rep.l;
        const d = 1 / Math.sqrt(repInvd2);
        reflections.push({ h: rep.h, k: rep.k, l: rep.l, d, q: (2 * Math.PI) / d, multiplicity: family.size });
        if (reflections.length > MAX_REFLECTION_FAMILIES) {
          throw tooLarge(`more than ${MAX_REFLECTION_FAMILIES} reflection families`, { limit: "families", count: reflections.length, max: MAX_REFLECTION_FAMILIES });
        }
      }
    }
  }

  reflections.sort((a, b) => b.d - a.d);
  if (reflCache.size >= REFL_CACHE_MAX) reflCache.delete(reflCache.keys().next().value as string);
  reflCache.set(cacheKey, reflections);
  return reflections;
}
