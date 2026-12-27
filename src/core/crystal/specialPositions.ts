/**
 * Snap on load: each site moved onto its exact special position.
 *
 * A structure file prints coordinates rounded (Ga at 0.3333, 0.6667; a coupled
 * coordinate such as Mn's y = 2x to four decimals). The engine reads such a
 * site as special at 1e-3 (equivalentPositions, siteMultiplicity, the site
 * constraints), but a coordinate that is only close to the special position
 * leaves the operations mapping the atom onto a point 1e-4 away, and code that
 * needs exact geometry (the supercell mode basis matches images at 1e-6) finds
 * no atom there. With three decimals (0.333, 0.667) the images lie 1e-3 or more
 * away and the engine counts the atom several times. Snapping once, when the
 * file is read, gives every path one exact geometry.
 *
 * The site symmetry is the operations that fix the site within the limit its
 * coordinates were written to (writtenLimit; fractional, per coordinate, modulo
 * the lattice): SNAP_TOLERANCE, the engine's own 1e-3, for coordinates with four
 * decimals or more; what one unit of the last digit can move the image, for each
 * that has three; two decimals are read as three. The snapped position is their
 * average (each image taken at the lattice copy nearest the site), which is the
 * point of the special position nearest the printed one (the average of a finite
 * group of isometries is the orthogonal projection onto its fixed set). How far
 * apart two images may lie is not how far the site may move: that is one unit of
 * its own last digit for each coordinate (specialPositionOf). A site that would
 * move further, or whose images would not then fix it, is left as printed; the
 * page names it when a copy of it lies within NEAR_ANGSTROM
 * (nearSpecialPositions).
 *
 * The coordinates the site symmetry fixes or ties are written from its exact
 * constraints (x = ¼, y = 2x, y = x + ½), so the snapped point is on the special
 * position in floating point, not only to round-off. A site the snap would
 * change by less than EXACT, and a free coordinate the average leaves within
 * EXACT, keep their printed bits, so a file already exact is read as before, bit
 * for bit.
 *
 * A structure already in a project is another matter: its occupancies, rows and
 * fit belong to the positions as stored. There the limit is SNAP_TOLERANCE for
 * every site (storedPositionOf), and a site only the limit for three decimals
 * would move is left and named (keptPositions).
 */
import { applyOperation, siteMultiplicity } from "@/core/crystal/symmetry";
import type { Vec3 } from "@/core/math/types";
import type { AtomSite, StructureModel, SymmetryOperation, UnitCell } from "@/core/crystal/types";

/** The engine's special-position tolerance (fractional, per coordinate): equivalentPositions', siteIsFixed's. The least limit of the snap. */
export const SNAP_TOLERANCE = 1e-3;
/** A site left as read is named when a copy of it lies this near (Å). */
const NEAR_ANGSTROM = 0.1;
/** A coordinate the snap would change by less than this (fractional) is already exact and keeps its printed bits. */
const EXACT = 1e-9;
/** One unit of the third decimal: the most a coordinate written with two or three may move. */
const UNIT = 1e-3;

/** A site moved onto its special position. */
export interface SiteSnap {
  readonly label: string;
  /** Its place in the structure's sites. */
  readonly index: number;
  readonly from: Vec3;
  readonly to: Vec3;
  /** The largest fractional change of a coordinate. */
  readonly shift: number;
  /** The move in Å. */
  readonly shiftAngstrom: number;
}

/** How far from a site an operation's image may lie, per coordinate, for the operation to fix the site. */
type Limit = (op: SymmetryOperation) => Vec3;
const everywhere = (tol: number): Limit => () => [tol, tol, tol];

/** The decimals of a number, for a coordinate whose text is gone: the fewest that give it back but for the round-off of a sum (SHELX's 10.333 − 10). */
function decimals(v: number): number {
  let n = 0;
  while (n < 15 && Math.abs(v - Number(v.toFixed(n))) > 2e-15) n++;
  return n;
}

/** The decimals of each coordinate as the file writes it (writtenDecimals); undefined: the number's own. */
export type WrittenDecimals = readonly (number | undefined)[];

/**
 * The decimals of a coordinate's text. One with an uncertainty was refined, so
 * its last zeros count: 0.0010(2) has four. Without one, programs pad with
 * zeros, and 0.3330 has three. Undefined for a fraction.
 */
