/**
 * The plot-data file (core/export/plotData.ts, docs/PLOT_DATA_FORMAT.md): what
 * a reader in another program can count on. Every column of a table has the
 * same length, a value that is not a number is null (JSON has no NaN), a
 * column is one line of the file, and the file reads back as written.
 */
import { describe, expect, it } from "vitest";
import { hklOfLabel, plotDataFileName, plotDataJson, powderPlotData, PLOT_DATA_FORMAT, PLOT_DATA_VERSION, type PowderPlotInput } from "@/core/export/plotData";

const base: PowderPlotInput = {
  generator: "MATERIA test",
  title: "Phase A",
  dataName: "scan 12.xye",
  radiation: { kind: "xray", wavelength: 1.5406, kAlpha2: { wavelength: 1.5444, ratio: 0.5 } },
  xUnit: "twoTheta",
  xLabel: "2θ (°)",
  curves: {
    x: [10, 10.5, 11, 11.5],
    yObs: [100, 400, 0, 25],
    yCalc: [98.123456789, 390, NaN, 30],
    yBackground: [90, 90, 90, 90],
    diff: [1.876543211, 10, NaN, -5],
  },
  sigma: [10, 20, 1, 5],
  d: [8.84, 8.42, 8.04, 7.69],
  inFit: [false, true, true, true],
  fitRange: { min: 10.5, max: 11.5 },
  narrowed: true,
  fitRangeD: { min: 7.69, max: 8.42 },
  agreement: { wR: 0.054321987, rExp: 0.031, gof: 1.7523 },
  rows: [
    { id: "a", label: "Phase A", color: "#0f8a8a", kind: "nuclear", spaceGroup: "P 63/m m c", cell: { a: 5.4, b: 5.4, c: 4.3, alpha: 90, beta: 90, gamma: 120 }, ticks: [{ hkl: "1 0 0", d: 4.68 }, { hkl: "-1 2 1", d: 2.3 }] },
    { id: "magnetic", label: "magnetic", color: "#c2185b", kind: "magnetic", ticks: [{ hkl: "1 0 0.5", d: 4.1 }] },
  ],
  intensities: [
    { phaseId: "a", h: 1, k: 0, l: 0, iCalc: 1234.5678, iObs: 1200 },
    { phaseId: "magnetic", h: 1, k: 0, l: 0.5, iCalc: 12, iObs: 11 },
    // Another phase's reflection with the same indices: it must not land on phase "a".
    { phaseId: "b", h: -1, k: 2, l: 1, iCalc: 999, iObs: 999 },
  ],
  xOfD: (d) => 2 * d,
};

