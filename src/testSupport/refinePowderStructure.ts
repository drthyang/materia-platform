import type { StructureModel } from "@/core/crystal/types";
import type { PowderPattern } from "@/core/diffraction/types";
import type { RefinementOptions, RefinementParameter } from "@/core/refinement/types";
import { refineStaged, type StagedRefinementResult } from "@/core/refinement/staged";
import { buildPowderProblem, type PowderProfile } from "@/core/workflow/powder";
import type { StructureRefinementSpec } from "@/core/workflow/structureRefinement";

/**
 * Run a staged powder structure refinement end to end: build the powder problem
 * from the current parameters each stage, unlock in the expert order, and return
 * the converged parameters (with esds) plus per-stage results.
 */
export function refinePowderStructure(
  structure: StructureModel,
  pattern: PowderPattern,
  spec: StructureRefinementSpec,
  profile: PowderProfile = { shape: "gaussian" },
  options: Partial<RefinementOptions> = {},
): StagedRefinementResult {
  const buildProblem = (params: readonly RefinementParameter[]) =>
    buildPowderProblem(structure, pattern, params, spec.bindings, profile, spec.restraints);
  return refineStaged(spec.params, buildProblem, spec.stages, options);
}
