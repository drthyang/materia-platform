/**
 * A single-crystal project saved merged before equivalents merged within a
 * batch only (2026-12-21). Its fit is of other reflections than the page now
 * has: the equivalents of all batches as one. Its R factors and esds are not
 * theirs, so it is not shown; the values stay, and the batch scales are there to
 * refine.
 */
import type { StructureModel } from "@/core/crystal/types";
import { batchKeyOf } from "@/core/diffraction/merge";
import { batchesText, keepsBatchesApart, type SingleCrystalDataset } from "@/core/diffraction/types";
import type { SingleCrystalWorkspace } from "@/core/project/types";
import { withoutEsd } from "@/core/refinement/constraints";
import { storedFitDistanceOn, singleCrystalPage } from "@/app/singleCrystalPage";
import { mergedDataset } from "@/core/workflow/singleCrystalRefinement";

/** Within this, a stored fit's factors are its own on a set of reflections: the rest is the weights of a weighting scheme, taken at the start of its last cycle. */
const SAME_FIT = 1e-3;
// Under the σ filter neither set matches: it chose its reflections against the model the fit started from, which a project does not keep. The fit is then not shown, and the notice says that it cannot be told.

/** The rows of a merge, whatever their batch numbers. */
const rowsOf = (d: SingleCrystalDataset): string => d.reflections.map((r) => `${r.h},${r.k},${r.l},${r.iObs},${r.sigma ?? ""}`).sort().join(";");

export function withoutCrossBatchFit(structures: readonly StructureModel[], ws: SingleCrystalWorkspace): { readonly workspace: SingleCrystalWorkspace; readonly note: string | null } {
  const same = { workspace: ws, note: null };
  const { lastResult, ...refinement } = ws.refinement;
  const { dataset } = ws;
  const several = batchKeyOf(dataset.reflections)(dataset.reflections[0] ?? {}) !== "";
  if (!ws.merged || !lastResult || !several || !keepsBatchesApart(dataset)) return same;
  // Today's merge keeps every numbered batch after the first a scale row; the old one left none.
  if (refinement.parameters.some((p) => p.kind === "batchScale")) return same;
  const operations = structures[0]!.spaceGroup.operations;
  const now = mergedDataset(dataset, operations).reflections;
  const across: SingleCrystalDataset = { ...dataset, reflections: dataset.reflections.map(({ batch: _b, ...r }) => r) };
  const before = mergedDataset(across, operations).reflections.length;
  // The same rows both ways (batches with no reflection in common): the fit is of the page's reflections, whichever merged them.
  if (rowsOf(mergedDataset(dataset, operations)) === rowsOf(mergedDataset(across, operations))) return same;
  const numbers = [...new Set(now.flatMap((r) => (r.batch !== undefined ? [r.batch] : [])))].sort((a, b) => a - b);
  // Two numbered batches or more have scale rows today, which the old merge left none of: an old fit, for certain.
  // Otherwise (one number beside reflections without any, or one batch left after the merge) the fit says which reflections it was of.
  let cannotTell = false;
  if (numbers.length < 2) {
    const restore = { ...ws, refinement };
    const [today, before] = [dataset, across].map((d) => storedFitDistanceOn(singleCrystalPage(structures[0]!, d, { restore: { ...restore, dataset: d } }), lastResult));
    if (today! <= SAME_FIT && today! <= before!) return same;
    cannotTell = !(before! <= SAME_FIT);
  }
  const scales = numbers.slice(1).map((b) => `batch ${b} scale`);
  const todo = dataset.reflections.some((r) => r.batch === undefined) ? "The first batch has no number in this project, so there is no scale between them: load the data file again, then refine"
    : scales.length === 0 ? "Refine again" : `Free ${scales.length === 1 ? scales[0] : scales.length <= 3 ? `${scales.slice(0, -1).join(", ")} and ${scales.at(-1)}` : `the ${scales.length} batch scales`}, then refine again`;
  return {
    workspace: { ...ws, refinement: { ...refinement, parameters: refinement.parameters.map(withoutEsd) } },
    note: cannotTell
      ? `The fit saved in this project is not shown. Its R factors are not those of its parameters on the reflections of this page, merged within a batch or across batches as an earlier version merged them (${before} reflections, now ${now.length}), so they cannot be told to be of them. The parameter values are as saved. ${todo}. The file is not changed until you save it.`
      : `The fit saved in this project is not shown. It merged the equivalents of ${batchesText(dataset)} together, before the scale of one against the other was known; they merge within a batch now, so its R factors and error bars are of other reflections (${before}, now ${now.length}). The parameter values are as saved. ${todo}. The file is not changed until you save it.`,
  };
}
