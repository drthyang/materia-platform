/**
 * Commensurate magnetic-supercell reflection transform + nuclear/magnetic merge.
 *
 * FullProf single-crystal magnetic refinement convention (validated against the
 * Eu₃In₂Te₄ HB-3A dataset, k = (¼,0,¼)):
 *
 *  - `<name>_nuc.int` holds the nuclear Bragg reflections, indexed in the ATOMIC
 *    (nuclear) unit cell.
 *  - `<name>_mag.int` holds the magnetic satellites, ALSO indexed in the nuclear
 *    cell as the fundamental (h k l) whose true position is (h k l) + k.
 *  - Both are converted into the magnetic **supercell** — the smallest cell in
 *    which k becomes an integer reciprocal-lattice vector — and merged into one
 *    `.int`, which is then refined against the magnetic structure in that cell.
 *
 * For an axis-diagonal commensurate k = (p₁/n₁, p₂/n₂, p₃/n₃) the supercell is
 * (n₁·a, n₂·b, n₃·c) and the reciprocal transform is componentwise:
 *
 *    nuclear   (h,k,l) → (n₁·h,       n₂·k,       n₃·l)
 *    magnetic  (h,k,l) → (n₁·h + K₁,  n₂·k + K₂,  n₃·l + K₃),   Kᵢ = nᵢ·kᵢ  (integer)
 *
 * so the nuclear reflections land on supercell nodes that are multiples of nᵢ and
 * the satellites sit at the integer propagation vector K = (K₁,K₂,K₃) away.
 * Non-axis-diagonal k (a k with a general off-diagonal supercell) is out of scope
 * here — it would need a full 3×3 supercell matrix; such a k throws.
 */

import type { SingleCrystalDataset, SingleCrystalReflection } from "@/core/diffraction/types";
import type { AtomSite, StructureModel } from "@/core/crystal/types";
import type { RefinementParameter, ParameterBinding } from "@/core/refinement/types";
import type { MagneticModel, MagneticMoment } from "@/core/magnetic/types";
import { adpForOperation } from "@/core/crystal/adp";
import { parseSymmetryOperation, equivalentImages } from "@/core/crystal/symmetry";
import { componentDenominator, kDenominators, kFraction, readK, sameK } from "@/core/magnetic/propagation";
import { vectorText } from "@/core/export/fullprofInt";
import { crystalComponentsToCartesian } from "@/core/magnetic/moment";
import type { Vec3 } from "@/core/math/types";

/** The supercell multiplicity + integer propagation vector for a commensurate k. */
export interface MagneticSupercell {
  /** Cell multiplication factors (nᵢ) — the supercell is (n₁a, n₂b, n₃c). */
  readonly multiplicity: readonly [number, number, number];
  /** k expressed in the supercell: integer reciprocal-lattice vector Kᵢ = nᵢ·kᵢ. */
  readonly kInteger: readonly [number, number, number];
}

/**
 * Resolve the magnetic supercell of a commensurate, axis-diagonal propagation
 * vector. Throws when a component is not commensurate within `maxDenominator`.
 *
 * The commensurability decision itself lives in `magnetic/propagation.ts` — one
 * resolver shared with every other supercell consumer, so the 3D view, mCIF
 * export, and this transform can never disagree about whether a given k has a
 * finite cell. Throwing (rather than approximating) is this path's own policy:
 * a supercell `.int` transform has no meaningful incommensurate answer.
 */
export function magneticSupercell(k: Vec3, maxDenominator = 12, tol = 1e-4): MagneticSupercell {
  const options = { maxDenominator, tolerance: tol };
  const resolved = kDenominators(k, options);
  if (!resolved) {
    const bad = k.find((c) => componentDenominator(c, options) === null);
    throw new Error(`magneticSupercell: k component ${bad} is not commensurate with a denominator ≤ ${maxDenominator}`);
  }
  return { multiplicity: resolved.denominators, kInteger: resolved.kInteger };
}

/** Transform one nuclear-cell reflection into the supercell (optionally + K): whole indices, with no number of a propagation vector. */
function toSupercell(given: SingleCrystalReflection, cell: MagneticSupercell, satellite: boolean): SingleCrystalReflection {
  const { kIndex: _k, ...r } = given as SingleCrystalReflection & { readonly kIndex?: number };
  const [n1, n2, n3] = cell.multiplicity;
  const [k1, k2, k3] = satellite ? cell.kInteger : [0, 0, 0];
  return {
    ...r,
    h: n1 * r.h + k1,
    k: n2 * r.k + k2,
    l: n3 * r.l + k3,
  };
}

const whole = (x: number): boolean => Math.abs(x - Math.round(x)) < 1e-6;

