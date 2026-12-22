/**
 * Boxcar view for the PDF workbench plot card: how each refined parameter
 * drifts as a fixed-width r-window slides across G(r).
 *
 * The reading is the point of the whole feature — a value that changes with the
 * box center means the local structure differs from the average one — so the
 * panel is built around ONE parameter track at a time (picked from a chip row),
 * drawn with its per-box esd bars, plus the Rw-vs-r context strip that says
 * whether each box was fitted well enough for its value to mean anything.
 *
 * The plan lives HERE rather than in the parameter panel: these settings shape
 * this view's result and nothing else, so they sit with the run button and the
 * plot they produce, and the refinement panel keeps one job and one primary
 * action. It reads in three groups — the range (the tab's own r bounds,
 * independent of the fit window), the boxes (width, step, direction,
 * restarts) and the starting point (the current fit, with any edits made on
 * this tab and a Reset back to it) — and the scan never writes to the main fit.
 *
 * The plot gets the card. Once a run is on screen the plan folds into a
 * one-line summary in the toolbar, the run's caption rides the chip row, and
 * the per-box table stays closed until asked for: a box is read, and adopted,
 * by picking it on the plot. On a laptop-sized card the track used to get
 * ~50 px of height under all of that.
 *
 * Its second view, Correlation length, refines nothing: it integrates the
 * misfit of the fit on screen in the same boxes and fits an exponential decay
 * to it (core/workflow/pdfCorrelationLength.ts), so the length over which the
 * local structure departs from the average one is read as ξ.
 */

import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  boxcarStepIndex,
  xiLocalPatch,
  type BoxcarDirection,
  type BoxcarDirectionChoice,
  type BoxcarPlan,
  type BoxcarRun,
  type BoxcarSeries,
} from "@/core/workflow/pdfBoxcar";

// The run/plan data types live in the core (a project file carries them); the
// panel's callers always imported them from here.
export type { BoxcarDirectionChoice, BoxcarPlan, BoxcarRun, BoxcarSeries };
import { color, fz, mono, primaryButton, secondaryButton, uppercaseLabel } from "@/app/theme";
import {
  TRACK_PAD,
  TRACK_X_INSET,
  boxSpacingPx,
  fmtTick,
  monoLabelFits,
  pickReachPx,
  positiveTicks,
  rwSlotPx,
  tickValues,
  trackLayout,
} from "@/app/ui/boxcarLayout";
import { InfoBadge } from "@/app/ui/InfoBadge";
import { decayFloorAt, expDecayAt, xiMethodOf, xiStepOf, type XiView } from "@/core/workflow/pdfCorrelationLength";
import { crossover } from "@/core/workflow/pdfTwoPhaseXi";
import type { BoxcarStartRow, JointXiView, LocalBox, TwoPhaseXiView } from "@/app/pdfPage";
import type { PdfJointXi } from "@/core/project/types";
import { jointUncertainty, jointWarningLines, signedDeltaChi2, twoPhaseForms } from "@/core/workflow/pdfTwoPhaseJointReading";
import { CROSSOVER_FORM_CAUTION } from "@/core/workflow/pdfTwoPhaseJoint";
import { SegmentedToggle } from "@/app/ui/SegmentedToggle";
import { clientToSvgUser, nearestPointIndex } from "@/visualization/hitTest";
import { linearScale } from "@/visualization/scale";

/** {@link boxcarStepIndex} bound to a series (see there for the ordering rule). */
export function stepIndexFor(series: BoxcarSeries, windowIndex: number, total: number): number {
  return boxcarStepIndex(series.direction, windowIndex, total, series.result.steps.length);
}

/** What the current plan resolves to against the tab's range. */
export interface BoxcarPlanInfo {
  /** Boxes the settings fit inside the window. */
  readonly count: number;
  /** Why the plan cannot run, as user-facing prose (null when it can). */
  readonly issue: string | null;
  /** The r window being scanned (the tab's own range). */
  readonly range: { readonly min: number; readonly max: number };
  /** Where the last box's right edge lands, or null for an unusable plan. */
  readonly scannedMax: number | null;
}

export interface BoxcarPanelProps {
  readonly run: BoxcarRun | null;
  readonly busy: boolean;
  /** Boxes completed / planned, while a scan runs. */
  readonly progress: { readonly done: number; readonly total: number } | null;
  readonly onRun: () => void;
  readonly onCancel: () => void;
  /** Why the panel cannot start a scan right now (disables Run, shown as prose). */
  readonly blockedReason: string | null;
  readonly plan: BoxcarPlan;
  readonly planInfo: BoxcarPlanInfo;
  readonly onPlanChange: (patch: Partial<BoxcarPlan>) => void;
  /** The r span the G(r) covers — the bounds must lie on it. */
  readonly dataRange: RRange;
  /** The Refinement tab's fit window ("Use fit range"). */
  readonly fitRange: RRange;
  readonly onRangeChange: (patch: Partial<RRange>) => void;
  readonly onRangeFromFit: () => void;
  /** Where the scan starts: each refinable row with the tab's edits, and
   *  whether that is exactly the current fit. */
  readonly start: { readonly rows: readonly BoxcarStartRow[]; readonly current: boolean };
  /** The main fit's Rw (fraction), or null before a fit. */
  readonly fitRw: number | null;
  readonly onStartChange: (id: string, patch: { readonly free?: boolean; readonly value?: number }) => void;
  readonly onStartReset: () => void;
  /** Parameter labels by id (falls back to the id). */
  readonly labels: ReadonlyMap<string, string>;
  /** Download the series as CSV. */
  readonly onExportCsv: () => void;
  /** Adopt one box's refined values into the parameter panel (by series and
   *  ascending window index — a compared run has two candidates per box). */
  readonly onAdoptStep: (seriesIndex: number, windowIndex: number) => void;
  /** Which view the tab shows: the per-box refinement, or ξ from the fit's misfit. */
  readonly view: BoxcarView;
  readonly onViewChange: (view: BoxcarView) => void;
  /** ξ from the fit on screen on this tab's plan (null while the view is not shown). */
  readonly xi: XiView | null;
  /** The ξ view's plan against the tab's range: the boxes on the view's own step. */
  readonly xiPlanInfo: BoxcarPlanInfo;
  /** Download the ξ boxes and the fit as CSV. */
  readonly onExportXiCsv: () => void;
  /** The two-phase ξ on this tab's plan (null while the view is not shown or reads the misfit's decay). */
  readonly twoPhase: TwoPhaseXiView | null;
  /** Download the two-phase projection and fit as CSV. */
  readonly onExportTwoPhaseCsv: () => void;
  /** The joint two-phase fit: its last result and whether it can run (null while the two-phase view is not shown). */
  readonly joint: JointXiView | null;
  /** The ξ view's own run in flight: "Fit local structure" or "Refine jointly". */
  readonly xiRun: "localFit" | "joint" | null;
  /** Why neither of the ξ view's runs can start now (another run holds the engine), or null. */
  readonly xiRunBlocked: string | null;
  /** Load a CIF as the two-phase fit's local structure. */
  readonly onLoadLocalStructure: (file: File) => void;
  /** Refine the local structure over the lowest box. */
  readonly onFitLocalStructure: () => void;
  /** Refine the average model's free rows with ξ and a (never written to the rows). */
  readonly onRefineJointly: () => void;
}

/** The tab's two views. */
export type BoxcarView = "scan" | "xi";

const VIEW_OPTIONS = [
  { id: "scan", label: "Refine per box", title: "Refine the free parameters inside each box and plot how they drift with r" },
  {
    id: "xi",
    label: "Correlation length",
    title: "The correlation length ξ of the local structure: the crossover from a local model to the average fit, or the decay of the fit's misfit. Beta: the method is under review, so check ξ against an independent analysis before you rely on it. ξ assumes a crossover form; not a twin size",
    beta: true,
  },
] as const;

/** The ξ view's two readings. */
const METHOD_OPTIONS = [
  { id: "twoPhase", label: "Two-phase fit", title: "Fit G(r) as the average model plus a·γ(r)·(local − average): the local model from one box of the scan or a local structure, γ = exp(−r/ξ) or spherical regions of diameter d" },
  { id: "misfit", label: "Misfit decay", title: "Integrate |G_obs − G_calc| of the fit on screen in each box and fit its decay: ⟨E(r)·(a·exp(−r/ξ) + c)⟩ + bk, the fit's Q_damp envelope E(r) inside the model (a·exp(−r_b/ξ) + bk without Q_damp). ξ is the misfit's 1/e decay length" },
] as const;

type RRange = { readonly min: number; readonly max: number };

/** Series ink: the two passes read like the two curves on the fit plot. */
const SERIES_INK: Record<BoxcarDirection, string> = { up: color.calc, down: color.obs };
const DIRECTION_LABEL: Record<BoxcarDirection, string> = { up: "low → high r", down: "high → low r" };
/** The plan's direction choice, as the folded plan summary words it. */
const PLAN_DIRECTION_LABEL: Record<BoxcarDirectionChoice, string> = { up: "low → high r", down: "high → low r", both: "both directions" };

/** Fallback drawing box before the container has been measured. */
const FALLBACK = { width: 620, height: 300 };

/** The element's live content box — the plot draws to these exact numbers, so
 *  it fills whatever the flex layout gives it instead of letterboxing inside a
 *  fixed aspect ratio (the card's height is viewport-dependent). */
