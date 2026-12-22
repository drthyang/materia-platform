/**
 * A batch of a single-crystal file that holds satellites alone, under a
 * magnetic model, when no fitted batch holds both nuclear reflections and
 * satellites: then the data cannot tell its scale from the size of the moment
 * (double the one and divide every moment by √2, and the fit is the same). Its
 * scale is held against the first nuclear batch's, equal by default, which
 * assumes both were normalized alike; the user may type another ratio, or free
 * it (owner, 2026-12-21: "for this exceptional situation, hold it with
 * warning"). When a fitted batch holds both, that batch fixes the moment, and
 * with it every satellites-only batch's ratio: nothing is held or said.
 *
 * Judged on the reflections the fit takes (after the omissions, the resolution
 * range and the filter). Scales are against the first numbered batch, which
 * has no row, as the fit has them; reflections without a batch number share
 * its scale (buildSingleCrystalSpec).
 */
import { isSatelliteIndex } from "@/core/diffraction/satellites";
import type { SingleCrystalDataset } from "@/core/diffraction/types";
import type { RefinementParameter } from "@/core/refinement/types";

/** Reflections without a batch number: the lead, before every numbered batch. */
const UNNUMBERED = Number.NEGATIVE_INFINITY;

export interface SatelliteBatch {
  /** The batch of satellites alone (UNNUMBERED: the reflections without a batch number). */
  readonly batch: number;
  /** The first batch with nuclear reflections. */
  readonly nuclear: number;
  /** The scale rows the ratio of the two goes through (one or two). */
  readonly rowIds: readonly string[];
  /** Whether one of them refines. */
  readonly free: boolean;
  /** Its scale over the first nuclear batch's, as the rows stand. */
  readonly ratio: number;
  /** One plain line. */
  readonly line: string;
  /** Why, and what to do: shown behind "?". */
  readonly details: string;
}

const named = (b: number): string => (b === UNNUMBERED ? "the reflections without a batch number" : `batch ${b}`);
const Named = (b: number): string => (b === UNNUMBERED ? "The reflections without a batch number" : `Batch ${b}`);
const ratioText = (r: number): string => (Math.abs(r - 1) < 1e-12 ? "equal to" : `at ${Number(r.toPrecision(4))} times`);

/**
 * Each batch of satellites alone in the reflections a fit takes, when no batch
 * of them holds both nuclear reflections and satellites, with the rows that tie
 * its scale to the first nuclear batch's. None otherwise, and none without a
 * nuclear batch (then the overall scale and the moment are one question, which
 * is not this one).
 */
export function satelliteBatches(dataset: Pick<SingleCrystalDataset, "reflections">, params: readonly RefinementParameter[]): SatelliteBatch[] {
  const groups = new Map<number, { sat: boolean; nuc: boolean }>();
  for (const r of dataset.reflections) {
    const key = r.batch ?? UNNUMBERED;
    const g = groups.get(key) ?? { sat: false, nuc: false };
    if (isSatelliteIndex(r.h, r.k, r.l)) g.sat = true;
    else g.nuc = true;
    groups.set(key, g);
  }
  if ([...groups.values()].some((g) => g.sat && g.nuc)) return [];
  const keys = [...groups.keys()].sort((a, b) => a - b);
  const nuclear = keys.find((k) => groups.get(k)!.nuc);
  if (nuclear === undefined || keys.length < 2) return [];
  const lead = keys[0]!;
  // The first numbered batch and the reflections without a number have no row: scale 1.
  const firstNumbered = keys.find((k) => k !== UNNUMBERED);
  const rowOf = (k: number): RefinementParameter | undefined => (k === UNNUMBERED || k === firstNumbered ? undefined : params.find((p) => p.id === `bscale_${k}`));
  const scaleOf = (k: number): number => rowOf(k)?.value ?? 1;
  return keys.filter((k) => groups.get(k)!.sat).flatMap((batch): SatelliteBatch[] => {
    const rows = [rowOf(batch), rowOf(nuclear)].filter((p): p is RefinementParameter => p !== undefined);
    const free = rows.some((p) => !p.fixed && !p.expression);
    const ratio = scaleOf(batch) / scaleOf(nuclear);
    const how = rows.length === 0
      ? `no row: ${named(batch)} and ${named(nuclear)} share one scale, as reflections without a batch number share the first batch's. Give every reflection its batch number in the file to set a ratio`
      : rowOf(batch) === undefined
      ? `the value of "${rows[0]!.label}" (${named(nuclear)}'s scale against ${named(batch)}'s, the inverse of the ratio)`
      : rowOf(nuclear) === undefined
        ? `the value of "${rows[0]!.label}" (${named(batch)}'s scale against ${named(nuclear)}'s)`
        : `the values of ${rows.map((p) => `"${p.label}"`).join(" and ")} (each against ${named(lead)}'s; their quotient is the ratio)`;
    const its = batch === UNNUMBERED ? "their" : "its";
    const holds = batch === UNNUMBERED ? "hold" : "holds";
    return [{
      batch, nuclear, rowIds: rows.map((p) => p.id), free, ratio,
      line: free
        ? `${Named(batch)} ${holds} satellites alone, and ${its} scale is free against ${named(nuclear)}'s, the first with nuclear reflections: the data cannot tell it from the size of the moment, so the moment is not determined.`
        : `${Named(batch)} ${holds} satellites alone: ${its} scale is held ${ratioText(ratio)} ${named(nuclear)}'s, the first with nuclear reflections, since the data cannot tell it from the size of the moment.`,
      details: `Doubling ${named(batch)}'s scale and dividing every moment by √2 gives the same fit, so the two cannot be refined together. Held ${ratioText(ratio)} ${named(nuclear)}'s, it assumes ${named(batch)} was normalized ${Math.abs(ratio - 1) < 1e-12 ? "alike" : `at ${Number(ratio.toPrecision(4))} times`} (the monitor, the counting). If you know their ratio, from the monitor counts for example, set it with ${how}.`,
    }];
  });
}

/**
 * Its default where such a batch is new to the page (a model applied, a file
 * loaded or changed): its scale held equal to the first nuclear batch's. Rows
 * the page had already (a ratio typed, a row freed, one #278 kept through a
 * model off and on) stay as they are.
 */
export function withSatelliteBatchDefaults(params: readonly RefinementParameter[], batches: readonly SatelliteBatch[], known: ReadonlySet<string>): RefinementParameter[] {
  let out = [...params];
  for (const b of batches) {
    // The batch's own row: its scale's (two rows: against the lead, as the nuclear batch's is), or, when it leads, the nuclear batch's against it.
    const own = b.rowIds[0];
    // Known: that row, or the batch's own scale row kept while it was not fitted (#278: a model off, a project saved so).
    if (own === undefined || known.has(own) || known.has(`bscale_${b.batch}`)) continue;
    const nuclearRow = out.find((p) => p.id === `bscale_${b.nuclear}`);
    const target = nuclearRow && b.rowIds.length === 2 ? nuclearRow.value : 1;
    out = out.map((p) => (p.id === own ? { ...p, fixed: true, value: target } : p));
  }
  return out;
}