export function writtenDecimals(text: string | undefined): number | undefined {
  const m = /^\s*[-+]?(\d*)\.?(\d*)(?:[eEdD]([-+]?\d+))?\s*(\(\d+\))?\s*$/.exec(text ?? "");
  if (!m || !(m[1] || m[2])) return undefined;
  const digits = m[1]! + m[2]!;
  const padded = m[4] ? 0 : digits.length - digits.replace(/0+$/, "").length;
  return digits.length === padded ? 0 : Math.max(0, m[2]!.length - padded - Number(m[3] ?? 0));
}

/**
 * The limit for a site as its coordinates were written, each by its own
 * decimals. With three (or two) it may be off by one unit of the third (rounded
 * or cut), h; with at most one (0, 0.5) it is exact, and with four or more what
 * it is off by is below SNAP_TOLERANCE: h = 0. Coordinate i of the image
 * x' = Rx + t may then be off by h_i + Σ_j |R_ij| h_j, SNAP_TOLERANCE at least.
 */
function writtenLimit(written: readonly number[]): Limit {
  const h = written.map((n) => (n === 2 || n === 3 ? UNIT : 0));
  // 1e-9: 0.333 and 1 − 0.667 differ by a little more than 0.001 in floating point.
  return (op) => [0, 1, 2].map((i) => Math.max(SNAP_TOLERANCE, h[i]! + [0, 1, 2].reduce((s, j) => s + Math.abs(op.rotation[i]![j]!) * h[j]!, 0) + 1e-9)) as unknown as Vec3;
}

/** The operations' images of `x` that lie within the limit of it, each at the lattice copy nearest `x`. */
function nearImages(ops: readonly SymmetryOperation[], x: Vec3, limit: Limit): Vec3[] {
  const out: Vec3[] = [];
  for (const op of ops) {
    const y = applyOperation(op, x);
    const most = limit(op);
    const lifted: [number, number, number] = [0, 0, 0];
    let ok = true;
    for (let i = 0; i < 3; i++) {
      const v = y[i]! + Math.round(x[i]! - y[i]!);
      if (Math.abs(v - x[i]!) > most[i]!) { ok = false; break; }
      lifted[i] = v;
    }
    if (ok) out.push(lifted);
  }
  return out;
}

const mean = (pts: readonly Vec3[]): Vec3 => {
  const s: [number, number, number] = [0, 0, 0];
  for (const p of pts) for (let i = 0; i < 3; i++) s[i]! += p[i]!;
  return [s[0] / pts.length, s[1] / pts.length, s[2] / pts.length];
};

/** The length in Å of a fractional step d. */
function angstrom(cell: UnitCell, d: Vec3): number {
  const rad = Math.PI / 180;
  const ca = Math.cos(cell.alpha * rad), cb = Math.cos(cell.beta * rad), cg = Math.cos(cell.gamma * rad);
  const [x, y, z] = [d[0] * cell.a, d[1] * cell.b, d[2] * cell.c];
  return Math.sqrt(Math.max(0, x * x + y * y + z * z + 2 * x * y * cg + 2 * x * z * cb + 2 * y * z * ca));
}

/** A rational n/d (d > 0, reduced), for the special-position constraints solved exactly. */
type Q = readonly [number, number];
const gcd = (a: number, b: number): number => (b === 0 ? Math.abs(a) : gcd(b, a % b));
const q = (n: number, d = 1): Q => {
  const g = gcd(n, d) || 1;
  return d < 0 ? [-n / g, -d / g] : [n / g, d / g];
};
const sub = (a: Q, b: Q): Q => q(a[0] * b[1] - b[0] * a[1], a[1] * b[1]);
const mul = (a: Q, b: Q): Q => q(a[0] * b[0], a[1] * b[1]);
const div = (a: Q, b: Q): Q => q(a[0] * b[1], a[1] * b[0]);
/** The translations of the space groups the engine reads are multiples of 1/48 (halves, thirds, quarters, sixths, eighths, twelfths). */
const DENOMINATOR = 48;

/**
 * The site's special position as exact relations, x_i = c_i + Σ_j a_ij x_j over
 * the free coordinates j: the operations that fix `x` (within the limit, each with
 * the lattice shift that brings its image back) give (R − I)·x = −(t + n), solved
 * in rationals. A coordinate the stabilizer fixes is a constant (¼, ⅓ …); a tied
 * one (y = 2x, y = x + ½) is written through a free one. Null when a translation
 * is not a multiple of 1/48 or the constraints disagree (left to the average).
 * A `held` coordinate is tied to another only where no other can be.
 */
