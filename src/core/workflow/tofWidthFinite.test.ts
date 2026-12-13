import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import type { PowderPattern } from "@/core/diffraction/types";
import type { InstrumentParameters } from "@/core/diffraction/instrument";
import type { RefinementParameter } from "@/core/refinement/types";
import { parseCif } from "@/parsers/cif";
import { parseInstrumentParameters } from "@/parsers/instrument";
import { buildPowderSpec } from "@/app/powderSpec";
import { applyParameters } from "@/core/workflow/apply";
import { resolveTies } from "@/core/refinement/constraints";
import { buildPowderProblem, reflectionRange, tofWidthFaultAt, tofWidthInvalidAt, tofWidthProblems, tofWidthsAt } from "@/core/workflow/powder";
import { tofWidthNote } from "@/app/tofWidthNote";
import { shortDNote } from "@/app/shortD";

/**
 * A TOF peak width the peak function has no finite value for is no width
 * (THY-88 item 6c, the review of PR #254, finding 4): finite coefficients of
 * an instrument file can overflow where the profile is evaluated, and the
 * width check tested `> 0` only, which +Infinity passes; short of the
 * overflow, a finite σ² can be too large for the peak function, and the
 * calculated pattern was NaN.
 *
 * Synthetic files, invented numbers.
 */
const T = 30_000;
const structure = parseCif((JSON.parse(readFileSync("src/testSupport/gsasPrmPattern.json", "utf8")) as { provenance: { structure: { cif: string } } }).provenance.structure.cif, "si");
const valuesOf = (params: readonly RefinementParameter[]): Record<string, number> => Object.fromEntries(params.map((p) => [p.id, p.value]));

/** The review's file: function 3, alp 1, bet-0 0.02, bet-1 0.003, and the PRCF12 row given. */
const prm = (prcf12: string, prcf11 = "1 .02 .003 0"): string => [
  "INS   HTYPE   PNTR",
  "INS  1 ICONS  20000 0 0",
  "INS  1BNKPAR  3 150",
  "INS  1PRCF1   3 8",
  `INS  1PRCF11  ${prcf11}`,
  `INS  1PRCF12  ${prcf12}`,
].join("\n") + "\n";

/** A pattern over d = dLo … dHi on the instrument, and the model applied at the page's starting rows. */
function pageOn(inst: InstrumentParameters, dLo = 0.6, dHi = 3) {
  if (inst.kind !== "tof") throw new Error("TOF expected");
  const tof = (d: number): number => (inst.zero ?? 0) + inst.difC * d + (inst.difA ?? 0) * d * d;
  const lo = tof(dLo), hi = tof(dHi), n = 600;
  const pattern = { id: "p", name: "p", xUnit: "tof", radiation: { kind: "neutron-tof" }, points: Array.from({ length: n }, (_, i) => ({ x: lo * (hi / lo) ** (i / (n - 1)), yObs: 100, sigma: 10 })) } as PowderPattern;
  const spec = buildPowderSpec(structure, pattern, inst, true, 1);
  const applied = applyParameters(structure, spec.bindings, resolveTies(spec.params, valuesOf(spec.params)));
  return { pattern, spec, applied };
}

