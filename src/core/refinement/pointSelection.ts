/**
 * Which points of a powder pattern count, and the σ each one has: one reading
 * for the fit (workflow/powder.ts `powderPointWeights`), the Le Bail pre-fit,
 * the page's wR, GoF and point count (app/powderPage.ts), the diagnostics
 * (diagnostics/powderResidual.ts) and MCP.
 *
 * In photon-counting data 0 is a measured value: at a mean of 1 count, 37 % of
 * the points are 0. Leaving them out keeps the high side of the noise only
 * (Poisson counts of mean 1.0 then average 1.58), so a zero is kept wherever
 * it can be a count:
 *
 *  1. **No errors in the file**: σ = √y for y > 0 and 1 (one count) for y ≤ 0,
 *     however many zeros there are.
 *  2. **An error above 0 in the file** is used as it is.
 *  3. **y = 0 with an error of 0** (or none, in a file that gives the others
 *     one): σ = 1 only where the file is raw counts, that is where the median
 *     of σ²/y over its other points is 1 within `RAW_COUNTS_TOLERANCE`. A
 *     pattern divided by a spectrum or a monitor keeps no record of how big
 *     one count is, so its zeros without an error are left out: where one
 *     count is 100 units, σ = 1 weighs a zero 10⁴ times too much.
 *  4. **A repeated negative value** (`PLATEAU_REPEATS` times or more, the most
 *     repeated one) is a mask, not data, and is left out: GSAS writes a
 *     constant −3 outside the fit range.
 *  5. **A run of zeros that cannot be counts** is left out: L zeros in a row
 *     where the smaller of the medians of the `NEIGHBOURS` points on either
 *     side is m have, as Poisson counts, the probability e^(−L·m), and
 *     L·m > `PADDING_COUNTS` = 20 puts it below 2·10⁻⁹. That is the padding
 *     past the end of a scan, or a dead stretch. At an end of the pattern the
 *     one side there is decides. m is in counts: it is divided by the size of
 *     one count, the zeros' own σ (1 without one).
 *
 * Rule 5 is MATERIA's own; no other program has it. It fails in two ways
 * (pointSelection.test.ts shows both): padding beside a low background is kept
 * (five zeros after a background of 3 counts: L·m = 15) and pulls the fit
 * down; and true zeros at an end of the pattern are left out where the counts
 * rise at once (ten zeros, then a peak's flank of median 5: L·m = 50).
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

/** Why a point is left out: a repeated negative value, a zero with no error in a file that is not raw counts, or a run of zeros that cannot be counts. */
export type LeftOutReason = "mask" | "noError" | "padding";

export interface PointSelection {
  /** True where the point is left out of the fit and of every figure of merit. */
  readonly excluded: readonly boolean[];
  /** Each point's σ, in the units of y: the weight is 1/σ². */
  readonly sigma: readonly number[];
  /** Why a point is left out; undefined where it is not. */
  readonly reason: readonly (LeftOutReason | undefined)[];
  /** The repeated negative value left out, if any. */
  readonly maskValue?: number;
}

/** A negative value at least this often is a mask. */
const PLATEAU_REPEATS = 5;
/** The median of σ²/y of raw counts is 1 within this. */
const RAW_COUNTS_TOLERANCE = 0.01;
/** The points on each side of a run of zeros its neighbourhood is read from. */
const NEIGHBOURS = 20;
/** A run of zeros where this many counts or more were due is not counts: e⁻²⁰ = 2·10⁻⁹. */
const PADDING_COUNTS = 20;

function median(values: readonly number[]): number {
  const v = [...values].sort((a, b) => a - b);
  const mid = v.length >> 1;
  return v.length % 2 === 1 ? v[mid]! : (v[mid - 1]! + v[mid]!) / 2;
}

/** σ of a point the file gives none: √y for y > 0, else 1. Also 1 where y is so small (below 10⁻³⁰⁷, the far tail of a simulated peak) that 1/σ² overflows. */
function countingSigma(y: number): number {
  const s = y > 0 ? Math.sqrt(y) : 1;
  return Number.isFinite(1 / (s * s)) ? s : 1;
}

/** The most repeated negative value, if it comes `PLATEAU_REPEATS` times or more. */
function repeatedNegative(yObs: readonly number[]): number | undefined {
  const counts = new Map<number, number>();
  for (const y of yObs) if (y < 0) counts.set(y, (counts.get(y) ?? 0) + 1);
  let value: number | undefined;
  let best = PLATEAU_REPEATS - 1;
  for (const [v, c] of counts) if (c > best) { best = c; value = v; }
  return value;
}