/** One index of a satellite as the supercell reads it: the fraction it is written as (kFraction: 0.3333 is ⅓), or as it is. */
const asFraction = (x: number): number => { const r = kFraction(x); return "value" in r ? r.value : x; };

/**
 * The magnetic reflections as the fundamentals H of satellites at H + k. A row
 * of whole indices is one already, as a magnetic file of one k indexes it; a
 * satellite at its real indices q gives H = q − k, or, at −k, its Friedel
 * opposite −q at +k (the same magnetic intensity). Rows of another k, or
 * numbered for several vectors of a file's list, are refused: the supercell is
 * of one k.
 */
function fundamentalsOf(reflections: readonly SingleCrystalReflection[], k: Vec3): SingleCrystalReflection[] {
  const numbers = new Set(reflections.flatMap((r) => { const n = (r as { readonly kIndex?: number }).kIndex; return n === undefined ? [] : [n]; }));
  if (numbers.size > 1) throw new Error(`The magnetic reflections are of ${numbers.size} propagation vectors (numbers ${[...numbers].sort((a, b) => a - b).join(", ")} of their file's list), and the supercell is built for one k. Load the satellites of one k at a time.`);
  // Fundamentals (whole indices) and satellites at their real indices in one set: the whole rows are not of this k's indexing (a row at
  // k = 0, or of another vector of the file's list), and nothing tells them apart.
  const satellite = reflections.find((r) => ![r.h, r.k, r.l].every(whole));
  const fundamental = reflections.find((r) => [r.h, r.k, r.l].every(whole));
  if (satellite && fundamental) throw new Error(`(${fundamental.h}, ${fundamental.k}, ${fundamental.l}) has whole indices beside satellites at their real indices, such as (${satellite.h}, ${satellite.k}, ${satellite.l}): it is a reflection at k = 0 or of another vector of the file's list, not a satellite of k = ${vectorText(k)}, and the supercell is built for that k. Load the satellites of one k at a time.`);
  return reflections.map((r) => {
    if ([r.h, r.k, r.l].every(whole)) return r;
    const q = [asFraction(r.h), asFraction(r.k), asFraction(r.l)] as const;
    const plus = [q[0] - k[0], q[1] - k[1], q[2] - k[2]];
    const minus = [-q[0] - k[0], -q[1] - k[1], -q[2] - k[2]];
    const H = plus.every(whole) ? plus : minus.every(whole) ? minus : null;
    if (!H) throw new Error(`(${r.h}, ${r.k}, ${r.l}) is not a satellite of k = ${vectorText(k)}, and the supercell is built for that k. Load the satellites of one k at a time.`);
    return { ...r, h: Math.round(H[0]!) + 0, k: Math.round(H[1]!) + 0, l: Math.round(H[2]!) + 0 };
  });
}

/**
 * Merge a nuclear + magnetic reflection pair (both indexed in the nuclear cell)
 * into a single dataset in the magnetic supercell: nuclear reflections mapped to
 * their supercell nodes, magnetic satellites mapped to `nuclear-node + K`. The
 * nuclear block precedes the magnetic block. The result is a plain single-crystal
 * `.int`-style dataset ready for a magnetic structure refinement in the supercell.
 *
 * k is read as the fraction each component is written as (kFraction: 0.3333 is
 * ⅓, 0.50001 is refused), and so are the satellites' indices. `centrings`, the
 * centring translations of the structure's cell where the caller knows them,
 * only words the refusal of a whole-number k.
 */
