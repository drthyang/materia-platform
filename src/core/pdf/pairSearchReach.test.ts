/**
 * THY-126: the pair search's reach, proved against a brute-force search.
 *
 * A pair (i, j, T) lies within rMax when |c_j + T − c_i| ≤ rMax, with
 * T = t₁a + t₂b + t₃c. Its translation index along axis k is
 * t_k = a*_k·(c_i + r − c_j) for some |r| ≤ rMax, so
 *   |t_k| ≤ |a*_k|·rMax + |x_i,k − x_j,k|,
 * the second term the two atoms' fractional-coordinate difference. The
 * brute-force search below tiles every translation up to
 * ⌈|a*_k|·rMax + spread_k⌉ + 1 on each axis (spread_k: the listed atoms'
 * largest coordinate difference along k), which holds every pair by that
 * bound. Each pair search must find exactly the same pairs, with the same r.
 */
import { describe, expect, it } from "vitest";
import type { UnitCell } from "@/core/crystal/types";
import type { Vec3 } from "@/core/math/types";
import type { ExpandedAtom } from "@/core/diffraction/structureFactor";
import { expandStructureAtoms } from "@/core/diffraction/structureFactor";
import { orthogonalizationMatrix, reciprocalMetricTensor, fractionalToCartesian } from "@/core/crystal/unitCell";
import { mulVec } from "@/core/math/mat3";
import { enumeratePairs, pairSearchPositions, streamPairs } from "@/core/pdf/pairEnumerator";
import { enumerateSpinPairs } from "@/core/magnetic/mpdf";
import { gata4se8PdfExample } from "@/examples/gata4se8Pdf";
import { mn3gaPowgenExample } from "@/examples/mn3gaPowgen";
import { parseCif } from "@/parsers/cif";

/** P6₃/mmc's 24 operations, written out so the orbit is the one a CIF gives. */
const P63_MMC = [
  "x,y,z", "-y,x-y,z", "-x+y,-x,z", "-x,-y,z+1/2", "y,-x+y,z+1/2", "x-y,x,z+1/2",
  "y,x,-z", "x-y,-y,-z", "-x,-x+y,-z", "-y,-x,-z+1/2", "-x+y,y,-z+1/2", "x,x-y,-z+1/2",
  "-x,-y,-z", "y,-x+y,-z", "x-y,x,-z", "x,y,-z+1/2", "-y,x-y,-z+1/2", "-x+y,-x,-z+1/2",
  "-y,-x,z", "-x+y,y,z", "x,x-y,z", "y,x,z+1/2", "x-y,-y,z+1/2", "-x,-x+y,z+1/2",
];

/** A layered hexagonal cell, long along c, with one atom on a general position near the cell's top. */
function layeredHexagonal() {
  return parseCif(
    [
      "data_layered",
      "_cell_length_a 3.0", "_cell_length_b 3.0", "_cell_length_c 20.0",
      "_cell_angle_alpha 90", "_cell_angle_beta 90", "_cell_angle_gamma 120",
      "_symmetry_space_group_name_H-M 'P 63/m m c'",
      "loop_", "_symmetry_equiv_pos_as_xyz", ...P63_MMC.map((o) => `'${o}'`),
      "loop_", "_atom_site_label", "_atom_site_type_symbol", "_atom_site_fract_x", "_atom_site_fract_y", "_atom_site_fract_z",
      "_atom_site_occupancy", "_atom_site_U_iso_or_equiv",
      "A Fe 0.93 0.08 0.97 1 0.01",
    ].join("\n"),
  );
}

/** Every pair within rMax as "i j r", sorted, by a search whose reach is the exact bound above. */
function bruteForce(cell: UnitCell, positions: readonly Vec3[], rMax: number): string[] {
  const M = orthogonalizationMatrix(cell);
  const placed = pairSearchPositions(positions).positions;
  const cart = placed.map((p) => fractionalToCartesian(cell, p));
  const gStar = reciprocalMetricTensor(cell);
  const n = [0, 1, 2].map((k) => {
    const xs = placed.map((p) => p[k]!);
    const spread = Math.max(...xs) - Math.min(...xs);
    return Math.ceil(Math.sqrt(gStar[k]![k]!) * rMax + spread) + 1;
  });
  const out: string[] = [];
  const rMaxSq = rMax * rMax;
  for (let t1 = -n[0]!; t1 <= n[0]!; t1++) {
    for (let t2 = -n[1]!; t2 <= n[1]!; t2++) {
      for (let t3 = -n[2]!; t3 <= n[2]!; t3++) {
        // The same expressions as the pair searches, so r is bit-identical.
        const T = mulVec(M, [t1, t2, t3]);
        for (let i = 0; i < cart.length; i++) {
          const ci = cart[i]!;
          for (let j = 0; j < cart.length; j++) {
            const cj = cart[j]!;
            const dx = cj[0] + T[0] - ci[0];
            const dy = cj[1] + T[1] - ci[1];
            const dz = cj[2] + T[2] - ci[2];
            const r2 = dx * dx + dy * dy + dz * dz;
            if (r2 <= 1e-10 || r2 > rMaxSq) continue;
            out.push(`${i} ${j} ${Math.sqrt(r2)}`);
          }
        }
      }
    }
  }
  return out.sort();
}

