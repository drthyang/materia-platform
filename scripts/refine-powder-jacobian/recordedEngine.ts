/**
 * The refinement engine with its two drivers recorded: the comparison's bundle
 * resolves `@/core/refinement/engine` to this file everywhere but here
 * (compare.mjs), so the tool under test is unchanged and still says which
 * driver ran, with which derivative options, and how many Jacobian columns came
 * from the closed form.
 */
import * as real from "@/core/refinement/engine";
import type { BatchEvaluator, ParallelDriverCapabilities, RefinementProblem } from "@/core/refinement/engine";
import type { RefinementOptions, RefinementResult } from "@/core/refinement/types";

export * from "@/core/refinement/engine";

export interface EngineRun {
  readonly driver: "refine" | "refineParallel";
  /** The option as the driver received it (undefined: not given, and the engine's default is off). */
  readonly analyticDerivatives: boolean | undefined;
  readonly analyticOnDriver: boolean | undefined;
  /** Times the engine asked the problem for closed-form columns, and columns it was given. */
  analyticAsks: number;
  analyticColumns: number;
  /** Batches and value sets sent to the evaluator pool. */
  poolBatches: number;
  poolSets: number;
}

export const engineRuns: EngineRun[] = [];

function recorded(problem: RefinementProblem, run: EngineRun): RefinementProblem {
  const columns = problem.analyticColumns;
  if (!columns) return problem;
  return {
    ...problem,
    analyticColumns: (free, values) => {
      const out = columns(free, values);
      run.analyticAsks++;
      run.analyticColumns += out.filter((c) => c !== null).length;
      return out;
    },
  };
}

const started = (driver: EngineRun["driver"], options: Partial<RefinementOptions>, analyticOnDriver?: boolean): EngineRun => {
  const run: EngineRun = { driver, analyticDerivatives: options.analyticDerivatives, analyticOnDriver, analyticAsks: 0, analyticColumns: 0, poolBatches: 0, poolSets: 0 };
  engineRuns.push(run);
  return run;
};

export function refine(problem: RefinementProblem, options: Partial<RefinementOptions> = {}): RefinementResult {
  return real.refine(recorded(problem, started("refine", options)), options);
}

export function refineParallel(problem: RefinementProblem, options: Partial<RefinementOptions>, evaluator: BatchEvaluator, driver: ParallelDriverCapabilities = {}): Promise<RefinementResult> {
  const run = started("refineParallel", options, driver.analyticOnDriver);
  const counted: BatchEvaluator = {
    ...(evaluator.splitsEvaluations !== undefined ? { splitsEvaluations: evaluator.splitsEvaluations } : {}),
    ...(evaluator.analyticColumns ? { analyticColumns: evaluator.analyticColumns.bind(evaluator) } : {}),
    evaluate: (sets) => {
      run.poolBatches++;
      run.poolSets += sets.length;
      return evaluator.evaluate(sets);
    },
  };
  return real.refineParallel(recorded(problem, run), options, counted, driver);
}