/** Raw counts: the file's errors are √y (σ²/y = 1 at the median of the points that give both). */
function isRawCounts(yObs: readonly number[], points: readonly GivenSigma[]): boolean {
  const ratio: number[] = [];
  yObs.forEach((y, i) => {
    const s = points[i]?.sigma;
    if (y > 0 && s !== undefined && s > 0) ratio.push((s * s) / y);
  });
  return ratio.length > 0 && Math.abs(median(ratio) - 1) <= RAW_COUNTS_TOLERANCE;
}

/**
 * The selection for the observed values `yObs`, `points[i].sigma` the error
 * the file gives point i (null: a pattern with no errors).
 */
export function selectPoints(yObs: readonly number[], points: readonly GivenSigma[] | null): PointSelection {
  const n = yObs.length;
  const given = points ?? [];
  const maskValue = repeatedNegative(yObs);
  const reason = new Array<LeftOutReason | undefined>(n).fill(undefined);
  // A given σ that is not positive carries weight 1, as weightsFromSigma has it.
  const sigma = yObs.map((y, i) => {
    const s = given[i]?.sigma;
    return s === undefined ? countingSigma(y) : s <= 0 ? 1 : s;
  });
  if (maskValue !== undefined) yObs.forEach((y, i) => { if (y === maskValue) reason[i] = "mask"; });

  if (yObs.some((y) => y === 0)) {
    // Rule 3: zeros the file gives no error, in a file that has errors.
    const hasErrors = given.some((p) => p.sigma !== undefined);
    if (hasErrors) {
      let raw: boolean | undefined;
      for (let i = 0; i < n; i++) {
        const s = given[i]?.sigma;
        if (yObs[i] !== 0 || (s !== undefined && s > 0)) continue;
        raw ??= isRawCounts(yObs, given);
        if (!raw) reason[i] = "noError";
      }
    }
    // Rule 5: runs of zeros too long for the counts beside them.
    const side = (from: number, step: 1 | -1): number => {
      const near: number[] = [];
      for (let i = from; i >= 0 && i < n && near.length < NEIGHBOURS; i += step) {
        if (reason[i] !== "mask" && Number.isFinite(yObs[i]!)) near.push(yObs[i]!);
      }
      return near.length > 0 ? median(near) : Infinity;
    };
    for (let i = 0; i < n; i++) {
      if (yObs[i] !== 0) continue;
      let end = i;
      let oneCount = sigma[i]!;
      while (end + 1 < n && yObs[end + 1] === 0) oneCount = Math.max(oneCount, sigma[++end]!);
      const beside = Math.min(side(i - 1, -1), side(end + 1, 1));
      if (Number.isFinite(beside) && ((end - i + 1) * beside) / oneCount > PADDING_COUNTS) {
        for (let j = i; j <= end; j++) reason[j] ??= "padding";
      }
      i = end;
    }
  }
  return { excluded: reason.map((r) => r !== undefined), sigma, reason, ...(maskValue !== undefined ? { maskValue } : {}) };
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
  const n: Record<LeftOutReason, number> = { mask: 0, noError: 0, padding: 0 };
  selection.reason.forEach((r, i) => {
    if (r === undefined || x[i]! < (window?.min ?? -Infinity) || x[i]! > (window?.max ?? Infinity)) return;
    n[r]++;
  });
  const total = n.mask + n.noError + n.padding;
  if (total === 0) return null;
  const zeros = (k: number): string => `${k} zero${k === 1 ? "" : "s"}`;
  const value = selection.maskValue !== undefined ? String(selection.maskValue).replace("-", "−") : "";
  const why = [
    ...(n.mask > 0 ? [`${n.mask} at the repeated value ${value} (a mask)`] : []),
    ...(n.padding > 0 ? [`${zeros(n.padding)} beside much higher counts (padding)`] : []),
    ...(n.noError > 0 ? [`${zeros(n.noError)} with no error`] : []),
  ];
  const detail = [
    ...(n.mask > 0 ? [`A negative value repeated five times or more marks points without data: GSAS writes a constant −3 outside its fit range.`] : []),
    ...(n.padding > 0 ? [`A run of zeros where the points beside it have so many counts that more than ${PADDING_COUNTS} were due in it is not a measurement: it is the padding past the end of a scan, or a dead stretch of the detector. Other zeros are counts and are fitted.`] : []),
    ...(n.noError > 0 ? [`The file gives these zeros no error, and its other errors are not √y, so it is not raw counts and does not say how big one count is. To fit them, give them an error in the file.`] : []),
  ];
  return { line: `${total} point${total === 1 ? " is" : "s are"} left out of the fit and wR: ${why.join(", ")}.`, detail: detail.join(" ") };
}
