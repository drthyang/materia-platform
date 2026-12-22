/**
 * Magnetic structure factor (spin-only ⟨j0⟩ form-factor approximation):
 *
 *   F_M(hkl) = p · Σ_j f_mag,j(s) · M⊥,j · exp[2πi(h·x_j + k·y_j + l·z_j)]
 *
 * F_M is a complex vector; the magnetic intensity is |F_M|² summed over its
 * three Cartesian components. The constant p = 2.695 fm/μ_B converts moment
 * (μ_B) to a neutron scattering length so nuclear and magnetic intensities are
 * on the same scale (nuclear b is tabulated in fm).
 *
 * Nuclear and magnetic contributions are kept strictly separate: this module
 * never touches nuclear code.
 *
 * Symbols → code (in `magneticStructureFactorEvaluator`): p
 * `MAGNETIC_PREFACTOR` (fm/μ_B); f_mag,j(s) `fMag` = ⟨j0⟩(s), s = sinθ/λ =
 * 1/(2d) `s` (Å⁻¹); M⊥,j `mPerp` (μ_B, Cartesian), M⊥ = M − q̂(M·q̂) with q̂
 * `qhat`; the phase `phase` (rad). The sum also carries the occupancy, the
 * Debye–Waller factor and the two-arm factor: see that function.
 * Units: F_M in fm; |F_M|² in fm², the scale of the nuclear |F_N|².
 * References: Halpern & Johnson, Phys. Rev. 55 (1939) 898 (only M⊥ scatters);
 * Squires, Introduction to the Theory of Thermal Neutron Scattering, ch. 7;
 * Rodríguez-Carvajal, Physica B 192 (1993) 55 (the convention of FullProf).
 * Also in: magnetic/fourierMoment.ts `fourierMagneticStructureFactor` (the
 * same sum from explicit Fourier coefficients) and
 * workers/gpuMagneticStructureFactor.ts (WGSL, f32). Index: docs/EQUATIONS.md.
 */

import type { Complex, Vec3 } from "@/core/math/types";
import type { StructureModel, DisplacementParameters, SymmetryOperation } from "@/core/crystal/types";
import type { MagneticModel } from "@/core/magnetic/types";
import type { MagneticFormFactorTable } from "@/core/scattering/types";
import { ZERO } from "@/core/math/complex";
import { orthogonalizationMatrix, reciprocalTensorA, rotationOnUnitAxes } from "@/core/crystal/unitCell";
import { applyOperation, centringOffsets, centringTranslations, isReciprocalLatticeVector } from "@/core/crystal/symmetry";
import { momentAnchorPosition } from "@/core/crystal/cellExpansion";
import { magneticTable } from "@/core/scattering/magnetic";
import { crystalComponentsToCartesian, qCartesianFor } from "@/core/magnetic/moment";
import { norm, normalize } from "@/core/math/vec3";
import { determinant, inverse, mulMat } from "@/core/math/mat3";
import { anisotropicDebyeWaller, debyeWaller } from "@/core/diffraction/structureFactor";
import { rotateUAniso } from "@/core/crystal/adp";
import { IDENTITY3 } from "@/core/math/mat3";
import { fourierArmFactor } from "@/core/magnetic/propagation";

/**
 * An operation's rotation as it acts on CARTESIAN components: R_cart = M·R·M⁻¹
 * (M the fractional → Cartesian matrix, R the fractional rotation). The
 * fractional R is not an orthogonal matrix unless the axes are: applied to
 * Cartesian components in a hexagonal cell it turned a 2 μ_B moment under the
 * 3-fold into (−2, −2, 0), 2.83 μ_B. Built once per cell.
 */
function cartesianRotationFor(cell: StructureModel["cell"]): (r: SymmetryOperation["rotation"]) => SymmetryOperation["rotation"] {
  const m = orthogonalizationMatrix(cell);
  const mInv = inverse(m);
  return (r) => mulMat(mulMat(m, r), mInv);
}

/** Rotate moment components as an axial vector: axial·R·m (R in the components' own frame). */
function rotateAxial(r: readonly (readonly number[])[], axial: number, comps: Vec3): [number, number, number] {
  return [
    axial * (r[0]![0]! * comps[0] + r[0]![1]! * comps[1] + r[0]![2]! * comps[2]),
    axial * (r[1]![0]! * comps[0] + r[1]![1]! * comps[1] + r[1]![2]! * comps[2]),
    axial * (r[2]![0]! * comps[0] + r[2]![1]! * comps[1] + r[2]![2]! * comps[2]),
  ];
}

