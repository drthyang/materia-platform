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
import type { RefinementResult } from "@/core/refinement/types";
import type { SingleCrystalWorkspace } from "@/core/project/types";
import { withoutEsd } from "@/core/refinement/constraints";
import { mergedDataset } from "@/core/workflow/singleCrystalRefinement";

/** How many reflections a fit was of, from χ² and S² = χ²/(N − P); null where they do not say (a perfect fit). With restraints, whose terms are in χ², more than there were. */
function fittedCount(result: RefinementResult): number | null {
  const chi = result.history.at(-1)?.chiSquared;
  const s = result.agreement.goodnessOfFit;
  if (chi === undefined || !s || !Number.isFinite(chi / s ** 2)) return null;
  return Math.round(chi / s ** 2) + Object.keys(result.esd).length;
}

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
  const numbers = [...new Set(now.flatMap((r) => (r.batch !== undefined ? [r.batch] : [])))].sort((a, b) => a - b);
  // One number beside reflections without any, or one batch left by the merge, has no scale row today either: then by how many reflections were fitted.
  if (numbers.length < 2) {
    if (now.length === before) return same;
    const n = fittedCount(lastResult);
    if (n !== null && n > before) return same;
  }
  const scales = numbers.slice(1).map((b) => `batch ${b} scale`);
  const todo = dataset.reflections.some((r) => r.batch === undefined) ? "The first batch has no number in this project, so there is no scale between them: load the data file again, then refine"
    : scales.length === 0 ? "Refine again" : `Free ${scales.length === 1 ? scales[0] : scales.length <= 3 ? `${scales.slice(0, -1).join(", ")} and ${scales.at(-1)}` : `the ${scales.length} batch scales`}, then refine again`;
  return {
    workspace: { ...ws, refinement: { ...refinement, parameters: refinement.parameters.map(withoutEsd) } },
    note: `The fit saved in this project is not shown. It merged the equivalents of ${batchesText(dataset)} together, before the scale of one against the other was known; they merge within a batch now, so its R factors and error bars are of other reflections (${before}, now ${now.length}). The parameter values are as saved. ${todo}. The file is not changed until you save it.`,
  };
}