describe("a TOF width out of the peak function's range is no width", () => {
  it("sig-1 = 1e308 (finite, read): σ² overflows at d = 2 Å and is invalid, named as out of range", () => {
    const inst = parseInstrumentParameters(prm("1e308 2 0 0"));
    expect(inst.kind === "tof" && inst.sig1).toBe(1e308);
    const { applied } = pageOn(inst);
    const w = tofWidthsAt(applied, 2);
    expect(w.sig2).toBe(Infinity);
    expect(w.invalid).toBe("σ²");
    expect(w.notFinite).toBe(true);
    expect(tofWidthInvalidAt(applied, 2)).toBe("σ²");
    expect(tofWidthFaultAt(applied, 2)).toEqual({ which: "σ²", notFinite: true });
  }, T);

  it("no peak is drawn there, the calculated pattern stays finite, and the card and get_state say which width and why", () => {
    const inst = parseInstrumentParameters(prm("1e308 2 0 0"));
    const { pattern, spec, applied } = pageOn(inst);
    const problems = tofWidthProblems(pattern, applied);
    // The whole of the data's range: σ² = Infinity above d 1.34 Å, finite and beyond the peak function below it.
    expect(problems).toEqual([{ which: "σ²", notFinite: true, dMin: 0.6, dMax: expect.closeTo(3, 9) as number }]);
    expect(tofWidthsAt(applied, 1)).toMatchObject({ sig2: 1e308, invalid: "σ²", notFinite: true });
    const y = buildPowderProblem(structure, pattern, spec.params, spec.bindings, spec.profile).calculate(valuesOf(spec.params));
    expect(y.every(Number.isFinite)).toBe(true);
    const note = tofWidthNote({ structure, pattern, powderParams: spec.params, powderBindings: spec.bindings })!;
    expect(note.line).toMatch(/^The instrument file gives no peak width for d 0\.600–3\.00 Å \(σ² out of range\): /);
    expect(note.detail).toContain("A width the peak function has no finite value for (σ² here: not a finite number, or too large to evaluate) defines no peak either.");
    // Every reflection is below the stop: the short-d line names the same case.
    const range = reflectionRange(pattern, applied);
    expect(range).toMatchObject({ stop: "profile", which: "σ²", notFinite: true });
    expect(shortDNote({ range, leftOut: 0 } as Parameters<typeof shortDNote>[0])!.line).toContain("below it the profile gives σ² out of range, no peak.");
  }, T);

  it("whatever a finite sig-1 is, the calculated pattern is finite: a peak is drawn or the width is named", () => {
    for (const sig1 of ["1e10", "1e40", "1e80", "1e120", "1e160", "1e200", "1e240", "1e280", "1e300", "1e307", "1.7e308"]) {
      const { pattern, spec, applied } = pageOn(parseInstrumentParameters(prm(`${sig1} 2 0 0`)));
      const y = buildPowderProblem(structure, pattern, spec.params, spec.bindings, spec.profile).calculate(valuesOf(spec.params));
      expect(y.every(Number.isFinite), `sig-1 = ${sig1}`).toBe(true);
      for (const d of [0.6, 1, 2, 3]) {
        const w = tofWidthsAt(applied, d);
        if (!w.invalid) continue;
        expect(w, `sig-1 = ${sig1}, d = ${d}`).toMatchObject({ invalid: "σ²", notFinite: true });
      }
    }
  }, T);

  it("a rise that overflows (alp = 1e308, d < 1 Å) and a Lorentzian width that does (X = 1e308) are invalid too", () => {
    const rise = pageOn(parseInstrumentParameters(prm("100 2 0 0", "1e308 .02 .003 0"))).applied;
    expect(tofWidthsAt(rise, 0.5)).toMatchObject({ alpha: Infinity, invalid: "α", notFinite: true });
    // Finite at d = 2 Å (α = 5e307 µs⁻¹) and still beyond the peak function: named, and no NaN in the pattern.
    expect(tofWidthsAt(rise, 2)).toMatchObject({ alpha: 5e307, invalid: "α", notFinite: true });
    const lorentz = pageOn(parseInstrumentParameters("#GSAS-II instrument parameter file\nType:PNT\ndifC:20000\nZero:0\nalpha:1\nbeta-0:0.02\nbeta-1:0.003\nsig-1:100\nX:1e308\n")).applied;
    const w = tofWidthsAt(lorentz, 2);
    expect(w.gammaAsGiven).toBe(Infinity);
    expect(w).toMatchObject({ invalid: "γ", notFinite: true });
    // X = 1e300: γ finite at d = 2 Å, and too large for the peak function.
    const large = pageOn(parseInstrumentParameters("#GSAS-II instrument parameter file\nType:PNT\ndifC:20000\nZero:0\nalpha:1\nbeta-0:0.02\nbeta-1:0.003\nsig-1:100\nX:1e300\n"));
    expect(tofWidthsAt(large.applied, 2)).toMatchObject({ invalid: "γ", notFinite: true });
    for (const page of [pageOn(parseInstrumentParameters(prm("100 2 0 0", "1e308 .02 .003 0"))), large]) {
      const y = buildPowderProblem(structure, page.pattern, page.spec.params, page.spec.bindings, page.spec.profile).calculate(valuesOf(page.spec.params));
      expect(y.every(Number.isFinite)).toBe(true);
    }
  }, T);

  it("a width that is not positive is invalid as before, with no not-finite mark; a valid one has neither", () => {
    const negative = pageOn(parseInstrumentParameters(prm("-100 0 0 0"))).applied;
    const w = tofWidthsAt(negative, 2);
    expect(w.invalid).toBe("σ²");
    expect("notFinite" in w).toBe(false);
    expect(tofWidthFaultAt(negative, 2)).toEqual({ which: "σ²" });
    const valid = pageOn(parseInstrumentParameters(prm("100 2 0 0")));
    const ok = tofWidthsAt(valid.applied, 2);
    expect(ok.invalid).toBeNull();
    expect("notFinite" in ok).toBe(false);
    expect(tofWidthProblems(valid.pattern, valid.applied)).toEqual([]);
    expect("notFinite" in reflectionRange(valid.pattern, valid.applied)).toBe(false);
  }, T);
});
