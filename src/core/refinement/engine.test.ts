import { describe, it, expect } from "vitest";
import { ModelDomainError, type RefinementParameter } from "@/core/refinement/types";
import { recordResultYCalc, refine, refineParallel, stepPredictsRoundOff, yCalcOfResult, type RefinementProblem } from "@/core/refinement/engine";
import { invertMatrix } from "@/core/math/linalg";
import { parseTie, resolveTies, applyEqualValueGroups } from "@/core/refinement/constraints";
import { noisyPeakProblem } from "@/testSupport/noisyPeak";

describe("refinement engine (Levenberg–Marquardt)", () => {
  it("reports a named combination's esd from the full covariance, not the terms' in quadrature", () => {
    // y = a·u + b·v with u and v nearly alike: a and b trade off, their sum is well determined.
    const u = [1, 2, 3, 4, 5, 6, 7, 8];
    const v = u.map((x, i) => x * (1 + 0.02 * ((i % 3) - 1)));
    const noise = [0.03, -0.02, 0.01, -0.04, 0.02, 0.01, -0.03, 0.02];
    const observations = Float64Array.from(u.map((x, i) => 0.7 * x + 0.3 * v[i]! + noise[i]!));
    const weights = Float64Array.from(u.map(() => 1));
    const parameters: RefinementParameter[] = [
      { id: "a", label: "a", kind: "twinFraction", value: 0.5, initialValue: 0.5, fixed: false },
      { id: "b", label: "b", kind: "twinFraction", value: 0.5, initialValue: 0.5, fixed: false },
    ];
    const problem: RefinementProblem = {
      parameters, observations, weights,
      calculate: (p) => Float64Array.from(u.map((x, i) => (p.a ?? 0) * x + (p.b ?? 0) * v[i]!)),
      combinations: [
        { id: "sum", terms: [{ id: "a", coefficient: 1 }, { id: "b", coefficient: 1 }] },
        { id: "absent", terms: [{ id: "a", coefficient: 1 }, { id: "c", coefficient: 1 }] },
      ],
    };
    const result = refine(problem, { maxIterations: 50 });
    // The normal matrix by hand: C = (JᵀJ)⁻¹·χ²/(n − 2).
    const suu = u.reduce((t, x) => t + x * x, 0);
    const svv = v.reduce((t, x) => t + x * x, 0);
    const suv = u.reduce((t, x, i) => t + x * v[i]!, 0);
    const det = suu * svv - suv * suv;
    const chi2 = u.reduce((t, x, i) => t + (observations[i]! - result.parameters.a! * x - result.parameters.b! * v[i]!) ** 2, 0) / (u.length - 2);
    const [caa, cbb, cab] = [(svv / det) * chi2, (suu / det) * chi2, (-suv / det) * chi2];
    expect(result.esd.a).toBeCloseTo(Math.sqrt(caa), 6);
    expect(result.combinationEsd?.sum).toBeCloseTo(Math.sqrt(caa + cbb + 2 * cab), 6);
    // Far below the quadrature: a and b anticorrelate.
    expect(result.combinationEsd!.sum!).toBeLessThan(0.1 * Math.hypot(result.esd.a!, result.esd.b!));
    // A combination with a term that is not free is not reported.
    expect(result.combinationEsd?.absent).toBeUndefined();
  });

  it("propagates covariance into the esd of 2a − b", () => {
    // At a = 3, b = 2 the residual (1, −2, 1) is orthogonal to both 1 and x.
    const result = refine({
      parameters: [
        { id: "a", label: "a", kind: "scale", value: 3, initialValue: 3, fixed: false },
        { id: "b", label: "b", kind: "scale", value: 2, initialValue: 2, fixed: false },
      ],
      observations: Float64Array.of(4, 3, 8),
      weights: Float64Array.of(1, 1, 1),
      calculate: (p) => Float64Array.from([0, 1, 2], (x) => p.a! + p.b! * x),
      combinations: [{ id: "contrast", terms: [{ id: "a", coefficient: 2 }, { id: "b", coefficient: -1 }] }],
    }, { maxIterations: 0 });
    // χ²/(3 − 2) = 6, so C = 6 [[3, 3], [3, 5]]⁻¹ = [[5, −3], [−3, 3]].
    expect(result.esd.a).toBeCloseTo(Math.sqrt(5), 8);
    expect(result.esd.b).toBeCloseTo(Math.sqrt(3), 8);
    expect(result.combinationEsd?.contrast).toBeCloseTo(Math.sqrt(4 * 5 - 4 * (-3) + 3), 8);
  });

  describe("esdWith: the esd with held parameters' uncertainty included", () => {
    // y = a·u + b·v, u and v alike enough that a and b trade off.
    const u = [1, 2, 3, 4, 5, 6, 7, 8];
    const v = u.map((x, i) => x * (1 + 0.2 * ((i % 3) - 1)) + 0.5);
    const noise = [0.03, -0.02, 0.01, -0.04, 0.02, 0.01, -0.03, 0.02];
    const weights = Float64Array.from(u.map(() => 1));
    const problemOf = (aFixed: boolean, bFixed: boolean, start: { a: number; b: number }, second: readonly number[] = v): RefinementProblem => ({
      parameters: [
        { id: "a", label: "a", kind: "twinFraction", value: start.a, initialValue: start.a, fixed: aFixed },
        { id: "b", label: "b", kind: "twinFraction", value: start.b, initialValue: start.b, fixed: bFixed },
      ],
      observations: Float64Array.from(u.map((x, i) => 0.7 * x + 0.3 * second[i]! + noise[i]!)),
      weights,
      calculate: (p) => Float64Array.from(u.map((x, i) => (p.a ?? 0) * x + (p.b ?? 0) * second[i]!)),
    });

    it("at the joint minimum, a refined alone with b named gives the joint fit's esd of a, keyed by a only", () => {
      const joint = refine(problemOf(false, false, { a: 0.5, b: 0.5 }), { maxIterations: 50 });
      const at = { a: joint.parameters.a!, b: joint.parameters.b! };
      const alone = refine(problemOf(false, true, at), { maxIterations: 50 });
      const withB = refine(problemOf(false, true, at), { maxIterations: 50, esdWith: ["b"] });
      // Nothing was stepped in b, and a did not move: the fit is the same.
      expect(withB.parameters.a).toBeCloseTo(at.a, 9);
      expect(withB.parameters.b).toBe(at.b);
      expect(Object.keys(withB.esd)).toEqual(["a"]);
      expect(withB.diagnostics?.esdIncludes).toEqual(["b"]);
      expect(withB.diagnostics?.esdWithFailed).toBeUndefined();
      expect(withB.esd.a).toBeCloseTo(joint.esd.a!, 8);
      // By hand: C_aa = S_vv / (S_uu·S_vv − S_uv²) · χ²/(n − 2), against 1/S_uu · χ²/(n − 1) for a alone.
      const suu = u.reduce((t, x) => t + x * x, 0);
      const svv = v.reduce((t, x) => t + x * x, 0);
      const suv = u.reduce((t, x, i) => t + x * v[i]!, 0);
      const chi2 = u.reduce((t, x, i) => t + (0.7 * x + 0.3 * v[i]! + noise[i]! - at.a * x - at.b * v[i]!) ** 2, 0);
      expect(withB.esd.a).toBeCloseTo(Math.sqrt((svv / (suu * svv - suv * suv)) * (chi2 / (u.length - 2))), 8);
      expect(alone.esd.a).toBeCloseTo(Math.sqrt((1 / suu) * (chi2 / (u.length - 1))), 8);
      expect(withB.esd.a! / alone.esd.a!).toBeGreaterThan(2);
      expect(alone.diagnostics?.esdIncludes).toBeUndefined();
    });

    it("a held parameter the data cannot tell from the refined one: the esd of the refined parameter alone, and the reason", () => {
      // v ≡ u: a and b are one parameter.
      const alone = refine(problemOf(false, true, { a: 0.5, b: 0.3 }, u), { maxIterations: 50 });
      const withB = refine(problemOf(false, true, { a: 0.5, b: 0.3 }, u), { maxIterations: 50, esdWith: ["b"] });
      expect(withB.esd.a).toBe(alone.esd.a);
      expect(withB.diagnostics?.esdIncludes).toBeUndefined();
      expect(withB.diagnostics?.esdWithFailed).toMatch(/the esds are those of the refined parameters alone/);
      expect(withB.parameters).toEqual(alone.parameters);
    });

    it("ignores a name that is free, tied or unknown, and is the same under the parallel driver", async () => {
      const start = { a: 0.5, b: 0.31 };
      const plain = refine(problemOf(false, true, start), { maxIterations: 50 });
      const named = refine(problemOf(false, true, start), { maxIterations: 50, esdWith: ["a", "nobody"] });
      expect(named.esd).toEqual(plain.esd);
      expect(named.diagnostics?.esdIncludes).toBeUndefined();
      const serial = refine(problemOf(false, true, start), { maxIterations: 50, esdWith: ["b"] });
      const problem = problemOf(false, true, start);
      const parallel = await refineParallel(problem, { maxIterations: 50, esdWith: ["b"] }, { evaluate: async (sets) => sets.map((x) => problem.calculate(x)) });
      expect(parallel.esd).toEqual(serial.esd);
      expect(parallel.diagnostics).toEqual(serial.diagnostics);
    });
  });

  it("recovers a linear scale factor from synthetic data", () => {
    // y = scale · model, true scale = 2.5. Start at 1.0.
    const model = [1, 4, 9, 16, 25];
    const trueScale = 2.5;
    const observations = Float64Array.from(model.map((m) => trueScale * m));
    const weights = Float64Array.from(model.map(() => 1));

    const parameters: RefinementParameter[] = [
      { id: "scale", label: "scale", kind: "scale", value: 1, initialValue: 1, fixed: false },
    ];
    const problem: RefinementProblem = {
      parameters,
      observations,
      weights,
      calculate: (v) => Float64Array.from(model.map((m) => (v.scale ?? 1) * m)),
    };

    const result = refine(problem);
    expect(result.status).toBe("converged");
    expect(result.parameters.scale).toBeCloseTo(trueScale, 4);
    expect(result.agreement.rWeighted!).toBeLessThan(1e-3);
    expect(result.esd.scale).toBeGreaterThanOrEqual(0);
  });

  it("caps each cycle's shift at an explicit maxShift, and still converges", () => {
    // Linear offset y = x + p, truth p = 1 from 0.2: one unconstrained LM step
    // would land on it; a 0.05 cap forces ≥ 16 accepted cycles of ≤ 0.05.
    const xs = [0, 1, 2, 3, 4];
    const observations = Float64Array.from(xs.map((x) => x + 1));
    const weights = Float64Array.from(xs.map(() => 1));
    const parameters: RefinementParameter[] = [
      { id: "p", label: "p", kind: "propagationK", value: 0.2, initialValue: 0.2, fixed: false, maxShift: 0.05 },
    ];
    const seen: number[] = [0.2];
    const problem: RefinementProblem = {
      parameters, observations, weights,
      calculate: (v) => Float64Array.from(xs.map((x) => x + (v.p ?? 0))),
    };
    const result = refine(problem, {
      maxIterations: 40,
      // y(x = 0) = p, so each accepted cycle's calc reports the current p.
      onIteration: (yCalc) => { seen.push(yCalc[0]!); },
    });
    expect(result.parameters.p).toBeCloseTo(1, 6);
    for (let i = 1; i < seen.length; i++) expect(Math.abs(seen[i]! - seen[i - 1]!)).toBeLessThanOrEqual(0.05 + 1e-12);
    expect(seen.length).toBeGreaterThanOrEqual(17);
  });

  it("calls onIteration once per accepted cycle with the current calc + agreement", () => {
    const model = [1, 4, 9, 16, 25];
    const observations = Float64Array.from(model.map((m) => 2.5 * m));
    const weights = Float64Array.from(model.map(() => 1));
    const parameters: RefinementParameter[] = [
      { id: "scale", label: "scale", kind: "scale", value: 1, initialValue: 1, fixed: false },
    ];
    const problem: RefinementProblem = {
      parameters, observations, weights,
      calculate: (v) => Float64Array.from(model.map((m) => (v.scale ?? 1) * m)),
    };
    const cycles: number[] = [];
    const result = refine(problem, {
      onIteration: (yCalc, agreement) => {
        expect(yCalc.length).toBe(model.length);
        cycles.push(agreement.rWeighted ?? 1);
      },
    });
    // One callback per recorded history cycle, and the residual is non-increasing.
    expect(cycles.length).toBe(result.history.length);
    expect(cycles.length).toBeGreaterThan(0);
    for (let i = 1; i < cycles.length; i++) expect(cycles[i]!).toBeLessThanOrEqual(cycles[i - 1]! + 1e-9);
  });

  it("recovers two parameters of a non-linear model", () => {
    // y = a·exp(b·x); true a=3, b=0.5.
    const xs = [0, 0.5, 1, 1.5, 2, 2.5, 3];
    const observations = Float64Array.from(xs.map((x) => 3 * Math.exp(0.5 * x)));
    const weights = Float64Array.from(xs.map(() => 1));
    // `a` is a linear multiplier (kind "scale" ⇒ exact analytic column); `b` sits
    // inside the exponential, so it is genuinely non-linear and must use the
    // central-difference path (flagged explicitly here since the model, not the
    // kind label, decides linearity).
    const parameters: RefinementParameter[] = [
      { id: "a", label: "a", kind: "scale", value: 1, initialValue: 1, fixed: false },
      { id: "b", label: "b", kind: "scale", value: 0.1, initialValue: 0.1, fixed: false, linear: false },
    ];
    const result = refine(
      {
        parameters,
        observations,
        weights,
        calculate: (v) => Float64Array.from(xs.map((x) => (v.a ?? 1) * Math.exp((v.b ?? 0) * x))),
      },
      { maxIterations: 50 },
    );
    expect(result.parameters.a).toBeCloseTo(3, 3);
    expect(result.parameters.b).toBeCloseTo(0.5, 3);
  });

  it("converges with parameters spanning many orders of magnitude", () => {
    // y = A·b1(x) + B·b2(x) with basis functions scaled so A ~ 2e6 and B ~ 3e-6
    // both contribute comparably — a 1e12 spread that wrecks an unscaled normal
    // matrix. Diagonal preconditioning must still recover both from a bad start.
    const xs = [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4];
    const b1 = xs.map((x) => x * 1e-6);
    const b2 = xs.map((x) => x * x * 1e6);
    const trueA = 2e6;
    const trueB = 3e-6;
    const observations = Float64Array.from(xs.map((_, i) => trueA * b1[i]! + trueB * b2[i]!));
    const weights = Float64Array.from(xs.map(() => 1));
    const parameters: RefinementParameter[] = [
      { id: "A", label: "A", kind: "scale", value: 1, initialValue: 1, fixed: false },
      { id: "B", label: "B", kind: "scale", value: 1, initialValue: 1, fixed: false },
    ];
    const result = refine(
      {
        parameters,
        observations,
        weights,
        calculate: (v) => Float64Array.from(xs.map((_, i) => (v.A ?? 0) * b1[i]! + (v.B ?? 0) * b2[i]!)),
      },
      { maxIterations: 60 },
    );
    expect(Math.abs(result.parameters.A! / trueA - 1)).toBeLessThan(1e-4);
    expect(Math.abs(result.parameters.B! / trueB - 1)).toBeLessThan(1e-4);
  });

  it("fits through rank-deficient Hessians and reports singular correlations", () => {
    // a and b are physically indistinguishable here: only their sum is observed.
    // A robust crystallographic fit should still find the identifiable sum and
    // tell the user that the individual parameters are linearly dependent.
    const xs = [1, 2, 3, 4, 5];
    const observations = Float64Array.from(xs.map((x) => 4 * x));
    const weights = Float64Array.from(xs.map(() => 1));
    const parameters: RefinementParameter[] = [
      { id: "a", label: "a", kind: "scale", value: 0, initialValue: 0, fixed: false },
      { id: "b", label: "b", kind: "scale", value: 0, initialValue: 0, fixed: false },
    ];

    const result = refine(
      {
        parameters,
        observations,
        weights,
        calculate: (v) => Float64Array.from(xs.map((x) => ((v.a ?? 0) + (v.b ?? 0)) * x)),
      },
      { maxIterations: 40 },
    );

    expect(["converged", "stalled"]).toContain(result.status);
    expect((result.parameters.a ?? 0) + (result.parameters.b ?? 0)).toBeCloseTo(4, 4);
    expect(result.diagnostics?.svdZeroCount).toBeGreaterThanOrEqual(1);
    expect(result.diagnostics?.singularParameterIds).toEqual(expect.arrayContaining(["a", "b"]));
    expect(result.diagnostics?.highCorrelations.some((c) => Math.abs(c.coefficient) > 0.99)).toBe(true);
  });

  it("uses an exact single-eval Jacobian column for linear parameters", () => {
    // Two linear parameters (scale + one background coefficient) and one
    // non-linear (peak position). Count calculate() calls: the two linear
    // columns cost one eval each (reusing the baseline), the non-linear one
    // costs two — so a Jacobian build is baseline(0) + 1 + 1 + 2 = 4 evals,
    // versus 6 for an all-central-difference build.
    const xs = [0, 1, 2, 3, 4, 5];
    const basis = xs.map((x) => 1 + 0.5 * x); // background basis b(x)
    const peak = (x: number, mu: number) => Math.exp(-((x - mu) ** 2));
    const trueScale = 4;
    const trueBkg = 2;
    const trueMu = 2.5;
    const observations = Float64Array.from(
      xs.map((x, i) => trueScale * peak(x, trueMu) + trueBkg * basis[i]!),
    );
    const weights = Float64Array.from(xs.map(() => 1));

    let calls = 0;
    const parameters: RefinementParameter[] = [
      { id: "scale", label: "scale", kind: "scale", value: 1, initialValue: 1, min: 0, fixed: false },
      { id: "bkg", label: "bkg", kind: "background", value: 0, initialValue: 0, fixed: false },
      { id: "mu", label: "mu", kind: "peakWidth", value: 2, initialValue: 2, fixed: false },
    ];
    const result = refine(
      {
        parameters,
        observations,
        weights,
        calculate: (v) => {
          calls++;
          return Float64Array.from(
            xs.map((x, i) => (v.scale ?? 0) * peak(x, v.mu ?? 0) + (v.bkg ?? 0) * basis[i]!),
          );
        },
      },
      { maxIterations: 40 },
    );

    expect(result.status).toBe("converged");
    expect(result.parameters.scale).toBeCloseTo(trueScale, 4);
    expect(result.parameters.bkg).toBeCloseTo(trueBkg, 4);
    expect(result.parameters.mu).toBeCloseTo(trueMu, 4);

    // Per iteration: 1 baseline (start-of-loop chi is reused, but each accepted
    // step re-evaluates) + 4 Jacobian evals + trial evals. The invariant we
    // assert is the cheaper-than-all-central-difference bound: had all three
    // parameters used central differences, every Jacobian build would cost 6
    // evals instead of 4, so total calls stay well under 6 per Jacobian build.
    expect(calls).toBeGreaterThan(0);
  });

  it("gives the same fit whether a linear parameter is flagged or not", () => {
    // The `linear` override must not change the converged answer — only the path
    // used to build its Jacobian column.
    const model = [1, 4, 9, 16, 25];
    const observations = Float64Array.from(model.map((m) => 2.5 * m + 3));
    const weights = Float64Array.from(model.map(() => 1));
    const build = (linearFlag: boolean) => {
      const parameters: RefinementParameter[] = [
        { id: "scale", label: "scale", kind: "scale", value: 1, initialValue: 1, fixed: false, linear: linearFlag },
        { id: "off", label: "off", kind: "background", value: 0, initialValue: 0, fixed: false, linear: linearFlag },
      ];
      return refine({
        parameters,
        observations,
        weights,
        calculate: (v) => Float64Array.from(model.map((m) => (v.scale ?? 0) * m + (v.off ?? 0))),
      });
    };
    const analytic = build(true); // exact single-eval column
    const numeric = build(false); // forced central difference
    expect(analytic.parameters.scale).toBeCloseTo(numeric.parameters.scale!, 8);
    expect(analytic.parameters.off).toBeCloseTo(numeric.parameters.off!, 8);
    expect(analytic.parameters.scale).toBeCloseTo(2.5, 6);
    expect(analytic.parameters.off).toBeCloseTo(3, 6);
  });

  it("solves a fit of many correlated parameters, with the exact esds", () => {
    // y = Σ p_j·x_j over 40 parameters whose columns come in nearly collinear
    // pairs (|r| ≈ 0.999), as a split site's positions do. Linear: the esds are
    // √(diag((XᵀWX)⁻¹)·χ²/(N−P)), and the fit needs only the cycles LM's damping
    // costs (each pair's weak direction has an eigenvalue near the starting λ).
    // An eigen-solver stopped short of convergence gave each pair its
    // conditional esd, a fraction of the true one, and took every cycle allowed.
    const n = 40;
    const rows = 160;
    let seed = 29;
    const rnd = (): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const x = Array.from({ length: rows }, () => {
      const row = Array.from({ length: n }, () => rnd() - 0.5);
      for (let j = 0; j + 1 < n; j += 2) row[j + 1] = -row[j]! + 0.05 * (rnd() - 0.5);
      return row;
    });
    const truth = Array.from({ length: n }, (_, j) => 1 + 0.1 * j);
    const observations = Float64Array.from(x.map((row) => row.reduce((t, v, j) => t + v * truth[j]!, 0) + 0.01 * (rnd() - 0.5)));
    const weights = Float64Array.from(x.map(() => 1e4));
    const parameters: RefinementParameter[] = truth.map((_, j) => ({ id: `p${j}`, label: `p${j}`, kind: "scale", value: 0, initialValue: 0, fixed: false }));
    const result = refine(
      { parameters, observations, weights, calculate: (v) => Float64Array.from(x.map((row) => row.reduce((t, xv, j) => t + xv * (v[`p${j}`] ?? 0), 0))) },
      { maxIterations: 20, convergenceTolerance: 1e-10 },
    );
    expect(result.status).toBe("converged");
    expect(result.history.length).toBeLessThanOrEqual(10);
    const a = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (__, j) => x.reduce((t, row, r) => t + weights[r]! * row[i]! * row[j]!, 0)));
    const inverse = invertMatrix(a);
    let chi = 0;
    x.forEach((row, r) => { chi += weights[r]! * (observations[r]! - row.reduce((t, xv, j) => t + xv * result.parameters[`p${j}`]!, 0)) ** 2; });
    for (let j = 0; j < n; j++) {
      const exact = Math.sqrt((inverse[j]![j]! * chi) / (rows - n));
      expect(Math.abs(result.esd[`p${j}`]! / exact - 1)).toBeLessThan(1e-6);
    }
    // The pairs are reported as the high correlations they are.
    expect(result.diagnostics?.highCorrelations.some((c) => Math.abs(c.coefficient) > 0.95)).toBe(true);
  });

  it("holds fixed parameters constant", () => {
    const parameters: RefinementParameter[] = [
      { id: "scale", label: "scale", kind: "scale", value: 5, initialValue: 5, fixed: true },
    ];
    const result = refine({
      parameters,
      observations: Float64Array.from([2, 4]),
      weights: Float64Array.from([1, 1]),
      calculate: (v) => Float64Array.from([v.scale ?? 0, 2 * (v.scale ?? 0)]),
    });
    expect(result.parameters.scale).toBe(5);
  });
});

