import { describe, it, expect } from "vitest";
import type { StructureModel, UnitCell } from "@/core/crystal/types";
import type { Radiation } from "@/core/diffraction/types";
import { buildSpaceGroup } from "@/core/crystal/spaceGroups";
import { generateReflections, lauEquivalents } from "@/core/diffraction/reflections";
import { powderPeakIntensities } from "@/core/diffraction/intensity";
import { friedelPairsDiffer, nuclearStructureFactor, nuclearStructureFactorSquared, scatteringTableFor } from "@/core/diffraction/structureFactor";
import { scPlan, scStructureFactors } from "@/core/diffraction/scKernel";
import { anomalousScattering, dispersionLine } from "@/core/scattering/dispersion";
import { xrayFormFactor, xrayTable, xrayTableAt } from "@/core/scattering/xray";

/**
 * The powder X-ray structure factor carries the anomalous terms, f = f0(s) +
 * f′ + i·f″, at a laboratory line — as the single-crystal kernel already did.
 * It took f0 alone: Co at Cu Kα is off by f′ = −2.4 e and f″ = 3.6 e.
 */
const cuKa: Radiation = { kind: "xray", wavelength: 1.5406 };
const synchrotron: Radiation = { kind: "xray", wavelength: 0.4 };
const iso = (bIso: number) => ({ kind: "isotropic" as const, bIso });

describe("the X-ray table at a wavelength", () => {
  it("a laboratory line adds f′ + i·f″ to f0; any other wavelength is f0 alone", () => {
    const line = dispersionLine(1.5406)!;
    const co = anomalousScattering("Co", line);
    const a = xrayTableAt(1.5406).amplitude("Co", 0.3);
    expect(a.re).toBe(xrayFormFactor("Co", 0.3) + co.fp);
    expect(a.im).toBe(co.fpp);
    expect(co.fp).toBeLessThan(-2);
    expect(co.fpp).toBeGreaterThan(3);
    expect(xrayTableAt(0.4)).toBe(xrayTable);
    expect(scatteringTableFor(synchrotron)).toBe(xrayTable);
    expect(scatteringTableFor(cuKa)).toBe(xrayTableAt(1.5406));
    // Hydrogen has none: a real amplitude, the real arithmetic.
    expect(xrayTableAt(1.5406).amplitude("H", 0.2)).toEqual({ re: xrayFormFactor("H", 0.2), im: 0 });
  });
});

describe("powder |F|² with anomalous scattering", () => {
  const cubic: UnitCell = { a: 4.26, b: 4.26, c: 4.26, alpha: 90, beta: 90, gamma: 90 };
  const coO: StructureModel = {
    id: "coo", name: "CoO", cell: cubic, spaceGroup: buildSpaceGroup("F m -3 m", cubic),
    sites: [
      { label: "Co", element: "Co", position: [0, 0, 0], occupancy: 1, adp: iso(0.5) },
      { label: "O", element: "O", position: [0.5, 0.5, 0.5], occupancy: 1, adp: iso(0.7) },
    ],
  } as StructureModel;

  it("CoO at Cu Kα: the structure factor is the sum with f0 + f′ + i·f″, several per cent from the f0 one", () => {
    const refl = generateReflections(cubic, coO.spaceGroup, 0.85, 5);
    let largest = 0;
    for (const r of refl) {
      const withTerms = nuclearStructureFactorSquared(coO, cuKa, r.h, r.k, r.l);
      const f0Only = nuclearStructureFactorSquared(coO, cuKa, r.h, r.k, r.l, xrayTable);
      // Written out: 4 Co at the F positions, 4 O shifted by ½: F = 4·[f_Co + (−1)^(h+k+l)·f_O], each with its T.
      const s = 1 / (2 * r.d);
      const co = anomalousScattering("Co", dispersionLine(1.5406)!);
      const o = anomalousScattering("O", dispersionLine(1.5406)!);
      const sign = (r.h + r.k + r.l) % 2 === 0 ? 1 : -1;
      const tCo = Math.exp(-0.5 * s * s);
      const tO = Math.exp(-0.7 * s * s);
      const re = 4 * ((xrayFormFactor("Co", s) + co.fp) * tCo + sign * (xrayFormFactor("O", s) + o.fp) * tO);
      const im = 4 * (co.fpp * tCo + sign * o.fpp * tO);
      expect(withTerms).toBeCloseTo(re * re + im * im, 6);
      largest = Math.max(largest, Math.abs(withTerms / f0Only - 1));
    }
    expect(largest).toBeGreaterThan(0.1);
    // No tabulated line: f0 alone, as before.
    for (const r of refl) expect(nuclearStructureFactorSquared(coO, synchrotron, r.h, r.k, r.l)).toBe(nuclearStructureFactorSquared(coO, synchrotron, r.h, r.k, r.l, xrayTable));
  });

  it("the powder and the single-crystal structure factors are now one (GaAs, F-43m, Cu Kα)", () => {
    const cell: UnitCell = { a: 5.653, b: 5.653, c: 5.653, alpha: 90, beta: 90, gamma: 90 };
    const gaAs: StructureModel = {
      id: "gaas", name: "GaAs", cell, spaceGroup: buildSpaceGroup("F -4 3 m", cell),
      sites: [
        { label: "Ga", element: "Ga", position: [0, 0, 0], occupancy: 1, adp: iso(0.6) },
        { label: "As", element: "As", position: [0.25, 0.25, 0.25], occupancy: 1, adp: iso(0.5) },
      ],
    } as StructureModel;
    const hkls = [[1, 1, 1], [-1, -1, -1], [2, 0, 0], [3, 1, 1], [-3, -1, -1], [3, 3, 1]].map(([h, k, l]) => ({ h: h!, k: k!, l: l! }));
    const kernel = scStructureFactors(scPlan(gaAs, cuKa, hkls), gaAs);
    hkls.forEach(({ h, k, l }, i) => {
      const f = nuclearStructureFactor(gaAs, cuKa, h, k, l);
      expect(f.re).toBeCloseTo(kernel.re[i]!, 9);
      expect(f.im).toBeCloseTo(kernel.im[i]!, 9);
    });
    // No inversion and an f″: the Friedel pair differs, and a powder line is its family's sum.
    expect(friedelPairsDiffer(gaAs, cuKa)).toBe(true);
    expect(friedelPairsDiffer(gaAs, synchrotron)).toBe(false);
    const refl = generateReflections(cell, gaAs.spaceGroup, 0.9, 6);
    const lines = powderPeakIntensities(gaAs, cuKa, refl, 1, undefined, false);
    let differing = 0;
    refl.forEach((r, i) => {
      const family = lauEquivalents(gaAs.spaceGroup, r.h, r.k, r.l).reduce((t, [h, k, l]) => t + nuclearStructureFactorSquared(gaAs, cuKa, h, k, l), 0);
      expect(Math.abs(lines[i]!.intensity - family)).toBeLessThanOrEqual(1e-10 * family);
      if (Math.abs(family - r.multiplicity * nuclearStructureFactorSquared(gaAs, cuKa, r.h, r.k, r.l)) > 1e-4 * family) differing++;
    });
    expect(differing).toBeGreaterThan(0);
  });
});
