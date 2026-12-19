/**
 * The arithmetic of time-of-flight bins: bin centres and widths from a file's
 * values read as bin edges, and the edges that give back a pattern's centres.
 * Why a TOF file's values are read as edges, and the GSAS-II code this follows,
 * is in parsers/tofBins.ts. Pure functions, used by the parsers (reading a
 * file) and by core/export (writing one).
 *
 * Symbols → code: xᵢ `edges[i]` (µs); wᵢ `width[i]` (µs); cᵢ `centre[i]` (µs).
 */

/**
 * Bin centres and widths from a file's TOF values read as bin edges: GSAS-II's
 * `x[:-1] + diff(x)/2` and `diff(x)`. N values give N − 1 bins; fewer than two
 * values give none.
 */
export function tofBinsFromEdges(edges: readonly number[]): { centre: number[]; width: number[] } {
  const n = Math.max(edges.length - 1, 0);
  const centre = new Array<number>(n);
  const width = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const w = edges[i + 1]! - edges[i]!;
    width[i] = w;
    centre[i] = edges[i]! + w / 2;
  }
  return { centre, width };
}

/**
 * Bin edges that GSAS-II's reading turns back into the given centres: the
 * inverse of {@link tofBinsFromEdges}, for writing a pattern to a file GSAS-II
 * will read. N centres give N + 1 edges, with
 *
 *     e₀ = c₀ − (c₁ − c₀)/2,        e_{i+1} = 2·cᵢ − eᵢ
 *
 * so that (eᵢ + e_{i+1})/2 = cᵢ for every i, exactly up to rounding. The first
 * edge is a choice (half the first spacing below the first centre); every
 * other follows from it. On evenly or geometrically spaced centres the edges
 * rise steadily. Where points are missing in the middle of a pattern they need
 * not: GSAS-II's centres are right all the same, since it only averages
 * neighbours. One centre gives edges one unit apart about it.
 */
export function tofEdgesForCentres(centres: readonly number[]): number[] {
  const n = centres.length;
  if (n === 0) return [];
  const edges = new Array<number>(n + 1);
  edges[0] = n > 1 ? centres[0]! - (centres[1]! - centres[0]!) / 2 : centres[0]! - 0.5;
  for (let i = 0; i < n; i++) edges[i + 1] = 2 * centres[i]! - edges[i]!;
  return edges;
}
