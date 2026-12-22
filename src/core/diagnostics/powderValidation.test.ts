import { describe, it, expect } from "vitest";
import {
  durbinWatson,
  durbinWatsonCritical,
  misfitSignature,
  offsetDominated,
  offsetNote,
  phaseAgreement,
  powderAgreement,
  powderValidation,
  unindexedPeaks,
  worstReflections,
} from "@/core/diagnostics/powderValidation";
import type { ReflectionObsCalc } from "@/core/workflow/obsCalc";

/** Deterministic standard-normal draws (mulberry32 + Box–Muller). */
function normals(n: number, seed = 1): number[] {
  let a = seed;
  const rand = (): number => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    let u = 0;
    while (u === 0) u = rand();
    out.push(Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand()));
  }
  return out;
}

describe("Durbin–Watson", () => {
  it("is ≈ 2 for white noise, 0 for a constant run, ≈ 4 for an alternating one", () => {
    expect(durbinWatson(normals(20000, 7))).toBeCloseTo(2, 1);
    expect(durbinWatson([1, 1, 1, 1, 1])).toBe(0);
    const alt = Array.from({ length: 1000 }, (_, i) => (i % 2 === 0 ? 1 : -1));
    expect(durbinWatson(alt)).toBeCloseTo(4, 1);
  });

  it("Q_D follows Hill & Flack: 2[(N−1)/(N−P) − 3.0902/√(N+2)]", () => {
    expect(durbinWatsonCritical(4812, 38)).toBeCloseTo(2 * (4811 / 4774 - 3.0902 / Math.sqrt(4814)), 12);
    expect(durbinWatsonCritical(4812, 38)).toBeCloseTo(1.926, 3);
    // Undefined without more points than parameters.
    expect(durbinWatsonCritical(10, 10)).toBe(0);
  });
});

