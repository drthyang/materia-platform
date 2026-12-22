/**
 * A powder or PDF project saved with rows on a riding hydrogen's own B, U or
 * position (task 036, the owner's decision of 2026-12-22): a riding hydrogen
 * has no such row on these pages, as on the single-crystal page, since its
 * values follow its parent (crystal/riding.ts) and the rows did nothing. The
 * project opens without them, said once. A hydrogen whose position refines
 * ("free") keeps its position rows; hydrogens that share one refined U keep it.
 */
import type { StructureModel } from "@/core/crystal/types";
import type { Workspace } from "@/core/project/types";
import type { ParameterBinding } from "@/core/refinement/types";
import { uRiders } from "@/core/crystal/riding";

const POSITION_KINDS = new Set<ParameterBinding["kind"]>(["positionShift", "atomX", "atomY", "atomZ"]);
const ADP_KINDS = new Set<ParameterBinding["kind"]>(["bIso", "uAniso"]);

/** The bindings on a riding hydrogen's own value: its U where it rides, its position where it is placed. */
export function riderOwnBinding(structures: readonly StructureModel[]): (b: ParameterBinding) => boolean {
  const own = new Set<string>();
  for (const s of structures) {
    for (const rs of uRiders(s).values()) for (const r of rs) own.add(`${s.id}|adp|${r.site}`);
    for (const r of s.riding ?? []) if (r.geometry !== "free") own.add(`${s.id}|pos|${r.site}`);
  }
  return (b) => b.targetKey !== undefined && ((ADP_KINDS.has(b.kind) && own.has(`${b.targetId}|adp|${b.targetKey}`)) || (POSITION_KINDS.has(b.kind) && own.has(`${b.targetId}|pos|${b.targetKey}`)));
}

export function withoutRiderRows(structures: readonly StructureModel[], ws: Workspace): { readonly workspace: Workspace; readonly note: string | null } {
  if (ws.technique !== "powder" && ws.technique !== "pdf") return { workspace: ws, note: null };
  if (!structures.some((s) => s.riding?.length)) return { workspace: ws, note: null };
  const isOwn = riderOwnBinding(structures);
  const { parameters, bindings } = ws.refinement;
  const bindings2 = bindings.filter((b) => !isOwn(b));
  if (bindings2.length === bindings.length) return { workspace: ws, note: null };
  const bound = new Set(bindings2.map((b) => b.parameterId));
  const touched = new Set(bindings.filter(isOwn).map((b) => b.parameterId));
  const dropped = parameters.filter((p) => touched.has(p.id) && !bound.has(p.id));
  const kept = parameters.filter((p) => !dropped.includes(p));
  const names = dropped.map((p) => p.label);
  const note = `${dropped.length} row${dropped.length === 1 ? "" : "s"} on riding hydrogens' own B or position (${names.slice(0, 4).join(", ")}${names.length > 4 ? ", …" : ""}) ${dropped.length === 1 ? "is" : "are"} not kept: a riding hydrogen's values follow its parent, as on the single-crystal page.`;
  return { workspace: { ...ws, refinement: { ...ws.refinement, parameters: kept, bindings: bindings2 } } as Workspace, note };
}
