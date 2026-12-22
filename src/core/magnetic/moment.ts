/**
 * Magnetic moment geometry: converting moment components to a Cartesian frame,
 * the scattering vector Q in Cartesian, and the perpendicular-moment projection
 * that governs magnetic neutron scattering.
 */

import type { Mat3, Vec3 } from "@/core/math/types";
import type { UnitCell } from "@/core/crystal/types";
import type { MagneticMoment } from "@/core/magnetic/types";
import { orthogonalizationMatrix } from "@/core/crystal/unitCell";
import { isSelfConjugate } from "@/core/magnetic/propagation";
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
 * A moment along the crystal axes (â, b̂, ĉ), its cosine part and its sine part,
 * whichever frame the model gives it in: the one conversion every reader of a
 * moment's numbers goes through (the views, the report's table, the CIF). A
 * crystal-axis moment's own numbers, unchanged.
 */
export function momentAlongAxes(cell: UnitCell, moment: Pick<MagneticMoment, "frame" | "components" | "sinComponents">): { readonly components: Vec3; readonly sinComponents?: Vec3 } {
  // Converted, a component that is only the conversion's rounding (below 1e-12 of the moment's length) is 0, as it is along the axes.
  const converted = (v: Vec3): Vec3 => {
    const c = cartesianToCrystalComponents(cell, v);
    const floor = 1e-12 * Math.hypot(v[0], v[1], v[2]);
    return c.map((x) => (Math.abs(x) < floor ? 0 : x)) as unknown as Vec3;
  };
  const along = (v: Vec3): Vec3 => (moment.frame === "cartesian" ? converted(v) : v);
  return { components: along(moment.components), ...(moment.sinComponents ? { sinComponents: along(moment.sinComponents) } : {}) };
}

/**
 * The largest |m| (μ_B, Cartesian) over the modulation m(n) = c·cos φ + s·sin φ,
 * φ taken over every phase: the ellipse's semi-major axis,
 * √((|c|² + |s|²)/2 + √(((|c|² − |s|²)/2)² + (c·s)²)). At a commensurate k the
 * cells of the magnetic supercell take only some phases, so the largest moment
 * drawn there can be smaller (k = ⅓: 2.296 µB where this gives 2.490). |c|
 * itself for a moment with no sine part, or at a self-conjugate k (−k ≡ k in
 * the reciprocal lattice of the centred lattice, `centrings`: the sine part is
 * ignored there): then the same number as Math.hypot(...momentCartesian(cell, moment)).
 */
export function momentMagnitude(cell: UnitCell, moment: MagneticMoment, k?: Vec3, centrings: readonly Vec3[] = []): number {
  const c = momentCartesian(cell, moment);
  const cos = Math.hypot(c[0], c[1], c[2]);
  if (!moment.sinComponents || !moment.sinComponents.some((x) => x !== 0) || (k !== undefined && isSelfConjugate(k, centrings))) return cos;
  const s = moment.frame === "cartesian" ? moment.sinComponents : crystalComponentsToCartesian(cell, moment.sinComponents);
  const cc = cos * cos;
  const ss = s[0] * s[0] + s[1] * s[1] + s[2] * s[2];
  const cs = c[0] * s[0] + c[1] * s[1] + c[2] * s[2];
  return Math.sqrt((cc + ss) / 2 + Math.sqrt(((cc - ss) / 2) ** 2 + cs * cs));
}

/** The words for |m| of a moment with a sine part that k keeps (momentMagnitude), on every surface that gives it. */
export const OVER_MODULATION = "the largest over the modulation";

/** Whether `momentMagnitude` of this moment is over the modulation: a sine part, at a k that is not self-conjugate. */
export function isOverModulation(moment: MagneticMoment, k?: Vec3, centrings: readonly Vec3[] = []): boolean {
  return !!moment.sinComponents?.some((x) => x !== 0) && !(k !== undefined && isSelfConjugate(k, centrings));
}

/** Whether a moment carries any: its cosine part, or its sine part where k makes one (not self-conjugate in the centred lattice). */
export function carriesMoment(moment: MagneticMoment, k?: Vec3, centrings: readonly Vec3[] = []): boolean {
  return moment.components.some((c) => c !== 0) || (!!moment.sinComponents?.some((c) => c !== 0) && !(k !== undefined && isSelfConjugate(k, centrings)));
}

/**
 * The model with every moment along the crystal axes (momentAlongAxes): what
 * the magnetic group's mode rows, which are along the axes, are fitted to and
 * written into. The model itself when no moment is in Cartesian components.
 */
export function modelAlongAxes<M extends { readonly moments: readonly MagneticMoment[] }>(model: M, cell: UnitCell): M {
  if (!model.moments.some((m) => m.frame === "cartesian")) return model;
  return { ...model, moments: model.moments.map((m) => (m.frame === "cartesian" ? { ...m, frame: "crystallographic" as const, ...momentAlongAxes(cell, m) } : m)) };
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