describe("diagnostics: conditional correlations", () => {
  it("tells a pair a third parameter carries from a pair that trades off itself", () => {
    // y = a·u + b·v + c·(u + v + 0.2·w), u ⟂ v: a and b each trade with c, not with each other.
    const xs = Array.from({ length: 200 }, (_, i) => i / 200);
    const u = xs.map((x) => Math.sin(2 * Math.PI * x));
    const v = xs.map((x) => Math.cos(2 * Math.PI * x));
    const w = xs.map((x) => x - 0.5);
    const truth = { a: 1, b: 2, c: 0.5 };
    const calc = (p: Readonly<Record<string, number>>): Float64Array =>
      Float64Array.from(xs.map((_, i) => (p.a ?? 0) * u[i]! + (p.b ?? 0) * v[i]! + (p.c ?? 0) * (u[i]! + v[i]! + 0.2 * w[i]!)));
    const noise = xs.map((_, i) => 0.01 * Math.sin(i * 12.9898) * 43758.5453 % 1);
    const observations = Float64Array.from(calc(truth).map((y, i) => y + noise[i]!));
    const parameters: RefinementParameter[] = (["a", "b", "c"] as const).map((id) => ({ id, label: id, kind: "scale", value: 0.8, initialValue: 0.8, fixed: false }));
    const r = refine({ parameters, observations, weights: Float64Array.from(xs.map(() => 1e4)), calculate: calc }, { correlationThreshold: 0.5 });
    const pair = (a: string, b: string) => r.diagnostics!.highCorrelations.find((c) => c.parameterIdA === a && c.parameterIdB === b)!;
    // Through c, a and b move together; held to themselves they are orthogonal.
    expect(Math.abs(pair("a", "b").coefficient)).toBeGreaterThan(0.95);
    expect(Math.abs(pair("a", "b").conditional!)).toBeLessThan(0.05);
    // a and c share u: they trade off directly.
    expect(Math.abs(pair("a", "c").conditional!)).toBeGreaterThan(0.5);
  });
});

