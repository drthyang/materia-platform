/**
 * Plot data: everything an outside plotting program needs to redraw a powder
 * fit, in one JSON file (Export ▾ → Plot data; the format is written down in
 * docs/PLOT_DATA_FORMAT.md). MATERIA draws no publication figure itself: this
 * file is what a separate plotter reads.
 *
 * The file holds the fit as it stands on the page: the curves point by point
 * in the data's own unit (with d where the axis converts, and a flag for the
 * points the fit counts), the fit range, the agreement factors, and for every
 * phase its reflections with their indices, d, position on the data's axis and
 * integrated intensities. Tables are columnar (one array per column), so a
 * column is one line of the file and one array in the reader.
 *
 * Pure: the page hands in what it shows, nothing is recalculated here.
 */

import type { PowderXUnit, Radiation } from "@/core/diffraction/types";
import { minMax } from "@/core/math/extent";

export const PLOT_DATA_FORMAT = "materia-plot-data";
/** Raised when a reader of the previous version would misread the file. Added keys do not raise it. */
export const PLOT_DATA_VERSION = 1;

/** A number, or null where there is none (JSON has no NaN). */
type Num = number | null;

/** The file, as written. */
export interface PowderPlotData {
  readonly format: typeof PLOT_DATA_FORMAT;
  readonly formatVersion: number;
  /** The program and version that wrote the file. */
  readonly generator: string;
  readonly technique: "powder";
  /** The primary phase's name. */
  readonly title: string;
  readonly data: {
    /** The data file's name. */
    readonly name: string;
    readonly radiation: Radiation["kind"];
    /** Å; absent for time of flight. */
    readonly wavelength?: number;
    /** Kα₂ of a lab tube, Å, and its intensity relative to Kα₁. */
    readonly wavelength2?: number;
    readonly ratio2?: number;
    readonly points: number;
    /** Where `pattern.sigma` comes from: the data file, or √y_obs where the file gave none (what the fit weights with). */
    readonly sigma: "file" | "counting statistics";
  };
  /** The axis of `pattern.x`, of `fitRange` and of every reflection's `x`: the data's own. */
  readonly axis: { readonly unit: PowderXUnit; readonly label: string };
  readonly fitRange: {
    readonly min: number;
    readonly max: number;
    /** False when the fit takes the whole pattern: min and max are then the pattern's ends. */
    readonly narrowed: boolean;
    /** The same range in d (Å), where the axis converts. */
    readonly dMin?: number;
    readonly dMax?: number;
    /** Points the fit counts (`pattern.inFit`). */
    readonly points: number;
  };
  /** Of the curves in this file. wR and R_exp in percent; null where there is none. */
  readonly agreement: { readonly wR: Num; readonly rExp: Num; readonly gof: Num };
  readonly pattern: {
    readonly x: readonly Num[];
    /** d-spacing (Å) of every point, at the refined calibration and zero; absent where the axis does not convert. */
    readonly d?: readonly Num[];
    readonly yObs: readonly Num[];
    readonly sigma: readonly Num[];
    readonly yCalc: readonly Num[];
    /** Absent when the page holds no background curve. */
    readonly background?: readonly Num[];
    /** yObs − yCalc. */
    readonly difference: readonly Num[];
    /** The points the fit counts: inside the fit range, not masked. */
    readonly inFit: readonly boolean[];
  };
  readonly phases: readonly PlotDataPhase[];
}

export interface PlotDataPhase {
  readonly id: string;
  readonly name: string;
  readonly kind: "nuclear" | "magnetic";
  /** The colour of the phase's tick row on the page (#rrggbb). */
  readonly color: string;
  readonly spaceGroup?: string;
  /** The refined cell (Å, degrees). */
  readonly cell?: { readonly a: number; readonly b: number; readonly c: number; readonly alpha: number; readonly beta: number; readonly gamma: number };
  /** One row per reflection, as columns. */
  readonly reflections: {
    readonly h: readonly number[];
    readonly k: readonly number[];
    readonly l: readonly number[];
    readonly d: readonly Num[];
    /** Position on the data's axis (`axis.unit`). */
    readonly x: readonly Num[];
    /**
     * The reflection's calculated intensity on the pattern: its peak's part of
     * yCalc, summed over the points. Over all reflections it adds up to the
     * sum of yCalc − background, less what the null ones leave out and, on
     * constant wavelength, what the unlisted reflections just outside the data
     * put into it. Null for a reflection the pattern does not show: outside
     * the data or the fit range, or negligible.
     */
    readonly iCalc: readonly Num[];
    /** The observed counterpart: yObs − background shared out by the calculated peaks (Rietveld's decomposition), summed the same way. */
    readonly iObs: readonly Num[];
  };
}

