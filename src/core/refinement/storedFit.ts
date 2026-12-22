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
 * How many more observations, at least, a stored fit had than `problem` gives.
 * Its R_exp is √((N − P)/Σw·y²): on these data's Σw·y² it gives the fit's N − P,
 * to set against N − P here with P its esds now. A tie made or released after
 * the fit drops an esd and never adds one, so P here is at most the fit's: a
 * positive excess is observations the fit had and these data lack (a satellite
 * an earlier version cut onto a whole index, one with F² = 0 among them).
 */
export function moreObservations(problem: RefinementProblem, result: RefinementResult): number {
  const was = result.agreement.rExpected;
  if (was === undefined) return 0;
  const n = problem.dataLength ?? problem.observations.length;
  let sum = 0;
  for (let i = 0; i < n; i++) if (problem.weights[i]! > 0) sum += problem.weights[i]! * problem.observations[i]! ** 2;
  const now = agreementAt(problem, result.parameters, Object.keys(result.esd).length).rExpected ?? 0;
  return (was * was - now * now) * sum;
}

/**
 * The larger relative difference of R and wR between a fit's stored factors and
 * those of its parameters on `problem`: 0 where it was run on these data; and
 * Infinity where the fit had more observations (`moreObservations`), which R
 * and wR need not show. R_exp is not compared as such: it moves with the number
 * of parameters counted, which a tie made or released after the fit changes.
 */
export function storedFitDistance(problem: RefinementProblem, result: RefinementResult, opts: { readonly fewerToo?: boolean; readonly exact?: boolean } = {}): number {
  const now = agreementAt(problem, result.parameters, Object.keys(result.esd).length);
  // Half an observation, and a weighting scheme's weights, taken at the start of the last cycle, a little more. With `exact` (weights of
  // σ alone, which no cycle moves) the count is told exactly: half an observation.
  const n = problem.dataLength ?? problem.observations.length;
  const tolerance = opts.exact ? 0.5 : 0.5 + 2e-3 * n;
  const more = moreObservations(problem, result);
  if (more > tolerance) return Infinity;
  // With `fewerToo`, a fit on fewer observations than these too (reflections it left out that add nothing to R and wR, at F² = 0).
  if (opts.fewerToo && -more > tolerance) return Infinity;
  const was = result.agreement;
  const off = (a: number | undefined, b: number | undefined): number => (a === undefined || b === undefined ? 0 : a === b ? 0 : Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b)));
  return Math.max(off(was.rFactor, now.rFactor), off(was.rWeighted, now.rWeighted));
}

/** Within this, a stored fit's factors are its own on a set of reflections: the rest is the weights of a weighting scheme, taken at the start of its last cycle. */
export const SAME_FIT = 1e-3;
