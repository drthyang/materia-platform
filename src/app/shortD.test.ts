import { describe, it, expect } from "vitest";
import { bundledSession } from "@/app/powderSession";
import { mn3gaPowgenExample } from "@/examples/mn3gaPowgen";
import { observationsIn, powderPageCurves } from "@/app/powderPage";
import { appliedPhases, scoredWindow, shortDNote, shortDReading, shortDText, tickDRanges, type ShortDReading, type Window } from "@/app/shortD";
import { sessionPort, executor, fakeHost } from "@/testSupport/agentHeadless";
import { gata4se8NomadExample } from "@/examples/gata4se8Nomad";
import { snapshotOf, withPattern, type PowderPage } from "@/app/powderPage";
import { landData } from "@/app/bankKeep";
import { parseGsasHistogramPattern } from "@/parsers/gsasHistogram";
import { PEAK_WINDOW_FWHM } from "@/core/diffraction/profile";
import { placePeaks, tofListStart, tofWidthInvalidAt } from "@/core/workflow/powder";

/**
 * THY-90 on the page: the line that says where the reflections stop and why,
 * the trim it suggests when the window reaches well below the last resolved
 * lines (the owner's Q3), and the same words where the Copilot reads them.
 * The bundled POWGEN 600 K pattern reaches d = 0.150 Å.
 */
const demo = mn3gaPowgenExample();
const session = bundledSession(demo);

/** The "?" of a list that reaches one peak support below the window (the owner's text of 2026-11-28). */
const HELP = "The fit window sets the shortest d: every reflection down to one peak support (20 peak widths) below the window's short-d edge is calculated, none below. A Lorentzian tail reaches further than that; it is drawn only for the reflections in the list. A narrower window at short d calculates fewer.";
/** The "?" where the half-d limit ends the list. */
const HELP_CAPPED = "The fit window sets the shortest d: every reflection down to half the d of the window's short-d edge is calculated, none below. One peak support (20 peak widths) would reach further; the list is capped at half the edge's d. A Lorentzian tail reaches further than a peak support; it is drawn only for the reflections in the list. A narrower window at short d calculates fewer.";
/** A profile stop's advice, given only when points are left out. */
const ADVICE = "To fit that part of the data, use an instrument file calibrated to shorter d; otherwise set the fit window above";

describe("the demo's window", () => {
  it("is reached by the list: the line says where it stops, nothing is left out, no trim", () => {
    const r = shortDReading(session, demo.fitRange)!;
    expect(r.range.stop).toBe("window");
    expect(r.leftOut).toBe(0);
    expect(r.trim).toBeUndefined();
    expect(scoredWindow(session, demo.fitRange)).toEqual(demo.fitRange);
    expect(shortDNote(r)!.line).toBe("Reflections down to d 0.399 Å, one peak support below the fit window's edge (0.414 Å).");
    expect(observationsIn(powderPageCurves(session, demo.fitRange).curves, demo.fitRange, session)).toBe(3125);
  });

  it("gives the tick rows the list's own range", () => {
    const t = tickDRanges(session, demo.fitRange)!;
    expect(t.nuclear[0]!.dMin).toBeCloseTo(shortDReading(session, demo.fitRange)!.range.dMin, 12);
    expect(t.magnetic.dMin).toBe(0.5);
  });
});

