/**
 * Task 029: the powder data files the bundles write (`.xye` for GSAS-II, the
 * FullProf XYDATA) hold the points MATERIA fits, each with the σ the fit
 * weighs it by: a GSAS mask (a repeated −3), zeros judged padding, and zeros of
 * data that are not raw counts are left out (refinement/pointSelection.ts).
 * Before, every point was written, and FullProf or GSAS-II fitted the mask and
 * the padding. A time-of-flight `.xye` is bin edges: a point left out at an end
 * is dropped, one between kept points keeps its row with no weight, so the
 * bins after it do not move. Invented patterns.
 */
import { describe, expect, it } from "vitest";
import type { PowderPattern } from "@/core/diffraction/types";
import { NO_WEIGHT_ESD, powderDataFullProf, powderDataXye } from "@/core/export/data";
import { selectPoints } from "@/core/refinement/pointSelection";
import { parsePowderData } from "@/parsers/powderData";

const rows = (text: string): number[][] => text.trim().split("\n").filter((l) => !/^[A-Za-z#]/.test(l)).map((l) => l.trim().split(/\s+/).map(Number));
/** Raw counts on a background of 100 with one peak, at a seeded noise. */
function counts(n: number, seed = 3): number[] {
  let a = seed;
  const rnd = (): number => { a = (a * 1103515245 + 12345) % 2147483648; return a / 2147483648; };
  return Array.from({ length: n }, (_, i) => Math.round(100 + 400 * Math.exp(-(((i - n / 2) / 8) ** 2)) + 10 * (rnd() - 0.5)));
}

describe("task 029: the data files hold the points MATERIA fits", () => {
  it("constant wavelength, a GSAS mask at both ends (−3 × 30): the mask is not written, the rest is, with the fit's σ", () => {
    const y = [...Array(30).fill(-3), ...counts(200), ...Array(30).fill(-3)];
    const pattern: PowderPattern = { id: "p", name: "p", xUnit: "twoTheta", radiation: { kind: "neutron", wavelength: 1.5 }, points: y.map((v, i) => ({ x: 10 + i * 0.05, yObs: v })) };
    const sel = selectPoints(y, pattern.points);
    expect(sel.excluded.filter(Boolean)).toHaveLength(60);
    for (const text of [powderDataXye(pattern), powderDataFullProf(pattern)]) {
      const r = rows(text);
      expect(r).toHaveLength(200);
      expect(r.some((q) => q[1] === -3)).toBe(false);
      r.forEach((q, i) => { expect(q[0]).toBeCloseTo(10 + (30 + i) * 0.05, 9); expect(q[2]).toBe(Math.sqrt(q[1]!)); });
    }
    expect(powderDataFullProf(pattern)).toContain("# Points: 200");
  });

  it("a value below one count without an error is written with the σ the fit gives it, √y (it was 1)", () => {
    const y = [...counts(100), 0.25];
    const pattern: PowderPattern = { id: "p", name: "p", xUnit: "twoTheta", radiation: { kind: "neutron", wavelength: 1.5 }, points: y.map((v, i) => ({ x: 10 + i * 0.05, yObs: v })) };
    const last = rows(powderDataXye(pattern)).at(-1)!;
    expect(last[1]).toBe(0.25);
    expect(last[2]).toBe(0.5);
  });

  it("time of flight: padding zeros at the end are dropped, a dead stretch between kept points keeps its rows with no weight, and every kept point reads back at its abscissa", () => {
    const body = counts(300);
    // 60 zeros of padding at the end; a dead stretch of 40 zeros inside (between two runs of 100-count background).
    const y = [...body.slice(0, 150), ...Array(40).fill(0), ...body.slice(150), ...Array(60).fill(0)];
    const xs = y.map((_, i) => 3000 * 1.0005 ** i);
    const pattern: PowderPattern = { id: "t", name: "t", xUnit: "tof", radiation: { kind: "neutron-tof" }, points: y.map((v, i) => ({ x: xs[i]!, yObs: v, sigma: Math.sqrt(Math.max(v, 1)) })) };
    const sel = selectPoints(y, pattern.points);
    const kept = sel.excluded.map((e) => !e);
    expect(kept.slice(150, 190).every((k) => !k)).toBe(true);
    expect(kept.slice(-60).every((k) => !k)).toBe(true);
    const text = powderDataXye(pattern);
    const r = rows(text);
    // Points 0 … 339 (the last kept), and one closing row.
    expect(r).toHaveLength(340 + 1);
    expect(r.slice(150, 190).every((q) => q[2] === NO_WEIGHT_ESD)).toBe(true);
    const back = parsePowderData(text, { id: "r", name: "r.xye", xUnit: "tof", radiation: { kind: "neutron-tof" } });
    expect(back.points).toHaveLength(340);
    back.points.forEach((p, i) => { expect(Math.abs(p.x - xs[i]!) / xs[i]!).toBeLessThan(1e-12); expect(p.yObs).toBe(y[i]); });
    // The no-weight rows read back as points left out: none of them weighs anything in GSAS-II (1/σ² = 10⁻²⁰).
    expect(back.points.slice(150, 190).every((p) => p.sigma === NO_WEIGHT_ESD)).toBe(true);
  });
});