function constraintsAt(ops: readonly SymmetryOperation[], x: Vec3, limit: Limit, held: readonly boolean[]): { readonly free: readonly boolean[]; readonly rows: ReadonlyArray<{ readonly pivot: number; readonly c: Q; readonly a: readonly Q[] }> } | null {
  const rows: Q[][] = [];
  for (const op of ops) {
    const y = applyOperation(op, x);
    const n = [0, 1, 2].map((i) => Math.round(x[i]! - y[i]!));
    const most = limit(op);
    if ([0, 1, 2].some((i) => Math.abs(y[i]! + n[i]! - x[i]!) > most[i]!)) continue;
    for (let i = 0; i < 3; i++) {
      const coef = [0, 1, 2].map((j) => op.rotation[i]![j]! - (i === j ? 1 : 0));
      const t = (op.translation[i]! + n[i]!) * DENOMINATOR;
      if (Math.abs(t - Math.round(t)) > 1e-9 || coef.some((v) => !Number.isInteger(v))) return null;
      if (coef.every((v) => v === 0)) continue;
      rows.push([...coef.map((v) => q(v)), q(-Math.round(t), DENOMINATOR)]);
    }
  }
  // Reduced row echelon form, in rationals.
  const pivots: number[] = [];
  let r = 0;
  for (const col of [0, 1, 2].sort((a, b) => Number(held[a]) - Number(held[b]))) {
    const k = rows.findIndex((row, i) => i >= r && row[col]![0] !== 0);
    if (k < 0) continue;
    [rows[r], rows[k]] = [rows[k]!, rows[r]!];
    const lead = rows[r]![col]!;
    rows[r] = rows[r]!.map((v) => div(v, lead));
    for (let i = 0; i < rows.length; i++) {
      if (i === r || rows[i]![col]![0] === 0) continue;
      const f = rows[i]![col]!;
      rows[i] = rows[i]!.map((v, j) => sub(v, mul(f, rows[r]![j]!)));
    }
    pivots.push(col);
    r++;
  }
  // A row 0 = c ≠ 0: the images that fix x within the limit fix no common point.
  if (rows.slice(r).some((row) => row[3]![0] !== 0)) return null;
  const free = [0, 1, 2].map((j) => !pivots.includes(j));
  return {
    free,
    rows: pivots.map((pivot, i) => ({ pivot, c: rows[i]![3]!, a: [0, 1, 2].map((j) => (free[j] ? q(-rows[i]![j]![0], rows[i]![j]![1]) : q(0))) })),
  };
}

/**
 * One site's special position as its coordinates are written (`text`, or the
 * numbers); null when the site is left as read. A coordinate moves by what its
 * own decimals leave open and no further: one unit of the third decimal with
 * two or three, SNAP_TOLERANCE with four or more, not at all with fewer. The
 * copies are gathered twice: within the limit rounding can part them by, and
 * within SNAP_TOLERANCE, where the first takes in copies of a position too far
 * away (0.335, 0.668: a mirror by the axis at 1/3, 2/3). Where the
 * nearest point of the position would move a whole number (x of 0, 1/3, 2/3 in
 * R 3 2), that number is held and the others follow it: by less than a unit,
 * since a rounded or cut number is off by less, and 0.1 beside 0.101 is no x, x.
 * Where neither gives a place, or no coordinate has two or three decimals,
 * storedPositionOf decides.
 */
export function specialPositionOf(ops: readonly SymmetryOperation[], position: Vec3, text?: WrittenDecimals): Vec3 | null {
  const written = position.map((v, i) => text?.[i] ?? decimals(v));
  if (!written.some((n) => n === 2 || n === 3)) return storedPositionOf(ops, position);
  const held = written.map((n) => n < 2);
  const furthest = (unit: number): number[] => written.map((n) => (n > 3 ? SNAP_TOLERANCE : n > 1 ? unit : EXACT));
  const wide = writtenLimit(written);
  for (const limit of [wide, (op: SymmetryOperation) => wide(op).map((v) => Math.min(v, SNAP_TOLERANCE + EXACT)) as unknown as Vec3]) {
    const to = placedWithin(ops, position, limit, furthest(UNIT + EXACT))
      ?? (held.includes(true) ? placedWithin(ops, position, limit, furthest(UNIT - EXACT), held) : null);
    if (to) return to;
  }
  return storedPositionOf(ops, position);
}

/** The special position of a site of a stored structure, by SNAP_TOLERANCE whatever its decimals; null when it is left as stored. */
export function storedPositionOf(ops: readonly SymmetryOperation[], position: Vec3): Vec3 | null {
  return placedWithin(ops, position, everywhere(SNAP_TOLERANCE));
}