describe("powderValidation", () => {
  const n = 4000;
  const x = Array.from({ length: n }, (_, i) => 10 + i * 0.025);
  const sigma = Array.from({ length: n }, () => 5);
  const bkg = Array.from({ length: n }, () => 400);
  const peaks = x.map((xv) => 3000 * Math.exp(-0.5 * ((xv - 40) / 0.2) ** 2) + 1500 * Math.exp(-0.5 * ((xv - 70) / 0.25) ** 2));
  const yCalc = peaks.map((p, i) => p + bkg[i]!);
  const noise = normals(n, 11);
  const include = x.map(() => true);

  it("noise alone: GoF ≈ 1, d ≈ 2 (not correlated), χ² spread evenly over the shells", () => {
    const yObs = yCalc.map((c, i) => c + sigma[i]! * noise[i]!);
    const v = powderValidation({ x, yObs, yCalc, yBackground: bkg, sigma, include, nParams: 10 });
    expect(v.agreement.n).toBe(n);
    expect(v.agreement.gof).toBeGreaterThan(0.95);
    expect(v.agreement.gof).toBeLessThan(1.05);
    expect(v.agreement.chi2nu).toBeCloseTo(v.agreement.gof ** 2, 10);
    expect(v.durbinWatson!.correlated).toBe(false);
    expect(v.durbinWatson!.d).toBeGreaterThan(1.9);
    // Cumulative χ² is monotone and ends at 1.
    for (let i = 1; i < n; i++) expect(v.cumulative[i]!).toBeGreaterThanOrEqual(v.cumulative[i - 1]!);
    expect(v.cumulative[n - 1]).toBeCloseTo(1, 12);
    expect(v.shells).toHaveLength(10);
    for (const s of v.shells) expect(s.chi2PerPoint).toBeGreaterThan(0.75);
    expect(v.shells.reduce((a, s) => a + s.share, 0)).toBeCloseTo(1, 10);
  });

  it("matches the engine's R definitions and the background-subtracted set", () => {
    const yObs = yCalc.map((c, i) => c + sigma[i]! * noise[i]!);
    const v = powderValidation({ x, yObs, yCalc, yBackground: bkg, sigma, include, nParams: 10 });
    let sw = 0, swd = 0, sabs = 0, sabsd = 0, swn = 0, sabsn = 0;
    for (let i = 0; i < n; i++) {
      const w = 1 / 25;
      const o = yObs[i]!;
      const d = o - yCalc[i]!;
      sw += w * o * o; swd += w * d * d; sabs += Math.abs(o); sabsd += Math.abs(d);
      swn += w * (o - 400) ** 2; sabsn += Math.abs(o - 400);
    }
    expect(v.agreement.rwp).toBeCloseTo(Math.sqrt(swd / sw), 12);
    expect(v.agreement.rp).toBeCloseTo(sabsd / sabs, 12);
    expect(v.agreement.rexp).toBeCloseTo(Math.sqrt((n - 10) / sw), 12);
    expect(v.agreement.rwpBkg).toBeCloseTo(Math.sqrt(swd / swn), 12);
    expect(v.agreement.rpBkg).toBeCloseTo(sabsd / sabsn, 12);
    // Subtracting a large background makes the same misfit look worse.
    expect(v.agreement.rwpBkg!).toBeGreaterThan(v.agreement.rwp);
  });

  it("a smooth systematic misfit is caught by Durbin–Watson and lands in its shell", () => {
    // Under-calculate the peak at 70 by 8 %: a one-signed residual under it.
    const yObs = yCalc.map((c, i) => c + 0.08 * 1500 * Math.exp(-0.5 * ((x[i]! - 70) / 0.25) ** 2) + sigma[i]! * noise[i]!);
    const v = powderValidation({ x, yObs, yCalc, yBackground: bkg, sigma, include, nParams: 10 });
    expect(v.durbinWatson!.correlated).toBe(true);
    expect(v.durbinWatson!.d).toBeLessThan(v.durbinWatson!.qd);
    const worst = v.shells.reduce((a, s) => (s.chi2PerPoint > a.chi2PerPoint ? s : a));
    expect(worst.lo).toBeLessThanOrEqual(70);
    expect(worst.hi).toBeGreaterThanOrEqual(70);
  });

  it("excluded points carry no residual and do not count", () => {
    const yObs = yCalc.map((c, i) => c + sigma[i]! * noise[i]!);
    const mask = x.map((xv) => xv < 50);
    const v = powderValidation({ x, yObs, yCalc, sigma, include: mask, nParams: 4 });
    expect(v.agreement.n).toBe(mask.filter(Boolean).length);
    expect(Number.isNaN(v.delta[n - 1]!)).toBe(true);
    expect(v.agreement.rwpBkg).toBeUndefined();
    expect(v.shells.every((s) => s.hi < 50)).toBe(true);
  });

  it("shells on d when d is given", () => {
    const yObs = yCalc.map((c, i) => c + sigma[i]! * noise[i]!);
    const d = x.map((xv) => 1.54 / (2 * Math.sin((xv * Math.PI) / 360)));
    const v = powderValidation({ x, yObs, yCalc, sigma, include, nParams: 4, d, shellCount: 5 });
    expect(v.shellAxis).toBe("d");
    expect(v.shells).toHaveLength(5);
    expect(v.shells[0]!.lo).toBeCloseTo(Math.min(...d), 10);
    expect(v.shells[4]!.hi).toBeCloseTo(Math.max(...d), 10);
  });
});

function row(over: Partial<ReflectionObsCalc>): ReflectionObsCalc {
  return { kind: "nuclear", h: 1, k: 0, l: 0, d: 2, iObs: 100, iCalc: 100, phaseId: "a", phaseLabel: "A", phaseIndex: 0, ...over };
}

describe("phaseAgreement", () => {
  it("computes R_Bragg and R_F per phase, crystallographic phases first", () => {
    const rows = [
      row({ iObs: 110, iCalc: 100 }),
      row({ h: 2, iObs: 90, iCalc: 100 }),
      row({ phaseId: "b", phaseLabel: "B", phaseIndex: 1, iObs: 50, iCalc: 40 }),
      row({ kind: "magnetic", phaseId: "magnetic", iObs: 9, iCalc: 4 }),
    ];
    const p = phaseAgreement(rows);
    expect(p.map((x) => x.phaseId)).toEqual(["a", "b", "magnetic"]);
    expect(p[0]!.rBragg).toBeCloseTo(20 / 200, 12);
    expect(p[0]!.rF).toBeCloseTo((Math.abs(Math.sqrt(110) - 10) + Math.abs(Math.sqrt(90) - 10)) / (Math.sqrt(110) + Math.sqrt(90)), 12);
    expect(p[0]!.reflections).toBe(2);
    expect(p[1]!.rBragg).toBeCloseTo(10 / 50, 12);
    expect(p[2]!.kind).toBe("magnetic");
    expect(p[2]!.rF).toBeCloseTo(1 / 3, 12);
  });
});

