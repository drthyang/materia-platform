import { describe, it, expect } from "vitest";
import type { StructureModel, UnitCell } from "@/core/crystal/types";
import type { PowderPattern } from "@/core/diffraction/types";
import { buildSpaceGroup } from "@/core/crystal/spaceGroups";
import { buildPowderProblem, powderCurves } from "@/core/workflow/powder";
import { buildPowderSpec } from "@/app/powderSpec";

/**
 * A powder line of a group without inversion that holds an absorbing nucleus
 * is its Friedel pair's mean |F|² (structureFactor.ts
 * `powderStructureFactorSquared`). The closed-form occupancy and B_iso columns
 * must follow the same mean: checked against central differences of the
 * pattern, as analyticJacobian.test.ts does for the ordinary case.
 */
describe("analytic occupancy and B_iso columns where the Friedel pair differs (CdTe, natural Cd)", () => {
  const cell: UnitCell = { a: 6.48, b: 6.48, c: 6.48, alpha: 90, beta: 90, gamma: 90 };
  const structure: StructureModel = {
    id: "cdte", name: "CdTe", cell, spaceGroup: buildSpaceGroup("F -4 3 m", cell),
    sites: [
      { label: "Cd1", element: "Cd", position: [0, 0, 0], occupancy: 1, adp: { kind: "isotropic", bIso: 0.8 } },
      { label: "Te1", element: "Te", position: [0.25, 0.25, 0.25], occupancy: 1, adp: { kind: "isotropic", bIso: 0.6 } },
    ],
  } as StructureModel;
  const inst = { kind: "constantWavelength" as const, wavelength: 1.54, radiationKind: "neutron" as const, u: 60, v: -12, w: 230, x: 8, y: 2 };

  it("match central differences of the pattern", () => {
    const grid = Array.from({ length: 1200 }, (_, i) => 15 + (i * 100) / 1199);
    let pattern: PowderPattern = {
      id: "p", name: "s", xUnit: "twoTheta", radiation: { kind: "neutron", wavelength: 1.54 },
      points: grid.map((x) => ({ x, yObs: 0 })),
    };
    const spec0 = buildPowderSpec(structure, pattern, inst, true, 3, {});
    const sim = powderCurves(structure, pattern, spec0.params.map((p) => (p.kind === "scale" ? { ...p, value: 4 } : p)), spec0.bindings, spec0.profile);
    pattern = { ...pattern, points: grid.map((x, i) => ({ x, yObs: (sim.yCalc[i] ?? 0) + 15 })) };
    const spec = buildPowderSpec(structure, pattern, inst, true, 3, {});
    const params = spec.params.map((p) => ({
      ...p,
      value: p.kind === "scale" ? 4 : p.value,
      fixed: !(p.kind === "scale" || p.kind === "background" || p.kind === "occupancy" || p.kind === "bIso"),
    }));
    const problem = buildPowderProblem(structure, pattern, params, spec.bindings, spec.profile);
    const freeParams = problem.parameters.filter((p) => !p.fixed && !p.expression);
    const analytic = problem.analyticColumns!(freeParams, freeParams.map((p) => p.value));
    const values: Record<string, number> = {};
    for (const p of problem.parameters) values[p.id] = p.value;
    let checked = 0;
    freeParams.forEach((p, j) => {
      if (p.kind !== "occupancy" && p.kind !== "bIso") return;
      const a = analytic[j];
      expect(a).not.toBeNull();
      const h = Math.max(1e-6, Math.abs(p.value) * 1e-5);
      const yF = problem.calculate({ ...values, [p.id]: p.value + h });
      const yB = problem.calculate({ ...values, [p.id]: p.value - h });
      let maxAbs = 0;
      let worst = 0;
      for (let i = 0; i < yF.length; i++) {
        const fd = (yF[i]! - yB[i]!) / (2 * h);
        maxAbs = Math.max(maxAbs, Math.abs(fd));
        worst = Math.max(worst, Math.abs(a![i]! - fd));
      }
      expect(maxAbs).toBeGreaterThan(0);
      expect(worst / maxAbs).toBeLessThan(1e-5);
      checked++;
    });
    expect(checked).toBeGreaterThanOrEqual(4); // two occupancies, two B_iso
  });
});