/**
 * The average of the images within `limit`, repeated while the site symmetry
 * grows (a point near a high-symmetry position can first show only part of its
 * site symmetry); null when it is no place for the site, or moves a coordinate
 * by more than `furthest`. The average gives the free coordinates; the ones the
 * site symmetry fixes or ties are then written from the exact constraints, so ¼
 * is 0.25, ⅓ is the double nearest ⅓, and y = x + ½ holds as computed in
 * floating point, not to the average's last-bit round-off. A coordinate that is
 * `held` stays the free one where the position ties it to another.
 */
function placedWithin(ops: readonly SymmetryOperation[], position: Vec3, limit: Limit, furthest?: readonly number[], held: readonly boolean[] = [false, false, false]): Vec3 | null {
  let x = position;
  let count = 0;
  for (let round = 0; round < 6; round++) {
    const images = nearImages(ops, x, limit);
    const next = mean(images);
    const settled = images.length === count && Math.max(...next.map((v, i) => Math.abs(v - x[i]!))) < 1e-15;
    count = images.length;
    x = next;
    if (settled) break;
  }
  const exact = constraintsAt(ops, x, limit, held);
  if (!exact) return null;
  // A free coordinate the average leaves where it was (a free z) keeps its printed bits.
  const out = x.map((v, i) => (exact.free[i] && (held[i] || Math.abs(v - position[i]!) < EXACT) ? position[i]! : v)) as [number, number, number];
  for (const { pivot, c, a } of exact.rows) {
    let v = c[0] / c[1];
    for (let j = 0; j < 3; j++) if (a[j]![0] !== 0) v += (a[j]![0] / a[j]![1]) * out[j]!;
    out[pivot] = v;
  }
  const shift = Math.max(...out.map((v, i) => Math.abs(v - position[i]!)));
  // A site the snap would move by less than EXACT is already exact: its printed bits are kept.
  if (shift < EXACT) return null;
  // The images that fixed it within the limit fix the snapped point.
  const fixing = ops.filter((op) => nearImages([op], out, everywhere(1e-8)).length === 1);
  if (fixing.length !== nearImages(ops, out, limit).length) return null;
  // No coordinate moved further than those operations' limits, or its own.
  const most = fixing.map(limit);
  if (out.some((v, i) => Math.abs(v - position[i]!) > Math.min(furthest?.[i] ?? Infinity, Math.max(...most.map((m) => m[i]!))))) return null;
  return out;
}

/**
 * The exact special position a site of a structure in use stands for: a
 * coordinate within SNAP_TOLERANCE of it (GaTa4Se8's Se at 0.384737, 0.884736,
 * 0.884736 on 16e) is put exactly on its special position; a general position,
 * an exact special one, or a site left as stored comes back unchanged, bit for
 * bit. The subgroup engine calls it on each parent site (coreCell,
 * realiseChild), so a structure built or restored without the snap still gives
 * one exact geometry to the T″ cell, the realised child and its modes, which
 * match atoms at 1e-6. A structure file's sites are on their positions before
 * they get here; one written 0.333, 0.667 is a site left as read or as saved,
 * whose occupancy goes with its count, so it is not moved here either.
 */
export function exactSitePosition(ops: readonly SymmetryOperation[], position: Vec3): Vec3 {
  return storedPositionOf(ops, position) ?? position;
}

/** A site of a stored structure that a structure file's load would place, and its store does not. */
export interface KeptPosition {
  readonly label: string;
  /** Its place in the structure's sites. */
  readonly index: number;
  /** How often the site is counted in the cell, and how often its special position would be. */
  readonly times: number;
  readonly special: number;
}

/** The sites of a stored structure that only the limit for three decimals would place. */
export function keptPositions(structure: StructureModel): KeptPosition[] {
  const ops = structure.spaceGroup.operations;
  return structure.sites.flatMap((site, index) => {
    const to = specialPositionOf(ops, site.position);
    if (!to) return [];
    // As the project opens: of 0.333 0.667 0.2496 the stored rule places z alone.
    const times = siteMultiplicity(ops, storedPositionOf(ops, site.position) ?? site.position), special = siteMultiplicity(ops, to);
    return times > special ? [{ label: site.label, index, times, special }] : [];
  });
}

