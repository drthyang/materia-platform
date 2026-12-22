/**
 * Pull request 294 (task 029), review round 1: the bundles hold the fit's
 * points, and the programs that read them fit those points. GSAS-II is
 * checked through a port of its own code (GSAS-II on GitHub, read 2026-12-22):
 *  - `G2pwd_xye.py` `Reader`: a row with y ≤ 0 gets y 0 and weight 0, else
 *    1/esd²; a TOF file's rows are bin edges, the points at the centres;
 *  - `GSASIIstrMath.py`: the points fitted are x[searchsorted(x, low) :
 *    searchsorted(x, high) + 1];
 *  - `GSASIIpwd.py` `getBackground`, 'lin interpolate': the nodes evenly from
 *    the first to the last point so taken;
 *  - build_gpx.py's own lines, run as written: y and the weights set back to
 *    the file's.
 * FullProf's `.pcr`: Thmin and Thmax the written span, the fit range's tails
 * and each stretch left out between kept points excluded. Invented patterns.
 */
import { describe, expect, it } from "vitest";
import type { PowderPattern } from "@/core/diffraction/types";
import type { StructureModel } from "@/core/crystal/types";
import { NO_WEIGHT_ESD, XYE_NONPOSITIVE_NOTE } from "@/core/export/data";
import { fullprofBundle, gsas2Bundle, pcrRegions, powderSpan } from "@/core/export/bundle";
import { selectPoints } from "@/core/refinement/pointSelection";
import { exampleStructure } from "@/examples/mn3ga";

const structure: StructureModel = exampleStructure();
const searchsorted = (x: readonly number[], v: number): number => { let i = 0; while (i < x.length && x[i]! < v) i++; return i; };

/** G2pwd_xye.py's Reader, ported: leading comment lines skipped, y ≤ 0 → (0, weight 0), else 1/esd². */
function g2ReadXye(text: string, tof: boolean): { x: number[]; y: number[]; w: number[]; rows: number[][] } {
  const rows = text.split("\n").filter((l) => l.trim() !== "" && !/^['#!]/.test(l)).map((l) => l.trim().split(/\s+/).map(Number));
  const x: number[] = [], y: number[] = [], w: number[] = [];
  for (const [xi, f, e] of rows) { x.push(xi!); if (f! <= 0) { y.push(0); w.push(0); } else { y.push(f!); w.push(1 / e! ** 2); } }
  if (!tof) return { x, y, w, rows };
  // A TOF file's values are bin edges: the points at the centres, the last row only closing the last bin.
  return { x: x.slice(0, -1).map((e, i) => (e + x[i + 1]!) / 2), y: y.slice(0, -1), w: w.slice(0, -1), rows };
}
/** build_gpx.py's lines after add_powder_histogram, as they run: y and the weights from the file's rows. */
function g2BuildGpx(read: ReturnType<typeof g2ReadXye>): { y: number[]; w: number[] } {
  const n = read.x.length;
  return { y: read.rows.slice(0, n).map((r) => r[1]!), w: read.rows.slice(0, n).map((r) => 1 / r[2]! ** 2) };
}
const script = (entries: { name: string; data: string | Uint8Array }[]): string => entries.find((e) => e.name === "build_gpx.py")!.data as string;
const file = (entries: { name: string; data: string | Uint8Array }[], ending: string): string => entries.find((e) => e.name.endsWith(ending))!.data as string;
const limitsOf = (py: string): [number, number] | null => { const m = py.match(/'Limits': \[([^,]+), ([^\]]+)\]/); return m ? [Number(m[1]), Number(m[2])] : null; };
const coeffsOf = (py: string): number[] | null => { const m = py.match(/'coeffs': \[([^\]]+)\]/); return m ? m[1]!.split(",").map(Number) : null; };

/** Codex's pattern: x 10…30, y 100, a GSAS mask of −3 at x 14…18. */
const masked: PowderPattern = { id: "p", name: "p", xUnit: "twoTheta", radiation: { kind: "neutron", wavelength: 1.5 }, wavelength: 1.5, points: Array.from({ length: 21 }, (_, i) => ({ x: 10 + i, yObs: i >= 4 && i <= 8 ? -3 : 100 })) };

