/**
 * Two coupled order parameters, for tests of the subgroup engine: the isotropy
 * subgroup of a superposition is the intersection of the isotropy subgroups,
 * and the domain of the second order parameter that is combined changes the
 * result, so every domain choice is made explicit.
 */

import type { FactorGroup } from "@/core/crystal/irreps/factorGroup";
import type { SubgroupIdentity } from "@/core/crystal/isotropyTree";
import { nameChild, keepsConventionalCell } from "@/core/crystal/irreps/childSetting";
import { indexSplit, type IndexSplit } from "@/core/crystal/irreps/isotropy";

/** One child of two coupled order parameters, for one choice of the second one's domain. */
export interface CoupledChild {
  readonly elements: readonly number[];
  /** The element g that carries the second isotropy subgroup to the domain combined: H₁ ∩ gH₂g⁻¹ (its operation, translations modulo T″). */
  readonly domain: { readonly element: number; readonly xyz: string };
  /** How many of the second subgroup's distinct conjugates give this class. */
  readonly domainChoices: number;
  readonly index: IndexSplit;
  readonly cellMultiplying: boolean;
  readonly identity: SubgroupIdentity;
}

const conjugate = (group: FactorGroup, g: number, H: readonly number[]): number[] =>
  H.map((h) => group.table[group.table[g]![h]!]![group.inverse[g]!]!).sort((a, b) => a - b);

/**
 * The children of two coupled order parameters with isotropy subgroups H₁
 * and H₂ (factor-group elements): H₁ ∩ gH₂g⁻¹ for every distinct conjugate
 * of H₂, one entry per conjugacy class of the result, the domain choice that
 * first gave it recorded, smallest index first.
 */
export function coupledIsotropy(group: FactorGroup, H1: readonly number[], H2: readonly number[]): CoupledChild[] {
  const F = group.elements.length;
  const in1 = new Uint8Array(F);
  for (const h of H1) in1[h] = 1;
  const seen = new Set<string>();
  const classes = new Map<string, { elements: number[]; g: number; count: number }>();
  const canonical = (K: readonly number[]): string => {
    let best: string | null = null;
    for (let g = 0; g < F; g++) {
      const k = conjugate(group, g, K).join(",");
      if (best === null || k < best) best = k;
    }
    return best!;
  };
  for (let g = 0; g < F; g++) {
    const C = conjugate(group, g, H2);
    const key = C.join(",");
    if (seen.has(key)) continue;
    seen.add(key);
    const K = C.filter((x) => in1[x]);
    const c = canonical(K);
    const cur = classes.get(c);
    if (cur) cur.count++;
    else classes.set(c, { elements: K, g, count: 1 });
  }
  return [...classes.values()]
    .map(({ elements, g, count }) => ({
      elements,
      domain: { element: g, xyz: group.operations[g]!.xyz },
      domainChoices: count,
      index: indexSplit(group, elements),
      cellMultiplying: !keepsConventionalCell(group, elements),
      identity: nameChild(group, elements),
    }))
    .sort((a, b) => b.elements.length - a.elements.length);
}