/** A site that is not on a special position but has a copy of itself close by. */
export interface NearSpecial {
  readonly label: string;
  /** Its place in the structure's sites. */
  readonly index: number;
  /** To its nearest copy (Å). */
  readonly distance: number;
  /** How often the site is counted in the cell, and how often its special position would be. */
  readonly times: number;
  readonly special: number;
}

/**
 * The sites with a copy of themselves, apart from them for the engine, within
 * NEAR_ANGSTROM: a site written with too few decimals, or an atom truly split
 * about a special position. Which of the two is the user's to say; nothing is moved.
 */
export function nearSpecialPositions(structure: StructureModel): NearSpecial[] {
  const ops = structure.spaceGroup.operations;
  // The site itself and its copies within NEAR_ANGSTROM, each at the lattice copy nearest `x`.
  const about = (x: Vec3): { readonly image: Vec3; readonly distance: number; readonly apart: boolean }[] =>
    ops.flatMap((op) => {
      const y = applyOperation(op, x);
      const d = [0, 1, 2].map((i) => y[i]! - x[i]! - Math.round(y[i]! - x[i]!)) as unknown as Vec3;
      const distance = angstrom(structure.cell, d);
      const apart = d.some((v) => Math.abs(v) > SNAP_TOLERANCE);
      return apart && distance > NEAR_ANGSTROM ? [] : [{ image: [x[0] + d[0], x[1] + d[1], x[2] + d[2]] as Vec3, distance, apart }];
    });
  return structure.sites.flatMap((site, index) => {
    const copies = about(site.position).filter((c) => c.apart);
    if (copies.length === 0) return [];
    // The special position: the average of the copies, repeated while more of them come near.
    let x = site.position;
    for (let round = 0; round < 6; round++) x = mean(about(x).map((c) => c.image));
    return [{ label: site.label, index, distance: Math.min(...copies.map((c) => c.distance)), times: siteMultiplicity(ops, site.position), special: siteMultiplicity(ops, x) }];
  });
}

/** The record of a site moved onto its special position. */
export function siteSnap(cell: UnitCell, label: string, index: number, from: Vec3, to: Vec3): SiteSnap {
  const d: Vec3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
  return { label, index, from, to, shift: Math.max(...d.map(Math.abs)), shiftAngstrom: angstrom(cell, d) };
}

/**
 * How many of the operations leave a site in place, as siteMultiplicity counts
 * it: the site symmetry's order, centring counted. By an axis that count may
 * not divide the group's order; the next lower divisor is given then.
 */
export function siteSymmetryOrder(ops: readonly SymmetryOperation[], position: Vec3): number {
  let order = Math.max(1, Math.floor(ops.length / siteMultiplicity(ops, position)) || 1);
  while (ops.length % order !== 0) order--;
  return order;
}

/**
 * The structure with each site on its exact special position, and the sites
 * moved: a structure file's, its coordinates as `written`, site by site. A site
 * whose own `orders` entry (its site symmetry's order as the file states it)
 * says less symmetry than that position has is left to storedPositionOf; an
 * entry that does not divide the group's order says nothing.
 */
export function snapToSpecialPositions(structure: StructureModel, written: readonly WrittenDecimals[] = [], orders: readonly number[] = []): ReturnType<typeof snapWith> {
  return snapWith(structure, (ops, position, i) => {
    const to = specialPositionOf(ops, position, written[i]);
    const own = orders[i] ?? NaN;
    return to && ops.length % own === 0 && own < siteSymmetryOrder(ops, to) ? storedPositionOf(ops, position) : to;
  });
}

/** The same for a stored structure, and for a CIF MATERIA wrote before it stated each site's order: by storedPositionOf. */
export function snapStoredStructure(structure: StructureModel): ReturnType<typeof snapWith> {
  return snapWith(structure, storedPositionOf);
}

function snapWith(structure: StructureModel, positionOf: (ops: readonly SymmetryOperation[], position: Vec3, index: number) => Vec3 | null): { readonly structure: StructureModel; readonly snapped: readonly SiteSnap[] } {
  const ops = structure.spaceGroup.operations;
  if (ops.length <= 1) return { structure, snapped: [] };
  const snapped: SiteSnap[] = [];
  const sites = structure.sites.map((site, i): AtomSite => {
    const to = positionOf(ops, site.position, i);
    if (!to) return site;
    snapped.push(siteSnap(structure.cell, site.label, i, site.position, to));
    return { ...site, position: to };
  });
  return snapped.length === 0 ? { structure, snapped } : { structure: { ...structure, sites }, snapped };
}
