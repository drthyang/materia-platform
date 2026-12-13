/**
 * Peaks drawn with the axial asymmetry outside its accurate domain (the
 * owner's decision, 2026-12-12; THY-88 item 4): one line in the fit report
 * and in the Agent's refine and diagnose_fit, "N peaks lie outside the
 * accurate asymmetry domain", from one place (core/workflow/asymmetryDomain.ts).
 * Shown only when N > 0; no peak is named.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseCif } from "@/parsers/cif";
import { parseInstrumentParameters } from "@/parsers/instrument";
import { parsePowderData } from "@/parsers/powderData";
import { generateReflections } from "@/core/diffraction/reflections";
import { reportHtml } from "@/core/export/report";
import { frozenReportMarkdown } from "@/core/export/reportMarkdownFrozen";
import { asymmetryDomainCount, asymmetryDomainLine, asymmetryDomainNote } from "@/core/workflow/asymmetryDomain";
import type { StructureModel } from "@/core/crystal/types";
import type { PowderPattern } from "@/core/diffraction/types";
import type { Session } from "@/app/powderSession";
import { openedPage, withCorrections, type PowderPage } from "@/app/powderPage";
import { executor, fakeHost, sessionPort } from "@/testSupport/agentHeadless";
import { exampleMagnetic } from "@/examples/mn3gaMagnetic";
import { LIVE_TOOLS } from "@/agent/tools";

const DIR = resolve(__dirname, "../../examples/mcp");
const read = (name: string): string => readFileSync(resolve(DIR, name), "utf8");
const DATA = { name: "mn3ga_30k_sim.xye", text: read("mn3ga_30k_sim.xye") };
const INSTRUMENT = { name: "mn3ga_30k.instprm", text: read("mn3ga_30k.instprm") };
const WAVELENGTH = 1.54;
const structure = (): StructureModel => ({ ...parseCif(read("mn3ga_30k_nuclear.cif"), "loaded"), id: "loaded" });
const pattern = (): PowderPattern => parsePowderData(DATA.text, { id: "loaded-powder", name: DATA.name, xUnit: "twoTheta", radiation: { kind: "neutron", wavelength: WAVELENGTH } });
/** Example 3 as a user loads it: 2θ 5–130°, the instrument file's SH/L 0.002, so the asymmetry is on. */
const opened = (): PowderPage => openedPage(structure(), parseInstrumentParameters(INSTRUMENT.text), pattern(), { instrument: INSTRUMENT, data: DATA });
const pageOf = (s: Session, fitRange: { min: number; max: number } | null = null) => ({
  structure: s.structure, extraPhases: s.extraPhases, pattern: s.pattern, parameters: s.powderParams, bindings: s.powderBindings, magnetic: s.magnetic ?? null, fitRange,
});
/** The model's reflections with 2θ in [from, to], from Bragg's law alone (zero shift 0, the cell as loaded). */
function reflectionsBetween(s: Session, from: number, to: number, where: (twoTheta: number) => boolean = () => true): number {
  const twoTheta = (d: number): number => (2 * Math.asin(WAVELENGTH / (2 * d)) * 180) / Math.PI;
  const dOf = (tt: number): number => WAVELENGTH / (2 * Math.sin((tt * Math.PI) / 360));
  return generateReflections(s.structure.cell, s.structure.spaceGroup, dOf(to) * 0.999, dOf(from) * 1.001)
    .filter((r) => twoTheta(r.d) >= from && twoTheta(r.d) <= to && where(twoTheta(r.d))).length;
}
const parse = (text: string): Record<string, unknown> => JSON.parse(text) as Record<string, unknown>;

