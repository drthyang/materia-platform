/**
 * Task 045 (the owner's decision, 2026-12-22): a constant-wavelength FullProf
 * `.irf` gives U V W X Y Z on one line, and the reader kept U, V, W only, so a
 * page loaded with one started from a Lorentzian X = 1 of its own. Now
 * FullProf's X (strain, × tanθ) is the page's Y, its Y (size, × 1/cosθ) the
 * page's X, each × 100 (degrees → centidegrees); a Z other than 0 is read and
 * named "Not used" (the page has no constant Lorentzian term). Invented files.
 */
import { describe, expect, it } from "vitest";
import { parseInstrumentFile } from "@/parsers/instrument";
import { unusedNote } from "@/app/bankChoice";
import { buildPowderSpec } from "@/app/powderSpec";
import { applyParameters } from "@/core/workflow/apply";
import { exampleStructure } from "@/examples/mn3ga";
import type { PowderPattern } from "@/core/diffraction/types";

const irf = (row: string): string => ["A made-up diffractometer", "JOBT NEUT", "WAVE 1.594 1.594 0.0", "!  U V W X Y Z", ` ${row}`].join("\n") + "\n";
const bankOf = (row: string) => parseInstrumentFile(irf(row)).banks[0]!;

describe("task 045: a constant-wavelength .irf's Lorentzian", () => {
  it("FullProf's X (strain) is the page's y, its Y (size) the page's x, × 100; Z on the extras where it is not 0", () => {
    const b = bankOf("0.25 -0.30 0.20 0.012 0.034 0.005");
    expect(b.parameters).toMatchObject({ kind: "constantWavelength", u: 0.25 * 1e4, v: -0.3 * 1e4, w: 0.2 * 1e4, x: 0.034 * 100, y: 0.012 * 100 });
    expect(b.extras.lorentzZ).toBe(0.005 * 100);
    expect(unusedNote(b, "isotropic")!.line).toBe("Not used: Lorentzian Z.");
    const zeroZ = bankOf("0.25 -0.30 0.20 0.012 0.034 0");
    expect(zeroZ.extras.lorentzZ).toBeUndefined();
    expect(unusedNote(zeroZ, "isotropic")).toBeNull();
  });

  it("the page's Lorentzian width is FullProf's own, H_L = X·tanθ + Y/cosθ (degrees), at every angle", () => {
    const [X, Y] = [0.012, 0.034];
    const b = bankOf(`0.25 -0.30 0.20 ${X} ${Y} 0`);
    const pattern: PowderPattern = { id: "p", name: "p", xUnit: "twoTheta", radiation: { kind: "neutron", wavelength: 1.594 }, wavelength: 1.594, points: Array.from({ length: 1401 }, (_, i) => ({ x: 10 + i * 0.1, yObs: 1, sigma: 1 })) };
    const spec = buildPowderSpec(exampleStructure(), pattern, b.parameters);
    // A fresh load starts from the file's X and Y (it started from X = 1, Y = 0).
    expect(spec.params.find((p) => p.kind === "profileX")!.value).toBeCloseTo(Y * 100, 12);
    expect(spec.params.find((p) => p.kind === "profileY")!.value).toBeCloseTo(X * 100, 12);
    const a = applyParameters(exampleStructure(), spec.bindings, Object.fromEntries(spec.params.map((p) => [p.id, p.value])));
    for (const twoTheta of [20, 60, 100, 140]) {
      const t = (twoTheta / 2) * (Math.PI / 180);
      const page = (a.lorentzian!.x / Math.cos(t) + a.lorentzian!.y * Math.tan(t)) / 100;
      expect(page, `${twoTheta}°`).toBeCloseTo(X * Math.tan(t) + Y / Math.cos(t), 12);
    }
  });

  it("a row of three values gives no Lorentzian, and the page keeps its own start", () => {
    const b = parseInstrumentFile(["A made-up diffractometer", "JOBT NEUT", "WAVE 1.594 1.594 0.0", " 0.25 -0.30 0.20"].join("\n") + "\n").banks[0]!;
    expect(b.parameters).not.toHaveProperty("x");
    expect(b.parameters).not.toHaveProperty("y");
  });
});