function useElementSize<T extends HTMLElement>(): [React.RefObject<T>, { width: number; height: number }] {
  const ref = useRef<T>(null);
  const [size, setSize] = useState(FALLBACK);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([entry]) => {
      const box = entry?.contentRect;
      if (!box) return;
      setSize({ width: Math.max(240, box.width), height: Math.max(160, box.height) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size];
}

/** The plan against the range, in full: the open plan bar's line, and the
 *  folded summary's tooltip. */
function planDetail(plan: BoxcarPlan, info: BoxcarPlanInfo): string {
  if (info.issue) return info.issue;
  return (
    `${info.count} box${info.count === 1 ? "" : "es"} · ` +
    `${info.range.min.toFixed(2)}–${(info.scannedMax ?? info.range.max).toFixed(2)} Å` +
    (info.scannedMax !== null && info.scannedMax < info.range.max - 1e-6
      ? ` (last ${(info.range.max - info.scannedMax).toFixed(2)} Å has no room for a full box)`
      : "") +
    // step > width samples the span rather than covering it — say so,
    // or the r span above reads as continuous coverage.
    (plan.step > plan.width ? ` · ${(plan.step - plan.width).toFixed(2)} Å gaps between boxes` : "") +
    (plan.direction === "both" || plan.randomStart
      ? ` · ${info.count * (plan.randomStart ? plan.restarts + 1 : 1) * (plan.direction === "both" ? 2 : 1)} fits total`
      : "")
  );
}

/** The plan in one line, for the toolbar once a run is on screen. */
function planSummary(plan: BoxcarPlan, info: BoxcarPlanInfo): string {
  return (
    `${fmtR(info.range.min)}–${fmtR(info.range.max)} Å · ${plan.width} Å box · ${plan.step} Å step · ${PLAN_DIRECTION_LABEL[plan.direction]} · ` +
    `${info.count} box${info.count === 1 ? "" : "es"}` +
    (plan.randomStart ? ` · ${plan.restarts} restart${plan.restarts === 1 ? "" : "s"}` : "")
  );
}

/** An r bound as typed: no trailing zeros. */
function fmtR(x: number): string {
  return String(+x.toFixed(3));
}

/** A starting value, short enough for its field. */
function fmtStart(x: number): string {
  return String(+x.toPrecision(6));
}

export function BoxcarPanel({
  run, busy, progress, onRun, onCancel, blockedReason, plan, planInfo, onPlanChange, labels, onExportCsv, onAdoptStep,
  dataRange, fitRange, onRangeChange, onRangeFromFit, start, fitRw, onStartChange, onStartReset,
  view, onViewChange, xi, xiPlanInfo, onExportXiCsv, twoPhase, onExportTwoPhaseCsv,
  joint, xiRun, xiRunBlocked, onLoadLocalStructure, onFitLocalStructure, onRefineJointly,
}: BoxcarPanelProps): JSX.Element {
  // Parameters worth a chip: free during the run (fixed rows are flat lines by
  // construction) and carrying a value in at least one box of some pass.
  const trackIds = useMemo(() => {
    if (!run) return [];
    const freeSet = new Set(run.freeIds);
    const ids: string[] = [];
    for (const e of run.series[0]?.result.evolution ?? []) {
      if (!freeSet.has(e.parameterId)) continue;
      const anyValue = run.series.some((s) =>
        s.result.evolution.find((x) => x.parameterId === e.parameterId)?.values.some((v) => v !== undefined && Number.isFinite(v)),
      );
      if (anyValue) ids.push(e.parameterId);
    }
    return ids;
  }, [run]);

  const [shownId, setShownId] = useState<string | null>(null);
  // A new scan (or a different free set) invalidates the selection; default to
  // the first track so the tab is never an empty frame after a run.
  useEffect(() => {
    setShownId((prev) => (prev && trackIds.includes(prev) ? prev : trackIds[0] ?? null));
  }, [trackIds]);

  // The plan bar is the first thing to set before a scan and a detail after
  // one: with a run on screen it folds into the toolbar's summary, and every
  // new scan folds it again (starting a scan clears the run on screen). A plan
  // that cannot run stays open — it is what the user has to fix.
  const hasRun = run !== null;
  const [planOpen, setPlanOpen] = useState(false);
  useEffect(() => {
    if (!hasRun) setPlanOpen(false);
  }, [hasRun]);
  const showPlan = !hasRun || planOpen || planInfo.issue !== null;
  // The parameter list is the detail of the starting point, opened on demand.
  const [startOpen, setStartOpen] = useState(false);
  const freeCount = start.rows.filter((r) => r.free).length;

  // The per-box table is the numbers behind the plot, not the reading.
  const [tableOpen, setTableOpen] = useState(false);
  const tableRef = useRef<HTMLDivElement>(null);

  // The box picked on the plot (ascending window index): read under the plot,
  // highlighted in the table, adoptable from either. A run's windows are one
  // list for its whole life, so a new list means a new scan's plan.
  const [selected, setSelected] = useState<number | null>(null);
  const windows = run?.windows;
  useEffect(() => {
    setSelected(null);
  }, [windows]);
  useEffect(() => {
    if (!tableOpen || selected === null) return;
    tableRef.current?.querySelector(`[data-wi="${selected}"]`)?.scrollIntoView({ block: "nearest" });
  }, [tableOpen, selected]);

  /**
   * The selected parameter, aligned onto the ascending window list: one row per
   * box per pass. This is where a "down" pass's reversed step order is undone,
   * so everything downstream — plot, table, CSV, the direction comparison —
   * reads left to right in r regardless of which way the fit walked.
   */
  const aligned = useMemo(() => {
    if (!run || shownId === null) return null;
    const total = run.windows.length;
    const passes = run.series.map((s) => {
      const evo = s.result.evolution.find((e) => e.parameterId === shownId);
      const cells = run.windows.map((w, wi) => {
        const si = stepIndexFor(s, wi, total);
        const step = si >= 0 ? s.result.steps[si] : undefined;
        if (!step || !evo) return null;
        const value = evo.values[si];
        const esd = evo.esd[si];
        return {
          center: w.center,
          min: w.min,
          max: w.max,
          windowIndex: wi,
          value: value !== undefined && Number.isFinite(value) ? value : null,
          esd: esd !== undefined && Number.isFinite(esd) ? esd : null,
          rw: step.result.agreement.rWeighted ?? null,
          status: step.result.status,
        };
      });
      return { direction: s.direction, cells };
    });
    return { total, passes };
  }, [run, shownId]);

  /**
   * The comparison the two-pass run exists for: how far apart the directions
   * land at each box, in units of their combined esd. Seeding forward is what
   * makes a boxcar path-dependent, so a track that reproduces from both ends is
   * a track you can believe; a large separation means the fit is following its
   * starting point, not the data.
   */
  const hysteresis = useMemo(() => {
    if (!aligned || aligned.passes.length < 2) return null;
    const [a, b] = aligned.passes;
    let worst: { center: number; sigma: number; delta: number } | null = null;
    let compared = 0;
    for (let i = 0; i < aligned.total; i++) {
      const x = a!.cells[i];
      const y = b!.cells[i];
      if (!x || !y || x.value === null || y.value === null) continue;
      compared++;
      const delta = Math.abs(x.value - y.value);
      // Combined esd of the two independent fits; fall back to whichever exists
      // so a box with one missing esd still contributes its raw separation.
      const ex = x.esd ?? 0;
      const ey = y.esd ?? 0;
      const sigma = Math.hypot(ex, ey);
      const ratio = sigma > 0 ? delta / sigma : Infinity;
      if (!worst || ratio > (worst.sigma > 0 ? worst.delta / worst.sigma : Infinity)) {
        worst = { center: x.center, sigma, delta };
      }
    }
    if (!worst || compared === 0) return null;
    const ratio = worst.sigma > 0 ? worst.delta / worst.sigma : Infinity;
    return { compared, worst, ratio };
  }, [aligned]);

  const shownLabel = shownId !== null ? labels.get(shownId) ?? shownId : "";
  // A scan in flight keeps the tab on its view.
  const viewToggle = <SegmentedToggle options={VIEW_OPTIONS} value={view} onChange={(v) => { if (!busy) onViewChange(v); }} />;

  if (view === "xi") {
    return (
      <CorrelationLengthView
        toggle={viewToggle}
        xi={xi}
        plan={plan}
        planInfo={xiPlanInfo}
        dataRange={dataRange}
        fitRange={fitRange}
        onRangeChange={onRangeChange}
        onRangeFromFit={onRangeFromFit}
        onPlanChange={onPlanChange}
        onExportCsv={onExportXiCsv}
        twoPhase={twoPhase}
        onExportTwoPhaseCsv={onExportTwoPhaseCsv}
        busy={busy || xiRun !== null}
        joint={joint}
        xiRun={xiRun}
        xiRunBlocked={xiRunBlocked}
        onLoadLocalStructure={onLoadLocalStructure}
        onFitLocalStructure={onFitLocalStructure}
        onRefineJointly={onRefineJointly}
        onCancel={onCancel}
      />
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10, height: "100%", minHeight: 0 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, rowGap: 6, flexWrap: "wrap" }}>
        {viewToggle}
        <button
          style={{ ...primaryButton, opacity: busy || blockedReason !== null ? 0.55 : 1 }}
          disabled={busy || blockedReason !== null}
          onClick={onRun}
          title={
            blockedReason ??
            `Slide the box across the range and refine the ticked parameters inside each position (${planInfo.count} boxes), each box seeded from the previous one.`
          }
        >
          {busy ? <span className="wb-shimmer-text">Scanning…</span> : "Run boxcar scan"}
        </button>
        {busy && (
          <button style={secondaryButton} onClick={onCancel} title="Abort the scan — the boxes already fitted are kept">
            Cancel
          </button>
        )}
        {progress && busy ? (
          <span style={{ fontFamily: mono, fontSize: fz.small, color: color.secondary }}>
            box {progress.done}/{progress.total}
          </span>
        ) : null}
        {run && !busy ? (
          <button style={secondaryButton} onClick={onExportCsv} title="Download every parameter's value and esd against the box center as CSV">
            Export CSV
          </button>
        ) : null}
        {/* The plan, folded: what the NEXT scan will do. The run on screen
            carries its own settings (its caption is in the chip row below).
            After Export, so on a phone it wraps to a row of its own rather
            than pushing Export to a third. */}
        {hasRun && planInfo.issue === null && (
          <button
            style={{ ...planToggle, ...(showPlan ? planToggleOpen : {}) }}
            onClick={() => setPlanOpen((o) => !o)}
            aria-expanded={showPlan}
            title={`Next scan: ${planDetail(plan, planInfo)}. Click to ${showPlan ? "fold the plan away" : "edit the plan"} — the run on screen keeps its own settings.`}
          >
            <span style={{ color: color.faint }}>plan</span>
            {planSummary(plan, planInfo)}
            <span aria-hidden style={{ color: color.faint }}>{showPlan ? "▴" : "▾"}</span>
          </button>
        )}
        <span style={{ flex: 1 }} />
        <InfoBadge
          width={340}
          align="right"
          text={
            <span>
              A <b>boxcar</b> scan refines the same model inside a fixed-width r-window
              slid across G(r), and plots each parameter at its box <b>center</b>. A track
              that drifts means the structure the PDF sees changes with length scale — the
              local structure at low r differing from the average (Bragg) one at high r;
              a flat track means one model describes every length scale.
              <br />
              <br />
              Read a value only where its box fitted well (the Rw strip) and where the
              drift is large compared with the esds. Those esds come from uniform weights
              over G(r), so compare them with each other rather than as absolute
              uncertainties — and they grow as the box shrinks, because a narrow box holds
              fewer points.
              <br />
              <br />
              Each box is seeded from the previous one, which makes the series
              path-dependent: <b>random restarts</b> re-search each box around its seed,
              and scanning <b>both</b> directions checks the same thing from the other
              end. Click a box on the plot (or step with ← →) to read it under the plot;
              <b> Adopt</b> loads its values into the parameter panel. The <b>box table</b>{" "}
              lists every box.
            </span>
          }
        />
      </div>

      {/* The plan. Editing it never disturbs a run already on screen — the run
          carries its own settings — so a user can compare a finished scan
          against the next one's plan before spending the time. Three groups,
          in the order a scan is set up: where, how, from what. */}
      {showPlan && (
        <div style={settingsCard}>
          <div style={settingsGrid}>
            <section style={group} aria-label="Range">
              <GroupHead
                label="Range"
                help={
                  <span>
                    The r span the boxes slide across. It is this tab's own: it starts at the
                    Refinement tab's fit window, and once you edit it or run a scan, moving the
                    fit window no longer moves it (<b>Use fit range</b> copies it again). Both
                    bounds must lie on the data, and at least two boxes must fit between them.
                  </span>
                }
              />
              <div style={fieldRow}>
                <label style={fieldLabel}>
                  r
                  <NumberField value={planInfo.range.min} min={0} disabled={busy} ariaLabel="Lower r bound (Å)" onCommit={(min) => onRangeChange({ min })} />
                </label>
                <label style={fieldLabel}>
                  to
                  <NumberField value={planInfo.range.max} min={0} disabled={busy} ariaLabel="Upper r bound (Å)" onCommit={(max) => onRangeChange({ max })} />
                  Å
                </label>
              </div>
              <div style={hintRow}>
                <span>data {fmtR(dataRange.min)}–{fmtR(dataRange.max)} Å</span>
                {(Math.abs(planInfo.range.min - fitRange.min) > 1e-9 || Math.abs(planInfo.range.max - fitRange.max) > 1e-9) && (
                  <button
                    style={linkBtn}
                    disabled={busy}
                    onClick={onRangeFromFit}
                    title="Set this tab's range to the Refinement tab's fit window"
                  >
                    Use fit range ({fmtR(fitRange.min)}–{fmtR(fitRange.max)} Å)
                  </button>
                )}
              </div>
            </section>

            <section style={group} aria-label="Boxes">
              <GroupHead
                label="Boxes"
                help={
                  <span>
                    <b>Width</b>: every box has exactly this width, so the values are comparable
                    across the scan. Too narrow and a box holds too few G(r) points to determine
                    the free parameters.
                    <br />
                    <b>Step</b>: how far the box advances between fits. Half the width gives
                    overlapping boxes — a smoother track at twice the cost.
                    <br />
                    <b>Direction</b>: low → high r walks outward from the local structure;
                    high → low r starts from the average one; <b>both</b> scans the same boxes
                    both ways and plots the two tracks together — where they separate, the fit is
                    following its seed rather than the data.
                    <br />
                    <b>Random restarts</b>: refine this many perturbed starts per box beside the
                    seed and keep the best, for a track that inherited a bad box. Costs
                    (restarts + 1)× the scan time.
                  </span>
                }
              />
              <div style={fieldRow}>
                <label style={fieldLabel} title="Width of the fitting box in Å">
                  width
                  <NumberField value={plan.width} min={0.1} disabled={busy} ariaLabel="Box width (Å)" onCommit={(width) => onPlanChange({ width })} />
                  Å
                </label>
                <label style={fieldLabel} title="How far the box advances between fits, in Å">
                  step
                  <NumberField value={plan.step} min={0.05} disabled={busy} ariaLabel="Box step (Å)" onCommit={(step) => onPlanChange({ step })} />
                  Å
                </label>
              </div>
              <SegmentedToggle
                options={[
                  { id: "up", label: "low → high r", title: "Start at the smallest r and walk outward — each box seeded from the one before, so the local structure is carried into the average one" },
                  { id: "down", label: "high → low r", title: "Start at the largest r and walk inward — seeded from the average structure, the usual way to test whether the local structure departs from it" },
                  { id: "both", label: "both", title: "Scan the same boxes BOTH ways from the same starting model and plot the two tracks together. Where they agree, the drift is in the data; where they separate, the fit is following its seed rather than the G(r) — the boxcar's characteristic failure. Costs two passes." },
                ] as const}
                value={plan.direction}
                onChange={(direction) => { if (!busy) onPlanChange({ direction }); }}
              />
              <label
                style={{ ...fieldLabel, cursor: busy ? "default" : "pointer" }}
                title="Random restarts per box: refine this many randomly perturbed starts beside the seed and keep the lowest-χ² one"
              >
                <input
                  type="checkbox"
                  checked={plan.randomStart}
                  disabled={busy}
                  onChange={(e) => onPlanChange({ randomStart: e.target.checked })}
                  style={{ accentColor: color.primary, margin: 0 }}
                />
                random restarts
                {plan.randomStart && (
                  <NumberField
                    value={plan.restarts}
                    min={1}
                    max={20}
                    integer
                    width={44}
                    disabled={busy}
                    ariaLabel="Random restarts per box"
                    onCommit={(restarts) => onPlanChange({ restarts })}
                  />
                )}
                {plan.randomStart ? "per box" : ""}
              </label>
            </section>

            <section style={group} aria-label="Starting point">
              <GroupHead
                label="Starting point"
                help={
                  <span>
                    The first box starts from the current fit on the Refinement tab: its values,
                    and which rows are free. Tick or untick rows, or change a start value, to
                    start this scan differently — those edits stay on this tab and never change
                    the main fit. <b>Reset to current fit</b> drops them. Each later box starts
                    from the box before it.
                    <br />
                    <br />
                    Keep the cell and an ADP free, and hold Qdamp/Qbroad at their calibrated
                    values — they are properties of the diffractometer, not of r, so letting them
                    float per box turns real drift into scatter.
                  </span>
                }
              />
              <div style={{ fontSize: fz.small, color: color.ink }}>
                {start.current ? "Current fit" : "Current fit, edited here"}
                {fitRw !== null && Number.isFinite(fitRw) ? (
                  <span style={{ fontFamily: mono, fontSize: fz.micro, color: color.secondary }}> · Rw {(100 * fitRw).toFixed(2)}%</span>
                ) : null}
              </div>
              <div style={hintRow}>
                <button
                  style={disclosureBtn}
                  onClick={() => setStartOpen((o) => !o)}
                  aria-expanded={startOpen}
                  title={startOpen ? "Hide the parameter list" : "Choose which parameters each box refines and where the first box starts"}
                >
                  {startOpen ? "▾" : "▸"} {freeCount} of {start.rows.length} refined
                </button>
              </div>
              <div>
                <button
                  style={{ ...resetBtn, ...(start.current || busy ? resetBtnIdle : {}) }}
                  disabled={start.current || busy}
                  onClick={onStartReset}
                  title={start.current ? "Already starting from the current fit" : "Drop this tab's edits and start from the current fit's values and free rows"}
                >
                  Reset to current fit
                </button>
              </div>
            </section>
          </div>

          {startOpen && (
            <StartTable rows={start.rows} busy={busy} onChange={onStartChange} />
          )}

          <div style={{ ...planLine, color: planInfo.issue ? color.warnInk : color.secondary }} role={planInfo.issue ? "alert" : undefined}>
            {planInfo.issue ? `⚠ ${planInfo.issue}` : planDetail(plan, planInfo)}
          </div>
        </div>
      )}

      {blockedReason && !busy && blockedReason !== planInfo.issue ? (
        <div style={{ fontSize: fz.small, color: color.warnInk }}>⚠ {blockedReason}</div>
      ) : null}

      {run ? (
        <>
          <div style={{ display: "flex", alignItems: "center", gap: 6, rowGap: 5, flexWrap: "wrap" }}>
            {trackIds.map((id) => (
              <button
                key={id}
                onClick={() => setShownId(id)}
                style={{ ...chip, ...(id === shownId ? chipActive : {}) }}
                title={`Plot ${labels.get(id) ?? id} against the box center`}
              >
                {labels.get(id) ?? id}
              </button>
            ))}
            {trackIds.length === 0 && (
              <span style={{ fontSize: fz.small, color: color.secondary }}>
                No free parameter produced a value — free some rows in the parameter panel and scan again.
              </span>
            )}
            {/* What produced these numbers, in one line, beside the legend.
                Everything a reader has to be TOLD rather than reminded of —
                what a boxcar shows, how to read the esds, what Adopt does —
                lives in the "?" above, so this stays a caption. */}
            <span style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center", justifyContent: "flex-end", gap: 12, rowGap: 4, flexWrap: "wrap", fontFamily: mono, fontSize: fz.micro, color: color.secondary }}>
              {run.series.length > 1 &&
                run.series.map((s) => (
                  <span key={s.direction} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                    <span style={{ width: 14, height: 2, background: SERIES_INK[s.direction], display: "inline-block" }} />
                    {DIRECTION_LABEL[s.direction]}
                  </span>
                ))}
              <span>
                {busy ? (
                  <b style={{ color: color.primary }}>scanning · </b>
                ) : run.partial ? (
                  <b style={{ color: color.noteInk }}>stopped early · </b>
                ) : null}
                {run.windows.length} boxes · {run.width} Å · {fmtR(run.windows[0]?.min ?? 0)}–{fmtR(run.windows.at(-1)?.max ?? 0)} Å ·{" "}
                {run.series.length > 1 ? "both directions" : DIRECTION_LABEL[run.series[0]?.direction ?? "up"]}
                {run.restarts > 0 ? ` · best of ${run.restarts + 1} starts per box` : " · seeded, no restarts"}
              </span>
            </span>
          </div>

          {/* The verdict of a two-pass run, stated rather than left to the eye:
              agreement means the drift is in the data, separation means the fit
              is following its seed. */}
          {hysteresis && (
            <div
              style={{
                ...verdictBar,
                border: `1px solid ${hysteresis.ratio <= 2 ? color.okBorder : color.noteBorder}`,
                background: hysteresis.ratio <= 2 ? color.okBg : color.noteBg,
                color: hysteresis.ratio <= 2 ? color.okInk : color.noteInk,
              }}
            >
              <b>
                {hysteresis.ratio <= 2
                  ? "The two directions agree"
                  : "The two directions disagree — this track is path-dependent"}
              </b>
              <span style={{ fontFamily: mono }}>
                worst gap {Number.isFinite(hysteresis.ratio) ? `${hysteresis.ratio.toFixed(1)}σ` : "—"}
                {" ("}
                {hysteresis.worst.delta.toPrecision(3)}
                {hysteresis.worst.sigma > 0 ? ` vs esd ${hysteresis.worst.sigma.toPrecision(2)}` : " (no esd)"}
                {`) at r = ${hysteresis.worst.center.toFixed(2)} Å · ${hysteresis.compared} boxes compared`}
              </span>
            </div>
          )}

          {/* The plot is the headline and takes the region; the picked box's
              line sits under it, and the table — its numbers — only takes a
              share once opened. */}
          {aligned && shownId !== null && (
            <div style={{ flex: "1 1 auto", minHeight: 0, display: "flex", flexDirection: "column", gap: 8 }}>
              {/* Stacked (phone, portrait tablet) the plot gets a height of
                  its own instead (workbench.css, .wb-boxcar-plot). */}
              <div className="wb-boxcar-plot" style={{ flex: tableOpen ? "3 1 0" : "1 1 0", minHeight: 160 }}>
                <TrackPlot passes={aligned.passes} label={shownLabel} selected={selected} onSelect={setSelected} />
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 10, rowGap: 4, flexWrap: "wrap", flex: "0 0 auto" }}>
                <button
                  style={disclosureBtn}
                  onClick={() => setTableOpen((o) => !o)}
                  aria-expanded={tableOpen}
                  title={tableOpen ? "Hide the per-box table" : "List every box: its window, Rw and value, with Adopt"}
                >
                  {tableOpen ? "▾" : "▸"} box table
                </button>
                <BoxReadout
                  passes={aligned.passes}
                  selected={selected}
                  label={shownLabel}
                  busy={busy}
                  onAdopt={onAdoptStep}
                  onClear={() => setSelected(null)}
                />
              </div>
              {tableOpen && (
                <div ref={tableRef} className="wb-boxcar-table" style={{ flex: "2 1 0", minHeight: 74, overflow: "auto" }}>
                  <StepTable
                    run={run}
                    aligned={aligned}
                    shownId={shownId}
                    labels={labels}
                    onAdoptStep={onAdoptStep}
                    busy={busy}
                    selected={selected}
                    onSelect={setSelected}
                  />
                </div>
              )}
            </div>
          )}
        </>
      ) : (
        <div style={{ color: color.secondary, fontSize: fz.small, lineHeight: 1.55 }}>
          Set the range and boxes above, then run the scan.
        </div>
      )}
    </div>
  );
}

