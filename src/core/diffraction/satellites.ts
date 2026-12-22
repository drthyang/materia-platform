/**
 * Which reflections are satellites: their indices, in the nuclear cell, are not
 * whole numbers, H + k. A nuclear structure scatters at whole indices only, so
 * without a magnetic model a satellite says nothing about it.
 *
 * An index within INDEX_TOLERANCE of a whole number is that number: a cell
 * transformed with rounded coefficients gives 0.9999 or 1.0001. A satellite that
 * close to a line (an incommensurate k of 0.001 or less, a period of a
 * thousand cells) is taken for the line.
 *
 * The tolerance is on the index, not relative to it, because a satellite's
 * distance from the line is its k at any order. A rounded transformation's
 * error grows with the index instead: with 0.3333 for 1/3, the index 33 gives
 * 10.9989, 0.0011 from 11, and is read as a satellite. Such a file shows
 * satellites where it should have none, in the count the page gives.
 */
import type { SingleCrystalDataset, SingleCrystalReflection } from "@/core/diffraction/types";

export const INDEX_TOLERANCE = 1e-3;

/** True when (h, k, l) is a satellite's: an index further than the tolerance from a whole number. */
export function isSatelliteIndex(h: number, k: number, l: number, tol = INDEX_TOLERANCE): boolean {
  // The slack keeps 1.001, which is not 1 + 1e-3 in binary, on the inside.
  return [h, k, l].some((x) => Math.abs(x - Math.round(x)) > tol + 1e-9);
}

const isSatellite = (r: Pick<SingleCrystalReflection, "h" | "k" | "l">): boolean => isSatelliteIndex(r.h, r.k, r.l);

/** The reflection with its nearly whole indices as the whole numbers they are; itself when they are whole, or a satellite's. */
export function wholeIndices<R extends Pick<SingleCrystalReflection, "h" | "k" | "l">>(r: R): R {
  if ((Number.isInteger(r.h) && Number.isInteger(r.k) && Number.isInteger(r.l)) || isSatellite(r)) return r;
  return { ...r, h: Math.round(r.h) + 0, k: Math.round(r.k) + 0, l: Math.round(r.l) + 0 };
}

/** The dataset with nearly whole indices as whole ones: the same object when it has none. */
export function withWholeIndices(dataset: SingleCrystalDataset): SingleCrystalDataset {
  const reflections = dataset.reflections.map(wholeIndices);
  return reflections.every((r, i) => r === dataset.reflections[i]) ? dataset : { ...dataset, reflections };
}

/** The dataset without its satellites: the same object when it has none. */
export function withoutSatellites(dataset: SingleCrystalDataset): SingleCrystalDataset {
  const reflections = dataset.reflections.filter((r) => !isSatellite(r));
  return reflections.length === dataset.reflections.length ? dataset : { ...dataset, reflections };
}

/** What a page, a report and a fit without a magnetic model say of the satellites left out. */
export function satellitesLeftOutText(n: number): string {
  const one = n === 1;
  return `${n} ${one ? "reflection has" : "reflections have"} indices that are not whole numbers. ${one ? "It is a satellite" : "They are satellites"}, where a nuclear structure has no intensity, so without a magnetic model ${one ? "it is" : "they are"} left out of the fit, its scale and every statistic.`;
}

/** Whether a fit's note says that satellites were left out of it (`satellitesLeftOutText`). */
export const saysSatellitesLeftOut = (note: string | undefined): boolean => !!note && note.includes("where a nuclear structure has no intensity, so without a magnetic model");

/** What a page and a report say of a merge under a magnetic model: both counts, and why the satellites stay as measured. Null when it kept none. */
export function satellitesKeptText(merged: SingleCrystalDataset["merged"], reflections: number): string | null {
  const kept = merged?.satellites;
  if (!merged || !kept) return null;
  const nuclear = merged.from - kept;
  return `Merged under the magnetic model: the ${nuclear} nuclear measurement${nuclear === 1 ? " is" : "s are"} merged into ${reflections - kept} reflection${reflections - kept === 1 ? "" : "s"}, and the ${kept} satellite${kept === 1 ? " is" : "s are"} kept as measured, since the nuclear Laue class and absences are not theirs: the model can make one equivalent of a satellite unequal to another.`;
}

/** The scope of R_int, R_σ, redundancy and the counts under a magnetic model: the nuclear reflections, the satellites beside. */
export function nuclearOnlyScopeText(satellites: number): string {
  return `of the nuclear reflections only: the ${satellites} satellite${satellites === 1 ? " is" : "s are"} not averaged by the nuclear Laue class`;
}

