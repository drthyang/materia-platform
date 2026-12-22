/**
 * Nuclear structure-factor calculation.
 *
 *   F_N(hkl) = Σ_j occ_j · a_j(s) · T_j · exp[2πi(h·x_j + k·y_j + l·z_j)]
 *
 * where the sum runs over all symmetry-equivalent atoms in the unit cell, a_j
 * is the complex scattering amplitude (the X-ray form factor, f0(s) + f′ + i·f″
 * at a laboratory line, or the neutron conj(b) — see ScatteringTable for the
 * sign), and T_j is the isotropic or anisotropic Debye-Waller factor. A real
 * amplitude takes exactly the real arithmetic it always did; only an
 * imaginary part ≠ 0 (an absorbing nucleus, an X-ray f″) takes the complex
 * product.
 *
 * Symbols → code: occ_j `site.occupancy` (0–1); a_j `amp`, from
 * `table.amplitude(element, s, isotope)`; s = sinθ/λ = 1/(2d) `s` (Å⁻¹);
 * T_j `dw` / `isoDw` (dimensionless); (x_j, y_j, z_j) `p` (fractional);
 * h, k, l the Miller indices.
 * Units: F_N in fm for neutrons (b in fm) and in electrons for X-rays; |F_N|²
 * in fm² or electrons². Phase sign exp(+2πi h·x), the crystallographic one.
 * Reference: International Tables for Crystallography Vol. B, ch. 1.2
 * (P. Coppens, "The structure factor").
 * Also in (the same sum, written again): diffraction/scKernel.ts
 * `scStructureFactors` (CPU, with the derivatives; hot loop) and
 * workers/gpuStructureFactor.ts (WGSL, f32; hot loop). Index: docs/EQUATIONS.md.
 */

import type { Complex, Vec3 } from "@/core/math/types";
import type { StructureModel, SymmetryOperation, DisplacementParameters } from "@/core/crystal/types";
import type { Radiation } from "@/core/diffraction/types";
import type { ScatteringTable } from "@/core/scattering/types";
import { add, expι, modulusSquared, mul, scale, ZERO } from "@/core/math/complex";
import { applyOperation } from "@/core/crystal/symmetry";
import { adpForOperation, rotateUAniso } from "@/core/crystal/adp";
import { wrapFractional } from "@/core/math/vec3";
import { dSpacing, reciprocalMetricTensor } from "@/core/crystal/unitCell";
import { neutronTable } from "@/core/scattering/neutron";
import { xrayTableAt } from "@/core/scattering/xray";
import type { UnitCell } from "@/core/crystal/types";

/** The 6-component CIF anisotropic tensor [U11,U22,U33,U12,U13,U23]. */
type UAniso6 = readonly [number, number, number, number, number, number];

const TWO_PI = 2 * Math.PI;

/**
 * The scattering table of a radiation: the neutron conj(b), or the X-ray form
 * factor at the radiation's wavelength — with f′ + i·f″ at a laboratory line
 * (xray.ts `xrayTableAt`), f0 alone at any other wavelength.
 */
export function scatteringTableFor(radiation: Radiation): ScatteringTable {
  return radiation.kind === "xray" ? xrayTableAt(radiation.wavelength) : neutronTable;
}

/**
 * The subset of space-group operations that generate a site's DISTINCT orbit
 * (one coset representative per equivalent position) — cached. We cache the
 * *operations*, not the resulting positions, and re-apply them to the current
 * position in the sum. This is deliberate: which ops are distinct is a property
 * of the site symmetry (stable under the symmetry-adapted position modes and the
 * finite-difference perturbations used to build the Jacobian), whereas the
 * positions must move with the parameter — caching positions would silently zero
 * out the coordinate gradient. Keyed by the operation-list identity (stable
 * across a calc/refinement) then a coarse position key.
 */
const cosetCache = new WeakMap<readonly SymmetryOperation[], OrbitCache>();
/** One operation list's orbits by coarse position, and how far an image difference can move per move of the position. */
interface OrbitCache {
  readonly byPos: Map<string, { readonly pos: Vec3; readonly reps: SymmetryOperation[]; readonly margin: number }>;
  readonly shiftPerMove: number;
}
/** The coincidence tolerance of a site's images: two coincide when every component of their difference, modulo 1, is within it. */
const IMAGE_TOL = 1e-3;
/**
 * The most orbits kept per operation list. A refinement moves each site
 * through new coarse keys (the Jacobian's steps, each cycle's move); past this
 * the oldest is dropped, and an orbit dropped is worked out again, to the
 * same operations.
 */
