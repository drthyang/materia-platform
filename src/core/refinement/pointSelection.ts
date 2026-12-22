/**
 * Which points of a powder pattern count, and the σ each one has: one reading
 * for the fit (workflow/powder.ts `powderPointWeights`), the Le Bail pre-fit,
 * the page's wR, GoF and point count (app/powderPage.ts), the diagnostics
 * (diagnostics/powderResidual.ts) and MCP. It is made once, on the whole
 * pattern: a fit window or a cropped copy never changes it.
 *
 * In photon-counting data 0 is a measured value: at a mean of 1 count, 37 % of
 * the points are 0. Leaving them out keeps the high side of the noise only
 * (Poisson counts of mean 1.0 then average 1.58), so a zero of raw counts is
 * kept unless it cannot be a count:
 *
 *  1. **σ**: the file's error where it is above 0; without one √y for y > 0
 *     and 1 (one count) for y ≤ 0. An error that is not positive weighs 1.
 *  2. **Zeros are fitted in raw counts only.** With errors, raw counts are a
 *     file whose errors are √y: the median of σ²/y over its other points is 1
 *     within `RAW_COUNTS_TOLERANCE`, or nine in ten errors are √y rounded to
 *     the decimals the file writes. Without errors, a file of whole numbers.
 *     In any other file (divided by a spectrum or a monitor, background taken
 *     off) the size of one count is not known for a zero, whatever error
 *     stands beside it, and its zeros are left out: where one count is 100
 *     units, σ = 1 weighs a zero 10⁴ times too much.
 *  3. **A repeated negative value** is a mask, not data, and is left out: GSAS
 *     writes a constant −3 outside the fit range. That is the commonest
 *     negative value, where it comes `MASK_REPEATS` times or more, and any
 *     other that stands that often in a row. (Scattered negative values of a
 *     background-subtracted pattern are data; the commonest is lost.)
 *  4. **Padding.** A run of L zeros where the smaller of the medians of the
 *     `NEIGHBOURS` points on either side is m would have, as Poisson counts,
 *     the probability e^(−L·m), and L·m > `PADDING_COUNTS` = 20 puts it below
 *     2.1·10⁻⁹. It is judged padding past the end of a scan, or a dead stretch.
 *     At an end of the pattern the one side there is decides.
 *  5. **Padding with stray counts in it.** Its own zeros would lower the
 *     medians that judge it. A stretch is judged the same where it starts with
 *     `STEP_ZEROS` zeros straight after `NEIGHBOURS` points that all have
 *     `STEP_COUNTS` counts or more (and ends so, or at an end of the pattern),
 *     and no more than `STRAY` of its points are not zeros. Its zeros are left
 *     out; its other points stay.
 *
 * A value above 0 but below `TINY` of the pattern's largest, without an error,
 * weighs 1, as a zero does: 1/y of a simulated peak's far tail is a weight of
 * 10³⁰⁵ or infinity. It is no zero otherwise, and is never left out.
 *
 * Rules 4 and 5 are MATERIA's own; no other program has them, and they are a
 * judgment, not a measurement. They fail (pointSelection.test.ts shows each):
 *  - padding beside a low background is kept (five zeros after a background of
 *    3 counts: L·m = 15) and pulls the fit down;
 *  - true zeros at an end of the pattern are left out where the counts rise at
 *    once (ten zeros, then a peak's flank of median 5: L·m = 50);
 *  - true zeros in a valley between two broad peaks on a background near 0 are
 *    left out in part, where the 20 points on both sides are flanks.
 * Nothing on the page or in MCP keeps such zeros yet.
 *
 * What other programs do with y ≤ 0: TOPAS's default weighting is
 * 1/max(Y_obs, 1); FullProf sets it to 1 for several INSTRM types; GSAS-II's
 * main readers give it weight 0, a few weight 1.
 *
 * Weights taken from the observed counts stay biased at low counts, with or
 * without the zeros: a low point has a small σ and pulls harder than a high
 * one (docs/LIMITATIONS.md, "Low counts").
 */

/** A point's error as its file gives it, if it does. */
export interface GivenSigma {
  readonly sigma?: number | undefined;
}

/** Why a point is left out: a repeated negative value, a zero in data that are not raw counts, or zeros judged padding. */
export type LeftOutReason = "mask" | "unknownCount" | "padding";

export interface PointSelection {
  /** True where the point is left out of the fit and of every figure of merit. */
  readonly excluded: readonly boolean[];
  /** Each point's σ, in the units of y: the weight is 1/σ². */
  readonly sigma: readonly number[];
  /** Why a point is left out; undefined where it is not. */
  readonly reason: readonly (LeftOutReason | undefined)[];
  /** The repeated negative values left out, the largest first. */
  readonly maskValues: readonly number[];
}