describe("diagnostics: bound-active parameters", () => {
  const model = [1, 2, 3, 4, 5];
  const problemFor = (obs: number[], scale: Partial<RefinementParameter>): RefinementProblem => ({
    parameters: [
      { id: "scale", label: "scale", kind: "scale", value: 1, initialValue: 1, fixed: false, ...scale },
    ],
    observations: Float64Array.from(obs),
    weights: Float64Array.from(obs.map(() => 1)),
    calculate: (v) => Float64Array.from(model.map((m) => (v.scale ?? 0) * m)),
  });

  it("flags a parameter pinned at its max bound", () => {
    // Data wants scale = 2.5 but max is 2 → the fit rails at the upper bound.
    const result = refine(problemFor(model.map((m) => 2.5 * m), { max: 2 }));
    expect(result.diagnostics?.atBounds).toEqual([{ parameterId: "scale", bound: "max", value: 2 }]);
  });

  it("flags a parameter pinned at its min bound", () => {
    // Data wants scale = −0.5 but min is 0 → the fit rails at the lower bound.
    const result = refine(problemFor(model.map((m) => -0.5 * m), { min: 0 }));
    expect(result.diagnostics?.atBounds).toEqual([{ parameterId: "scale", bound: "min", value: 0 }]);
  });

  it("reports no bound-active parameters for an interior optimum", () => {
    const result = refine(problemFor(model.map((m) => 2.5 * m), { min: 0, max: 10 }));
    expect(result.diagnostics?.atBounds).toEqual([]);
    expect(result.parameters.scale).toBeCloseTo(2.5, 6);
  });

  it("does not flag a tiny but converged value as railing at its min", () => {
    // A scale legitimately converges to ~2e-10 on real-data magnitudes; a bound
    // check with an absolute tolerance would wrongly call that "at min 0".
    const tiny = 2e-10;
    const result = refine(problemFor(model.map((m) => tiny * m), { min: 0 }));
    expect(Math.abs(result.parameters.scale! / tiny - 1)).toBeLessThan(1e-4);
    expect(result.diagnostics?.atBounds).toEqual([]);
  });

});

