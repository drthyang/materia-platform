/**
 * Batches of a single-crystal file that hold satellites alone, under a magnetic
 * model. Each batch with a scale row is its own scale unit; the batch without
 * one (the first numbered batch of the set the rows were built on) and the
 * reflections without a batch number share the overall scale. A satellite's
 * intensity goes as (its unit's scale)·m²: the moment is determined when some
 * unit holds both satellites and nuclear reflections, or when a unit of
 * satellites and a unit of nuclear reflections both have a fixed scale (no row,
 * or a held one). Otherwise doubling the satellites' scales and dividing every
 * moment by √2 gives the same fit.
 *
 * Owner, 2026-12-21: "for this exceptional situation, hold it with warning".
 * The held scale that alone ties the moment to the nuclear reflections is said,
 * with the ratio it assumes, and the Copilot frees it only on the user's card;
 * when nothing ties them, the moment is said to be undetermined. Judged on the
 * reflections the fit takes (after the omissions, the resolution range and the
 * filter), and on the rows as they stand.
 */
import { isSatelliteIndex } from "@/core/diffraction/satellites";
import type { SingleCrystalDataset } from "@/core/diffraction/types";
import type { RefinementParameter } from "@/core/refinement/types";

export interface SatelliteBatch {
  /** The batch of satellites alone (NaN: the reflections without a batch number). */
  readonly batch: number;
  /** The held rows that alone tie the moment to the nuclear reflections: freeing them all leaves it undetermined. Empty when it is so already. */
  readonly rowIds: readonly string[];
  /** Whether the moment is undetermined as the rows stand. */
  readonly free: boolean;
  /** Its scale over the nuclear reflections' it is given against, as the rows stand. */
  readonly ratio: number;
  /** One plain line. */
  readonly line: string;
  /** Why, and what to do: shown behind "?". */
  readonly details: string;
}

interface Unit {
  /** The batches in it (one, or the first numbered batch with the reflections without a number). */
  readonly batches: readonly (number | undefined)[];
  readonly sat: boolean;
  readonly nuc: boolean;
  /** Its scale row; none for the overall scale's unit. */
  readonly row?: RefinementParameter;
}

function unitsOf(dataset: Pick<SingleCrystalDataset, "reflections">, params: readonly RefinementParameter[]): Unit[] {
  const rows = new Map(params.filter((p) => p.kind === "batchScale").map((p) => [p.id, p]));
  const units = new Map<string, { batches: Set<number | undefined>; sat: boolean; nuc: boolean; row?: RefinementParameter }>();
  for (const r of dataset.reflections) {
    const row = r.batch === undefined ? undefined : rows.get(`bscale_${r.batch}`);
    const key = row ? row.id : "overall";
    const u = units.get(key) ?? units.set(key, { batches: new Set(), sat: false, nuc: false, ...(row ? { row } : {}) }).get(key)!;
    u.batches.add(r.batch);
    if (isSatelliteIndex(r.h, r.k, r.l)) u.sat = true;
    else u.nuc = true;
  }
  return [...units.values()].map((u) => ({ ...u, batches: [...u.batches].sort((a, b) => (a ?? -Infinity) - (b ?? -Infinity)) }));
}

const fixedScale = (u: Unit, freed: ReadonlySet<string>): boolean => !u.row || !!u.row.expression || (u.row.fixed && !freed.has(u.row.id));

/** Whether the moment is tied to the nuclear reflections with these rows freed. */
const tied = (units: readonly Unit[], freed: ReadonlySet<string> = new Set()): boolean =>
  units.some((u) => u.sat && u.nuc) || (units.some((u) => u.sat && fixedScale(u, freed)) && units.some((u) => u.nuc && fixedScale(u, freed)));

const unitName = (u: Unit): string => {
  const numbered = u.batches.filter((b): b is number => b !== undefined);
  return numbered.length > 0 ? `batch ${numbered[0]}` : "the reflections without a batch number";
};
const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const scaleOf = (u: Unit): number => u.row?.value ?? 1;
const times = (r: number): string => `${Number(r.toPrecision(4))} times`;
/** Whether there is a question here at all: satellites alone in some unit, nuclear reflections in another, and none of both. */
const asks = (units: readonly Unit[]): boolean => !units.some((u) => u.sat && u.nuc) && units.some((u) => u.nuc) && units.some((u) => u.sat);
const nuclearOf = (units: readonly Unit[]): Unit => units.find((u) => u.nuc && fixedScale(u, new Set())) ?? units.find((u) => u.nuc)!;

