/**
 * The lowest x in [lo, hi] where a function is defined and not negative, for
 * a function that may be undefined below some x and may hold on more than one
 * band.
 *
 * Written for the short-d start of a time-of-flight reflection list
 * (core/workflow/powder.ts tofListStart): f(d) = TOF(d) + one peak support at
 * d − the window edge's TOF, undefined where the profile gives no peak. The
 * list starts at the shortest d whose own support still reaches the edge. A
 * fixed-point iteration for that d (d ← d(edge − support(d))) contracts by
 * support/TOF per step and stalls on a broad profile; stopped early, it
 * returned a d below the root. Here the root is bracketed and bisected, so
 * the answer never lies below it.
 */

/** Where the lowest crossing lies, and what lies just below it. */
export interface LowestCrossing {
  /** The lowest x found with f(x) ≥ 0. f(x) ≥ 0 holds at this x itself. */
  readonly x: number;
  /**
   * What ends the search below x:
   * - "lo": x is `lo` itself, and f(lo) ≥ 0 (the search range ends it);
   * - "negative": f < 0 just below x (x is a root of f, to the tolerance);
   * - "undefined": f is undefined just below x (x is the first x at which f is defined, to the tolerance).
   */
  readonly below: "lo" | "negative" | "undefined";
}

export interface LowestCrossingOptions {
  /** Cells of the scan, equal in ln x (default 256). */
  readonly cells?: number;
  /** Relative tolerance in x of a bisected crossing (default 10⁻⁹). */
  readonly tolerance?: number;
}

export const LOWEST_CROSSING_CELLS = 256;
export const LOWEST_CROSSING_TOLERANCE = 1e-9;

/**
 * The lowest x in [lo, hi] (0 < lo ≤ hi) with f(x) ≥ 0, f returning null
 * where it is undefined; null when no such x is found.
 *
 * Method, with no step that can return an x below the lowest crossing:
 *
 * 1. f(lo) ≥ 0: lo.
 * 2. Otherwise [lo, hi] is scanned upward on `cells` cells equal in ln x.
 *    In the first cell that holds a crossing, the crossing is bisected until
 *    its bracket is narrower than `tolerance` × x, and the bracket's upper
 *    end is returned: f ≥ 0 there, and f < 0 or undefined at the lower end.
 *    - A cell from f < 0 to f ≥ 0: a root of f.
 *    - A cell from undefined to defined: the first x at which f is defined is
 *      bisected first and tested, whatever f is at the cell's upper end. A
 *      function that diverges to +∞ at the limit of its definition (a peak
 *      support with 1/β as β → 0⁺) holds from that limit on over a band that
 *      can be far narrower than a cell; it is found there all the same. If f
 *      is negative at that first x and not at the cell's upper end, the root
 *      between them is bisected.
 *
 * What it does not see: a band of f ≥ 0 that lies wholly inside one cell
 * (narrower than ln(hi/lo)/cells in ln x, 0.27 % for hi = 2·lo and 256 cells),
 * with f defined and negative at both of the cell's ends. Then a higher
 * crossing is returned. If f is monotonic there is one crossing and it is
 * the one returned.
 *
 * Cost: at most cells + 1 evaluations for the scan and
 * 2·log₂(ln(hi/lo)/cells/tolerance) for the bisections (about 310 for the
 * defaults and hi = 2·lo).
 */
export function lowestCrossing(
  f: (x: number) => number | null,
  lo: number,
  hi: number,
  options: LowestCrossingOptions = {},
): LowestCrossing | null {
  if (!(lo > 0) || !(hi >= lo) || !Number.isFinite(hi)) return null;
  const cells = Math.max(1, Math.floor(options.cells ?? LOWEST_CROSSING_CELLS));
  const tolerance = options.tolerance ?? LOWEST_CROSSING_TOLERANCE;
  const holds = (v: number | null): boolean => v !== null && v >= 0;

  // Bisect a bracket (a, b) on a predicate that fails at a and holds at b, to the tolerance; both ends are returned.
  const bisect = (a: number, b: number, at: (x: number) => boolean): { a: number; b: number } => {
    while (b - a > tolerance * b) {
      const mid = 0.5 * (a + b);
      if (!(mid > a && mid < b)) break;
      if (at(mid)) b = mid;
      else a = mid;
    }
    return { a, b };
  };
  // The crossing in a bracket whose lower end fails and whose upper end holds, named by what f is just below it.
  const crossing = (a: number, b: number): LowestCrossing => {
    const end = bisect(a, b, (t) => holds(f(t)));
    return { x: end.b, below: f(end.a) === null ? "undefined" : "negative" };
  };

  let below = f(lo);
  if (holds(below)) return { x: lo, below: "lo" };
  const step = Math.log(hi / lo) / cells;
  let xBelow = lo;
  for (let i = 1; i <= cells && hi > lo; i++) {
    const x = i === cells ? hi : lo * Math.exp(i * step);
    const value = f(x);
    if (below === null && value !== null) {
      // f becomes defined in this cell: its first defined x, and f there.
      const first = bisect(xBelow, x, (t) => f(t) !== null).b;
      if (holds(first === x ? value : f(first))) return { x: first, below: "undefined" };
      if (holds(value)) return crossing(first, x);
    } else if (below !== null && holds(value)) {
      return crossing(xBelow, x);
    }
    below = value;
    xBelow = x;
  }
  return null;
}
