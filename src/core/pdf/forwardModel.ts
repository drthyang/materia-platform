/**
 * PDFfit2-style real-space forward model: a structure → calculated reduced PDF
 * `G_calc(r)` (PDF_MPDF_ROADMAP §4, phase P1).
 *
 * Master form (Farrow 2007 Eq. 4; Proffen & Billinge 1999):
 *
 *   G(r) = (1/N) Σ_i Σ_{j≠i} (b_i b_j / ⟨b⟩²) · (1/r_ij) · 𝒩(r; r_ij, σ_ij)
 *          − 4π r ρ₀
 *
 * with 𝒩 a unit-area Gaussian, the sum over one cell's atoms i and all periodic
 * images j within r_max. Per-peak width couples the ADP projection to correlated
 * motion and Q-resolution broadening (PDFgui guide §5.4):
 *
 *   σ_ij = σ′_ij · sqrt(1 − δ1/r_ij − δ2/r_ij² + Qbroad²·r_ij²)    (σ′² from ADP)
 *
 * and near-neighbour sharpening σ_ij ← sratio·σ_ij for r_ij < rcut. The whole PDF
 * is damped by the Q-resolution envelope exp(−(r·Qdamp)²/2) and scaled by `scale`.
 *
 * Not applied in this file: the finite-Qmax termination. `computeGofR` gives
 * the unterminated curve (peak positions, widths and relative heights, no
 * between-peak ripple); a fit band-limits it afterwards with
 * `pdf/termination.ts`, called from `workflow/pdf.ts` and `workflow/mpdf.ts`.
 * `delta1`/`delta2` and `sratio`/`rcut` are two mutually-exclusive
 * correlated-motion models — do not use both.
 */

import type { UnitCell } from "@/core/crystal/types";
import type { ExpandedAtom } from "@/core/diffraction/structureFactor";
import type { PdfScatteringType } from "@/core/diffraction/types";
import { compositionWeights, groupedWeights, numberDensity, pairWeight } from "@/core/totalscattering/weights";
import { asPairSource, cartesianAdpTensor, streamPairs, type ColocatedGroups, type PairsInput } from "@/core/pdf/pairEnumerator";

export interface PdfModelParams {
  readonly scatteringType: PdfScatteringType;
  /** Overall PDF scale (dscale · pscale). */
  readonly scale: number;
  /** Q-resolution damping Qdamp (Å⁻¹); 0 disables the envelope. */
  readonly qdamp: number;
  /** r-dependent peak broadening Qbroad (Å⁻¹); 0 disables. */
  readonly qbroad: number;
  /** 1/r correlated-motion sharpening δ1 (Å). */
  readonly delta1: number;
  /** 1/r² correlated-motion sharpening δ2 (Å²). */
  readonly delta2: number;
  /** Near-neighbour sharpening ratio (≤1); applied for r < rcut. Default 1. */
  readonly sratio?: number;
  /** Cutoff radius (Å) for the sratio sharpening. Default 0 (disabled). */
  readonly rcut?: number;
  /**
   * Spherical-particle diameter (Å) for the PDFfit2 nanoparticle envelope:
   * G(r) is multiplied by the sphere characteristic function
   * f(x) = 1 − 3x/2 + x³/2 (x = r/d, 0 for r ≥ d). 0/absent disables (bulk).
   */
  readonly spdiameter?: number;
}

/** Sphere characteristic function γ₀(r/d) — the small-angle envelope of a
 *  spherical particle of diameter d (Guinier; PDFfit2 `spdiameter`):
 *    γ₀(x) = 1 − (3/2)·x + (1/2)·x³ for x = r/d < 1, else 0
 *  Symbols → code: r `r`, d `diameter` (Å); x `x`. Dimensionless; 1 when d ≤ 0.
 *  Also in: workflow/pdfTwoPhaseXi.ts `crossover` (the sphere form, the same
 *  arithmetic on u = r/d). */
