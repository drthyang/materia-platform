/**
 * Time-of-flight files read as GSAS-II reads them (parsers/tofBins.ts), checked
 * against GSAS-II itself: gsas2TofReading.json holds the x, y and weight arrays
 * GSAS-II v5.11.0 has after importing two synthetic files (written by
 * scripts/tof-reading/gsas2_reading.py). MATERIA reads the same text and must
 * find every point GSAS-II weights, at GSAS-II's abscissa, with its intensity
 * and esd 1/√w.
 */
import { describe, expect, it } from "vitest";
import reference from "@/parsers/gsas2TofReading.json";
import { parseGsasHistogramPattern } from "@/parsers/gsasHistogram";
import { parsePowderData } from "@/parsers/powderData";
import { tofBinsFromEdges, tofEdgesForCentres } from "@/parsers/tofBins";
import type { PowderPoint } from "@/core/diffraction/types";

interface Case { readonly x: number[]; readonly y: number[]; readonly w: number[] }
const cases = reference.cases as Record<string, Case>;
const rel = (a: number, b: number): number => Math.abs(a - b) / Math.max(Math.abs(b), 1e-300);

/** GSAS-II's weighted points (w > 0), as MATERIA's points. */
function weighted(c: Case): PowderPoint[] {
  return c.x.flatMap((x, i) => (c.w[i]! > 0 ? [{ x, yObs: c.y[i]!, sigma: 1 / Math.sqrt(c.w[i]!) }] : []));
}

function expectSamePoints(got: readonly PowderPoint[], want: readonly PowderPoint[]): void {
  expect(got.length).toBe(want.length);
  got.forEach((p, i) => {
    expect(rel(p.x, want[i]!.x)).toBeLessThan(1e-13);
    expect(rel(p.yObs, want[i]!.yObs)).toBeLessThan(1e-12);
    expect(rel(p.sigma!, want[i]!.sigma!)).toBeLessThan(1e-12);
  });
}

describe("GSAS-format TOF file: MATERIA reads what GSAS-II reads", () => {
  const read = (bank: number) => parseGsasHistogramPattern(reference.files.gsa, "g", "synthetic.gsa", { bank }).points;

  it("FXYE bank: bin centres, the last row dropped, Y and esd ÷ the bin's own width (no header line needed), unweighted rows out", () => {
    const c = cases.gsa_bank1!;
    expect(c.x.length).toBe(13); // 14 rows in the file
    expect(c.w.filter((w) => w === 0).length).toBe(2); // a zero count and a zero esd
    expectSamePoints(read(1), weighted(c));
  });

  it("FXY bank: esd √Y ÷ width, and the records stop at the first '#' line, as GSAS-II's do", () => {
    const c = cases.gsa_bank2!;
    expect(c.x.length).toBe(5); // 6 rows before the comment, 3 after it that GSAS-II does not read
    expectSamePoints(read(2), weighted(c));
  });

  it("the reading before (asWritten) is unchanged: the file's own abscissae, no division without the header line", () => {
    const old = parseGsasHistogramPattern(reference.files.gsa, "g", "synthetic.gsa", { bank: 1, tofAbscissae: "asWritten" }).points;
    expect(old.length).toBe(12); // 14 rows, 2 without counts or esd
    const firstRow = reference.files.gsa.split("\n").find((l) => /^\s+5000\./.test(l))!.trim().split(/\s+/).map(Number);
    expect(old[0]).toEqual({ x: firstRow[0], yObs: firstRow[1], sigma: firstRow[2] });
  });
});

describe("GSAS-format TOF file whose rows mostly have no weight (background-subtracted)", () => {
  it("drops every unweighted row, as GSAS-II gives them none", () => {
    const rows = Array.from({ length: 30 }, (_, i) => `${5000 * 1.001 ** i} ${i % 3 === 0 ? 4 : -2} 1`);
    const text = ["t", "BANK 1 30 30 SLOG 5000 6000 0.001 0 FXYE", ...rows].join("\n");
    const pts = parseGsasHistogramPattern(text, "g", "g").points;
    expect(pts).toHaveLength(10); // rows 0, 3, …, 27 have Y > 0; row 29 only closes the last bin
    expect(pts.every((p) => p.yObs > 0)).toBe(true);
  });
});

describe("TOF xye file: MATERIA's abscissae are GSAS-II's", () => {
  it("bin centres and the last row dropped; Y not divided", () => {
    const c = cases.xye!;
    const got = parsePowderData(reference.files.xye, { id: "x", name: "synthetic.xye", xUnit: "tof", radiation: { kind: "neutron-tof" } }).points;
    expect(got.length).toBe(c.x.length);
    got.forEach((p, i) => {
      expect(rel(p.x, c.x[i]!)).toBeLessThan(1e-13);
      expect(p.yObs).toBe(c.y[i]!);
      // GSAS-II gives a row with Y ≤ 0 no weight; MATERIA's xye reader keeps it with its esd (not part of this reading).
      if (c.w[i]! > 0) expect(rel(p.sigma!, 1 / Math.sqrt(c.w[i]!))).toBeLessThan(1e-12);
    });
  });
});

describe("tofEdgesForCentres: edges GSAS-II's reading turns back into the centres", () => {
  it("is the inverse of tofBinsFromEdges on evenly and geometrically spaced points", () => {
    for (const centres of [
      Array.from({ length: 50 }, (_, i) => 1000 + 2.5 * i),
      Array.from({ length: 3000 }, (_, i) => 1137.28 * Math.pow(1.0009381, i + 0.5)),
    ]) {
      const edges = tofEdgesForCentres(centres);
      expect(edges.length).toBe(centres.length + 1);
      for (let i = 1; i < edges.length; i++) expect(edges[i]!).toBeGreaterThan(edges[i - 1]!);
      const { centre } = tofBinsFromEdges(edges);
      centre.forEach((c, i) => expect(rel(c, centres[i]!)).toBeLessThan(1e-13));
    }
  });

  it("one point: edges one unit apart about it", () => {
    expect(tofEdgesForCentres([500])).toEqual([499.5, 500.5]);
    expect(tofEdgesForCentres([])).toEqual([]);
  });
});