/** A phase's tick row, as the page draws it. */
export interface PlotTickRow {
  readonly id: string;
  readonly label: string;
  readonly color: string;
  readonly kind: "nuclear" | "magnetic";
  readonly ticks: readonly { readonly hkl: string; readonly d: number }[];
  readonly spaceGroup?: string | undefined;
  readonly cell?: PlotDataPhase["cell"] | undefined;
}

/** A reflection's integrated intensities (core/workflow/obsCalc.ts). */
export interface PlotIntensity {
  readonly h: number;
  readonly k: number;
  readonly l: number;
  readonly iObs: number;
  readonly iCalc: number;
  readonly phaseId?: string;
}

export interface PowderPlotInput {
  readonly generator: string;
  readonly title: string;
  readonly dataName: string;
  readonly radiation: Radiation;
  readonly xUnit: PowderXUnit;
  readonly xLabel: string;
  readonly curves: {
    readonly x: readonly number[];
    readonly yObs: readonly number[];
    readonly yCalc: readonly number[];
    readonly diff: readonly number[];
    readonly yBackground?: readonly number[] | undefined;
  };
  /** σ of every point as the data file gives it (undefined where it gives none). */
  readonly sigma: readonly (number | undefined)[];
  /** d of every point, where the axis converts. */
  readonly d?: readonly number[] | undefined;
  readonly inFit: readonly boolean[];
  /** In the data's unit. */
  readonly fitRange: { readonly min: number; readonly max: number };
  readonly narrowed: boolean;
  readonly fitRangeD?: { readonly min: number; readonly max: number } | undefined;
  /** wR and R_exp as fractions, as the engine has them. */
  readonly agreement: { readonly wR: number | null; readonly rExp: number | null; readonly gof: number | null };
  readonly rows: readonly PlotTickRow[];
  readonly intensities: readonly PlotIntensity[];
  /** A reflection's position on the data's axis. */
  readonly xOfD: (d: number) => number;
}

/** `n` significant figures; null for a value that is not a finite number. */
function sig(v: number | null | undefined, n: number): Num {
  return v === null || v === undefined || !Number.isFinite(v) ? null : Number(v.toPrecision(n));
}

/** A finite number as it is, else null. */
const finite = (v: number | undefined): Num => (v !== undefined && Number.isFinite(v) ? v : null);

/** The indices of a tick's label ("1 0 2", "0.5 0 1"). */
export function hklOfLabel(label: string): [number, number, number] {
  const [h, k, l] = label.trim().split(/\s+/).map(Number);
  return [h ?? NaN, k ?? NaN, l ?? NaN];
}

const intensityKey = (phaseId: string, h: number, k: number, l: number): string => `${phaseId}|${h}|${k}|${l}`;