export function mergeToMagneticSupercell(
  nuclear: SingleCrystalDataset,
  magnetic: SingleCrystalDataset,
  written: Vec3,
  id = `${nuclear.id}-magcell`,
  name = `${nuclear.name} (magnetic supercell)`,
  centrings?: readonly Vec3[],
): { dataset: SingleCrystalDataset; supercell: MagneticSupercell } {
  const read = readK(written);
  if ("refused" in read) throw new Error(`k = ${vectorText(written)}: ${read.refused}`);
  const { k } = read;
  // A whole-number k: its satellites' whole indices cannot be told from fundamentals. In a primitive cell, or where k·t is whole for
  // every centring translation t, it is a reciprocal lattice vector of the cell; in a centred cell otherwise (I, (0, 0, 1)) it is an
  // order of its own, which the supercell fit does not model yet. Refused either way.
  if (k.every((c) => c === Math.round(c))) {
    if (!centrings) throw new Error(`k = ${vectorText(k)} is a whole-number k: refused.`);
    const lattice = centrings.every((t) => whole(k[0] * t[0]! + k[1] * t[1]! + k[2] * t[2]!));
    throw new Error(lattice
      ? `k = ${vectorText(k)} is a reciprocal lattice vector of this cell: its satellites fall on the nuclear reflections, and there is no magnetic supercell to build for it.`
      : `k = ${vectorText(k)} on this centred cell describes an order the supercell fit does not model yet: refused.`);
  }
  // The magnetic file's own k is the one its reflections are satellites of (the owner's rule, 2026-12-22): its one k, or one of the
  // k list it gave (as the supercell reads them: 0.3333 is ⅓). Another is refused.
  const own = magnetic.propagation;
  if (own && !sameK(own, k)) {
    throw new Error(`The magnetic file gives k = ${vectorText(own)}, and the supercell was asked for k = ${vectorText(k)}: its reflections are satellites of the file's k. Build the supercell for that k.`);
  }
  const list = magnetic.kVectors;
  if (!own && list && list.length > 0 && !list.some((v) => sameK(v, k))) {
    throw new Error(`The magnetic file's k list is ${list.map(vectorText).join(", ")}, and the supercell was asked for k = ${vectorText(k)}: its reflections are satellites of those. Build the supercell for one of them.`);
  }
  const supercell = magneticSupercell(k);
  const reflections: SingleCrystalReflection[] = [
    ...nuclear.reflections.map((r) => toSupercell(r, supercell, false)),
    ...fundamentalsOf(magnetic.reflections, k).map((r) => toSupercell(r, supercell, true)),
  ];
  return { dataset: { id, name, radiation: nuclear.radiation, reflections }, supercell };
}

/** One atom of the expanded supercell, traceable to its origin. */
export interface SupercellReplica {
  /** The replica's unique label in the supercell structure. */
  readonly label: string;
  /** The base-cell asymmetric-unit site this replica descends from. */
  readonly parent: string;
  /** Integer base-cell offset L = (l₁,l₂,l₃) of the replica's cell. */
  readonly offset: readonly [number, number, number];
}

export interface SupercellExpansion {
  readonly structure: StructureModel;
  readonly supercell: MagneticSupercell;
  readonly replicas: readonly SupercellReplica[];
}

/**
 * Expand a nuclear structure into the magnetic supercell of a commensurate k —
 * an EXACT geometric regrouping with no physical change: the cell is multiplied
 * by (n₁,n₂,n₃), every site's full crystallographic orbit is made explicit, and
 * each orbit atom is replicated once per base-cell offset L at position
 * ((r+L)ᵢ/nᵢ). The supercell is expressed in P1 (all atoms explicit) so the
 * structure-factor sum is literally the base-cell sum regrouped:
 * F_super(n₁h, n₂k, n₃l) = N·F_base(h,k,l) with N = n₁n₂n₃, and F_super vanishes
 * identically at satellite-only nodes (no nuclear superstructure). Positions and
 * occupancies are copied; an anisotropic ADP is turned by the operation of each
 * image, as the base cell's sum turns it (its U^ij are the same numbers in the
 * larger cell: a*ᵢ/nᵢ meets nᵢ·hᵢ) — the "magnetic ions exactly where
 * the nuclear structure has them" requirement of the two-phase practice, where
 * the nuclear scaffold stays frozen during the magnetic refinement.
 *
 * LABELS: site, orbit image, then the three offsets run together, each in as
 * many digits as the largest needs ("Fe1_1_203"; "Fe1_1_000110" for (0,1,10)):
 * no two replicas share one, so each has its own moment.
 *
 * SCALE: with |F_super|² = N²·|F_base|², a refinement against the merged
 * supercell dataset converges to scale k_super = k_base/N². The SAME factor N
 * multiplies the magnetic structure factor (the supercell moment sum is the
 * base-cell k-Fourier sum regrouped), so the single shared nuclear+magnetic
 * scale survives the setting change unchanged in form.
 */
export function expandStructureToSupercell(structure: StructureModel, k: Vec3): SupercellExpansion {
  const supercell = magneticSupercell(k);
  const [n1, n2, n3] = supercell.multiplicity;
  const sites: AtomSite[] = [];
  const replicas: SupercellReplica[] = [];
  const digits = String(Math.max(n1, n2, n3) - 1).length;
  for (const site of structure.sites) {
    const orbit = equivalentImages(structure.spaceGroup.operations, site.position);
    orbit.forEach(({ position: pos, operation }, oi) => {
      const adp = adpForOperation(site.adp, operation.rotation, structure.cell);
      for (let l1 = 0; l1 < n1; l1++) for (let l2 = 0; l2 < n2; l2++) for (let l3 = 0; l3 < n3; l3++) {
        const label = `${site.label}_${oi + 1}_${[l1, l2, l3].map((l) => String(l).padStart(digits, "0")).join("")}`;
        sites.push({
          ...site,
          label,
          adp,
          position: [(pos[0]! + l1) / n1, (pos[1]! + l2) / n2, (pos[2]! + l3) / n3],
          multiplicity: 1,
        });
        replicas.push({ label, parent: site.label, offset: [l1, l2, l3] });
      }
    });
  }
  // The riding rules and distance restraints name the base cell's atoms, which the supercell does not have under those labels.
  const { riding: _riding, restraints: _restraints, ...rest } = structure;
  return {
    structure: {
      ...rest,
      id: `${structure.id}-super`,
      name: `${structure.name || structure.id} (magnetic supercell ${n1}×${n2}×${n3})`,
      cell: { ...structure.cell, a: structure.cell.a * n1, b: structure.cell.b * n2, c: structure.cell.c * n3 },
      spaceGroup: { hermannMauguin: "P 1", operations: [parseSymmetryOperation("x,y,z")] },
      sites,
    },
    supercell,
    replicas,
  };
}

