import { describe, it, expect, expectTypeOf } from "vitest";
import type { RefinementParameter } from "@/core/refinement/types";
import { withValidUserTies } from "@/app/powderSession";
import { USER_TIE_GROUP, type ParsedTie, applyEqualValueGroups, checkEqualTies, complementOf, esdsWithTies, isUserTie, parseTie, remainderOf, renamedTie, resolveTies, tieReferences, tieStepLabel, withEqualTies, withoutTiedEsds } from "@/core/refinement/constraints";
import { refine } from "@/core/refinement/engine";

const p = (id: string, value: number, expression?: string): RefinementParameter =>
  ({ id, label: id, kind: "momentMode", value, initialValue: value, fixed: !!expression, ...(expression ? { expression } : {}) });

describe("tie expressions", () => {
  it("drops esds only for the ties in the current rows", () => {
    expectTypeOf<Parameters<typeof withoutTiedEsds>["length"]>().toEqualTypeOf<2>();
    const fit = { esd: { a: 1, b: 2 } };
    expect(withoutTiedEsds(fit, [p("a", 1), p("b", 1, "= a")])?.esd).toEqual({ a: 1 });
    expect(withoutTiedEsds(fit, [p("a", 1), p("b", 1)])).toBe(fit);
  });

  it.each([
    ["= pos_O1_0+0.5", { kind: "linear", factor: 1, refId: "pos_O1_0", constant: 0.5 }],
    ["= occ_Na1-0.25", { kind: "linear", factor: 1, refId: "occ_Na1", constant: -0.25 }],
    ["= occ_Na1+0.5", { kind: "linear", factor: 1, refId: "occ_Na1", constant: 0.5 }],
    ["= occ_A+1", { kind: "linear", factor: 1, refId: "occ_A", constant: 1 }],
    ["= B_C1+1", { kind: "linear", factor: 1, refId: "B_C1", constant: 1 }],
    ["= a", { kind: "linear", factor: 1, refId: "a", constant: 0 }],
    ["= -2*occ_Fe1 + 1", { kind: "linear", factor: -2, refId: "occ_Fe1", constant: 1 }],
    ["= 2*prop_k1+2", { kind: "linear", factor: 2, refId: "prop_k1", constant: 2 }],
    ["= +.5 * U_O1_0 - .25", { kind: "linear", factor: 0.5, refId: "U_O1_0", constant: -0.25 }],
    ["= B_C1-1", { kind: "linear", factor: 1, refId: "B_C1-1", constant: 0 }],
    ["= B_C1-0.4", { kind: "linear", factor: 1, refId: "B_C1", constant: -0.4 }],
    ["= 1 - sum(occ_A, occ_B, occ_C)", { kind: "sum", factor: -1, refIds: ["occ_A", "occ_B", "occ_C"], constant: 1 }],
    ["= sum(a,b)", { kind: "sum", factor: 1, refIds: ["a", "b"], constant: 0 }],
    ["= 2+0.5*sum(a,b)", { kind: "sum", factor: 0.5, refIds: ["a", "b"], constant: 2 }],
    ["= -sum(a)", { kind: "sum", factor: -1, refIds: ["a"], constant: 0 }],
    ["= hypot(a,b)", { kind: "norm", factor: 1, refIds: ["a", "b"] }],
    ["= -hypot(mom_Mn1_0, mom_Mn1_1)", { kind: "norm", factor: -1, refIds: ["mom_Mn1_0", "mom_Mn1_1"] }],
    ["= 0.5*hypot(x,y,z)", { kind: "norm", factor: 0.5, refIds: ["x", "y", "z"] }],
  ] as const)("reads the original unquoted syntax %s", (expression, expected) => {
    expect(parseTie(expression)).toEqual(expected);
  });

  it.each(["Fe+2", "Fe3+", "O2-", "Fe(1)", "K+1", "O1*", "O1'", "Ni[2]", "Fe-2", 'A, occ_B "C"\\%'])("keeps %s intact in a tie and a phase change", (name) => {
    const id = `occ_${name}`;
    const rows = [p(id, 0.4), p("other", 0)].map((q) => ({ ...q, kind: "occupancy" as const, group: "pair" }));
    const update = { equal: [id, "other"] };
    const equal = withEqualTies(rows, update);
    expect(checkEqualTies(equal, update).unchanged).toBe(true);
    expect(applyEqualValueGroups(rows)[1]!.expression).toBe(equal[1]!.expression);
    expect(tieReferences(equal[1]!.expression!)).toEqual([id]);
    for (const refs of [[id], [id, "occ_C"]]) {
      const expression = renamedTie(remainderOf(refs, 0.75), (ref) => `p0_${ref}`);
      expect(tieReferences(expression)).toEqual(refs.map((ref) => `p0_${ref}`));
      expect(parseTie(expression)).toMatchObject({ constant: 0.75, factor: -1 });
    }
  });

  it("lists the references of magnitude and linear ties", () => {
    expect(tieReferences("= hypot(a,b)")).toEqual(["a", "b"]);
    expect(tieReferences("= 3*a+1")).toEqual(["a"]);
  });

  it("rejects anything else, loudly", () => {
    expect(() => parseTie("hypot(a)")).toThrow(/start with/);
    expect(() => parseTie("= sqrt(a)")).toThrow(/Unsupported/);
    expect(() => parseTie("= hypot()")).toThrow(/Unsupported/);
    expect(() => parseTie("= 1+hypot(a,b)")).toThrow(/Unsupported/);
    expect(() => parseTie("= -1*occ_Fe+2+1")).toThrow(/Unsupported/);
    expect(() => parseTie("= hypot(mom_Fe+2_0,mom_Fe+2_1)")).toThrow(/Unsupported/);
    expect(() => parseTie("= sum(a*b,c)")).toThrow(/Unsupported/);
    expect(() => parseTie("= a*b")).toThrow(/Unsupported/);
  });

  it("resolves the magnitude tie as ±√(Σ ref²) and reports a missing reference", () => {
    const params = [p("a", 3), p("b", 4), p("m", 0, "= hypot(a,b)"), p("n", 0, "= -hypot(a,b)")];
    const out = resolveTies(params, { a: 3, b: 4, m: 0, n: 0 });
    expect(out.m).toBe(5);
    expect(out.n).toBe(-5);
    expect(out.a).toBe(3); // free values pass through
    expect(() => resolveTies([p("m", 0, "= hypot(a,zz)")], { a: 1, m: 0 })).toThrow(/unknown parameter "zz"/);
  });

  it("reads its rows under new ids, the factor and constant kept (a complement still reads as one)", () => {
    const rename = (id: string): string => `p0_${id}`;
    expect(renamedTie("= a", rename)).toBe("= p0_a");
    expect(renamedTie(complementOf("occ_Fe1"), rename)).toBe(complementOf("p0_occ_Fe1"));
    expect(parseTie(renamedTie("= 0.5*a+2", rename))).toEqual({ kind: "linear", factor: 0.5, refId: "p0_a", constant: 2 });
    expect(parseTie(renamedTie("= -hypot(a, b)", rename))).toEqual({ kind: "norm", factor: -1, refIds: ["p0_a", "p0_b"] });
    expect(renamedTie("= 1*a+0.5", (id) => id)).toBe("= 1*a+0.5");
    expect(renamedTie(remainderOf(["occ_A", "occ_B"]), rename)).toBe(remainderOf(["p0_occ_A", "p0_occ_B"]));
  });

  it("parses, resolves and writes the sum tie: a shared site's last occupancy, one minus the others", () => {
    expect(remainderOf(["occ_A"])).toBe(complementOf("occ_A"));
    expect(remainderOf(["occ_A", "occ_B", "occ_C"])).toBe("= 1 - sum(occ_A, occ_B, occ_C)");
    expect(() => parseTie("= 1sum(a,b)")).toThrow(/Unsupported/);
    expect(() => parseTie("= 1 - sum()")).toThrow(/Unsupported/);
    expect(tieReferences("= 1 - sum(a, b)")).toEqual(["a", "b"]);
    for (const e of ["= 1 - sum(a, b)", "= sum(a, b)", "= 2 + 0.5*sum(a, b)", "= -3*sum(a)"]) {
      const tie = parseTie(e) as Extract<ParsedTie, { kind: "sum" }>;
      expect(parseTie(renamedTie(e, (id) => `x_${id}`))).toEqual({ ...tie, refIds: tie.refIds.map((id) => `x_${id}`) });
    }
    const params = [p("a", 0.2), p("b", 0.3), p("c", 0.1), p("last", 0, remainderOf(["a", "b", "c"]))];
    const out = resolveTies(params, { a: 0.2, b: 0.3, c: 0.1, last: 0 });
    expect(out.last).toBe(1 - (0.2 + 0.3 + 0.1));
    expect(out.a! + out.b! + out.c! + out.last!).toBeCloseTo(1, 15);
    expect(() => resolveTies([p("last", 0, "= 1 - sum(a, zz)")], { a: 1, last: 0 })).toThrow(/unknown parameter "zz"/);
  });
});