/**
 * The Correlation length view, in two readings (the plan's `xiMethod`). The
 * two-phase fit, the default: G(r) as the fit on screen plus a·γ(r) times the
 * difference a box of the last scan's local model makes (pdfTwoPhaseXi.ts),
 * with the box picked under Local model. The misfit's decay: the fit's misfit
 * integrated in each box of the plan, and y = a·exp(−r_b/ξ) + bk fitted to
 * the integrals. Nothing is refined, so either follows the fit as it changes.
 * The range and width are the tab's, shared with the scan; the step is the
 * view's own (2.5 Å, half the default box, until edited), so the scan keeps
 * its finer default.
 */
function CorrelationLengthView({ toggle, xi, plan, planInfo, dataRange, fitRange, onRangeChange, onRangeFromFit, onPlanChange, onExportCsv, twoPhase, onExportTwoPhaseCsv, busy, joint, xiRun, xiRunBlocked, onLoadLocalStructure, onFitLocalStructure, onRefineJointly, onCancel }: {
  toggle: JSX.Element;
  joint: JointXiView | null;
  xiRun: "localFit" | "joint" | null;
  xiRunBlocked: string | null;
  onLoadLocalStructure: (file: File) => void;
  onFitLocalStructure: () => void;
  onRefineJointly: () => void;
  onCancel: () => void;
  xi: XiView | null;
  twoPhase: TwoPhaseXiView | null;
  onExportTwoPhaseCsv: () => void;
  plan: BoxcarPlan;
  planInfo: BoxcarPlanInfo;
  dataRange: RRange;
  fitRange: RRange;
  onRangeChange: (patch: Partial<RRange>) => void;
  onRangeFromFit: () => void;
  onPlanChange: (patch: Partial<BoxcarPlan>) => void;
  onExportCsv: () => void;
  busy: boolean;
}): JSX.Element {
  const e = xi?.estimate ?? null;
  const fit = e?.fit ?? null;
  // The plan's own issue is on the plan line; the rest is said once, here.
  const problem = xi?.blocked ?? (planInfo.issue === null ? e?.issue ?? null : null);
  const cautions = [...(xi?.notes ?? []), ...(e?.warnings ?? [])];
  // How ξ was read and its cautions fold under one line, so the plot keeps the room.
  const [notesOpen, setNotesOpen] = useState(false);
  const onFit = Math.abs(planInfo.range.min - fitRange.min) < 1e-9 && Math.abs(planInfo.range.max - fitRange.max) < 1e-9;
  const method = xiMethodOf(plan);
  const two = method === "twoPhase";
  const t = twoPhase?.estimate ?? null;
  const methodToggle = <SegmentedToggle options={METHOD_OPTIONS} value={method} onChange={(v) => { if (!busy) onPlanChange({ xiMethod: v }); }} />;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10, height: "100%", minHeight: 0 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, rowGap: 6, flexWrap: "wrap" }}>
        {toggle}
        {methodToggle}
        {two && t?.fits && !twoPhase?.blocked ? (
          <button style={secondaryButton} onClick={onExportTwoPhaseCsv} title="Download each box's projection γ_b and the fitted crossovers as CSV">
            Export CSV
          </button>
        ) : null}
        {!two && e && e.boxes.length > 0 && !xi?.blocked ? (
          <button style={secondaryButton} onClick={onExportCsv} title="Download each box's integrated misfit and the fitted decay as CSV">
            Export CSV
          </button>
        ) : null}
        <span style={{ flex: 1 }} />
        {two ? (
          <InfoBadge
            width={380}
            align="right"
            text={
              <span>
                Inside a locally ordered region the atoms follow the <b>local</b> model; a pair
                whose atoms sit in different regions sees the <b>average</b> one. So G(r) is fitted as
                <b> c·[G<sub>avg</sub> + a·γ(r)·(G<sub>loc</sub> − G<sub>avg</sub>)]</b>, with γ(r) the chance
                that two atoms r apart share a region: <b>exp(−r/ξ)</b>, or the overlap of spherical
                regions of diameter <b>d</b>.
                <br />
                <br />
                G<sub>avg</sub> is the fit on screen (refine it over the whole window first);
                G<sub>loc</sub> the structural values one box of the last <b>Refine per box</b> scan
                refined, or a <b>local structure</b> you load (a subgroup CIF, refined over the lowest
                box), with the fit's scale, instrument and correlated-motion terms. Both carry the
                same Q<sub>damp</sub> and peak broadening, so the fading of G(r) is in the model, not
                in ξ. The plot projects the residual on G<sub>loc</sub> − G<sub>avg</sub> box by box.
                <br />
                <br />
                <b>two-step</b> keeps the fit as it is. <b>Refine jointly</b> refines the fit's free
                rows with ξ (or d) and a, from the two-step values; the page's rows stay as they are.
                <br />
                <br />
                <b>Beta.</b> {CROSSOVER_FORM_CAUTION}
              </span>
            }
          />
        ) : (
        <InfoBadge
          width={360}
          align="right"
          text={
            <span>
              Where the local structure departs from the average one, the average model
              misfits G(r) at short range, and the misfit dies away with r as far as the
              local distortion is correlated. This view refines nothing: it takes the
              <b> fit on screen</b>, integrates |G<sub>obs</sub> − G<sub>calc</sub>| in each box,
              and fits a decay to the box integrals against the box center r<sub>b</sub>
              (unweighted).
              <br />
              <br />
              The instrument damps all of G(r) by E(r) = exp(−(Q<sub>damp</sub>·r)²/2), the misfit
              with it, so the fit's Q<sub>damp</sub> goes inside the model:
              <b> ⟨E(r)·(a·exp(−r/ξ) + c)⟩ + bk</b> over each box. <b>ξ</b> is the correlation
              length past the instrument's damping; <b>c</b> the average model's own misfit, damped
              too; <b>bk</b> the noise floor, which is not. Q<sub>damp</sub> must be a standard's
              calibration, held in the fit. Without it, the plain a·exp(−r<sub>b</sub>/ξ) + bk reads
              the instrument's fall as part of ξ; the caption gives that ξ to compare.
              <br />
              <br />
              Fit the average model over the whole window first: the boxes must lie inside
              it, since the model is calculated nowhere else. Read ξ only when the misfit
              levels off well inside the range, and remember that overlapping boxes share
              points, so the esd treats correlated integrals as independent. The misfit
              fades with the Q<sub>damp</sub> envelope too: the two-phase fit models that.
            </span>
          }
        />
        )}
      </div>

      <div style={settingsCard}>
        <div style={settingsGrid}>
          <section style={group} aria-label="Range">
            <GroupHead
              label="Range"
              help={
                <span>
                  The r span the boxes slide across — the tab's own, shared with the scan. It
                  must lie inside the Refinement tab's fit window: the misfit exists only where
                  the model was calculated. <b>Use fit range</b> boxes the whole window.
                </span>
              }
            />
            <div style={fieldRow}>
              <label style={fieldLabel}>
                r
                <NumberField value={planInfo.range.min} min={0} disabled={busy} ariaLabel="Lower r bound (Å)" onCommit={(min) => onRangeChange({ min })} />
              </label>
              <label style={fieldLabel}>
                to
                <NumberField value={planInfo.range.max} min={0} disabled={busy} ariaLabel="Upper r bound (Å)" onCommit={(max) => onRangeChange({ max })} />
                Å
              </label>
            </div>
            <div style={hintRow}>
              <span>data {fmtR(dataRange.min)}–{fmtR(dataRange.max)} Å</span>
              {!onFit && (
                <button style={linkBtn} disabled={busy} onClick={onRangeFromFit} title="Set this tab's range to the Refinement tab's fit window">
                  Use fit range ({fmtR(fitRange.min)}–{fmtR(fitRange.max)} Å)
                </button>
              )}
            </div>
          </section>
          {two ? (
            <LocalModelGroup
              view={twoPhase}
              joint={joint}
              busy={busy}
              xiRun={xiRun}
              runBlocked={xiRunBlocked}
              onPick={(choice) => onPlanChange(xiLocalPatch(choice))}
              onLoad={onLoadLocalStructure}
              onFit={onFitLocalStructure}
              onRefineJointly={onRefineJointly}
              onRowsChange={(xiJointRows) => onPlanChange({ xiJointRows })}
              onCancel={onCancel}
            />
          ) : null}
          <section style={group} aria-label="Boxes">
            <GroupHead
              label="Boxes"
              help={
                <span>
                  {two ? <>The boxes the plot projects the residual in — the fit itself uses every point. </> : null}
                  <b>Width</b>: every box has exactly this width, shared with the scan.
                  <b> Step</b>: how far the box advances — this view's own, 2.5 Å (half the
                  default box) until you change it; the scan keeps its own. ξ should be
                  several steps long to be read at all.
                </span>
              }
            />
            <div style={fieldRow}>
              <label style={fieldLabel} title="Width of the box in Å">
                width
                <NumberField value={plan.width} min={0.1} disabled={busy} ariaLabel="Box width (Å)" onCommit={(width) => onPlanChange({ width })} />
                Å
              </label>
              <label style={fieldLabel} title="How far the box advances, in Å — this view's own step">
                step
                <NumberField value={xiStepOf(plan)} min={0.05} disabled={busy} ariaLabel="Box step (Å)" onCommit={(xiStep) => onPlanChange({ xiStep })} />
                Å
              </label>
            </div>
          </section>
        </div>
        <div style={{ ...planLine, color: planInfo.issue ? color.warnInk : color.secondary }} role={planInfo.issue ? "alert" : undefined}>
          {planInfo.issue
            ? `⚠ ${planInfo.issue}`
            : `${planInfo.count} box${planInfo.count === 1 ? "" : "es"} · ${planInfo.range.min.toFixed(2)}–${(planInfo.scannedMax ?? planInfo.range.max).toFixed(2)} Å` +
              (planInfo.scannedMax !== null && planInfo.scannedMax < planInfo.range.max - 1e-6 ? ` (last ${(planInfo.range.max - planInfo.scannedMax).toFixed(2)} Å has no room for a full box)` : "")}
        </div>
      </div>

      {two ? (
        <TwoPhaseBody view={twoPhase} joint={joint} planIssue={planInfo.issue} />
      ) : null}
      {!two && fit && e ? (
        <div style={xiReadout} aria-live="polite">
          <b style={{ fontSize: fz.body, color: color.ink }} title="ξ: the 1/e decay length of the average model's misfit across the boxes. Not a refined region size, and not the same length as the two-phase fit's ξ or a threshold read off a refined parameter (where a distortion fades to zero within its esd).">
            ξ = {fit.xi.toPrecision(4)}
            {Number.isFinite(fit.esd.xi) ? ` ± ${fit.esd.xi.toPrecision(2)}` : ""} Å
          </b>
          <span>
            a = {fit.amplitude.toPrecision(4)}
            {fit.envelope ? ` · c = ${fit.envelope.damped.toPrecision(3)}` : ""} · bk = {fit.floor.toPrecision(3)} Å⁻¹ · {e.boxes.length} boxes
            {e.signal ? (
              <span title={fit.envelope ? "The same decay, under the same envelope, fitted to each box's ∫|G_obs| dr: how fast the data's own amplitude falls past the instrument's damping (the peak broadening)" : "The same decay fitted to each box's ∫|G_obs| dr: how fast the data's own amplitude falls (the Q_damp envelope and the peak broadening)"}>
                {" "}· signal falls over {e.signal.xi.toPrecision(3)}
                {Number.isFinite(e.signal.esd) ? ` ± ${e.signal.esd.toPrecision(2)}` : ""} Å
              </span>
            ) : null}
          </span>
        </div>
      ) : !two && problem ? (
        <div role="alert" style={{ fontSize: fz.small, color: color.warnInk }}>⚠ {problem}</div>
      ) : null}
      {/* What the model holds of the instrument, what the plot's bars are, and the cautions: folded under one line, closed by default. The misfit-decay reading only. */}
      {!two && (() => {
        const showNotes = e !== null && e.boxes.length > 0 && !xi?.blocked && planInfo.issue === null;
        const showCautions = cautions.length > 0 && !xi?.blocked;
        if (!showNotes && !showCautions) return null;
        const count = showCautions ? ` · ${cautions.length} caution${cautions.length === 1 ? "" : "s"}` : "";
        return (
          <div style={{ display: "flex", flexDirection: "column", gap: 4, flex: "0 0 auto" }}>
            <button
              style={{ ...disclosureBtn, alignSelf: "flex-start", color: showCautions ? color.noteInk : color.secondary }}
              onClick={() => setNotesOpen((o) => !o)}
              aria-expanded={notesOpen}
              title={notesOpen ? "Fold the notes away" : "How ξ was read: the instrument's envelope, the error bars, and the cautions"}
            >
              {notesOpen ? "▾" : "▸"} notes{count}
            </button>
            {notesOpen && showNotes && e ? (
              <div style={{ fontSize: fz.micro, color: color.secondary, lineHeight: 1.45 }}>
                {e.envelope.line}
                {e.plain ? ` Without the envelope, the plain decay gives ξ = ${e.plain.xi.toPrecision(3)}${Number.isFinite(e.plain.esd) ? ` ± ${e.plain.esd.toPrecision(2)}` : ""} Å.` : ""}
                <br />
                {e.errorBars}
              </div>
            ) : null}
            {notesOpen && showCautions ? (
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: fz.small, color: color.noteInk, lineHeight: 1.45 }}>
                {cautions.map((c) => <li key={c}>{c}</li>)}
              </ul>
            ) : null}
          </div>
        );
      })()}
      {!two && e && e.boxes.length > 0 && !xi?.blocked && planInfo.issue === null ? (
        <div className="wb-boxcar-plot" style={{ flex: "1 1 0", minHeight: 160 }}>
          <DecayPlot xi={e} />
        </div>
      ) : null}
    </div>
  );
}

