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
 * A site with a coordinate of two or three decimals goes to a real special
 * position: the points some site-symmetry group fixes, all of whose operations
 * leave the site within the limit rounding can part two copies by (writtenLimit;
 * fractional, per coordinate, modulo the lattice). Of those no coordinate has to
 * move further to than one unit of its last digit it takes the one with the most
 * operations, and of equals the nearest (specialPositionOf). A site with none in
 * reach, and every site with other decimals, goes by the engine's own 1e-3
 * (SNAP_TOLERANCE, storedPositionOf): the average of the images within it, which
 * for a group is the point it fixes nearest the site. A site left as printed is
 * named by the page when a copy of it lies within NEAR_ANGSTROM
 * (nearSpecialPositions).
 *
 * The coordinates the site symmetry fixes or ties are written from its exact
 * constraints (x = ¼, y = 2x, y = x + ½), so the snapped point is on the special
 * position in floating point, not only to round-off. A site the snap would
 * change by less than EXACT, and a free coordinate it leaves within EXACT, keep
 * their printed bits, so a file already exact is read as before, bit for bit.
 *
 * A structure already in a project is another matter: its occupancies, rows and
 * fit belong to the positions as stored. There storedPositionOf places every
 * site, and one that a file's load would count less often is left and named
 * (keptPositions).
 */
import { applyOperation, siteMultiplicity } from "@/core/crystal/symmetry";
import { metricTensor } from "@/core/crystal/unitCell";
import type { Mat3, Vec3 } from "@/core/math/types";
import type { AtomSite, StructureModel, SymmetryOperation, UnitCell } from "@/core/crystal/types";

/** The engine's special-position tolerance (fractional, per coordinate): equivalentPositions', siteIsFixed's. The least limit for two copies of a site. */
export const SNAP_TOLERANCE = 1e-3;
/** A site left as read is named when a copy of it lies this near (Å). */
const NEAR_ANGSTROM = 0.1;
/** A coordinate the snap would change by less than this (fractional) is already exact and keeps its printed bits. */
const EXACT = 1e-9;
/** One unit of the third decimal: the most a coordinate written with two decimals or more may move. */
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
 * zeros, and 0.3330 has three. A fraction is exact, as a whole number is: none.
 */