describe("a tied row's esd", () => {
  it("is |f| times its leader's for a linear tie, the covariance's for a sum tie, and absent otherwise", () => {
    const params = [p("a", 0.2), p("b", 0.3), p("comp", 0.8, complementOf("a")), p("half", 0.1, "= 0.5*a"), p("rest", 0.5, remainderOf(["a", "b"])), p("m", 0, "= hypot(a, b)")];
    const result = { status: "converged" as const, parameters: {}, esd: { a: 0.01, b: 0.02 }, combinationEsd: { rest: 0.015 }, agreement: { rFactor: 0 }, history: [] };
    expect(esdsWithTies(params, result)).toEqual({ a: 0.01, b: 0.02, comp: 0.01, half: 0.005, rest: 0.015 });
    expect(esdsWithTies(params, null)).toEqual({});
  });

  it("of a sum tie is √(Σ C) over its free references, from the engine's full covariance (a fixed one adds nothing)", () => {
    // y = a·f + b·g on two non-orthogonal basis curves, noisy: C = σ²(JᵀJ)⁻¹ in closed form.
    const n = 40;
    const f = Array.from({ length: n }, (_, i) => Math.sin(0.3 * i) + 1);
    const g = Array.from({ length: n }, (_, i) => Math.cos(0.2 * i) + 0.5 * f[i]!);
    const noise = Array.from({ length: n }, (_, i) => 0.01 * Math.sin(17.3 * i + 1));
    const obs = Float64Array.from({ length: n }, (_, i) => 0.3 * f[i]! + 0.5 * g[i]! + noise[i]!);
    const params = [p("a", 0.2), p("b", 0.4), p("c", 0.1), p("rest", 0, "= 1 - sum(a, b, c)")].map((q) => ({ ...q, kind: "occupancy" as const, fixed: q.id === "c" || q.id === "rest" }));
    const res = refine({
      parameters: params,
      observations: obs,
      weights: new Float64Array(n).fill(1),
      calculate: (v) => Float64Array.from({ length: n }, (_, i) => v.a! * f[i]! + v.b! * g[i]!),
    }, { maxIterations: 10 });
    let ff = 0, gg = 0, fg = 0, chi = 0;
    for (let i = 0; i < n; i++) {
      ff += f[i]! ** 2; gg += g[i]! ** 2; fg += f[i]! * g[i]!;
      chi += (obs[i]! - res.parameters.a! * f[i]! - res.parameters.b! * g[i]!) ** 2;
    }
    const det = ff * gg - fg * fg;
    const s2 = chi / (n - 2);
    const expected = Math.sqrt(((gg + ff - 2 * fg) / det) * s2);
    expect(res.combinationEsd!.rest! / expected).toBeCloseTo(1, 6);
    expect(res.esd.rest).toBeUndefined();
    expect(Object.keys(res.esd).sort()).toEqual(["a", "b"]);
    expect(res.parameters.rest).toBe(1 - (res.parameters.a! + res.parameters.b! + 0.1));
  });
});

