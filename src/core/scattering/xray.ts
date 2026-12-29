/**
 * X-ray atomic form factors via the four-Gaussian Cromer-Mann approximation:
 *   f(s) = Σ_{i=1..4} a_i · exp(−b_i · s²) + c,   s = sinθ/λ (Å⁻¹).
 *
 * Coefficients ({@link CROMER_MANN}) come from the generated
 * {@link ./cromerMannData} table — the full set of neutral atoms from
 * International Tables Vol. C (see that file and scripts/gen_xray_ff.py). The
 * Mn, O, and Ga rows match the coefficients GSAS-II prints for the validation
 * data. This file holds only the evaluation logic.
 */

import type { Complex } from "@/core/math/types";
import type { ScatteringTable } from "@/core/scattering/types";
import { CROMER_MANN, type CromerMann } from "@/core/scattering/cromerMannData";
import { anomalousScattering, dispersionLine } from "@/core/scattering/dispersion";

export { CROMER_MANN, type CromerMann };
/** An element's coefficients; D has H's, one electron each. */
export const xrayCoefficients = (element: string) => CROMER_MANN[element === "D" ? "H" : element];

/**
 * X-ray form factor of a neutral atom (Cromer–Mann, four Gaussians):
 *   f0(s) = Σ_{i=1..4} a_i · exp(−b_i · s²) + c
 * Symbols → code: a_i `cm.a[i]` (electrons); b_i `cm.b[i]` (Å²); c `cm.c`
 * (electrons); s = sinθ/λ = 1/(2d) `s` (Å⁻¹). Returns f0 in electrons;
 * f0(0) = Z within 0.1 e.
 * Reference: Cromer & Mann, Acta Cryst. A24 (1968) 321; coefficients from
 * International Tables for Crystallography Vol. C, Table 6.1.1.4 (see
 * cromerMannData.ts). The anomalous terms f′ + i·f″ are not in f0: at a
 * laboratory line {@link xrayTableAt} adds them for the powder structure
 * factor, and the single-crystal kernel for its own (dispersion.ts).
 * Also in: workers/gpuStructureFactor.ts (WGSL `scatter`, hot loop).
 */
export function xrayFormFactor(element: string, s: number): number {
  const cm = xrayCoefficients(element);
  if (!cm) {
    throw new Error(`No Cromer-Mann coefficients for element "${element}"`);
  }
  const s2 = s * s;
  let f = cm.c;
  for (let i = 0; i < 4; i++) {
    f += cm.a[i]! * Math.exp(-cm.b[i]! * s2);
  }
  return f;
}

export const xrayTable: ScatteringTable = {
  amplitude: (element, s) => ({ re: xrayFormFactor(element, s), im: 0 }),
  has: element => !!xrayCoefficients(element),
};

/** One table per tabulated line (by its index), each with its elements' f′, f″ looked up once. */
const tablesByLine = new Map<number, ScatteringTable>();

/**
 * The X-ray table at a wavelength: the form factor with the anomalous terms,
 *
 *   f(s) = f0(s) + f′ + i·f″,
 *
 * where the wavelength is a tabulated laboratory line (within 0.5 %:
 * dispersion.ts `dispersionLine`), and f0 alone ({@link xrayTable}) elsewhere —
 * a synchrotron wavelength has no tabulated f′, f″. With a tube's Kα₁ + Kα₂
 * the values are Kα₁'s for both lines.
 *
 * Symbols → code: f0 {@link xrayFormFactor} (electrons); f′ `fp`, f″ `fpp`
 * (electrons, independent of s; dispersion.ts `anomalousScattering`, 0 for H,
 * He and an element the table does not hold). The amplitude is complex, f″ > 0
 * (the crystallographic sign: ScatteringTable).
 * Near an absorption edge the terms are a large part of f: Co at Cu Kα has
 * f′ = −2.4 e and f″ = 3.6 e on an f0 that falls to ≈ 10 e at high angle, so a
 * powder fit without them moves the scale, the occupancies and B_iso.
 * Reference: Cromer & Liberman, Acta Cryst. A37 (1981) 267 (dispersionData.ts).
 */
export function xrayTableAt(wavelength: number): ScatteringTable {
  const line = dispersionLine(wavelength);
  if (!line) return xrayTable;
  let table = tablesByLine.get(line.index);
  if (!table) {
    const extras = new Map<string, { readonly fp: number; readonly fpp: number }>();
    table = {
      amplitude(element: string, sinThetaOverLambda: number): Complex {
        let extra = extras.get(element);
        if (!extra) {
          extra = anomalousScattering(element, line);
          extras.set(element, extra);
        }
        return { re: xrayFormFactor(element, sinThetaOverLambda) + extra.fp, im: extra.fpp };
      },
      has: xrayTable.has,
    };
    tablesByLine.set(line.index, table);
  }
  return table;
}