/** One modulated magnetic sublattice: a base-cell site, its moment direction, and phase. */
export interface ModulatedIon {
  /** Base-cell (parent) site label carrying the moment, e.g. "Eu1". */
  readonly site: string;
  /** Moment direction in BASE-cell crystal-axis components (any length). */
  readonly direction: Vec3;
  /** Modulation phase φ (radians) in m(L) = m₀·d̂·cos(2πk·L + φ). Default 0.
   *  For k = ¼: φ = 0 gives the node pattern (+,0,−,0); φ = π/4 the equal-moment
   *  (+,+,−,−) pattern. */
  readonly phase?: number;
}

export interface ModulatedMomentBuild {
  readonly magnetic: MagneticModel;
  readonly params: RefinementParameter[];
  readonly bindings: ParameterBinding[];
}

/**
 * Build the k-modulated moment model on an expanded supercell: ONE refinable
 * amplitude per sublattice drives every replica of its parent site through a
 * per-replica `momentBasis` = d̂ · cos(2πk·L + φ) — the careful treatment of the
 * two-phase practice, where replica moments are tied by the k-modulation rather
 * than refined independently (the parameter count stays that of the base-cell
 * description). Directions are given in base-cell crystal components; they are
 * converted to a unit-µB Cartesian direction and re-expressed in the supercell
 * basis, so the amplitude parameter reads directly in µ_B.
 *
 * The model carries no symmetry operations (the supercell is P1 with every
 * moment explicit), so the magnetic structure factor sums the replicas as-is.
 * All amplitude parameters start FIXED (free them to refine), mirroring
 * buildMagneticModel's convention.
 */
export function buildModulatedMomentModel(
  expansion: SupercellExpansion,
  k: Vec3,
  ions: readonly ModulatedIon[],
  moment0 = 1,
): ModulatedMomentBuild {
  const { structure, replicas } = expansion;
  const moments: MagneticMoment[] = [];
  const params: RefinementParameter[] = [];
  const bindings: ParameterBinding[] = [];
  const magId = `${structure.id}-mag`;

  for (const ion of ions) {
    const mine = replicas.filter((r) => r.parent === ion.site);
    if (mine.length === 0) throw new Error(`buildModulatedMomentModel: no replicas of site "${ion.site}" in the supercell`);
    // Unit-µB direction. Moment crystal components are along the NORMALIZED axes
    // (â, b̂, ĉ — moment.ts convention), which are identical for the base cell
    // and its axis-diagonal supercell, so the components carry over unchanged;
    // only the Cartesian normalisation to 1 µ_B is applied.
    const cart = crystalComponentsToCartesian(structure.cell, ion.direction);
    const mag = Math.hypot(...cart);
    if (!(mag > 0)) throw new Error(`buildModulatedMomentModel: zero direction for site "${ion.site}"`);
    const dSuper: Vec3 = [ion.direction[0]! / mag, ion.direction[1]! / mag, ion.direction[2]! / mag];
    const phase = ion.phase ?? 0;

    const id = `modAmp_${ion.site}`;
    params.push({ id, label: `${ion.site} amplitude (µB)`, kind: "momentMode", value: moment0, initialValue: moment0, min: -12, max: 12, fixed: true });
    for (const r of mine) {
      const [l1, l2, l3] = r.offset;
      const c = Math.cos(2 * Math.PI * (k[0]! * l1 + k[1]! * l2 + k[2]! * l3) + phase);
      moments.push({ siteLabel: r.label, frame: "crystallographic", components: [0, 0, 0] });
      bindings.push({
        parameterId: id,
        kind: "momentMode",
        targetId: magId,
        targetKey: r.label,
        momentBasis: [dSuper[0]! * c, dSuper[1]! * c, dSuper[2]! * c],
      });
    }
  }

  return {
    magnetic: { id: magId, structureId: structure.id, propagation: [[0, 0, 0]], moments },
    params,
    bindings,
  };
}