export const ORBIT_CACHE_LIMIT = 4096;
/**
 * How far an image difference can move when the position moves by Δ in every
 * component: |(Rᵢ − Rⱼ)·Δ| ≤ (‖Rᵢ‖∞ + ‖Rⱼ‖∞)·Δ, ‖R‖∞ the largest sum of a row's
 * absolute values. From the operations themselves: 2 at most in a standard
 * setting (hexagonal axes), more in a skewed one.
 */
function shiftPerMove(ops: readonly SymmetryOperation[]): number {
  let row = 0;
  for (const op of ops) for (const r of op.rotation) row = Math.max(row, Math.abs(r[0]) + Math.abs(r[1]) + Math.abs(r[2]));
  return 2 * row;
}
/** How many orbits an operation list holds (tests). */
export function orbitCacheSize(ops: readonly SymmetryOperation[]): number {
  return cosetCache.get(ops)?.byPos.size ?? 0;
}
export function distinctSiteOps(ops: readonly SymmetryOperation[], pos: Vec3): readonly SymmetryOperation[] {
  let cache = cosetCache.get(ops);
  if (!cache) {
    cache = { byPos: new Map(), shiftPerMove: shiftPerMove(ops) };
    cosetCache.set(ops, cache);
  }
  const { byPos } = cache;
  // The coarse key holds one entry per site's neighbourhood, with the orbit's margin: the smallest distance, over the comparisons that
  // decided it, between an image difference and the coincidence tolerance. A position nearer than that margin allows decides every
  // comparison the same way, so the orbit is exactly the one it would get fresh; another is worked out afresh (a position across the
  // tolerance has another orbit).
  const key = `${Math.round(pos[0] * 1e4)},${Math.round(pos[1] * 1e4)},${Math.round(pos[2] * 1e4)}`;
  const hit = byPos.get(key);
  if (hit) {
    const moved = Math.max(Math.abs(pos[0] - hit.pos[0]), Math.abs(pos[1] - hit.pos[1]), Math.abs(pos[2] - hit.pos[2]));
    if (cache.shiftPerMove * moved < hit.margin) return hit.reps;
  }
  const reps: SymmetryOperation[] = [];
  const seen: Vec3[] = [];
  let margin = Number.POSITIVE_INFINITY;
  for (const op of ops) {
    const p = wrapFractional(applyOperation(op, pos));
    let same = false;
    for (const q of seen) {
      // The largest component of the difference, modulo 1: the images coincide when it is within the tolerance.
      let far = 0;
      for (let c = 0; c < 3; c++) {
        const d = Math.abs(q[c]! - p[c]!);
        far = Math.max(far, Math.min(d, 1 - d));
      }
      margin = Math.min(margin, Math.abs(far - IMAGE_TOL));
      if (far <= IMAGE_TOL) {
        same = true;
        break;
      }
    }
    if (!same) {
      seen.push(p);
      reps.push(op);
    }
  }
  // The oldest orbit out first, past the limit (a key worked out again replaces its own entry).
  if (!byPos.has(key) && byPos.size >= ORBIT_CACHE_LIMIT) byPos.delete(byPos.keys().next().value!);
  byPos.set(key, { pos: [pos[0], pos[1], pos[2]], reps, margin });
  return reps;
}

/**
 * Isotropic Debye–Waller factor
 *   T = exp(−B_iso · s²),   s = sinθ/λ = 1/(2d),   B_iso = 8π²·U_iso
 * Symbols → code: B_iso `bIso` (Å²); s `s` (Å⁻¹). T is dimensionless and
 * multiplies the amplitude F, so the intensity carries T².
 * Reference: Trueblood et al., Acta Cryst. A52 (1996) 770 (atomic displacement
 * parameter nomenclature).
 * Also in: diffraction/scKernel.ts (`tIso`, hot loop), and the WGSL
 * `debyeWaller` of workers/gpuStructureFactor.ts and
 * workers/gpuMagneticStructureFactor.ts. The CPU magnetic structure factor
 * calls this function.
 */
