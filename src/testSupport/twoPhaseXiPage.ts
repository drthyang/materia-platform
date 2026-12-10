/**
 * A PDF page built to hold a two-phase crossover of known length, for the
 * two-phase ξ tests (agent/twoPhaseXi.test.ts, app/ui/twoPhaseXiView.dom.test.ts):
 * the GaTa₄Se₈ demo's fit as the average model, a local model one position and
 * one ADP away from it, and the data G_avg + exp(−r/6)·(G_loc − G_avg).
 */
import { gata4se8PdfExample } from "@/examples/gata4se8Pdf";
import { pageView, pdfPage, type PdfPageModel } from "@/app/pdfPage";
import type { RefinementParameter, RefinementResult } from "@/core/refinement/types";
import type { PdfPattern } from "@/core/diffraction/types";
import type { BoxcarRun } from "@/core/workflow/pdfBoxcar";
import { pdfCurves } from "@/core/workflow/pdf";
import { localModelParameters } from "@/core/workflow/pdfTwoPhaseXi";

export const XI = 6;
export const LOCAL_BOX = { min: 1.5, max: 6.5 };

/** The GaTa₄Se₈ demo at its refined values over 1.5–28 Å, with a converged result that describes them. */
export function fittedDemo(pattern?: PdfPattern): PdfPageModel {
  const demo = gata4se8PdfExample();
  const m = pdfPage(demo.structure, pattern ?? demo.pattern, { preset: { values: demo.refinedParams, fitRange: demo.fitRange } });
  const result: RefinementResult = { status: "converged", parameters: Object.fromEntries(m.params.map((p) => [p.id, p.value])), esd: {}, agreement: { rFactor: 0.1, rWeighted: 0.1 }, history: [] };
  return { ...m, result };
}

/** A local model: the fit's values with one position moved and one ADP enlarged, and the scale changed (which the local model must not take). */
function localValues(params: readonly RefinementParameter[]): Record<string, number> {
  const pos = params.find((p) => p.kind === "positionShift" || p.kind === "atomX" || p.kind === "atomY" || p.kind === "atomZ")!;
  const adp = params.find((p) => p.kind === "bIso" || p.kind === "uAniso")!;
  const scale = params.find((p) => p.kind === "pdfScale")!;
  return { ...Object.fromEntries(params.map((p) => [p.id, p.value])), [pos.id]: pos.value + 0.02, [adp.id]: adp.value * 1.6, [scale.id]: scale.value * 1.3 };
}

/** A scan whose first box (1.5–6.5 Å) holds the local values and second the fit's own. */
function runWith(m: PdfPageModel, local: Record<string, number>): BoxcarRun {
  const fit = Object.fromEntries(m.params.map((p) => [p.id, p.value]));
  const step = (values: Record<string, number>, id: string) => ({
    datasetId: id,
    result: { status: "converged" as const, parameters: values, esd: {}, agreement: { rFactor: 0.08, rWeighted: 0.08 }, history: [] },
    parameters: m.params.map((p) => ({ ...p, value: values[p.id] ?? p.value })),
    carried: true,
  });
  return {
    windows: [{ ...LOCAL_BOX, center: 4 }, { min: 2.5, max: 7.5, center: 5 }],
    series: [{ direction: "up", result: { steps: [step(local, "b0"), step(fit, "b1")], evolution: [] } }],
    width: 5,
    restarts: 0,
    freeIds: [],
  };
}

/**
 * The page on data built to hold a crossover of known length: G_obs = G_avg +
 * exp(−r/6)·(G_loc − G_avg) inside the fit window, G_avg the demo's fit and
 * G_loc its local values (scale, instrument and correlated motion the fit's),
 * with the scan that refined those values.
 */
export function crossoverPage(): { page: PdfPageModel; local: Record<string, number>; pattern: PdfPattern } {
  const m = fittedDemo();
  const v = pageView(m);
  const local = localValues(m.params);
  const loc = pdfCurves(v.fitStructure, m.pattern, localModelParameters(m.params, local), v.bindings, m.fitRange);
  const byR = new Map(v.curves.x.map((r, i) => [r, v.curves.yCalc[i]! + Math.exp(-r / XI) * (loc.yCalc[i]! - v.curves.yCalc[i]!)]));
  const pattern: PdfPattern = { ...m.pattern, points: m.pattern.points.map((p) => (byR.has(p.r) ? { ...p, gObs: byR.get(p.r)! } : p)) };
  const page = fittedDemo(pattern);
  return { page: { ...page, boxcarRun: runWith(page, local) }, local, pattern };
}
