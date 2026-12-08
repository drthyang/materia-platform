/**
 * Which powder fits may take their Jacobian's |F|² from the WebGPU kernel.
 *
 * The kernel computes in single precision. Its |F|² agree with the f64 CPU
 * values to 5e-7 relative, but a finite-difference column is the difference of
 * two patterns a step of about 1e-5·|p| apart, and that step moves |F|² by
 * little more than the kernel's own round-off. Measured on the NOMAD example
 * (time of flight, 16 free rows, 2026-12-01): the B_iso columns were 14–22 %
 * off the f64 ones, the esds up to 24 % off, the refined values up to 0.95 esd
 * from the minimum. So a time-of-flight fit never takes the kernel, whatever
 * the header's GPU chip says; its columns come from the f64 CPU pool
 * (docs/LIMITATIONS.md, "GPU acceleration").
 */

import type { PowderPattern } from "@/core/diffraction/types";
import type { RefinementOptions } from "@/core/refinement/types";

/** Whether a single-phase nuclear powder fit of this pattern may use the WebGPU |F|² kernel. */
export function gpuServesPowderPattern(pattern: Pick<PowderPattern, "xUnit">): boolean {
  return pattern.xUnit !== "tof";
}

/**
 * The central-difference steps of a fit whose |F|² come from the kernel
 * (`RefinementOptions.differenceSteps`): for the rows that move a pattern only
 * through |F|² — B_iso, the U modes, the occupancies, the atomic positions — a
 * step 100 to 500 times the engine's own max(1e-6, 1e-5·|p|).
 *
 * A column's round-off error is the kernel's relative error δ ≈ 5e-7 divided
 * by the relative change of |F|² over the step. At the engine's step a B_iso
 * of 1 Å² moves by 1e-5 Å² and |F|² by 2·s²·1e-5 ≈ 1e-6–8e-6 of itself, barely
 * more than δ: the measured 11–82 % column errors (docs/VALIDATION.md). At
 * 5e-3·|p| the same change is 500 times larger and the error of a column a few
 * parts in 10⁴, while the truncation error of the central difference,
 * (h·2s²)²/6, stays below 3e-6. An occupancy enters |F|² as a quadratic, whose
 * central difference is exact at any step. A position shift moves the phases
 * 2π·H·x: at 1e-4 of the cell (0.001 Å in a 10 Å cell, the engine's step being
 * 1e-6) the truncation error (2π·|H|·1e-4)²/6 is below 3e-5 to |H| = 20, and
 * the round-off a hundred times smaller. The cell keeps the engine's step: it
 * moves the peaks, where a wide step is not small against a peak's width.
 *
 * Measured in the browser (docs/VALIDATION.md, "GPU acceleration precision"):
 * B_iso columns 2–55 % off the f64 ones at the engine's step and 0.006–0.24 %
 * at this one.
 * Units: `relative` a fraction of the value, `floor` in the row's own unit
 * (Å² for B_iso and U, a fraction for an occupancy, a fraction of the cell
 * for a position shift).
 */
export const GPU_DIFFERENCE_STEPS: NonNullable<RefinementOptions["differenceSteps"]> = {
  bIso: { relative: 5e-3, floor: 1e-3 },
  uAniso: { relative: 5e-3, floor: 2e-5 },
  occupancy: { relative: 5e-3, floor: 1e-3 },
  positionShift: { relative: 5e-3, floor: 1e-4 },
};