describe("peaks outside the accurate asymmetry domain: the count", () => {
  it("counts the peaks at 2θ ≥ 90° drawn with the asymmetry on, and none with it off", () => {
    const p = opened();
    expect(p.session.corrections).toEqual({ asymmetry: true });
    const above = reflectionsBetween(p.session, 90, 130);
    expect(above).toBeGreaterThan(10);
    // S/L = H/L = 0.001 on peaks 0.3° wide: below 90° every peak is inside (R ≤ 256 Γ, tan 2θ ≥ S/L + H/L).
    expect(asymmetryDomainCount(pageOf(p.session))).toBe(above);
    expect(asymmetryDomainNote(pageOf(p.session))).toBe(`${above} peaks lie outside the accurate asymmetry domain`);
    const off = withCorrections(p.session, { asymmetry: false }, p.instrument);
    expect(asymmetryDomainCount(pageOf(off))).toBe(0);
    expect(asymmetryDomainNote(pageOf(off))).toBeNull();
  });

  it("counts only the peaks inside the fit window", () => {
    const s = opened().session;
    expect(asymmetryDomainNote(pageOf(s, { min: 5, max: 89 }))).toBeNull();
    expect(asymmetryDomainCount(pageOf(s, { min: 5, max: 110 }))).toBe(reflectionsBetween(s, 90, 110));
    expect(asymmetryDomainCount(pageOf(s, { min: 100, max: 130 }))).toBe(reflectionsBetween(s, 100, 130));
  });

  it("counts the low-angle peaks outside the domain: tan 2θ < S/L + H/L, S/L or H/L over 0.2, a tail over 256 Γ", () => {
    const p = opened();
    const withAsym = (sl: number, extra: Record<string, number> = {}): Session => ({
      ...p.session,
      powderParams: p.session.powderParams.map((r) => (r.kind === "asymSL" ? { ...r, value: sl } : r.id in extra ? { ...r, value: extra[r.id]! } : r)),
    });
    const window = { min: 5, max: 89 };
    // S/L = H/L = 0.2: tan 2θ < 0.4 below 2θ = 21.80°. Above it the tail is under 256 Γ (Γ about 0.3°).
    const s = withAsym(0.2);
    expect(asymmetryDomainCount(pageOf(s, window))).toBe(reflectionsBetween(s, 5, 21.8));
    expect(reflectionsBetween(s, 5, 21.8)).toBeGreaterThan(0);
    // S/L = H/L = 0.21, over 0.2 (a value typed in past the bound): every peak.
    expect(asymmetryDomainCount(pageOf(withAsym(0.21), window))).toBe(reflectionsBetween(s, 5, 89));
    // Peaks 10⁻⁴° wide (U, V, W and the Lorentzian at 0: the engine's floor) at S/L = H/L = 0.01:
    // the tail R = 2θ − 2φ_min, eq (4), is over 256 Γ = 0.0256° at low angle only.
    const sharp = withAsym(0.01, Object.fromEntries(p.session.powderParams.filter((r) => /^profile[UVWXY]$/.test(r.kind)).map((r) => [r.id, 0])));
    const rad = Math.PI / 180;
    const tail = (tt: number): number => tt - Math.acos(Math.cos(tt * rad) * Math.hypot(1, 0.02)) / rad;
    const long = reflectionsBetween(s, 5, 89, (tt) => tail(tt) > 256e-4);
    expect(long).toBeGreaterThan(0);
    expect(long).toBeLessThan(reflectionsBetween(s, 5, 89));
    expect(asymmetryDomainCount(pageOf(sharp, window))).toBe(long);
    // Both 0: no asymmetry is drawn, and nothing is outside, above 90° included.
    expect(asymmetryDomainCount(pageOf(withAsym(0)))).toBe(0);
  });

  it("counts a magnetic line on a nuclear reflection once (k = 0), and one on no nuclear reflection as a peak of its own", () => {
    const p = opened();
    const nuclear = asymmetryDomainCount(pageOf(p.session));
    const { magnetic } = exampleMagnetic();
    // k = 0: every magnetic line is at a lattice point G; those on an allowed nuclear reflection are that peak.
    const k0 = asymmetryDomainCount({ ...pageOf(p.session), magnetic });
    // P2₁/m: 0 k 0 with k odd is absent for the nuclei, and a magnetic line may stand there.
    expect(k0).toBeGreaterThanOrEqual(nuclear);
    expect(k0).toBeLessThan(nuclear + 10);
    // k = (½, 0, 0): no satellite is on a nuclear reflection, so each with intensity is a peak.
    const half = asymmetryDomainCount({ ...pageOf(p.session), magnetic: { ...magnetic, propagation: [[0.5, 0, 0]] } });
    expect(half).toBeGreaterThan(nuclear + 10);
  });

  it("says one peak in the singular, and nothing for none", () => {
    expect(asymmetryDomainLine(0)).toBeNull();
    expect(asymmetryDomainLine(1)).toBe("1 peak lies outside the accurate asymmetry domain");
    expect(asymmetryDomainLine(7)).toBe("7 peaks lie outside the accurate asymmetry domain");
  });
});