describe("the whole POWGEN pattern", () => {
  it("is calculated to its end, and the page suggests a trim where the lines stop being resolved", () => {
    const r = shortDReading(session, null)!;
    expect(r.range.stop).toBe("window");
    expect(r.range.windowD).toBeCloseTo(0.150, 3);
    expect(r.trim!.d).toBeGreaterThan(0.35);
    expect(r.trim!.d).toBeLessThan(0.42);
    expect(shortDNote(r)!.line).toMatch(/^Reflections down to d 0\.146 Å, one peak support below the fit window's edge \(0\.150 Å\)\. Lines are resolved down to d 0\.\d{3} Å: trimming the window there would fit faster\.$/);
  });

  it("is what check_fit_range proposes to trim, at the short-d end, and get_state says where the list stops", async () => {
    const sp = sessionPort(session, demo.instrument, { instrumentOnPage: true });
    const { ex } = executor(fakeHost(sp.port).host);
    const view = JSON.parse((await ex.run("check_fit_range", {})).text);
    const low = view.low as { verdict: string; findings: string[]; cutD: number };
    expect(low.verdict).toBe("trim");
    expect(low.findings.some((f) => f.startsWith("unresolved-lines:"))).toBe(true);
    expect(view.reflectionsTo).toMatch(/^Reflections down to d 0\.146 Å/);
    const state = JSON.parse((await ex.run("get_state", {})).text);
    expect(state.data.reflectionsTo).toBe(view.reflectionsTo);
  }, 30_000); // Measured: 3.2 s at most on CI (median 2.3 s), 1.3 s locally (11-28 watch list; local on c5c2b0b2).
});

describe("the line's words", () => {
  it("names the width a profile stop fails on, the points left out, and a trim when the window still reaches far below", () => {
    const n = shortDNote({ range: { dMin: 0.3214, dMax: 6, stop: "profile", which: "β", windowD: 0.15, fittedFrom: 0.3214 }, leftOut: 952, leftOutBelow: 0.3214, trim: { d: 0.449, linesBelow: 404, lines: 686 } })!;
    expect(n.warn).toBe(true);
    expect(n.line).toBe("Reflections stop at d 0.321 Å: below it the profile gives β ≤ 0, no peak. 952 points at shorter d are left out of the fit and wR. Lines are resolved down to d 0.449 Å: trimming the window there would fit faster.");
    expect(n.detail).toContain("The 952 points of the fit window below d 0.321 Å are not fitted and not counted in wR, GoF or the point count");
    // Points are left out: the advice on that part of the data is given.
    expect(n.detail).toContain(ADVICE);
    expect(n.detail).toContain("otherwise set the fit window above 0.321 Å. Below d 0.449 Å neighbouring lines");
  });

  it("gives a profile stop's advice only when points are left out: the same stop under a window that starts above it has none", () => {
    const range = { dMin: 0.3214, dMax: 6, stop: "profile", which: "β", windowD: 0.5, fittedFrom: 0.3214 } as const;
    const n = shortDNote({ range, leftOut: 0 })!;
    expect(n.warn).toBe(false);
    expect(n.line).toBe("Reflections stop at d 0.321 Å: below it the profile gives β ≤ 0, no peak.");
    expect(n.detail).toBe("Below d 0.321 Å the peak terms (the instrument file's, or the profile rows') give a non-positive β: no peak is defined there, so no reflection is calculated below it. An instrument file is fitted over the d-range of its standard; below that its terms are an extrapolation.");
    // With points left out, the same stop: every sentence above, and the advice.
    const out = shortDNote({ range: { ...range, windowD: 0.15 }, leftOut: 3, leftOutBelow: 0.3214 })!;
    expect(out.warn).toBe(true);
    expect(out.detail).toBe("Below d 0.321 Å the peak terms (the instrument file's, or the profile rows') give a non-positive β: no peak is defined there, so no reflection is calculated below it. The 3 points of the fit window below d 0.321 Å are not fitted and not counted in wR, GoF or the point count, as the refinement leaves them out. An instrument file is fitted over the d-range of its standard; below that its terms are an extrapolation. To fit that part of the data, use an instrument file calibrated to shorter d; otherwise set the fit window above 0.321 Å.");
    // A trim's detail follows either way.
    const trim = { d: 0.449, linesBelow: 404, lines: 686 };
    expect(shortDNote({ range, leftOut: 0, trim })!.detail).toMatch(/its terms are an extrapolation\. Below d 0\.449 Å neighbouring lines lie less than one line width apart and merge: 404 of the 686 distinct lines in the window are there\./);
    expect(shortDNote({ range, leftOut: 0, trim })!.detail).not.toContain("To fit that part of the data");
  });

  it("the \"?\" of a list that reaches one peak support below the window: the exact text", () => {
    const n = shortDNote({ range: { dMin: 0.399, dMax: 6, stop: "window", windowD: 0.414 }, leftOut: 0 })!;
    expect(n.line).toBe("Reflections down to d 0.399 Å, one peak support below the fit window's edge (0.414 Å).");
    expect(n.detail).toBe(HELP);
    expect(n.warn).toBe(false);
    // The text's "20 peak widths" is the support the list is built with.
    expect(PEAK_WINDOW_FWHM).toBe(20);
    // On the demo's own page, and with a trim's detail after it on the whole pattern.
    expect(shortDNote(shortDReading(session, demo.fitRange))!.detail).toBe(HELP);
    const whole = shortDNote(shortDReading(session, null))!;
    expect(whole.detail.startsWith(`${HELP} Below d 0.`)).toBe(true);
  });

  it("a list the half-d limit ends says so, in the line and in the \"?\", and never \"one peak support below\"", () => {
    const n = shortDNote({ range: { dMin: 0.12535, dMax: 6, stop: "window", windowD: 0.25072, capped: true }, leftOut: 0 })!;
    expect(n.line).toBe("Reflections down to d 0.125 Å, half the fit window's edge (0.251 Å): a full peak support would reach further.");
    expect(n.detail).toBe(HELP_CAPPED);
    expect(n.warn).toBe(false);
    expect(`${n.line} ${n.detail}`).not.toContain("one peak support below");
  });

  it("says where an X-ray list ends and why", () => {
    const n = shortDNote({ range: { dMin: 0.25, dMax: 3, stop: "xray", windowD: 0.2, fittedFrom: 0.2531 }, leftOut: 120, leftOutBelow: 0.2531 })!;
    expect(n.line).toBe("Reflections stop at d 0.250 Å (sin θ/λ = 2.0 Å⁻¹), the end of the X-ray form-factor table. 120 points at shorter d are left out of the fit and wR.");
  });
});

/**
 * The NOMAD example's banks (examples/gata4se8-nomad-300k), as the Data
 * card's chooser lands them (the example's refinement values kept): each at
 * the window its data file stores, on its whole pattern, trimmed where the
 * page suggests, and with the window's short-d edge swept over the data.
 *
 * - A window whose edge lies just above the d where the file's profile stops
 *   giving a peak: every reflection from the edge down to the stop reaches
 *   the edge, so the profile ends the list, and no point is left out.
 * - Bank 2's whole pattern (edge d 0.251 Å): every reflection down to half
 *   the edge's d reaches the edge, so the half-d limit ends the list.
 */
describe("the NOMAD banks", () => {
  const nomad = gata4se8NomadExample();
  const nomadSession = bundledSession(nomad);
  const page: PowderPage = { session: nomadSession, instrument: nomad.instrument, instrumentLoaded: true, result: null, snapshot: snapshotOf(nomadSession) };
  const text = nomadSession.rawData!.text;
  const onBank = (bank: number): { page: PowderPage; window: Window } => {
    if (bank === 4) return { page, window: nomad.fitRange };
    const p = parseGsasHistogramPattern(text, "gata4se8-powder", `bank ${bank}`, { radiation: { kind: "neutron-tof" }, bank });
    const l = landData(page, withPattern(page, p, { name: nomadSession.rawData!.name, text, bank }), `Loaded data, bank ${bank}`, "chooser");
    return { page: l.page, window: l.window! };
  };
  const banks = new Map([1, 2, 3, 4, 5].map((b) => [b, onBank(b)]));
  const sessionOf = (bank: number) => banks.get(bank)!.page.session;
  const stored = (bank: number): Window => banks.get(bank)!.window;
  const reading = (bank: number, window: Window | null): ShortDReading => shortDReading(sessionOf(bank), window)!;
  /** The time of flight (µs) of a d on a bank, with its calibration and zero. */
  const tofOf = (bank: number, d: number): number => {
    const a = appliedPhases(sessionOf(bank))[0]!;
    return a.tof!.difC * d + a.tof!.difA * d * d + a.tof!.difB / d + a.zeroShift;
  };
  /** Does a reflection at d reach the window's short-d edge with one peak support (20 widths of 2.3548σ + γ + 1/α + 1/β)? Null: no peak there. Worked out here, apart from the list's own solver. */
  const reaches = (bank: number, window: Window | null, d: number): boolean | null => {
    const s = sessionOf(bank);
    const a = appliedPhases(s)[0]!;
    if (tofWidthInvalidAt(a, d) !== null) return null;
    const xs = s.pattern.points.map((p) => p.x);
    const xEdge = Math.max(window?.min ?? xs[0]!, xs[0]!);
    const pk = placePeaks(s.pattern, a, [{ d, intensity: 1 }])[0];
    if (!pk?.tof) return null;
    const t = pk.tof;
    return pk.center + PEAK_WINDOW_FWHM * (2.3548 * t.sigma + (t.gamma ?? 0) + 1 / t.alpha + 1 / t.beta) >= xEdge;
  };
  const CAP = "half the fit window's edge";
  const SUPPORT = "one peak support below the fit window's edge";
  /** Windows whose short-d edge lies just above the profile's stop: bank, the edge (µs), the stop's d, its width, the trim's d. */
  const ABOVE_STOP = [[1, 670, "0.441", "σ²", "1.26"], [3, 1590, "0.269", "σ²", "0.825"], [4, 1930, "0.209", "σ²", "0.534"], [5, 2950, "0.266", "β", "0.383"]] as const;

  it("a window that starts just above the profile's stop: the list stops there, no point is left out, and no advice is given", () => {
    for (const [bank, min, stop, which, trimD] of ABOVE_STOP) {
      const window = { min, max: stored(bank).max };
      const r = reading(bank, window);
      expect(r.range.stop, `bank ${bank}`).toBe("profile");
      // The window starts above the stop.
      expect(r.range.windowD).toBeGreaterThan(r.range.dMin);
      expect(r.leftOut, `bank ${bank}`).toBe(0);
      const n = shortDNote(r)!;
      expect(n.warn).toBe(false);
      expect(n.line, `bank ${bank}`).toBe(`Reflections stop at d ${stop} Å: below it the profile gives ${which} ≤ 0, no peak. Lines are resolved down to d ${trimD} Å: trimming the window there would fit faster.`);
      expect(n.detail.startsWith(`Below d ${stop} Å the peak terms (the instrument file's, or the profile rows') give a non-positive ${which}: no peak is defined there, so no reflection is calculated below it. An instrument file is fitted over the d-range of its standard; below that its terms are an extrapolation. Below d ${trimD} Å neighbouring lines lie less than one line width apart and merge:`), `bank ${bank}`).toBe(true);
      // What the Agent reads (the line and the "?", a trim being suggested) has no advice on data that are not there.
      const told = shortDText(r)!;
      expect(told).not.toContain("To fit that part of the data");
      expect(told).not.toContain("instrument file calibrated to shorter d");
      expect(told).not.toContain("set the fit window above");
    }
  });

  it("the whole patterns reach below the stop: points are left out, and the advice is given", () => {
    for (const [bank, stop, leftOut] of [[1, "0.441", 264], [3, "0.269", 636], [4, "0.209", 545], [5, "0.266", 892]] as const) {
      const r = reading(bank, null);
      expect(r.range.stop, `bank ${bank}`).toBe("profile");
      // The window reaches below the stop.
      expect(r.range.windowD).toBeLessThan(r.range.dMin);
      expect(r.leftOut, `bank ${bank}`).toBe(leftOut);
      const n = shortDNote(r)!;
      expect(n.warn).toBe(true);
      expect(n.line.startsWith(`Reflections stop at d ${stop} Å: below it the profile gives ${bank === 5 ? "β" : "σ²"} ≤ 0, no peak. ${leftOut} points at shorter d are left out of the fit and wR.`), `bank ${bank}`).toBe(true);
      expect(n.detail).toContain(`The ${leftOut} points of the fit window below d ${stop} Å are not fitted and not counted in wR, GoF or the point count, as the refinement leaves them out. An instrument file is fitted over the d-range of its standard; below that its terms are an extrapolation. ${ADVICE} ${stop} Å.`);
      expect(shortDText(r)!).toContain(`${ADVICE} ${stop} Å.`);
    }
  });

  it("get_state and check_fit_range on bank 5: the stop without the advice under a window that starts above it; with it on the whole pattern", async () => {
    const b = banks.get(5)!;
    const sp = sessionPort(b.page.session, b.page.instrument, { instrumentOnPage: true });
    const { ex } = executor(fakeHost(sp.port).host);
    const window = { min: 2950, max: b.window.max };
    sp.port.setFitRange(window);
    const at = JSON.parse((await ex.run("get_state", {})).text).data.reflectionsTo as string;
    expect(at).toBe(shortDText(reading(5, window)));
    expect(at.startsWith("Reflections stop at d 0.266 Å: below it the profile gives β ≤ 0, no peak. Lines are resolved down to d 0.383 Å")).toBe(true);
    expect(at).not.toContain("To fit that part of the data");
    expect(at).not.toContain("set the fit window above");
    expect(JSON.parse((await ex.run("check_fit_range", {})).text).reflectionsTo).toBe(at);
    sp.port.setFitRange(null);
    const whole = JSON.parse((await ex.run("get_state", {})).text).data.reflectionsTo as string;
    expect(whole).toBe(shortDText(reading(5, null)));
    expect(whole).toContain(`${ADVICE} 0.266 Å.`);
    expect(JSON.parse((await ex.run("check_fit_range", {})).text).reflectionsTo).toBe(whole);
    // At its stored window the list ends on a support, above the stop: one line, no "?" for the Agent, nothing about the stop.
    sp.port.setFitRange(b.window);
    expect(JSON.parse((await ex.run("get_state", {})).text).data.reflectionsTo).toBe("Reflections down to d 0.368 Å, one peak support below the fit window's edge (0.404 Å).");
  }, 60_000);

  it("bank 2's whole pattern: the half-d limit ends the list, and the line and the \"?\" say so", () => {
    const r = reading(2, null);
    expect(r.range.stop).toBe("window");
    expect(r.range.capped).toBe(true);
    expect(tofListStart(sessionOf(2).pattern, appliedPhases(sessionOf(2))[0]!).end).toBe("limit");
    expect(r.leftOut).toBe(0);
    // Half the edge's d, rounded down on the list's 10⁻⁴ grid in ln d: what "half" in the line says.
    expect(r.range.windowD).toBeCloseTo(0.25086, 5);
    expect(r.range.dMin).toBeLessThanOrEqual(0.5 * r.range.windowD);
    expect(r.range.dMin).toBeGreaterThan(0.5 * r.range.windowD * (1 - 1e-4));
    // The reason: the reflection at half the edge's d still reaches the edge, and so do those 1 % and 10 % below it.
    for (const f of [0.5, 0.495, 0.45]) expect(reaches(2, null, f * r.range.windowD), `${f}`).toBe(true);
    const n = shortDNote(r)!;
    expect(n.line).toBe("Reflections down to d 0.125 Å, half the fit window's edge (0.251 Å): a full peak support would reach further. Lines are resolved down to d 1.08 Å: trimming the window there would fit faster.");
    expect(n.detail.startsWith(`${HELP_CAPPED} Below d 1.08 Å neighbouring lines lie less than one line width apart and merge:`)).toBe(true);
    expect(shortDText(r)!).not.toContain(SUPPORT);
  });

  it("the stored windows, the whole patterns and the trimmed pages: each line, and the cap's reason only on bank 2's whole pattern", () => {
    const line = (bank: number, window: Window | null): string => shortDNote(reading(bank, window))!.line.replace(/ Lines are resolved down to .*$/, "");
    // Stored windows: every list ends where a support just reaches the edge.
    expect(line(1, stored(1))).toBe("Reflections down to d 0.577 Å, one peak support below the fit window's edge (0.875 Å).");
    expect(line(2, stored(2))).toBe("Reflections down to d 0.308 Å, one peak support below the fit window's edge (0.489 Å).");
    expect(line(3, stored(3))).toBe("Reflections down to d 0.292 Å, one peak support below the fit window's edge (0.357 Å).");
    expect(line(4, stored(4))).toBe("Reflections down to d 0.293 Å, one peak support below the fit window's edge (0.331 Å).");
    expect(line(5, stored(5))).toBe("Reflections down to d 0.368 Å, one peak support below the fit window's edge (0.404 Å).");
    expect(shortDNote(reading(2, stored(2)))!.detail.startsWith(`${HELP} Below d 1.05 Å`)).toBe(true);
    expect(shortDNote(reading(5, stored(5)))!.detail).toBe(HELP);
    // Whole patterns: the profile's stop, but for bank 2.
    expect(line(1, null)).toBe("Reflections stop at d 0.441 Å: below it the profile gives σ² ≤ 0, no peak. 264 points at shorter d are left out of the fit and wR.");
    expect(line(2, null)).toBe("Reflections down to d 0.125 Å, half the fit window's edge (0.251 Å): a full peak support would reach further.");
    expect(line(3, null)).toBe("Reflections stop at d 0.269 Å: below it the profile gives σ² ≤ 0, no peak. 636 points at shorter d are left out of the fit and wR.");
    expect(line(4, null)).toBe("Reflections stop at d 0.209 Å: below it the profile gives σ² ≤ 0, no peak. 545 points at shorter d are left out of the fit and wR.");
    expect(line(5, null)).toBe("Reflections stop at d 0.266 Å: below it the profile gives β ≤ 0, no peak. 892 points at shorter d are left out of the fit and wR.");
    // Trimmed where the page suggests (the stored window's short-d edge moved to the trim's d): a support ends each list, and
    // the reflection at half the edge's d does not reach the edge, so no page gives the cap's reason. Banks 1 and 2 are the
    // pages where an earlier flag gave it wrongly.
    for (const [bank, said] of [
      [1, "Reflections down to d 0.753 Å, one peak support below the fit window's edge (1.24 Å)."],
      [2, "Reflections down to d 0.708 Å, one peak support below the fit window's edge (1.05 Å)."],
      [3, "Reflections down to d 0.564 Å, one peak support below the fit window's edge (0.745 Å)."],
      [4, "Reflections down to d 0.442 Å, one peak support below the fit window's edge (0.506 Å)."],
    ] as const) {
      const trim = reading(bank, stored(bank)).trim!;
      const window = { min: tofOf(bank, trim.d), max: stored(bank).max };
      const r = reading(bank, window);
      expect(r.range.capped, `bank ${bank}`).toBeUndefined();
      expect(reaches(bank, window, 0.5 * r.range.windowD), `bank ${bank}`).toBe(false);
      expect(shortDNote(r)!.line, `bank ${bank}`).toBe(said);
      expect(shortDNote(r)!.detail, `bank ${bank}`).toBe(HELP);
      expect(shortDText(r)!, `bank ${bank}`).toBe(said);
    }
    expect(reading(5, stored(5)).trim).toBeUndefined();
  }, 60_000);

  it("the window's edge swept over each bank: the cap's reason exactly where the half-d limit ends the list, and true there", () => {
    const N = 60;
    const capped: Record<number, number[]> = { 1: [], 2: [], 3: [], 4: [], 5: [] };
    let pages = 0;
    for (const bank of [1, 2, 3, 4, 5]) {
      const s = sessionOf(bank);
      const a = appliedPhases(s)[0]!;
      const xs = s.pattern.points.map((p) => p.x);
      const lo = xs[0]!;
      const hi = xs[xs.length - 1]!;
      for (let i = 0; i < N; i++) {
        const window = { min: lo * Math.pow((0.6 * hi) / lo, i / (N - 1)), max: hi };
        const r = reading(bank, window);
        const at = `bank ${bank}, edge ${window.min.toFixed(1)} µs`;
        const told = shortDText(r)!;
        const note = shortDNote(r)!;
        // What ended the list, by the list's own solver.
        const end = tofListStart(s.pattern, a, window).end;
        const limit = r.range.stop === "window" && end === "limit";
        // The cap's line and its "?" exactly where the limit ends the list; "one peak support below" on every other list that reaches its window.
        expect(told.includes(CAP), at).toBe(limit);
        expect(told.includes("a full peak support would reach further"), at).toBe(limit);
        expect(note.detail.startsWith(HELP_CAPPED), at).toBe(limit);
        expect(told.includes(SUPPORT), at).toBe(r.range.stop === "window" && !limit);
        expect(note.detail.startsWith(HELP), at).toBe(r.range.stop === "window" && !limit);
        expect(r.range.capped === true, at).toBe(limit);
        if (r.range.stop !== "window") expect(note.line.startsWith("Reflections stop at d "), at).toBe(true);
        // The advice exactly where points are left out.
        expect(note.detail.includes("To fit that part of the data"), at).toBe(r.range.stop === "profile" && r.leftOut > 0);
        const half = 0.5 * r.range.windowD;
        if (limit) {
          // The reason is true: the list ends at half the edge's d, and the reflection there reaches the edge (worked out here, apart from the solver).
          expect(r.range.dMin, at).toBeLessThanOrEqual(half);
          expect(r.range.dMin, at).toBeGreaterThan(half * (1 - 1e-4));
          expect(reaches(bank, window, half), at).toBe(true);
          expect(reaches(bank, window, 0.75 * r.range.windowD), at).toBe(true);
          capped[bank]!.push(i);
        } else if (r.range.stop === "window") {
          // A support ends the list above half the edge's d: the reflection 1 % below the list's start does not reach the edge.
          expect(r.range.dMin, at).toBeGreaterThan(half);
          expect(reaches(bank, window, 0.99 * r.range.dMin), at).not.toBe(true);
          // Banks 1 to 4: nor does the one at half the edge's d. (Bank 5 has reflections just above its β stop whose support runs away; they are not listed.)
          if (bank !== 5) expect(reaches(bank, window, half), at).not.toBe(true);
        }
        pages++;
      }
    }
    expect(pages).toBe(5 * N);
    // The limit ends the list at bank 2's short-d edges (d 0.251 to 0.363 Å) and at bank 1's longest (d above 5.4 Å): nowhere on banks 3 to 5.
    expect(capped[2]).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(capped[1]!.length).toBeGreaterThan(0);
    expect(Math.min(...capped[1]!)).toBeGreaterThan(50);
    expect([capped[3], capped[4], capped[5]]).toEqual([[], [], []]);
  }, 60_000);
});