export function writtenDecimals(text: string | undefined): number | undefined {
  if (/^\s*[-+]?\d+\/\d+\s*$/.test(text ?? "")) return 0;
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
  // EXACT: 0.333 and 1 − 0.667 differ by a little more than 0.001 in floating point.
  return (op) => [0, 1, 2].map((i) => Math.max(SNAP_TOLERANCE, h[i]! + [0, 1, 2].reduce((s, j) => s + Math.abs(op.rotation[i]![j]!) * h[j]!, 0) + EXACT)) as unknown as Vec3;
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

/** `x`, the middle of its images within the limit, the middle of that point's, and so on while they move: a point near a high-symmetry position can first show only part of its site symmetry. */
function middles(ops: readonly SymmetryOperation[], x: Vec3, limit: Limit): Vec3[] {
  const out = [x];
  for (let round = 0; round < 6; round++) {
    const last = out[out.length - 1]!, next = mean(nearImages(ops, last, limit));
    if (next.every((v, i) => Math.abs(v - last[i]!) < EXACT)) break;
    out.push(next);
  }
  return out;
}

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

/** Rows a·x = c in rationals ([a1, a2, a3, c]); reduced, the special position they leave: no row, all of space. */
type Relations = readonly (readonly Q[])[];

/** An operation with the lattice shift that brings its image to a site: a whole-number rotation, and a translation in 1/48. */
interface Lifted {
  readonly r: readonly (readonly number[])[];
  readonly t: readonly number[];
}

/** The operations whose image of `x` lies within the limit, lifted, each once: a grey magnetic group lists them with both time signs. Null when a translation is not a multiple of 1/48. */
function liftedAt(ops: readonly SymmetryOperation[], x: Vec3, limit: Limit): Lifted[] | null {
  const out = new Map<string, Lifted>();
  for (const op of ops) {
    const y = applyOperation(op, x);
    const n = [0, 1, 2].map((i) => Math.round(x[i]! - y[i]!));
    const most = limit(op);
    if ([0, 1, 2].some((i) => Math.abs(y[i]! + n[i]! - x[i]!) > most[i]!)) continue;
    const t = n.map((ni, i) => (op.translation[i]! + ni) * DENOMINATOR);
    if (t.some((v) => Math.abs(v - Math.round(v)) > 1e-9) || op.rotation.some((row) => row.some((v) => !Number.isInteger(v)))) return null;
    const lifted = { r: op.rotation, t: t.map(Math.round) };
    out.set(`${lifted.r}|${lifted.t}`, lifted);
  }
  return [...out.values()];
}

/** An operation as relations on the points it fixes: (R − I)·x = −t. The identity gives none. */
const relationsOf = ({ r, t }: Lifted): Relations =>
  r.map((row, i) => [...row.map((v, j) => q(v - (i === j ? 1 : 0))), q(-t[i]!, DENOMINATOR)]).filter((row) => row.slice(0, 3).some((v) => v[0] !== 0));

/**
 * Every group made of the operations given, whole, as their places in the list:
 * the site symmetries they can be. A product that is not among them, or is with
 * another translation, makes no group.
 */
function groupsAmong(ops: readonly Lifted[]): number[][] {
  const key = (r: Lifted["r"]): number => r.reduce((k, row) => row.reduce((m, v) => 7 * m + v, k), 0);
  const at = new Map(ops.map(({ r }, i) => [key(r), i]));
  const product = ops.map((a) => ops.map((b) => {
    const k = at.get(key(a.r.map((row) => [0, 1, 2].map((j) => row[0]! * b.r[0]![j]! + row[1]! * b.r[1]![j]! + row[2]! * b.r[2]![j]!))));
    const t = a.r.map((row, i) => row[0]! * b.t[0]! + row[1]! * b.t[1]! + row[2]! * b.t[2]! + a.t[i]!);
    return k !== undefined && ops[k]!.t.every((v, i) => v === t[i]) ? k : -1;
  }));
  const one = ops.findIndex((op) => relationsOf(op).length === 0 && op.t.every((v) => v === 0));
  const groups = [[one]], known = new Set<string>();
  // The list grows: each group with one operation more, until it is closed.
  for (const group of groups) for (let g = 0; g < ops.length; g++) {
    if (group.includes(g)) continue;
    const all = new Set([...group, g]);
    let whole = true;
    for (const a of all) {
      for (const b of [...group, g]) all.add(product[a]![b]!);
      if (all.has(-1)) { whole = false; break; }
    }
    const next = [...all].sort((a, b) => a - b);
    if (!whole || known.has(String(next))) continue;
    known.add(String(next));
    groups.push(next);
  }
  return groups.slice(1);
}

/** The relations in reduced row echelon form, a `held` coordinate tied to another only where no other can be; null when no point fulfils them. */
function reduced(relations: Relations, held: readonly boolean[]): Relations | null {
  const rows = [...relations];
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
    r++;
  }
  // A row 0 = c ≠ 0: nothing is fixed by all of them.
  return rows.slice(r).some((row) => row[3]![0] !== 0) ? null : rows.slice(0, r);
}

/** Reduced relations as x_i = c_i + Σ_j a_ij x_j over the free coordinates j: a coordinate they fix is a constant (¼, ⅓ …), a tied one (y = 2x, y = x + ½) is written through a free one. */
function solved(place: Relations, held: readonly boolean[]): { readonly free: readonly boolean[]; readonly rows: ReadonlyArray<{ readonly pivot: number; readonly c: Q; readonly a: readonly Q[] }> } {
  const order = [0, 1, 2].sort((a, b) => Number(held[a]) - Number(held[b]));
  const pivots = place.map((row) => order.find((j) => row[j]![0] !== 0)!);
  const free = [0, 1, 2].map((j) => !pivots.includes(j));
  return { free, rows: place.map((row, i) => ({ pivot: pivots[i]!, c: row[3]!, a: [0, 1, 2].map((j) => (free[j] ? q(-row[j]![0], row[j]![1]) : q(0))) })) };
}

/** `x` with its tied and fixed coordinates written from its free ones. */
function onPlace(x: readonly number[], rows: ReturnType<typeof solved>["rows"]): Vec3 {
  const out = [...x];
  for (const { pivot, c, a } of rows) {
    let v = c[0] / c[1];
    for (let j = 0; j < 3; j++) if (a[j]![0] !== 0) v += (a[j]![0] / a[j]![1]) * out[j]!;
    out[pivot] = v;
  }
  return out as unknown as Vec3;
}

