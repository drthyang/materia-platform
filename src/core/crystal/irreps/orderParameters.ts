/**
 * The irreps a child group allows, the inverse query (Bilbao's Get_irreps;
 * docs/research/SUBGROUP_ENGINES.md §3.3, §3.5; Campbell et al. 2006 §4.3–4.6;
 * Stokes, van Orden & Campbell 2016): for a subgroup S, every physically
 * irreducible representation with n_j = (1/|S|) Σ_{x∈S} χ_j(x) > 0 — n_j is the
 * dimension of the subspace S fixes — with that subspace (the order-parameter
 * direction S allows) and its isotropy subgroup, a supergroup of S, equal to S
 * exactly when the irrep reaches S alone.
 */

import type { FactorGroup } from "@/core/crystal/irreps/factorGroup";
import { directionSymbol } from "@/core/crystal/irreps/isotropy";
import type { PhysicalIrrep, StarIrreps } from "@/core/crystal/irreps/spaceGroupIrreps";
import { symmetricEigenDecomposition } from "@/core/math/linalg";

/** An irrep a child allows. */
export interface AllowedIrrep {
  /** The star's label and the irrep's ("X irrep 3 of 10"). */
  readonly starLabel: string;
  readonly irrep: PhysicalIrrep;
  /** n_j: the dimension of the subspace the child fixes. */
  readonly multiplicity: number;
  /** The direction the child allows, in symbols ("(a,0,0)"). */
  readonly direction: string;
  /** Its isotropy subgroup's elements (a supergroup of the child). */
  readonly isotropyElements: readonly number[];
  /** True when the irrep alone lowers the parent to the child (its isotropy subgroup is the child). */
  readonly reachesChild: boolean;
}

/** The subspace of a representation the elements fix: the null space of Σ (D(x) − I)ᵀ(D(x) − I). */
function fixedSubspace(pir: PhysicalIrrep, elements: readonly number[]): number[][] {
  const n = pir.dim;
  const M = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (const x of elements) {
    const D = pir.matrices[x]!;
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        let s = 0;
        for (let k = 0; k < n; k++) s += (D[k * n + i]! - (k === i ? 1 : 0)) * (D[k * n + j]! - (k === j ? 1 : 0));
        M[i]![j]! += s;
      }
    }
  }
  const { values, vectors } = symmetricEigenDecomposition(M);
  const out: number[][] = [];
  for (let k = 0; k < n; k++) if (Math.abs(values[k]!) < 1e-8 * n * Math.max(1, elements.length)) out.push(vectors.map((row) => row[k]!));
  return out;
}

/** The elements that fix every vector of the subspace. */
function pointwiseStabilizer(group: FactorGroup, pir: PhysicalIrrep, basis: readonly number[][]): number[] {
  const n = pir.dim;
  const out: number[] = [];
  for (let f = 0; f < group.elements.length; f++) {
    const D = pir.matrices[f]!;
    const ok = basis.every((b) => {
      for (let i = 0; i < n; i++) {
        let s = 0;
        for (let j = 0; j < n; j++) s += D[i * n + j]! * b[j]!;
        if (Math.abs(s - b[i]!) > 1e-7) return false;
      }
      return true;
    });
    if (ok) out.push(f);
  }
  return out;
}

/**
 * The irreps a child group S (factor-group elements) allows, over the given
 * stars: every physically irreducible representation with n_j > 0 except the
 * identity irrep, with the direction S allows and whether that irrep alone
 * reaches S. Ordered by star, then irrep.
 */
export function irrepsFor(group: FactorGroup, stars: readonly StarIrreps[], elements: readonly number[]): AllowedIrrep[] {
  const out: AllowedIrrep[] = [];
  const S = [...elements].sort((a, b) => a - b);
  for (const star of stars) {
    for (const pir of star.physical) {
      // The identity irrep: every character equals the dimension 1.
      if (pir.dim === 1 && pir.characters.every((c) => Math.abs(c - 1) < 1e-9)) continue;
      let sum = 0;
      for (const x of S) sum += pir.characters[x]!;
      const multiplicity = Math.round(sum / S.length);
      if (Math.abs(sum / S.length - multiplicity) > 1e-6) throw new Error(`irrepsFor: n_j = ${sum / S.length} is not an integer for ${pir.label}`);
      if (multiplicity <= 0) continue;
      const basis = fixedSubspace(pir, S);
      if (basis.length !== multiplicity) throw new Error(`irrepsFor: the fixed subspace of ${pir.label} has dimension ${basis.length}, n_j = ${multiplicity}`);
      const iso = pointwiseStabilizer(group, pir, basis);
      out.push({
        starLabel: star.star.label,
        irrep: pir,
        multiplicity,
        direction: directionSymbol(basis),
        isotropyElements: iso,
        reachesChild: iso.length === S.length,
      });
    }
  }
  return out;
}