describe("worstReflections", () => {
  it("ranks by attributed χ² and reads the signature", () => {
    const rows = [
      row({ chi2: 10, misfitMean: 2, misfitLobe: 0.1 }),
      row({ h: 2, chi2: 50, misfitMean: 0.2, misfitLobe: -3 }),
      row({ h: 3, chi2: 20, misfitMean: -1.5, misfitLobe: 0.4 }),
      row({ h: 4 }),
    ];
    const w = worstReflections(rows, 200, 2);
    expect(w.map((r) => r.row.h)).toEqual([2, 3]);
    expect(w[0]!.share).toBeCloseTo(0.25, 12);
    expect(w[0]!.signature).toBe("shape");
    expect(w[1]!.signature).toBe("over");
    expect(misfitSignature(2, 0.1)).toBe("under");
    expect(worstReflections(rows, 0)).toEqual([]);
  });
});

describe("unindexedPeaks", () => {
  it("reports positive residual away from every reflection, not shoulders of known peaks", () => {
    const n = 3000;
    const d = Array.from({ length: n }, (_, i) => 3.2 - i * 0.0008);
    const g = (c: number, w: number, a: number) => d.map((dv) => a * Math.exp(-0.5 * ((dv - c) / w) ** 2));
    const known = g(2.0, 0.004, 5000);
    const yCalc = known.map((v) => v + 200);
    const extra = g(2.5, 0.004, 900);        // nothing indexes here
    const shoulder = g(2.006, 0.004, 900);   // on the known reflection
    const noise = normals(n, 3);
    const sigma = yCalc.map((c) => Math.sqrt(c));
    const yObs = yCalc.map((c, i) => c + extra[i]! + shoulder[i]! + sigma[i]! * noise[i]! * 0.5);
    const include = d.map(() => true);
    const v = powderValidation({ x: d, yObs, yCalc, sigma, include, nParams: 3 });
    const peaks = unindexedPeaks(d, yObs, yCalc, v, [{ d: 2.0, hkl: "1 1 0", phaseLabel: "A" }], { pointSigma: sigma });
    expect(peaks).toHaveLength(1);
    expect(peaks[0]!.d).toBeCloseTo(2.5, 2);
    expect(peaks[0]!.share).toBeGreaterThan(0.05);
  });
});

/**
 * The analytic case for an offset under the peaks. N points, a Gaussian peak
 * of height h (shape g, 0 ≤ g ≤ 1) on a constant background B; the calculated
 * pattern has the background right and the peak at (1 − e)·h, so
 * y_o − y_c = e·h·g and y_o − y_b = h·g at every point. Then, for any weights,
 *   R_wp′ = R_p′ = e,
 * and with constant σ
 *   R_wp = e·h·√Σg² / √(N·B² + 2·B·h·Σg + h²·Σg²)
 *   GoF  = e·h·√Σg² / (σ·√(N − P)),  whatever B is.
 */
