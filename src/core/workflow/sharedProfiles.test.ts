import { describe, expect, it } from "vitest";
import { bundledSession } from "@/app/powderSession";
import { powderPageCurves } from "@/app/powderPage";
import { gata4se8NomadExample } from "@/examples/gata4se8Nomad";

/**
 * Measurements of the same points share the unit profiles of their Lorentzian
 * TOF peaks (core/workflow/powder.ts abscissaOf). The page draws from a new
 * measurement at every edit; on the NOMAD example each computed 1207 profiles
 * over 92 % of the pattern again. Sharing must not change a value: every curve
 * is compared with one from a copy of the points, which shares nothing.
 */
describe("measurements of the same points share their unit profiles", () => {
  const demo = gata4se8NomadExample();
  type Session = ReturnType<typeof bundledSession>;
  const session = bundledSession(demo);
  const set = (s: Session, id: string, value: (v: number) => number): Session => ({
    ...s,
    powderParams: s.powderParams.map((p) => (p.id === id ? { ...p, value: value(p.value) } : p)),
  });
  /** The same session on its own copy of the points: no profile is shared with it. */
  const apart = (s: Session): Session => ({ ...s, pattern: { ...s.pattern, points: s.pattern.points.map((p) => ({ ...p })) } });
  const same = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  // Windows that list different reflections, in the order that shares most and least.
  const windows = [demo.fitRange, undefined, { min: 5000, max: 12000 }, demo.fitRange] as const;

  /**
   * The work of drawing a session's curves, as calls of Math.exp: millions, so
   * they are counted and not recorded (a vitest spy keeps every call, gigabytes).
   */
  const work = (s: Session): number => {
    const exp = Math.exp;
    let n = 0;
    Math.exp = (x) => {
      n++;
      return exp(x);
    };
    try {
      powderPageCurves(s, demo.fitRange);
    } finally {
      Math.exp = exp;
    }
    return n;
  };

  it("changes no value: each edit and each window is bit for bit the curve of unshared points", () => {
    const steps: [string, Session][] = [["as opened", session]];
    steps.push(["the scale", set(session, "scale", (v) => v * 1.01)]);
    steps.push(["a background term", set(session, "bkg1", (v) => v + 0.01)]);
    steps.push(["a B", set(session, "B_Se2", (v) => v * 1.3)]);
    steps.push(["the cell", set(session, "cell_a", (v) => v + 2e-4)]);
    steps.push(["the size", set(session, "tofSampleSize", (v) => v * 1.1)]);
    steps.push(["as opened again", session]);
    for (const [name, s] of steps) {
      for (const w of windows) {
        expect(same(powderPageCurves(s, w).curves.yCalc, powderPageCurves(apart(s), w).curves.yCalc), `${name}, ${JSON.stringify(w)}`).toBe(true);
      }
    }
  }, 120_000);

  it("does share: an edit that moves no peak costs a small part of the first drawing's work", () => {
    const s = apart(session);
    const first = work(s);
    const edited = work(set(s, "scale", (v) => v * 1.01));
    expect(first).toBeGreaterThan(1e6);
    expect(edited).toBeLessThan(first / 50);
  }, 120_000);

  it("keeps the latest points' profiles only: the History's earlier patterns hold none", () => {
    // Each kept 40–80 MB when all were remembered. Drawn again after another pattern, the first is computed anew.
    const first = apart(session);
    const second = apart(session);
    const anew = work(first);
    expect(work(first)).toBeLessThan(anew / 50);
    expect(work(second)).toBe(anew);
    expect(work(first)).toBe(anew);
  }, 120_000);

  it("shares nothing between two lists of points, though their values are equal", () => {
    powderPageCurves(session, demo.fitRange);
    expect(work(apart(session))).toBeGreaterThan(1e6);
  }, 120_000);
});
