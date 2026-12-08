/**
 * Magnetic moment geometry: converting moment components to a Cartesian frame,
 * the scattering vector Q in Cartesian, and the perpendicular-moment projection
 * that governs magnetic neutron scattering.
 */

import type { Mat3, Vec3 } from "@/core/math/types";
import type { UnitCell } from "@/core/crystal/types";
import type { MagneticMoment } from "@/core/magnetic/types";
import { orthogonalizationMatrix } from "@/core/crystal/unitCell";
import { inverse, mulVec, transpose } from "@/core/math/mat3";
import { dot, norm, normalize, scale, sub } from "@/core/math/vec3";

/**
 * Q vector in the Cartesian frame (Å⁻¹), including the 2π factor:
 *   Q = 2π · (M⁻¹)ᵀ · (h, k, l)
 * where M is the fractional→Cartesian orthogonalization matrix.
 * Symbols → code: M `m` (Å; crystal/unitCell.ts `orthogonalizationMatrix`);
 * (M⁻¹)ᵀ `reciprocalCart` (Å⁻¹, its columns a*, b*, c*); |Q| = 2π/d.
 */
export function qCartesian(cell: UnitCell, h: number, k: number, l: number): Vec3 {
  return qCartesianFor(cell)(h, k, l);
}

/** {@link qCartesian} for many reflections of one cell: the reciprocal basis is built once. */
export function qCartesianFor(cell: UnitCell): (h: number, k: number, l: number) => Vec3 {
  const m = orthogonalizationMatrix(cell);
  const reciprocalCart = transpose(inverse(m));
  return (h, k, l) => scale(mulVec(reciprocalCart, [h, k, l]), 2 * Math.PI);
}

/**
 * Convert crystal-axis moment components (μ_B along â, b̂, ĉ) to Cartesian:
 *   m = m_a·â + m_b·b̂ + m_c·ĉ,   â = a/|a| etc.
 * Symbols → code: (m_a, m_b, m_c) `comps` (μ_B); â, b̂, ĉ `ahat`, `bhat`,
 * `chat` (unit vectors, Cartesian). Returns μ_B.
 */
export function crystalComponentsToCartesian(cell: UnitCell, comps: Vec3): Vec3 {
  const m = orthogonalizationMatrix(cell);
  // Columns of M are a, b, c in Cartesian; normalize each to a direction.
  const cols: Mat3 = transpose(m);
  const ahat = normalize(cols[0]);
  const bhat = normalize(cols[1]);
  const chat = normalize(cols[2]);
  const [mx, my, mz] = comps;
  return [
    mx * ahat[0] + my * bhat[0] + mz * chat[0],
    mx * ahat[1] + my * bhat[1] + mz * chat[1],
    mx * ahat[2] + my * bhat[2] + mz * chat[2],
  ];
}

/**
 * Inverse of {@link crystalComponentsToCartesian}: Cartesian μ_B → crystal-axis
 * components (μ_B along â, b̂, ĉ).
 */
export function cartesianToCrystalComponents(cell: UnitCell, comps: Vec3): Vec3 {
  const cols = transpose(orthogonalizationMatrix(cell));
  const dirs: Mat3 = [normalize(cols[0]), normalize(cols[1]), normalize(cols[2])];
  // dirs rows are â,b̂,ĉ; the matrix mapping crystal→cartesian has these as columns.
  const m: Mat3 = transpose(dirs);
  const inv = inverse(m);
  return [
    inv[0][0] * comps[0] + inv[0][1] * comps[1] + inv[0][2] * comps[2],
    inv[1][0] * comps[0] + inv[1][1] * comps[1] + inv[1][2] * comps[2],
    inv[2][0] * comps[0] + inv[2][1] * comps[1] + inv[2][2] * comps[2],
  ];
}

/**
 * Moment vector in the Cartesian frame (μ_B).
 *  - "cartesian": components are already Cartesian.
 *  - "crystallographic": components are along the normalized direct lattice
 *    directions (â, b̂, ĉ). For orthogonal cells this is the identity; for
 *    oblique cells it is a documented simplification (see LIMITATIONS.md).
 */
export function momentCartesian(cell: UnitCell, moment: MagneticMoment): Vec3 {
  if (moment.frame === "cartesian") {
    return moment.components;
  }
  return crystalComponentsToCartesian(cell, moment.components);
}

/**
 * Perpendicular-moment projection: the component of M perpendicular to the
 * scattering direction q̂. Only M⊥ contributes to magnetic scattering.
 *   M⊥ = M − q̂ (M · q̂)        (= q̂ × (M × q̂))
 * Symbols → code: M `moment` (any unit; μ_B or fm); q̂ `qhat` = `q`/|q| (`q`
 * in any unit). M returned unchanged at q = 0.
 * Reference: Halpern & Johnson, Phys. Rev. 55 (1939) 898.
 * Also in: magnetic/structureFactor.ts (`perp`, inline in the per-reflection
 * closure) and workers/gpuMagneticStructureFactor.ts (WGSL `mperp`).
 */
export function perpendicularMoment(moment: Vec3, q: Vec3): Vec3 {
  if (norm(q) === 0) return moment;
  const qhat = normalize(q);
  return sub(moment, scale(qhat, dot(moment, qhat)));
}