describe("plot data: the file", () => {
  const data = powderPlotData(base);

  it("names its format and version, the data and the axis", () => {
    expect(data.format).toBe(PLOT_DATA_FORMAT);
    expect(data.formatVersion).toBe(PLOT_DATA_VERSION);
    expect(data.technique).toBe("powder");
    expect(data.data).toEqual({ name: "scan 12.xye", radiation: "xray", wavelength: 1.5406, wavelength2: 1.5444, ratio2: 0.5, points: 4, sigma: "file" });
    expect(data.axis).toEqual({ unit: "twoTheta", label: "2θ (°)" });
  });

  it("gives the fit range in the data's unit and in d, with the points the fit counts", () => {
    expect(data.fitRange).toEqual({ min: 10.5, max: 11.5, narrowed: true, dMin: 7.69, dMax: 8.42, points: 3 });
  });

  it("gives wR and R_exp in percent", () => {
    expect(data.agreement).toEqual({ wR: 5.4322, rExp: 3.1, gof: 1.7523 });
  });

  it("every column of the pattern has one value per point; a value that is not a number is null", () => {
    const p = data.pattern;
    for (const col of [p.x, p.d!, p.yObs, p.sigma, p.yCalc, p.background!, p.difference, p.inFit]) expect(col).toHaveLength(4);
    expect(p.x).toEqual([10, 10.5, 11, 11.5]);
    expect(p.yObs).toEqual([100, 400, 0, 25]);
    expect(p.yCalc).toEqual([98.12346, 390, null, 30]);
    expect(p.difference).toEqual([1.876543, 10, null, -5]);
    expect(p.inFit).toEqual([false, true, true, true]);
  });

  it("lists each phase's reflections as columns, with the intensities of that phase's own reflections", () => {
    expect(data.phases.map((ph) => [ph.id, ph.kind, ph.name, ph.color])).toEqual([["a", "nuclear", "Phase A", "#0f8a8a"], ["magnetic", "magnetic", "magnetic", "#c2185b"]]);
    const a = data.phases[0]!;
    expect(a.spaceGroup).toBe("P 63/m m c");
    expect(a.cell).toEqual({ a: 5.4, b: 5.4, c: 4.3, alpha: 90, beta: 90, gamma: 120 });
    expect(a.reflections).toEqual({ h: [1, -1], k: [0, 2], l: [0, 1], d: [4.68, 2.3], x: [9.36, 4.6], iCalc: [1234.57, null], iObs: [1200, null] });
    const m = data.phases[1]!;
    expect(m.spaceGroup).toBeUndefined();
    expect(m.reflections).toEqual({ h: [1], k: [0], l: [0.5], d: [4.1], x: [8.2], iCalc: [12], iObs: [11] });
  });

  it("without σ in the data file, σ is the counting statistics the fit weights with, and the file says so", () => {
    const d = powderPlotData({ ...base, sigma: [undefined, undefined, undefined, undefined] });
    expect(d.data.sigma).toBe("counting statistics");
    expect(d.pattern.sigma).toEqual([10, 20, 1, 5]);
  });

  it("leaves out what the page does not have: d on an axis that does not convert, the background, the wavelength of time of flight", () => {
    const d = powderPlotData({ ...base, radiation: { kind: "neutron-tof" }, xUnit: "tof", d: undefined, fitRangeD: undefined, curves: { ...base.curves, yBackground: undefined }, agreement: { wR: null, rExp: null, gof: null } });
    expect(d.pattern).not.toHaveProperty("d");
    expect(d.pattern).not.toHaveProperty("background");
    expect(d.data).not.toHaveProperty("wavelength");
    expect(d.fitRange).not.toHaveProperty("dMin");
    expect(d.agreement).toEqual({ wR: null, rExp: null, gof: null });
  });
});

describe("plot data: the text", () => {
  const data = powderPlotData(base);
  const text = plotDataJson(data);

  it("reads back as written", () => {
    expect(JSON.parse(text)).toEqual(JSON.parse(JSON.stringify(data)));
  });

  it("keeps a column on one line", () => {
    const lines = text.split("\n");
    expect(lines).toContain('    "x": [10,10.5,11,11.5],');
    expect(lines).toContain('    "yCalc": [98.12346,390,null,30],');
    expect(lines).toContain('        "h": [1,-1],');
    // 4 points or 40 000, the file has the same number of lines.
    const long = { ...base, curves: { x: Array(4000).fill(1), yObs: Array(4000).fill(1), yCalc: Array(4000).fill(1), diff: Array(4000).fill(0) }, sigma: Array(4000).fill(1), d: undefined, inFit: Array(4000).fill(true) };
    expect(plotDataJson(powderPlotData(long)).split("\n").length).toBeLessThan(lines.length);
  });
});

describe("plot data: names", () => {
  it("a tick label gives back its indices, fractional ones included", () => {
    expect(hklOfLabel("1 0 2")).toEqual([1, 0, 2]);
    expect(hklOfLabel("-1 2 0.5")).toEqual([-1, 2, 0.5]);
  });

  it("the file is named after the data file", () => {
    expect(plotDataFileName("scan 12.xye")).toBe("scan_12_plot.json");
    expect(plotDataFileName("PG3_58810-4.gsa")).toBe("PG3_58810-4_plot.json");
    expect(plotDataFileName("")).toBe("pattern_plot.json");
  });
});
