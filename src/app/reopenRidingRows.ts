/**
 * A powder or PDF project saved with rows on a riding hydrogen's own B, U or
 * position (task 036, the owner's decision of 2026-12-22): a riding hydrogen
 * has no such row on these pages, as on the single-crystal page, since its
 * values follow its parent (crystal/riding.ts) and the rows did nothing. The
 * project opens without them, said once:
 *  - a row bound to riding hydrogens alone goes; a row bound to them and to
 *    other sites loses only the riding hydrogens' bindings;
 *  - the separate B rows of hydrogens that share one refined U_iso (an earlier
 *    version made one each) become the group's one row: their value where they
 *    agree, else their mean, and then the saved fit and its esds are cleared;
 *  - a row whose saved tie names a row that goes (or is merged) is held at the
 *    value its tie gave it, its tie removed, said with its old tie (the owner's
 *    decision D-42, 2026-12-22: "Hold, never rewrite"). No tie is written. A
 *    row tied to a held row keeps its tie: the row it follows keeps its value;
 *  - and then the end result (the owner's decision D-56, 2026-12-23): every
 *    kept row's value is worked out again from the rows that are left, as the
 *    pages work out ties, and a row whose tie no longer gives its saved value
 *    (beyond 1e-12 relative) is held at that value the same way. No kept row
 *    changes value without a word.
 * A saved tie that cannot be worked out (stale, a loop, unparsable) is left as
 * it is, as the page leaves it, and the project opens.
 * A hydrogen whose position refines ("free") keeps its position rows.
 */
import type { StructureModel } from "@/core/crystal/types";
import type { Workspace } from "@/core/project/types";
import type { ParameterBinding, RefinementParameter } from "@/core/refinement/types";
import { uRiders } from "@/core/crystal/riding";
import { tieFaults, tiedValues, tieReferences } from "@/core/refinement/constraints";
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

/** Equal to 1e-12 relative: a tie's value worked out again in another order may differ in its last bits. */
const same = (a: number, b: number): boolean => a === b || Math.abs(a - b) <= 1e-12 * Math.max(Math.abs(a), Math.abs(b));

/** The rows a tie reads; none where it does not parse (such a tie is left as it is). */
const readsOf = (expression: string): string[] => {
  try {
    return tieReferences(expression);
  } catch {
    return [];
  }
};