describe("pull request 294, review round 1", () => {
  it("1: GSAS-II's limits take exactly the kept points in the window (window [10, 16] around the masked 14…18: 10–13)", () => {
    const e = gsas2Bundle(structure, masked, { fitRange: { min: 10, max: 16 } });
    const read = g2ReadXye(file(e, ".xye"), false);
    const [lo, hi] = limitsOf(script(e))!;
    const { w } = g2BuildGpx(read);
    const [xB, xF] = [searchsorted(read.x, lo), searchsorted(read.x, hi) + 1];
    const weighted = read.x.slice(xB, xF).filter((_, i) => w[xB + i]! > 1e-10);
    expect(weighted).toEqual([10, 11, 12, 13]);
    // The no-weight rows of the mask stay on the grid.
    expect(read.rows.filter((r) => r[2] === NO_WEIGHT_ESD).map((r) => r[0])).toEqual([14, 15, 16, 17, 18]);
  });

  it("2: GSAS-II's background nodes span the points it takes: window [14, 25], B(x) = x, B(19) = 19", () => {
    const e = gsas2Bundle(structure, masked, { fitRange: { min: 14, max: 25 }, backgroundCurve: (x) => x });
    const read = g2ReadXye(file(e, ".xye"), false);
    const py = script(e);
    const [lo, hi] = limitsOf(py)!;
    const [xB, xF] = [searchsorted(read.x, lo), searchsorted(read.x, hi) + 1];
    const c = coeffsOf(py)!;
    const [xmin, xmax] = [read.x[xB]!, read.x[xF - 1]!];
    const nodes = c.map((_, i) => xmin + (i * (xmax - xmin)) / (c.length - 1));
    const at = (x: number): number => { let k = 0; while (k < nodes.length - 2 && x > nodes[k + 1]!) k++; return c[k]! + ((c[k + 1]! - c[k]!) * (x - nodes[k]!)) / (nodes[k + 1]! - nodes[k]!); };
    for (const x of [19, 20.5, 25]) expect(at(x), `B(${x})`).toBeCloseTo(x, 6);
  });

  it("3: GSAS-II's weights after build_gpx.py are MATERIA's 1/σ², zeros and negatives too (Poisson mean 1; background-subtracted)", () => {
    let a = 7;
    const rnd = (): number => { a = (a * 1103515245 + 12345) % 2147483648; return a / 2147483648; };
    const poisson = (m: number): number => { let k = 0, p = Math.exp(-m), s = p; const u = rnd(); while (u > s) { k++; p *= m / k; s += p; } return k; };
    const counts: PowderPattern = { id: "c", name: "c", xUnit: "twoTheta", radiation: { kind: "neutron", wavelength: 1.5 }, wavelength: 1.5, points: Array.from({ length: 400 }, (_, i) => ({ x: 10 + i * 0.05, yObs: poisson(1) })) };
    const subtracted: PowderPattern = { ...counts, id: "s", points: counts.points.map((p, i) => ({ x: p.x, yObs: Math.round((rnd() - 0.5) * 8 * 100) / 100 + (i % 50 === 0 ? 20 : 0), sigma: 2.5 })) };
    for (const pattern of [counts, subtracted]) {
      const e = gsas2Bundle(structure, pattern);
      const text = file(e, ".xye");
      expect(text.split("\n")[0]).toBe(XYE_NONPOSITIVE_NOTE);
      const read = g2ReadXye(text, false);
      const before = read.w.filter((v) => v > 0).length;
      const { y, w } = g2BuildGpx(read);
      const sel = selectPoints(pattern.points.map((p) => p.yObs), pattern.points);
      // Row i is the pattern's point from + i: kept at 1/σ², left out (between kept ones) at 10⁻²⁰.
      const from = sel.excluded.indexOf(false);
      expect(y).toEqual(pattern.points.slice(from, from + y.length).map((p) => p.yObs));
      w.forEach((v, i) => {
        const j = from + i;
        if (sel.excluded[j]) expect(v, `${pattern.id} ${j}`).toBeCloseTo(1e-20, 30);
        else expect(v / (1 / sel.sigma[j]! ** 2), `${pattern.id} ${j}`).toBeCloseTo(1, 12);
      });
      // GSAS-II alone fitted fewer.
      expect(before).toBeLessThan(sel.excluded.filter((e) => !e).length);
    }
  });

  it("3: in time of flight too: the centres' weights after build_gpx.py, the left-out rows at 10⁻²⁰", () => {
    const y = [...Array.from({ length: 100 }, (_, i) => (i % 3 === 0 ? 0 : 1 + (i % 4))), ...Array(30).fill(0)];
    const pattern: PowderPattern = { id: "t", name: "t", xUnit: "tof", radiation: { kind: "neutron-tof" }, points: y.map((v, i) => ({ x: 3000 * 1.001 ** i, yObs: v })) };
    const read = g2ReadXye(file(gsas2Bundle(structure, pattern), ".xye"), true);
    const { w } = g2BuildGpx(read);
    const sel = selectPoints(y, pattern.points);
    const last = sel.excluded.lastIndexOf(false);
    expect(w).toHaveLength(last + 1);
    w.forEach((v, i) => expect(v, String(i)).toBeCloseTo(sel.excluded[i] ? 1e-20 : 1 / sel.sigma[i]! ** 2, 12));
  });

  it("5: the .pcr's Thmin and Thmax are the written span, and it excludes the window's tails and each stretch left out", () => {
    const pattern: PowderPattern = { ...masked, points: [...Array(6).fill(-3), ...masked.points.map((p) => p.yObs), ...Array(6).fill(-3)].map((v, i) => ({ x: 4 + i, yObs: v })) };
    const span = powderSpan(pattern, { min: 12, max: 26 });
    expect([span.xMin, span.xMax]).toEqual([10, 30]);
    const pcr = file(fullprofBundle(structure, pattern, { fitRange: { min: 12, max: 26 } }), ".pcr");
    const thLine = pcr.split("\n")[pcr.split("\n").findIndex((l) => l.startsWith("!NCY")) + 1]!.trim().split(/\s+/);
    expect([Number(thLine[6]), Number(thLine[8])]).toEqual([10, 30]);
    const ex = pcr.split("\n");
    const at = ex.findIndex((l) => l.startsWith("! Excluded regions"));
    const regions = ex.slice(at + 1, at + 4).map((l) => l.trim().split(/\s+/).map(Number));
    // Each tail's edge halfway between the last point left out and the first kept (fix round 2, item 4): 11.5 and 26.5, not 12 and 26.
    // In order since the small round after round 2.
    expect(regions).toEqual([[9, 11.5], [13.5, 18.5], [26.5, 31]]);
    // FullProf's file: the rows from 10 to 30, the mask's at no weight.
    const dat = file(fullprofBundle(structure, pattern, { fitRange: { min: 12, max: 26 } }), ".dat");
    expect(dat).toContain("# Points: 21");
    expect(dat.split("\n").filter((l) => /^\S/.test(l) && !/^[#X]/.test(l)).filter((l) => Number(l.split(/\s+/)[2]) === NO_WEIGHT_ESD)).toHaveLength(5);
  });
});

const excludedOf = (py: string): [number, number][] => { const m = py.match(/hist\.Excluded\((\[.*\])\)/); return m ? (JSON.parse(m[1]!) as [number, number][]) : []; };
/** GSAS-II's points: searchsorted between the limits (GSASIIstrMath.py), less those inside an excluded region (GSASIIstrIO.py, numpy's masked_inside: lo ≤ x ≤ hi). */
function g2Fitted(read: ReturnType<typeof g2ReadXye>, py: string): number[] {
  const [lo, hi] = limitsOf(py)!;
  const [xB, xF] = [searchsorted(read.x, lo), searchsorted(read.x, hi) + 1];
  const excl = excludedOf(py);
  return read.x.slice(xB, xF).filter((x) => !excl.some(([a, b]) => x >= a && x <= b));
}

describe("pull request 294, fix round 2", () => {
  it("1: limits for every powder pattern: without a window GSAS-II takes every written point (TOF 1000–6000 µs; its default starts at d = 0.4 Å, 4000 µs at difC 10000)", () => {
    const tof: PowderPattern = { id: "t", name: "t", xUnit: "tof", radiation: { kind: "neutron-tof" }, points: Array.from({ length: 51 }, (_, i) => ({ x: 1000 + 100 * i, yObs: 50 + (i % 7) })) };
    const e = gsas2Bundle(structure, tof);
    const py = script(e);
    expect(limitsOf(py)).not.toBeNull();
    const read = g2ReadXye(file(e, ".xye"), true);
    expect(g2Fitted(read, py)).toHaveLength(51);
    // Constant wavelength, no window: every point too.
    const cw = gsas2Bundle(structure, { ...masked, points: masked.points.map((p) => ({ ...p, yObs: 100 })) });
    expect(g2Fitted(g2ReadXye(file(cw, ".xye"), false), script(cw))).toEqual(masked.points.map((p) => p.x));
  });

  it("2: limits at full precision: points 2·10⁻⁹ apart, a limit within 10⁻⁹ of each; GSAS-II takes exactly the window's points", () => {
    const x = Array.from({ length: 11 }, (_, i) => 10.1234567891 + 2e-9 * i);
    const fine: PowderPattern = { ...masked, points: x.map((v) => ({ x: v, yObs: 100 })) };
    const e = gsas2Bundle(structure, fine, { fitRange: { min: x[2]!, max: x[8]! } });
    const py = script(e);
    const [lo, hi] = limitsOf(py)!;
    expect(Math.abs(lo - x[2]!)).toBeLessThan(1.01e-9);
    expect(Math.abs(hi - x[8]!)).toBeLessThan(1.01e-9);
    expect(g2Fitted(g2ReadXye(file(e, ".xye"), false), py)).toEqual(x.slice(2, 9));
    // Codex's case: x = 10.1234567891 + 0.1 i, the window from the first point: all 11.
    const coarse: PowderPattern = { ...masked, points: Array.from({ length: 11 }, (_, i) => ({ x: 10.1234567891 + 0.1 * i, yObs: 100 })) };
    const c = gsas2Bundle(structure, coarse, { fitRange: { min: 10.1234567891, max: 11.2 } });
    expect(g2Fitted(g2ReadXye(file(c, ".xye"), false), script(c))).toHaveLength(11);
  });

  it("3: each stretch left out between kept points is a GSAS-II excluded region: GSAS-II fits and counts MATERIA's points", () => {
    for (const fitRange of [undefined, { min: 12, max: 26 }]) {
      const pattern: PowderPattern = { ...masked, points: [...masked.points.map((p) => p.yObs), ...Array(10).fill(100)].map((v, i) => ({ x: 10 + i, yObs: v })) };
      const e = gsas2Bundle(structure, pattern, fitRange ? { fitRange } : {});
      const py = script(e);
      expect(excludedOf(py)).toEqual([[13.5, 18.5]]);
      const sel = selectPoints(pattern.points.map((p) => p.yObs), pattern.points);
      const fitted = pattern.points.filter((p, i) => !sel.excluded[i] && (!fitRange || (p.x >= fitRange.min && p.x <= fitRange.max))).map((p) => p.x);
      // Nobs: GSAS-II's points are MATERIA's, the masked 14…18 neither fitted nor counted.
      expect(g2Fitted(g2ReadXye(file(e, ".xye"), false), py), String(fitRange)).toEqual(fitted);
    }
    // In time of flight: a dead stretch of zeros between counts.
    const y = [...Array(40).fill(5), ...Array(12).fill(0), ...Array(40).fill(5)];
    const tof: PowderPattern = { id: "t", name: "t", xUnit: "tof", radiation: { kind: "neutron-tof" }, points: y.map((v, i) => ({ x: 3000 * 1.001 ** i, yObs: v })) };
    const sel = selectPoints(y, tof.points);
    const e = gsas2Bundle(structure, tof);
    const fitted = g2Fitted(g2ReadXye(file(e, ".xye"), true), script(e));
    expect(fitted).toHaveLength(sel.excluded.filter((v) => !v).length);
  });

  it("4: every excluded region's edge lies halfway between two written points, in the .pcr and in build_gpx.py", () => {
    const pattern: PowderPattern = { ...masked, points: [...Array(6).fill(-3), ...masked.points.map((p) => p.yObs), ...Array(6).fill(-3)].map((v, i) => ({ x: 4 + i, yObs: v })) };
    const xs = pattern.points.map((p) => p.x);
    const halfway = (v: number): boolean => xs.some((a, i) => i > 0 && Math.abs(v - (xs[i - 1]! + a) / 2) < 1e-12);
    const pcr = file(fullprofBundle(structure, pattern, { fitRange: { min: 12, max: 26 } }), ".pcr").split("\n");
    const at = pcr.findIndex((l) => l.startsWith("! Excluded regions"));
    const regions = pcr.slice(at + 1, at + 4).map((l) => l.trim().split(/\s+/).map(Number));
    // The outer ends lie beyond the data (FullProf's margin); every edge facing data is halfway.
    for (const [a, b] of regions) for (const v of [a!, b!]) if (v > 10 && v < 30) expect(halfway(v), `${a}–${b}`).toBe(true);
    const py = script(gsas2Bundle(structure, pattern, { fitRange: { min: 12, max: 26 } }));
    for (const v of [...limitsOf(py)!, ...excludedOf(py).flat()]) expect(halfway(v), String(v)).toBe(true);
  });
});

/** FullProf's rule on the serialized .pcr: the points within [Thmin, Thmax] and outside every excluded region (inclusive edges), from the .dat's own abscissae. */
function fpFitted(entries: { name: string; data: string | Uint8Array }[]): number[] {
  const pcr = file(entries, ".pcr").split("\n");
  const th = pcr[pcr.findIndex((l) => l.startsWith("!NCY")) + 1]!.trim().split(/\s+/);
  const [tmin, tmax] = [Number(th[6]), Number(th[8])];
  const at = pcr.findIndex((l) => l.startsWith("! Excluded regions"));
  const regions: [number, number][] = [];
  if (at >= 0) for (let i = at + 1; i < pcr.length && /^\s+[-\d.e+]+\s+[-\d.e+]+\s*$/.test(pcr[i]!); i++) regions.push(pcr[i]!.trim().split(/\s+/).map(Number) as [number, number]);
  const dat = file(entries, ".dat").split("\n").filter((l) => /^\s*[-\d]/.test(l)).map((l) => l.trim().split(/\s+/).map(Number));
  return dat.filter((r) => r.length >= 3 && r[0]! >= tmin && r[0]! <= tmax && r[2] !== NO_WEIGHT_ESD && !regions.some(([a, b]) => r[0]! >= a && r[0]! <= b)).map((r) => r[0]!);
}

describe("pull request 294, after round 2", () => {
  it("1: the .pcr's edges and limits in full: on fine grids FullProf fits exactly the window's points (steps 4e-5, 2e-6, 2e-9)", () => {
    for (const step of [4e-5, 2e-6, 2e-9]) {
      const x = Array.from({ length: 11 }, (_, i) => 10 + step * i);
      const fine: PowderPattern = { ...masked, points: x.map((v) => ({ x: v, yObs: 100 })) };
      const e = fullprofBundle(structure, fine, { fitRange: { min: x[2]!, max: x[8]! } });
      expect(fpFitted(e), String(step)).toEqual(x.slice(2, 9));
    }
  });

  it("3: a window that holds no fitted point is refused, with the reason", () => {
    const grid: PowderPattern = { ...masked, points: Array.from({ length: 300 }, (_, i) => ({ x: 10 + 0.05 * i, yObs: 100 })) };
    for (const make of [fullprofBundle, gsas2Bundle]) {
      expect(() => make(structure, grid, { fitRange: { min: 13.01, max: 13.04 } })).toThrow("no point the fit keeps lies in the fit window 13.01–13.04: there is nothing to fit, so the bundle is not written");
    }
  });

  it("4: the .pcr's regions in order, a gap inside a tail dropped", () => {
    const pattern: PowderPattern = { ...masked, points: [...masked.points.map((p) => p.yObs), ...Array(10).fill(100)].map((v, i) => ({ x: 10 + i, yObs: v })) };
    const pcr = file(fullprofBundle(structure, pattern, { fitRange: { min: 20, max: 26 } }), ".pcr").split("\n");
    const at = pcr.findIndex((l) => l.startsWith("! Excluded regions"));
    const regions: number[][] = [];
    for (let i = at + 1; i < pcr.length && /^\s+[-\d.e+]+\s+[-\d.e+]+\s*$/.test(pcr[i]!); i++) regions.push(pcr[i]!.trim().split(/\s+/).map(Number));
    // The mask 14…18 lies inside the low tail: no region of its own.
    expect(regions).toEqual([[9, 19.5], [26.5, 41]]);
  });
});

describe("pull request 294, re-check of the small round", () => {
  it("1, 4: an all-masked pattern is refused; a window's refusal prints the window as given, with its bundle", () => {
    const masked5: PowderPattern = { ...masked, points: Array.from({ length: 5 }, (_, i) => ({ x: 10 + i, yObs: -3 })) };
    expect(() => fullprofBundle(structure, masked5)).toThrow("FullProf bundle: no point the fit keeps lies in the pattern");
    expect(() => gsas2Bundle(structure, masked5)).toThrow("GSAS-II bundle: no point the fit keeps lies in the pattern");
    const grid: PowderPattern = { ...masked, points: Array.from({ length: 50 }, (_, i) => ({ x: 10 + 0.05 * i, yObs: 100 })) };
    expect(() => gsas2Bundle(structure, grid, { fitRange: { min: 50, max: 60 } })).toThrow("GSAS-II bundle: no point the fit keeps lies in the fit window 50–60: there is nothing to fit");
    expect(() => fullprofBundle(structure, grid, { fitRange: { min: 50 } })).toThrow("FullProf bundle: no point the fit keeps lies in the fit window 50–(the data's end)");
  });

  it("3: overlapping or adjacent .pcr regions are merged: a window's edge inside a gap", () => {
    expect(pcrRegions([[9, 11.175]], [[10.975, 11.475]])).toEqual([[9, 11.475]]);
    expect(pcrRegions([[9, 11]], [[11, 12], [13, 14]])).toEqual([[9, 12], [13, 14]]);
  });
});
