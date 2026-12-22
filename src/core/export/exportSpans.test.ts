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
import { fullprofBundle, gsas2Bundle, powderSpan } from "@/core/export/bundle";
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
    expect(regions).toEqual([[9, 12], [26, 31], [13.5, 18.5]]);
    // FullProf's file: the rows from 10 to 30, the mask's at no weight.
    const dat = file(fullprofBundle(structure, pattern, { fitRange: { min: 12, max: 26 } }), ".dat");
    expect(dat).toContain("# Points: 21");
    expect(dat.split("\n").filter((l) => /^\S/.test(l) && !/^[#X]/.test(l)).filter((l) => Number(l.split(/\s+/)[2]) === NO_WEIGHT_ESD)).toHaveLength(5);
  });
});