describe("equal-value ties the user makes", () => {
  const row = (id: string, kind: RefinementParameter["kind"], value: number, extra: Partial<RefinementParameter> = {}): RefinementParameter =>
    ({ id, label: id, kind, value, initialValue: value, fixed: false, ...extra });
  const rows = [
    row("B_W1", "bIso", 1.5), row("B_Cr1", "bIso", 0), row("B_O1", "bIso", 0.3), row("B_O2", "bIso", 0.8),
    row("occ_W1", "occupancy", 1), row("B_Cr_W1", "bIso", 1.5, { fixed: true, expression: "= B_W1" }),
  ];

  it("ties the followers to the leader's value, fixed and tagged; releases them fixed at it", () => {
    expect(checkEqualTies(rows, { equal: ["B_W1", "B_Cr1"] })).toEqual({ unchanged: false });
    const tied = withEqualTies(rows, { equal: ["B_W1", "B_Cr1"] });
    const cr = tied.find((p) => p.id === "B_Cr1")!;
    expect(cr).toMatchObject({ value: 1.5, fixed: true, expression: "= B_W1", group: USER_TIE_GROUP });
    expect(isUserTie(cr)).toBe(true);
    expect(isUserTie(tied.find((p) => p.id === "B_Cr_W1")!)).toBe(false); // the model's own tie
    expect(checkEqualTies(tied, { equal: ["B_W1", "B_Cr1"] })).toEqual({ unchanged: true });
    const released = withEqualTies(tied, { release: ["B_Cr1"] }).find((p) => p.id === "B_Cr1")!;
    expect(released).toMatchObject({ value: 1.5, fixed: true });
    expect(released.expression).toBeUndefined();
    expect(released.group).toBeUndefined();
  });

  it("re-points a follower of a new follower to the leader: ties are not chained", () => {
    const oxygens = withEqualTies(rows, { equal: ["B_O1", "B_O2"] });
    const all = withEqualTies(oxygens, { equal: ["B_W1", "B_O1"] });
    expect(all.find((p) => p.id === "B_O1")!.expression).toBe("= B_W1");
    expect(all.find((p) => p.id === "B_O2")!.expression).toBe("= B_W1");
    expect(all.find((p) => p.id === "B_O2")!.value).toBe(1.5);
  });

  it("keeps a complement's form when its leader is tied to another: B2 = 1 − A2, then A2 = A1, gives B2 = 1 − A1", () => {
    const sites = [
      row("occ_A1", "occupancy", 0.8), row("occ_B1", "occupancy", 0.2), row("occ_A2", "occupancy", 0.6), row("occ_B2", "occupancy", 0.4),
    ];
    const complements = withEqualTies(withEqualTies(sites, { complement: ["occ_A1", "occ_B1"] }), { complement: ["occ_A2", "occ_B2"] });
    const joined = withEqualTies(complements, { equal: ["occ_A1", "occ_A2"] });
    const b2 = joined.find((p) => p.id === "occ_B2")!;
    expect(b2).toMatchObject({ expression: complementOf("occ_A1"), fixed: true, group: USER_TIE_GROUP });
    expect(b2.value).toBeCloseTo(0.2, 12);
    // Each site still sums to one, at the refined value and at any other.
    const values = resolveTies(joined, { ...Object.fromEntries(joined.map((p) => [p.id, p.value])), occ_A1: 0.7 });
    expect(values.occ_A2! + values.occ_B2!).toBeCloseTo(1, 12);
    expect(values.occ_B2).toBeCloseTo(0.3, 12);
  });

  it.each([
    // K = 0.6 and Li = 1 − K; then K = 1 − Na at Na = 0.3: K 0.7, Li = 1 − (1 − Na) = Na, 0.3.
    { was: "a complement", first: { complement: ["occ_K", "occ_Li"] as const }, expression: "= occ_Na", value: 0.3 },
    // Li = K; then K = 1 − Na: both 1 − Na, 0.7.
    { was: "an equal tie", first: { equal: ["occ_K", "occ_Li"] }, expression: "= -1*occ_Na+1", value: 0.7 },
  ])("a complement takes along what followed its second occupancy by $was", ({ first, expression, value }) => {
    const alkali = withEqualTies([row("occ_Na", "occupancy", 0.3), row("occ_K", "occupancy", 0.6), row("occ_Li", "occupancy", 0.1)], first);
    const tied = withValidUserTies(withEqualTies(alkali, { complement: ["occ_Na", "occ_K"] }));
    expect(tied.map((p) => p.expression)).toEqual([undefined, "= -1*occ_Na+1", expression]);
    expect(tied[1]!.value).toBeCloseTo(0.7, 12);
    expect(tied[2]!.value).toBeCloseTo(value, 12);
    expect(tied[2]).toMatchObject({ fixed: true, group: USER_TIE_GROUP });
  });

  it("a row released in the call that ties its leader keeps its value", () => {
    // Li = 1 − 0.6 = 0.4 stays 0.4, whether K becomes 1 − Na (0.7) or Na (0.3).
    const alkali = withEqualTies([row("occ_Na", "occupancy", 0.3), row("occ_K", "occupancy", 0.6), row("occ_Li", "occupancy", 0.1)], { complement: ["occ_K", "occ_Li"] });
    for (const tie of [{ complement: ["occ_Na", "occ_K"] as const }, { equal: ["occ_Na", "occ_K"] }]) {
      expect(withEqualTies(alkali, { ...tie, release: ["occ_Li"] })[2]).toEqual(row("occ_Li", "occupancy", 0.4, { initialValue: 0.1, fixed: true }));
    }
  });

  it("refuses what cannot be tied", () => {
    expect(() => checkEqualTies(rows, { equal: ["B_W1"] })).toThrow(/at least two/);
    expect(() => checkEqualTies(rows, { equal: ["B_W1", "B_W1"] })).toThrow(/twice/);
    expect(() => checkEqualTies(rows, { equal: ["B_W1", "occ_W1"] })).toThrow(/one kind/);
    expect(() => checkEqualTies(rows, { equal: ["B_Cr_W1", "B_O1"] })).toThrow(/itself tied/);
    expect(() => checkEqualTies(rows, { equal: ["B_O1", "B_Cr_W1"] })).toThrow(/already tied by the model/);
    expect(() => checkEqualTies(rows, { equal: ["B_W1", "zz"] })).toThrow(/no parameter zz/);
    expect(() => checkEqualTies(rows, { release: ["B_O1"] })).toThrow(/not held by a tie/);
    expect(() => checkEqualTies(rows, { equal: ["B_W1", "B_O1"], release: ["B_O1"] })).toThrow(/B_O1 is not held by a tie/);
    expect(() => checkEqualTies([row("scale", "scale", 1), row("s2", "scale", 1)], { equal: ["scale", "s2"] })).toThrow(/not tied this way/);
    expect(() => checkEqualTies(rows, {})).toThrow(/pass `equal`/);
    // Each tie is checked against the rows as the ones before it in the same call leave them.
    const sites = [row("occ_O2", "occupancy", 0.9), row("occ_Na1", "occupancy", 0.8), row("occ_K1", "occupancy", 0.1)];
    expect(() => checkEqualTies(sites, { equal: ["occ_O2", "occ_Na1"], complement: ["occ_Na1", "occ_O2"] })).toThrow("occ_Na1 is itself tied (= occ_O2)");
    expect(() => checkEqualTies(sites, { groups: [["occ_O2", "occ_Na1"], ["occ_Na1", "occ_K1"]] })).toThrow("occ_Na1 is itself tied (= occ_O2)");
    expect(checkEqualTies(sites, { equal: ["occ_O2", "occ_Na1"], complement: ["occ_O2", "occ_K1"] })).toEqual({ unchanged: false });
  });

  it("makes a disorder's second occupancy one minus the first, and holds whole ADPs equal mode by mode (EADP)", () => {
    const disorder = [
      row("occ_Al1", "occupancy", 0.84, { fixed: true }), row("occ_Ga1", "occupancy", 0.16, { fixed: true }),
      row("U_Al1_0", "uAniso", 0.031), row("U_Al1_1", "uAniso", 0.028), row("U_Ga1_0", "uAniso", 0.05), row("U_Ga1_1", "uAniso", 0.04),
    ];
    expect(checkEqualTies(disorder, { complement: ["occ_Al1", "occ_Ga1"] })).toEqual({ unchanged: false });
    const split = withEqualTies(disorder, { complement: ["occ_Al1", "occ_Ga1"], groups: [["U_Al1_0", "U_Ga1_0"], ["U_Al1_1", "U_Ga1_1"]] });
    const ga = split.find((p) => p.id === "occ_Ga1")!;
    expect(ga).toMatchObject({ value: 1 - 0.84, fixed: true, expression: complementOf("occ_Al1"), group: USER_TIE_GROUP });
    expect(resolveTies(split, { ...Object.fromEntries(split.map((p) => [p.id, p.value])), occ_Al1: 0.7 }).occ_Ga1).toBeCloseTo(0.3, 12);
    expect(split.find((p) => p.id === "U_Ga1_1")).toMatchObject({ value: 0.028, expression: "= U_Al1_1" });
    expect(checkEqualTies(split, { complement: ["occ_Al1", "occ_Ga1"] })).toEqual({ unchanged: true });
    // An equal tie is not the complement, and the complement joins occupancies only.
    expect(checkEqualTies(split, { equal: ["occ_Al1", "occ_Ga1"] })).toEqual({ unchanged: false });
    expect(() => checkEqualTies(disorder, { complement: ["occ_Al1", "occ_Al1"] })).toThrow(/two different/);
    expect(() => checkEqualTies(disorder, { complement: ["occ_Al1", "U_Ga1_0"] })).toThrow(/two occupancies/);
    expect(() => checkEqualTies(split, { complement: ["occ_Ga1", "occ_Al1"] })).toThrow(/itself tied/);
    const back = withEqualTies(split, { release: ["occ_Ga1"] }).find((p) => p.id === "occ_Ga1")!;
    expect(back).toMatchObject({ value: 1 - 0.84, fixed: true });
    expect(back.expression).toBeUndefined();
  });
});

describe("a tie's History step", () => {
  it("names every tie the update makes", () => {
    expect(tieStepLabel({ complement: ["occ_Al1", "occ_Ga1"], groups: [["U_Al1_0", "U_Ga1_0"], ["U_Al1_1", "U_Ga1_1"]] })).toBe("occ_Ga1 = 1 − occ_Al1; EADP (2 ADP rows tied)");
    expect(tieStepLabel({ equal: ["B_O1", "B_O2", "B_O3"] })).toBe("B_O2, B_O3 = B_O1");
    expect(tieStepLabel({ release: ["B_O2"] })).toBe("Released B_O2");
    expect(tieStepLabel({})).toBe("Parameters tied");
  });
});
