import { describe, it, expect } from "vitest";
import { bundledSession } from "@/app/powderSession";
import { mn3gaPowgenExample } from "@/examples/mn3gaPowgen";
import { pageAgreement, powderPageCurves, weightedR, curvesGoodnessOfFit } from "@/app/powderPage";
import { offsetDominated } from "@/core/diagnostics/powderValidation";

/**
 * The header's R_wp′ (powderPage.ts pageAgreement): the misfit of the page's
 * wR over the intensity above the background on screen, over wR's points and
 * weights. The formulas are checked on an analytic case in
 * core/diagnostics/powderValidation.test.ts; here, that the page reads them
 * over the same points as its wR, on the demo and on the analytic case laid
 * on the demo's abscissae.
 */

const demo = mn3gaPowgenExample();
const session = bundledSession(demo);

describe("the page's agreement set", () => {
  it("has the page's wR and GoF as its R_wp and GoF, on the demo's converged fit", () => {
    const curves = powderPageCurves(session, demo.fitRange).curves;
    const a = pageAgreement(session, curves, demo.fitRange);
    expect(a.n).toBe(3125);
    expect(a.rwp).toBeCloseTo(weightedR(session, curves, demo.fitRange), 14);
    expect(a.gof).toBeCloseTo(curvesGoodnessOfFit(session, curves, demo.fitRange), 12);
    // The demo's own figures: wR 3.88 %, GoF 2.96, and 18.5 % with its background subtracted.
    expect((100 * a.rwp).toFixed(2)).toBe("3.88");
    expect((100 * a.rwpBkg!).toFixed(1)).toBe("18.5");
    expect(a.rwpBkg! / a.rexpBkg!).toBeCloseTo(a.gof, 10);
    // An ordinary pattern: its background does not carry the denominator.
    expect(offsetDominated(a)).toBe(false);
  });

  it("without a background curve gives wR alone", () => {
    const { x, yObs, yCalc } = powderPageCurves(session, demo.fitRange).curves;
    const a = pageAgreement(session, { x, yObs, yCalc }, demo.fitRange);
    expect(a.rwp).toBeCloseTo(weightedR(session, { x, yObs, yCalc }, demo.fitRange), 14);
    expect(a.rwpBkg).toBeUndefined();
  });

  /**
   * A box peak of height h on m points over a constant offset B, σ constant,
   * the calculated peak at (1 − e)·h, on the demo's abscissae and fit window
   * (N points inside it):
   *   wR = e·h·√m / √[(N − m)·B² + m·(B + h)²],   R_wp′ = e.
   */
  it("on an offset of 100 under a peak of 1: wR as the closed form, R_wp′ the miss itself", () => {
    const h = 1, e = 0.5, m = 40, s = 0.2;
    const xs = session.pattern.points.map((p) => p.x);
    const inside = xs.map((x, i) => ({ x, i })).filter((p) => p.x >= demo.fitRange.min && p.x <= demo.fitRange.max).map((p) => p.i);
    const N = inside.length;
    const peak = new Set(inside.slice(1000, 1000 + m));
    for (const B of [1, 100, 10000]) {
      const yObs = xs.map((_, i) => B + (peak.has(i) ? h : 0));
      const yCalc = xs.map((_, i) => B + (peak.has(i) ? (1 - e) * h : 0));
      const s2 = { ...session, pattern: { ...session.pattern, points: xs.map((x, i) => ({ x, yObs: yObs[i]!, sigma: s })) } };
      const c = { x: xs, yObs, yCalc, yBackground: xs.map(() => B) };
      const a = pageAgreement(s2, c, demo.fitRange);
      const exact = (e * h * Math.sqrt(m)) / Math.sqrt((N - m) * B * B + m * (B + h) * (B + h));
      expect(a.n).toBe(N);
      expect(weightedR(s2, c, demo.fitRange)).toBeCloseTo(exact, 12);
      expect(a.rwp).toBeCloseTo(exact, 12);
      expect(a.rwpBkg).toBeCloseTo(e, 12);
      expect(offsetDominated(a)).toBe(B >= 100);
    }
  });
});
