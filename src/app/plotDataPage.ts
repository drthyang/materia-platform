/**
 * Export ▾ → Plot data, for the powder page: the page's own curves, fit range,
 * agreement and tick rows, handed to core/export/plotData.ts. The page gives
 * what it shows; this adds each reflection's integrated intensities (the
 * Validation view's Rietveld decomposition, core/workflow/obsCalc.ts), each
 * phase's refined cell and space group, and the positions on the data's axis.
 */

import type { StructureModel } from "@/core/crystal/types";
import type { PowderCurves } from "@/core/workflow/powder";
import { powderReflectionObsCalc } from "@/core/workflow/obsCalc";
import { plotDataFileName, plotDataJson, powderPlotData, type PlotTickRow, type PowderPlotData } from "@/core/export/plotData";
import { availableDisplayUnits, axisLabel, convertAxisValue, convertInterval, type AxisContext } from "@/visualization/axisUnits";
import type { PhaseTicks } from "@/visualization/reflectionTicks";
import { APP_VERSION } from "@/app/constants";
import { extentOf } from "@/app/powderPage";
import type { Session } from "@/app/powderSession";

export interface PlotDataPage {
  readonly session: Session;
  /** Every phase at its refined values, primary first (powderPage.ts refinedPhasesOf). */
  readonly refinedPhases: readonly StructureModel[];
  /** The curves on the page, in the data's unit. */
  readonly curves: PowderCurves;
  /** The tick rows on the page. */
  readonly rows: readonly PhaseTicks[];
  /** The points wR counts. */
  readonly inFit: readonly boolean[];
  readonly axis: AxisContext;
  /** The fit range where the user narrowed it, in the data's unit; null for the whole pattern. */
  readonly window: { readonly min: number; readonly max: number } | null;
  /** wR and R_exp as fractions; null where the page shows none. */
  readonly agreement: { readonly wR: number | null; readonly rExp: number | null; readonly gof: number | null };
}

/** The file's contents for the page. */
export function powderPlotDataOf(p: PlotDataPage): PowderPlotData {
  const s = p.session;
  const pattern = s.pattern;
  const unit = pattern.xUnit;
  const toD = availableDisplayUnits(p.axis).includes("dSpacing");
  // A view-only pattern (GSAS-II's own curves over TOF data) has no model of ours to take intensities from.
  const viewOnly = unit === "tof" && !!s.powderOverlay;
  const intensities = p.rows.length === 0 || viewOnly
    ? []
    : powderReflectionObsCalc(s.structure, pattern, s.powderParams, s.powderBindings, s.powderProfile, s.magnetic ?? null, p.window, s.extraPhases);
  const phaseIds = [s.structure.id, ...s.extraPhases.map((ph) => ph.id)];
  const rows: PlotTickRow[] = p.rows.map((row) => {
    const phase = row.kind === "nuclear" ? p.refinedPhases[phaseIds.indexOf(row.id)] : undefined;
    return {
      id: row.id,
      label: row.label,
      color: row.color,
      kind: row.kind,
      ticks: row.ticks,
      spaceGroup: phase?.spaceGroup.hermannMauguin,
      cell: phase ? { a: phase.cell.a, b: phase.cell.b, c: phase.cell.c, alpha: phase.cell.alpha, beta: phase.cell.beta, gamma: phase.cell.gamma } : undefined,
    };
  });
  const range = p.window ?? extentOf(p.curves.x);
  return powderPlotData({
    generator: `MATERIA ${APP_VERSION}`,
    title: s.structure.name || s.structure.id,
    dataName: s.rawData?.name ?? pattern.name,
    radiation: pattern.radiation,
    xUnit: unit,
    xLabel: axisLabel(unit),
    curves: p.curves,
    sigma: pattern.points.map((pt) => pt.sigma),
    d: !toD ? undefined : unit === "dSpacing" ? p.curves.x : p.curves.x.map((x) => convertAxisValue(x, unit, "dSpacing", p.axis)),
    inFit: p.inFit,
    fitRange: range,
    narrowed: p.window !== null,
    fitRangeD: toD ? convertInterval(range, unit, "dSpacing", p.axis) : undefined,
    agreement: p.agreement,
    rows,
    intensities,
    xOfD: (d) => convertAxisValue(d, "dSpacing", unit, p.axis),
  });
}

/** The download: its name and text. */
export function powderPlotFile(p: PlotDataPage): { name: string; text: string } {
  const data = powderPlotDataOf(p);
  return { name: plotDataFileName(data.data.name), text: plotDataJson(data) };
}
