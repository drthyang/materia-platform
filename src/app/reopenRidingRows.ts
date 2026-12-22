/**
 * A powder or PDF project saved with rows on a riding hydrogen's own B, U or
 * position (task 036, the owner's decision of 2026-12-22): a riding hydrogen
 * has no such row on these pages, as on the single-crystal page, since its
 * values follow its parent (crystal/riding.ts) and the rows did nothing. The
 * project opens without them, said once:
 *  - a row bound to riding hydrogens alone goes; a row bound to them and to
 *    other sites loses only the riding hydrogens' bindings;
 *  - a tie on a row that goes follows what the hydrogen now takes: its
 *    parent's B row times uFactor, or its group's shared row; where that cannot
 *    be written as a tie, the row is held at the value the tie gave it;
 *  - the separate B rows of hydrogens that share one refined U_iso (an earlier
 *    version made one each) become the group's one row: their value where they
 *    agree, else their mean, and then the saved fit and its esds are cleared.
 * A hydrogen whose position refines ("free") keeps its position rows.
 */
import type { StructureModel } from "@/core/crystal/types";
import type { Workspace } from "@/core/project/types";
import type { ParameterBinding, RefinementParameter } from "@/core/refinement/types";
import { uRiders } from "@/core/crystal/riding";
import { parseTie, resolveTies, tieReferences } from "@/core/refinement/constraints";
import { sharedBGroups } from "@/core/workflow/structureRefinement";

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

const fig = (v: number): string => String(Number(v.toPrecision(6)));

