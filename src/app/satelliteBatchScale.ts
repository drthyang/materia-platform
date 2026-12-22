/**
 * A batch of a single-crystal file that holds satellites alone, under a
 * magnetic model: the data cannot tell its scale from the size of the moment
 * (double the one and divide every moment by √2, and the fit is the same). Its
 * scale is held at the first nuclear batch's by default, which assumes both
 * were normalized alike; the user may type another ratio, or free it (owner,
 * 2026-12-21: "for this exceptional situation, hold it with warning").
 *
 * The row that ties the two is the batch's own scale row; when the batch of
 * satellites leads (batch 1, which has no row), it is the first nuclear
 * batch's row, against it.
 */
import { isSatelliteIndex } from "@/core/diffraction/satellites";
import type { SingleCrystalDataset } from "@/core/diffraction/types";
import type { SingleCrystalWorkspace } from "@/core/project/types";
import type { RefinementParameter } from "@/core/refinement/types";

export interface SatelliteBatch {
  /** The batch of satellites alone. */
  readonly batch: number;
  /** The first batch with nuclear reflections. */
  readonly nuclear: number;
  /** The scale row between them, and its label. */
  readonly rowId: string;
  readonly rowLabel: string;
  /** Whether that row refines. */
  readonly free: boolean;
  /** One plain line. */
  readonly line: string;
  /** Why, and what to do: shown behind "?". */
  readonly details: string;
}

/** Each batch of satellites alone in these reflections, with the row that ties its scale to the first nuclear batch's. None without a nuclear batch, or without such a batch. */
export function satelliteBatches(dataset: Pick<SingleCrystalDataset, "reflections">, params: readonly RefinementParameter[]): SatelliteBatch[] {
  const satellitesOnly = new Map<number, boolean>();
  for (const r of dataset.reflections) {
    if (r.batch === undefined) continue;
    const sat = isSatelliteIndex(r.h, r.k, r.l);
    satellitesOnly.set(r.batch, (satellitesOnly.get(r.batch) ?? true) && sat);
  }
  const batches = [...satellitesOnly.keys()].sort((a, b) => a - b);
  const nuclear = batches.find((b) => !satellitesOnly.get(b));
  if (nuclear === undefined) return [];
  const lead = batches[0]!;
  return batches.filter((b) => satellitesOnly.get(b)).flatMap((batch): SatelliteBatch[] => {
    const rowId = `bscale_${batch === lead ? nuclear : batch}`;
    const row = params.find((p) => p.id === rowId);
    if (!row) return [];
    const free = !row.fixed && !row.expression;
    const ratio = batch === lead ? `batch ${nuclear}'s scale against batch ${batch}'s` : `batch ${batch}'s scale against batch ${lead}'s`;
    return [{
      batch, nuclear, rowId, rowLabel: row.label, free,
      line: free
        ? `Batch ${batch} holds satellites alone, and its scale is free: the data cannot tell it from the size of the moment, so the moment is not determined.`
        : `Batch ${batch} holds satellites alone: its scale is held at the first nuclear batch's (batch ${nuclear}), since the data cannot tell it from the size of the moment.`,
      details: `Doubling batch ${batch}'s scale and dividing every moment by √2 gives the same fit, so the two cannot be refined together. Held at the first nuclear batch's scale, it assumes both batches were normalized alike (the same monitor, the same counting). If you know their ratio, from the monitor counts for example, type it as the value of "${row.label}" (${ratio}).`,
    }];
  });
}

/**
 * A project saved under a magnetic model with such a batch's scale free (before
 * 2026-12-21): opened with it held, at its saved value, and a notice.
 */
export function withSatelliteBatchesHeld(ws: SingleCrystalWorkspace): { readonly workspace: SingleCrystalWorkspace; readonly note: string | null } {
  if (!ws.magnetic) return { workspace: ws, note: null };
  const freed = satelliteBatches(ws.dataset, ws.refinement.parameters).filter((b) => b.free);
  if (freed.length === 0) return { workspace: ws, note: null };
  const ids = new Set(freed.map((b) => b.rowId));
  const workspace = { ...ws, refinement: { ...ws.refinement, parameters: ws.refinement.parameters.map((p) => (ids.has(p.id) ? { ...p, fixed: true } : p)) } };
  const which = freed.map((b) => `batch ${b.batch}`).join(" and ");
  return {
    workspace,
    note: `${freed.length === 1 ? `The scale of ${which}, which holds satellites alone, was` : `The scales of ${which}, which hold satellites alone, were`} free in this project: the data cannot tell ${freed.length === 1 ? "it" : "them"} from the size of the moment. ${freed.length === 1 ? "It is" : "They are"} held now, at the saved value; free ${freed.length === 1 ? "it" : "them"} again if you mean to. The file is not changed until you save it.`,
  };
}