/** The point of a special position nearest `x` (Å); `kept` coordinates stay as they are where the position leaves them free. */
function nearestOn(place: Relations, x: Vec3, metric: Mat3, held: readonly boolean[], kept: readonly boolean[]): Vec3 {
  const { free, rows } = solved(place, held);
  // The steps along the position: a free coordinate by 1, the tied ones with it.
  const steps = [0, 1, 2].filter((j) => free[j] && !kept[j]).map((j) => [0, 1, 2].map((i) => {
    const row = rows.find((r) => r.pivot === i);
    return row ? row.a[j]![0] / row.a[j]![1] : Number(i === j);
  }));
  const dot = (u: readonly number[], v: readonly number[]): number => u.reduce((s, ui, i) => s + ui * metric[i]!.reduce((w, m, j) => w + m * v[j]!, 0), 0);
  const off = onPlace(x, rows).map((v, i) => v - x[i]!);
  // Least squares: one step or two, for a line or a plane.
  const [u, v] = steps;
  const by = [0, 0];
  if (u && v) {
    const [uu, uv, vv, ou, ov] = [dot(u, u), dot(u, v), dot(v, v), dot(off, u), dot(off, v)];
    by[0] = (uv * ov - vv * ou) / (uu * vv - uv * uv);
    by[1] = (uv * ou - uu * ov) / (uu * vv - uv * uv);
  } else if (u) by[0] = -dot(off, u) / dot(u, u);
  let at = 0;
  // A free coordinate the nearest point leaves where it was (a free z) keeps its printed bits.
  return onPlace(x.map((xi, j) => {
    const step = free[j] && !kept[j] ? by[at++]! : 0;
    return Math.abs(step) < EXACT ? xi : xi + step;
  }), rows);
}

/** The operations that fix a point, to round-off. */
const fixingExactly = (ops: readonly SymmetryOperation[], x: Vec3): SymmetryOperation[] => ops.filter((op) => nearImages([op], x, everywhere(1e-8)).length === 1);

/**
 * One site's special position as its coordinates are written (`text`, or the
 * numbers); null when the site is left as read. A candidate is what a group
 * fixes, a point, a line or a plane, when every operation of the group leaves
 * the site within writtenLimit; its place is its point nearest the site (Å). In
 * reach is a place no coordinate has to move further to than its own decimals
 * leave open: 0.001 with two decimals or more (one unit of the third), not at
 * all when it is exact: with fewer, a fraction, or a multiple of 1/48 written
 * with more than three (1/3 in full). The groups are looked for around the
 * site, around the middle of its images within the limit (middles), and around
 * each place in reach. The place with the most operations is taken, and of
 * equals the nearest: a site already on one stays unless another in reach has
 * more.
 *
 * Where the nearest point would move an exact number (x of 0, 1/3, 2/3 in R 3 2),
 * the nearest that keeps that number is taken, and the others move by less than
 * a unit: a rounded or cut number is off by less, and 0.1 beside 0.101 is no
 * x, x. A point so near a higher position that the engine counts it as some
 * other number of atoms than its operations give (5 for 6 at 0.001, 0.002 in
 * P6mm) is no place, for the site itself either. Where no place is in reach,
 * where storedPositionOf leaves fewer atoms, or where no coordinate has two or
 * three decimals, storedPositionOf decides.
 */