/**
 * Which arm of the star {+k, −k} a (generally fractional) index belongs to:
 * +1 when h − k is a reciprocal-lattice vector (a +k satellite H + k), −1 when
 * h + k is (a −k satellite H − k), 0 when neither (a nuclear index, a higher
 * harmonic, a foreign k — or, in a centred cell, a satellite of another arm of
 * the star: (³⁄₂,½,½) − (½,½,½) = (1,0,0) is not an F reciprocal-lattice
 * vector). `centrings` are the parent's centring translations; without them
 * the test is against ℤ³ (a primitive cell). A self-conjugate k satisfies
 * both; it returns +1 there (the coefficient is real anyway).
 */
export function satelliteArm(
  h: number,
  k: number,
  l: number,
  kVec: Vec3,
  tol = 1e-6,
  centrings: readonly Vec3[] = [],
): 1 | -1 | 0 {
  if (isReciprocalLatticeVector([h - kVec[0], k - kVec[1], l - kVec[2]], centrings, tol)) return 1;
  if (isReciprocalLatticeVector([h + kVec[0], k + kVec[1], l + kVec[2]], centrings, tol)) return -1;
  return 0;
}

/** The sine (quadrature) amplitude that actually enters the structure factor:
 *  absent, zero, or unobservable (self-conjugate k) all collapse to null. */
function observableSin(moment: { readonly sinComponents?: Vec3 }, arm: 0.5 | 1): Vec3 | null {
  if (arm === 1) return null;
  const s = moment.sinComponents;
  if (!s || (s[0] === 0 && s[1] === 0 && s[2] === 0)) return null;
  return s;
}

/** The nuclear operation carrying `from` onto `to` (mod 1), else identity —
 *  used to anchor a split-orbit representative's anisotropic tensor. */
function opToPosition(structure: StructureModel, from: Vec3, to: Vec3): SymmetryOperation {
  const near = (a: number, b: number): boolean => {
    let d = Math.abs((((a - b) % 1) + 1) % 1);
    d = Math.min(d, 1 - d);
    return d < 1e-4;
  };
  for (const op of structure.spaceGroup.operations) {
    const p = applyOperation(op, from);
    if (near(p[0], to[0]) && near(p[1], to[1]) && near(p[2], to[2])) return op;
  }
  return { rotation: IDENTITY3, translation: [0, 0, 0], xyz: "x,y,z" };
}

const TWO_PI = 2 * Math.PI;
/**
 * Magnetic scattering length per Bohr magneton, in **fm/μ_B**:
 *   p = γ_n·r_e/2 = 1.91304 × 2.81794 fm / 2 = 2.695 fm/μ_B,
 * the same physical constant usually quoted as 0.2695 × 10⁻¹² cm/μ_B (since
 * 0.2695 × 10⁻¹² cm = 2.695 fm). It must be in fm here because the nuclear
 * scattering lengths it shares an intensity scale with are tabulated in fm
 * (see neutronData.ts). Reference: Squires, *Thermal Neutron Scattering*,
 * §7; Lovesey, *Theory of Neutron Scattering from Condensed Matter*, Vol. 2.
 */
export const MAGNETIC_PREFACTOR = 2.695;

/** Resolve the ⟨j0⟩ form-factor id for a moment (explicit, or element+ox state). */
function formFactorId(
  structure: StructureModel,
  siteLabel: string,
  explicitId: string | undefined,
): string {
  if (explicitId) return explicitId;
  const site = structure.sites.find((s) => s.label === siteLabel);
  if (!site) throw new Error(`Magnetic moment references unknown site "${siteLabel}"`);
  const ox = site.oxidationState ?? 2;
  return `${site.element}${ox}`;
}

export interface MagneticStructureFactor {
  /** Complex vector components (x, y, z) of F_M in Cartesian space. */
  readonly vector: readonly [Complex, Complex, Complex];
  /** |F_M|² = |Fx|² + |Fy|² + |Fz|². */
  readonly squared: number;
}

