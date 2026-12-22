/**
 * The one line the fit report and the Agent give when peaks drawn with the
 * axial asymmetry lie outside the domain its accuracy is stated for (the
 * owner's decision, 2026-12-12; THY-88 item 4):
 *
 *   "N peaks lie outside the accurate asymmetry domain"
 *
 * The domain (core/diffraction/profile.ts fcjInAccurateDomain, docs/EQUATIONS.md):
 * 2θ < 90°, R ≤ 256 Γ, S/L and H/L ≤ 0.2, tan 2θ ≥ S/L + H/L. A peak at
 * 2θ ≥ 90°, where no tail is drawn, is outside. Only peaks drawn with the
 * asymmetry on are counted, so there is no line with it off, on
 * time-of-flight data, or when every peak is inside. No peak is named.
 *
 * Both readers call asymmetryDomainNote (app/reportInputs.ts for the report's
 * limitations; agent/powderTools.ts for refine and diagnose_fit), so the
 * count and the words are the same in each.
 */

import type { StructureModel } from "@/core/crystal/types";
import type { PowderPattern } from "@/core/diffraction/types";
import type { MagneticModel } from "@/core/magnetic/types";
import type { ParameterBinding, RefinementParameter } from "@/core/refinement/types";
import { resolveTies } from "@/core/refinement/constraints";
import { applyParameters } from "@/core/workflow/apply";
import { applyMagneticMoments } from "@/core/workflow/magnetic";
import { asymmetryOutsideDomain, magneticDRange, reflectionDRange, type FitRange } from "@/core/workflow/powder";
import { phaseBindingsFor } from "@/core/workflow/multiPhase";
import { magneticPhaseBindings } from "@/core/workflow/magneticPowder";
import { generateReflections, ReflectionLimitError } from "@/core/diffraction/reflections";
import { satelliteIntensities } from "@/core/magnetic/powderAverage";

/** The page's model and data, as the report and the Agent hold them. */
export interface AsymmetryDomainPage {
  readonly structure: StructureModel;
  readonly extraPhases?: readonly StructureModel[];
  readonly pattern: PowderPattern;
  readonly parameters: readonly RefinementParameter[];
  readonly bindings: readonly ParameterBinding[];
  readonly magnetic?: MagneticModel | null;
  /** The fit window: only peaks inside it are counted. None: the whole pattern. */
  readonly fitRange?: FitRange | null;
}

/**
 * The number of peaks drawn with the asymmetry on that lie outside its
 * accurate domain, inside the fit window: every phase's reflections over the
 * range the fit lists them (reflectionDRange), and the magnetic satellites a
 * model on the page draws (those with |F_M⊥|² above 10⁻⁴ of the strongest)
 * that fall on no nuclear reflection of their phase: at k = 0 a magnetic line
 * on a nuclear one is the same peak, counted once. 0 with the
 * asymmetry off or on another axis than 2θ, and where the reflection list
 * passes the engine's limit (the page then draws no curve, and says so).
 */
export function asymmetryDomainCount(page: AsymmetryDomainPage): number {
  const { structure, pattern, parameters, bindings } = page;
  if (pattern.xUnit !== "twoTheta" || !bindings.some((b) => b.kind === "asymSL" || b.kind === "asymHL")) return 0;
  const values: Record<string, number> = {};
  for (const p of parameters) values[p.id] = p.value;
  const resolved = resolveTies(parameters, values);
  const extra = page.extraPhases ?? [];
  const multi = extra.length > 0;
  const window = page.fitRange ?? undefined;
  try {
    let count = 0;
    const primary = applyParameters(structure, multi ? phaseBindingsFor(bindings, structure.id) : bindings, resolved);
    let primaryD: readonly number[] = [];
    for (const phase of [structure, ...extra]) {
      const applied = phase === structure ? primary : applyParameters(phase, phaseBindingsFor(bindings, phase.id), resolved);
      const { dMin, dMax } = reflectionDRange(pattern, applied, window);
      const reflections = generateReflections(applied.model.cell, applied.model.spaceGroup, dMin, dMax);
      if (phase === structure) primaryD = reflections.map((r) => r.d);
      count += asymmetryOutsideDomain(pattern, applied, reflections, window);
    }
    const magnetic = page.magnetic;
    if (magnetic && magnetic.moments.length > 0) {
      // The satellites as the pattern draws them (magneticPowder.ts), kept where they carry intensity.
      const appliedMag = applyMagneticMoments(magnetic, multi ? magneticPhaseBindings(bindings, structure.id) : bindings, resolved, primary.model.cell);
      const range = magneticDRange(pattern, primary);
      const lines = satelliteIntensities(primary.model, appliedMag, range.dMin, range.dMax, primary.po);
      const strongest = lines.reduce((m, s) => (s.squared > m ? s.squared : m), 0);
      const onNuclear = (d: number): boolean => primaryD.some((n) => Math.abs(n - d) <= 1e-9 * d);
      if (strongest > 0) count += asymmetryOutsideDomain(pattern, primary, lines.filter((s) => s.squared > strongest * 1e-4 && !onNuclear(s.d)), window);
    }
    return count;
  } catch (e) {
    if (e instanceof ReflectionLimitError) return 0;
    throw e;
  }
}

/** The line for `count` peaks, or null for none: "N peaks lie outside the accurate asymmetry domain". */
export function asymmetryDomainLine(count: number): string | null {
  if (!(count > 0)) return null;
  return count === 1 ? "1 peak lies outside the accurate asymmetry domain" : `${count} peaks lie outside the accurate asymmetry domain`;
}

/** The page's line, or null when no peak drawn with the asymmetry on lies outside its accurate domain. */
export function asymmetryDomainNote(page: AsymmetryDomainPage): string | null {
  return asymmetryDomainLine(asymmetryDomainCount(page));
}