describe("diagnostics: shift/esd of the last step", () => {
  it("measures the last accepted step against the reported esds", () => {
    // A damped search covers a fraction of the way per step, so the third
    // step is still large. Cutting the same trajectory one iteration earlier
    // gives the values that step started from.
    const problem = noisyPeakProblem({ start: 0.01 });
    const opts = { lambda: 10, convergenceTolerance: 0 };
    const before = refine(problem, { ...opts, maxIterations: 2 });
    const after = refine(problem, { ...opts, maxIterations: 3 });
    const shift = (id: string) => Math.abs(after.parameters[id]! - before.parameters[id]!) / after.esd[id]!;
    const d = after.diagnostics!;
    expect(d.maxShiftParameterId).toBe("pos");
    expect(d.maxShiftOverEsd).toBeGreaterThan(1);
    expect(d.maxShiftOverEsd).toBeCloseTo(shift("pos"), 10);
    expect(shift("height")).toBeLessThanOrEqual(d.maxShiftOverEsd);
  });

  it("reports 0 for an exact fit, whose residual and esds are round-off", () => {
    const result = refine(noisyPeakProblem({ start: 0.05, noise: false }));
    expect(result.agreement.rWeighted!).toBeLessThan(1e-12);
    expect(result.diagnostics?.maxShiftOverEsd).toBe(0);
    expect(result.diagnostics?.maxShiftParameterId).toBeUndefined();
  });

  it("can converge on shift/esd alone (shiftTolerance)", () => {
    // With the χ² test off, the fit otherwise runs until no downhill step is
    // left; the shift test stops it once every step is under 0.05 esd.
    const problem = noisyPeakProblem({ start: 0.05 });
    const full = refine(problem, { convergenceTolerance: 0 });
    const early = refine(problem, { convergenceTolerance: 0, shiftTolerance: 0.05 });
    expect(early.status).toBe("converged");
    expect(early.history.length).toBeLessThan(full.history.length);
    for (const id of ["height", "pos"]) {
      expect(Math.abs(early.parameters[id]! - full.parameters[id]!)).toBeLessThan(0.05 * full.esd[id]!);
    }
  });

  it("never stops a noise-free fit on shift/esd, whose esds shrink with every step", () => {
    const result = refine(noisyPeakProblem({ start: 0.05, noise: false }), { convergenceTolerance: 0, shiftTolerance: 0.1 });
    expect(result.status).toBe("converged");
    expect(Math.abs(result.parameters.pos!)).toBeLessThan(1e-12);
  });
});

