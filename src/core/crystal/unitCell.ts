/**
 * Unit-cell geometry: metric tensors, volume, d-spacings, and the
 * fractional↔Cartesian transform. All derived from the six cell parameters on
 * demand (never stored), so they cannot drift out of sync.
 *
 * Reciprocal convention is crystallographic (no 2π): a*·a = 1, and
 * |Q| = 2π/d is applied explicitly where needed.
 */

import type { Mat3, Vec3 } from "@/core/math/types";
import type { UnitCell } from "@/core/crystal/types";
import { determinant, inverse, mulVec } from "@/core/math/mat3";

const DEG = Math.PI / 180;


/**
 * Direct metric tensor G (Å²): G_ij = a_i·a_j,
 *   G = [[a², ab·cosγ, ac·cosβ], [ab·cosγ, b², bc·cosα], [ac·cosβ, bc·cosα, c²]]
 * Symbols → code: a, b, c `cell.a`, `cell.b`, `cell.c` (Å); α, β, γ
 * `cell.alpha`, `cell.beta`, `cell.gamma` (degrees); cosα `ca`, cosβ `cb`,
 * cosγ `cg`. Reference: International Tables for Crystallography Vol. B,
 * ch. 1.1 (reciprocal space in crystallography).
 */
export function metricTensor(cell: UnitCell): Mat3 {
  const { a, b, c } = cell;
  const ca = Math.cos(cell.alpha * DEG);
  const cb = Math.cos(cell.beta * DEG);
  const cg = Math.cos(cell.gamma * DEG);
  return [
    [a * a, a * b * cg, a * c * cb],
    [a * b * cg, b * b, b * c * ca],
    [a * c * cb, b * c * ca, c * c],
  ];
}

/** Reciprocal metric tensor G* = G⁻¹ (Å⁻²). */
export function reciprocalMetricTensor(cell: UnitCell): Mat3 {
  return inverse(metricTensor(cell));
}

/**
 * How far each fractional coordinate can change over `distance` (Å):
 * |a*_k|·distance along axis k. Two points within `distance` of each other
 * differ by at most this much in coordinate k, since x_k = a*_k·r (the
 * neighbour searches size their lattice-image windows by it).
 */
export function fractionalReach(cell: UnitCell, distance: number): [number, number, number] {
  const g = reciprocalMetricTensor(cell);
  return [0, 1, 2].map((k) => Math.sqrt(Math.max(g[k]![k]!, 0)) * distance) as [number, number, number];
}

/**
 * Whether two fractional positions, up to whole lattice translations, are at
 * most `distance` (Å) apart. Every translation that can bring them that close
 * is tried (`fractionalReach`): in an oblique cell the nearest image need not
 * be the one with each coordinate rounded. The 1e-9 Å is for rounding, so
 * `distance` itself counts. False in what is no cell: one without a volume, or
 * with lattice planes closer than distance/50, where the search would not end.
 */
export function withinDistance(cell: UnitCell, a: Vec3, b: Vec3, distance: number): boolean {
  const limit = distance + 1e-9;
  const g = metricTensor(cell);
  if (!(determinant(g) > 1e-300)) return false;
  const reaches = fractionalReach(cell, limit);
  if (!reaches.every((reach) => reach <= 50)) return false;
  const [us, vs, ws] = reaches.map((reach, k) => {
    const whole = b[k]! - a[k]!;
    const d = whole - Math.round(whole);
    const images: number[] = [];
    for (let n = Math.ceil(-d - reach); n <= -d + reach; n++) images.push(d + n);
    return images;
  }) as [number[], number[], number[]];
  return us.some((u) => vs.some((v) => ws.some((w) => {
    const gd = mulVec(g, [u, v, w]);
    return u * gd[0] + v * gd[1] + w * gd[2] <= limit * limit;
  })));
}

/**
 * GSAS-II-style reciprocal tensor coefficients A such that
 * 1/d² = A11·h² + A22·k² + A33·l² + A12·h·k + A13·h·l + A23·k·l.
 * Note A12 = 2·G*12 etc. (the off-diagonal factor of 2 is folded in).
 */
export interface ReciprocalTensorA {
  readonly a11: number;
  readonly a22: number;
  readonly a33: number;
  readonly a12: number;
  readonly a13: number;
  readonly a23: number;
}

export function reciprocalTensorA(cell: UnitCell): ReciprocalTensorA {
  const g = reciprocalMetricTensor(cell);
  return {
    a11: g[0][0],
    a22: g[1][1],
    a33: g[2][2],
    a12: 2 * g[0][1],
    a13: 2 * g[0][2],
    a23: 2 * g[1][2],
  };
}

/**
 * Cell volume (Å³):
 *   V = a·b·c·√(1 − cos²α − cos²β − cos²γ + 2·cosα·cosβ·cosγ)
 * Symbols → code: cosα `ca`, cosβ `cb`, cosγ `cg`; the radicand `factor`
 * (floored at 0). Lengths in Å, angles in degrees.
 */
export function cellVolume(cell: UnitCell): number {
  const ca = Math.cos(cell.alpha * DEG);
  const cb = Math.cos(cell.beta * DEG);
  const cg = Math.cos(cell.gamma * DEG);
  const factor = 1 - ca * ca - cb * cb - cg * cg + 2 * ca * cb * cg;
  return cell.a * cell.b * cell.c * Math.sqrt(Math.max(factor, 0));
}

/**
 * 1/d² for a reflection (Å⁻²):
 *   1/d² = hᵀ·G*·h = A11·h² + A22·k² + A33·l² + A12·hk + A13·hl + A23·kl
 * Symbols → code: A_ij `A.a11` … `A.a23` from {@link reciprocalTensorA}
 * (Å⁻²; the off-diagonal ones hold 2·G*_ij); h, k, l the Miller indices.
 * Also in: magnetic/structureFactor.ts (the same sum, inline in the
 * per-reflection closure of `magneticStructureFactorEvaluator`).
 */
