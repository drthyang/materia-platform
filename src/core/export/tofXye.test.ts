/**
 * A time-of-flight pattern written to .xye (export/data.ts `powderDataXye`) comes
 * back with the same abscissae in GSAS-II and in MATERIA: both read every TOF
 * value as a bin edge and put the point at the bin's centre (parsers/tofBins.ts;
 * MATERIA's xye reading is GSAS-II's, checked against GSAS-II itself in
 * parsers/tofReading.test.ts). The file has one row more than the pattern has
 * points; the last row only closes the last bin.
 */
import { describe, expect, it } from "vitest";
import { powderDataXye } from "@/core/export/data";
import { parsePowderData } from "@/parsers/powderData";
import { gata4se8NomadExample } from "@/examples/gata4se8Nomad";
import type { PowderPattern } from "@/core/diffraction/types";

const readBack = (text: string): PowderPattern => parsePowderData(text, { id: "r", name: "r.xye", xUnit: "tof", radiation: { kind: "neutron-tof" } });
const rel = (a: number, b: number): number => Math.abs(a - b) / Math.abs(b);

describe("TOF .xye export: the abscissae survive GSAS-II's reading", () => {
  it("the NOMAD example's bank 4: every point back at its abscissa, with its intensity and esd", () => {
    const pattern = gata4se8NomadExample().pattern;
    const text = powderDataXye(pattern);
    expect(text.trim().split("\n")).toHaveLength(pattern.points.length + 1);
    const back = readBack(text);
    expect(back.points).toHaveLength(pattern.points.length);
    let worst = 0;
    back.points.forEach((p, i) => {
      const q = pattern.points[i]!;
      worst = Math.max(worst, rel(p.x, q.x));
      expect(p.yObs).toBe(q.yObs);
      expect(p.sigma).toBe(q.sigma);
    });
    expect(worst).toBeLessThan(1e-13);
  });

  it("without the closing row the points would move half a bin (what the export did before)", () => {
    const pattern = gata4se8NomadExample().pattern;
    const asBefore = pattern.points.map((p) => `${p.x} ${p.yObs} ${p.sigma}`).join("\n") + "\n";
    const back = readBack(asBefore);
    const shift = back.points[1000]!.x - pattern.points[1000]!.x;
    const halfBin = (pattern.points[1001]!.x - pattern.points[1000]!.x) / 2;
    expect(shift / halfBin).toBeCloseTo(1, 3);
  });

  it("constant-wavelength data are written as they are, one row per point", () => {
    const cw: PowderPattern = { id: "c", name: "c", xUnit: "twoTheta", radiation: { kind: "xray", wavelength: 1.54 }, points: [{ x: 10, yObs: 5, sigma: 1 }, { x: 10.02, yObs: 6, sigma: 1.1 }] };
    expect(powderDataXye(cw)).toBe("10 5 1\n10.02 6 1.1\n");
  });
});