describe("an offset under the peaks (analytic)", () => {
  const N = 400, h = 1, e = 0.3, s = 0.05, P = 5;
  const g = Array.from({ length: N }, (_, i) => Math.exp(-0.5 * ((i - 200) / 6) ** 2));
  const sg = g.reduce((a, v) => a + v, 0);
  const sg2 = g.reduce((a, v) => a + v * v, 0);
  const at = (B: number, sigma: readonly number[] = g.map(() => s)): ReturnType<typeof powderAgreement> => powderAgreement({
    yObs: g.map((v) => B + h * v),
    yCalc: g.map((v) => B + (1 - e) * h * v),
    yBackground: g.map(() => B),
    sigma,
    include: g.map(() => true),
    nParams: P,
  });
  const exactRwp = (B: number): number => (e * h * Math.sqrt(sg2)) / Math.sqrt(N * B * B + 2 * B * h * sg + h * h * sg2);

  it("R_wp falls with the offset as the closed form says; R_wp′, R_p′ and the GoF do not move", () => {
    const gof = (e * h * Math.sqrt(sg2)) / (s * Math.sqrt(N - P));
    for (const B of [0, 1, 10, 100, 1000]) {
      const a = at(B);
      expect(a.n).toBe(N);
      expect(a.rwp).toBeCloseTo(exactRwp(B), 12);
      expect(a.rwpBkg).toBeCloseTo(e, 12);
      expect(a.rpBkg).toBeCloseTo(e, 12);
      expect(a.gof).toBeCloseTo(gof, 10);
      expect(a.rwpBkg! / a.rexpBkg!).toBeCloseTo(gof, 10);
      expect(a.netToTotal).toBeCloseTo((exactRwp(B) / e) ** 2, 14);
    }
    // With no offset the two forms are one number.
    expect(at(0).rwp).toBeCloseTo(e, 12);
    // The peak of 1 on an offset of 100: wR 0.03 %, Rwp′ 30 %.
    expect(at(100).rwp).toBeLessThan(0.001);
  });

  it("R_wp′/R_wp grows with the offset as predicted, linearly once B is far above the peak", () => {
    const ratio = (B: number): number => at(B).rwpBkg! / at(B).rwp;
    let last = 0;
    for (const B of [0, 1, 10, 100, 1000, 10000]) {
      const r = ratio(B);
      expect(r).toBeCloseTo(Math.sqrt(N * B * B + 2 * B * h * sg + h * h * sg2) / (h * Math.sqrt(sg2)), 6);
      expect(r).toBeGreaterThan(last);
      last = r;
    }
    // B ≫ h: ratio → B·√N / (h·√Σg²).
    expect(ratio(1e6) / 1e6).toBeCloseTo(Math.sqrt(N / sg2) / h, 4);
  });

  it("R_wp′ = e under counting-statistics weights too, with R_wp = e·h·√Σ(g²/y) / √Σy", () => {
    const B = 100;
    const y = g.map((v) => B + h * v);
    const a = at(B, y.map(Math.sqrt));
    expect(a.rwpBkg).toBeCloseTo(e, 12);
    const num = g.reduce((acc, v, i) => acc + (v * v) / y[i]!, 0);
    expect(a.rwp).toBeCloseTo((e * h * Math.sqrt(num)) / Math.sqrt(y.reduce((acc, v) => acc + v, 0)), 12);
  });

  it("flags the offset only when it carries the denominator, and names the R_wp of a pattern with no peaks", () => {
    expect(offsetDominated(at(0))).toBe(false);
    expect(offsetNote(at(0))).toBeNull();
    // Σg²/N = 0.027: at B = 1 the peak still holds 2 % of the denominator, at B = 100 3 × 10⁻⁶ of it.
    expect(offsetDominated(at(1))).toBe(false);
    const a = at(100);
    expect(offsetDominated(a)).toBe(true);
    // A calculated pattern that is the background alone: R_wp = √netToTotal, R_wp′ = 1.
    const flat = powderAgreement({ yObs: g.map((v) => 100 + h * v), yCalc: g.map(() => 100), yBackground: g.map(() => 100), sigma: g.map(() => s), include: g.map(() => true), nParams: P });
    expect(flat.rwp).toBeCloseTo(Math.sqrt(a.netToTotal!), 14);
    expect(flat.rwpBkg).toBeCloseTo(1, 12);
    const note = offsetNote(a)!;
    expect(note.line).toMatch(/Rwp′ and GoF/);
    expect(note.detail).toContain(`wR = ${(100 * flat.rwp).toFixed(2)} %`);
    expect(note.detail).toContain(`1/${Math.round(a.rwpBkg! / a.rwp)} of Rwp′`);
  });

  it("gives no background-subtracted form without a background", () => {
    const a = powderAgreement({ yObs: [3, 4], yCalc: [3, 5], sigma: [1, 1], include: [true, true], nParams: 0 });
    expect(a.rwpBkg).toBeUndefined();
    expect(a.netToTotal).toBeUndefined();
    expect(offsetDominated(a)).toBe(false);
  });

  it("is the set the Validation view reads", () => {
    const B = 100;
    const input = { yObs: g.map((v) => B + h * v), yCalc: g.map((v) => B + (1 - e) * h * v), yBackground: g.map(() => B), sigma: g.map(() => s), include: g.map((_, i) => i % 7 !== 0), nParams: P };
    expect(powderValidation({ x: g.map((_, i) => i), ...input }).agreement).toEqual(powderAgreement(input));
  });
});
