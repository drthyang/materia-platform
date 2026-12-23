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
 *     within `RAW_COUNTS_TOLERANCE`, or every error is √y rounded to the
 *     decimals the file writes, one or more (whole numbers show too little: 1
 *     for a value of 2 is as well an error of its own). Without errors, a file
 *     of whole numbers. No negative value may stand in either but the mask, and
 *     that only in blocks of `MASK_REPEATS` in a row or more: counts are not
 *     negative. In any other file
 *     (divided by a spectrum or a monitor, background taken off) the size of
 *     one count is not known for a zero, whatever error stands beside it, and
 *     its zeros are left out: where one count is 100 units, σ = 1 weighs a zero
 *     10⁴ times too much.
 *  3. **A repeated negative value** is a mask, not data, and is left out: GSAS
 *     writes a constant −3 outside the fit range. That is the one most common
 *     negative value, where it comes `MASK_REPEATS` times or more, wherever it
 *     stands. A second one is fitted.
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
 * A value above 0 so small that 1/y is no finite number (below 5.6·10⁻³⁰⁹, the
 * far tail of a simulated peak), without an error, weighs 1, as a zero does. It
 * is no zero otherwise, and is never left out. Every larger value has 1/y.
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
 * **σ from the calculated curve, in raw counts** (`curveSigma`): an option the
 * user switches on, off by default (the owner's decision of 2026-12-21; the
 * profile's `calculatedWeights`). σ² = y_obs gives a point that came out low by chance a small σ,
 * so it pulls harder than one that came out high, and the fit reads low: a flat
 * background of 2 counts as 1.35, of 100 as 99. The variance of a count is its
 * expected value, which is the calculated curve's: σ² = y_calc. Each cycle
 * of the fit takes the weights from the curve it starts from (engine.ts
 * `weightsAt`), so that where it settles it solves Σ (y_obs − y_calc)/y_calc · ∂y_calc = 0,
 * the condition of the greatest Poisson likelihood. Two rules of MATERIA's own
 * beside it (the owner's decision D-41 of 2026-12-22 keeps both), for which the
 * fit is close to that best fit and not always exactly at it:
 *
 *  - A point more than 5 × √max(y_calc, 1) from the curve keeps the σ of its observed
 *    count: it is not noise about the curve but something the model lacks (an
 *    impurity's peak, a magnetic one), or has too much of. With σ² = y_calc an
 *    unmodelled peak of 2000 counts on a background of 100 would weigh 20 times
 *    more, and pull the background 35 % up (3.5 % with this rule, 2.3 % with σ² = y_obs).
 *  - The floor: σ² = max(y_calc, 1), so below 1 count the curve's points weigh alike.
 *    A weight that does not depend on the point's own noise gives no bias, but
 *    the fit is not the likelihood's there, and the esds are those of a variance of 1.
 *
 * What the fit minimises with both rules is `curveMisfit`; every choice between
 * two fits (a stage kept or not, the best of restarts) compares that, since χ²
 * and wR of two curves have two sets of weights.
 *
 * Raw counts, for this, means every point: a whole number with no σ, or with
 * σ = √y as the file rounds it (`notRawCounts`). Rule 2's reading, by the median,
 * is enough to know what a 0 is, but would weigh a point by the curve against
 * the σ its file gives it.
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
  /** The repeated negative value left out, if any. */
  readonly maskValue?: number;
  /** Why the pattern's σ cannot be taken from the calculated curve (`curveSigma`), for the user; absent for raw counts, point by point. */
  readonly notRawCounts?: string;
}

/** The most common negative value is a mask where it comes at least this often. */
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

/** A point further from the calculated curve than this many √max(y_calc, `LEAST_VARIANCE`) is no noise about it (D-41). */
const NOISE_SIGMA = 5;
/** The least variance taken from the calculated curve, in counts² (D-41). */
const LEAST_VARIANCE = 1;

function median(values: readonly number[]): number {
  const v = [...values].sort((a, b) => a - b);
  const mid = v.length >> 1;
  return v.length % 2 === 1 ? v[mid]! : (v[mid - 1]! + v[mid]!) / 2;
}

/**
 * σ of a point: the error given, 1 where that is not positive; without one √y
 * for y > 0 with a finite 1/y, else 1. It depends on the point alone, so a
 * cropped pattern has the whole one's.
 */
export function fitSigma(y: number, given: number | undefined): number {
  if (given !== undefined) return given <= 0 ? 1 : given;
  const s = y > 0 ? Math.sqrt(y) : 1;
  return Number.isFinite(1 / (s * s)) ? s : 1;
}

/** The mask value (rule 3), if there is one, and whether the pattern's negative values are that mask in blocks and nothing else. */
function repeatedNegative(yObs: readonly number[]): { mask?: number; blocksOnly: boolean } {
  const counts = new Map<number, number>();
  // Points of each value that stand in a run of MASK_REPEATS or more.
  const inBlocks = new Map<number, number>();
  for (let i = 0; i < yObs.length; ) {
    const y = yObs[i]!;
    let end = i + 1;
    while (end < yObs.length && yObs[end] === y) end++;
    if (y < 0) {
      counts.set(y, (counts.get(y) ?? 0) + end - i);
      if (end - i >= MASK_REPEATS) inBlocks.set(y, (inBlocks.get(y) ?? 0) + end - i);
    }
    i = end;
  }
  let mask: number | undefined;
  let best = MASK_REPEATS - 1;
  for (const [v, c] of counts) if (c > best) { best = c; mask = v; }
  return { ...(mask !== undefined ? { mask } : {}), blocksOnly: [...counts].every(([v, c]) => v === mask && inBlocks.get(v) === c) };
}

/** The decimals a number is written with. */
function decimals(v: number): number {
  const text = String(v);
  return /e/i.test(text) ? 15 : (text.split(".")[1] ?? "").length;
}

/** Whether the points above 0 read as raw counts (rule 2). */
function isRawCounts(yObs: readonly number[], given: readonly GivenSigma[]): boolean {
  if (!given.some((p) => p.sigma !== undefined)) return yObs.every((y) => !(y > 0) || Number.isInteger(y));
  const y: number[] = [];
  const s: number[] = [];
  yObs.forEach((v, i) => {
    const e = given[i]?.sigma;
    if (v > 0 && e !== undefined && e > 0) { y.push(v); s.push(e); }
  });
  if (y.length === 0) return false;
  if (Math.abs(median(y.map((v, i) => (s[i]! * s[i]!) / v)) - 1) <= RAW_COUNTS_TOLERANCE) return true;
  const written = s.reduce((d, v) => Math.max(d, decimals(v)), 0);
  const half = 0.5 * 10 ** -written * (1 + 1e-9);
  return written >= 1 && y.every((v, i) => Math.abs(s[i]! - Math.sqrt(v)) <= half);
}

/** The significant figures a number is written with. */
const figures = (v: number): number => String(Math.abs(v)).replace(/e.*$/i, "").replace(".", "").replace(/^0+/, "").length;

/**
 * Why a pattern rule 2 reads as counts, or not (`counts`), is not raw counts at
 * every point; undefined when it is. A σ is √y where it is no further from it than
 * half a unit in the last decimal place the file prints for it. A number does not
 * keep its trailing zeros, so that place is read from the whole column: the same
 * decimals for every σ (the most any has), or the same figures (the most any has,
 * counted from this σ's own first digit), and one of the two fits every point. A
 * column of whole σ says nothing of its rounding (2 for √5, or an error of 2), so
 * each is √y exactly there. A 0 has σ 0, 1 or none.
 */
function whyNotRawCounts(yObs: readonly number[], given: readonly GivenSigma[], counts: boolean, masked: readonly (LeftOutReason | undefined)[]): string | undefined {
  const at = yObs.flatMap((y, i) => (masked[i] === "mask" || !Number.isFinite(y) ? [] : [i]));
  const negative = at.find((i) => yObs[i]! < 0);
  if (negative !== undefined) return `a value is negative (${yObs[negative]!})`;
  const part = at.find((i) => !Number.isInteger(yObs[i]!));
  if (part !== undefined) return `a value is not a whole number (${yObs[part]!})`;
  const withSigma = at.filter((i) => given[i]?.sigma !== undefined);
  const s = (i: number): number => given[i]!.sigma!;
  const places = withSigma.reduce((d, i) => Math.max(d, decimals(s(i))), 0);
  const most = withSigma.reduce((d, i) => Math.max(d, figures(s(i))), 0);
  // 2·10⁻⁷: a σ kept in 32 bits.
  const off = (i: number, half: number): boolean => {
    if (yObs[i] === 0) return s(i) !== 0 && s(i) !== 1;
    const root = Math.sqrt(yObs[i]!);
    return !(Math.abs(s(i) - root) <= half * (1 + 1e-9) + 2e-7 * root);
  };
  const firstDigit = (v: number): number => Number(v.toExponential().split("e")[1]);
  const byDecimals = withSigma.filter((i) => off(i, places > 0 ? 0.5 * 10 ** -places : 0));
  const byFigures = places > 0 ? withSigma.filter((i) => off(i, 0.5 * 10 ** (firstDigit(s(i)) + 1 - most))) : byDecimals;
  const wrong = byDecimals.length <= byFigures.length ? byDecimals : byFigures;
  if (wrong.length > 0) {
    const i = wrong[0]!;
    return `σ is not √y at ${wrong.length === 1 ? "one point" : `${wrong.length} points`} (y = ${yObs[i]!} with σ = ${Number(s(i).toPrecision(6))})`;
  }
  return counts ? undefined : "its σ do not tell counts from other data";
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
  const zero = yObs.map((y) => y === 0);
  const sigma = yObs.map((y, i) => fitSigma(y, given[i]?.sigma));
  const { mask, blocksOnly } = repeatedNegative(yObs);
  if (mask !== undefined) yObs.forEach((y, i) => { if (y === mask) reason[i] = "mask"; });

  const rawCounts = blocksOnly && isRawCounts(yObs, given);
  if (zero.includes(true)) {
    if (!rawCounts) {
      zero.forEach((z, i) => { if (z) reason[i] = "unknownCount"; });
    } else {
      const at = yObs.flatMap((y, i) => (reason[i] === undefined && Number.isFinite(y) ? [i] : []));
      const y = at.map((i) => yObs[i]!);
      const z = at.map((i) => zero[i]!);
      for (const k of [...paddingRuns(y, z), ...paddingBetweenSteps(y, z)]) reason[at[k]!] = "padding";
    }
  }
  const notRawCounts = whyNotRawCounts(yObs, given, rawCounts, reason);
  return { excluded: reason.map((r) => r !== undefined), sigma, reason, ...(notRawCounts !== undefined ? { notRawCounts } : {}), ...(mask !== undefined ? { maskValue: mask } : {}) };
}

/** The curve accounts for the count: it is not more than 5 × √max(y_calc, 1) from it. Not for a curve with no finite value here. */
const accounted = (y: number, calc: number): boolean => Number.isFinite(calc) && Math.abs(y - calc) <= NOISE_SIGMA * Math.sqrt(Math.max(calc, LEAST_VARIANCE));

/**
 * Each point's σ beside a calculated curve: what the fit weighs it with and
 * every agreement factor of that curve is made with. The selection's own σ;
 * with `calculated` (the profile's `calculatedWeights`) on, in raw counts,
 * √max(y_calc, 1) for a point the curve accounts for.
 */
export function curveSigma(selection: PointSelection, yObs: ArrayLike<number>, yCalc: ArrayLike<number>, calculated: boolean | undefined): readonly number[] {
  if (!calculated || selection.notRawCounts !== undefined) return selection.sigma;
  return selection.sigma.map((observed, i) => (accounted(yObs[i]!, yCalc[i]!) ? Math.sqrt(Math.max(yCalc[i]!, LEAST_VARIANCE)) : observed));
}

/** y·(t − ln(1 + t)) for t = (c − y)/y, exact near c = y: half the Poisson deviance of a count y about c > 0. */
function halfDeviance(y: number, c: number): number {
  if (y === 0) return c;
  const t = (c - y) / y;
  return y * (t - Math.log1p(t));
}

/** −2 Σ over the way from the count to the curve of (y − c)/σ²: the misfit of one point whose curve accounts for it. */
function accountedMisfit(y: number, c: number): number {
  if (c >= LEAST_VARIANCE) return 2 * halfDeviance(y, c);
  return 2 * halfDeviance(y, LEAST_VARIANCE) + ((y - c) ** 2 - (y - LEAST_VARIANCE) ** 2) / LEAST_VARIANCE;
}

/**
 * What a fit weighed by `curveSigma` minimises over the `included` points: the
 * function of the curve whose slope at each point is −2 (y_obs − y_calc)/σ², σ
 * that of the curve itself. It is the Poisson deviance, 2 Σ [y ln(y/c) − (y − c)],
 * where the curve is at 1 count or more and within the 5σ rule; below 1 count
 * and beyond the rule it goes on with the weight in force there, without a jump.
 * Each cycle's χ² has the weights of its own curve, and so two curves' cannot be
 * compared; this can.
 */
export function curveMisfit(selection: PointSelection, yObs: ArrayLike<number>, yCalc: ArrayLike<number>, included: ArrayLike<boolean>): number {
  let sum = 0;
  for (let i = 0; i < yObs.length; i++) {
    if (!included[i]) continue;
    const y = yObs[i]!;
    const c = yCalc[i]!;
    if (accounted(y, c)) {
      sum += accountedMisfit(y, c);
      continue;
    }
    // The curve where the rule ends: c ∓ 5 √c = y, or y − 5 below 1 count.
    const root = Math.sqrt(NOISE_SIGMA ** 2 + 4 * y);
    const low = (root - NOISE_SIGMA) / 2;
    const edge = c > y ? ((root + NOISE_SIGMA) / 2) ** 2 : low ** 2 >= LEAST_VARIANCE ? low ** 2 : y - NOISE_SIGMA * Math.sqrt(LEAST_VARIANCE);
    sum += accountedMisfit(y, edge) + ((y - c) ** 2 - (y - edge) ** 2) / selection.sigma[i]! ** 2;
  }
  return sum;
}

/** The mask of `selectPoints` alone: true where the point is left out. */
export function excludedPointMask(yObs: readonly number[], points: readonly GivenSigma[] | null): readonly boolean[] {
  return selectPoints(yObs, points).excluded;
}

/** The points left out inside a window, in words: the page's line and its "?", and their number and the reasons alone. Null where none is. */
export function leftOutNote(
  selection: PointSelection,
  x: readonly number[],
  window: { readonly min?: number; readonly max?: number } | null | undefined,
): { count: number; why: string; line: string; detail: string } | null {
  const n: Record<LeftOutReason, number> = { mask: 0, unknownCount: 0, padding: 0 };
  selection.reason.forEach((r, i) => {
    if (r === undefined || x[i]! < (window?.min ?? -Infinity) || x[i]! > (window?.max ?? Infinity)) return;
    n[r]++;
  });
  const total = n.mask + n.unknownCount + n.padding;
  if (total === 0) return null;
  const zeros = (k: number): string => `${k} zero${k === 1 ? "" : "s"}`;
  const value = selection.maskValue !== undefined ? String(selection.maskValue).replace("-", "−") : "";
  const why = [
    ...(n.mask > 0 ? [`${n.mask} at the repeated value ${value} (a mask)`] : []),
    ...(n.padding > 0 ? [`${zeros(n.padding)} judged padding`] : []),
    ...(n.unknownCount > 0 ? [`${zeros(n.unknownCount)} in data that are not raw counts`] : []),
  ];
  const detail = [
    ...(n.mask > 0 ? ["A repeated negative value is taken for a mark of points without data: GSAS writes a constant −3 outside its fit range. In data with the background taken off, the value left out can be a real one."] : []),
    ...(n.padding > 0 ? [`Zeros are judged padding (past the end of a scan, or a dead stretch of the detector) where the points beside them have so many counts that more than ${PADDING_COUNTS} were due in their place. This is a rule of thumb, and it can take true zeros beside a steep rise. Every other zero is fitted as a count. There is no way yet to keep the zeros left out here; changing the fit range does not bring them back.`] : []),
    ...(n.unknownCount > 0 ? ["The data are not raw counts as far as the file shows: its errors are not √y, or it has no errors and its values are not whole numbers, or it has negative values. The size of one count is then not known for a zero, so zeros are left out, also those with an error of their own. To fit them, load the raw counts."] : []),
  ];
  return { count: total, why: why.join(", "), line: `${total} point${total === 1 ? " is" : "s are"} left out of the fit and wR: ${why.join(", ")}.`, detail: detail.join(" ") };
}

/** What the Copilot and MCP say of the points a fit in this window leaves out: the page's own words. */
export interface PointsLeftOut {
  readonly count: number;
  /** How many for each reason. */
  readonly why: string;
  /** What the reasons mean, and what the user can do. */
  readonly meaning: string;
}

/** `{ pointsLeftOut }` for a tool's answer; `{}` where every point of the window is fitted. */
export function pointsLeftOutView(
  points: readonly { readonly x: number; readonly yObs: number; readonly sigma?: number | undefined }[],
  window: { readonly min?: number; readonly max?: number } | null | undefined,
): { pointsLeftOut?: PointsLeftOut } {
  const note = leftOutNote(selectPoints(points.map((p) => p.yObs), points), points.map((p) => p.x), window);
  return note ? { pointsLeftOut: { count: note.count, why: note.why, meaning: note.detail } } : {};
}