/** A negative value at least this often (the commonest), or this often in a row (any), is a mask. */
const MASK_REPEATS = 5;
/** The median of σ²/y of raw counts is 1 within this. */
const RAW_COUNTS_TOLERANCE = 0.01;
/** The points on each side of a run of zeros its neighbourhood is read from. */
const NEIGHBOURS = 20;
/** A run of zeros where more than this many counts were due is judged padding: e⁻²⁰ = 2.06·10⁻⁹. */
const PADDING_COUNTS = 20;
/** Beside padding with stray counts in it, every neighbour has at least this many counts: a peak's flank passes below it before it reaches 0. */
const STEP_COUNTS = 10;
/** …the padding starts with at least this many zeros in a row beside the step… */
const STEP_ZEROS = 3;
/** …and at most this fraction of it is stray counts. */
const STRAY = 0.1;
/** Below this fraction of the pattern's largest value 1/y is no weight. */
const TINY = 1e-9;

function median(values: readonly number[]): number {
  const v = [...values].sort((a, b) => a - b);
  const mid = v.length >> 1;
  return v.length % 2 === 1 ? v[mid]! : (v[mid - 1]! + v[mid]!) / 2;
}

/** The negative values that are masks (rule 3), the largest first. */
function repeatedNegatives(yObs: readonly number[]): number[] {
  const counts = new Map<number, number>();
  const found = new Set<number>();
  let run = 0;
  yObs.forEach((y, i) => {
    run = i > 0 && y === yObs[i - 1] ? run + 1 : 1;
    if (!(y < 0)) return;
    counts.set(y, (counts.get(y) ?? 0) + 1);
    if (run >= MASK_REPEATS) found.add(y);
  });
  let commonest: number | undefined;
  let best = MASK_REPEATS - 1;
  for (const [v, c] of counts) if (c > best) { best = c; commonest = v; }
  if (commonest !== undefined) found.add(commonest);
  return [...found].sort((a, b) => b - a);
}

/** The decimals a number is written with. */
function decimals(v: number): number {
  const text = String(v);
  return /e/i.test(text) ? 15 : (text.split(".")[1] ?? "").length;
}

/** Raw counts (rule 2), over the points `on` (not masked, not a zero or as good as one). */
function isRawCounts(yObs: readonly number[], given: readonly GivenSigma[], on: readonly boolean[]): boolean {
  if (!given.some((p) => p.sigma !== undefined)) return yObs.every((y, i) => !on[i] || Number.isInteger(y));
  const y: number[] = [];
  const s: number[] = [];
  yObs.forEach((v, i) => {
    const e = given[i]?.sigma;
    if (on[i] && v > 0 && e !== undefined && e > 0) { y.push(v); s.push(e); }
  });
  if (y.length === 0) return false;
  if (Math.abs(median(y.map((v, i) => (s[i]! * s[i]!) / v)) - 1) <= RAW_COUNTS_TOLERANCE) return true;
  const half = 0.5 * 10 ** -s.reduce((d, v) => Math.max(d, decimals(v)), 0) * (1 + 1e-9);
  return y.filter((v, i) => Math.abs(s[i]! - Math.sqrt(v)) <= half).length >= 0.9 * y.length;
}

/** Rule 4: the runs of zeros too long for the points beside them. `zero` and `y` are the pattern's without its masks. */
function paddingRuns(y: readonly number[], zero: readonly boolean[]): number[] {
  const out: number[] = [];
  const side = (near: readonly number[]): number => (near.length > 0 ? median(near) : Infinity);
  for (let i = 0; i < y.length; i++) {
    if (!zero[i]) continue;
    let end = i;
    while (zero[end + 1]) end++;
    const beside = Math.min(side(y.slice(Math.max(0, i - NEIGHBOURS), i)), side(y.slice(end + 1, end + 1 + NEIGHBOURS)));
    if (Number.isFinite(beside) && (end - i + 1) * beside > PADDING_COUNTS) for (let j = i; j <= end; j++) out.push(j);
    i = end;
  }
  return out;
}

/** Rule 5: the zeros of the stretches between steps from `STEP_COUNTS` counts or more. */
function paddingBetweenSteps(y: readonly number[], zero: readonly boolean[]): number[] {
  const out: number[] = [];
  const judge = (from: number, to: number): void => {
    // A side that has a step starts with zeros; one at an end of the pattern need not.
    const zerosAt = (i: number, by: 1 | -1): boolean => { for (let k = 0; k < STEP_ZEROS; k++) if (!zero[i + by * k]) return false; return true; };
    if (to <= from || (from > 0 && !zerosAt(from, 1)) || (to < y.length && !zerosAt(to - 1, -1))) return;
    let zeros = 0;
    for (let i = from; i < to; i++) if (zero[i]) zeros++;
    if (to - from - zeros <= STRAY * (to - from)) for (let i = from; i < to; i++) if (zero[i]) out.push(i);
  };
  let from = 0;
  let stepped = false;
  for (let i = 0; i < y.length; ) {
    let end = i;
    while (end < y.length && y[end]! >= STEP_COUNTS) end++;
    if (end - i >= NEIGHBOURS) { judge(from, i); from = end; stepped = true; }
    i = Math.max(end, i + 1);
  }
  if (stepped) judge(from, y.length);
  return out;
}