/**
 * One magnetic scatterer of the cell: a moment replicated to each DISTINCT orbit
 * position, carrying the op-rotated moment ALREADY in Cartesian (μ_B) and the
 * scattering properties needed downstream. This is precisely the (moment,
 * distinct-op) expansion `magneticStructureFactor` sums over — but with the
 * REFLECTION-INDEPENDENT parts pulled out (position, Cartesian moment, occupancy,
 * form factor, DW), so an off-core consumer (the WebGPU magnetic kernel) marshals
 * the identical atom list and applies only the per-reflection q̂ projection and
 * ⟨j0⟩(s) itself. No drift: same ops, same dedup, same axial transform.
 */
export interface ExpandedMagneticAtom {
  readonly position: Vec3;
  /** Op-rotated, axial-signed cosine amplitude in the Cartesian frame (μ_B),
   *  already multiplied by the two-arm factor (½ when −k ≢ k, else 1) so it is
   *  the real part of the Fourier coefficient the satellite sees. */
  readonly momentCart: Vec3;
  /** Op-rotated, axial-signed sine (quadrature) amplitude × arm factor — the
   *  imaginary part of the coefficient. Present only for a two-arm k with a
   *  nonzero quadrature amplitude; a kernel that ignores it is wrong for
   *  helical/elliptical modulations and must refuse such a model. */
  readonly sinMomentCart?: Vec3;
  readonly occupancy: number;
  readonly formFactorId: string;
  readonly adp: DisplacementParameters;
}

/** Expand a magnetic model over each moment's distinct orbit (see the type doc). */
export function expandMagneticAtoms(structure: StructureModel, magnetic: MagneticModel): ExpandedMagneticAtom[] {
  const ops = magnetic.operations ?? structure.spaceGroup.operations;
  const dedup = magnetic.operations !== undefined;
  const kVec = magnetic.propagation[0] ?? [0, 0, 0];
  const centrings = centringTranslations(structure.spaceGroup.operations);
  const offsets = centringOffsets(ops);
  const arm = fourierArmFactor(kVec, centrings);
  const cartesianRotation = cartesianRotationFor(structure.cell);
  const out: ExpandedMagneticAtom[] = [];
  for (const moment of magnetic.moments) {
    const site = structure.sites.find((st) => st.label === moment.siteLabel);
    if (!site) continue;
    const ffId = formFactorId(structure, moment.siteLabel, moment.formFactorId);
    const sinComps = observableSin(moment, arm);
    const seen: Vec3[] | null = dedup ? [] : null;
    const basePos = momentAnchorPosition(structure.spaceGroup.operations, ops, site.position, moment.orbitIndex, moment.position);
    // Anisotropic ADP anchored at the orbit representative, rotated per image —
    // mirrors magneticStructureFactor exactly (the GPU kernel marshals this).
    const adpAtRep: DisplacementParameters = site.adp.kind === "anisotropic"
      ? { kind: "anisotropic", uAniso: rotateUAniso(site.adp.uAniso, opToPosition(structure, site.position, basePos).rotation, structure.cell) }
      : site.adp;
    for (let gi = 0; gi < ops.length; gi++) {
      const op = ops[gi]!;
      const p = applyOperation(op, basePos);
      if (seen) {
        const wrapped: Vec3 = [((p[0] % 1) + 1) % 1, ((p[1] % 1) + 1) % 1, ((p[2] % 1) + 1) % 1];
        const isDup = seen.some((q) => {
          for (let i = 0; i < 3; i++) {
            let dd = Math.abs(wrapped[i]! - q[i]!);
            dd = Math.min(dd, 1 - dd);
            if (dd > 1e-3) return false;
          }
          return true;
        });
        if (isDup) continue;
        seen.push(wrapped);
      }
      const r = op.rotation;
      const axial = determinant(r) * (op.timeReversal ?? 1);
      // Cartesian components turn by R_cart = M·R·M⁻¹; crystal-axis ones by R
      // on the unit axes (R itself in a conventional setting), then go to Cartesian.
      const cartesian = moment.frame === "cartesian";
      const rComps = cartesian ? cartesianRotation(r) : rotationOnUnitAxes(structure.cell, r, "direct");
      const rotatedComps = rotateAxial(rComps, axial, moment.components);
      const cosCart = cartesian ? rotatedComps : crystalComponentsToCartesian(structure.cell, rotatedComps);
      let momentCart: Vec3 = arm === 1 ? cosCart : [cosCart[0] * arm, cosCart[1] * arm, cosCart[2] * arm];
      let sinMomentCart: Vec3 | undefined;
      if (sinComps) {
        const rotatedSin = rotateAxial(rComps, axial, sinComps);
        const sc = cartesian ? rotatedSin : crystalComponentsToCartesian(structure.cell, rotatedSin);
        sinMomentCart = [sc[0] * arm, sc[1] * arm, sc[2] * arm];
      }
      // The operation's centring part c is a lattice translation and multiplies
      // the image's coefficient by e^{−2πi k·c} (mirrors magneticStructureFactor;
      // ±1 for a self-conjugate k, a rotation of the (Re, Im) pair otherwise).
      const c = offsets[gi]!;
      const phi = -TWO_PI * (kVec[0]! * c[0]! + kVec[1]! * c[1]! + kVec[2]! * c[2]!);
      if (c[0] !== 0 || c[1] !== 0 || c[2] !== 0) {
        const cp = Math.cos(phi);
        const sp = Math.abs(Math.sin(phi)) < 1e-12 ? 0 : Math.sin(phi);
        const a = momentCart;
        const b: Vec3 = sinMomentCart ?? [0, 0, 0];
        momentCart = [a[0] * cp - b[0] * sp, a[1] * cp - b[1] * sp, a[2] * cp - b[2] * sp];
        sinMomentCart = sinMomentCart || sp !== 0
          ? [a[0] * sp + b[0] * cp, a[1] * sp + b[1] * cp, a[2] * sp + b[2] * cp]
          : undefined;
      }
      const adp: DisplacementParameters = adpAtRep.kind === "anisotropic"
        ? { kind: "anisotropic", uAniso: rotateUAniso(adpAtRep.uAniso, r, structure.cell) }
        : adpAtRep;
      out.push({
        position: p, momentCart, occupancy: site.occupancy, formFactorId: ffId, adp,
        ...(sinMomentCart ? { sinMomentCart } : {}),
      });
    }
  }
  return out;
}

