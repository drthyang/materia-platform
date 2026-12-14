/**
 * Finite-Qmax termination for the PDF forward model (PDF_MPDF_ROADMAP P3).
 *
 * An experimental G(r) is the sine transform of S(Q) measured only up to Qmax,
 * so every feature is convolved with the termination kernel
 *
 *   K(x) = sin(Qmax·x) / (π·x)        (an ideal low-pass in Q)
 *
 * — the origin of the ripple between PDF peaks. A model fitted to such data
 * must be band-limited the same way (Farrow 2007; PDFfit2 convention), or the
 * between-peak residual is pure artifact.
 *
 * Implementation: direct discrete convolution with the exact sampled kernel on
 * a UNIFORM grid — by DEFAULT, and the default is load-bearing. Swapping the
 * whole thing to a cyclic FFT was tried; the numbers, so nobody rediscovers
 * them on a 3103-point grid:
 *
 *   speed                                    6.2 ms → 0.5 ms
 *   accuracy vs a Kahan-compensated sum      1.7e-14 → 1.2e-12 absolute
 *
 * A 12× speedup for 70× the error, and the error decides it. FFT convolution's
 * error scales with ‖g‖₁·‖K‖∞ — every point of the array — where the direct
 * sum's scales with Σ|K_j g_j| at the output point; the sinc's long alternating
 * 1/x tail makes the output a small difference of large terms, which is the
 * worst case for the former. That gap is invisible to the physics gates below
 * (1e-13 against tolerances of 1e-3) but not to a FINITE DIFFERENCE, which
 * divides it by a step of ~1e-6. Two consequences, one in production:
 *
 *  - `workflow/pdfAnalyticJacobian.test.ts` loses its oracle: 42 % of the
 *    `mode_1` positionShift column becomes FD artifact points (limit 2 %).
 *  - the mPDF arm has NO analytic gradient, so its LM Jacobian is finite
 *    differences all the way down — this noise would land in real magnetic
 *    refinements, not just in a test.
 *
 * What DOES work is splitting the operator rather than approximating it: see
 * {@link BandLimitMethod}. Linearity lets a caller keep the large term exact
 * and pay the FFT only on a small one, where the same relative error is a
 * proportionally smaller absolute one. Three correctness details the tests pin
 * down:
 *
 *  - **Range extension.** The convolution needs G on both sides of every output
 *    point, so the caller evaluates the model on a grid extended by
 *    {@link terminationMargin} (= 6·(2π/Qmax)) each way and slices back
 *    (`extendGridForTermination`).
 *  - **No wrap-around** (`"fft"` only). The kernel is symmetric, so the main
 *    term becomes a cyclic convolution against K laid out forward at 0…n−1 and
 *    mirrored at N−d. That equals the linear sum only while the two halves do
 *    not collide, i.e. N ≥ 2n − 1.
 *  - **Odd reflection, on every row.** G(r) is an odd function, so the
 *    convolution integral over r′ < 0 contributes the image −G(−r′):
 *
 *      G_t(r) = ∫₀^∞ G(r′)·[K(r − r′) − K(r + r′)] dr′     at every r.
 *
 *    The image term is not confined to low r. K falls only as 1/x, and for a
 *    G with Bragg weight near Qmax the term stays in step with the kernel over
 *    2π/|Qmax − Q_B|, tens of Å. Until THY-130 it was subtracted only on rows
 *    below the margin (1.5 Å at Qmax 25); on the ξ benchmark's B2 toy that
 *    left 1–3 × 10⁻² Å⁻² rms over 1.5–60 Å. On a 0-aligned grid (r_k = k·h —
 *    every PDFgetX3/Mantid grid) r + r′ lands exactly on the kernel lattice
 *    and the term is included; on a non-aligned grid it is still skipped, on
 *    every row, and the curve carries that error.
 *
 * What the sum cannot see is G beyond the array: the caller's grid stops one
 * margin past the window (and starts one margin below a window that begins
 * above it), and the 1/x tail of everything outside is missing from both
 * terms. `workflow/pdfBandLimitExact.test.ts` measures what that leaves.
 *
 * Sanity built into the math: at grid Nyquist (Qmax ≥ π/h) the sampled kernel
 * is exactly δ_k0 and the convolution is the identity — data reduced on the
 * Nyquist grid Δr = π/Qmax carries no resolvable ripple.
 */

import { convolveCyclicFft, nextPowerOfTwo } from "@/core/math/fft";

const TWO_PI = 2 * Math.PI;

/** Ripple margin (Å): how far the model grid must extend beyond the data each
 *  way so edge effects cannot reach the fitted window (roadmap §3.3). */
export function terminationMargin(qmax: number): number {
  return qmax > 0 ? 6 * (TWO_PI / qmax) : 0;
}

/** Whether band-limiting at `qmax` does anything on a grid of step `h`
 *  (false at/above the grid Nyquist π/h, where the kernel is exactly δ). */
export function terminationActive(qmax: number, h: number): boolean {
  return qmax > 0 && h > 0 && qmax < (Math.PI / h) * (1 - 1e-9);
}

