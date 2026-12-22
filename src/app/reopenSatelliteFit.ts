/**
 * A single-crystal project saved without a magnetic model, from a file with
 * indices that are not whole numbers. A version before 2026-12-21 fitted such
 * reflections with each index cut to the whole number toward zero (the
 * satellite (1, 0, 1.5) as (1, 0, 1), 2.9997 as 2); now a satellite takes no
 * part in a fit without a magnetic model, and an index within 0.001 of a whole
 * number is that number.
 *
 * Whether the stored fit is of the reflections the page fits now is told by its
 * own agreement factors, worked out again from its parameters on them
 * (storedFit.ts, as for a project merged across batches): it is shown when they
 * agree, and not otherwise. The notice says that, and counts what the page reads
 * otherwise than that version did; it does not say which version made the fit.
 */
import type { StructureModel } from "@/core/crystal/types";
import { isSatelliteIndex, saysSatellitesLeftOut } from "@/core/diffraction/satellites";
import type { SingleCrystalReflection } from "@/core/diffraction/types";
import type { SingleCrystalWorkspace } from "@/core/project/types";
import { withoutEsd } from "@/core/refinement/constraints";
import { SAME_FIT } from "@/core/refinement/storedFit";
import { mergedDataset, withinResolution, withoutOmitted } from "@/core/workflow/singleCrystalRefinement";
import { singleCrystalPage, storedFitDistanceOn } from "@/app/singleCrystalPage";

const isWhole = (r: Pick<SingleCrystalReflection, "h" | "k" | "l">): boolean => Number.isInteger(r.h) && Number.isInteger(r.k) && Number.isInteger(r.l);
const indicesText = (r: Pick<SingleCrystalReflection, "h" | "k" | "l">): string => `(${r.h}, ${r.k}, ${r.l})`;
/** An index as a whole-number array held it: cut toward zero. */
const cut = (r: Pick<SingleCrystalReflection, "h" | "k" | "l">) => ({ h: Math.trunc(r.h) + 0, k: Math.trunc(r.k) + 0, l: Math.trunc(r.l) + 0 });
const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/**
 * What the page reads otherwise than a version before 2026-12-21 did, among the
 * reflections in a saved fit's omissions and range, with an example: null when
 * nothing. Said beside another notice that a saved fit is not shown.
 */
export function readOtherwiseText(structures: readonly StructureModel[], ws: SingleCrystalWorkspace): string | null {
  if (ws.magnetic || ws.dataset.reflections.every(isWhole)) return null;
  const structure = structures[0]!;
  const written = withinResolution(withoutOmitted(ws.merged ? mergedDataset(ws.dataset, structure.spaceGroup.operations) : ws.dataset, ws.omitted ?? []), structure.cell, ws.resolution ?? {}).reflections.filter((r) => !isWhole(r));
  const satellites = written.filter((r) => isSatelliteIndex(r.h, r.k, r.l));
  const nearlyWhole = written.filter((r) => !isSatelliteIndex(r.h, r.k, r.l));
  const read = [
    ...(satellites.length ? [`${count(satellites.length, "is a satellite", "are satellites")} (indices that are not whole numbers), left out while there is no magnetic model`] : []),
    ...(nearlyWhole.length ? [`${count(nearlyWhole.length, "has indices", "have indices")} within 0.001 of whole numbers, read as those numbers`] : []),
  ];
  const example = satellites[0] ?? nearlyWhole[0];
  return example ? `Of the reflections in its range, ${read.join(", and ")}. A version before 2026-12-21 fitted such reflections with each index cut to the whole number toward zero, ${indicesText(example)} as ${indicesText(cut(example))}.` : null;
}

export function withoutSatelliteFit(structures: readonly StructureModel[], ws: SingleCrystalWorkspace): { readonly workspace: SingleCrystalWorkspace; readonly note: string | null } {
  const same = { workspace: ws, note: null };
  const { lastResult, ...refinement } = ws.refinement;
  // A fit with a magnetic model took the satellites as satellites; a fit made since that left them out says so in its note.
  if (ws.magnetic || !lastResult || saysSatellitesLeftOut(lastResult.methodNote)) return same;
  // Whole indices are read now as they were then.
  if (ws.dataset.reflections.every(isWhole)) return same;
  const structure = structures[0]!;
  // Without the stored fit, so that this page does not ask it again.
  const page = singleCrystalPage(structure, ws.dataset, { restore: { ...ws, refinement } });
  if (storedFitDistanceOn(page, lastResult) <= SAME_FIT) return same;
  const read = readOtherwiseText(structures, ws);
  return {
    workspace: { ...ws, refinement: { ...refinement, parameters: refinement.parameters.map(withoutEsd) } },
    note: `The fit saved in this project is not shown: its R factors are not those of its parameters on the reflections this page fits, so its values, R factors and error bars are not of them. ${
      read ? `${read} The parameter values are as saved: reset them, then refine again.` : "The parameter values are as saved. Refine again."
    } The file is not changed until you save it.`,
  };
}