/** The box integrals against r_b, with their error bars (the data's σ) when known, the fitted decay and its floor. */
function DecayPlot({ xi }: { xi: NonNullable<XiView["estimate"]> }): JSX.Element {
  const [boxRef, { width: W, height: H }] = useElementSize<HTMLElement>();
  const { boxes, fit } = xi;
  const plotL = TRACK_PAD.left;
  const plotR = W - TRACK_PAD.right;
  const top = TRACK_PAD.top;
  const bottom = H - 34;
  const xMin = Math.min(...boxes.map((b) => b.center));
  const xMax = Math.max(...boxes.map((b) => b.center));
  const yHi = Math.max(...boxes.map((b) => b.integral + (b.esd ?? 0)), fit ? expDecayAt(fit, xMin) : 0) * 1.08 || 1;
  const sx = linearScale(xMin, xMax, plotL + TRACK_X_INSET, plotR - TRACK_X_INSET);
  const sy = linearScale(0, yHi, bottom, top);
  const xTicks = tickValues(xMin, xMax, Math.max(3, Math.min(10, Math.floor((plotR - plotL) / 80))));
  const yTicks = tickValues(0, yHi, Math.max(3, Math.min(8, Math.floor((bottom - top) / 45))));
  const rs = Array.from({ length: 121 }, (_, i) => xMin + ((xMax - xMin) * i) / 120);
  const curve = fit ? rs.map((r) => `${sx(r).toFixed(2)},${sy(expDecayAt(fit, r)).toFixed(2)}`).join(" ") : null;
  // With the envelope the floor is E(r)·c + bk: the average model's own misfit, damped, over the noise.
  const floorCurve = fit?.envelope ? rs.map((r) => `${sx(r).toFixed(2)},${sy(decayFloorAt(fit, r)).toFixed(2)}`).join(" ") : null;
  const yMid = (top + bottom) / 2;
  return (
    <figure ref={boxRef} style={{ margin: 0, height: "100%", minHeight: 0, position: "relative" }} aria-label="Integrated misfit against box center r, with the fitted decay">
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height="100%" preserveAspectRatio="xMidYMid meet" style={{ display: "block" }} role="img" aria-label="Integrated misfit against box center r">
        {yTicks.map((t) => (
          <g key={`y${t}`}>
            <line x1={plotL} x2={plotR} y1={sy(t)} y2={sy(t)} stroke={color.subtle2} strokeWidth={1} />
            <text x={plotL - 6} y={sy(t) + 3.5} textAnchor="end" fontSize={10} fontFamily={mono} fill={color.faint}>{fmtTick(t)}</text>
          </g>
        ))}
        {xTicks.map((t) => (
          <g key={`x${t}`}>
            <line x1={sx(t)} x2={sx(t)} y1={top} y2={bottom} stroke={color.subtle2} strokeWidth={1} />
            <text x={sx(t)} y={bottom + 15} textAnchor="middle" fontSize={10} fontFamily={mono} fill={color.faint}>{fmtTick(t)}</text>
          </g>
        ))}
        <line x1={plotL} x2={plotR} y1={bottom} y2={bottom} stroke={color.border} />
        <line x1={plotL} x2={plotL} y1={top} y2={bottom} stroke={color.border} />
        {fit && floorCurve ? (
          <polyline points={floorCurve} fill="none" stroke={color.faintest} strokeWidth={1} strokeDasharray="2 4">
            <title>{`floor E(r)·c + bk: c = ${fit.envelope!.damped.toPrecision(3)}, bk = ${fit.floor.toPrecision(3)} Å⁻¹`}</title>
          </polyline>
        ) : fit ? (
          <line x1={plotL} x2={plotR} y1={sy(fit.floor)} y2={sy(fit.floor)} stroke={color.faintest} strokeWidth={1} strokeDasharray="2 4">
            <title>{`floor bk = ${fit.floor.toPrecision(3)} Å⁻¹`}</title>
          </line>
        ) : null}
        {curve && <polyline points={curve} fill="none" stroke={color.obs} strokeWidth={1.6} strokeDasharray="6 3" />}
        {/* Error bars as the scan's track draws them: a stem and two caps, under the point. */}
        {boxes.map((b) =>
          b.esd !== undefined && b.esd > 0 ? (
            <g key={`e${b.min}`} stroke={color.calc} strokeWidth={1} opacity={0.55}>
              <line x1={sx(b.center)} x2={sx(b.center)} y1={sy(Math.max(0, b.integral - b.esd))} y2={sy(b.integral + b.esd)} />
              <line x1={sx(b.center) - 3} x2={sx(b.center) + 3} y1={sy(b.integral + b.esd)} y2={sy(b.integral + b.esd)} />
              <line x1={sx(b.center) - 3} x2={sx(b.center) + 3} y1={sy(Math.max(0, b.integral - b.esd))} y2={sy(Math.max(0, b.integral - b.esd))} />
            </g>
          ) : null,
        )}
        {boxes.map((b) => (
          <circle key={b.min} cx={sx(b.center)} cy={sy(b.integral)} r={3.5} fill="#fff" stroke={color.calc} strokeWidth={1.4}>
            <title>{`r_b = ${b.center.toFixed(2)} Å (box ${b.min.toFixed(2)}–${b.max.toFixed(2)} Å) · ∫|ΔG| dr = ${b.integral.toPrecision(4)}${b.esd !== undefined ? ` ± ${b.esd.toPrecision(2)}` : ""} Å⁻¹`}</title>
          </circle>
        ))}
        <text x={14} y={yMid} fontSize={10.5} fontFamily={mono} fill={color.secondary} transform={`rotate(-90 14 ${yMid})`} textAnchor="middle">
          ∫|ΔG| dr (Å⁻¹)
        </text>
        <text x={(plotL + plotR) / 2} y={H - 3} textAnchor="middle" fontSize={10.5} fontFamily={mono} fill={color.secondary}>
          box center r_b (Å)
        </text>
      </svg>
    </figure>
  );
}

/** A box of the scan as the local-model picker names it. */
function localBoxLabel(b: LocalBox, passes: number): string {
  return `${b.min.toFixed(2)}–${b.max.toFixed(2)} Å${passes > 1 ? ` · ${DIRECTION_LABEL[b.direction]}` : ""}${b.rw !== null ? ` · Rw ${(100 * b.rw).toFixed(1)} %` : ""}`;
}

/** The free/hold choice for the joint fit's local rows (free is the default). */
const JOINT_ROWS_OPTIONS = [
  { id: "free", label: "free", title: "The joint fit refines the local model's structural rows too (the default)" },
  { id: "hold", label: "hold", title: "The joint fit holds the local model's structural rows at their values" },
] as const;

/** The select's value for the local structure, and for loading another. */
const STRUCTURE_OPTION = "structure";
const LOAD_OPTION = "load";

/**
 * The two-phase fit's local model: a box of the last scan, or a local
 * structure loaded from a CIF (refined over the lowest box by "Fit local
 * structure"); and "Refine jointly" with its hold/free choice.
 */