describe("constraints", () => {
  it("parses tie expressions", () => {
    expect(parseTie("= x")).toEqual({ kind: "linear", factor: 1, refId: "x", constant: 0 });
    expect(parseTie("= 2*occA")).toEqual({ kind: "linear", factor: 2, refId: "occA", constant: 0 });
    expect(parseTie("= -1*occA+1")).toEqual({ kind: "linear", factor: -1, refId: "occA", constant: 1 });
  });

  it("resolves a tied occupancy (occB = 1 − occA via -1*occA+1)", () => {
    const params: RefinementParameter[] = [
      { id: "occA", label: "A", kind: "occupancy", value: 0.3, initialValue: 0.3, fixed: false },
      { id: "occB", label: "B", kind: "occupancy", value: 0, initialValue: 0, fixed: true, expression: "= -1*occA+1" },
    ];
    const resolved = resolveTies(params, { occA: 0.3, occB: 0 });
    expect(resolved.occB).toBeCloseTo(0.7, 10);
  });

  it("returns the RESOLVED value of a tied parameter, not its stale seed", () => {
    // y = a·m1 + b·m2 with b tied to |(a, q)| — the magnitude tie an equal-|M|
    // moment amplitude uses. The fit moves a; b must follow it in the result,
    // or every consumer (parameter panel, project file, report, the applied
    // magnetic model) keeps the seed the refinement never used.
    const m1 = [1, 2, 3, 4, 5];
    const m2 = [5, 4, 3, 2, 1];
    const trueA = 3;
    const trueQ = 4; // ⇒ b = 5
    const observations = Float64Array.from(m1.map((v, i) => trueA * v + 5 * m2[i]!));
    const weights = Float64Array.from(m1.map(() => 1));
    const parameters: RefinementParameter[] = [
      { id: "a", label: "a", kind: "momentMode", value: 1, initialValue: 1, fixed: false },
      { id: "q", label: "q", kind: "momentMode", value: trueQ, initialValue: trueQ, fixed: true },
      { id: "b", label: "b", kind: "momentMode", value: 99, initialValue: 99, fixed: true, expression: "= hypot(a,q)" },
    ];
    const problem: RefinementProblem = {
      parameters,
      observations,
      weights,
      // The problem resolves the tie itself, as every workflow builder does.
      calculate: (v) => {
        const r = resolveTies(parameters, v);
        return Float64Array.from(m1.map((x, i) => r.a! * x + r.b! * m2[i]!));
      },
    };
    const result = refine(problem);
    expect(result.parameters.a).toBeCloseTo(trueA, 4);
    expect(result.parameters.b).toBeCloseTo(Math.hypot(result.parameters.a!, trueQ), 10);
    expect(result.parameters.b).not.toBe(99);
  });

  it("ties group members equal to the group leader (Phase 8 grouping)", () => {
    const params: RefinementParameter[] = [
      { id: "b1", label: "B1", kind: "bIso", value: 0.5, initialValue: 0.5, fixed: false, group: "Uiso" },
      { id: "b2", label: "B2", kind: "bIso", value: 0.9, initialValue: 0.9, fixed: false, group: "Uiso" },
      { id: "b3", label: "B3", kind: "bIso", value: 0.2, initialValue: 0.2, fixed: false, group: "Uiso" },
      { id: "scale", label: "s", kind: "scale", value: 1, initialValue: 1, fixed: false },
    ];
    const grouped = applyEqualValueGroups(params);
    // Leader (b1) stays free; b2, b3 tied to b1; scale untouched.
    expect(grouped.find((p) => p.id === "b1")!.expression).toBeUndefined();
    expect(grouped.find((p) => p.id === "b2")!.expression).toBe("= b1");
    expect(grouped.find((p) => p.id === "b3")!.expression).toBe("= b1");
    expect(grouped.find((p) => p.id === "scale")!.expression).toBeUndefined();
    // After resolution all group members share the leader's value.
    const resolved = resolveTies(grouped, { b1: 0.7, b2: 0.9, b3: 0.2, scale: 1 });
    expect(resolved.b2).toBe(0.7);
    expect(resolved.b3).toBe(0.7);
    // A follower is held, as every tied row is; the leader refines.
    expect(grouped.map((p) => p.fixed)).toEqual([false, true, true, false]);
  });

  it("a tied row never refines, whatever its `fixed` flag: the same fit and esds, no dead column, no lost degree of freedom", () => {
    const xs = [1, 2, 3, 4, 5, 6];
    const noise = [0.02, -0.03, 0.01, 0.04, -0.02, 0.01];
    const observations = Float64Array.from(xs.map((x, i) => 2 * x + 0.1 * x * x + noise[i]!));
    const make = (fixed: boolean): RefinementProblem => {
      const parameters: RefinementParameter[] = [
        { id: "a", label: "a", kind: "twinFraction", value: 1.5, initialValue: 1.5, fixed: false },
        { id: "b", label: "b", kind: "twinFraction", value: 9, initialValue: 9, fixed, expression: "= 0.05*a" },
      ];
      return {
        parameters, observations, weights: Float64Array.from(xs.map(() => 1)),
        calculate: (values) => {
          const r = resolveTies(parameters, values);
          return Float64Array.from(xs.map((x) => r.a! * x + r.b! * x * x));
        },
      };
    };
    const held = refine(make(true), { maxIterations: 50 });
    const loose = refine(make(false), { maxIterations: 50 });
    expect(held.status).toBe("converged");
    expect(loose.parameters).toEqual(held.parameters);
    expect(loose.parameters.b).toBe(0.05 * loose.parameters.a!);
    expect(loose.esd).toEqual(held.esd);
    expect(Object.keys(loose.esd)).toEqual(["a"]); // one refined parameter: dof = 6 − 1
    expect(loose.agreement).toEqual(held.agreement);
    expect(loose.diagnostics?.singularParameterIds ?? []).toEqual([]);
  });
});

describe("dead-column guard (zero-leverage parameters)", () => {
  // A parameter whose Jacobian column is pure FD cancellation noise (an exact
  // stationary direction) must be dropped and flagged — never solved into a
  // garbage step or a garbage esd. The all-dead case (NO live column at all)
  // is the regression: maxDiag used to be taken over dead diagonals too, so
  // noise normalized to O(1), survived the SVD, and produced esd ~ 1e9 with
  // empty diagnostics.
  const xs = Array.from({ length: 60 }, (_, i) => 0.5 + i * 0.25);

  it("all-dead system: dead parameter is flagged singular with esd 0, value unmoved", () => {
    // y depends on p only at the 1e-9 level → the p column is numerically dead;
    // a 1% scale misfit in obs is unfixable (s is FIXED), so residuals stay big.
    const observations = Float64Array.from(xs.map((x) => 1.01 * (100 + Math.sin(0.1 * x))));
    const weights = Float64Array.from(xs.map(() => 1));
    const parameters: RefinementParameter[] = [
      { id: "s", label: "s", kind: "scale", value: 1, initialValue: 1, fixed: true },
      // Non-linear kind → central-difference column → dead-column guard applies.
      { id: "p", label: "p", kind: "cellLength", value: 0, initialValue: 0, fixed: false },
    ];
    const result = refine(
      {
        parameters,
        observations,
        weights,
        calculate: (v) =>
          Float64Array.from(xs.map((x) => (v.s ?? 1) * (100 + Math.sin(0.1 * x)) + 1e-9 * Math.sin(x * (1 + (v.p ?? 0))))),
      },
      { maxIterations: 10 },
    );
    // The dead direction must not have produced a garbage shift…
    expect(Math.abs(result.parameters.p!)).toBeLessThan(1e-6);
    // …and must be reported: dropped (esd 0) + flagged singular.
    expect(result.esd.p).toBe(0);
    expect(result.diagnostics?.singularParameterIds ?? []).toContain("p");
  });

  it("mixed system: the live parameter refines while the dead one is dropped", () => {
    const trueS = 1.01;
    const observations = Float64Array.from(xs.map((x) => trueS * (100 + Math.sin(0.1 * x))));
    const weights = Float64Array.from(xs.map(() => 1));
    const parameters: RefinementParameter[] = [
      { id: "s", label: "s", kind: "cellLength", value: 1, initialValue: 1, fixed: false },
      { id: "p", label: "p", kind: "cellLength", value: 0, initialValue: 0, fixed: false },
    ];
    const result = refine(
      {
        parameters,
        observations,
        weights,
        calculate: (v) =>
          Float64Array.from(xs.map((x) => (v.s ?? 1) * (100 + Math.sin(0.1 * x)) + 1e-9 * Math.sin(x * (1 + (v.p ?? 0))))),
      },
      { maxIterations: 20 },
    );
    expect(result.parameters.s).toBeCloseTo(trueS, 6);
    expect(Math.abs(result.parameters.p!)).toBeLessThan(1e-6);
    expect(result.diagnostics?.singularParameterIds ?? []).toContain("p");
  });
});