export function sphereEnvelope(r: number, diameter: number): number {
  if (!(diameter > 0)) return 1;
  const x = r / diameter;
  if (x >= 1) return 0;
  return 1 - 1.5 * x + 0.5 * x * x * x;
}

const GAUSS_WINDOW = 5; // accumulate each Gaussian over ±5σ
const SIGMA_FLOOR = 1e-4; // Å, guards against a zero-width peak

/** A contiguous range [k0, k1) of model-grid indices. */
export interface GridBlock {
  readonly k0: number;
  readonly k1: number;
}

/**
 * The least distance (Å) beyond the last grid point that pairs are enumerated
 * to, so peak tails from just outside the window still land on the grid. It is
 * enough while every pair's ±5σ window is at most this wide; {@link pairReach}
 * gives the distance a model needs, which is this or more.
 */
export const PAIR_REACH_MARGIN = 1.0;

/**
 * An upper bound (Å²) of the largest displacement tensor among `atoms`, as its
 * spectral norm ‖U‖: the smaller of the Frobenius norm and the largest
 * Gershgorin row sum of the Cartesian tensor (exact for an isotropic U). A
 * pair's msd = n̂ᵀ(U_i + U_j)n̂ is then at most twice this.
 */
export function largestAdpNorm(cell: UnitCell, atoms: readonly ExpandedAtom[]): number {
  let uMax = 0;
  for (const a of atoms) {
    const U = cartesianAdpTensor(cell, a.adp);
    let frobenius = 0;
    let gershgorin = 0;
    for (let r = 0; r < 3; r++) {
      let row = 0;
      for (let c = 0; c < 3; c++) {
        frobenius += U[r]![c]! * U[r]![c]!;
        row += Math.abs(U[r]![c]!);
      }
      gershgorin = Math.max(gershgorin, row);
    }
    // Both bound the spectral norm; the rounding of either is far inside the slack its callers add.
    uMax = Math.max(uMax, Math.min(Math.sqrt(frobenius), gershgorin) * (1 + 1e-12));
  }
  return uMax;
}

/**
 * How far (Å) beyond the last grid point `rMaxGrid` the pairs of this model
 * must be enumerated: every pair whose ±5σ window reaches the grid has
 * r_ij ≤ rMaxGrid + this. A caller precomputing a pair list for
 * {@link computeGofR} enumerates to `rGrid[last] + pairReach(...)` (or
 * further: a pair that reaches no grid point adds nothing).
 *
 * A pair beyond the grid contributes where r_ij − 5σ_ij ≤ rMaxGrid. With the
 * width bounded for r ≥ rMaxGrid by
 *
 *   σ²(r) ≤ M·(B + Qbroad²·r²),   M = 2·max‖U‖,   B = 1 + |δ1|/rMaxGrid + |δ2|/rMaxGrid²
 *
 * (times sratio where rcut lies beyond the grid), r − 5σ(r) increases with r
 * as long as 5·√M·Qbroad < 1, and the reach R solves R = 5·σ(rMaxGrid + R):
 *
 *   rMaxGrid + R = [rMaxGrid + K·√(Q·rMaxGrid² + P·(1 − K²Q))] / (1 − K²Q),
 *   K = 5 (× sratio),   P = M·B,   Q = M·Qbroad²
 *
 * Never less than {@link PAIR_REACH_MARGIN}: a model whose windows stay inside
 * that margin gets the list it always got. Never more than the grid's own
 * length beyond it (`rMaxGrid`, so the list ends by 2·rMaxGrid): a trial step
 * to an absurd width (5σ comparable to r itself) is not followed further.
 *
 * The fixed 1 Å margin was too short once 5σ at the grid's end passed 1 Å —
 * large ADPs, or Qbroad at large r (σ grows as Qbroad·r): the pairs beyond it
 * were missing while −4πρ₀r was still subtracted, and G fell at the grid's
 * end (fcc Ni at 80 Å, B = 1.5 Å², Qbroad = 0.04 Å⁻¹: −6.5 for +0.47 Å⁻²).
 * Symbols → code: M `msd`, B `base`, K `K`, P `P`, Q `Q`, K²Q `slope2`
 * (the square of d(5σ)/dr at large r), rMaxGrid + R `x`.
 */