export function debyeWaller(bIso: number, s: number): number {
  return Math.exp(-bIso * s * s);
}

/**
 * Anisotropic Debye-Waller factor
 *   T = exp(−2π²(U11 h²a*² + U22 k²b*² + U33 l²c*² + 2U12 hk a*b* + 2U13 hl a*c* + 2U23 kl b*c*))
 * with reciprocal lengths a*=√G*11 etc. from the reciprocal metric tensor.
 * Symbols → code: U^ij `u` = [U11, U22, U33, U12, U13, U23] (Å², the CIF
 * `_atom_site_aniso_U_ij`); a*, b*, c* `as`, `bs`, `cs` (Å⁻¹); h, k, l the
 * Miller indices. T is dimensionless.
 * Reference: Trueblood et al., Acta Cryst. A52 (1996) 770.
 * Also in: diffraction/scKernel.ts (hot loop; read with the rotated index
 * h′ = Rᵀh instead of a rotated tensor) and the two WGSL kernels in workers/.
 */
export function anisotropicDebyeWaller(
  cell: UnitCell,
  u: readonly [number, number, number, number, number, number],
  h: number,
  k: number,
  l: number,
): number {
  const g = reciprocalMetricTensor(cell);
  const as = Math.sqrt(g[0][0]);
  const bs = Math.sqrt(g[1][1]);
  const cs = Math.sqrt(g[2][2]);
  const [u11, u22, u33, u12, u13, u23] = u;
  const exponent =
    u11 * h * h * as * as +
    u22 * k * k * bs * bs +
    u33 * l * l * cs * cs +
    2 * u12 * h * k * as * bs +
    2 * u13 * h * l * as * cs +
    2 * u23 * k * l * bs * cs;
  return Math.exp(-2 * Math.PI * Math.PI * exponent);
}

/**
 * Nuclear structure factor for one reflection. Expands the asymmetric unit over
 * all space-group operations (so occupancies/positions are per asymmetric site).
 *
 *   F_N(hkl) = Σ_sites occ · a(s) · Σ_orbit T · exp[2πi(h·x + k·y + l·z)]
 *
 * Symbols → code: occ `site.occupancy`; a(s) `amp` (`b` its real part);
 * s = 1/(2d) `s` (Å⁻¹), d `d` (Å); T `dw`; 2π(h·x + k·y + l·z) `phase` (rad).
 * Returns F_N, complex: fm (neutron) or electrons (X-ray). Symbols, units and
 * the reference are in the module header.
 */
export function nuclearStructureFactor(
  model: StructureModel,
  radiation: Radiation,
  h: number,
  k: number,
  l: number,
  table: ScatteringTable = scatteringTableFor(radiation),
): Complex {
  const d = dSpacing(model.cell, h, k, l);
  const s = d === Infinity ? 0 : 1 / (2 * d);

  let f = ZERO;
  for (const site of model.sites) {
    const amp = table.amplitude(site.element, s, site.isotope);
    const b = amp.re;
    const complexAmp = amp.im !== 0;
    // Isotropic Debye–Waller is rotation-invariant and hoists out of the orbit
    // loop; an anisotropic tensor is NOT — each image sees U′ = R·U·Rᵀ, so its
    // factor is evaluated per operation below.
    const isoDw = site.adp.kind === "isotropic" ? debyeWaller(site.adp.bIso, s) : null;

    // Sum over the DISTINCT equivalent positions (the site's orbit), each once.
    // Summing over all space-group operations instead over-counts a special
    // position by its site-symmetry order — and since different sites have
    // different site symmetries (e.g. 3m vs -43m sites in an F-43m structure),
    // that corrupts the *relative* structure factors, not just an overall scale.
    for (const op of distinctSiteOps(model.spaceGroup.operations, site.position)) {
      const dw = isoDw ?? anisotropicDebyeWaller(model.cell, rotateUAniso((site.adp as { uAniso: UAniso6 }).uAniso, op.rotation, model.cell), h, k, l);
      const p = applyOperation(op, site.position);
      const phase = TWO_PI * (h * p[0] + k * p[1] + l * p[2]);
      f = complexAmp
        ? add(f, scale(mul(expι(phase), amp), site.occupancy * dw))
        : add(f, scale(expι(phase), site.occupancy * b * dw));
    }
  }
  return f;
}