/** One orbit image of a moment entry, with its reflection-independent parts. */
interface PreparedImage {
  /** Unwrapped image position (it carries the lattice phase e^{2πi k·n_g}). */
  readonly p: Vec3;
  /** The op-rotated, axial-signed cosine amplitude, Cartesian (μ_B). */
  readonly mCart: Vec3;
  /** The op-rotated, axial-signed sine amplitude, Cartesian (μ_B), when observable. */
  readonly sCart: Vec3 | null;
  /** k·c for the operation's centring part c. */
  readonly kc: number;
  /** The image's anisotropic tensor R·U₀·Rᵀ, or null for an isotropic site. */
  readonly uAniso: readonly [number, number, number, number, number, number] | null;
}

/** One moment entry, expanded over its distinct orbit. */
interface PreparedMoment {
  readonly occupancy: number;
  readonly ffId: string;
  readonly hasFormFactor: boolean;
  /** B_iso of an isotropic site, else null. */
  readonly bIso: number | null;
  readonly images: readonly PreparedImage[];
}

/**
 * The magnetic structure factor of one model as a function of the reflection:
 * the moment expansion over the operations (orbit images, their rotated
 * moments, centring phases and rotated tensors) is done once, and each call
 * applies only the reflection's own parts — the q̂ projection, the phase, the
 * form factor and the Debye–Waller factor. A powder line sums |F_M⊥|² over
 * every member of its family (core/magnetic/powderAverage.ts), so one
 * expansion serves every member. The arithmetic per reflection is the same,
 * operation for operation, as it was when the expansion was redone per call,
 * so the result is bit-identical.
 *
 *   F_M(h) = p · Σ_moments occ · f(s) · Σ_images T · A · [M⊥^cos + i·a·M⊥^sin] · exp[2πi(h·r − a·k·c)]
 *
 * Symbols → code: p `MAGNETIC_PREFACTOR` (2.695 fm/μ_B); occ `pm.occupancy`;
 * f(s) `fMag` = ⟨j0⟩(s) (spin-only; 1 when the ion is not tabulated); s
 * `s` (Å⁻¹), from 1/d² = hᵀG*h `inv` (Å⁻²); T `dw`, the Debye–Waller factor of
 * diffraction/structureFactor.ts; A `arm`, the two-arm factor (½ when
 * −k ≢ k, else 1); a `armSign` (+1 for H + k, −1 for H − k); M^cos `im.mCart`,
 * M^sin `im.sCart` (μ_B, Cartesian, already rotated as axial vectors
 * θ·det(R)·R·m), M⊥ = M − q̂(M·q̂) `perp`, q̂ `qhat`; r `im.p` (fractional,
 * unwrapped); k·c `im.kc`; the weight p·occ·f·T·A `w`; the six sums
 * `xr` … `zi`.
 * Units: F_M in fm (complex, Cartesian); |F_M|² `squared` in fm².
 * References: the module header. The loop over `prepared` is a hot loop.
 */
