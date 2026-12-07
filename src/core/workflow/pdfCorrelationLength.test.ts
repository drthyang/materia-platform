import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { boxcarWindows } from "@/core/workflow/pdfBoxcar";
import { correlationLengthEstimate, diffBoxes, expDecayAt, fitExpDecay, type ResidualCurve } from "@/core/workflow/pdfCorrelationLength";

/** A residual curve on a uniform grid whose |G_obs − G_calc| is `diff(r)`, on a model that is not zero. */
function curveWith(diff: (r: number) => number, rMin: number, rMax: number, dr = 0.01): ResidualCurve {
  const n = Math.round((rMax - rMin) / dr) + 1;
  const x = Array.from({ length: n }, (_, i) => +(rMin + i * dr).toFixed(6));
  const yCalc = x.map((r) => 2 + Math.sin(3 * r));
  // Alternate the sign: the method integrates |ΔG|, whichever side the misfit is on.
  return { x, yCalc, yObs: x.map((r, i) => yCalc[i]! + (i % 2 ? 1 : -1) * diff(r)) };
}

describe("fitExpDecay", () => {
  it("recovers a, ξ and the floor exactly from an exact decay", () => {
    const x = Array.from({ length: 20 }, (_, i) => 4 + 2 * i);
    const y = x.map((r) => 80 * Math.exp(-r / 12) + 5);
    const res = fitExpDecay(x, y);
    expect(res.fit).not.toBeNull();
    expect(res.fit!.xi).toBeCloseTo(12, 6);
    expect(res.fit!.amplitude).toBeCloseTo(80, 4);
    expect(res.fit!.floor).toBeCloseTo(5, 6);
    expect(res.fit!.rss).toBeLessThan(1e-12);
  });

  it("matches scipy's curve_fit on a noisy decay: the values and the esds", () => {
    // y = 90·exp(−r/22) + 12 + N(0, 4), numpy default_rng(7), rounded to 3 decimals.
    // scipy 1.13.1 curve_fit (as the JACS script calls it): a 92.71110, ξ 22.43660, bk 9.33384;
    // esd 3.15914, 1.59506, 1.31768; residual sum of squares 372.96935.
    const y = [
      83.708, 77.196, 68.03, 59.428, 55.694, 48.657, 48.501, 49.726, 38.92, 35.304, 36.975, 33.971, 30.758, 24.645,
      26.492, 27.821, 18.262, 20.558, 13.668, 15.119, 12.021, 17.654, 12.816, 18.339, 17.316, 15.438, 5.669, 13.18,
      14.782, 15.11, 8.251, 12.206, 9.975, 10.451, 17.749, 10.113, 13.069,
    ];
    const x = y.map((_, i) => 5 + 2.5 * i);
    const f = fitExpDecay(x, y).fit!;
    expect(f.xi).toBeCloseTo(22.43661, 4);
    expect(f.amplitude).toBeCloseTo(92.7111, 3);
    expect(f.floor).toBeCloseTo(9.33384, 4);
    expect(f.esd.xi).toBeCloseTo(1.59506, 4);
    expect(f.esd.amplitude).toBeCloseTo(3.15914, 4);
    expect(f.esd.floor).toBeCloseTo(1.31768, 4);
    expect(f.rss).toBeCloseTo(372.96935, 3);
    expect(f.dof).toBe(34);
  });

  it("refuses a misfit that is level or grows with r", () => {
    const x = Array.from({ length: 10 }, (_, i) => 5 + i);
    expect(fitExpDecay(x, x.map(() => 3)).edge).toBe("flat");
    expect(fitExpDecay(x, x.map((r) => 2 + 0.5 * r)).edge).toBe("flat");
  });

  it("refuses fewer than four boxes", () => {
    expect(fitExpDecay([5, 7.5, 10], [9, 5, 3]).edge).toBe("few");
  });
});

describe("diffBoxes", () => {
  it("integrates |ΔG| over each window, Σ|ΔG|·Δr, centred on the mean r of its points", () => {
    const curve = curveWith(() => 0.2, 2, 12);
    const boxes = diffBoxes(curve, boxcarWindows({ range: { min: 2, max: 12 }, width: 5, step: 2.5 }));
    expect(boxes.map((b) => b.points)).toEqual([501, 501, 501]);
    // 501 points × 0.2 × 0.01 Å.
    for (const b of boxes) expect(b.integral).toBeCloseTo(1.002, 9);
    expect(boxes.map((b) => b.center)).toEqual([4.5, 7, 9.5].map((c) => expect.closeTo(c, 9)));
  });
});