/**
 * One symmetry-equivalent atom of the unit cell: a site replicated to each
 * DISTINCT position of its orbit, carrying the site's scattering properties.
 * This is exactly the (site, distinct-op) expansion `nuclearStructureFactor`
 * sums over — factored out so an off-core consumer (the WebGPU structure-factor
 * kernel) marshals the identical atom list rather than re-deriving the orbit.
 */
export interface ExpandedAtom {
  readonly position: Vec3;
  readonly occupancy: number;
  readonly element: string;
  readonly isotope?: number;
  readonly adp: DisplacementParameters;
}

/** Where an expanded atom came from: which asymmetric-unit site, through which
 *  operation. A parameter bound to a SITE moves every orbit atom, but each
 *  image's derivative transforms by its operation's rotation (positions:
 *  d pos/dv = R·axis; ADPs: dU = R·uBasis·Rᵀ) — the analytic PDF gradient pass
 *  (pdf/gradients.ts) needs this to route site derivatives to pair atoms. */
export interface ExpandedAtomProvenance {
  /** Index of the originating site in `model.sites`. */
  readonly siteIndex: number;
  /** Fractional rotation R of the generating operation (translation drops out
   *  of every derivative). */
  readonly rotation: SymmetryOperation["rotation"];
}

/** Expand a structure's asymmetric unit over each site's distinct orbit. Each
 *  image carries the site's ADP AS SEEN BY ITS OPERATION — an anisotropic
 *  tensor rotates with the orbit (U′ = R·U·Rᵀ), so real-space displacement
 *  projections and per-atom Debye–Waller factors are correct off the
 *  asymmetric unit. The provenance array is index-aligned with the atoms. */
export function expandStructureAtomsWithProvenance(
  model: StructureModel,
): { atoms: ExpandedAtom[]; provenance: ExpandedAtomProvenance[] } {
  const atoms: ExpandedAtom[] = [];
  const provenance: ExpandedAtomProvenance[] = [];
  for (let s = 0; s < model.sites.length; s++) {
    const site = model.sites[s]!;
    for (const op of distinctSiteOps(model.spaceGroup.operations, site.position)) {
      atoms.push({
        position: applyOperation(op, site.position),
        occupancy: site.occupancy,
        element: site.element,
        ...(site.isotope !== undefined ? { isotope: site.isotope } : {}),
        adp: adpForOperation(site.adp, op.rotation, model.cell),
      });
      provenance.push({ siteIndex: s, rotation: op.rotation });
    }
  }
  return { atoms, provenance };
}

/** The plain orbit expansion — delegates to the provenance variant so the two
 *  can never disagree on atom ordering. */
export function expandStructureAtoms(model: StructureModel): ExpandedAtom[] {
  return expandStructureAtomsWithProvenance(model).atoms;
}

/**
 * The nuclear structure factor together with its PER-SITE decomposition —
 * the shared ingredient of the analytic occupancy and B_iso derivatives
 * (roadmap F1.1):  F = Σ_j occ_j·b_j·DW_j·(Σ_ops e^{iφ}), so
 *   ∂F/∂occ_j = unitSite_j            (occupancy excluded from unitSite)
 *   ∂F/∂B_j   = −s²·occ_j·unitSite_j  (isotropic sites only)
 * and ∂|F|²/∂p = 2·Re(conj(F)·∂F/∂p). Costs the same as one F evaluation.
 */
