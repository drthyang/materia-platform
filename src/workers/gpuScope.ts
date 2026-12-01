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

/** Whether a single-phase nuclear powder fit of this pattern may use the WebGPU |F|² kernel. */
export function gpuServesPowderPattern(pattern: Pick<PowderPattern, "xUnit">): boolean {
  return pattern.xUnit !== "tof";
}