function LocalModelGroup({ view, joint, busy, xiRun, runBlocked, onPick, onLoad, onFit, onRefineJointly, onRowsChange, onCancel }: {
  view: TwoPhaseXiView | null;
  joint: JointXiView | null;
  busy: boolean;
  xiRun: "localFit" | "joint" | null;
  runBlocked: string | null;
  onPick: (choice: { readonly direction: LocalBox["direction"]; readonly window: number } | { readonly source: "structure" }) => void;
  onLoad: (file: File) => void;
  onFit: () => void;
  onRefineJointly: () => void;
  onRowsChange: (rows: "hold" | "free") => void;
  onCancel: () => void;
}): JSX.Element {
  const boxes = view?.boxes ?? [];
  const local = view?.local ?? null;
  const ls = view?.localStructure ?? null;
  const structure = view?.source === "structure";
  const passes = new Set(boxes.map((b) => b.direction)).size;
  const fileRef = useRef<HTMLInputElement>(null);
  const value = structure ? STRUCTURE_OPTION : local ? String(boxes.indexOf(local)) : "";
  const fitBlocked = runBlocked ?? (busy ? "A run is in flight." : null);
  const jointBlocked = runBlocked ?? (busy ? "A run is in flight." : null) ?? joint?.blocked ?? null;
  const fmt = (x: number): string => x.toFixed(2);
  return (
    <section style={group} aria-label="Local model">
      <GroupHead
        label="Local model"
        help={
          <span>
            A box of the last <b>Refine per box</b> scan: its structural values (positions or mode
            amplitudes, cell, ADPs, occupancies). Or a <b>local structure</b> from a CIF (a subgroup of
            the average, say): <b>Fit local structure</b> refines its scale, cell, positions and ADPs over the
            lowest box. Either way the scale, Q<sub>damp</sub>, Q<sub>broad</sub> and the correlated
            motion are the fit's.
            <br />
            <br />
            <b>Refine jointly</b> refines the fit's free rows with ξ and a; <b>free</b> (the default)
            refines the local rows too, <b>hold</b> keeps them at their values. It takes about a minute
            and never changes the page's rows.
          </span>
        }
      />
      <div style={{ ...fieldRow, maxWidth: "100%", minWidth: 0 }}>
        <select
          aria-label="Local model choice"
          disabled={busy}
          value={value}
          // A long name is cut with an ellipsis at the group's width; the tooltip gives all of it.
          title={structure && ls ? ls.name : undefined}
          onChange={(ev) => {
            const v = ev.target.value;
            if (v === LOAD_OPTION) {
              fileRef.current?.click();
              return;
            }
            if (v === STRUCTURE_OPTION) {
              onPick({ source: "structure" });
              return;
            }
            const b = boxes[Number(v)];
            if (b) onPick({ direction: b.direction, window: b.window });
          }}
          style={{ fontFamily: mono, fontSize: fz.micro, maxWidth: "100%", minWidth: 0, textOverflow: "ellipsis" }}
        >
          {value === "" ? <option value="" disabled>No scan yet — run Refine per box</option> : null}
          {boxes.map((b, i) => (
            <option key={`${b.direction}${b.window}`} value={i}>{localBoxLabel(b, passes)}</option>
          ))}
          {ls ? <option value={STRUCTURE_OPTION} title={ls.name}>{ls.name}</option> : null}
          <option value={LOAD_OPTION}>Local structure…</option>
        </select>
        <input
          ref={fileRef}
          type="file"
          accept=".cif,.mcif,text/plain"
          aria-label="Load a local structure (CIF)"
          style={{ display: "none" }}
          onChange={(ev) => {
            const f = ev.target.files?.[0];
            ev.target.value = "";
            if (f) onLoad(f);
          }}
        />
      </div>
      {structure && ls ? (
        <div style={hintRow}>
          <span>{ls.window ? `fitted ${fmt(ls.window.min)}–${fmt(ls.window.max)} Å${ls.rw !== null ? ` · Rw ${(100 * ls.rw).toFixed(1)} %` : ""}` : "as loaded"}</span>
          <button
            style={linkBtn}
            disabled={fitBlocked !== null}
            onClick={onFit}
            title={fitBlocked ?? `Refine the local structure's scale, cell, positions and ADPs over ${fmt(ls.fitWindow.min)}–${fmt(ls.fitWindow.max)} Å; its instrument rows stay the fit's`}
          >
            {xiRun === "localFit" ? <span className="wb-shimmer-text">Fitting…</span> : "Fit local structure"}
          </button>
        </div>
      ) : null}
      <div style={fieldRow}>
        <button
          style={{ ...secondaryButton, opacity: jointBlocked !== null ? 0.55 : 1 }}
          disabled={jointBlocked !== null}
          onClick={onRefineJointly}
          title={jointBlocked ?? "Refine the fit's free rows with ξ (or d) and a, both forms, from the two-step values. About a minute; the page's rows stay as they are"}
        >
          {xiRun === "joint" ? <span className="wb-shimmer-text">Refining jointly…</span> : "Refine jointly"}
        </button>
        {xiRun !== null ? (
          <button style={secondaryButton} onClick={onCancel} title="Stop the run; nothing changes on the page">
            Cancel
          </button>
        ) : (
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: fz.micro, color: color.secondary }} title="The joint fit's local rows: refined too (free, the default), or held at their values">
            local rows
            <SegmentedToggle options={JOINT_ROWS_OPTIONS} value={joint?.localRows ?? "free"} onChange={(v) => { if (!busy) onRowsChange(v); }} />
          </span>
        )}
      </div>
    </section>
  );
}

/** A crossover length with its interval: "10.1 Å (9.04–11.2)", or a lower bound. */
function crossingText(f: { readonly length: number; readonly unbounded: boolean; readonly interval: { readonly lo: number; readonly hi: number | null } }): string {
  const v = (x: number): string => String(+x.toPrecision(3));
  return f.unbounded || f.interval.hi === null ? `≥ ${v(f.interval.lo)} Å` : `${v(f.length)} Å (${v(f.interval.lo)}–${v(f.interval.hi)})`;
}

/** The two-phase reading: ξ and d with their intervals, the gate, the cautions, and the projection plot. */
function TwoPhaseBody({ view, joint, planIssue }: { view: TwoPhaseXiView | null; joint: JointXiView | null; planIssue: string | null }): JSX.Element | null {
  if (!view) return null;
  const e = view.estimate;
  const problem = view.blocked ?? (planIssue === null ? e?.issue ?? null : null);
  const f = e?.fits ?? null;
  const cautions = [...view.notes, ...(e?.warnings ?? [])];
  const shownCautions = view.blocked ? [] : cautions;
  // Each joint warning once, with the form it came from when only one form gave it.
  const jointWarnings = joint?.run ? jointWarningLines(joint.run.exp, joint.run.sphere) : [];
  // The caution wherever ξ shows, and Δχ² between the forms: the two-step fits' here, the joint fits' in their row.
  const forms = view.blocked ? null : twoPhaseForms(e, joint?.run ?? null);
  const formsTitle = e ? `χ²(spherical regions) − χ²(exp(−r/ξ)), on about ${Math.round(e.independent)} independent points. Positive: exp(−r/ξ) fits better; negative: the spherical regions do.` : "";
  return (
    <>
      {f && e ? (
        <div style={xiReadout} aria-live="polite">
          <b style={{ fontSize: fz.body, color: color.ink }} title="ξ: the 1/e length of γ(r) = exp(−r/ξ), the chance that two atoms r apart share a locally ordered region (boundaries placed at random). Two-step: the fit on screen held as the average model; the interval is where χ² rises by 1. Not the same length as the misfit decay's ξ or a threshold read off a refined parameter.">
            {joint?.run ? <span style={jointTag}>two-step </span> : null}ξ = {crossingText(f.exp)}
          </b>
          <span title="d: the diameter of spherical regions, γ(r) = 1 − 3r/2d + r³/2d³ for r < d. One γ gives different numbers in the two forms: a sphere of d = 8ξ/3 has the same ∫γ dr as exp(−r/ξ).">d = {crossingText(f.sphere)} · spheres</span>
          <span>
            a = {f.exp.amplitude.toPrecision(3)} · Rw {(100 * f.exp.rw).toFixed(2)} % (average alone {(100 * e.rwAverage).toFixed(2)} %)
            {e.gate ? (
              <span title={`The share of the average model's misfit G_loc − G_avg explains inside the local box (${e.gate.window.min.toFixed(2)}–${e.gate.window.max.toFixed(2)} Å)`}>
                {" "}· local model explains {Math.round(100 * e.gate.fraction)} % of the misfit in its box
              </span>
            ) : null}
            {e.support ? <span title="χ² gained by the local term, counted on the independent points"> · Δχ² {e.support.noLocal.toPrecision(3)} for the local term</span> : null}
            {forms && forms.twoStep !== null ? <span title={formsTitle}> · Δχ² {signedDeltaChi2(forms.twoStep)} sphere − exp</span> : null}
          </span>
        </div>
      ) : problem ? (
        <div role="alert" style={{ fontSize: fz.small, color: color.warnInk }}>⚠ {problem}</div>
      ) : null}
      {f && e && !view.blocked ? (
        <div style={{ fontSize: fz.micro, color: color.secondary, lineHeight: 1.45 }}>
          {forms ? <span role="note" aria-label="ξ caution" style={{ color: color.noteInk }} title={forms.note}>{CROSSOVER_FORM_CAUTION} </span> : null}
          {e.intervalNote}
        </div>
      ) : null}
      {/* After the two-step caption, which is about the two-step interval; the joint's is in its tooltip. */}
      {joint?.run ? <JointReadout run={joint.run} current={joint.current} formsDelta={forms?.joint ?? null} formsTitle={formsTitle} /> : null}
      {/* The joint fit's warnings, then the two-step cautions, in one block that gives way to the projection plot:
          where the panel is short it keeps two lines and scrolls, so the plot stays inside the panel (its 160 px);
          with room, or in a stacked card that takes its content's height, it shows every line. */}
      {jointWarnings.length + shownCautions.length > 0 ? (
        <div
          className="wb-xi-cautions"
          role="group"
          aria-label="Cautions"
          tabIndex={0}
          style={{ display: "flex", flexDirection: "column", gap: 6, flex: "0 1 auto", minHeight: `${1.45 * Math.min(2, jointWarnings.length + shownCautions.length)}em`, overflowY: "auto", fontSize: fz.small, lineHeight: 1.45, color: color.noteInk }}
        >
          {jointWarnings.length > 0 ? (
            <ul aria-label="Joint fit warnings" style={{ margin: 0, paddingLeft: 18, flex: "0 0 auto", opacity: joint?.current ? 1 : 0.6 }}>
              {jointWarnings.map((w) => <li key={w}>{w}</li>)}
            </ul>
          ) : null}
          {shownCautions.length > 0 ? (
            <ul style={{ margin: 0, paddingLeft: 18, flex: "0 0 auto" }}>
              {shownCautions.map((c) => <li key={c}>{c}</li>)}
            </ul>
          ) : null}
        </div>
      ) : null}
      {e && !view.blocked && planIssue === null && e.boxes.some((b) => b.gamma !== null) ? (
        <div className="wb-boxcar-plot" style={{ flex: "1 1 0", minHeight: 160 }}>
          <ProjectionPlot estimate={e} />
        </div>
      ) : null}
    </>
  );
}

/** A joint length with its ±esd interval: "9.42 Å (9.23–9.62)", the 95 % interval in the title; "9.42 Å, not determined" when the data do not determine it. */
function jointText(f: NonNullable<PdfJointXi["exp"]>): string {
  const v = (x: number): string => String(+x.toPrecision(3));
  const u = jointUncertainty(f);
  if (!u.determined) return `${v(f.length)} Å, not determined`;
  return u.interval ? `${v(f.length)} Å (${v(u.interval.lo)}–${v(u.interval.hi)})` : `${v(f.length)} Å`;
}

/**
 * The joint fit's ξ and d beside the two-step reading: faded, and said so,
 * once the page has moved on from the rows it started from. Its warnings are
 * listed by the body, with the two-step cautions.
 */
function JointReadout({ run, current, formsDelta, formsTitle }: { run: PdfJointXi; current: boolean; formsDelta: number | null; formsTitle: string }): JSX.Element {
  const { exp, sphere } = run;
  const v = (x: number | null): string => (x !== null && Number.isFinite(x) ? String(+x.toPrecision(3)) : "–");
  const notConverged = [exp, sphere].some((f) => f && f.status !== "converged");
  const esdTitle = (sym: string, f: NonNullable<PdfJointXi["exp"]>): string => {
    const u = jointUncertainty(f);
    if (!u.determined) return `${sym} = ${v(f.length)} Å: the data do not determine it where the fit ended, so it has no esd or interval (see the warnings).`;
    if (u.esd === null) return `${sym} = ${v(f.length)} Å: the fit gave no esd.`;
    return `${sym} ± esd ${v(f.length)} ± ${v(u.esd)} Å; the esd is the curvature's × √(N/N_ind).${u.interval95 ? ` 95 % (±1.96 esd): ${v(u.interval95.lo)}–${v(u.interval95.hi)} Å.` : ""}`;
  };
  return (
    <div style={{ ...xiReadout, opacity: current ? 1 : 0.6 }} aria-live="polite">
      <b style={{ fontSize: fz.body, color: color.ink }} title={exp ? `Joint: the fit's free rows refined with ξ and a. ${esdTitle("ξ", exp)}` : "The joint fit gave no ξ"}>
        <span style={jointTag}>joint </span>ξ = {exp ? jointText(exp) : "–"}
      </b>
      {sphere ? <span title={esdTitle("d", sphere)}>d = {jointText(sphere)} · spheres</span> : null}
      <span>
        {exp ? `a = ${exp.amplitude.toPrecision(3)} · Rw ${v(100 * (exp.rw ?? NaN))} %` : ""} · local rows {run.localRows === "free" ? "free" : "held"}
        {formsDelta !== null ? <span title={formsTitle}> · Δχ² {signedDeltaChi2(formsDelta)} sphere − exp</span> : null}
        {!current ? <span title="The rows, the local model or the range have changed since this joint fit: Refine jointly again"> · from an earlier fit</span> : null}
        {notConverged ? <span style={{ color: color.warnInk }}> · ⚠ not converged</span> : null}
      </span>
    </div>
  );
}