export function specialPositionOf(ops: readonly SymmetryOperation[], position: Vec3, cell: UnitCell, text?: WrittenDecimals): Vec3 | null {
  const stored = storedPositionOf(ops, position);
  const written = position.map((v, i) => text?.[i] ?? decimals(v));
  if (!written.some((n) => n === 2 || n === 3)) return stored;
  const held = written.map((n, i) => n < 2 || (n > 3 && Math.abs(position[i]! - Math.round(position[i]! * DENOMINATOR) / DENOMINATOR) < EXACT));
  const limit = writtenLimit(written), metric = metricTensor(cell);
  const step = (to: Vec3): Vec3 => [to[0] - position[0], to[1] - position[1], to[2] - position[2]];
  const inReach = (to: Vec3, unit: number): boolean => step(to).every((d, i) => Math.abs(d) <= (held[i] ? EXACT : unit));
  const gathered: Set<string>[] = [], tried = new Set<string>();
  const from = middles(ops, position, limit);
  let best: { readonly to: Vec3; readonly order: number; readonly distance: number } | null = null;
  // The list grows by the places in reach.
  for (const x of from) {
    const near = liftedAt(ops, x, limit) ?? [], names = near.map(({ r, t }) => `${r}|${t}`);
    if (gathered.some((before) => names.every((name) => before.has(name)))) continue;
    gathered.push(new Set(names));
    const relations = near.map(relationsOf);
    for (const group of groupsAmong(near)) {
      const place = reduced(group.flatMap((g) => relations[g]!), held);
      if (!place || tried.has(String(place))) continue;
      tried.add(String(place));
      let to = nearestOn(place, position, metric, held, [false, false, false]);
      if (!inReach(to, UNIT + EXACT)) {
        to = nearestOn(place, position, metric, held, held);
        if (!held.includes(true) || !inReach(to, UNIT - EXACT)) continue;
      }
      from.push(to);
      const order = fixingExactly(ops, to).length;
      if (step(to).every((d) => Math.abs(d) < EXACT)) to = position;
      if (order * siteMultiplicity(ops, to) !== ops.length) continue;
      const distance = angstrom(cell, step(to));
      if (!best || order > best.order || (order === best.order && distance < best.distance - EXACT)) best = { to, order, distance };
    }
  }
  if (!best || siteMultiplicity(ops, best.to) > siteMultiplicity(ops, stored ?? position)) return stored;
  return best.to === position ? null : best.to;
}

/**
 * The special position of a site of a stored structure, by SNAP_TOLERANCE
 * whatever its decimals; null when it is left as stored. The average of the
 * images within it, repeated while the site symmetry grows (a point near a
 * high-symmetry position can first show only part of its site symmetry). The
 * average gives the free coordinates; the ones the site symmetry fixes or ties
 * are then written from the exact constraints, so ¼ is 0.25, ⅓ is the double
 * nearest ⅓, and y = x + ½ holds as computed in floating point, not to the
 * average's last-bit round-off.
 */
export function storedPositionOf(ops: readonly SymmetryOperation[], position: Vec3): Vec3 | null {
  const limit = everywhere(SNAP_TOLERANCE);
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
  const held = [false, false, false];
  const relations = liftedAt(ops, x, limit)?.flatMap(relationsOf);
  const place = relations && reduced(relations, held);
  // The images that fix x within the limit fix no common point: left to the average.
  if (!place) return null;
  const { free, rows } = solved(place, held);
  // A free coordinate the average leaves where it was (a free z) keeps its printed bits.
  const out = onPlace(x.map((v, i) => (free[i] && Math.abs(v - position[i]!) < EXACT ? position[i]! : v)), rows);
  const shift = Math.max(...out.map((v, i) => Math.abs(v - position[i]!)));
  // A site the snap would move by less than EXACT is already exact: its printed bits are kept. None moves further than the limit.
  if (shift < EXACT || shift > SNAP_TOLERANCE) return null;
  // The images that fixed it within the limit fix the snapped point.
  return fixingExactly(ops, out).length === nearImages(ops, out, limit).length ? out : null;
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

/** The sites of a stored structure that a structure file's load would count less often than the structure as `opened` does (a PDF's local structure opens as stored). */
export function keptPositions(structure: StructureModel, opened: StructureModel = structure): KeptPosition[] {
  const ops = structure.spaceGroup.operations;
  return structure.sites.flatMap((site, index) => {
    const to = specialPositionOf(ops, site.position, structure.cell);
    if (!to) return [];
    const times = siteMultiplicity(ops, opened.sites[index]!.position), special = siteMultiplicity(ops, to);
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
 * How many spatial operations fix a position exactly: the site symmetry's
 * order. No two of them have one rotation, but for those a grey magnetic group
 * lists with both time signs, which count once. Beside a special position
 * siteMultiplicity may count fewer atoms than this order gives.
 */
export function siteSymmetryOrder(ops: readonly SymmetryOperation[], position: Vec3): number {
  return new Set(fixingExactly(ops, position).map((op) => String(op.rotation))).size;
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
    const to = specialPositionOf(ops, position, structure.cell, written[i]);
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