describe("peaks outside the accurate asymmetry domain: one line in the report and in the Agent's output", () => {
  it("is a limitation of the fit report, the same line in refine's and diagnose_fit's answers", async () => {
    const p = opened();
    const line = `${reflectionsBetween(p.session, 90, 130)} peaks lie outside the accurate asymmetry domain`;
    const { port } = sessionPort(p.session, p.instrument, { instrumentOnPage: true });
    const { ex } = executor(fakeHost(port).host, true);
    const refined = parse((await ex.run("refine", {})).text);
    expect(refined.refined).toBe(true);
    expect(refined.asymmetryDomain).toBe(line);
    expect(parse((await ex.run("diagnose_fit", {})).text).asymmetryDomain).toBe(line);
    const input = port.reportInput!();
    expect(input.limitations?.map((l) => l.text)).toContain(line);
    expect(input.limitations?.find((l) => l.text === line)?.detail).toBeUndefined();
    expect(input.warnings).toContain(line);
    // One line each, no peak named.
    expect(frozenReportMarkdown(input)).toContain(`> ⚠ ${line}`);
    expect(reportHtml(input)).toContain(`${line}.`);
    expect(reportHtml(input).split(line).length - 1).toBe(1);
  });

  it("is described where the Agent reads it: refine's and diagnose_fit's tool descriptions, and docs/AGENT_TOOLS.md", () => {
    const description = (name: string): string => LIVE_TOOLS.find((t) => t.name === name)!.description;
    // diagnose_fit (powder only) carries the range; refine, which the PDF page's tool list holds too, one short sentence.
    expect(description("refine")).toContain("On powder, `asymmetryDomain`, when present, counts the peaks outside the axial asymmetry's accurate range (diagnose_fit says what that range is).");
    expect(description("diagnose_fit")).toContain("`asymmetryDomain` says in one line how many peaks inside the fit window lie outside the range the asymmetric peak is accurate in (2θ < 90°, a tail up to 256 peak widths long, S/L and H/L ≤ 0.2, tan 2θ ≥ S/L + H/L; above 90° no tail is drawn); refine gives the same line, and it is absent when there are none.");
    const doc = readFileSync(resolve(__dirname, "../../docs/AGENT_TOOLS.md"), "utf8");
    expect(doc.split("`asymmetryDomain`").length - 1).toBeGreaterThanOrEqual(2);
  });

  it("is not there when the fit window holds no such peak, or the asymmetry is off", async () => {
    const p = opened();
    const { port } = sessionPort(p.session, p.instrument, { instrumentOnPage: true });
    const { ex } = executor(fakeHost(port).host, true);
    await ex.run("set_fit_range", { min: 5, max: 89 });
    expect("asymmetryDomain" in parse((await ex.run("refine", {})).text)).toBe(false);
    expect("asymmetryDomain" in parse((await ex.run("diagnose_fit", {})).text)).toBe(false);
    expect(JSON.stringify(port.reportInput!())).not.toContain("accurate asymmetry domain");
    await ex.run("set_fit_range", { min: 5, max: 130 });
    await ex.run("set_corrections", { asymmetry: false });
    expect("asymmetryDomain" in parse((await ex.run("refine", {})).text)).toBe(false);
    expect("asymmetryDomain" in parse((await ex.run("diagnose_fit", {})).text)).toBe(false);
    expect(JSON.stringify(port.reportInput!())).not.toContain("accurate asymmetry domain");
  });
});