/** γ_b against r_b with its error bars, and both fitted crossovers a·γ(r); points beyond the frame are pinned to its edge. */
function ProjectionPlot({ estimate }: { estimate: NonNullable<TwoPhaseXiView["estimate"]> }): JSX.Element {
  const [boxRef, { width: W, height: H }] = useElementSize<HTMLElement>();
  const boxes = estimate.boxes.filter((b) => b.gamma !== null);
  const fits = estimate.fits;
  const plotL = TRACK_PAD.left;
  const plotR = W - TRACK_PAD.right;
  const top = TRACK_PAD.top;
  const bottom = H - 34;
  const xMin = Math.min(...boxes.map((b) => b.center));
  const xMax = Math.max(...boxes.map((b) => b.center));
  // The frame holds the crossover and the boxes it is read from, not a far tail whose error bar spans the plot.
  const aMax = fits ? Math.max(fits.exp.amplitude, fits.sphere.amplitude) : 1;
  const yHi = Math.max(1.15, aMax * 1.1);
  const yLo = -0.5;
  const clamp = (v: number): number => Math.min(yHi, Math.max(yLo, v));
  const sx = linearScale(xMin, xMax, plotL + TRACK_X_INSET, plotR - TRACK_X_INSET);
  const sy = linearScale(yLo, yHi, bottom, top);
  const xTicks = tickValues(xMin, xMax, Math.max(3, Math.min(10, Math.floor((plotR - plotL) / 80))));
  const yTicks = tickValues(yLo, yHi, Math.max(3, Math.min(8, Math.floor((bottom - top) / 45))));
  const line = (form: "exp" | "sphere"): string | null => {
    if (!fits) return null;
    const fit = fits[form];
    return Array.from({ length: 161 }, (_, i) => xMin + ((xMax - xMin) * i) / 160)
      .map((r) => `${sx(r).toFixed(2)},${sy(clamp(fit.amplitude * crossover(form, fit.length, r))).toFixed(2)}`)
      .join(" ");
  };
  const expLine = line("exp");
  const sphereLine = line("sphere");
  const yMid = (top + bottom) / 2;
  return (
    <figure ref={boxRef} style={{ margin: 0, height: "100%", minHeight: 0, position: "relative" }} aria-label="The residual's share of G_loc − G_avg in each box, with the fitted crossovers">
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height="100%" preserveAspectRatio="xMidYMid meet" style={{ display: "block" }} role="img" aria-label="Projection γ_b against box center r">
        {yTicks.map((t) => (
          <g key={`y${t}`}>
            <line x1={plotL} x2={plotR} y1={sy(t)} y2={sy(t)} stroke={Math.abs(t) < 1e-9 ? color.faintest : color.subtle2} strokeWidth={1} />
            <text x={plotL - 6} y={sy(t) + 3.5} textAnchor="end" fontSize={10} fontFamily={mono} fill={color.faint}>{fmtTick(t)}</text>
          </g>
        ))}
        {xTicks.map((t) => (
          <g key={`x${t}`}>
            <line x1={sx(t)} x2={sx(t)} y1={top} y2={bottom} stroke={color.subtle2} strokeWidth={1} />
            <text x={sx(t)} y={bottom + 15} textAnchor="middle" fontSize={10} fontFamily={mono} fill={color.faint}>{fmtTick(t)}</text>
          </g>
        ))}
        <line x1={plotL} x2={plotR} y1={bottom} y2={bottom} stroke={color.border} />
        <line x1={plotL} x2={plotL} y1={top} y2={bottom} stroke={color.border} />
        {sphereLine && (
          <polyline points={sphereLine} fill="none" stroke={color.obs} strokeWidth={1.4} strokeDasharray="2 3">
            <title>{`spheres: a·γ(r), d = ${fits!.sphere.length.toPrecision(3)} Å`}</title>
          </polyline>
        )}
        {expLine && (
          <polyline points={expLine} fill="none" stroke={color.obs} strokeWidth={1.6} strokeDasharray="6 3">
            <title>{`exponential: a·exp(−r/ξ), ξ = ${fits!.exp.length.toPrecision(3)} Å`}</title>
          </polyline>
        )}
        {boxes.map((b) =>
          b.esd !== null && b.esd > 0 ? (
            <g key={`e${b.min}`} stroke={color.calc} strokeWidth={1} opacity={0.55}>
              <line x1={sx(b.center)} x2={sx(b.center)} y1={sy(clamp(b.gamma! - b.esd))} y2={sy(clamp(b.gamma! + b.esd))} />
              <line x1={sx(b.center) - 3} x2={sx(b.center) + 3} y1={sy(clamp(b.gamma! + b.esd))} y2={sy(clamp(b.gamma! + b.esd))} />
              <line x1={sx(b.center) - 3} x2={sx(b.center) + 3} y1={sy(clamp(b.gamma! - b.esd))} y2={sy(clamp(b.gamma! - b.esd))} />
            </g>
          ) : null,
        )}
        {boxes.map((b) => {
          const out = b.gamma! > yHi || b.gamma! < yLo;
          const label = `r_b = ${b.center.toFixed(2)} Å (box ${b.min.toFixed(2)}–${b.max.toFixed(2)} Å) · γ_b = ${b.gamma!.toPrecision(3)}${b.esd !== null ? ` ± ${b.esd.toPrecision(2)}` : ""}${out ? " (beyond the frame)" : ""}`;
          return out ? (
            <path key={b.min} d={`M ${sx(b.center) - 4} ${sy(clamp(b.gamma!))} l 4 ${b.gamma! < yLo ? 6 : -6} l 4 ${b.gamma! < yLo ? -6 : 6} z`} fill="#fff" stroke={color.calc} strokeWidth={1.3}>
              <title>{label}</title>
            </path>
          ) : (
            <circle key={b.min} cx={sx(b.center)} cy={sy(b.gamma!)} r={3.5} fill="#fff" stroke={color.calc} strokeWidth={1.4}>
              <title>{label}</title>
            </circle>
          );
        })}
        <text x={14} y={yMid} fontSize={10.5} fontFamily={mono} fill={color.secondary} transform={`rotate(-90 14 ${yMid})`} textAnchor="middle">
          local share γ_b
        </text>
        <text x={(plotL + plotR) / 2} y={H - 3} textAnchor="middle" fontSize={10.5} fontFamily={mono} fill={color.secondary}>
          box center r_b (Å)
        </text>
      </svg>
    </figure>
  );
}

/** One box's fit of the shown parameter, aligned onto the ascending plan. */
interface AlignedCell {
  readonly center: number;
  readonly min: number;
  readonly max: number;
  readonly windowIndex: number;
  readonly value: number | null;
  readonly esd: number | null;
  readonly rw: number | null;
  readonly status: string;
}
interface AlignedPass {
  readonly direction: BoxcarDirection;
  readonly cells: readonly (AlignedCell | null)[];
}

/** A fit the refinement gave up on — its value is drawn, but flagged. */
function isBadFit(status: string): boolean {
  return status === "diverged" || status === "failed";
}

/** Separation of the two directions at one box, in units of their combined
 *  esd (∞ when neither has an esd), or null when either has no value. */
function gapSigma(a: AlignedCell | null, b: AlignedCell | null): number | null {
  if (!a || !b || a.value === null || b.value === null) return null;
  const sigma = Math.hypot(a.esd ?? 0, b.esd ?? 0);
  const delta = Math.abs(a.value - b.value);
  return sigma > 0 ? delta / sigma : Infinity;
}

function fmtSigma(ratio: number): string {
  return Number.isFinite(ratio) ? `${ratio.toFixed(1)}σ` : "∞";
}

/**
 * Value vs box center for every pass, over a shared Rw strip and ONE r axis.
 * Both passes are drawn on one pair of axes — the whole point of a
 * two-direction run is reading their separation, which a side-by-side pair of
 * plots would hide.
 *
 * Picking is by nearest box center along r, over the whole plot height: a 3 px
 * dot is no target, and the Rw bar under it is the same box.
 */