export function withoutRiderRows(structures: readonly StructureModel[], ws: Workspace): { readonly workspace: Workspace; readonly note: string | null } {
  if (ws.technique !== "powder" && ws.technique !== "pdf") return { workspace: ws, note: null };
  if (!structures.some((s) => s.riding?.length)) return { workspace: ws, note: null };
  const { parameters: saved, bindings: savedBindings } = ws.refinement;
  // The saved values as the page works them out; a tie it cannot work out keeps its row's value, and is never held.
  const given = Object.fromEntries(saved.map((p) => [p.id, p.value]));
  const values = tiedValues(saved, given);
  const faults = tieFaults(saved, given);
  const said: string[] = [];
  let clearFit = false;
  /** Whether a row took a group's id (a one-member group says nothing else, and still changes the rows). */
  let renamed = false;
  /** Each row that goes or is merged, in words for a held tie's note. */
  const gone = new Map<string, string>();

  // The shared groups' separate rows, one group at a time, into the group's one row.
  let parameters: RefinementParameter[] = [...saved];
  let bindings: ParameterBinding[] = [...savedBindings];
  structures.forEach((s, phase) => {
    for (const g of sharedBGroups(s)) {
      // Per phase as every per-phase row is (`p{i}_`, multiPhaseSpec.ts): two phases' groups never share a row.
      const group = structures.length > 1 ? { ...g, id: `p${phase}_${g.id}`, label: `${s.name || s.id}: ${g.label}` } : g;
      const members = new Set(group.iso.map((m) => m.label));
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
      for (const p of rows) if (p.expression) said.push(`${p.label}'s own tie, "${p.expression}", went with it.`);
      const ids = new Set(rows.map((p) => p.id));
      for (const p of rows) if (p.id !== group.id) { renamed = true; gone.set(p.id, `${p.label} (one shared row now, "${group.label}")`); }
      // Equal saved rows keep their esd (the fit stays); a mean has none.
      const esd = agree && rows.every((p) => p.esd === rows[0]!.esd) && rows[0]!.esd !== undefined ? { esd: rows[0]!.esd } : {};
      const row: RefinementParameter = { id: group.id, label: group.label, kind: "bIso", value, initialValue: value, min: 0, max: 20, fixed: rows.every((p) => p.fixed), ...esd };
      parameters = [...parameters.filter((p) => !ids.has(p.id)), row];
      bindings = [...bindings.filter((b) => !ids.has(b.parameterId)), ...group.iso.map((m) => ({ parameterId: group.id, kind: "bIso" as const, targetId: s.id, targetKey: m.label }))];
    }
  });

  // The riding hydrogens' own bindings.
  const isOwn = riderOwnBinding(structures);
  const lost = bindings.filter(isOwn);
  bindings = bindings.filter((b) => !isOwn(b));
  const bound = new Set(bindings.map((b) => b.parameterId));
  const touched = new Set(lost.map((b) => b.parameterId));
  const dropped = parameters.filter((p) => touched.has(p.id) && !bound.has(p.id));
  const trimmed = parameters.filter((p) => touched.has(p.id) && bound.has(p.id));
  const riderOf = (id: string): string => {
    const b = savedBindings.find((x) => x.parameterId === id && x.targetKey !== undefined);
    if (!b) return "a riding hydrogen's row";
    const s = structures.find((x) => x.id === b.targetId);
    const parent = s?.riding?.find((r) => r.site === b.targetKey)?.parent;
    // A project of several phases names the phase, as its rows' labels do.
    const phase = structures.length > 1 && s ? `${s.name || s.id}: ` : "";
    return `${phase}${b.targetKey}'s ${ADP_KINDS.has(b.kind) ? "B" : "position"}${parent ? ` (${b.targetKey} now follows ${parent})` : ""}`;
  };
  for (const p of dropped) gone.set(p.id, riderOf(p.id));
  const droppedIds = new Set(dropped.map((p) => p.id));
  parameters = parameters.filter((p) => !droppedIds.has(p.id));

  // A row whose saved tie names a row that goes: held at the value its tie gave it, its tie removed (D-42). A tie the
  // page cannot work out is left as it is.
  const held: string[] = [];
  parameters = parameters.map((p) => {
    if (!p.expression || faults.has(p.id) || values[p.id] === undefined) return p;
    const names = readsOf(p.expression).filter((id) => gone.has(id));
    if (names.length === 0) return p;
    const v = values[p.id]!;
    held.push(`${p.label} was tied "${p.expression}" to ${names.map((id) => gone.get(id)).join(" and ")}; held at ${String(v)}, its saved value.`);
    const { expression: _x, group: _g, ...rest } = p as RefinementParameter & { group?: unknown };
    return { ...rest, value: v, fixed: true } as RefinementParameter;
  });

  // The end result (D-56): every kept row's value as the pages work out ties, from the rows left, against its saved
  // value. A tie that no longer gives it (a loop through a row that went now reads that row's stale value, say) is
  // held there the same way, until none moves: no kept row changes value without a word.
  for (;;) {
    const now = tiedValues(parameters, Object.fromEntries(parameters.map((p) => [p.id, p.value])));
    const moved = new Set(parameters.filter((p) => p.expression && values[p.id] !== undefined && now[p.id] !== undefined && !same(now[p.id]!, values[p.id]!)).map((p) => p.id));
    if (moved.size === 0) break;
    parameters = parameters.map((p) => {
      if (!moved.has(p.id)) return p;
      const v = values[p.id]!;
      held.push(`${p.label} was tied "${p.expression}", which would give ${String(now[p.id])} without the rows that went; held at ${String(v)}, its saved value.`);
      const { expression: _x, group: _g, ...rest } = p as RefinementParameter & { group?: unknown };
      return { ...rest, value: v, fixed: true } as RefinementParameter;
    });
  }

  if (lost.length === 0 && said.length === 0 && held.length === 0 && !renamed) return { workspace: ws, note: null };
  if (dropped.length > 0) {
    const names = dropped.map((p) => p.label);
    said.unshift(`${dropped.length} row${dropped.length === 1 ? "" : "s"} on riding hydrogens' own B, U or position (${names.slice(0, 4).join(", ")}${names.length > 4 ? ", …" : ""}) ${dropped.length === 1 ? "is" : "are"} not kept: a riding hydrogen's values follow its parent, as on the single-crystal page.`);
  }
  for (const p of trimmed) {
    const hs = [...new Set(lost.filter((b) => b.parameterId === p.id).map((b) => b.targetKey!))];
    said.push(`${p.label} no longer moves the riding hydrogen${hs.length === 1 ? "" : "s"} ${hs.join(", ")}, which follow${hs.length === 1 ? "s" : ""} ${hs.length === 1 ? "its" : "their"} parent${hs.length === 1 ? "" : "s"}.`);
  }
  said.push(...held);

  const kept = clearFit ? parameters.map(({ esd: _e, ...rest }) => rest as RefinementParameter) : parameters;
  const { lastResult: _r, ...refinement } = ws.refinement as typeof ws.refinement & { lastResult?: unknown };
  const workspace = { ...ws, refinement: { ...(clearFit ? refinement : ws.refinement), parameters: kept, bindings } } as Workspace;
  return { workspace, note: said.join(" ") || null };
}