export function withoutRiderRows(structures: readonly StructureModel[], ws: Workspace): { readonly workspace: Workspace; readonly note: string | null } {
  if (ws.technique !== "powder" && ws.technique !== "pdf") return { workspace: ws, note: null };
  if (!structures.some((s) => s.riding?.length)) return { workspace: ws, note: null };
  const { parameters: saved, bindings: savedBindings } = ws.refinement;
  const values = resolveTies(saved, Object.fromEntries(saved.map((p) => [p.id, p.value])));
  const said: string[] = [];
  let clearFit = false;

  // The shared groups' separate rows, one group at a time, into the group's one row.
  let parameters: RefinementParameter[] = [...saved];
  let bindings: ParameterBinding[] = [...savedBindings];
  const sharedOf = new Map<string, string>();
  for (const s of structures) {
    for (const group of sharedBGroups(s)) {
      const members = new Set(group.iso.map((m) => m.label));
      for (const m of members) sharedOf.set(`${s.id}|${m}`, group.id);
      if (parameters.some((p) => p.id === group.id)) continue;
      const onMember = (b: ParameterBinding): boolean => b.kind === "bIso" && b.targetId === s.id && b.targetKey !== undefined && members.has(b.targetKey);
      const rows = parameters.filter((p) => { const bs = bindings.filter((b) => b.parameterId === p.id); return bs.length > 0 && bs.every(onMember); });
      if (rows.length === 0) continue;
      const vs = rows.map((p) => values[p.id] ?? p.value);
      const agree = vs.every((v) => v === vs[0]);
      const value = agree ? vs[0]! : vs.reduce((t, v) => t + v, 0) / vs.length;
      if (!agree) {
        clearFit = true;
        said.push(`${rows.map((p) => p.label).join(", ")} (${vs.map(fig).join(", ")}) are one shared row now, "${group.label}", at their mean ${fig(value)}; the saved fit and its esds are cleared.`);
      } else if (rows.length > 1) {
        said.push(`${rows.map((p) => p.label).join(", ")} are one shared row now, "${group.label}", at their value ${fig(value)}.`);
      }
      const ids = new Set(rows.map((p) => p.id));
      const row: RefinementParameter = { id: group.id, label: group.label, kind: "bIso", value, initialValue: value, min: 0, max: 20, fixed: rows.every((p) => p.fixed) };
      parameters = [...parameters.filter((p) => !ids.has(p.id)), row];
      bindings = [...bindings.filter((b) => !ids.has(b.parameterId)), ...group.iso.map((m) => ({ parameterId: group.id, kind: "bIso" as const, targetId: s.id, targetKey: m.label }))];
      // A tie on a merged row follows the shared row.
      parameters = parameters.map((p) => (p.expression && tieReferences(p.expression).some((id) => ids.has(id)) ? rewriteTie(p, (id) => (ids.has(id) ? { id: group.id, factor: 1 } : null), values) : p));
    }
  }

  // The riding hydrogens' own bindings.
  const isOwn = riderOwnBinding(structures);
  const lost = bindings.filter(isOwn);
  if (lost.length === 0 && said.length === 0) return { workspace: ws, note: null };
  bindings = bindings.filter((b) => !isOwn(b));
  const bound = new Set(bindings.map((b) => b.parameterId));
  const touched = new Set(lost.map((b) => b.parameterId));
  const dropped = parameters.filter((p) => touched.has(p.id) && !bound.has(p.id));
  const trimmed = parameters.filter((p) => touched.has(p.id) && bound.has(p.id));
  const droppedIds = new Set(dropped.map((p) => p.id));
  parameters = parameters.filter((p) => !droppedIds.has(p.id));
  if (dropped.length > 0) {
    const names = dropped.map((p) => p.label);
    said.unshift(`${dropped.length} row${dropped.length === 1 ? "" : "s"} on riding hydrogens' own B, U or position (${names.slice(0, 4).join(", ")}${names.length > 4 ? ", …" : ""}) ${dropped.length === 1 ? "is" : "are"} not kept: a riding hydrogen's values follow its parent, as on the single-crystal page.`);
  }
  for (const p of trimmed) {
    const hs = [...new Set(lost.filter((b) => b.parameterId === p.id).map((b) => b.targetKey!))];
    said.push(`${p.label} no longer moves the riding hydrogen${hs.length === 1 ? "" : "s"} ${hs.join(", ")}, which follow${hs.length === 1 ? "s" : ""} ${hs.length === 1 ? "its" : "their"} parent${hs.length === 1 ? "" : "s"}.`);
  }

  // A tie on a dropped row: to what the hydrogen now takes (its parent's B row × uFactor, or its group's row), else held at its value.
  const parentTerm = (id: string): { id: string; factor: number } | null => {
    const b = savedBindings.find((x) => x.parameterId === id && x.kind === "bIso" && x.targetKey !== undefined);
    if (!b) return null;
    const shared = sharedOf.get(`${b.targetId}|${b.targetKey}`);
    if (shared && parameters.some((p) => p.id === shared)) return { id: shared, factor: 1 };
    const s = structures.find((x) => x.id === b.targetId);
    for (const [parent, rs] of s ? uRiders(s) : []) {
      const r = rs.find((x) => x.site === b.targetKey);
      if (!r) continue;
      const parentRows = bindings.filter((x) => x.kind === "bIso" && x.targetId === b.targetId && x.targetKey === parent);
      const site = s!.sites.find((x) => x.label === parent);
      if (parentRows.length === 1 && site?.adp.kind === "isotropic") return { id: parentRows[0]!.parameterId, factor: r.uFactor };
    }
    return null;
  };
  parameters = parameters.map((p) => {
    if (!p.expression || !tieReferences(p.expression).some((id) => droppedIds.has(id))) return p;
    const next = rewriteTie(p, (id) => (droppedIds.has(id) ? parentTerm(id) : null), values);
    said.push(next.expression ? `${p.label}'s tie now reads "${next.expression}": the riding hydrogen it followed takes its B so.` : `${p.label} followed a riding hydrogen's own row: it is held at ${fig(next.value)}, the value its tie gave it.`);
    return next;
  });

  const kept = clearFit ? parameters.map(({ esd: _e, ...rest }) => rest as RefinementParameter) : parameters;
  const { lastResult: _r, ...refinement } = ws.refinement as typeof ws.refinement & { lastResult?: unknown };
  const workspace = { ...ws, refinement: { ...(clearFit ? refinement : ws.refinement), parameters: kept, bindings } } as Workspace;
  return { workspace, note: said.join(" ") || null };
}

/** A tie whose referenced rows `map` renames (with a factor), its own factor and constant kept; held at its value where one cannot be. */
function rewriteTie(p: RefinementParameter, map: (id: string) => { id: string; factor: number } | null, values: Readonly<Record<string, number>>): RefinementParameter {
  try {
    const t = parseTie(p.expression!);
    if (t.kind === "linear") {
      const to = map(t.refId);
      if (to) {
        const factor = t.factor * to.factor;
        const constant = t.constant;
        return { ...p, expression: `= ${Number(factor.toPrecision(12))}*${to.id}${constant ? `${constant > 0 ? "+" : "-"}${Math.abs(constant)}` : ""}` };
      }
    }
  } catch { /* held below */ }
  const { expression: _x, group: _g, ...rest } = p as RefinementParameter & { group?: unknown };
  return { ...rest, value: values[p.id] ?? p.value, fixed: true } as RefinementParameter;
}