export function pairReach(cell: UnitCell, atoms: readonly ExpandedAtom[], params: PdfModelParams, rMaxGrid: number): number {
  const cap = Math.max(PAIR_REACH_MARGIN, rMaxGrid);
  const msd = 2 * largestAdpNorm(cell, atoms);
  const rLow = Math.max(rMaxGrid, 0.5);
  const base = 1 + Math.abs(params.delta1) / rLow + Math.abs(params.delta2) / (rLow * rLow);
  const widen = (params.rcut ?? 0) > rLow ? Math.max(1, Math.abs(params.sratio ?? 1)) : 1;
  const K = GAUSS_WINDOW * widen;
  const P = msd * base;
  const Q = msd * params.qbroad * params.qbroad;
  const slope2 = K * K * Q;
  if (!(slope2 < 1)) return cap; // the window outruns r (or a value is not a number)
  const e = Math.max(rMaxGrid, 0);
  const x = (e + K * Math.sqrt(Q * e * e + P * (1 - slope2))) / (1 - slope2);
  const reach = Math.max(x - e, K * SIGMA_FLOOR) * (1 + 1e-9) + 1e-9;
  if (!Number.isFinite(reach)) return cap;
  return Math.min(Math.max(PAIR_REACH_MARGIN, reach), cap);
}

/**
 * The reach to build a pair list with when it will be reused while the widths
 * move (a refinement's cache): the reach needed now, with a quarter more so a
 * slowly growing Qbroad or ADP does not rebuild the list at every step.
 * Exactly {@link PAIR_REACH_MARGIN} while no more is needed, so the list is
 * then the one it always was.
 */
export function pairReachToBuild(need: number): number {
  return need <= PAIR_REACH_MARGIN ? PAIR_REACH_MARGIN : 1.25 * need;
}

/**
 * Compute `G_calc(r)` on the ascending, uniformly-spaced grid `rGrid`.
 * `atoms` is one unit cell (e.g. from `expandStructureAtoms`).
 *
 * `pairs` optionally supplies a precomputed pair list (from `enumeratePairs`
 * over the SAME cell/atoms, reaching at least `rGrid[last] + pairReach(...)`,
 * {@link pairReach}) so a caller
 * evaluating many envelope-only parameter sets (scale, Qdamp, δ1/δ2 — the bulk
 * of a Jacobian) can skip the periodic-image enumeration. Passing the pairs a
 * fresh enumeration would produce is bit-identical to omitting them.
 *
 * `groups` (pairEnumerator `colocatedGroups`) sums each mixed site's species
 * onto one representative: `pairs` must then be enumerated over the
 * representatives with the same groups. The sum is the same up to rounding.
 *
 * `pairs` may be the object list or any pair source in the same order (a
 * compact list, a stream): the values and their order are the same, so is G.
 * Without `pairs` they are generated chunk by chunk and never stored.
 *
 * `block` computes grid points [k0, k1) only, and leaves the others 0: each
 * point receives the same terms in the same order as in the whole curve, so
 * the block is bit-identical to that part of it. `pairs` must then hold every
 * pair whose ±5σ window reaches the block (workflow/pdf `shardShell`).
 *
 * The equation (module header), as the code forms it:
 *
 *   G(r) = scale · E(r) · { (1/(N⟨b⟩²)) Σ_pairs w_ij · 𝒩(r; r_ij, σ_ij)/r_ij − 4π r ρ₀ }
 *   σ_ij² = msd_ij · (1 − δ1/r_ij − δ2/r_ij² + Qbroad²·r_ij²),   E(r) = γ₀(r/d)·exp(−(r·Qdamp)²/2)
 *
 * Symbols → code: N `weights.nEff` (atoms per cell, occupancies summed);
 * |⟨b⟩|² `weights.bAvgAbs2` (fm² for neutrons; Z² for X-rays); 1/(N⟨b⟩²)
 * `norm`; w_ij = Re(o_i b_i · o_j b_j*) `pairWeight(...)`; r_ij `r` (Å);
 * msd_ij `msd` = n̂ᵀ(U_i + U_j)n̂ (Å², pairEnumerator.ts); σ_ij `sigma` (Å;
 * × `sratio` below `rcut`, floored at 10⁻⁴ Å); the Gaussian's height
 * `peak`, summed over ±5σ; ρ₀ `rho0` (Å⁻³); δ1 `d1` (Å), δ2 `d2` (Å²),
 * Qbroad² `qb2` (Å⁻²); Qdamp `params.qdamp` (Å⁻¹); γ₀ {@link sphereEnvelope},
 * d `spd` (Å). G in Å⁻².
 * References: Farrow et al., J. Phys.: Condens. Matter 19 (2007) 335219
 * (PDFfit2 and PDFgui); Proffen & Billinge, J. Appl. Cryst. 32 (1999) 572.
 * The pair loop is a hot loop.
 * Also in: pdf/partials.ts `computePartialsGofR` and pdf/gradients.ts (each
 * repeats the pair term in the same order; tests pin them bit-identical).
 */
