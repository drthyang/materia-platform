/** Hand edits only. A fit writes its rows and result together. */
import { patchedRow, withCurrentTies, withoutEsd } from "@/core/refinement/constraints";
import type { RefinementParameter, RefinementResult } from "@/core/refinement/types";

type Rows = { readonly params: readonly RefinementParameter[]; readonly result: RefinementResult | null };

/** What a running fit holds of the rows: a value or tie changed meanwhile drops it; free or held, bounds and names do not. */
export const parameterKey = (params: readonly RefinementParameter[]) => params.flatMap((p) => [p.id, p.value, p.expression]);

export function withFixed<T extends Rows>(m: T, changes: readonly { readonly id: string; readonly fixed: boolean }[] | Map<string, boolean>): T {
  const fixed = changes instanceof Map ? changes : new Map(changes.map((c) => [c.id, c.fixed]));
  if (!m.params.some((p) => fixed.has(p.id) && fixed.get(p.id) !== p.fixed)) return m;
  return { ...m, params: m.params.map((p) => (fixed.has(p.id) ? { ...p, fixed: fixed.get(p.id)! } : p)) };
}

export const changesFit = (row: RefinementParameter, patch: Partial<RefinementParameter>): boolean =>
  (patch.value !== undefined && patch.value !== row.value) || ("expression" in patch && patch.expression !== row.expression);

function withEditedValues<T extends Rows>(m: T, params: readonly RefinementParameter[]): T {
  return { ...m, params, result: null, ...("sample" in m ? { sample: null } : {}) };
}

export function withParameter<T extends Rows>(m: T, id: string, patch: Partial<RefinementParameter>): T {
  const row = m.params.find((p) => p.id === id);
  if (!row || Object.entries(patch).every(([key, value]) => row[key as keyof RefinementParameter] === value)) return m;
  const params = withCurrentTies(m.params.map((p) => (p === row ? patchedRow(p, patch) : p)));
  return changesFit(row, patch) ? withEditedValues(m, params) : { ...m, params };
}

/** A tied row follows its leader, including when the leader is reset. */
export function withReset<T extends Rows>(m: T, ids?: readonly string[]): T {
  const only = ids && new Set(ids);
  const reset = (p: RefinementParameter) => !p.expression && (!only || only.has(p.id)) && p.value !== p.initialValue;
  if (!m.params.some(reset)) return m;
  const params = withCurrentTies(m.params.map((p) => reset(p) ? { ...withoutEsd(p), value: p.initialValue } : p));
  return withEditedValues(m, params);
}
