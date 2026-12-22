/**
 * How far a refinement cycle moved the atoms (THY-128, option 4): the reading
 * every structural problem hands the engine (`RefinementProblem.atomMove`),
 * built here once from what the problem itself applies, `applyParameters` on
 * each phase with that phase's bindings. Whatever places an atom counts:
 * coordinates, symmetry and distortion modes (`positionShift`), a riding
 * group's torsion. It reads the model and changes nothing.
 */

import type { StructureModel } from "@/core/crystal/types";
import type { ParameterBinding, ParameterKind, RefinementParameter } from "@/core/refinement/types";
import type { RefinementProblem } from "@/core/refinement/engine";
import { resolveTies } from "@/core/refinement/constraints";
import { orthogonalizationMatrix } from "@/core/crystal/unitCell";
import { inverse } from "@/core/math/mat3";
import type { Mat3 } from "@/core/math/types";
import { ATOM_MOVE_WARNING } from "@/core/diagnostics/thresholds";
import { applyParameters } from "@/core/workflow/apply";

/** The kinds of row that place atoms. */
const PLACES_ATOMS: ReadonlySet<ParameterKind> = new Set<ParameterKind>(["atomX", "atomY", "atomZ", "positionShift", "ridingTorsion"]);

/** One phase of a problem: its structure and the bindings that act on it. */
export interface AtomMovePhase {
  readonly structure: StructureModel;
  readonly bindings: readonly ParameterBinding[];
}

/**
 * The site that lies farthest from where it was, and that distance (Å),
 * between two placements of one structure (the same sites in the same order).
 * The distance is Cartesian in `after`'s cell, between the fractional
 * positions, with lattice translations removed: the shortest of the images. A
 * cell that changed under an atom at the same fractional position has not
 * moved it. Undefined for a structure with no site.
 */
export function largestAtomMove(before: StructureModel, after: StructureModel): { atom: string; distance: number } | undefined {
  const M = orthogonalizationMatrix(after.cell);
  // The reciprocal axes' lengths |a*ᵢ| (the rows of M⁻¹): an image n within a distance R has |nᵢ + dᵢ| ≤ R·|a*ᵢ|, which bounds the search.
  const Mi = inverse(M as unknown as Mat3);
  const recip = [0, 1, 2].map((i) => Math.hypot(Mi[i]![0]!, Mi[i]![1]!, Mi[i]![2]!));
  const length = (f: readonly number[]): number => {
    const c = [0, 1, 2].map((r) => M[r]![0]! * f[0]! + M[r]![1]! * f[1]! + M[r]![2]! * f[2]!);
    return Math.hypot(c[0]!, c[1]!, c[2]!);
  };
  let worst: { atom: string; distance: number } | undefined;
  for (let i = 0; i < after.sites.length; i++) {
    const a = after.sites[i]!;
    const b = before.sites[i];
    if (!b) continue;
    const d = [0, 1, 2].map((k) => {
      const f = a.position[k]! - b.position[k]!;
      return f - Math.round(f);
    });
    // The nearest lattice image, exactly, in any cell: from the 27 nearest a bound R, then every image the metric allows within R.
    let distance = Number.POSITIVE_INFINITY;
    for (let n0 = -1; n0 <= 1; n0++) for (let n1 = -1; n1 <= 1; n1++) for (let n2 = -1; n2 <= 1; n2++) distance = Math.min(distance, length([d[0]! + n0, d[1]! + n1, d[2]! + n2]));
    if (Number.isFinite(distance)) {
      const range = (k: number): [number, number] => [Math.ceil(-distance * recip[k]! - d[k]! - 1e-9), Math.floor(distance * recip[k]! - d[k]! + 1e-9)];
      const [r0, r1, r2] = [range(0), range(1), range(2)];
      for (let n0 = r0[0]; n0 <= r0[1]; n0++) for (let n1 = r1[0]; n1 <= r1[1]; n1++) for (let n2 = r2[0]; n2 <= r2[1]; n2++) distance = Math.min(distance, length([d[0]! + n0, d[1]! + n1, d[2]! + n2]));
    }
    // A position that is not a number (a failed step would not be accepted, but a reading must not throw): no reading for it.
    if (!Number.isFinite(distance)) continue;
    if (!worst || distance > worst.distance) worst = { atom: a.label, distance };
  }
  return worst;
}

/**
 * The reading for a problem over these phases: between two points of the fit
 * (the values before and after an accepted cycle), the atom that moved
 * farthest, when that is farther than `limit` Å; with several phases, the
 * phase's name too. Undefined when no row of the problem places an atom (a
 * profile, a magnetic or a Le Bail problem): there is nothing to read.
 */
export function atomMoveProbe(
  phases: readonly AtomMovePhase[],
  parameters: readonly RefinementParameter[],
  limit: number = ATOM_MOVE_WARNING,
): RefinementProblem["atomMove"] {
  const ids = new Set(parameters.map((p) => p.id));
  const placing = phases.filter((ph) => ph.bindings.some((b) => PLACES_ATOMS.has(b.kind) && ids.has(b.parameterId)));
  if (placing.length === 0) return undefined;
  const several = phases.length > 1;
  return (before, after) => {
    const from = resolveTies(parameters, before);
    const to = resolveTies(parameters, after);
    let worst: { atom: string; distance: number; phase?: string } | undefined;
    for (const ph of placing) {
      const move = largestAtomMove(applyParameters(ph.structure, ph.bindings, from).model, applyParameters(ph.structure, ph.bindings, to).model);
      if (move && move.distance > limit && (!worst || move.distance > worst.distance)) {
        worst = { ...move, ...(several ? { phase: ph.structure.name || ph.structure.id } : {}) };
      }
    }
    return worst;
  };
}

/** The reading as a problem's field, to spread into the problem a builder returns: nothing when no row places an atom. */
export function withAtomMove(phases: readonly AtomMovePhase[], parameters: readonly RefinementParameter[]): Pick<RefinementProblem, "atomMove"> {
  const atomMove = atomMoveProbe(phases, parameters);
  return atomMove ? { atomMove } : {};
}