/**
 * How the main convolution is summed. `"exact"` is the direct O(n²) sum and the
 * default — see the module header for why the FFT is not.
 *
 * `"fft"` is opt-in for ONE situation, and the condition is not a matter of
 * taste: the operator is linear, so a caller may split g = g_big + g_small,
 * band-limit g_big exactly (once, cached) and g_small by FFT. The FFT's error
 * scales with ‖g_small‖₁, so splitting off a term that is a few per cent of the
 * total scales the error down by that same factor and lands it back in the
 * direct sum's class — while the large term, which is what a finite difference
 * would otherwise amplify, never goes near a transform. `workflow/mpdf` is the
 * caller: nuclear exact and cached, magnetic by FFT.
 *
 * Do NOT reach for it to speed up a whole G(r). That is the case the module
 * header measured and rejected.
 */
export type BandLimitMethod = "exact" | "fft";

/** The grid's place on the lattice of its step: r0 = k0·h when 0-aligned (to 1e-6 of a step). */
function latticeOf(r0: number, h: number): { k0: number; aligned: boolean } {
  const k0Real = r0 / h;
  const k0 = Math.round(k0Real);
  return { k0, aligned: Math.abs(k0Real - k0) < 1e-6 };
}

/** The last sampled kernels, newest first: a fit convolves every curve and column with the same one. */
const KERNELS_KEPT = 2;
const keptKernels: { readonly key: string; readonly kernel: Float64Array }[] = [];

/**
 * The sampled kernel h·K(d·h), d = 0 … length − 1 (K(0) = Qmax/π). The same
 * expression for every caller, so a kept kernel is the one a caller would
 * sample itself, bit for bit.
 */
function sampledKernel(length: number, h: number, qmax: number): Float64Array {
  const key = `${length}|${h}|${qmax}`;
  const at = keptKernels.findIndex((k) => k.key === key);
  if (at >= 0) {
    const [hit] = keptKernels.splice(at, 1);
    keptKernels.unshift(hit!);
    return hit!.kernel;
  }
  const kernel = new Float64Array(length);
  if (length > 0) kernel[0] = (h * qmax) / Math.PI;
  for (let d = 1; d < length; d++) {
    const x = d * h;
    kernel[d] = Math.sin(qmax * x) / (Math.PI * x) * h;
  }
  keptKernels.unshift({ key, kernel });
  keptKernels.length = Math.min(keptKernels.length, KERNELS_KEPT);
  return kernel;
}

/**
 * Rows [iStart, iEnd) of the main term Σ_j K[|i−j|]·g[j], into `out` from
 * `out[0]`. Each row runs j = 0 … n−1 in order, as two loops (j < i, j ≥ i)
 * in place of one with |i − j|: the same products added in the same order.
 */
function directRows(g: ArrayLike<number>, kernel: Float64Array, iStart: number, iEnd: number, out: Float64Array): void {
  const n = g.length;
  for (let i = iStart; i < iEnd; i++) {
    let acc = 0;
    for (let j = 0; j < i; j++) acc += kernel[i - j]! * g[j]!;
    for (let j = i; j < n; j++) acc += kernel[j - i]! * g[j]!;
    out[i - iStart] = acc;
  }
}

/**
 * The odd reflection G(−r) = −G(r): the image term Σ_j K[i + j + 2k0]·g[j],
 * subtracted from rows [iStart, iEnd) of `out` (row i at `out[i − iStart]`).
 * Every row takes it (THY-130), so it costs as many terms as the main sum.
 */
function subtractReflection(g: ArrayLike<number>, kernel: Float64Array, k0: number, iStart: number, iEnd: number, out: Float64Array): void {
  const n = g.length;
  const iMax = Math.min(n, iEnd);
  for (let i = iStart; i < iMax; i++) {
    let acc = 0;
    for (let j = 0; j < n; j++) {
      acc += kernel[i + j + 2 * k0]! * g[j]!;
    }
    out[i - iStart] = out[i - iStart]! - acc;
  }
}

/**
 * Band-limit `g` (samples of G on the uniform grid r_k = r0 + k·h, r0 > 0) to
 * Q ≤ qmax by convolution with the sampled termination kernel. Returns a new
 * array of the same length. Interior points (≥ margin from either end) are
 * exact up to the kernel's 1/x tail beyond the array; the caller supplies the
 * extension (see `extendGridForTermination`) so its fitted window is interior.
 *
 *   G_t(r_i) = Σ_j h·K(r_i − r_j)·G(r_j) − Σ_j h·K(r_i + r_j)·G(r_j),   K(x) = sin(Qmax·x)/(π·x)
 *
 * (the second sum is the odd reflection: on every output point, on a
 * 0-aligned grid only).
 * Symbols → code: G `g` (Å⁻²); r_i = r0 + i·h, r0 `r0`, h `h` (Å); Qmax
 * `qmax` (Å⁻¹); h·K(d·h) `kernel[d]` (dimensionless), with K(0) = Qmax/π.
 * Reference: the termination of the sine transform at Qmax (Farrow et al.,
 * J. Phys.: Condens. Matter 19 (2007) 335219; PDFfit2's convention).
 */