export function nuclearStructureFactorPartials(
  model: StructureModel,
  radiation: Radiation,
  h: number,
  k: number,
  l: number,
  table: ScatteringTable = scatteringTableFor(radiation),
): {
  f: Complex;
  s: number;
  perSite: { label: string; unitSite: Complex; occupancy: number; isotropic: boolean }[];
} {
  const d = dSpacing(model.cell, h, k, l);
  const s = d === Infinity ? 0 : 1 / (2 * d);
  let f = ZERO;
  const perSite: { label: string; unitSite: Complex; occupancy: number; isotropic: boolean }[] = [];
  for (const site of model.sites) {
    const amp = table.amplitude(site.element, s, site.isotope);
    // Per-image Debye–Waller: isotropic hoists; anisotropic rotates with each
    // orbit operation (U′ = R·U·Rᵀ), so it multiplies inside the phase sum.
    const isoDw = site.adp.kind === "isotropic" ? debyeWaller(site.adp.bIso, s) : null;
    let sum = ZERO;
    for (const op of distinctSiteOps(model.spaceGroup.operations, site.position)) {
      const p = applyOperation(op, site.position);
      const phase = TWO_PI * (h * p[0] + k * p[1] + l * p[2]);
      // Isotropic factors out of the sum (bit-identical to the hoisted form);
      // anisotropic multiplies inside, per image.
      sum = isoDw !== null
        ? add(sum, expι(phase))
        : add(sum, scale(expι(phase), anisotropicDebyeWaller(model.cell, rotateUAniso((site.adp as { uAniso: UAniso6 }).uAniso, op.rotation, model.cell), h, k, l)));
    }
    const unitSite = amp.im !== 0 ? scale(mul(sum, amp), isoDw ?? 1) : scale(sum, amp.re * (isoDw ?? 1));
    perSite.push({ label: site.label, unitSite, occupancy: site.occupancy, isotropic: site.adp.kind === "isotropic" });
    f = add(f, scale(unitSite, site.occupancy));
  }
  return { f, s, perSite };
}

/**
 * Whether |F_N(hkl)|² and |F_N(−h −k −l)|² can differ in this model (Friedel's
 * law fails): the group holds no inversion and some site's amplitude is
 * complex — an absorbing nucleus (natural B, Cd, Sm, Eu, Gd, …), or an X-ray
 * f″. With real amplitudes F(−h) = conj F(h); with an inversion the pair is
 * symmetry-equivalent. Either way the moduli are equal and one member stands
 * for both.
 */
export function friedelPairsDiffer(
  model: StructureModel,
  radiation: Radiation,
  table: ScatteringTable = scatteringTableFor(radiation),
): boolean {
  // The amplitude's imaginary part does not depend on s in either table.
  if (!model.sites.some((site) => table.amplitude(site.element, 0, site.isotope).im !== 0)) return false;
  const inversion = model.spaceGroup.operations.some((op) => op.rotation.every((row, i) => row.every((v, j) => Math.round(v) === (i === j ? -1 : 0))));
  return !inversion;
}

/**
 * |F_N|² of a powder line, per member of its family. A powder line holds the
 * whole Laue family of (hkl), Friedel mates included (reflections.ts), all at
 * one d. The point group makes |F_N|² equal within the orbit of (hkl) and
 * within that of (−h −k −l), each half the family, so the family sum is
 *
 *   Σ_family |F_N|² = m · ½·(|F_N(hkl)|² + |F_N(−h −k −l)|²)
 *
 * and this returns the mean in the brackets. Where the pair cannot differ
 * (`friedelDiffer` false: {@link friedelPairsDiffer}) it is |F_N(hkl)|² alone,
 * computed as before. Taking one member for the family under-counted CdTe's
 * neutron (111) line by 14 % (natural Cd, F-43m).
 * Symbols → code: m `Reflection.multiplicity` (the caller's); the pair's two
 * |F_N|² `direct`, `mate` (fm² or electrons²).
 */
export function powderStructureFactorSquared(
  model: StructureModel,
  radiation: Radiation,
  h: number,
  k: number,
  l: number,
  friedelDiffer: boolean,
  table?: ScatteringTable,
): number {
  const direct = modulusSquared(nuclearStructureFactor(model, radiation, h, k, l, table));
  if (!friedelDiffer) return direct;
  const mate = modulusSquared(nuclearStructureFactor(model, radiation, -h, -k, -l, table));
  return 0.5 * (direct + mate);
}

/** |F_N|² = Re(F_N)² + Im(F_N)², in fm² (neutron) or electrons² (X-ray). */
export function nuclearStructureFactorSquared(
  model: StructureModel,
  radiation: Radiation,
  h: number,
  k: number,
  l: number,
  table?: ScatteringTable,
): number {
  return modulusSquared(nuclearStructureFactor(model, radiation, h, k, l, table));
}