export function computeGofR(
  cell: UnitCell,
  atoms: readonly ExpandedAtom[],
  rGrid: ArrayLike<number>,
  params: PdfModelParams,
  pairs?: PairsInput,
  groups?: ColocatedGroups | null,
  block?: GridBlock,
): Float64Array {
  // No grid or no atoms: zeros, whatever the scale (never scale·0, which is −0 for a negative scale).
  if (rGrid.length === 0 || atoms.length === 0) return new Float64Array(rGrid.length);
  return scaleGofR(computeUnscaledGofR(cell, atoms, rGrid, params, pairs, groups, block), params.scale, block);
}

/**
 * {@link computeGofR} without its last factor: the curve before `scale`
 * multiplies it, G(r)/scale = E(r)·{pair sum − 4π r ρ₀}. `params.scale` is not
 * read. A caller that keeps this curve gets G at any scale from
 * {@link scaleGofR} with no pair sum (workflow/pdf: the `pdfScale` column of a
 * Jacobian).
 *
 * The Q-resolution envelope exp(−(r·Qdamp)²/2) (Qdamp `params.qdamp`, Å⁻¹;
 * r `r`, Å) is formed in its last loop.
 * Also in: pdf/partials.ts `computePartialsGofR`; pdf/gradients.ts
 * `computeGofRWithColumns` (twice); magnetic/mpdf.ts `computeNormalizedMpdf`;
 * workflow/pdfCorrelationLength.ts `qdampEnvelope`; workflow/pdfTwoPhaseJoint.ts
 * `buildJointTwoPhaseProblem` (`densityShift`).
 */