/** The file's contents for a powder page. */
export function powderPlotData(o: PowderPlotInput): PowderPlotData {
  const { curves } = o;
  const n = curves.x.length;
  const fromFile = o.sigma.length === n && n > 0 && o.sigma.every((s) => s !== undefined);
  const sigma = curves.yObs.map((y, i) => sig(o.sigma[i] ?? (y > 0 ? Math.sqrt(y) : 1), 7));
  const r = o.radiation;
  const byKey = new Map<string, PlotIntensity>();
  for (const it of o.intensities) if (it.phaseId !== undefined) byKey.set(intensityKey(it.phaseId, it.h, it.k, it.l), it);

  const { min, max } = minMax(curves.x);
  const phases: PlotDataPhase[] = o.rows.map((row) => {
    const hkl = row.ticks.map((t) => hklOfLabel(t.hkl));
    const x = row.ticks.map((t) => o.xOfD(t.d));
    const found = hkl.map(([h, k, l], i) =>
      o.xUnit === "tof" && (x[i]! < min || x[i]! > max) ? undefined : byKey.get(intensityKey(row.id, h, k, l)));
    return {
      id: row.id,
      name: row.label,
      kind: row.kind,
      color: row.color,
      ...(row.spaceGroup ? { spaceGroup: row.spaceGroup } : {}),
      ...(row.cell ? { cell: row.cell } : {}),
      reflections: {
        h: hkl.map((v) => v[0]),
        k: hkl.map((v) => v[1]),
        l: hkl.map((v) => v[2]),
        d: row.ticks.map((t) => sig(t.d, 8)),
        x: x.map((v) => sig(v, 9)),
        iCalc: found.map((f) => sig(f?.iCalc, 6)),
        iObs: found.map((f) => sig(f?.iObs, 6)),
      },
    };
  });

  const pct = (v: number | null): Num => (v === null ? null : sig(100 * v, 5));
  return {
    format: PLOT_DATA_FORMAT,
    formatVersion: PLOT_DATA_VERSION,
    generator: o.generator,
    technique: "powder",
    title: o.title,
    data: {
      name: o.dataName,
      radiation: r.kind,
      ...(r.kind !== "neutron-tof" ? { wavelength: r.wavelength } : {}),
      ...(r.kind === "xray" && r.kAlpha2 ? { wavelength2: r.kAlpha2.wavelength, ratio2: r.kAlpha2.ratio } : {}),
      points: n,
      sigma: fromFile ? "file" : "counting statistics",
    },
    axis: { unit: o.xUnit, label: o.xLabel },
    fitRange: {
      min: o.fitRange.min,
      max: o.fitRange.max,
      narrowed: o.narrowed,
      ...(o.fitRangeD && Number.isFinite(o.fitRangeD.min) && Number.isFinite(o.fitRangeD.max)
        ? { dMin: Number(o.fitRangeD.min.toPrecision(8)), dMax: Number(o.fitRangeD.max.toPrecision(8)) }
        : {}),
      points: o.inFit.filter(Boolean).length,
    },
    agreement: { wR: pct(o.agreement.wR), rExp: pct(o.agreement.rExp), gof: sig(o.agreement.gof, 5) },
    pattern: {
      x: curves.x.map(finite),
      ...(o.d && o.d.length === n ? { d: o.d.map((v) => sig(v, 8)) } : {}),
      yObs: curves.yObs.map(finite),
      sigma,
      yCalc: curves.yCalc.map((v) => sig(v, 7)),
      ...(curves.yBackground && curves.yBackground.length === n ? { background: curves.yBackground.map((v) => sig(v, 7)) } : {}),
      difference: curves.diff.map((v) => sig(v, 7)),
      inFit: curves.x.map((_, i) => o.inFit[i] === true),
    },
    phases,
  };
}

/**
 * The file's text: indented JSON, except that an array of plain values stays
 * on one line. A column is then one line, and a 50 000-point pattern is a file
 * of a few dozen lines, not of half a million.
 */
export function plotDataJson(data: PowderPlotData): string {
  return `${write(data, "")}\n`;
}

function write(v: unknown, indent: string): string {
  const inner = `${indent}  `;
  if (Array.isArray(v)) {
    if (v.every((e) => e === null || typeof e !== "object")) return `[${v.map((e) => JSON.stringify(e) ?? "null").join(",")}]`;
    return `[\n${v.map((e) => inner + write(e, inner)).join(",\n")}\n${indent}]`;
  }
  if (v !== null && typeof v === "object") {
    const rows = Object.entries(v)
      .filter(([, e]) => e !== undefined)
      .map(([k, e]) => `${inner}${JSON.stringify(k)}: ${write(e, inner)}`);
    return rows.length > 0 ? `{\n${rows.join(",\n")}\n${indent}}` : "{}";
  }
  return JSON.stringify(v) ?? "null";
}

/** The download's name: the data file's, without its extension. */
export function plotDataFileName(dataName: string): string {
  const base = dataName.replace(/\.[A-Za-z0-9]{1,8}$/, "").replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "");
  return `${base || "pattern"}_plot.json`;
}