export function bandLimit(
  g: ArrayLike<number>,
  r0: number,
  h: number,
  qmax: number,
  method: BandLimitMethod = "exact",
): Float64Array {
  const n = g.length;
  const out = new Float64Array(n);
  if (n === 0 || !terminationActive(qmax, h)) {
    for (let i = 0; i < n; i++) out[i] = g[i]!;
    return out;
  }

  // r0 in units of h: needed for the odd-reflection lattice r_i + r_j = (2k0+i+j)h.
  const { k0, aligned } = latticeOf(r0, h);

  // Sampled kernel h·K(d·h) for lattice offsets d = 0 … (2n + 2k0): the direct
  // term needs |i−j| ≤ n−1; the reflection term needs i+j+2k0 ≤ 2(n−1)+2k0.
  const kernel = sampledKernel(aligned ? 2 * n + 2 * k0 : n, h, qmax);

  // Main term Σ_j K[|i−j|]·g[j].
  const nFft = nextPowerOfTwo(2 * n - 1);
  if (method === "fft" && n * n > 5 * nFft * Math.log2(nFft)) {
    const gPad = new Float64Array(nFft);
    for (let i = 0; i < n; i++) gPad[i] = g[i]!;
    // K as a cyclic kernel: forward half at 0…n−1, mirrored half at N−d. The
    // two cannot collide because N ≥ 2n − 1, which is what keeps the cyclic
    // transform equal to the linear sum above.
    const kPad = new Float64Array(nFft);
    kPad[0] = kernel[0]!;
    for (let d = 1; d < n; d++) {
      kPad[d] = kernel[d]!;
      kPad[nFft - d] = kernel[d]!;
    }
    const conv = convolveCyclicFft(gPad, kPad);
    for (let i = 0; i < n; i++) out[i] = conv[i]!;
  } else {
    directRows(g, kernel, 0, n, out);
  }

  if (aligned) subtractReflection(g, kernel, k0, 0, n, out);
  return out;
}

/**
 * Rows [offset, offset + length) of {@link bandLimit}'s exact sum, and no
 * others: `bandLimit(g, r0, h, qmax).subarray(offset, offset + length)`, bit
 * for bit, without the rows outside the window. `g` is still the whole curve
 * (every row sums over all of it).
 *
 * A fit keeps only its data window of the terminated curve, so the two
 * margins' rows need not be summed (workflow/pdf); and the rows are
 * independent of one another, so a pool may share one curve's rows among its
 * workers and join them (workers/computeClient, `bandLimitBatch`).
 */
export function bandLimitWindow(
  g: ArrayLike<number>,
  r0: number,
  h: number,
  qmax: number,
  offset: number,
  length: number,
): Float64Array {
  const n = g.length;
  if (!Number.isInteger(offset) || !Number.isInteger(length) || offset < 0 || length < 0 || offset + length > n) {
    throw new RangeError(`bandLimitWindow: rows ${offset}…${offset + length} are not within the curve's ${n}`);
  }
  const out = new Float64Array(length);
  if (length === 0) return out;
  if (!terminationActive(qmax, h)) {
    for (let i = 0; i < length; i++) out[i] = g[offset + i]!;
    return out;
  }
  const { k0, aligned } = latticeOf(r0, h);
  const kernel = sampledKernel(aligned ? 2 * n + 2 * k0 : n, h, qmax);
  directRows(g, kernel, offset, offset + length, out);
  if (aligned) subtractReflection(g, kernel, k0, offset, offset + length, out);
  return out;
}

/**
 * Build the extended uniform model grid for a terminated calculation: the data
 * grid r_k = r0 + k·h stretched by the termination margin on both sides —
 * downward never past the first positive grid point (and never past r = 0,
 * where G vanishes by oddness). `offset` slices the model result back onto the
 * data grid: `terminated.subarray(offset, offset + nData)`.
 */
export function extendGridForTermination(
  r0: number,
  h: number,
  nData: number,
  qmax: number,
): { rExt: Float64Array; offset: number } {
  const margin = terminationMargin(qmax);
  const stepsDown = Math.min(
    Math.ceil(margin / h),
    Math.max(0, Math.floor((r0 - 0.5 * h) / h)), // keep the lowest point ≥ h/2 (> 0)
  );
  const stepsUp = Math.ceil(margin / h);
  const nExt = stepsDown + nData + stepsUp;
  const rExt = new Float64Array(nExt);
  const rStart = r0 - stepsDown * h;
  for (let k = 0; k < nExt; k++) rExt[k] = rStart + k * h;
  return { rExt, offset: stepsDown };
}

/** Uniform grid step of ascending `r` values, or null when the spacing varies
 *  by more than 0.1 % (termination then does not apply — log-spaced or merged
 *  grids are not band-limitable by a lattice kernel). */
export function uniformStep(r: readonly number[] | ArrayLike<number>): number | null {
  const n = r.length;
  if (n < 2) return null;
  const h = (r[n - 1]! - r[0]!) / (n - 1);
  if (!(h > 0)) return null;
  for (let i = 1; i < n; i++) {
    if (Math.abs(r[i]! - r[i - 1]! - h) > 1e-3 * h) return null;
  }
  return h;
}