export function inverseDSquared(cell: UnitCell, h: number, k: number, l: number): number {
  const A = reciprocalTensorA(cell);
  return (
    A.a11 * h * h +
    A.a22 * k * k +
    A.a33 * l * l +
    A.a12 * h * k +
    A.a13 * h * l +
    A.a23 * k * l
  );
}

/** d-spacing for a reflection (Å): d = 1/√(hᵀ·G*·h). Returns Infinity for (000). */
export function dSpacing(cell: UnitCell, h: number, k: number, l: number): number {
  const inv = inverseDSquared(cell, h, k, l);
  if (inv <= 0) return Infinity;
  return 1 / Math.sqrt(inv);
}

/** |Q| = 2π/d (Å⁻¹). */
export function qMagnitude(cell: UnitCell, h: number, k: number, l: number): number {
  const d = dSpacing(cell, h, k, l);
  return d === Infinity ? 0 : (2 * Math.PI) / d;
}

/**
 * Orthogonalization matrix M mapping fractional → Cartesian coordinates
 * (Å), using the standard convention: a along x, b in the xy-plane, c
 * completing a right-handed frame. Cartesian = M · fractional.
 */
export function orthogonalizationMatrix(cell: UnitCell): Mat3 {
  const { a, b, c } = cell;
  const ca = Math.cos(cell.alpha * DEG);
  const cb = Math.cos(cell.beta * DEG);
  const cg = Math.cos(cell.gamma * DEG);
  const sg = Math.sin(cell.gamma * DEG);
  const v = cellVolume(cell);
  const cz = v / (a * b * sg); // = c · sqrt(...) / sg
  return [
    [a, b * cg, c * cb],
    [0, b * sg, (c * (ca - cb * cg)) / sg],
    [0, 0, cz],
  ];
}

export function fractionalToCartesian(cell: UnitCell, frac: Vec3): Vec3 {
  return mulVec(orthogonalizationMatrix(cell), frac);
}

/**
 * Bragg angle θ (radians) for a given d and wavelength; NaN if beyond range.
 *   λ = 2d·sinθ   ⇒   θ = asin(λ/2d)
 * Symbols → code: d `d` (Å); λ `wavelength` (Å); sinθ `s` (here `s` is sinθ,
 * not sinθ/λ). Returns θ in RADIANS, not 2θ and not degrees.
 */
export function braggTheta(d: number, wavelength: number): number {
  const s = wavelength / (2 * d);
  if (s > 1) return NaN;
  return Math.asin(s);
}

/** The cell's direct (a, b, c; Å) and reciprocal (a*, b*, c*; Å⁻¹) axis lengths, worked out once per cell object. */
const axisLengthsByCell = new WeakMap<UnitCell, { readonly direct: Vec3; readonly reciprocal: Vec3 }>();
function axisLengths(cell: UnitCell): { readonly direct: Vec3; readonly reciprocal: Vec3 } {
  let lengths = axisLengthsByCell.get(cell);
  if (!lengths) {
    const gs = reciprocalMetricTensor(cell);
    lengths = { direct: [cell.a, cell.b, cell.c], reciprocal: [Math.sqrt(gs[0][0]), Math.sqrt(gs[1][1]), Math.sqrt(gs[2][2])] };
    axisLengthsByCell.set(cell, lengths);
  }
  return lengths;
}

/**
 * A space-group rotation R (fractional: x′ = R·x) as it acts on components
 * taken along NORMALIZED axes, where the axis lengths do not cancel:
 *
 *  - "direct": a vector's components along â, b̂, ĉ (a moment in crystal-axis
 *    μ_B). Its fractional components are m_i/a_i, so
 *      m′_i = Σ_j R_ij·(a_i/a_j)·m_j.
 *  - "reciprocal": a contravariant tensor's components on the normalized
 *    reciprocal axes (the CIF U^ij, with β^ij ∝ U^ij·a*_i·a*_j), so
 *      U′ = R̃·U·R̃ᵀ,  R̃_ij = R_ij·(a*_j/a*_i).
 *
 * In every conventional setting an operation mixes only axes of equal length
 * (R_ij ≠ 0 ⇒ a_i = a_j, a*_i = a*_j), every factor is 1, and R ITSELF is
 * returned — the same object, so the caller's arithmetic is unchanged. The
 * factors matter in a setting whose symmetry mixes axes of unequal length: a
 * primitive cell of a body-centred tetragonal or orthorhombic lattice, read
 * from a CIF with its own symmetry operations. There the plain R sent a
 * spherical U to an ellipsoid on each image.
 * Symbols → code: a, b, c `direct`; a*, b*, c* `reciprocal`; the factor
 * `ratio` (taken as 1 within 10⁻⁹, the lengths' round-off).
 */
export function rotationOnUnitAxes(
  cell: UnitCell,
  r: readonly (readonly number[])[],
  axes: "direct" | "reciprocal",
): readonly (readonly number[])[] {
  const { direct, reciprocal } = axisLengths(cell);
  let scaled: number[][] | null = null;
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      if (i === j || r[i]![j] === 0) continue;
      const ratio = axes === "direct" ? direct[i]! / direct[j]! : reciprocal[j]! / reciprocal[i]!;
      if (Math.abs(ratio - 1) <= 1e-9) continue;
      scaled ??= r.map((row) => [...row]);
      scaled[i]![j] = r[i]![j]! * ratio;
    }
  }
  return scaled ?? r;
}