describe("correlationLengthEstimate", () => {
  it("reads ξ of an exponentially decaying misfit exactly: a box only rescales an exponential", () => {
    // ∫ over [c − w/2, c + w/2] of e^(−r/ξ) is e^(−c/ξ)·2ξ·sinh(w/2ξ): the same ξ in the box centre.
    const curve = curveWith((r) => 0.3 * Math.exp(-r / 20) + 0.02, 2, 100);
    const est = correlationLengthEstimate(curve, { range: { min: 2.4, max: 100 }, width: 5, step: 2.5 });
    expect(est.issue).toBeNull();
    expect(est.boxes).toHaveLength(38);
    expect(est.fit!.xi).toBeCloseTo(20, 4);
    // The floor: 0.02 Å⁻² over 501 points of 0.01 Å.
    expect(est.fit!.floor).toBeCloseTo(0.02 * 501 * 0.01, 5);
    expect(expDecayAt(est.fit!, est.boxes[0]!.center)).toBeCloseTo(est.boxes[0]!.integral, 6);
  });

  it("refuses boxes where no G(r) was calculated: outside the fit window", () => {
    const curve = curveWith((r) => 0.3 * Math.exp(-r / 20) + 0.02, 2, 60);
    const windowed = { ...curve, yCalc: Array.from(curve.yCalc, (g, i) => (curve.x[i]! <= 40 ? g : 0)) };
    expect(correlationLengthEstimate(windowed, { range: { min: 2, max: 40 }, width: 5, step: 2.5 }).issue).toBeNull();
    expect(correlationLengthEstimate(windowed, { range: { min: 2, max: 60 }, width: 5, step: 2.5 }).issue).toMatch(/6 boxes have no calculated G\(r\) — the range runs outside the fit window/);
  });

  it("says why it reads no ξ: a flat misfit, a short plan, boxes past the data", () => {
    const flat = curveWith(() => 0.1, 2, 50);
    expect(correlationLengthEstimate(flat, { range: { min: 2, max: 50 }, width: 5, step: 2.5 }).issue).toMatch(/does not fall with r/);
    expect(correlationLengthEstimate(flat, { range: { min: 2, max: 14 }, width: 5, step: 3 }).issue).toMatch(/at least 4 boxes.*gives 3/);
    expect(correlationLengthEstimate(flat, { range: { min: 2, max: 70 }, width: 5, step: 2.5 }).issue).toMatch(/no data points/);
    expect(correlationLengthEstimate(flat, { range: { min: 2, max: 6 }, width: 5, step: 2.5 }).issue).toMatch(/does not fit inside/);
  });

  it("warns when ξ is long for the range, and when boxes overlap", () => {
    const long = curveWith((r) => 0.3 * Math.exp(-r / 15) + 0.02, 2, 30);
    const est = correlationLengthEstimate(long, { range: { min: 2, max: 30 }, width: 5, step: 2.5 });
    expect(est.fit!.xi).toBeCloseTo(15, 3);
    expect(est.warnings.join(" ")).toMatch(/more than a third/);
    expect(est.warnings.join(" ")).toMatch(/boxes overlap/);
    const apart = correlationLengthEstimate(curveWith((r) => 0.3 * Math.exp(-r / 12) + 0.02, 2, 80), { range: { min: 2, max: 80 }, width: 5, step: 5 });
    expect(apart.fit!.xi).toBeCloseTo(12, 4);
    expect(apart.warnings).toEqual([]);
    // ξ under two steps: the decay rests on the first boxes.
    const short = correlationLengthEstimate(curveWith((r) => 0.3 * Math.exp(-r / 8) + 0.02, 2, 80), { range: { min: 2, max: 80 }, width: 5, step: 5 });
    expect(short.warnings).toEqual([expect.stringMatching(/shorter than two 5 Å box steps/)]);
  });
});

/**
 * The published value: the owner's CoFeSn 100 K X-ray PDF (JACS), the P6/mmm fit
 * over 2.41–100 Å exported by PDFgui (r, Gtrunc, Gdiff, Gcalc), 5 Å boxes every
 * 2.5 Å — ξ_c = 26.27 Å (JACS SI, `corr_length.py`). The fit is the owner's and
 * is not in the repository: set MATERIA_XI_JACS_FIT to its path to run this.
 */
const JACS_FIT = process.env.MATERIA_XI_JACS_FIT;
describe.skipIf(!JACS_FIT || !existsSync(JACS_FIT))("correlation length: the published CoFeSn value", () => {
  it("reproduces ξ = 26.27 Å from the script's boxes, and stays close on MATERIA's plan", () => {
    const rows = readFileSync(JACS_FIT!, "utf8").split("\n").filter((l) => l.trim() && !l.startsWith("#")).map((l) => l.trim().split(/\s+/).map(Number));
    const curve: ResidualCurve = { x: rows.map((r) => r[0]!), yObs: rows.map((r) => r[1]!), yCalc: rows.map((r) => r.at(-1)!) };
    const rMin = curve.x[0]!;
    const rMax = curve.x[curve.x.length - 1]!;
    // The script's boxes: floor((rmax − rmin − 5)/2.5) of them, so one fewer than the plan that runs to the end.
    const count = Math.floor((rMax - rMin - 5) / 2.5);
    const scriptWindows = boxcarWindows({ range: { min: rMin, max: rMax }, width: 5, step: 2.5 }).slice(0, count);
    const boxes = diffBoxes(curve, scriptWindows);
    const f = fitExpDecay(boxes.map((b) => b.center), boxes.map((b) => b.integral)).fit!;
    expect(boxes).toHaveLength(37);
    expect(f.xi).toBeCloseTo(26.27, 2);
    const plan = correlationLengthEstimate(curve, { range: { min: rMin, max: rMax }, width: 5, step: 2.5 });
    expect(plan.boxes).toHaveLength(38);
    expect(Math.abs(plan.fit!.xi - 26.27)).toBeLessThan(plan.fit!.esd.xi);
  });
});