export function magneticStructureFactorEvaluator(
  structure: StructureModel,
  magnetic: MagneticModel,
  table: MagneticFormFactorTable = magneticTable,
): (h: number, k: number, l: number) => MagneticStructureFactor {
  const cell = structure.cell;
  const qFor = qCartesianFor(cell);

  // Expand each moment over the *magnetic* subgroup operations (θ-signed) when
  // the model carries them, deduplicating the crystallographic orbit; otherwise
  // fall back to the nuclear operations (legacy k = 0 / no-subgroup behaviour).
  // Expanding over the nuclear group with θ = 1 is a ferromagnetic arrangement:
  // it gives zero intensity at k ≠ 0 satellites and over-counts special positions.
  const ops = magnetic.operations ?? structure.spaceGroup.operations;
  const dedup = magnetic.operations !== undefined;

  // Two-arm propagation vectors (−k ≢ k): the coefficient of the +k satellite
  // is S = ½·(M^cos + i·M^sin) — the ½ is the two-arm factor, and the sine
  // amplitude is what makes helices/cycloids/elliptical modulations
  // representable at all. Self-conjugate k (k = 0, ½-type): S = M^cos, real,
  // and the sine amplitude is unobservable (sin(2π k·n) ≡ 0). See
  // core/magnetic/propagation.ts. The lattice phase e^{2πi k·n_g} that relates
  // the coefficients of orbit images (S_j' = θ·det R·R·S_j·e^{2πi k·n_g}) is
  // carried by the UNWRAPPED image position below: e^{2πi (H+k)·(r + n_g)}.
  const kVec = magnetic.propagation[0] ?? [0, 0, 0];
  const centrings = centringTranslations(structure.spaceGroup.operations);
  const offsets = centringOffsets(ops);
  const arm = fourierArmFactor(kVec, centrings);
  const isK0 = kVec[0] === 0 && kVec[1] === 0 && kVec[2] === 0;
  const cartesianRotation = cartesianRotationFor(cell);

  const prepared: PreparedMoment[] = [];
  for (const moment of magnetic.moments) {
    const site = structure.sites.find((st) => st.label === moment.siteLabel);
    if (!site) continue;
    const ffId = formFactorId(structure, moment.siteLabel, moment.formFactorId);
    const sinRaw = observableSin(moment, arm);
    const seen: Vec3[] | null = dedup ? [] : null;
    // A split-orbit moment (magnetic subgroup ⊂ nuclear group) expands from its
    // own orbit-representative position, not the site's asymmetric-unit one —
    // re-derived from the site's CURRENT position, so the sublattice moves with
    // the refinement instead of staying pinned where the model was built.
    const basePos = momentAnchorPosition(structure.spaceGroup.operations, ops, site.position, moment.orbitIndex, moment.position);
    // The tensor AT the representative: the site's U carried by the nuclear
    // operation g₀ that maps the asymmetric position to basePos (identity when
    // the moment sits on the asymmetric site itself). Each image below then
    // sees R·U₀·Rᵀ.
    const anisoU = site.adp.kind === "anisotropic"
      ? rotateUAniso(site.adp.uAniso, opToPosition(structure, site.position, basePos).rotation, structure.cell)
      : null;

    const images: PreparedImage[] = [];
    for (let gi = 0; gi < ops.length; gi++) {
      const op = ops[gi]!;
      const p = applyOperation(op, basePos);
      if (seen) {
        // One atom per unique position in the cell (no special-position
        // over-count). Compare by periodic distance, not a rounded string key:
        // a refined coordinate a hair off a special position (e.g. x = 0.50005)
        // puts images at 0.00005 and 0.99995 — the same atom mod 1 — and
        // rounded keys split them, over-counting the sublattice.
        const wrapped: Vec3 = [((p[0] % 1) + 1) % 1, ((p[1] % 1) + 1) % 1, ((p[2] % 1) + 1) % 1];
        const isDup = seen.some((q) => {
          for (let i = 0; i < 3; i++) {
            let dd = Math.abs(wrapped[i]! - q[i]!);
            dd = Math.min(dd, 1 - dd);
            if (dd > 1e-3) return false;
          }
          return true;
        });
        if (isDup) continue;
        seen.push(wrapped);
      }
      // Transform the moment as an axial vector in the crystal-axis frame:
      // m' = θ · det(R) · R · m (θ = time-reversal flag ±1), then convert to
      // Cartesian; each reflection projects it perpendicular to its own Q.
      // Rotate-then-project matters: the two operations do not commute for a
      // general Q. A moment given in Cartesian components turns by the
      // rotation in that frame, R_cart = M·R·M⁻¹ (the fractional R is not
      // orthogonal on oblique axes).
      const r = op.rotation;
      const axial = determinant(r) * (op.timeReversal ?? 1);
      const cartesian = moment.frame === "cartesian";
      // Crystal-axis components (along â, b̂, ĉ) turn by R on the unit axes:
      // R itself wherever the operation mixes only axes of equal length
      // (every conventional setting; unitCell.ts `rotationOnUnitAxes`).
      const rComps = cartesian ? cartesianRotation(r) : rotationOnUnitAxes(cell, r, "direct");
      const rotatedComps = rotateAxial(rComps, axial, moment.components);
      const mCart = cartesian ? rotatedComps : crystalComponentsToCartesian(cell, rotatedComps);
      let sCart: Vec3 | null = null;
      if (sinRaw) {
        // The sine part rotated by the same axial transform; a −k satellite
        // negates it (the conjugate coefficient), which is exact in floating
        // point, so the sign is applied per reflection.
        const rotatedSin = rotateAxial(rComps, axial, sinRaw);
        sCart = cartesian ? rotatedSin : crystalComponentsToCartesian(cell, rotatedSin);
      }
      // The operation's centring part c is a lattice translation of the
      // parent: the image's coefficient carries e^{−2πi k_arm·c} (k_arm = ±k
      // for the ±k satellite), so the centring copies of an F/I/C/R cell add
      // up to the nuclear-like factor Σ e^{2πi H·c} and a single-arm satellite
      // H + k needs H in the centred cell's reciprocal lattice — (½,½,½) but
      // not (³⁄₂,½,½) for MnO. Zero for a primitive parent.
      const c = offsets[gi]!;
      const kc = kVec[0]! * c[0]! + kVec[1]! * c[1]! + kVec[2]! * c[2]!;
      images.push({ p, mCart, sCart, kc, uAniso: anisoU ? rotateUAniso(anisoU, r, cell) : null });
    }
    // Thermal damping: the same Debye-Waller factor as the nuclear structure
    // factor — the magnetic scatterer is the same vibrating atom (GSAS-II and
    // FullProf damp |F_M| identically). Omitting it inflates the calculated
    // magnetic intensity at low d, biasing refined moments low. Isotropic
    // Debye–Waller is rotation-invariant; an anisotropic tensor is rotated per
    // orbit image (U′ = R·U·Rᵀ) above.
    prepared.push({
      occupancy: site.occupancy,
      ffId,
      hasFormFactor: table.has(ffId),
      bIso: site.adp.kind === "isotropic" ? site.adp.bIso : null,
      images,
    });
  }

  // Reflection-independent geometry, once: the reciprocal tensor of 1/d²
  // (inverseDSquared's coefficients, in its order).
  const A = reciprocalTensorA(cell);

  return (h, k, l) => {
    const inv = A.a11 * h * h + A.a22 * k * k + A.a33 * l * l + A.a12 * h * k + A.a13 * h * l + A.a23 * k * l;
    const d = inv <= 0 ? Infinity : 1 / Math.sqrt(inv);
    const s = d === Infinity ? 0 : 1 / (2 * d);
    const q = qFor(h, k, l);

    // Which arm is this index? The −k satellite (H − k) scatters with the
    // CONJUGATE coefficient S* = ½(M^cos − i·M^sin): the lattice phases of the
    // orbit images conjugate on their own through the index (e^{2πi(H−k)·n_g}),
    // but the representative's own sine part must be negated explicitly. An
    // index that is neither H + k nor H − k (a nuclear node of a k ≠ 0 model, a
    // higher harmonic) carries NO magnetic intensity from a single-k modulation:
    // the formula would return a meaningless partial sum there, which is exactly
    // what used to leak magnetic intensity onto the nuclear rows of a mixed
    // single-crystal dataset. The index tolerance is loose (1e-3) because
    // satellite indices in reflection files are written with few decimals.
    const armSign = isK0 ? 1 : satelliteArm(h, k, l, kVec, 1e-3, centrings);
    if (armSign === 0) return { vector: [ZERO, ZERO, ZERO], squared: 0 };
    const conjugate = arm === 0.5 && armSign === -1;

    // M⊥ = M − q̂(M·q̂) (perpendicularMoment's arithmetic, q̂ formed once).
    const qhat: Vec3 | null = norm(q) === 0 ? null : normalize(q);
    const perp = (m: Vec3): Vec3 => {
      if (!qhat) return m;
      const dm = m[0] * qhat[0] + m[1] * qhat[1] + m[2] * qhat[2];
      return [m[0] - qhat[0] * dm, m[1] - qhat[1] * dm, m[2] - qhat[2] * dm];
    };

    // F_M's three complex components, accumulated in the historical order.
    let xr = 0, xi = 0, yr = 0, yi = 0, zr = 0, zi = 0;
    for (const pm of prepared) {
      const fMag = pm.hasFormFactor ? table.j0(pm.ffId, s) : 1;
      const isoDw = pm.bIso !== null ? debyeWaller(pm.bIso, s) : null;
      for (const im of pm.images) {
        const p = im.p;
        const mPerp = perp(im.mCart);
        const phase = TWO_PI * (h * p[0] + k * p[1] + l * p[2] - armSign * im.kc);
        const cr = Math.cos(phase);
        const ci = Math.sin(phase);
        const dw = isoDw ?? anisotropicDebyeWaller(cell, im.uAniso!, h, k, l);
        const w = MAGNETIC_PREFACTOR * pm.occupancy * fMag * dw * arm;
        if (!im.sCart) {
          // Real coefficient (k = 0, self-conjugate k, or no quadrature part):
          // the historical path, kept operation-for-operation so every k = 0
          // golden stays bit-identical.
          const ax = w * mPerp[0], ay = w * mPerp[1], az = w * mPerp[2];
          xr += cr * ax; xi += ci * ax;
          yr += cr * ay; yi += ci * ay;
          zr += cr * az; zi += ci * az;
          continue;
        }
        // Complex coefficient: (M⊥^cos + i·M⊥^sin)·e^{iφ}, the sine part
        // projected by the same q̂ (both linear).
        const sc = im.sCart;
        const sPerp = perp(conjugate ? [-sc[0], -sc[1], -sc[2]] : sc);
        const cx = w * mPerp[0], sx = w * sPerp[0];
        const cy = w * mPerp[1], sy = w * sPerp[1];
        const cz = w * mPerp[2], sz = w * sPerp[2];
        xr += cx * cr - sx * ci; xi += cx * ci + sx * cr;
        yr += cy * cr - sy * ci; yi += cy * ci + sy * cr;
        zr += cz * cr - sz * ci; zi += cz * ci + sz * cr;
      }
    }

    const squared = xr * xr + xi * xi + yr * yr + yi * yi + zr * zr + zi * zi;
    return { vector: [{ re: xr, im: xi }, { re: yr, im: yi }, { re: zr, im: zi }], squared };
  };
}

/**
 * Magnetic structure factor for one reflection. Expands each moment site over
 * the space-group operations (rotating the moment by the operation's rotation
 * part). Returns both the complex vector and |F_M|². For many reflections of
 * one model, {@link magneticStructureFactorEvaluator} expands once.
 */
export function magneticStructureFactor(
  structure: StructureModel,
  magnetic: MagneticModel,
  h: number,
  k: number,
  l: number,
  table: MagneticFormFactorTable = magneticTable,
): MagneticStructureFactor {
  return magneticStructureFactorEvaluator(structure, magnetic, table)(h, k, l);
}
