/**
 * The lower end of the band of f ≥ 0 that ends at hi: scanning down from hi,
 * the last x before f first turns negative or undefined.
 *
 * Written for the short-d start of a time-of-flight reflection list
 * (core/workflow/powder.ts tofListStart): f(d) = TOF(d) + one peak support at
 * d − the window edge's TOF, undefined where the profile gives no peak. The
 * list starts at the shortest d of the reflections that reach the edge in one
 * unbroken run down from it. A fixed-point iteration for that d
 * (d ← d(edge − support(d))) contracts by support/TOF per step and stalls on
 * a broad profile; stopped early, it returned a d below the root. Here the
 * root is bracketed and bisected, so the answer never lies below it.
 */

/** Where the band that ends at hi starts, and what lies just below it. */
export interface BandStart {
  /** The band's lower end. f(x) ≥ 0 holds at this x itself. */
  readonly x: number;
  /**
   * What ends the band below x:
   * - "lo": x is `lo` itself: the band runs down to the end of the search range (f ≥ 0 at every point scanned);
   * - "negative": f < 0 just below x (x is a root of f, to the tolerance);
   * - "undefined": f is undefined just below x (x is the first x at which f is defined, to the tolerance).
   */
  readonly below: "lo" | "negative" | "undefined";
}

export interface BandStartOptions {
  /** Cells of the scan, equal in ln x (default 256). */
  readonly cells?: number;
  /** Relative tolerance in x of the bisected end (default 10⁻⁹). */
  readonly tolerance?: number;
}

export const BAND_START_CELLS = 256;
export const BAND_START_TOLERANCE = 1e-9;

/**
 * The lower end, in [lo, hi] (0 < lo ≤ hi), of the band of f ≥ 0 that
 * contains hi; f returns null where it is undefined. Null when f(hi) itself
 * is negative or undefined (no band ends at hi).
 *
 * Method, with no step that can return an x below the band's end:
 *
 * 1. [lo, hi] is scanned downward from hi on `cells` cells equal in ln x,
 *    and the scan stops at the first point where f is negative or undefined.
 * 2. The end lies between that point and the one above it (where f ≥ 0). It
 *    is bisected until the bracket is narrower than `tolerance` × x, and the
 *    bracket's upper end is returned: f ≥ 0 there, and f < 0 or undefined at
 *    the lower end, at most `tolerance` × x below.
 * 3. No such point down to lo: lo.
 *
 * Only the band that ends at hi is looked for. A second band of f ≥ 0
 * further down, beyond a stretch where f < 0, is not part of the answer,
 * whatever its width (for the list: the reflections just above a d where β
 * falls to zero, whose support 1/β diverges; see tofListStart).
 *
 * What the scan does not see: a stretch of f < 0 (or undefined) that lies
 * wholly inside one cell, between two scan points with f ≥ 0 (narrower than
 * ln(hi/lo)/cells in ln x: 0.27 % for hi = 2·lo and 256 cells). The band is
 * then taken to run on below it, so the x returned is lower, never higher:
 * for the list, more reflections, none dropped. If f is monotonic there is
 * one root and it is the one returned.
 *
 * Cost: one evaluation per cell scanned (the scan stops at the band's end,
 * so fewer for a narrow band) and log₂(ln(hi/lo)/cells/tolerance) for the
 * bisection: at most about 280 for the defaults and hi = 2·lo.
 */
export function bandStart(
  f: (x: number) => number | null,
  lo: number,
  hi: number,
  options: BandStartOptions = {},
): BandStart | null {
  if (!(lo > 0) || !(hi >= lo) || !Number.isFinite(hi)) return null;
  const cells = Math.max(1, Math.floor(options.cells ?? BAND_START_CELLS));
  const tolerance = options.tolerance ?? BAND_START_TOLERANCE;
  const holds = (v: number | null): boolean => v !== null && v >= 0;
  if (!holds(f(hi))) return null;
  const step = Math.log(hi / lo) / cells;
  let above = hi;
  for (let i = cells - 1; i >= 0 && hi > lo; i--) {
    const x = i === 0 ? lo : lo * Math.exp(i * step);
    if (!holds(f(x))) {
      // The end is in (x, above]: f fails at a, holds at b, until they are a tolerance apart.
      let a = x;
      let b = above;
      while (b - a > tolerance * b) {
        const mid = 0.5 * (a + b);
        if (!(mid > a && mid < b)) break;
        if (holds(f(mid))) b = mid;
        else a = mid;
      }
      return { x: b, below: f(a) === null ? "undefined" : "negative" };
    }
    above = x;
  }
  return { x: lo, below: "lo" };
}