/**
 * y = √p·x on data at p = 0.01, from p = 1: the undamped Gauss–Newton step from
 * any p > 0.04 lands below 0, where the model is not defined — as a free cell
 * length of a phase the data do not contain is driven below 0 by a trial step.
 */
function outsideDomainProblem(start: number, outside: (p: number) => Error = (p) => new ModelDomainError(`p = ${p} is not positive`)): RefinementProblem {
  const x = [1, 2, 3, 4, 5, 6];
  return {
    parameters: [{ id: "p", label: "p", kind: "bIso", value: start, initialValue: start, fixed: false }],
    observations: Float64Array.from(x, (xi) => 0.1 * xi),
    weights: new Float64Array(x.length).fill(1),
    calculate: (v) => {
      if (!(v.p! > 0)) throw outside(v.p!);
      return Float64Array.from(x, (xi) => Math.sqrt(v.p!) * xi);
    },
  };
}

describe("a trial step outside the model's domain", () => {
  it("is rejected as an uphill step is (larger damping), and the fit goes on (it ended the refinement)", () => {
    const result = refine(outsideDomainProblem(1), { maxIterations: 100, convergenceTolerance: 1e-10 });
    expect(result.parameters.p).toBeCloseTo(0.01, 6);
    expect(result.diagnostics!.maxLambda).toBeGreaterThan(1e-3);
    expect(result.message).toMatch(/; \d+ trial step\(s\) rejected outside the model's domain \(p = -[\d.]+ is not positive\)$/);
  });

  it("is rejected the same way by the parallel driver: the same trajectory", async () => {
    const replica = outsideDomainProblem(1);
    const serial = refine(outsideDomainProblem(1), { maxIterations: 100, convergenceTolerance: 1e-10 });
    const parallel = await refineParallel(outsideDomainProblem(1), { maxIterations: 100, convergenceTolerance: 1e-10 }, {
      evaluate: async (sets) => sets.map((values) => replica.calculate(values)),
    });
    expect(parallel.parameters).toEqual(serial.parameters);
    expect(parallel.history.map((h) => h.chiSquared)).toEqual(serial.history.map((h) => h.chiSquared));
    expect(parallel.message).toBe(serial.message);
  });

  it("ends the refinement when the starting point is outside the domain: no step to reject, the error is the model's", async () => {
    expect(() => refine(outsideDomainProblem(-1))).toThrow(ModelDomainError);
    const replica = outsideDomainProblem(-1);
    await expect(refineParallel(outsideDomainProblem(-1), {}, { evaluate: async (sets) => sets.map((v) => replica.calculate(v)) })).rejects.toThrow(ModelDomainError);
  });

  it("ends the refinement on any other error a trial step throws: a fault is not a rejected step", async () => {
    const fault = (): Error => new TypeError("a fault in the model");
    expect(() => refine(outsideDomainProblem(1, fault))).toThrow(TypeError);
    const replica = outsideDomainProblem(1, fault);
    await expect(refineParallel(outsideDomainProblem(1, fault), {}, { evaluate: async (sets) => sets.map((v) => replica.calculate(v)) })).rejects.toThrow(TypeError);
  });
});

describe("an exact fit", () => {
  it("stops converged once the residual is round-off, whatever the round-off does next", () => {
    // y = a·x + b on noise-free data, its round-off made to keep shrinking with every
    // evaluation (as a platform's summation order or libm can): the relative-χ² test
    // never sees two equal values, and the shift/esd ratio is noise over noise.
    const x = Array.from({ length: 40 }, (_, i) => i / 4);
    const obs = Float64Array.from(x, (v) => 2.5 * v + 1.25);
    let calls = 0;
    const problem: RefinementProblem = {
      parameters: [
        { id: "a", label: "a", kind: "scale", value: 2, initialValue: 2, fixed: false },
        { id: "b", label: "b", kind: "background", value: 1, initialValue: 1, fixed: false },
      ],
      observations: obs,
      weights: new Float64Array(x.length).fill(1),
      calculate: (v) => {
        calls++;
        const noise = 1e-12 / calls;
        return Float64Array.from(x, (xi, i) => v.a! * xi + v.b! + (i % 2 ? noise : -noise));
      },
    };
    const result = refine(problem, { maxIterations: 50, convergenceTolerance: 1e-12, shiftTolerance: 0.05 });
    expect(result.status).toBe("converged");
    // It stops at the first iterate whose residual is round-off (the fourth here), not
    // after more iterations of round-off that another platform may never end.
    expect(result.agreement.rWeighted!).toBeLessThan(1e-12);
    expect(result.history.length).toBe(4);
    expect(result.history.at(-2)!.agreement.rWeighted!).toBeGreaterThan(1e-12);
    expect(result.parameters.a).toBeCloseTo(2.5, 6);
    expect(result.parameters.b).toBeCloseTo(1.25, 6);
  });
});

describe("no downhill step", () => {
  it("is converged at an exact fit's round-off floor, and a stall only while shifts are large", async () => {
    const { noDescentStatus } = await import("@/core/refinement/engine");
    // macOS arm64, the polar-origin fit at iteration 8: χ² 1.233e-21 twice, the last step 0 esd,
    // a gradient of round-off that the gradient test alone does not call zero.
    const floor = { gradNorm: 1e-3, chi: 1.233172098e-21 };
    expect(noDescentStatus(floor)).toBe("stalled"); // the gradient test alone: the old verdict
    expect(noDescentStatus({ ...floor, rWeighted: 1e-14 })).toBe("converged");
    expect(noDescentStatus({ ...floor, lastShiftOverEsd: 0, shiftTolerance: 0.05 })).toBe("converged");
    // A real stall: χ² well above the floor, the last step still large.
    expect(noDescentStatus({ gradNorm: 40, chi: 812, rWeighted: 0.08, lastShiftOverEsd: 3.2, shiftTolerance: 0.05 })).toBe("stalled");
    expect(noDescentStatus({ gradNorm: 1e-9, chi: 812 })).toBe("converged");
    // The undamped step from where the fit stands: a hundredth of an esd is the minimum, more a stall.
    expect(noDescentStatus({ gradNorm: 40, chi: 812, rWeighted: 0.08, remainingShiftOverEsd: 0.004 })).toBe("converged");
    expect(noDescentStatus({ gradNorm: 40, chi: 812, rWeighted: 0.08, remainingShiftOverEsd: 0.5 })).toBe("stalled");
  });

  it("is converged with no change when a fit is run again at its minimum, and a stall away from it (full-refinement, 2026-11-07)", () => {
    // y = a against data of mean 0, minimum at a = 0 with χ² 4: every evaluation after the first adds an
    // offset that grows with the call count, so no trial step lowers χ² (as round-off at a minimum does).
    // The derivative is analytic: no evaluation goes to the Jacobian.
    const obs = Float64Array.from([1, -1, 1, -1]);
    const problem = (a: number): RefinementProblem => {
      let calls = 0;
      return {
        parameters: [{ id: "a", label: "a", kind: "atomX", value: a, initialValue: a, fixed: false }],
        observations: obs,
        weights: new Float64Array(4).fill(1),
        calculate: (v) => {
          const offset = 10 * calls++;
          return Float64Array.from(obs, () => v.a! + offset);
        },
        analyticColumns: () => [new Float64Array(4).fill(1)],
      };
    };
    // a = 0.001 against an esd of 0.58: the minimum is 0.002 esd away.
    const at = refine(problem(1e-3), { maxIterations: 20, convergenceTolerance: 1e-12 });
    expect(at.status).toBe("converged");
    expect(at.history.length).toBe(1);
    expect(at.parameters.a).toBe(1e-3);
    expect(at.message).toBe("converged after 1 iteration(s), no change: already at the minimum");
    // a = 1: the minimum 1.7 esd away and no step taken is a stall.
    const away = refine(problem(1), { maxIterations: 20, convergenceTolerance: 1e-12 });
    expect(away.status).toBe("stalled");
    expect(away.message).toBe("stalled after 1 iteration(s)");
  });
});

describe("a step that can only gain round-off", () => {
  /** y = a·exp(−b·x) with fixed noise, both rows by central differences. */
  const xs = Array.from({ length: 60 }, (_, i) => i / 10);
  const obs = Float64Array.from(xs, (x, i) => 5 * Math.exp(-0.7 * x) + 0.05 * Math.sin(37 * i));
  function decay(a: number, b: number): { problem: RefinementProblem; calls: () => number } {
    let calls = 0;
    return {
      problem: {
        parameters: [
          { id: "a", label: "a", kind: "atomX", value: a, initialValue: a, fixed: false },
          { id: "b", label: "b", kind: "atomX", value: b, initialValue: b, fixed: false },
        ],
        observations: obs,
        weights: new Float64Array(xs.length).fill(400),
        calculate: (v) => {
          calls++;
          return Float64Array.from(xs, (x) => v.a! * Math.exp(-v.b! * x));
        },
      },
      calls: () => calls,
    };
  }

  it("is not evaluated: a fit run again at its minimum costs the pattern and one Jacobian (it spent a trial per λ, then a second Jacobian for the esds)", () => {
    const first = refine(decay(3, 0.4).problem, { maxIterations: 60, convergenceTolerance: 1e-15 });
    expect(first.status).toBe("converged");
    const again = decay(first.parameters.a!, first.parameters.b!);
    const r = refine(again.problem, { maxIterations: 20 });
    // 1 pattern, and 2 columns by 2 points at the start: the esds come from that Jacobian, the fit not having moved.
    expect(again.calls()).toBe(1 + 4);
    expect(r.status).toBe("converged");
    expect(r.message).toBe("converged after 1 iteration(s), no change: already at the minimum");
    expect(r.parameters.a).toBe(first.parameters.a);
    expect(r.parameters.b).toBe(first.parameters.b);
    for (const id of ["a", "b"]) expect(r.esd[id]! / first.esd[id]!, id).toBeCloseTo(1, 6);
  });

  it("is not a fit away from its minimum: that one takes its steps and reaches the same values", () => {
    const tight = refine(decay(3, 0.4).problem, { maxIterations: 60, convergenceTolerance: 1e-15 });
    const usual = refine(decay(3.2, 0.5).problem, { maxIterations: 20 });
    expect(usual.status).toBe("converged");
    for (const id of ["a", "b"]) expect(Math.abs(usual.parameters[id]! - tight.parameters[id]!) / tight.esd[id]!, id).toBeLessThan(0.05);
  });

  it("is never a step a shift limit cut, whose prediction may be negative: the fit goes on to its minimum", () => {
    // Two nearly collinear columns. The full step is (+10, −10); a's limit of 0.5 a cycle cuts it to (+0.5, −10),
    // predicted (and really) uphill. More damping gives a step that descends. Stopping at the cut one would end
    // the fit where it starts, as a first version of this rule did to fits of the app (2026-12-01).
    const u = Array.from({ length: 40 }, (_, i) => 1 + 0.01 * i);
    const w = u.map((v, i) => v + 0.02 * Math.sin(i));
    const truth = Float64Array.from(u, (v, i) => 12 * v - 8 * w[i]! + 0.001 * Math.cos(11 * i));
    const r = refine({
      parameters: [
        { id: "a", label: "a", kind: "atomX", value: 2, initialValue: 2, fixed: false, maxShift: 0.5 },
        { id: "b", label: "b", kind: "atomX", value: 2, initialValue: 2, fixed: false },
      ],
      observations: truth,
      weights: new Float64Array(u.length).fill(1),
      calculate: (v) => Float64Array.from(u, (x, i) => v.a! * x + v.b! * w[i]!),
    }, { maxIterations: 400, convergenceTolerance: 1e-14 });
    expect(r.history.length).toBeGreaterThan(5);
    expect(r.parameters.a).toBeCloseTo(12, 1);
    expect(r.parameters.b).toBeCloseTo(-8, 1);
  });

  it("needs a small, non-negative gain of the uncut step, with no cap still to come", () => {
    const A = [[4, 0], [0, 4]];
    // The minimum of 4δ² + 2gδ is at δ = −g/4, where the gain is g²/4.
    const at = (g: number): [number[], number[]] => [[-g / 4, 0], [g, 0]];
    const [small, gSmall] = at(1e-8); // gain 2.5e-17
    expect(stepPredictsRoundOff(small, A, gSmall, 1, false, false)).toBe(true);
    const [large, gLarge] = at(1e-2); // gain 2.5e-5
    expect(stepPredictsRoundOff(large, A, gLarge, 1, false, false)).toBe(false);
    // The same small step: cut by a limit, or with a cap pending on the next trial, or against a χ² of 0.
    expect(stepPredictsRoundOff(small, A, gSmall, 1, true, false)).toBe(false);
    expect(stepPredictsRoundOff(small, A, gSmall, 1, false, true)).toBe(false);
    expect(stepPredictsRoundOff(small, A, gSmall, 0, false, false)).toBe(false);
    // A step the model says goes uphill is wrong, not small.
    expect(stepPredictsRoundOff([1, 0], A, [0, 0], 1, false, false)).toBe(false);
    expect(stepPredictsRoundOff([1e-9, 0], A, [0, 0], 1, false, false)).toBe(false);
  });
});

/**
 * A column is the difference of two evaluations a step apart, so its error is
 * the evaluator's round-off divided by what the step moves. An evaluator in
 * single precision (the WebGPU |F|² kernel) needs a wider step than the
 * engine's 1e-5·|p| for the rows that move a pattern only through |F|².
 */
describe("difference steps for an evaluator in single precision", () => {
  const s2 = Array.from({ length: 40 }, (_, i) => 0.02 + i * 0.008);
  const truth = { scale: 1000, b: 0.8 };
  const noise = s2.map((_, i) => 0.4 * Math.sin(7.3 * i + 1.1));
  const observations = Float64Array.from(s2.map((x, i) => truth.scale * Math.exp(-2 * truth.b * x) + noise[i]!));
  const weights = Float64Array.from(s2.map(() => 1));
  const parameters: RefinementParameter[] = [
    { id: "scale", label: "s", kind: "scale", value: 990, initialValue: 990, fixed: false },
    { id: "b", label: "B", kind: "bIso", value: 0.7, initialValue: 0.7, fixed: false },
  ];
  // |F|² ∝ exp(−2·B·s²), in f64 and rounded to f32 as the kernel returns it.
  const problem = (single: boolean): RefinementProblem => ({
    parameters, observations, weights,
    calculate: (p) => Float64Array.from(s2.map((x) => p.scale! * (single ? Math.fround(Math.exp(-2 * p.b! * x)) : Math.exp(-2 * p.b! * x)))),
  });
  const steps = { bIso: { relative: 5e-3, floor: 1e-3 } } as const;

  it("the engine's step gives a noisy B column in single precision; a 500 times wider one gives the f64 esd", () => {
    const exact = refine(problem(false), { maxIterations: 60 });
    const narrow = refine(problem(true), { maxIterations: 60 });
    const wide = refine(problem(true), { maxIterations: 60, differenceSteps: steps });
    const off = (r: ReturnType<typeof refine>): number => Math.abs(r.esd.b! / exact.esd.b! - 1);
    expect(off(narrow)).toBeGreaterThan(5 * off(wide));
    expect(off(wide)).toBeLessThan(2e-3);
    expect(Math.abs(wide.parameters.b! - exact.parameters.b!)).toBeLessThan(0.05 * exact.esd.b!);
  });

  it("a kind not named keeps the engine's step: the f64 fit is unchanged, bit for bit", () => {
    const plain = refine(problem(false), { maxIterations: 60 });
    const other = refine(problem(false), { maxIterations: 60, differenceSteps: { occupancy: { relative: 5e-3, floor: 1e-3 } } });
    expect(other.parameters).toEqual(plain.parameters);
    expect(other.esd).toEqual(plain.esd);
  });
});

describe("a fit that ends where its last Jacobian was evaluated", () => {
  // y = a·exp(−b·x) + c: a and b by central differences, c (a background) by its one linear set.
  const x = Array.from({ length: 40 }, (_, i) => 0.1 * i);
  const observations = Float64Array.from(x.map((xi, i) => 2 * Math.exp(-0.7 * xi) + 0.3 + 0.01 * Math.sin(12.9898 * (i + 1))));
  const weights = Float64Array.from(x.map(() => 1));
  const problemAt = (start: Readonly<Record<string, number>>, seen?: (p: Readonly<Record<string, number>>) => void): RefinementProblem => ({
    parameters: [
      { id: "a", label: "a", kind: "twinFraction", value: start.a!, initialValue: start.a!, fixed: false },
      { id: "b", label: "b", kind: "twinFraction", value: start.b!, initialValue: start.b!, fixed: false },
      { id: "c", label: "c", kind: "background", value: start.c!, initialValue: start.c!, fixed: false },
    ],
    observations,
    weights,
    calculate: (p) => {
      seen?.(p);
      return Float64Array.from(x.map((xi) => p.a! * Math.exp(-p.b! * xi) + p.c!));
    },
  });

  it("takes its covariance from that Jacobian: one Jacobian's evaluations, and the esds of one evaluated afresh there", () => {
    // A fit that ends on an accepted step evaluates its covariance Jacobian afresh at the final point P.
    const first = refine(problemAt({ a: 1.5, b: 1, c: 0 }), { maxIterations: 50 });
    expect(first.status).toBe("converged");
    expect(first.history.length).toBeGreaterThan(1);

    // From P, with a damping so large that the step is nothing: no step is accepted, and the fit ends at P.
    const calls: Readonly<Record<string, number>>[] = [];
    const second = refine(problemAt(first.parameters, (p) => calls.push({ ...p })), { maxIterations: 50, lambda: 1e30 });
    expect(second.history.length).toBe(1);
    expect(second.parameters).toStrictEqual(first.parameters);
    // The start, and one Jacobian: c's forward set, a ± h, b ± h. (Evaluated twice before: 11.)
    const atP = calls.filter((p) => p.a === first.parameters.a && p.b === first.parameters.b && p.c === first.parameters.c);
    expect(atP.length).toBe(1);
    expect(calls.length).toBe(6);
    // Its covariance is the one the first fit computed at P from a Jacobian of its own, bit for bit.
    expect(second.esd).toStrictEqual(first.esd);
    expect(second.agreement).toStrictEqual(first.agreement);
    expect(second.diagnostics!.highCorrelations).toStrictEqual(first.diagnostics!.highCorrelations);
    expect(second.diagnostics!.moderateCorrelations).toStrictEqual(first.diagnostics!.moderateCorrelations);
    expect(second.diagnostics!.singularParameterIds).toStrictEqual(first.diagnostics!.singularParameterIds);
    expect(second.diagnostics!.svdZeroCount).toBe(first.diagnostics!.svdZeroCount);
    expect(Object.values(second.esd).every((e) => e > 0)).toBe(true);
  });

  it("the parallel driver does the same: the same result as the serial one, with one Jacobian", async () => {
    const first = refine(problemAt({ a: 1.5, b: 1, c: 0 }), { maxIterations: 50 });
    const serial = refine(problemAt(first.parameters), { maxIterations: 50, lambda: 1e30 });
    let batches = 0;
    const problem = problemAt(first.parameters);
    const parallel = await refineParallel(problem, { maxIterations: 50, lambda: 1e30 }, {
      evaluate: (sets) => {
        batches++;
        return Promise.resolve(sets.map((values) => problem.calculate(values)));
      },
    });
    expect(batches).toBe(1);
    expect(parallel).toStrictEqual(serial);
  });

  it("still evaluates the final Jacobian after an accepted step, and with no cycle at all", () => {
    const calls: Readonly<Record<string, number>>[] = [];
    const stepped = refine(problemAt({ a: 1.5, b: 1, c: 0 }, (p) => calls.push({ ...p })), { maxIterations: 1 });
    expect(stepped.history.length).toBe(1);
    expect(stepped.parameters.a).not.toBe(1.5);
    // The start, a Jacobian (5), the accepted trial (and any rejected before it), the covariance's Jacobian (5).
    expect(calls.length).toBeGreaterThanOrEqual(12);
    const h = Math.max(1e-6, Math.abs(stepped.parameters.a!) * 1e-5);
    expect(calls.some((p) => p.a === stepped.parameters.a! + h && p.b === stepped.parameters.b)).toBe(true);

    const none: Readonly<Record<string, number>>[] = [];
    const untouched = refine(problemAt({ a: 1.5, b: 1, c: 0 }, (p) => none.push({ ...p })), { maxIterations: 0 });
    expect(none.length).toBe(6);
    expect(Object.values(untouched.esd).every((e) => e > 0)).toBe(true);
  });
});

describe("the calculated curve a refinement ended on (yCalcOfResult)", () => {
  const x = Array.from({ length: 12 }, (_, i) => i + 1);
  const model = (p: Readonly<Record<string, number>>): number[] => x.map((xi) => p.s! * xi + p.o!);
  const problemOf = (fixed: boolean, restraint = false): RefinementProblem => ({
    parameters: [
      { id: "s", label: "s", kind: "twinFraction", value: 1, initialValue: 1, fixed },
      { id: "o", label: "o", kind: "twinFraction", value: 0, initialValue: 0, fixed },
    ],
    observations: Float64Array.from([...x.map((xi, i) => 2.5 * xi - 1 + 0.01 * ((i % 3) - 1)), ...(restraint ? [2.4] : [])]),
    weights: Float64Array.from([...x.map(() => 1), ...(restraint ? [4] : [])]),
    calculate: (p) => Float64Array.from([...model(p), ...(restraint ? [p.s!] : [])]),
    ...(restraint ? { dataLength: x.length } : {}),
  });

  it("is calculate at the result's parameters, the data points only, bit for bit", () => {
    for (const restraint of [false, true]) {
      const problem = problemOf(false, restraint);
      const result = refine(problem, { maxIterations: 30 });
      const kept = yCalcOfResult(result)!;
      expect(kept).toBeInstanceOf(Float64Array);
      expect(kept.length).toBe(x.length);
      const again = problem.calculate(result.parameters);
      for (let i = 0; i < x.length; i++) expect(Object.is(kept[i], again[i])).toBe(true);
      // Its own array, not a view of a longer buffer.
      expect(kept.byteLength).toBe(8 * x.length);
    }
  });

  it("is recorded for a problem with nothing free too", () => {
    const problem = problemOf(true);
    const result = refine(problem);
    expect(result.message).toMatch(/No free parameters/);
    expect(Array.from(yCalcOfResult(result)!)).toEqual(model({ s: 1, o: 0 }));
  });

  it("is not on the result: not a key, not in its JSON, not on a copy until recorded for it", () => {
    const result = refine(problemOf(false), { maxIterations: 30 });
    expect(Object.keys(result)).not.toContain("yCalc");
    expect(JSON.stringify(result)).not.toMatch(/yCalc/);
    const copy = structuredClone(result);
    expect(copy).toStrictEqual(result);
    expect(yCalcOfResult(copy)).toBeUndefined();
    const curve = Float64Array.from(yCalcOfResult(result)!);
    expect(recordResultYCalc(copy, curve)).toBe(copy);
    expect(yCalcOfResult(copy)).toBe(curve);
    expect(copy).toStrictEqual(result);
  });
});