function TrackPlot({ passes, label, selected, onSelect }: {
  passes: readonly AlignedPass[];
  label: string;
  selected: number | null;
  onSelect: (windowIndex: number | null) => void;
}): JSX.Element {
  const drawn = useMemo(
    () =>
      passes.map((p) => ({
        direction: p.direction,
        // Ascending in r whichever way the fit walked: the reader compares
        // length scales, not scan order.
        pts: p.cells.filter((c): c is AlignedCell => c !== null && c.value !== null),
      })),
    [passes],
  );
  // One entry per box any pass reached, ascending in r: the pick targets.
  const boxes = useMemo(() => {
    const out: AlignedCell[] = [];
    const n = Math.max(0, ...passes.map((p) => p.cells.length));
    for (let wi = 0; wi < n; wi++) {
      const c = passes.map((p) => p.cells[wi] ?? null).find((x) => x !== null);
      if (c) out.push(c);
    }
    return out;
  }, [passes]);

  const [boxRef, { width: W, height: H }] = useElementSize<HTMLElement>();
  /** The box under the pointer, with the pointer's offset in the figure. */
  const [hover, setHover] = useState<{ wi: number; x: number; y: number } | null>(null);

  const all = drawn.flatMap((d) => d.pts);
  // The figure is always mounted, so the size observer stays attached when a
  // track gains its first value (a scan whose first box diverged).
  const figureStyle: CSSProperties = { margin: 0, height: "100%", minHeight: 0, position: "relative" };
  // Every box failed to produce this value (all diverged, or the parameter was
  // fixed after all): there is no track to scale an axis to.
  if (all.length === 0) {
    return (
      <figure ref={boxRef} style={{ ...figureStyle, display: "grid", placeItems: "center", color: color.secondary, fontSize: fz.small }}>
        No box produced a value for {label}.
      </figure>
    );
  }

  const layout = trackLayout(W, H);
  const plotL = TRACK_PAD.left;
  const plotR = W - TRACK_PAD.right;
  const xMin = Math.min(...boxes.map((c) => c.center));
  const xMax = Math.max(...boxes.map((c) => c.center));
  const yLo = Math.min(...all.map((p) => p.value! - (p.esd ?? 0)));
  const yHi = Math.max(...all.map((p) => p.value! + (p.esd ?? 0)));
  const padY = (yHi - yLo || Math.abs(yHi) || 1) * 0.12;
  const sx = linearScale(xMin, xMax, plotL + TRACK_X_INSET, plotR - TRACK_X_INSET);
  const sy = linearScale(yLo - padY, yHi + padY, layout.valueBottom, layout.valueTop);
  // Rw of every box fitted, valued or not: the strip is about the fits.
  const rwAll = passes.flatMap((p) => p.cells.flatMap((c) => (c && c.rw !== null ? [c.rw] : [])));
  const rwMax = Math.max(0.001, ...rwAll);
  const sRw = linearScale(0, rwMax, layout.rwBottom, layout.rwTop + 4);
  const xs = boxes.map((c) => sx(c.center));
  const spacing = boxSpacingPx(xs);
  // Two passes fit the same boxes, so their Rw bars would overprint at
  // identical r — each takes half the box's slot.
  const slot = rwSlotPx(spacing);
  const barW = passes.length > 1 ? slot / 2 : slot;
  const barOffset = (i: number): number => (passes.length > 1 ? (i === 0 ? -barW : 0) : -barW / 2);

  const xTicks = tickValues(xMin, xMax, layout.xTicks);
  const yTicks = tickValues(yLo - padY, yHi + padY, layout.yTicks);
  const rwTicks = positiveTicks(rwMax * 100, layout.rwTicks);

  const clampX = (x: number): number => Math.min(plotR, Math.max(plotL, x));
  /** A box's r-window, shaded across both panels: the span its point summarizes. */
  const band = (wi: number | null): { x0: number; x1: number; cx: number } | null => {
    const c = wi === null ? undefined : boxes.find((b) => b.windowIndex === wi);
    return c ? { x0: clampX(sx(c.min)), x1: clampX(sx(c.max)), cx: sx(c.center) } : null;
  };
  const hoverBand = hover && hover.wi !== selected ? band(hover.wi) : null;
  const selectedBand = band(selected);
  const hot = (wi: number): boolean => wi === selected || wi === hover?.wi;

  const pickAt = (e: React.PointerEvent<SVGSVGElement> | React.MouseEvent<SVGSVGElement>): { wi: number; x: number; y: number } | null => {
    const p = clientToSvgUser(e.currentTarget, e.clientX, e.clientY, { width: W, height: H });
    if (!(p.y >= layout.valueTop - 6 && p.y <= layout.xTickY)) return null;
    const i = nearestPointIndex(xs.map((x) => ({ x, y: 0 })), p.x, 0, pickReachPx(spacing));
    if (i < 0) return null;
    const rect = e.currentTarget.getBoundingClientRect();
    return { wi: boxes[i]!.windowIndex, x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key === "Escape" && selected !== null) {
      onSelect(null);
      return;
    }
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const order = boxes.map((c) => c.windowIndex);
    const at = selected === null ? -1 : order.indexOf(selected);
    const next =
      e.key === "ArrowRight"
        ? at < 0 ? 0 : Math.min(order.length - 1, at + 1)
        : at < 0 ? order.length - 1 : Math.max(0, at - 1);
    onSelect(order[next] ?? null);
  };

  const valueMid = (layout.valueTop + layout.valueBottom) / 2;
  // A long label centred on a short panel would run into the Rw strip: pin it
  // to the panel's top instead.
  const labelCentred = monoLabelFits(label, 10.5, layout.valueBottom - layout.valueTop);
  const labelY = labelCentred ? valueMid : layout.valueTop;
  const rwMid = (layout.rwTop + layout.rwBottom) / 2;
  const compare = passes.length > 1;

  return (
    <figure
      ref={boxRef}
      style={figureStyle}
      tabIndex={0}
      onKeyDown={onKeyDown}
      aria-label={`${label} against box center r — click a box, or use the arrow keys, to read it`}
    >
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        height="100%"
        preserveAspectRatio="xMidYMid meet"
        style={{ display: "block", cursor: hover ? "pointer" : "default" }}
        role="img"
        aria-label={`${label} against box center r${compare ? ", scanned in both directions" : ""}`}
        onPointerMove={(e) => setHover(pickAt(e))}
        onPointerLeave={() => setHover(null)}
        onClick={(e) => {
          const hit = pickAt(e);
          if (hit) onSelect(hit.wi === selected ? null : hit.wi);
        }}
      >
        {hoverBand && (
          <rect x={hoverBand.x0} width={hoverBand.x1 - hoverBand.x0} y={layout.valueTop} height={layout.rwBottom - layout.valueTop} fill={color.primaryTintBg} opacity={0.45} />
        )}
        {selectedBand && (
          <rect x={selectedBand.x0} width={selectedBand.x1 - selectedBand.x0} y={layout.valueTop} height={layout.rwBottom - layout.valueTop} fill={color.primaryTintBg} opacity={0.9} />
        )}

        {yTicks.map((t) => (
          <g key={`y${t}`}>
            <line x1={plotL} x2={plotR} y1={sy(t)} y2={sy(t)} stroke={color.subtle2} strokeWidth={1} />
            <text x={plotL - 6} y={sy(t) + 3.5} textAnchor="end" fontSize={10} fontFamily={mono} fill={color.faint}>
              {fmtTick(t)}
            </text>
          </g>
        ))}
        {/* r gridlines run through BOTH panels, so a point lines up with its
            Rw bar; the r labels are drawn once, under the strip. */}
        {xTicks.map((t) => (
          <g key={`x${t}`}>
            <line x1={sx(t)} x2={sx(t)} y1={layout.valueTop} y2={layout.valueBottom} stroke={color.subtle2} strokeWidth={1} />
            <line x1={sx(t)} x2={sx(t)} y1={layout.rwTop} y2={layout.rwBottom} stroke={color.subtle2} strokeWidth={1} />
            <text x={sx(t)} y={layout.xTickY} textAnchor="middle" fontSize={10} fontFamily={mono} fill={color.faint}>
              {fmtTick(t)}
            </text>
          </g>
        ))}
        {rwTicks.map((t) => (
          <g key={`rw${t}`}>
            <line x1={plotL} x2={plotR} y1={sRw(t / 100)} y2={sRw(t / 100)} stroke={color.subtle2} strokeWidth={1} />
            <text x={plotL - 6} y={sRw(t / 100) + 3.5} textAnchor="end" fontSize={10} fontFamily={mono} fill={color.faint}>
              {fmtTick(t)}%
            </text>
          </g>
        ))}
        {selectedBand && (
          <line x1={selectedBand.cx} x2={selectedBand.cx} y1={layout.valueTop} y2={layout.rwBottom} stroke={color.primaryTintBorder} strokeWidth={1} />
        )}
        {hoverBand && (
          <line x1={hoverBand.cx} x2={hoverBand.cx} y1={layout.valueTop} y2={layout.rwBottom} stroke={color.faintest} strokeWidth={1} strokeDasharray="3 3" />
        )}

        <line x1={plotL} x2={plotR} y1={layout.valueBottom} y2={layout.valueBottom} stroke={color.border} />
        <line x1={plotL} x2={plotL} y1={layout.valueTop} y2={layout.valueBottom} stroke={color.border} />

        {drawn.map(({ direction, pts }) => {
          const ink = SERIES_INK[direction];
          return (
            <g key={direction}>
              {pts.length > 1 && (
                <polyline
                  points={pts.map((p) => `${sx(p.center).toFixed(2)},${sy(p.value!).toFixed(2)}`).join(" ")}
                  fill="none"
                  stroke={ink}
                  strokeWidth={1.6}
                  // The second pass is dashed as well as coloured: where the two
                  // agree they overlap exactly, and one line would simply hide
                  // the other on a monochrome print.
                  {...(direction === "down" ? { strokeDasharray: "5 3" } : {})}
                />
              )}
              {pts.map((p) => (
                <g key={`${direction}-${p.windowIndex}`}>
                  {p.esd !== null && p.esd > 0 && (
                    <>
                      <line x1={sx(p.center)} x2={sx(p.center)} y1={sy(p.value! - p.esd)} y2={sy(p.value! + p.esd)} stroke={ink} strokeWidth={1} opacity={0.55} />
                      <line x1={sx(p.center) - 3} x2={sx(p.center) + 3} y1={sy(p.value! + p.esd)} y2={sy(p.value! + p.esd)} stroke={ink} strokeWidth={1} opacity={0.55} />
                      <line x1={sx(p.center) - 3} x2={sx(p.center) + 3} y1={sy(p.value! - p.esd)} y2={sy(p.value! - p.esd)} stroke={ink} strokeWidth={1} opacity={0.55} />
                    </>
                  )}
                  <circle
                    cx={sx(p.center)}
                    cy={sy(p.value!)}
                    r={p.windowIndex === selected ? 4.5 : p.windowIndex === hover?.wi ? 4 : 3}
                    fill={isBadFit(p.status) ? color.warnInk : ink}
                    {...(p.windowIndex === selected ? { stroke: "#fff", strokeWidth: 1.5 } : {})}
                    {...(direction === "down" ? { fillOpacity: 0.75 } : {})}
                  />
                </g>
              ))}
            </g>
          );
        })}

        {/* Rw context strip: a value from a badly-fitted box means nothing. */}
        <line x1={plotL} x2={plotR} y1={layout.rwBottom} y2={layout.rwBottom} stroke={color.border} />
        <line x1={plotL} x2={plotL} y1={layout.rwTop} y2={layout.rwBottom} stroke={color.border} />
        {passes.map((pass, pi) =>
          pass.cells.map((c) => {
            if (!c || c.rw === null) return null;
            return (
              <rect
                key={`${pass.direction}-${c.windowIndex}`}
                x={sx(c.center) + barOffset(pi)}
                y={sRw(c.rw)}
                width={barW}
                height={Math.max(1, layout.rwBottom - sRw(c.rw))}
                fill={isBadFit(c.status) ? color.warnInk : SERIES_INK[pass.direction]}
                opacity={hot(c.windowIndex) ? 0.95 : 0.55}
              />
            );
          }),
        )}

        <text x={14} y={labelY} fontSize={10.5} fontFamily={mono} fill={color.secondary} transform={`rotate(-90 14 ${labelY})`} textAnchor={labelCentred ? "middle" : "end"}>
          {label}
        </text>
        <text x={14} y={rwMid} fontSize={10.5} fontFamily={mono} fill={color.secondary} transform={`rotate(-90 14 ${rwMid})`} textAnchor="middle">
          Rw
        </text>
        <text x={(plotL + plotR) / 2} y={layout.xTitleY} textAnchor="middle" fontSize={10.5} fontFamily={mono} fill={color.secondary}>
          box center r (Å)
        </text>
      </svg>

      {hover && (() => {
        const cells = passes.map((p) => p.cells[hover.wi] ?? null);
        const any = cells.find((c) => c !== null);
        if (!any) return null;
        // Picking reads r only, so the pointer is free to sit anywhere above
        // or below the box's point: the card opens on the pointer's side AWAY
        // from that point (never over the value being read), flipped when the
        // figure has no room there, and left of the pointer on the right half.
        const valued = cells.find((c) => c !== null && c.value !== null);
        const pointY = valued ? sy(valued.value!) : valueMid;
        const room = 72;
        const above = hover.y < pointY ? hover.y > room : H - hover.y < room;
        const place: CSSProperties = {
          ...(hover.x > W * 0.55 ? { right: W - hover.x + 14 } : { left: hover.x + 14 }),
          ...(above ? { bottom: H - hover.y + 14 } : { top: hover.y + 14 }),
          maxWidth: Math.max(160, W - 24),
        };
        return (
          <div style={{ ...tooltip, ...place }} aria-hidden>
            <div>
              <b style={{ color: color.ink }}>r = {any.center.toFixed(2)} Å</b>
              <span style={{ color: color.faint }}> · box {any.min.toFixed(2)}–{any.max.toFixed(2)} Å</span>
            </div>
            {cells.map((c, ci) =>
              c === null ? null : (
                <div key={ci} style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  {compare && <span style={{ width: 12, height: 2, background: SERIES_INK[passes[ci]!.direction], display: "inline-block" }} />}
                  <span>
                    {label} <span style={{ color: color.ink }}>{c.value !== null ? c.value.toPrecision(6) : "—"}</span>
                    {c.esd ? ` ± ${c.esd.toPrecision(2)}` : ""}
                  </span>
                  <span>· Rw {c.rw !== null ? `${(100 * c.rw).toFixed(2)}%` : "—"}</span>
                  {c.status !== "converged" && <span style={{ color: isBadFit(c.status) ? color.warnInk : color.noteInk }}>· {c.status}</span>}
                </div>
              ),
            )}
            {hover.wi !== selected && <div style={{ color: color.faint }}>click to pick this box</div>}
          </div>
        );
      })()}
    </figure>
  );
}

/**
 * The picked box, in one line under the plot: its window, the shown value of
 * each pass with its esd and Rw, and Adopt — so reading a box and loading it
 * never needs the table.
 */
function BoxReadout({ passes, selected, label, busy, onAdopt, onClear }: {
  passes: readonly AlignedPass[];
  selected: number | null;
  label: string;
  busy: boolean;
  onAdopt: (seriesIndex: number, windowIndex: number) => void;
  onClear: () => void;
}): JSX.Element {
  const cells = selected === null ? [] : passes.map((p) => p.cells[selected] ?? null);
  const any = cells.find((c) => c !== null);
  if (selected === null || !any) {
    return (
      <span style={{ fontFamily: mono, fontSize: fz.micro, color: color.faint }}>
        Click a box on the plot to read it and adopt its values.
      </span>
    );
  }
  const compare = passes.length > 1;
  const ratio = compare ? gapSigma(cells[0] ?? null, cells[1] ?? null) : null;
  return (
    <span style={readout}>
      <b style={{ color: color.ink }}>r = {any.center.toFixed(2)} Å</b>
      <span>box {any.min.toFixed(2)}–{any.max.toFixed(2)}</span>
      <span>{label}</span>
      {cells.map((c, ci) => {
        if (c === null) return null;
        const direction = passes[ci]!.direction;
        return (
          <span key={ci} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            {compare && <span style={{ width: 12, height: 2, background: SERIES_INK[direction], display: "inline-block" }} />}
            <span style={{ color: color.ink }}>
              {c.value !== null ? c.value.toPrecision(6) : "—"}
              {c.esd ? <span style={{ color: color.faint }}> ±{c.esd.toPrecision(2)}</span> : null}
            </span>
            <span style={{ color: isBadFit(c.status) ? color.warnInk : color.secondary }}>
              Rw {c.rw !== null ? `${(100 * c.rw).toFixed(2)}%` : "—"}
              {isBadFit(c.status) ? ` · ${c.status}` : ""}
            </span>
            <button
              style={{ ...adoptBtn, ...(busy ? { opacity: 0.5, cursor: "not-allowed" } : {}), ...(compare ? { color: SERIES_INK[direction] } : {}) }}
              disabled={busy}
              onClick={() => onAdopt(ci, selected)}
              title={
                compare
                  ? `Load this box's values from the ${DIRECTION_LABEL[direction]} pass into the parameter panel (the fit window is not changed)`
                  : "Load this box's refined values into the parameter panel (the fit window is not changed)"
              }
            >
              {compare ? (direction === "up" ? "Adopt ↑" : "Adopt ↓") : "Adopt"}
            </button>
          </span>
        );
      })}
      {ratio !== null && (
        <span
          style={{ color: ratio > 2 ? color.noteInk : color.secondary }}
          title="Separation between the two directions at this box, in units of their combined esd."
        >
          gap {fmtSigma(ratio)}
        </span>
      )}
      <button style={clearBtn} onClick={onClear} title="Clear the picked box (Esc on the plot)" aria-label="Clear the picked box">
        ✕
      </button>
    </span>
  );
}

