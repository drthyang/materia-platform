/**
 * A single-crystal project saved merged under a magnetic model by a version
 * before 2026-12-22: that version merged the satellites by the nuclear Laue
 * class, and left out those its absences forbid; they are kept as measured now
 * (mergedDataset's satellitesApart). Whether the stored fit is of the
 * reflections the page fits now is told by its own R factors, worked out again
 * on them (storedFit.ts, as for #275 and #278): shown when they are, not
 * otherwise.
 *
 * So for a project on X-rays with a magnetic model: a version before 2026-12-27
 * used the model there too; the page keeps it now and leaves it out (inUse).
 */
import type { StructureModel } from "@/core/crystal/types";
import { isSatelliteIndex } from "@/core/diffraction/satellites";
import type { SingleCrystalWorkspace } from "@/core/project/types";
import { withoutEsd } from "@/core/refinement/constraints";
import { SAME_FIT } from "@/core/refinement/storedFit";
import { singleCrystalPage, storedFitDistanceOn } from "@/app/singleCrystalPage";

export function withoutMergedSatellitesFit(structures: readonly StructureModel[], ws: SingleCrystalWorkspace): { readonly workspace: SingleCrystalWorkspace; readonly note: string | null } {
  const same = { workspace: ws, note: null };
  const { lastResult, ...refinement } = ws.refinement;
  if (!ws.magnetic || !lastResult) return same;
  const satellites = ws.dataset.reflections.filter((r) => isSatelliteIndex(r.h, r.k, r.l)).length;
  const onXrays = ws.probe === "xray";
  if (!onXrays && (!ws.merged || satellites === 0)) return same;
  // Without the stored fit, so that this page does not ask it again.
  const page = singleCrystalPage(structures[0]!, ws.dataset, { restore: { ...ws, refinement } });
  // Fewer observations too: satellites at F² = 0 that it left out as absences add nothing to R and wR. With the weights of σ alone the
  // count is told exactly, so one such satellite is enough; a weighting scheme's weights, taken at the start of its last cycle, blur it.
  if (storedFitDistanceOn(page, lastResult, { fewerToo: true, exact: !page.weighting }) <= SAME_FIT) return same;
  return {
    workspace: { ...ws, refinement: { ...refinement, parameters: refinement.parameters.map(withoutEsd) } },
    note: onXrays
      ? "The fit saved in this project is not shown: its R factors are not those of its parameters without the magnetic model, which is not used with X-rays now. The model is kept and the parameter values are as saved: refine again. The file is not changed until you save it."
      : `The fit saved in this project is not shown: its R factors are not those of its parameters on the reflections this page fits. Merged under the magnetic model, the ${satellites} satellite${satellites === 1 ? " is" : "s are"} kept as measured now; a version before 2026-12-22 merged them by the nuclear Laue class and left out those its absences forbid. The parameter values are as saved: refine again. The file is not changed until you save it.`,
  };
}
