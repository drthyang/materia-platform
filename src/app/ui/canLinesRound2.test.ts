/**
 * Pull request 194, review round 2, item 6 (the owner's decision, 2026-12-22):
 * the can lines' widths from the instrument's resolution alone. With an
 * instrument file, its own terms (not the refined profile); without one, the
 * page's profile with the sample's size and microstrain left out. Each width
 * against one worked out here independently: the Caglioti FWHM in constant
 * wavelength, and a numerical convolution of the back-to-back exponentials
 * with the Gaussian in time of flight. Invented instruments.
 */
import { describe, expect, it } from "vitest";
import type { InstrumentParameters } from "@/core/diffraction/instrument";
import type { PowderPattern } from "@/core/diffraction/types";
import type { ParameterBinding, RefinementParameter } from "@/core/refinement/types";
import { exampleStructure } from "@/examples/mn3ga";
import { buildPowderSpec } from "@/app/powderSpec";
import { instrumentResolution, widthSourceText } from "@/app/ui/CanLines";
import { AL_DEBYE, AL_DEBYE_WALLER, CanLinesTooManyError, MAX_CAN_LINES, V_DEBYE, V_DEBYE_WALLER, canLineContext, canLines, debyeB, debyeWallerB, type CanLine, type DebyeModel, type DebyeWallerTable } from "@/core/diagnostics/canLines";
import { tooManyText } from "@/app/ui/CanLines";

const structure = exampleStructure();
const allLines = (ctx: NonNullable<ReturnType<typeof canLineContext>>): CanLine[] => canLines(ctx).flatMap((p) => [...p.lines]);

/** A page: the spec built from `instrument`, then "refined": each named row's value multiplied. */
function page(pattern: PowderPattern, instrument: InstrumentParameters, refined: Record<string, number>, extra: { params: RefinementParameter[]; bindings: ParameterBinding[] } = { params: [], bindings: [] }) {
  const spec = buildPowderSpec(structure, pattern, instrument);
  const params = spec.params.map((p) => (refined[p.id] !== undefined ? { ...p, value: p.value * refined[p.id]! } : p));
  return { structure, extraPhases: [], pattern, parameters: [...params, ...extra.params], bindings: [...spec.bindings, ...extra.bindings], profile: spec.profile };
}

