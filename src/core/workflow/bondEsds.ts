/**
 * Bond-length esds from the refined positions' esds, for the Agent's
 * bond_geometry and for the report's bond table.
 */

import type { StructureModel } from "@/core/crystal/types";
import type { ParameterBinding, RefinementParameter } from "@/core/refinement/types";
import { tiedValues } from "@/core/refinement/constraints";
import { applyParameters } from "@/core/workflow/apply";
import { cellSuShifts } from "@/core/crystal/cellEsd";

/**
 * A bond's identity across small shifts of the structure: its two sites, in
 * either order (a shift can list A–B as B–A), and its rank among their bonds.
 */
export function bondKeys(bonds: readonly { from?: string; to?: string; distance: number }[]): string[] {
  const rank = new Map<string, number>();
  return bonds.map((b) => {
    const pair = [b.from ?? "", b.to ?? ""].sort().join("–");
    const r = rank.get(pair) ?? 0;
    rank.set(pair, r + 1);
    return `${pair}#${r}`;
  });
}

/**
 * The esd of each bond length from the refined positions' esds: every free
 * positional parameter shifted by its esd, the bonds measured again in the
 * structure that gives (each symmetry image follows its own operation), and the
 * changes added in quadrature (the positions taken as independent). A cell
 * held fixed with the structure file's esds (`cellSu`) adds its part the same
 * way, each independent cell parameter moved by its esd, as SHELXL adds the
 * cell's errors to its bond esds. Keyed as `bondKeys` keys the bonds.
 */
export function bondEsds(
  base: StructureModel,
  bindings: readonly ParameterBinding[],
  parameters: readonly RefinementParameter[],
  esd: Readonly<Record<string, number>>,
  measure: (structure: StructureModel) => readonly { from?: string; to?: string; distance: number }[],
): Map<string, number> {
  const values: Record<string, number> = Object.fromEntries(parameters.map((p) => [p.id, p.value]));
  const at = (v: Record<string, number>, model: StructureModel = base): Map<string, number> => {
    // Every tied row with the row it follows.
    const bonds = measure(applyParameters(model, bindings, tiedValues(parameters, v)).model);
    const keys = bondKeys(bonds);
    return new Map(bonds.map((b, i) => [keys[i]!, b.distance]));
  };
  const ref = at(values);
  const variance = new Map<string, number>([...ref.keys()].map((k) => [k, 0]));
  const positional = new Set(["positionShift", "atomX", "atomY", "atomZ"]);
  // A bond that a row edited since the fit moves (NaN, `esdsForDerived`) has no esd.
  const edited = new Set<string>();
  for (const p of parameters) {
    if (!Number.isNaN(esd[p.id]) || !positional.has(p.kind)) continue;
    const moved = at({ ...values, [p.id]: p.value + 1e-3 });
    for (const [k, d] of ref) if (Math.abs((moved.get(k) ?? d) - d) > 1e-12) edited.add(k);
  }
  for (const p of parameters) {
    const e = esd[p.id];
    if (p.fixed || p.expression || !positional.has(p.kind) || !(e !== undefined && e > 0)) continue;
    const moved = at({ ...values, [p.id]: p.value + e });
    for (const [k, d] of ref) {
      const d2 = moved.get(k);
      if (d2 !== undefined) variance.set(k, variance.get(k)! + (d2 - d) ** 2);
    }
  }
  // The cell's part, when it is held fixed (no refined cell parameter) and the structure file gives its esds.
  const refinesCell = parameters.some((p) => !p.fixed && (p.kind === "cellLength" || p.kind === "cellAngle"));
  if (base.cellSu && !refinesCell) {
    for (const cell of cellSuShifts(base.cell, base.cellSu, base.spaceGroup.operations)) {
      const moved = at(values, { ...base, cell });
      for (const [k, d] of ref) {
        const d2 = moved.get(k);
        if (d2 !== undefined) variance.set(k, variance.get(k)! + (d2 - d) ** 2);
      }
    }
  }
  return new Map([...variance].flatMap(([k, v]) => (edited.has(k) ? [] : [[k, Math.sqrt(v)] as const])));
}
