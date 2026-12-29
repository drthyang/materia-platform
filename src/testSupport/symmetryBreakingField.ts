import type { Mat3, Vec3 } from "@/core/math/types";
import type { StructureModel } from "@/core/crystal/types";
import { siteMultiplicity } from "@/core/crystal/symmetry";
import { allowedPositionShifts } from "@/core/crystal/siteConstraints";
import { orthogonalizationMatrix } from "@/core/crystal/unitCell";
import type { RealisedChild } from "@/core/crystal/irreps/realisation";

const mulMV = (m: Mat3, v: Vec3): Vec3 => [
  m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
  m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
  m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
];

/**
 * A displacement field of the realised child that breaks the parent's
 * symmetry down to the child's, for an activation's starting kick: a generic
 * vector of the child's allowed displacements (its site symmetries') with the
 * parent's own (every displacement the parent's site symmetries allow, carried
 * into the child cell) and the rigid translations projected out, normalised to
 * 1 Å over the child's conventional cell (buildSymmetryModes' metric). At the
 * parent's geometry χ² is stationary along every symmetry-breaking direction,
 * so a fit started there never leaves it; the kick along this field does,
 * along all of them at once. The coefficients are fixed, so the field is
 * reproducible. Null when the child allows no displacement the parent does
 * not (it differs from the parent only in its metric).
 *
 * The order parameter of one irrep, and the child's modes by irrep, come with
 * the supercell mode basis (subgroup engine phase 4, THY-35).
 */
export function symmetryBreakingField(parent: StructureModel, child: RealisedChild): { readonly siteLabel: string; readonly axis: Vec3 }[] | null {
  const s = child.structure;
  const ops = s.spaceGroup.operations;
  const M = orthogonalizationMatrix(s.cell);
  const n = s.sites.length;
  const mult = s.sites.map((site) => siteMultiplicity(ops, site.position));
  type Field = Vec3[];
  const zero = (): Field => s.sites.map(() => [0, 0, 0] as Vec3);
  const dot = (a: Field, b: Field): number => {
    let t = 0;
    for (let j = 0; j < n; j++) {
      const ca = mulMV(M, a[j]!);
      const cb = mulMV(M, b[j]!);
      t += mult[j]! * (ca[0] * cb[0] + ca[1] * cb[1] + ca[2] * cb[2]);
    }
    return t;
  };
  const minus = (a: Field, b: Field, f: number): Field => a.map((v, j) => [v[0] - f * b[j]![0], v[1] - f * b[j]![1], v[2] - f * b[j]![2]] as Vec3);
  // What the projection removes: the parent's own displacements, and the rigid translations.
  const removed: Field[] = [];
  const add = (f: Field): void => {
    let w = f;
    for (const q of removed) w = minus(w, q, dot(w, q));
    const norm = Math.sqrt(dot(w, w));
    if (norm > 1e-9) removed.push(w.map((v) => [v[0] / norm, v[1] / norm, v[2] / norm] as Vec3));
  };
  const parentOps = parent.spaceGroup.operations;
  const PinvF = inverse3(child.basis);
  parent.sites.forEach((site) => {
    for (const b of allowedPositionShifts(parentOps, site.position).basis) {
      const f = zero();
      child.sites.forEach((o, j) => {
        if (o.parentSite !== site.label) return;
        f[j] = mulMV(PinvF, mulMV(parentOps[o.parentOperation]!.rotation, b as Vec3));
      });
      add(f);
    }
  });
  // The rigid translations the child allows: the directions every rotation of it fixes (its polar axes).
  const rotationsOnly = ops.map((op) => ({ ...op, translation: [0, 0, 0] as Vec3 }));
  for (const t of allowedPositionShifts(rotationsOnly, [0, 0, 0]).basis) add(s.sites.map(() => [t[0]!, t[1]!, t[2]!] as Vec3));
  // A generic vector of the allowed displacements: fixed, distinct, nonzero weights.
  let v = zero();
  let k = 0;
  s.sites.forEach((site, j) => {
    for (const b of allowedPositionShifts(ops, site.position).basis) {
      const c = 1 + 0.5 * Math.sin(1.7 * (k + 1) + 0.3);
      k++;
      v[j] = [v[j]![0] + c * b[0]!, v[j]![1] + c * b[1]!, v[j]![2] + c * b[2]!];
    }
  });
  for (const q of removed) v = minus(v, q, dot(v, q));
  const norm = Math.sqrt(dot(v, v));
  if (!(norm > 1e-8)) return null;
  const out: { siteLabel: string; axis: Vec3 }[] = [];
  s.sites.forEach((site, j) => {
    const a: Vec3 = [v[j]![0] / norm, v[j]![1] / norm, v[j]![2] / norm];
    if (Math.hypot(...mulMV(M, a)) > 1e-12) out.push({ siteLabel: site.label, axis: a });
  });
  return out;
}

function inverse3(m: Mat3): Mat3 {
  const [a, b, c] = m[0];
  const [d, e, f] = m[1];
  const [g, h, i] = m[2];
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  return [
    [A / det, -(b * i - c * h) / det, (b * f - c * e) / det],
    [B / det, (a * i - c * g) / det, -(a * f - c * d) / det],
    [C / det, -(a * h - b * g) / det, (a * e - b * d) / det],
  ];
}