describe("pull request 194, review round 2, item 6: can-line widths from the instrument's resolution", () => {
  // Constant wavelength: λ 1.5 Å, 2θ 10–150°; the file's U, V, W (FWHM², centidegrees², as the app holds them).
  const cwPattern: PowderPattern = { id: "cw", name: "cw", xUnit: "twoTheta", radiation: { kind: "neutron", wavelength: 1.5 }, wavelength: 1.5, points: Array.from({ length: 7001 }, (_, i) => ({ x: 10 + i * 0.02, yObs: 1, sigma: 1 })) };
  const cwFile: InstrumentParameters = { kind: "constantWavelength", wavelength: 1.5, zero: 0, u: 400, v: -300, w: 200, x: 0, y: 0 };
  const caglioti = (u: number, v: number, w: number, twoTheta: number): number => { const t = Math.tan((twoTheta / 2) * (Math.PI / 180)); return Math.sqrt(u * t * t + v * t + w) / 100; };

  it("constant wavelength, with an instrument file: the file's U, V, W, not the refined ones (W × 4 on the page)", () => {
    const p = page(cwPattern, cwFile, { profW: 4 });
    const pageW = p.parameters.find((q) => q.kind === "profileW")!;
    expect(pageW.value).not.toBe(200);
    const ctx = canLineContext({ ...p, resolution: (a) => instrumentResolution(cwPattern, cwFile, a) })!;
    expect(ctx.widthSource).toBe("instrument file");
    const lines = allLines(ctx);
    expect(lines.length).toBeGreaterThan(5);
    for (const l of lines) expect(l.fwhm, `${l.phase} ${l.hkl}`).toBeCloseTo(caglioti(400, -300, 200, l.x), 6);
  });

  it("constant wavelength, without one: the page's own U, V, W (it holds no sample term in constant wavelength)", () => {
    const p = page(cwPattern, cwFile, {});
    const values = Object.fromEntries(p.parameters.filter((q) => q.kind === "profileU" || q.kind === "profileV" || q.kind === "profileW").map((q) => [q.kind, q.value]));
    const W4 = { ...p, parameters: p.parameters.map((q) => (q.kind === "profileW" ? { ...q, value: q.value * 4 } : q)) };
    const ctx = canLineContext({ ...W4, resolution: null })!;
    expect(ctx.widthSource).toBe("page profile");
    for (const l of allLines(ctx)) expect(l.fwhm, `${l.phase} ${l.hkl}`).toBeCloseTo(caglioti(values.profileU!, values.profileV!, values.profileW! * 4, l.x), 6);
  });

  // Time of flight: difC 5000, 3000–15000 µs; the file's α, β, σ (GSAS-II's back-to-back exponentials ⊗ Gaussian).
  const tofPattern: PowderPattern = { id: "tof", name: "tof", xUnit: "tof", radiation: { kind: "neutron-tof" }, points: (() => { const pts = []; for (let x = 3000; x <= 15000; x *= 1.0005) pts.push({ x, yObs: 1, sigma: 1 }); return pts; })() };
  const tofFile: InstrumentParameters = { kind: "tof", difC: 5000, difA: 0, difB: 0, zero: 0, alpha: 0.5, beta0: 0.03, beta1: 0.004, betaQ: 0, sig0: 0, sig1: 40, sig2: 0, sigQ: 0 };

  /** FWHM of (two exponentials, rising α, falling β) ⊗ Gaussian σ, by numerical convolution: none of the code's own functions. */
  function b2bFwhm(alpha: number, beta: number, sigma: number): number {
    const reach = 10 * sigma + 30 / alpha + 30 / beta;
    const n = 30000;
    const du = (2 * reach) / n;
    const e = (u: number): number => (u < 0 ? Math.exp(alpha * u) : Math.exp(-beta * u));
    const f = (t: number): number => { let s = 0; for (let i = 0; i <= n; i++) { const u = -reach + i * du; s += e(u) * Math.exp(-((t - u) ** 2) / (2 * sigma * sigma)) * (i === 0 || i === n ? 0.5 : 1); } return s; };
    // The apex by golden section, then each half-maximum crossing by bisection.
    let [a, b] = [-reach, reach];
    for (let i = 0; i < 200; i++) { const m1 = a + (b - a) * 0.382, m2 = a + (b - a) * 0.618; if (f(m1) < f(m2)) a = m1; else b = m2; }
    const apex = (a + b) / 2, half = f(apex) / 2;
    const cross = (dir: number): number => { let [i, o] = [apex, apex + dir * reach]; for (let k = 0; k < 80; k++) { const m = (i + o) / 2; if (f(m) > half) i = m; else o = m; } return (i + o) / 2; };
    return cross(1) - cross(-1);
  }
  const widthAt = (d: number, sig1: number, strain = 0): number => b2bFwhm(0.5 / d, 0.03 + 0.004 / d ** 4, Math.sqrt(sig1 * d * d + (5000 * strain * d) ** 2));

  const times = (p: ReturnType<typeof page>, kind: string, by: number): ReturnType<typeof page> => ({ ...p, parameters: p.parameters.map((q) => (q.kind === kind ? { ...q, value: q.value * by } : q)) });

  it("time of flight, with an instrument file: the file's α, β, σ (σ₁ 40 µs²), not the page's refined microstrain (× 2)", () => {
    const p = times(page(tofPattern, tofFile, {}), "mustrainIso", 2);
    const ctx = canLineContext({ ...p, resolution: (a) => instrumentResolution(tofPattern, tofFile, a) })!;
    expect(ctx.widthSource).toBe("instrument file");
    const lines = allLines(ctx).filter((_, i) => i % 3 === 0);
    expect(lines.length).toBeGreaterThan(3);
    for (const l of lines) expect(l.fwhm / widthAt(l.d, 40), `${l.phase} ${l.hkl}`).toBeCloseTo(1, 4);
  });

  it("time of flight, without one: the page's profile as it is, its microstrain (σ₁ folded in) kept, an upper bound (the owner's decision)", () => {
    const p = times(page(tofPattern, tofFile, {}), "mustrainIso", 2);
    const mu = p.parameters.find((q) => q.kind === "mustrainIso")!.value;
    expect(p.parameters.some((q) => q.id === "tof_sig1")).toBe(false);
    const ctx = canLineContext({ ...p, resolution: null })!;
    expect(ctx.widthSource).toBe("page profile");
    for (const l of allLines(ctx).filter((_, i) => i % 3 === 0)) expect(l.fwhm / widthAt(l.d, 0, mu * 1e-6), `${l.phase} ${l.hkl}`).toBeCloseTo(1, 4);
  });

  it("time of flight, without one, a page whose file profile gives σ₁ its own row: the sample's Gaussian microstrain kept too (the owner's decision: an upper bound)", () => {
    const program: InstrumentParameters = { ...tofFile, profileProgram: "gsas", gamX: 0, gamY: 0, gamZ: 0 } as InstrumentParameters;
    const base = page(tofPattern, program, {});
    const sample = base.parameters.find((q) => q.kind === "tofSampleGauss");
    expect(sample).toBeDefined();
    const p = { ...base, parameters: base.parameters.map((q) => (q.kind === "tofSampleGauss" ? { ...q, value: 3000 } : q)) };
    const ctx = canLineContext({ ...p, resolution: null })!;
    expect(ctx.widthSource).toBe("page profile");
    // The page's model as it is: the can lines are drawn with the sample's own widths.
    expect(ctx.canApplied).toBe(ctx.applied);
    const lines = allLines(ctx).filter((_, i) => i % 3 === 0);
    // With the file's resolution the same page's lines are the instrument's alone: narrower.
    const sharp = allLines(canLineContext({ ...p, resolution: (a) => instrumentResolution(tofPattern, program, a) })!).filter((_, i) => i % 3 === 0);
    for (const l of sharp) expect(l.fwhm / widthAt(l.d, 40), `${l.phase} ${l.hkl}`).toBeCloseTo(1, 4);
    for (const l of lines) {
      const same = sharp.find((x) => x.phase === l.phase && x.hkl === l.hkl);
      if (same) expect(l.fwhm, `${l.phase} ${l.hkl}`).toBeGreaterThan(same.fwhm);
    }
  });

  it("a loaded file that gives no profile (a constant-wavelength file without U): the page's profile, and the card says the file gives none", () => {
    const noProfile: InstrumentParameters = { kind: "constantWavelength", wavelength: 1.5, zero: 0 };
    const p = page(cwPattern, cwFile, {});
    const ctx = canLineContext({ ...p, resolution: (a) => instrumentResolution(cwPattern, noProfile, a) })!;
    expect(ctx.widthSource).toBe("page profile, file without a profile");
    expect(ctx.canApplied).toBe(ctx.applied);
  });

  it("the card says which", () => {
    expect(widthSourceText("instrument file")).toMatch(/^Can-line widths: the instrument file's resolution/);
    expect(widthSourceText("page profile")).toBe("Can-line widths: the page's profile, the sample's broadening included (no instrument file is loaded: in constant wavelength its Lorentzian X and Y; in time of flight its microstrain, which there also holds the instrument's σ₁ term), so an upper bound: a well-crystallised can is sharper than the sample.");
    expect(widthSourceText("instrument file, no Lorentzian")).toMatch(/its U, V and W \(the page does not yet read the file's Lorentzian X, Y: #295\)/);
    expect(widthSourceText("page profile, file without a profile")).toMatch(/^Can-line widths: the page's profile, the sample's broadening included \(the instrument file gives no profile: /);
  });
});

describe("pull request 194, the owner's new modelling, item 4: B from the Debye model fitted to Peng et al.'s table", () => {
  const sse = (m: DebyeModel, t: DebyeWallerTable): number => t.points.reduce((a, [T, b]) => a + (debyeB(m, T) - b) ** 2, 0);

  it("each metal's Debye–Waller temperature is the least-squares fit to every row: Al 406.876 K, V 344.333 K", () => {
    for (const [m, t] of [[AL_DEBYE, AL_DEBYE_WALLER], [V_DEBYE, V_DEBYE_WALLER]] as const) {
      const at = sse(m, t);
      for (const d of [-0.01, 0.01]) expect(sse({ ...m, theta: m.theta + d }, t), `${m.theta} ${d}`).toBeGreaterThan(at);
    }
  });

  it("U at 293 K: Al 0.01005 Å², V 0.00733 Å²; the table's own 0.7806 and 0.5718 Å² within 2 % (1.6 %, 1.2 %)", () => {
    expect(debyeB(AL_DEBYE, 293) / (8 * Math.PI ** 2)).toBeCloseTo(0.01005, 5);
    expect(debyeB(V_DEBYE, 293) / (8 * Math.PI ** 2)).toBeCloseTo(0.00733, 5);
    expect(Math.abs(debyeB(AL_DEBYE, 293) / debyeWallerB(AL_DEBYE_WALLER, 293) - 1)).toBeLessThan(0.02);
    expect(Math.abs(debyeB(V_DEBYE, 293) / debyeWallerB(V_DEBYE_WALLER, 293) - 1)).toBeLessThan(0.02);
    // The Debye model's high-temperature form, worked out apart: B = 6h²T/(m·k_B·Θ²)·(1 + Θ²/(36T²) − …).
    const classical = (m: DebyeModel, T: number): number => (6 * 6.62607015e-34 ** 2 * T) / (m.mass * 1.6605390666e-27 * 1.380649e-23 * m.theta ** 2) * 1e20;
    for (const m of [AL_DEBYE, V_DEBYE]) expect(debyeB(m, 3000) / (classical(m, 3000) * (1 + m.theta ** 2 / (36 * 3000 ** 2)))).toBeCloseTo(1, 6);
  });

  it("continuous and rising in T, every 0.5 K from 0 to 1000 K, both metals", () => {
    for (const m of [AL_DEBYE, V_DEBYE]) {
      let prev = debyeB(m, 0);
      for (let T = 0.5; T <= 1000; T += 0.5) {
        const b = debyeB(m, T);
        expect(b, `${m.theta} at ${T} K`).toBeGreaterThanOrEqual(prev);
        expect(b - prev).toBeLessThan(0.002);
        prev = b;
      }
    }
  });

  it("the lines' intensities follow exp(−2ΔB·s²) between any two temperatures, and across 90 → 100 K no high-angle line grows on warming", () => {
    const cw: PowderPattern = { id: "cw", name: "cw", xUnit: "twoTheta", radiation: { kind: "neutron", wavelength: 1.5 }, wavelength: 1.5, points: Array.from({ length: 7001 }, (_, i) => ({ x: 10 + i * 0.02, yObs: 1, sigma: 1 })) };
    const p = page(cw, { kind: "constantWavelength", wavelength: 1.5, zero: 0, u: 400, v: -300, w: 200, x: 0, y: 0 }, {});
    const at = (T: number) => canLines(canLineContext({ ...p, temperature: T })!);
    for (const [T1, T2] of [[10, 293], [90, 100], [77, 80]] as const) {
      const [a, b] = [at(T1), at(T2)];
      for (const [metal, model] of [["Al", AL_DEBYE], ["V", V_DEBYE]] as const) {
        const dB = debyeB(model, T2) - debyeB(model, T1);
        expect(dB, `${metal} ${T1} → ${T2}`).toBeGreaterThan(0);
        const c = a.find((x) => x.can.phase === metal)!.lines;
        const w = b.find((x) => x.can.phase === metal)!.lines;
        for (const line of c.slice(1)) {
          const hot = w.find((x) => x.hkl === line.hkl)!;
          const measured = (hot.intensity / w[0]!.intensity) / (line.intensity / c[0]!.intensity);
          expect(measured, `${metal} ${line.hkl} ${T1} → ${T2}`).toBeCloseTo(Math.exp(-2 * dB * (1 / (4 * line.d ** 2) - 1 / (4 * c[0]!.d ** 2))), 10);
          expect(measured).toBeLessThanOrEqual(1 + 1e-12);
        }
      }
    }
    // No temperature stated: 293 K.
    expect(canLines(canLineContext({ ...p })!).map((x) => x.lines.map((l) => l.intensity))).toEqual(at(293).map((x) => x.lines.map((l) => l.intensity)));
  });
});

describe("pull request 194, review round 2, item 1: no lock short of the limit", () => {
  const tof = (dLow: number): PowderPattern => ({ id: "t", name: "t", xUnit: "tof", radiation: { kind: "neutron-tof" }, points: (() => { const pts = []; for (let x = 20000 * dLow; x <= 20000 * 3; x *= 1.0005) pts.push({ x, yObs: 1, sigma: 1 }); return pts; })() });
  const inst: InstrumentParameters = { kind: "tof", difC: 20000, difA: 0, difB: 0, zero: 0, alpha: 0.5, beta0: 0.03, beta1: 0.004, betaQ: 0, sig0: 0, sig1: 40, sig2: 0, sigQ: 0 };

  for (const dLow of [0.039, 0.03, 0.0225]) {
    it(`TOF, difC 20000, data to d ${dLow} Å: stopped before any list is made, under 100 ms, the card saying why`, () => {
      const ctx = canLineContext({ ...page(tof(dLow), inst, {}), resolution: null })!;
      const t0 = performance.now();
      let stopped: CanLinesTooManyError | null = null;
      try { canLines(ctx); } catch (e) { if (e instanceof CanLinesTooManyError) stopped = e; else throw e; }
      expect(performance.now() - t0).toBeLessThan(100);
      expect(stopped).not.toBeNull();
      expect(stopped!.exact).toBe(false);
      expect(tooManyText(stopped!)).toMatch(/^The (V|Al) can has about \d+ reflections in this range, too many for the card to list \(it lists up to 10000\): none are drawn or matched\. Narrow the fit window to read them\.$/);
    });
  }

  it("the page's fit window: the same data from 0.3 Å on reads its lines", () => {
    const pattern = tof(0.0225);
    const ctx = canLineContext({ ...page(pattern, inst, {}), resolution: null, window: { min: 20000 * 0.3 } })!;
    const t0 = performance.now();
    const lines = canLines(ctx).flatMap((x) => [...x.lines]);
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(lines.length).toBeGreaterThan(20);
    // From the window's end on, with the lines whose tails reach into it (as the page's own range takes them).
    expect(Math.min(...lines.map((l) => l.d))).toBeGreaterThan(0.25);
  });
});

describe("pull request 194, the owner's new modelling, item 5: the lines counted over [dMin, dMax]", () => {
  const inst: InstrumentParameters = { kind: "tof", difC: 20000, difA: 0, difB: 0, zero: 0, alpha: 0.5, beta0: 0.03, beta1: 0.004, betaQ: 0, sig0: 0, sig1: 40, sig2: 0, sigQ: 0 };
  const tofBetween = (dLow: number, dHigh: number): PowderPattern => ({ id: "t", name: "t", xUnit: "tof", radiation: { kind: "neutron-tof" }, points: (() => { const pts = []; for (let x = 20000 * dLow; x <= 20000 * dHigh; x *= 1.00005) pts.push({ x, yObs: 1, sigma: 1 }); return pts; })() });

  it("a narrow range at small d (0.100 to 0.101 Å): its few lines are drawn, not refused", () => {
    const lines = canLines(canLineContext({ ...page(tofBetween(0.1, 0.101), inst, {}), resolution: null })!);
    const n = lines.flatMap((x) => [...x.lines]).length;
    expect(n).toBeGreaterThan(20);
    expect(n).toBeLessThan(MAX_CAN_LINES);
  });

  it("near the limit the lines are counted exactly, and the card says the count: Al from 0.07 Å (V's 0.105 Å reads its lines)", () => {
    expect(() => canLines(canLineContext({ ...page(tofBetween(0.105, 3), inst, {}), resolution: null })!)).not.toThrow();
    const ctx = canLineContext({ ...page(tofBetween(0.07, 3), inst, {}), resolution: null })!;
    let stopped: CanLinesTooManyError | null = null;
    try { canLines(ctx); } catch (e) { if (e instanceof CanLinesTooManyError) stopped = e; else throw e; }
    expect(stopped).not.toBeNull();
    expect(stopped!.exact).toBe(true);
    expect(stopped!.about).toBeGreaterThan(MAX_CAN_LINES);
    expect(tooManyText(stopped!)).toMatch(/^The (V|Al) can has \d+ lines in this range, more than the 1000 the card draws/);
  });
});