/**
 * The selection for the observed values `yObs` of a whole pattern,
 * `points[i].sigma` the error the file gives point i (null: a pattern with no
 * errors).
 */
export function selectPoints(yObs: readonly number[], points: readonly GivenSigma[] | null): PointSelection {
  const n = yObs.length;
  const given = points ?? [];
  const reason = new Array<LeftOutReason | undefined>(n).fill(undefined);
  const tiny = TINY * yObs.reduce((m, y) => (Number.isFinite(y) && y > m ? y : m), 0);
  const zero = yObs.map((y) => y === 0);
  const sigma = yObs.map((y, i) => {
    const s = given[i]?.sigma;
    return s === undefined ? (y > tiny ? Math.sqrt(y) : 1) : s <= 0 ? 1 : s;
  });
  const maskValues = repeatedNegatives(yObs);
  if (maskValues.length > 0) yObs.forEach((y, i) => { if (maskValues.includes(y)) reason[i] = "mask"; });

  if (zero.includes(true)) {
    if (!isRawCounts(yObs, given, yObs.map((y, i) => (y < 0 || y > tiny) && reason[i] === undefined))) {
      zero.forEach((z, i) => { if (z) reason[i] = "unknownCount"; });
    } else {
      const at = yObs.flatMap((y, i) => (reason[i] === undefined && Number.isFinite(y) ? [i] : []));
      const y = at.map((i) => yObs[i]!);
      const z = at.map((i) => zero[i]!);
      for (const k of [...paddingRuns(y, z), ...paddingBetweenSteps(y, z)]) reason[at[k]!] = "padding";
    }
  }
  return { excluded: reason.map((r) => r !== undefined), sigma, reason, maskValues };
}

/** The mask of `selectPoints` alone: true where the point is left out. */
export function excludedPointMask(yObs: readonly number[], points: readonly GivenSigma[] | null): readonly boolean[] {
  return selectPoints(yObs, points).excluded;
}

/** The points left out inside a window, in words: the page's line and its "?". Null where none is. */
export function leftOutNote(
  selection: PointSelection,
  x: readonly number[],
  window: { readonly min?: number; readonly max?: number } | null | undefined,
): { line: string; detail: string } | null {
  const n: Record<LeftOutReason, number> = { mask: 0, unknownCount: 0, padding: 0 };
  selection.reason.forEach((r, i) => {
    if (r === undefined || x[i]! < (window?.min ?? -Infinity) || x[i]! > (window?.max ?? Infinity)) return;
    n[r]++;
  });
  const total = n.mask + n.unknownCount + n.padding;
  if (total === 0) return null;
  const zeros = (k: number): string => `${k} zero${k === 1 ? "" : "s"}`;
  const values = selection.maskValues.map((v) => String(v).replace("-", "−"));
  const why = [
    ...(n.mask > 0 ? [`${n.mask} at the repeated value${values.length === 1 ? "" : "s"} ${values.join(" and ")} (a mask)`] : []),
    ...(n.padding > 0 ? [`${zeros(n.padding)} judged padding`] : []),
    ...(n.unknownCount > 0 ? [`${zeros(n.unknownCount)} in data that are not raw counts`] : []),
  ];
  const detail = [
    ...(n.mask > 0 ? ["A repeated negative value is taken for a mark of points without data: GSAS writes a constant −3 outside its fit range. In data with the background taken off, the value left out can be a real one."] : []),
    ...(n.padding > 0 ? [`Zeros are judged padding (past the end of a scan, or a dead stretch of the detector) where the points beside them have so many counts that more than ${PADDING_COUNTS} were due in their place. This is a rule of thumb, and it can take true zeros beside a steep rise. Every other zero is fitted as a count. There is no way yet to keep the zeros left out here; changing the fit range does not bring them back.`] : []),
    ...(n.unknownCount > 0 ? ["The data are not raw counts as far as the file shows: its errors are not √y, or it has no errors and its values are not whole numbers. The size of one count is then not known for a zero, so zeros are left out, also those with an error of their own. To fit them, load the raw counts."] : []),
  ];
  return { line: `${total} point${total === 1 ? " is" : "s are"} left out of the fit and wR: ${why.join(", ")}.`, detail: detail.join(" ") };
}