/**
 * Each batch of satellites alone in the reflections a fit takes whose held
 * scale alone ties the moment to the nuclear reflections, with that ratio; or,
 * when nothing ties them, each such batch with the moment undetermined. None
 * when the data tie them themselves (a batch of both), or without a nuclear
 * reflection or a satellite.
 */
export function satelliteBatches(dataset: Pick<SingleCrystalDataset, "reflections">, params: readonly RefinementParameter[]): SatelliteBatch[] {
  const units = unitsOf(dataset, params);
  if (!asks(units)) return [];
  const nuclear = nuclearOf(units);
  const n = unitName(nuclear);
  const satellites = units.filter((u) => u.sat);
  if (!tied(units)) {
    return satellites.map((u) => ({
      batch: u.batches[0] ?? Number.NaN, rowIds: [], free: true, ratio: scaleOf(u) / scaleOf(nuclear),
      line: `${capital(unitName(u))} holds satellites alone, and no held scale ties it to the nuclear reflections: the data cannot tell its scale from the size of the moment, so the moment is not determined.`,
      details: `Doubling ${unitName(u)}'s scale and dividing every moment by √2 gives the same fit. Hold its scale, or the nuclear batch's against it, at the ratio of their normalization (from the monitor counts, for example) to determine the moment.`,
    }));
  }
  return satellites.flatMap((u): SatelliteBatch[] => {
    if (!fixedScale(u, new Set())) return [];
    // The held rows that alone tie it: its own, or, for the overall scale's unit, the nuclear batches' rows against it.
    const candidates = u.row ? [u.row] : units.filter((x) => x.nuc && x.row && fixedScale(x, new Set())).map((x) => x.row!);
    if (candidates.length === 0 || tied(units, new Set(candidates.map((p) => p.id)))) return [];
    const ratio = scaleOf(u) / scaleOf(nuclear);
    const same = Math.abs(ratio - 1) < 1e-12;
    const how = u.row
      ? `the value of "${u.row.label}"${nuclear.row ? ` (the ratio is it over "${nuclear.row.label}")` : ""}`
      : `the value of "${candidates[0]!.label}" (the scale of ${n} against that of ${unitName(u)}: the inverse of the ratio)`;
    return [{
      batch: u.batches[0] ?? Number.NaN, rowIds: candidates.map((p) => p.id), free: false, ratio,
      line: `${capital(unitName(u))} holds satellites alone: its scale is held ${same ? "equal to" : `at ${times(ratio)}`} that of ${n}, since the data cannot tell it from the size of the moment.`,
      details: `Doubling ${unitName(u)}'s scale and dividing every moment by √2 gives the same fit, so the two cannot be refined together. Held so, it assumes ${unitName(u)} was normalized ${same ? `like ${n}` : `at ${times(ratio)} ${n}`} (the monitor, the counting). If you know their ratio, from the monitor counts for example, set it as ${how}.`,
    }];
  });
}

/** Whether freeing these rows leaves a moment the rows tie now undetermined: what the Copilot asks the user before. */
export function freeingUnties(dataset: Pick<SingleCrystalDataset, "reflections">, params: readonly RefinementParameter[], ids: readonly string[]): boolean {
  const units = unitsOf(dataset, params);
  return asks(units) && tied(units) && !tied(units, new Set(ids));
}

/**
 * Its default where such a batch is new to the page (a model applied, a file
 * loaded or changed): its scale held equal to the first nuclear batch's. Rows
 * the page had already (a ratio typed, a row freed, one #278 kept through a
 * model off and on) stay as they are.
 */
export function withSatelliteBatchDefaults(params: readonly RefinementParameter[], dataset: Pick<SingleCrystalDataset, "reflections">, known: ReadonlySet<string>): RefinementParameter[] {
  const units = unitsOf(dataset, params);
  if (!asks(units)) return [...params];
  const target = scaleOf(nuclearOf(units));
  const fresh = new Set(units.filter((u) => u.sat && u.row && !known.has(u.row.id)).map((u) => u.row!.id));
  return fresh.size === 0 ? [...params] : params.map((p) => (fresh.has(p.id) ? { ...p, fixed: true, value: target } : p));
}