function StepTable({ run, aligned, shownId, labels, onAdoptStep, busy, selected, onSelect }: {
  run: BoxcarRun;
  aligned: { total: number; passes: AlignedPass[] } | null;
  shownId: string | null;
  labels: ReadonlyMap<string, string>;
  onAdoptStep: (seriesIndex: number, windowIndex: number) => void;
  busy: boolean;
  selected: number | null;
  onSelect: (windowIndex: number | null) => void;
}): JSX.Element {
  const passes = aligned?.passes ?? [];
  const compare = passes.length > 1;
  const valueHead = shownId ? labels.get(shownId) ?? shownId : "value";
  return (
    <div style={{ border: `1px solid ${color.border}`, borderRadius: 6 }}>
      <table style={{ width: "100%", borderCollapse: "collapse", fontFamily: mono, fontSize: fz.micro }}>
        <thead>
          <tr style={{ color: color.secondary, textAlign: "left" }}>
            <th style={headCell}>box (Å)</th>
            <th style={headCell}>window</th>
            {passes.map((p) => (
              <th key={`h-${p.direction}`} colSpan={2} style={{ ...headCell, textAlign: "right", color: compare ? SERIES_INK[p.direction] : color.secondary }}>
                {compare ? DIRECTION_LABEL[p.direction] : ""} Rw · {valueHead}
              </th>
            ))}
            {compare && (
              <th style={{ ...headCell, textAlign: "right" }} title="Separation between the two directions at this box, in units of their combined esd. Small means the value is set by the data; large means it is set by where the fit started.">
                gap
              </th>
            )}
            <th style={headCell} />
          </tr>
        </thead>
        <tbody>
          {run.windows.map((w, wi) => {
            const cells = passes.map((p) => p.cells[wi] ?? null);
            if (cells.every((c) => c === null)) return null;
            const ratio = compare ? gapSigma(cells[0] ?? null, cells[1] ?? null) : null;
            return (
              <tr
                key={wi}
                data-wi={wi}
                onClick={() => onSelect(wi === selected ? null : wi)}
                style={{ borderTop: `1px solid ${color.subtle2}`, cursor: "pointer", ...(wi === selected ? { background: color.primaryTintBg } : {}) }}
                title="Pick this box on the plot"
              >
                <td style={cell}>{w.center.toFixed(2)}</td>
                <td style={{ ...cell, color: color.secondary }}>{w.min.toFixed(2)}–{w.max.toFixed(2)}</td>
                {cells.map((c, ci) => {
                  const bad = c && isBadFit(c.status);
                  return (
                    <Fragment key={`c-${ci}`}>
                      <td style={{ ...cell, textAlign: "right", color: bad ? color.warnInk : color.secondary }}>
                        {c?.rw !== null && c?.rw !== undefined ? `${(100 * c.rw).toFixed(2)}%` : "—"}
                      </td>
                      <td style={{ ...cell, textAlign: "right" }}>
                        {c?.value !== null && c?.value !== undefined ? c.value.toPrecision(6) : "—"}
                        {c?.esd ? <span style={{ color: color.faint }}> ±{c.esd.toPrecision(2)}</span> : null}
                      </td>
                    </Fragment>
                  );
                })}
                {compare && (
                  <td style={{ ...cell, textAlign: "right", color: ratio !== null && ratio > 2 ? color.noteInk : color.secondary }}>
                    {ratio === null ? "—" : fmtSigma(ratio)}
                  </td>
                )}
                <td style={{ ...cell, textAlign: "right", whiteSpace: "nowrap" }}>
                  {cells.map((c, ci) =>
                    c === null ? null : (
                      <button
                        key={`a-${ci}`}
                        style={{ ...adoptBtn, ...(busy ? { opacity: 0.5, cursor: "not-allowed" } : {}), ...(compare ? { marginLeft: 3, color: SERIES_INK[passes[ci]!.direction] } : {}) }}
                        disabled={busy}
                        onClick={(e) => {
                          // Adopting is not a pick: the row's own click toggles it.
                          e.stopPropagation();
                          onAdoptStep(ci, wi);
                        }}
                        title={
                          compare
                            ? `Load this box's values from the ${DIRECTION_LABEL[passes[ci]!.direction]} pass into the parameter panel (the fit window is not changed)`
                            : "Load this box's refined values into the parameter panel (the fit window is not changed)"
                        }
                      >
                        {compare ? (passes[ci]!.direction === "up" ? "↑" : "↓") : "Adopt"}
                      </button>
                    ),
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Numeric field that keeps what the user is typing until they commit it (blur
 * or Enter) — the `ParamRow` convention. A plain controlled number input snaps
 * an emptied field back to 0 mid-edit, which here would also flip the plan to
 * "width must be positive" while someone is simply retyping a number.
 */
function NumberField({ value, min, max, integer = false, width = 56, disabled, ariaLabel, format = String, onCommit }: {
  value: number;
  min?: number;
  max?: number;
  integer?: boolean;
  width?: number;
  disabled: boolean;
  ariaLabel?: string;
  /** How the resting value reads (an edit commits what was typed). */
  format?: (v: number) => string;
  onCommit: (v: number) => void;
}): JSX.Element {
  const [buf, setBuf] = useState<string | null>(null);
  const commit = (raw?: string): void => {
    const source = raw !== undefined ? raw : buf;
    setBuf(null);
    // An empty or unparsable entry reverts to the last good value rather than
    // silently committing the minimum — `Number("")` is 0, which would clamp
    // to the bound and quietly rewrite what the user was editing.
    if (source === null || source.trim() === "") return;
    const v = Number(source);
    if (!Number.isFinite(v)) return;
    onCommit(Math.min(max ?? Infinity, Math.max(min ?? -Infinity, integer ? Math.round(v) : v)));
  };
  return (
    <input
      type="number"
      {...(min !== undefined ? { min } : {})}
      {...(max !== undefined ? { max } : {})}
      step={integer ? 1 : "any"}
      value={buf ?? format(value)}
      {...(ariaLabel ? { "aria-label": ariaLabel } : {})}
      disabled={disabled}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => setBuf(e.target.value)}
      onBlur={() => commit()}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          commit((e.target as HTMLInputElement).value);
          (e.target as HTMLInputElement).blur();
        }
      }}
      style={{ ...numberInput, width }}
    />
  );
}

/** A settings group's heading: its name, and the "?" that holds the detail. */
function GroupHead({ label, help }: { label: string; help: React.ReactNode }): JSX.Element {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
      <span style={uppercaseLabel}>{label}</span>
      <InfoBadge text={help} width={320} ariaLabel={`About ${label.toLowerCase()}`} />
    </div>
  );
}

/**
 * The starting point, row by row: whether each box refines the row and the
 * value the first box starts from. An edited row shows the current fit's
 * value beside it, so a reader sees what "Reset to current fit" would undo.
 */
function StartTable({ rows, busy, onChange }: {
  rows: readonly BoxcarStartRow[];
  busy: boolean;
  onChange: (id: string, patch: { readonly free?: boolean; readonly value?: number }) => void;
}): JSX.Element {
  return (
    <div className="wb-boxcar-start" style={startTableWrap}>
      <table style={{ borderCollapse: "collapse", width: "100%", fontFamily: mono, fontSize: fz.micro, color: color.secondary }}>
        <thead>
          <tr style={{ textAlign: "left", color: color.faint }}>
            <th style={startHead}>refine</th>
            <th style={startHead}>parameter</th>
            <th style={startHead}>start</th>
            <th style={startHead}>fit</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const valueEdited = r.value !== r.fitValue;
            const freeEdited = r.free !== r.fitFree;
            return (
              <tr key={r.id} style={{ borderTop: `1px solid ${color.subtle}` }}>
                <td style={startCell}>
                  <input
                    type="checkbox"
                    checked={r.free}
                    disabled={busy}
                    aria-label={`Refine ${r.label} in each box`}
                    onChange={(e) => onChange(r.id, { free: e.target.checked })}
                    style={{ accentColor: color.primary, margin: 0 }}
                  />
                </td>
                <td style={{ ...startCell, color: color.ink, whiteSpace: "normal", minWidth: 96 }}>
                  {r.label}
                  {freeEdited ? <span style={{ color: color.noteInk }} title={r.fitFree ? "Free on the main fit" : "Fixed on the main fit"}> · {r.fitFree ? "free" : "fixed"} on fit</span> : null}
                </td>
                <td style={startCell}>
                  <NumberField
                    value={r.value}
                    {...(r.min !== undefined ? { min: r.min } : {})}
                    {...(r.max !== undefined ? { max: r.max } : {})}
                    width={80}
                    disabled={busy}
                    format={fmtStart}
                    ariaLabel={`Start value of ${r.label}`}
                    onCommit={(value) => onChange(r.id, { value })}
                  />
                </td>
                <td style={{ ...startCell, color: valueEdited ? color.noteInk : color.faint }}>{fmtStart(r.fitValue)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** The two-direction verdict, stated where the plot's reader will look first. */
const verdictBar: CSSProperties = {
  display: "flex",
  alignItems: "baseline",
  gap: 12,
  rowGap: 4,
  flexWrap: "wrap",
  padding: "6px 11px",
  borderRadius: 8,
  fontSize: fz.small,
};
/** The settings: three groups side by side on a wide card, stacked on a phone. */
const settingsCard: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 10,
  padding: "10px 12px",
  borderRadius: 8,
  border: `1px solid ${color.border}`,
  background: color.muted2,
  flex: "0 0 auto",
};
const settingsGrid: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))",
  gap: 14,
  rowGap: 12,
};
const group: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-start",
  gap: 7,
  minWidth: 0,
};
const fieldRow: CSSProperties = { display: "flex", alignItems: "center", gap: 10, rowGap: 6, flexWrap: "wrap" };
const hintRow: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 10,
  rowGap: 4,
  flexWrap: "wrap",
  fontFamily: mono,
  fontSize: fz.micro,
  color: color.faint,
};
/** The plan's one-line result: boxes and span, or what to fix. */
const planLine: CSSProperties = {
  fontFamily: mono,
  fontSize: fz.micro,
  borderTop: `1px solid ${color.subtle}`,
  paddingTop: 8,
};
const linkBtn: CSSProperties = {
  border: "none",
  background: "none",
  padding: 0,
  fontFamily: mono,
  fontSize: fz.micro,
  color: color.primary,
  cursor: "pointer",
  textAlign: "left",
};
const resetBtn: CSSProperties = {
  border: `1px solid ${color.control}`,
  background: "#fff",
  borderRadius: 7,
  padding: "3px 10px",
  fontSize: fz.micro,
  fontFamily: mono,
  color: color.ink,
  cursor: "pointer",
};
const resetBtnIdle: CSSProperties = { color: color.faint, cursor: "default" };
const startTableWrap: CSSProperties = {
  maxWidth: 760,
  maxHeight: 220,
  overflow: "auto",
  border: `1px solid ${color.border}`,
  borderRadius: 7,
  background: color.surface,
};
const startCell: CSSProperties = { padding: "3px 6px", whiteSpace: "nowrap" };
const startHead: CSSProperties = { ...startCell, position: "sticky", top: 0, background: color.surface, fontWeight: 500, zIndex: 1 };
/** The folded plan: reads as the plan bar's surface, in one line. */
const planToggle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 7,
  border: `1px solid ${color.border}`,
  background: color.muted2,
  borderRadius: 8,
  padding: "6px 10px",
  fontFamily: mono,
  fontSize: fz.micro,
  color: color.secondary,
  // Wrapped on a narrow card, the summary reads as text, not a centred label.
  textAlign: "left",
  cursor: "pointer",
};
const planToggleOpen: CSSProperties = {
  border: `1px solid ${color.control}`,
  color: color.ink,
};
const fieldLabel: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 5,
  fontFamily: mono,
  fontSize: fz.micro,
  color: color.secondary,
};
const numberInput: CSSProperties = {
  border: `1px solid ${color.input}`,
  borderRadius: 7,
  fontSize: 12,
  fontFamily: mono,
  padding: "2px 6px",
  background: "#fff",
};
const cell: CSSProperties = { padding: "3px 8px", fontWeight: 500 };
/** Header cells stay put while the table scrolls to a picked box. */
const headCell: CSSProperties = { ...cell, position: "sticky", top: 0, background: color.surface, zIndex: 1 };
const chip: CSSProperties = {
  border: `1px solid ${color.control}`,
  background: "#fff",
  borderRadius: 999,
  padding: "2px 11px",
  fontSize: fz.micro,
  fontFamily: mono,
  color: color.secondary,
  cursor: "pointer",
};
const chipActive: CSSProperties = {
  border: `1px solid ${color.primaryTintBorder}`,
  background: color.primaryTintBg,
  color: color.primary,
  fontWeight: 600,
};
const adoptBtn: CSSProperties = {
  border: `1px solid ${color.control}`,
  background: "#fff",
  borderRadius: 7,
  padding: "1px 9px",
  fontSize: fz.micro,
  fontFamily: mono,
  color: color.secondary,
  cursor: "pointer",
};
const disclosureBtn: CSSProperties = {
  border: "none",
  background: "none",
  padding: "1px 0",
  fontSize: fz.micro,
  fontFamily: mono,
  color: color.secondary,
  cursor: "pointer",
  whiteSpace: "nowrap",
};
const clearBtn: CSSProperties = {
  border: "none",
  background: "none",
  padding: "0 4px",
  fontSize: fz.micro,
  color: color.faint,
  cursor: "pointer",
};
/** The ξ view's reading: ξ first, then the rest of the fit. */
/** The "two-step" / "joint" tag before ξ when both readings are on screen. */
const jointTag: CSSProperties = { fontWeight: 500, color: color.secondary, fontSize: fz.small };
const xiReadout: CSSProperties = {
  display: "flex",
  alignItems: "baseline",
  gap: 12,
  rowGap: 4,
  flexWrap: "wrap",
  fontFamily: mono,
  fontSize: fz.small,
  color: color.secondary,
};
const readout: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 10,
  rowGap: 4,
  flexWrap: "wrap",
  // Beside the table toggle where the card has room for both (wrapping within
  // itself), on a line of its own on a phone instead of a narrow column.
  flex: "1 1 280px",
  minWidth: 0,
  fontFamily: mono,
  fontSize: fz.micro,
  color: color.secondary,
};
/** The hover card: HTML over the SVG, never in the pointer's way. */
const tooltip: CSSProperties = {
  position: "absolute",
  pointerEvents: "none",
  display: "grid",
  gap: 2,
  padding: "5px 9px",
  borderRadius: 8,
  border: `1px solid ${color.border}`,
  background: "rgba(255,253,249,0.96)",
  boxShadow: "0 2px 8px rgba(25,23,20,0.08)",
  fontFamily: mono,
  fontSize: fz.micro,
  color: color.secondary,
  zIndex: 1,
};
