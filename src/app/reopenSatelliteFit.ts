/**
 * A single-crystal project saved without a magnetic model whose fit took the
 * file's satellites for nuclear reflections (before 2026-12-21): the fit is not
 * shown. A fit made since says in its note that they were left out.
 */
import { isSatelliteIndex, saysSatellitesLeftOut } from "@/core/diffraction/satellites";
import type { SingleCrystalWorkspace } from "@/core/project/types";

export function withoutSatelliteFit(ws: SingleCrystalWorkspace): { readonly workspace: SingleCrystalWorkspace; readonly note: string | null } {
  const { lastResult, ...refinement } = ws.refinement;
  if (ws.magnetic || !lastResult || saysSatellitesLeftOut(lastResult.methodNote)) return { workspace: ws, note: null };
  const n = ws.dataset.reflections.filter((r) => isSatelliteIndex(r.h, r.k, r.l)).length;
  if (n === 0) return { workspace: ws, note: null };
  return {
    workspace: { ...ws, refinement: { ...refinement, parameters: refinement.parameters.map(({ esd: _esd, ...p }) => p) } },
    note: `The fit saved in this project is not shown. It took ${n} satellite${n === 1 ? "" : "s"} (reflections whose indices are not whole numbers) for nuclear reflections, so its values, R factors and error bars are wrong. They are left out now while there is no magnetic model. The parameter values are as saved: reset them, then refine again. The file is not changed until you save it.`,
  };
}
