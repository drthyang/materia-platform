/**
 * Task 035: the powder problem's geometry cache keys on every row that moves
 * an atom. A direct coordinate (atomX, atomY, atomZ) and a riding group's
 * torsion were not in its key: after one evaluation, a second with only such a
 * row changed returned the first curve. A fresh problem at the second values is
 * the answer. Mn₃Ga's synthetic pattern; invented values.
 */
import { describe, expect, it } from "vitest";
import type { ParameterBinding, ParameterKind, RefinementParameter } from "@/core/refinement/types";
import { exampleStructure } from "@/examples/mn3ga";
import { buildSyntheticPowder } from "@/examples/synthetic";
import { buildPowderSpec } from "@/app/powderSpec";
import { buildPowderProblem } from "@/core/workflow/powder";
import { hydrogenFragment } from "@/testSupport/scPages";
import { ridingRules } from "@/core/crystal/riding";
import { buildMagneticPowderProblem } from "@/core/workflow/magneticPowder";
import { exampleMagnetic, magneticBindings, magneticParameters } from "@/examples/mn3gaMagnetic";

describe("task 035: the powder curve follows a direct coordinate", () => {
  const structure = exampleStructure();
  const pattern = buildSyntheticPowder(structure);
  const spec = buildPowderSpec(structure, pattern, { kind: "constantWavelength", wavelength: 1.54 });
  const site = structure.sites.find((s) => s.label !== structure.sites[0]!.label) ?? structure.sites[0]!;

  for (const [kind, axis] of [["atomX", 0], ["atomY", 1], ["atomZ", 2]] as [ParameterKind, number][]) {
    it(`${kind}: a second evaluation with only it changed gives the curve a fresh problem gives`, () => {
      const id = `direct_${kind}`;
      const from = site.position[axis]!;
      const row: RefinementParameter = { id, label: `${site.label} ${kind}`, kind, value: from, initialValue: from, fixed: false };
      const binding: ParameterBinding = { parameterId: id, kind, targetId: structure.id, targetKey: site.label };
      const parameters = [...spec.params, row];
      const bindings = [...spec.bindings, binding];
      const at = (v: number): Record<string, number> => ({ ...Object.fromEntries(parameters.map((p) => [p.id, p.value])), [id]: v });
      const problem = buildPowderProblem(structure, pattern, parameters, bindings, spec.profile);
      const first = problem.calculate(at(from));
      const moved = Array.from(problem.calculate(at(from + 0.18)));
      const fresh = Array.from(buildPowderProblem(structure, pattern, parameters, bindings, spec.profile).calculate(at(from + 0.18)));
      expect(Math.max(...fresh.map((y, i) => Math.abs(y - first[i]!)))).toBeGreaterThan(1);
      expect(moved).toEqual(fresh);
    });
  }

  it("ridingTorsion: turning a methyl's hydrogens gives the curve a fresh problem gives", () => {
    const base = hydrogenFragment();
    const { rules } = ridingRules(base, { refine: ["H3'"] });
    const methyl = { ...base, riding: rules };
    const powder = buildSyntheticPowder(methyl);
    const s2 = buildPowderSpec(methyl, powder, { kind: "constantWavelength", wavelength: 1.54 });
    const row: RefinementParameter = { id: "rot_C1", label: "C1 methyl torsion", kind: "ridingTorsion", value: 0, initialValue: 0, fixed: false };
    const parameters = [...s2.params.filter((p) => p.id !== "rot_C1"), row];
    const bindings = [...s2.bindings.filter((b) => b.parameterId !== "rot_C1"), { parameterId: "rot_C1", kind: "ridingTorsion", targetId: methyl.id, targetKey: "C1" } as ParameterBinding];
    const at = (v: number): Record<string, number> => ({ ...Object.fromEntries(parameters.map((p) => [p.id, p.value])), rot_C1: v });
    const problem = buildPowderProblem(methyl, powder, parameters, bindings, s2.profile);
    const first = problem.calculate(at(0));
    const moved = Array.from(problem.calculate(at(40)));
    const fresh = Array.from(buildPowderProblem(methyl, powder, parameters, bindings, s2.profile).calculate(at(40)));
    expect(Math.max(...fresh.map((y, i) => Math.abs(y - first[i]!)))).toBeGreaterThan(1e-6);
    expect(moved).toEqual(fresh);
  });

  it("the magnetic powder curve: atomX changed alone gives the curve a fresh problem gives", () => {
    const ex = exampleMagnetic();
    const powder = buildSyntheticPowder(ex.structure);
    const s3 = buildPowderSpec(ex.structure, powder, { kind: "constantWavelength", wavelength: 1.54 });
    const mn = ex.structure.sites[0]!;
    const row: RefinementParameter = { id: "direct_x", label: `${mn.label} x`, kind: "atomX", value: mn.position[0]!, initialValue: mn.position[0]!, fixed: false };
    const parameters = [...s3.params, ...magneticParameters(ex.magnetic), row];
    const bindings = [...s3.bindings, ...magneticBindings(ex.magnetic), { parameterId: "direct_x", kind: "atomX", targetId: ex.structure.id, targetKey: mn.label } as ParameterBinding];
    const at = (v: number): Record<string, number> => ({ ...Object.fromEntries(parameters.map((p) => [p.id, p.value])), direct_x: v });
    const problem = buildMagneticPowderProblem(ex.structure, ex.magnetic, powder, parameters, bindings, s3.profile);
    const first = problem.calculate(at(mn.position[0]!));
    const moved = Array.from(problem.calculate(at(mn.position[0]! + 0.18)));
    const fresh = Array.from(buildMagneticPowderProblem(ex.structure, ex.magnetic, powder, parameters, bindings, s3.profile).calculate(at(mn.position[0]! + 0.18)));
    expect(Math.max(...fresh.map((y, i) => Math.abs(y - first[i]!)))).toBeGreaterThan(1);
    expect(moved).toEqual(fresh);
  });
});