export function computeUnscaledGofR(
  cell: UnitCell,
  atoms: readonly ExpandedAtom[],
  rGrid: ArrayLike<number>,
  params: PdfModelParams,
  pairs?: PairsInput,
  groups?: ColocatedGroups | null,
  block?: GridBlock,
): Float64Array {
  const n = rGrid.length;
  const g = new Float64Array(n);
  if (n === 0 || atoms.length === 0) return g;

  const r0 = rGrid[0]!;
  const step = n > 1 ? rGrid[1]! - rGrid[0]! : 1;
  const rMaxGrid = rGrid[n - 1]!;

  const cellWeights = compositionWeights(atoms, params.scatteringType);
  const weights = groups ? groupedWeights(cellWeights, groups.rep) : cellWeights;
  const rho0 = numberDensity(weights.nEff, cell);
  const norm = 1 / (weights.bAvgAbs2 * weights.nEff);

  const sratio = params.sratio ?? 1;
  const rcut = params.rcut ?? 0;
  // Hoisted invariants (same operations in the same order — bit-identical).
  const d1 = params.delta1;
  const d2 = params.delta2;
  const qb2 = params.qbroad * params.qbroad;

  // Enumerate beyond the grid as far as a peak's ±5σ window reaches back onto it.
  const source = pairs ? asPairSource(pairs) : streamPairs(cell, atoms, rMaxGrid + pairReach(cell, atoms, params, rMaxGrid), groups);
  const kFirst = block ? Math.max(0, block.k0) : 0;
  const kLast = block ? Math.min(n, block.k1) - 1 : n - 1;

  const INV_SQRT_2PI = 1 / Math.sqrt(2 * Math.PI);
  source.forEachChunk((c) => {
    for (let p = 0; p < c.length; p++) {
      const r = c.r[p]!;
      const msd = c.msd[p]!;
      let sig2 = msd * (1 - d1 / r - d2 / (r * r) + qb2 * r * r);
      if (!(sig2 > 0)) sig2 = msd > 0 ? msd : SIGMA_FLOOR * SIGMA_FLOOR;
      let sigma = Math.sqrt(sig2);
      if (rcut > 0 && r < rcut) sigma *= sratio;
      if (sigma < SIGMA_FLOOR) sigma = SIGMA_FLOOR;

      const amp = pairWeight(weights, c.i[p]!, c.j[p]!) * norm / r;
      const invTwoSig2 = 1 / (2 * sigma * sigma);
      const peak = amp * INV_SQRT_2PI / sigma;

      const lo = Math.max(kFirst, Math.ceil((r - GAUSS_WINDOW * sigma - r0) / step));
      const hi = Math.min(kLast, Math.floor((r + GAUSS_WINDOW * sigma - r0) / step));
      for (let k = lo; k <= hi; k++) {
        const dr = r0 + k * step - r;
        g[k] = g[k]! + peak * Math.exp(-dr * dr * invTwoSig2);
      }
    }
  });

  // Average-density baseline, particle/Q-resolution envelopes (the overall scale is scaleGofR's).
  const fourPiRho0 = 4 * Math.PI * rho0;
  const spd = params.spdiameter ?? 0;
  for (let k = kFirst; k <= kLast; k++) {
    const r = rGrid[k]!;
    let val = g[k]! - fourPiRho0 * r;
    if (spd > 0) val *= sphereEnvelope(r, spd);
    if (params.qdamp > 0) val *= Math.exp(-0.5 * (r * params.qdamp) * (r * params.qdamp));
    g[k] = val;
  }
  return g;
}

/**
 * G(r) = scale · (the unscaled curve of {@link computeUnscaledGofR}), on
 * `block` or the whole grid; the other points stay 0. Each point is the one
 * product `scale * unscaled[k]` that `computeGofR` forms, on the same two
 * float64 values: the same bits.
 */
export function scaleGofR(unscaled: Float64Array, scale: number, block?: GridBlock): Float64Array {
  const n = unscaled.length;
  const out = new Float64Array(n);
  const kFirst = block ? Math.max(0, block.k0) : 0;
  const kLast = block ? Math.min(n, block.k1) - 1 : n - 1;
  for (let k = kFirst; k <= kLast; k++) out[k] = scale * unscaled[k]!;
  return out;
}

/** Build a uniform r-grid [rMin, rMax] with step Δr (inclusive of rMax). */
export function makeRGrid(rMin: number, rMax: number, rStep: number): Float64Array {
  const n = Math.max(0, Math.round((rMax - rMin) / rStep) + 1);
  const grid = new Float64Array(n);
  for (let k = 0; k < n; k++) grid[k] = rMin + k * rStep;
  return grid;
}
