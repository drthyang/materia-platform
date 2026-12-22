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
import { AL_DEBYE_WALLER, CanLinesTooManyError, MAX_CAN_REFLECTIONS, V_DEBYE_WALLER, canLineContext, canLines, debyeWallerB, type CanLine } from "@/core/diagnostics/canLines";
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

  it("time of flight, without one, the page's σ₁ folded into its microstrain: the microstrain kept, and the card says why", () => {
    const p = times(page(tofPattern, tofFile, {}), "mustrainIso", 2);
    const mu = p.parameters.find((q) => q.kind === "mustrainIso")!.value;
    expect(p.parameters.some((q) => q.id === "tof_sig1")).toBe(false);
    const ctx = canLineContext({ ...p, resolution: null })!;
    expect(ctx.widthSource).toBe("page profile, microstrain kept");
    for (const l of allLines(ctx).filter((_, i) => i % 3 === 0)) expect(l.fwhm / widthAt(l.d, 0, mu * 1e-6), `${l.phase} ${l.hkl}`).toBeCloseTo(1, 4);
  });

  it("time of flight, without one, a page whose file profile gives σ₁ its own row: the sample's Gaussian microstrain left out", () => {
    const program: InstrumentParameters = { ...tofFile, profileProgram: "gsas", gamX: 0, gamY: 0, gamZ: 0 } as InstrumentParameters;
    const base = page(tofPattern, program, {});
    const sample = base.parameters.find((q) => q.kind === "tofSampleGauss");
    expect(sample).toBeDefined();
    const p = { ...base, parameters: base.parameters.map((q) => (q.kind === "tofSampleGauss" ? { ...q, value: 3000 } : q)) };
    const ctx = canLineContext({ ...p, resolution: null })!;
    expect(ctx.widthSource).toBe("page profile");
    const lines = allLines(ctx).filter((_, i) => i % 3 === 0);
    for (const l of lines) expect(l.fwhm / widthAt(l.d, 40), `${l.phase} ${l.hkl}`).toBeCloseTo(1, 4);
    // The sample's own lines keep its microstrain: wider.
    expect(widthAt(lines[0]!.d, 40, 3000e-6)).toBeGreaterThan(lines[0]!.fwhm * 1.05);
  });

  it("the card says which", () => {
    expect(widthSourceText("instrument file")).toMatch(/^Can-line widths: the instrument file's resolution/);
    expect(widthSourceText("page profile")).toMatch(/sample's size and microstrain terms left out \(no instrument file is loaded\)/);
    expect(widthSourceText("page profile, microstrain kept")).toMatch(/isotropic microstrain is kept: on this page it also carries the instrument's σ₁ term/);
  });
});

describe("pull request 194, review round 2, item 7: each metal's thermal motion at the card's temperature", () => {
  it("B against the source's Table 1 (Peng, Ren, Dudarev & Whelan 1996) at 10 K and 293 K; Al's U at room temperature near 0.0099 Å²", () => {
    expect(debyeWallerB(AL_DEBYE_WALLER, 293)).toBe(0.7806);
    expect(debyeWallerB(AL_DEBYE_WALLER, 10)).toBe(0.2705);
    expect(debyeWallerB(V_DEBYE_WALLER, 293)).toBe(0.5718);
    expect(debyeWallerB(V_DEBYE_WALLER, 10)).toBe(0.1612);
    // Between rows, linear: 4.2 K between 4 K (0.2698) and 5 K (0.2699).
    expect(debyeWallerB(AL_DEBYE_WALLER, 4.2)).toBeCloseTo(0.26982, 10);
    const uAl = debyeWallerB(AL_DEBYE_WALLER, 293) / (8 * Math.PI ** 2);
    expect(uAl).toBeGreaterThan(0.009);
    expect(uAl).toBeLessThan(0.010);
  });

  it("the lines' intensities follow exp(−2B·s²) between 10 K and 293 K, s = 1/2d, each metal its own B", () => {
    const cw: PowderPattern = { id: "cw", name: "cw", xUnit: "twoTheta", radiation: { kind: "neutron", wavelength: 1.5 }, wavelength: 1.5, points: Array.from({ length: 7001 }, (_, i) => ({ x: 10 + i * 0.02, yObs: 1, sigma: 1 })) };
    const p = page(cw, { kind: "constantWavelength", wavelength: 1.5, zero: 0, u: 400, v: -300, w: 200, x: 0, y: 0 }, {});
    const at = (T: number) => canLines(canLineContext({ ...p, temperature: T })!);
    const [cold, warm] = [at(10), at(293)];
    for (const [metal, table] of [["Al", AL_DEBYE_WALLER], ["V", V_DEBYE_WALLER]] as const) {
      const dB = debyeWallerB(table, 293) - debyeWallerB(table, 10);
      const c = cold.find((x) => x.can.phase === metal)!.lines;
      const w = warm.find((x) => x.can.phase === metal)!.lines;
      const first = c[0]!;
      for (const line of c.slice(1)) {
        const hot = w.find((x) => x.hkl === line.hkl)!;
        const measured = (hot.intensity / w[0]!.intensity) / (line.intensity / first.intensity);
        const expected = Math.exp(-2 * dB * (1 / (4 * line.d ** 2) - 1 / (4 * first.d ** 2)));
        expect(measured, `${metal} ${line.hkl}`).toBeCloseTo(expected, 10);
      }
    }
    // No temperature stated: 293 K.
    const unstated = canLines(canLineContext({ ...p })!);
    expect(unstated.map((x) => x.lines.map((l) => l.intensity))).toEqual(warm.map((x) => x.lines.map((l) => l.intensity)));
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
      expect(stopped!.about).toBeGreaterThan(MAX_CAN_REFLECTIONS);
      expect(tooManyText(stopped!)).toMatch(/^The (V|Al) can has about \d+ reflections in this range, more than the 1000 the card draws: none are drawn or matched\. Narrow the fit window to read them\.$/);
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