function objectPairs(cell: UnitCell, atoms: readonly ExpandedAtom[], rMax: number): string[] {
  return enumeratePairs(cell, atoms, rMax).map((p) => `${p.i} ${p.j} ${p.rij}`).sort();
}

function compactPairs(cell: UnitCell, atoms: readonly ExpandedAtom[], rMax: number): string[] {
  const out: string[] = [];
  streamPairs(cell, atoms, rMax).forEachChunk((c) => {
    for (let k = 0; k < c.length; k++) out.push(`${c.i[k]} ${c.j[k]} ${c.r[k]}`);
  });
  return out.sort();
}

function spinPairs(cell: UnitCell, positions: readonly Vec3[], rMax: number): string[] {
  return enumerateSpinPairs(cell, positions, rMax).map((p) => `${p.i} ${p.j} ${p.rij}`).sort();
}

/** How many brute-force pairs a search lacks, and how many it has that brute force does not. */
function difference(found: readonly string[], truth: readonly string[]): { missing: number; extra: number } {
  const count = new Map<string, number>();
  for (const k of truth) count.set(k, (count.get(k) ?? 0) + 1);
  let extra = 0;
  for (const k of found) {
    const c = count.get(k) ?? 0;
    if (c > 0) count.set(k, c - 1);
    else extra++;
  }
  let missing = 0;
  for (const c of count.values()) missing += c;
  return { missing, extra };
}

function atomAt(position: Vec3, element = "Fe"): ExpandedAtom {
  return { position, occupancy: 1, element, adp: { kind: "isotropic", bIso: 0.5 } };
}

function expectAllPairs(cell: UnitCell, atoms: readonly ExpandedAtom[], rMax: number): void {
  const positions = atoms.map((a) => a.position);
  const truth = bruteForce(cell, positions, rMax);
  expect(truth.length).toBeGreaterThan(0);
  expect(difference(objectPairs(cell, atoms, rMax), truth)).toEqual({ missing: 0, extra: 0 });
  expect(difference(compactPairs(cell, atoms, rMax), truth)).toEqual({ missing: 0, extra: 0 });
  expect(difference(spinPairs(cell, positions, rMax), truth)).toEqual({ missing: 0, extra: 0 });
}

describe("the pair search finds every pair within rMax (THY-126)", () => {
  it("GaTa₄Se₈ (the PDF demo), to 30 Å", () => {
    const s = gata4se8PdfExample().structure;
    expectAllPairs(s.cell, expandStructureAtoms(s), 30);
  });

  it("Mn₃Ga (the POWGEN demo), to 30 Å", () => {
    const s = mn3gaPowgenExample().structure;
    expectAllPairs(s.cell, expandStructureAtoms(s), 30);
  });

  it("GaTa₄Se₈ at its demo window's end, 28 Å", () => {
    const s = gata4se8PdfExample().structure;
    expectAllPairs(s.cell, expandStructureAtoms(s), 28);
  });

  it("a layered hexagonal cell (a = 3, c = 20 Å): its orbit spreads over 2.44 cells along c, more than the usual count reaches", () => {
    // Before THY-126 the searches lost 504 of 26 928 pairs here.
    const s = layeredHexagonal();
    const atoms = expandStructureAtoms(s);
    const zs = atoms.map((a) => a.position[2]);
    expect(Math.max(...zs) - Math.min(...zs)).toBeCloseTo(2.44, 6);
    expectAllPairs(s.cell, atoms, 12);
  });

  it("a cubic cell with two atoms near opposite corners of the listed box", () => {
    // Before THY-126: 6 of 142 pairs lost at 10.55 Å, none at 10 Å.
    const cell: UnitCell = { a: 5, b: 5, c: 5, alpha: 90, beta: 90, gamma: 90 };
    const atoms = [atomAt([-0.95, -0.95, -0.95]), atomAt([1.95, 1.95, 1.95])];
    expectAllPairs(cell, atoms, 10);
    expectAllPairs(cell, atoms, 10.55);
  });

  it("a skewed triclinic cell with atoms spread over the listed box", () => {
    const cell: UnitCell = { a: 4, b: 5.5, c: 7, alpha: 63, beta: 118, gamma: 71 };
    expectAllPairs(cell, [atomAt([-0.9, 0.1, 1.9]), atomAt([1.9, -0.9, -0.8]), atomAt([0.5, 1.8, 0.2])], 12);
  });
});
