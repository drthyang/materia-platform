import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect } from "vitest";
import { build_pdf_model, parse_structure } from "@/mcp/tools";
import { pdfCurves } from "@/core/workflow/pdf";
import { B2_P4MM_CIF, FIT_RANGE } from "@/testSupport/xiBenchmark";
import type { PdfPattern } from "@/core/diffraction/types";

/**
 * The Qmax termination against the exact band limit, on a G(r) with Bragg
 * weight near Qmax (THY-130).
 *
 * The case is the ξ benchmark's B2 toy at its true values: cubic Ni/Fe,
 * a = 2.9 Å, U = 0.005 Å², neutron, Qdamp 0.03, Qbroad 0.01 Å⁻¹, Qmax 25 Å⁻¹,
 * step 0.01 Å. Strong reflections sit at 24.89 and 25.08 Å⁻¹, on either side
 * of Qmax, so the image term K(r + r′) of
 *
 *   G_t(r) = ∫₀^∞ G(r′)·[K(r − r′) − K(r + r′)] dr′,   K(x) = sin(Qmax·x)/(π·x)
 *
 * falls off only as 1/r and counts on every row of the window.
 *
 * The oracle is not MATERIA's: scripts/pdf-termination/b2_exact_reference.py
 * (numpy; an own pair-sum engine, the formula summed over a curve carried to
 * 250 Å, checked there by an FFT of the odd extension and by a cut in Q
 * space) wrote fixtures/b2BandLimitExact.json. MATERIA's curve comes from the
 * path a fit uses (build_pdf_model → pdfCurves), the fit window 1.5–60 Å in
 * one evaluation.
 *
 * What is left after the image term is on every row is the model's own reach:
 * it stops one termination margin (1.51 Å) past the window, so the top rows
 * miss the 1/x tail of everything beyond. That is why the limits widen toward
 * 60 Å; it is a separate item from THY-130's fix.
 */

interface Reference {
  readonly case: { readonly qdamp: number; readonly qbroad: number; readonly qmax: number; readonly step: number };
  readonly rows: { readonly kFirst: number; readonly kLast: number; readonly kEvery: number };
  readonly rmsExact: number;
  readonly exact: readonly number[];
}

const reference = JSON.parse(readFileSync(resolve(__dirname, "../pdf/fixtures/b2BandLimitExact.json"), "utf8")) as Reference;

describe("Qmax termination against the exact band limit (B2 toy, Bragg weight on either side of Qmax)", () => {
  const { qdamp, qbroad, qmax, step } = reference.case;
  const { kFirst, kLast, kEvery } = reference.rows;

  it("the fit window 1.5–60 Å follows the exact band limit in every r range", () => {
    expect(kFirst * step).toBeCloseTo(FIT_RANGE.min, 9);
    expect(kLast * step).toBeCloseTo(FIT_RANGE.max, 9);
    expect(reference.exact.length).toBe((kLast - kFirst) / kEvery + 1);

    // A data grid 1.00 … 62.00 Å on the lattice of its step; the values do not enter the model.
    const k0 = 100;
    const points = Array.from({ length: 6101 }, (_, i) => ({ r: Number(((k0 + i) * step).toFixed(6)), gObs: 0 }));
    const pattern: PdfPattern = { id: "b2", name: "b2", scatteringType: "neutron", points, qmax, qdamp, qbroad };
    const { structure } = parse_structure({ cif: B2_P4MM_CIF });
    const built = build_pdf_model({ structure, pattern });
    const instrument: Record<string, number> = { qdamp, qbroad };
    expect(Object.keys(instrument).every((id) => built.parameters.some((p) => p.id === id))).toBe(true);
    const parameters = built.parameters.map((p) => (p.id in instrument ? { ...p, value: instrument[p.id]! } : p));
    const curves = pdfCurves(structure, pattern, parameters, built.bindings, FIT_RANGE);

    // rms(MATERIA − exact) over the reference's rows in each range, Å⁻² (the curve's own rms is 4.97).
    const rmsError = (lo: number, hi: number): number => {
      let sum = 0;
      let count = 0;
      reference.exact.forEach((exact, m) => {
        const k = kFirst + m * kEvery;
        const r = k * step;
        if (r < lo - 1e-9 || r > hi + 1e-9) return;
        expect(curves.x[k - k0]).toBeCloseTo(r, 9);
        const d = curves.yCalc[k - k0]! - exact;
        sum += d * d;
        count++;
      });
      expect(count).toBeGreaterThan(100);
      return Math.sqrt(sum / count);
    };
    expect(reference.rmsExact).toBeGreaterThan(4.9);
    // Measured with the image term on every row: 2.2e-4, 2.4e-4, 3.3e-4, 5.9e-4, 1.8e-3.
    // With it on the rows below 1.51 Å only (before THY-130): 2.9e-2, 1.9e-2, 1.2e-2, 8.6e-3, 7.0e-3.
    expect(rmsError(1.5, 6.5)).toBeLessThan(5e-4);
    expect(rmsError(6.5, 15)).toBeLessThan(5e-4);
    expect(rmsError(15, 30)).toBeLessThan(6e-4);
    expect(rmsError(30, 45)).toBeLessThan(1e-3);
    expect(rmsError(45, 60)).toBeLessThan(3e-3);
  });
});
