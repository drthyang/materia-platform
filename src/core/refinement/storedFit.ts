/**
 * Whether a stored fit is of these reflections: its own agreement factors,
 * worked out again from its parameters on them, against those it stored. A
 * project keeps a fit's result but not the reflections it was run on; when a
 * later version reads the file into another set (equivalents merged another
 * way, reflections it now leaves out), this tells which set the fit was of.
 */
import { computeAgreementFactors } from "@/core/refinement/factors";
import type { RefinementProblem } from "@/core/refinement/engine";
import type { AgreementFactors, RefinementResult } from "@/core/refinement/types";

/** The agreement of a problem's data at these values, as the engine reports it for a fit with `nParams` free. */
export function agreementAt(problem: RefinementProblem, values: Readonly<Record<string, number>>, nParams: number): AgreementFactors {
  const n = problem.dataLength ?? problem.observations.length;
  const calc = problem.calculate(values);
  return computeAgreementFactors(problem.observations.subarray(0, n), calc.subarray(0, n), problem.weights.subarray(0, n), nParams);
}

/**
 * The larger relative difference of R and wR between a fit's stored factors and
 * those of its parameters on `problem`: 0 where it was run on these data.
 * R_exp is left out: it moves with the number of parameters counted, which a
 * tie made or released after the fit changes, the reflections being the same.
 */
export function storedFitDistance(problem: RefinementProblem, result: RefinementResult): number {
  const now = agreementAt(problem, result.parameters, Object.keys(result.esd).length);
  const was = result.agreement;
  const off = (a: number | undefined, b: number | undefined): number => (a === undefined || b === undefined ? 0 : a === b ? 0 : Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b)));
  return Math.max(off(was.rFactor, now.rFactor), off(was.rWeighted, now.rWeighted));
}

/** Within this, a stored fit's factors are its own on a set of reflections: the rest is the weights of a weighting scheme, taken at the start of its last cycle. */
export const SAME_FIT = 1e-3;
