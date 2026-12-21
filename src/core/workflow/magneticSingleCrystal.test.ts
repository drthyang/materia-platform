/**
 * The magnetic single-crystal fit is the nuclear-only fit with |F_M⊥|² added on
 * the same scale: I = k·k_b·Σ_m w_m·(y·|F_N|² + |F_M⊥|²) (docs/SINGLE_CRYSTAL.md
 * §2.5). Before, its nuclear part was the structure as loaded, whatever the
 * position, B, occupancy, extinction, twin and batch rows said, and its magnetic
 * scale was 1 unless a row gave one: at a nuclear scale of 4 the moments came
 * out doubled, with wR 0.
 *
 * Invented P1 structures. The intensities the tests are held to are worked out
 * here (`intensity`), from the published scattering lengths and ⟨j0⟩
 * coefficients, with no code of the engine.
 */
import { describe, expect, it } from "vitest";
import type { StructureModel } from "@/core/crystal/types";
import type { SingleCrystalDataset } from "@/core/diffraction/types";
import type { MagneticModel } from "@/core/magnetic/types";
import type { ParameterBinding, RefinementParameter } from "@/core/refinement/types";
import { parseSymmetryOperation } from "@/core/crystal/symmetry";
import { refine } from "@/core/refinement/engine";
import { buildMagneticSingleCrystalProblem, magneticComparison } from "@/core/workflow/magnetic";
import { buildSingleCrystalRefinementProblem, buildSingleCrystalSpec, refineSingleCrystal, singleCrystalRefinementComparison } from "@/core/workflow/singleCrystalRefinement";
import { expandStructureToSupercell } from "@/core/magnetic/magneticSupercell";
import { ComputeClient } from "@/workers/computeClient";

type V3 = readonly [number, number, number];
interface Atom { readonly label: string; readonly el: "Mn" | "O"; readonly x: V3; readonly b: number; readonly occ: number; readonly m?: V3 }

const CELL = { a: 5, b: 6.3, c: 7.1 };
const LAMBDA = 1.1;
/** Two moments that are not collinear, off every special position: the positions matter to |F_M|² too. */
const ATOMS: readonly Atom[] = [
  { label: "Mn1", el: "Mn", x: [0.02, 0.05, 0.03], b: 0.4, occ: 1, m: [1.5, 2.5, 0.8] },
  { label: "Mn2", el: "Mn", x: [0.47, 0.41, 0.58], b: 0.6, occ: 0.9, m: [-0.7, 1.9, 2.2] },
  { label: "O1", el: "O", x: [0.31, 0.22, 0.4], b: 0.8, occ: 1 },
];

/** One reflection's parts by hand: |F_N|², |F_M⊥|² (fm²) and s = sinθ/λ. Mn b = −3.73 fm, O 5.803 fm (NIST); Mn²⁺ ⟨j0⟩ of ITC Vol. C, table 4.4.5.4; 2.695 fm/µB. */
function parts(atoms: readonly Atom[], h: V3): { n: number; m: number; s: number } {
  const q: V3 = [h[0] / CELL.a, h[1] / CELL.b, h[2] / CELL.c];
  const len = Math.hypot(...q);
  const s = len / 2;
  const j0 = 0.422 * Math.exp(-17.684 * s * s) + 0.5948 * Math.exp(-6.005 * s * s) + 0.0043 * Math.exp(0.609 * s * s) - 0.0219;
  let [re, im] = [0, 0];
  const mr = [0, 0, 0];
  const mi = [0, 0, 0];
  for (const a of atoms) {
    const phase = 2 * Math.PI * (h[0] * a.x[0] + h[1] * a.x[1] + h[2] * a.x[2]);
    const t = a.occ * Math.exp(-a.b * s * s);
    re += (a.el === "Mn" ? -3.73 : 5.803) * t * Math.cos(phase);
    im += (a.el === "Mn" ? -3.73 : 5.803) * t * Math.sin(phase);
    if (!a.m) continue;
    const along = (a.m[0] * q[0] + a.m[1] * q[1] + a.m[2] * q[2]) / (len * len);
    for (let i = 0; i < 3; i++) {
      const perp = 2.695 * j0 * t * (a.m[i]! - along * q[i]!);
      mr[i]! += perp * Math.cos(phase);
      mi[i]! += perp * Math.sin(phase);
    }
  }
  return { n: re * re + im * im, m: mr.reduce((t, v, i) => t + v * v + mi[i]! * mi[i]!, 0), s };
}
/** SHELXL's extinction factor, y = [1 + 0.001·x·F²·λ³/sin2θ]^(−1/2). */
const extinct = (x: number, f2: number, s: number): number => 1 / Math.sqrt(1 + (0.001 * x * f2 * LAMBDA ** 3) / Math.sin(2 * Math.asin(s * LAMBDA)));

const HKL: readonly V3[] = (() => {
  const out: V3[] = [];
  for (let h = 0; h < 5; h++) for (let k = -5; k < 6; k++) for (let l = -5; l < 6; l++) {
    if (h === 0 && (k < 0 || (k === 0 && l <= 0))) continue;
    if (Math.hypot(h / CELL.a, k / CELL.b, l / CELL.c) <= 0.75) out.push([h, k, l]);
  }
  return out;
})();

const structureOf = (atoms: readonly Atom[]): StructureModel => ({
  id: "s", name: "s", cell: { ...CELL, alpha: 90, beta: 90, gamma: 90 },
  spaceGroup: { hermannMauguin: "P 1", operations: [parseSymmetryOperation("x,y,z")] },
  sites: atoms.map((a) => ({ label: a.label, element: a.el, oxidationState: a.el === "Mn" ? 2 : -2, position: [...a.x] as [number, number, number], occupancy: a.occ, adp: { kind: "isotropic" as const, bIso: a.b } })),
});
const datasetOf = (iObs: readonly number[], sigma: readonly number[] | undefined, more: Partial<SingleCrystalDataset> = {}, hkl: readonly V3[] = HKL): SingleCrystalDataset => ({
  id: "d", name: "d", radiation: { kind: "neutron", wavelength: LAMBDA },
  reflections: hkl.map(([h, k, l], i) => ({ h, k, l, iObs: iObs[i]!, ...(sigma ? { sigma: sigma[i]! } : {}) })), ...more,
});

/** The moments as rows of their own, components along a, b, c. */
const KINDS = ["momentX", "momentY", "momentZ"] as const;
function momentRows(values: Readonly<Record<string, V3>>, fixed = false): { magnetic: MagneticModel; params: RefinementParameter[]; bindings: ParameterBinding[] } {
  const entries = Object.entries(values);
  return {
    magnetic: { id: "mag", structureId: "s", propagation: [[0, 0, 0]], moments: entries.map(([siteLabel]) => ({ siteLabel, frame: "crystallographic", components: [0, 0, 0] })) },
    params: entries.flatMap(([l, m]) => KINDS.map((kind, i): RefinementParameter => ({ id: `${l}_${kind}`, label: l, kind, value: m[i]!, initialValue: m[i]!, min: -12, max: 12, fixed }))),
    bindings: entries.flatMap(([l]) => KINDS.map((kind): ParameterBinding => ({ parameterId: `${l}_${kind}`, kind, targetId: "mag", targetKey: l }))),
  };
}
const TRUE_MOMENTS = Object.fromEntries(ATOMS.flatMap((a) => (a.m ? [[a.label, a.m]] : []))) as Record<string, V3>;
const set = (params: readonly RefinementParameter[], values: Readonly<Record<string, number>>): RefinementParameter[] => {
  for (const id of Object.keys(values)) expect(params.map((p) => p.id)).toContain(id);
  return params.map((p) => (values[p.id] !== undefined ? { ...p, value: values[p.id]! } : { ...p }));
};
const valuesOf = (params: readonly RefinementParameter[]): Record<string, number> => Object.fromEntries(params.map((p) => [p.id, p.value]));
const close = (got: ArrayLike<number>, want: readonly number[], digits = 1e-9): void => want.forEach((w, i) => expect(Math.abs(got[i]! - w), `row ${i}: ${got[i]} against ${w}`).toBeLessThan(digits * Math.max(1, Math.abs(w))));

/** The moved model: every kind of structural row away from the file's value. */
const MOVED = { scale: 4, pos_Mn1_0: 0.02, pos_Mn2_2: -0.03, pos_O1_1: 0.015, B_Mn1: 1.1, B_O1: 0.3, occ_Mn2: 0.7 };
const movedAtoms: readonly Atom[] = ATOMS.map((a) =>
  a.label === "Mn1" ? { ...a, x: [a.x[0] + 0.02, a.x[1], a.x[2]], b: 1.1 }
    : a.label === "Mn2" ? { ...a, x: [a.x[0], a.x[1], a.x[2] - 0.03], occ: 0.7 }
      : { ...a, x: [a.x[0], a.x[1] + 0.015, a.x[2]], b: 0.3 });

describe("the calculated intensities, against a calculation written here", () => {
  const structure = structureOf(ATOMS);
  const spec = buildSingleCrystalSpec(structure, datasetOf(HKL.map(() => 1), undefined), { extinction: 0, scale: 1 });
  const mom = momentRows(TRUE_MOMENTS);

  it("one scale for both parts, at the refined positions, B's and occupancies of every atom, the magnetic ones included", () => {
    const params = [...set(spec.params, MOVED), ...mom.params];
    const want = HKL.map((h) => { const p = parts(movedAtoms, h); return 4 * (p.n + p.m); });
    const problem = buildMagneticSingleCrystalProblem(structure, mom.magnetic, datasetOf(want, undefined), params, [...spec.bindings, ...mom.bindings]);
    close(problem.calculate(valuesOf(params)), want);
    const rows = magneticComparison(structure, mom.magnetic, datasetOf(want, undefined), params, [...spec.bindings, ...mom.bindings]);
    close(rows.map((r) => r.iNuclear), HKL.map((h) => 4 * parts(movedAtoms, h).n));
    close(rows.map((r) => r.iMagnetic), HKL.map((h) => 4 * parts(movedAtoms, h).m));
  });

  it("the nuclear part extinguished as the nuclear-only fit extinguishes it, the magnetic part not", () => {
    const params = [...set(spec.params, { ...MOVED, extinction: 12 }), ...mom.params];
    const want = HKL.map((h) => { const p = parts(movedAtoms, h); return 4 * (extinct(12, p.n, p.s) * p.n + p.m); });
    expect(Math.min(...HKL.map((h) => { const p = parts(movedAtoms, h); return extinct(12, p.n, p.s); }))).toBeLessThan(0.8);
    close(buildMagneticSingleCrystalProblem(structure, mom.magnetic, datasetOf(want, undefined), params, [...spec.bindings, ...mom.bindings]).calculate(valuesOf(params)), want);
  });

  it("batch scales and twin domains weigh both parts: k·k_b·Σ_m w_m·(|F_N|² + |F_M⊥|²)(R_m·h)", () => {
    // The second domain is turned by 2 about c: (h, k, l) → (−h, −k, l).
    const data: SingleCrystalDataset = { ...datasetOf(HKL.map(() => 1), undefined, { twinLaws: [{ matrix: [[-1, 0, 0], [0, -1, 0], [0, 0, 1]] }] }) };
    const batched = { ...data, reflections: data.reflections.map((r, i) => ({ ...r, batch: 1 + (i % 2) })) };
    const twin = buildSingleCrystalSpec(structure, batched, { extinction: 0, scale: 1 });
    const params = [...set(twin.params, { ...MOVED, bscale_2: 1.3, twin_1: 0.3 }), ...mom.params];
    const want = HKL.map((h, i) => {
      const [p, q] = [parts(movedAtoms, h), parts(movedAtoms, [-h[0], -h[1], h[2]])];
      return 4 * (i % 2 ? 1.3 : 1) * (0.7 * (p.n + p.m) + 0.3 * (q.n + q.m));
    });
    close(buildMagneticSingleCrystalProblem(structure, mom.magnetic, batched, params, [...twin.bindings, ...mom.bindings]).calculate(valuesOf(params)), want);
  });

  it("a satellite row H + k carries no nuclear intensity at any scale or position", () => {
    const magnetic: MagneticModel = { ...mom.magnetic, propagation: [[0, 0, 0.5]] };
    const params = [...set(spec.params, MOVED), ...mom.params];
    const hkl: V3[] = [[1, 1, 0.5], [1, 0, 1], [2, 1, 1.5]];
    const rows = magneticComparison(structure, magnetic, datasetOf([0, 0, 0], undefined, {}, hkl), params, [...spec.bindings, ...mom.bindings]);
    expect(rows.map((r) => r.iNuclear === 0)).toEqual([true, false, true]);
    expect(rows.map((r) => r.iMagnetic > 0)).toEqual([true, false, true]);
  });
});

describe("with the moments at zero, the nuclear-only fit", () => {
  const structure = structureOf(ATOMS);
  const zero = momentRows({ Mn1: [0, 0, 0], Mn2: [0, 0, 0] });
  const obs = HKL.map((h) => 4 * parts(movedAtoms, h).n * 1.1);
  const sigma = obs.map((i) => 0.03 * i + 0.4);
  const twinLaws = [{ matrix: [[-1, 0, 0], [0, -1, 0], [0, 0, 1]] }] as unknown as NonNullable<SingleCrystalDataset["twinLaws"]>;
  const cases: readonly (readonly [string, Partial<SingleCrystalDataset>, Readonly<Record<string, number>>])[] = [
    ["a position shift", {}, { scale: 4, pos_Mn1_0: 0.02 }],
    ["a B", {}, { scale: 4, B_Mn1: 1.1 }],
    ["an occupancy", {}, { scale: 4, occ_Mn2: 0.7 }],
    ["SHELXL's extinction", {}, { ...MOVED, extinction: 12 }],
    ["Becker–Coppens extinction", { extinctionModel: "bc-1-gaussian" }, { ...MOVED, extinction: 0.5 }],
    ["a twin law", { twinLaws }, { ...MOVED, twin_1: 0.3, extinction: 5 }],
    ["a weighting scheme", { weighting: { a: 0.08, b: 1.5 } }, MOVED],
  ];
  it.each(cases)("%s: the same intensities, observations and weights, bit for bit", (_name, more, moved) => {
    const base = datasetOf(obs, sigma, more);
    const data = { ...base, reflections: base.reflections.map((r, i) => ({ ...r, batch: 1 + (i % 3) })) };
    const spec = buildSingleCrystalSpec(structure, data, { extinction: 0, scale: 1 });
    const params = set(spec.params, { ...moved, bscale_2: 1.3, bscale_3: 0.8 }).map((p) => ({ ...p, fixed: false }));
    const nuclear = buildSingleCrystalRefinementProblem(structure, data, params, spec.bindings);
    const both = buildMagneticSingleCrystalProblem(structure, zero.magnetic, data, [...params, ...zero.params], [...spec.bindings, ...zero.bindings]);
    expect([...both.calculate(valuesOf([...params, ...zero.params]))]).toEqual([...nuclear.calculate(valuesOf(params))]);
    expect([...both.observations]).toEqual([...nuclear.observations]);
    expect([...both.weights]).toEqual([...nuclear.weights]);
    expect(both.dataLength).toBe(HKL.length);
    // P1 with every position free: the origin is held, three rows after the data.
    expect(both.observations).toHaveLength(HKL.length + 3);
    const shown = magneticComparison(structure, zero.magnetic, data, [...params, ...zero.params], [...spec.bindings, ...zero.bindings]).map((r) => r.iTotal);
    expect(shown).toEqual(singleCrystalRefinementComparison(structure, data, params, spec.bindings).rows.map((r) => r.fcSq));
  });
});

describe("the magnetic scale", () => {
  const structure = structureOf(ATOMS);
  const spec = buildSingleCrystalSpec(structure, datasetOf(HKL.map(() => 1), undefined), { scale: 4 });
  const mom = momentRows(TRUE_MOMENTS, true);
  const row = (more: Partial<RefinementParameter>): RefinementParameter => ({ id: "ms", label: "ms", kind: "magneticScale", value: 9, initialValue: 9, fixed: false, ...more });
  const binding: ParameterBinding = { parameterId: "ms", kind: "magneticScale", targetId: "d" };
  const magnetic = (params: readonly RefinementParameter[], bindings: readonly ParameterBinding[]): number[] =>
    magneticComparison(structure, mom.magnetic, datasetOf(HKL.map(() => 1), undefined), params, bindings).map((r) => r.iMagnetic);
  const unit = HKL.map((h) => parts(ATOMS, h).m);

  it("without a row it is the nuclear scale; a row tied to it is the same bits; a free row is what it says", () => {
    const none = magnetic([...spec.params, ...mom.params], [...spec.bindings, ...mom.bindings]);
    close(none, unit.map((m) => 4 * m));
    expect(magnetic([...spec.params, row({ fixed: true, expression: "= scale" }), ...mom.params], [...spec.bindings, binding, ...mom.bindings])).toEqual(none);
    close(magnetic([...spec.params, row({}), ...mom.params], [...spec.bindings, binding, ...mom.bindings]), unit.map((m) => 9 * m));
  });

  it("a free row refines apart from the nuclear scale", () => {
    const want = HKL.map((h) => { const p = parts(ATOMS, h); return 4 * p.n + 7 * p.m; });
    const params = [...spec.params.map((p) => ({ ...p, fixed: p.id !== "scale" })), row({ value: 4 }), ...mom.params];
    const out = refine(buildMagneticSingleCrystalProblem(structure, mom.magnetic, datasetOf(want, want.map((i) => 0.02 * i + 0.1)), params, [...spec.bindings, binding, ...mom.bindings]), { maxIterations: 30 });
    expect(out.parameters.scale).toBeCloseTo(4, 6);
    expect(out.parameters.ms).toBeCloseTo(7, 6);
  });
});

/** Gaussian noise of a fixed seed (mulberry32, Box–Muller). */
function noise(seed: number): () => number {
  let a = seed >>> 0;
  const u = (): number => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return () => Math.sqrt(-2 * Math.log(u() + 1e-12)) * Math.cos(2 * Math.PI * u());
}

describe("the joint fit", () => {
  const client = new ComputeClient();
  const options = { maxIterations: 60, convergenceTolerance: 1e-12, shiftTolerance: 0.05 };
  const start = structureOf(ATOMS);
  const truthI = HKL.map((h) => { const p = parts(movedAtoms, h); return 4 * (p.n + p.m); });
  const sigma = truthI.map((i) => 0.02 * i + 0.5);
  const TRUE_FLAT = Object.entries(TRUE_MOMENTS).flatMap(([l, m]) => KINDS.map((k, i) => [`${l}_${k}`, m[i]!] as const));

  it("started at the truth, noise-free, stays there", async () => {
    const data = datasetOf(truthI, sigma);
    const spec = buildSingleCrystalSpec(start, data, { scale: 1 });
    const mom = momentRows(TRUE_MOMENTS);
    // Mn1 held where it is pins P1's origin; every other atom, B and moment is free.
    const params = [...set(spec.params, MOVED).map((p) => ({ ...p, fixed: p.kind === "occupancy" || p.id.startsWith("pos_Mn1") })), ...mom.params];
    const out = await client.refineMagneticParallel({ structure: start, magnetic: mom.magnetic, dataset: data, parameters: params, bindings: [...spec.bindings, ...mom.bindings], options });
    for (const p of params) expect(out.parameters[p.id], p.id).toBeCloseTo(p.value, 5);
    expect(out.agreement.rWeighted!).toBeLessThan(1e-6);
  }, 60_000);

  it("started away from it, with the atoms displaced: the moments are within their esds of the truth over ten noise seeds", async () => {
    const pulls: number[] = [];
    for (let seed = 1; seed <= 10; seed++) {
      const g = noise(1000 * seed + 7);
      const data = datasetOf(truthI.map((i, n) => i + sigma[n]! * g()), sigma);
      const spec = buildSingleCrystalSpec(start, data, {});
      const mom = momentRows({ Mn1: [1, 2, 1], Mn2: [-0.2, 1.5, 1.5] });
      const params = [...spec.params.map((p) => (p.id === "occ_Mn2" ? { ...p, value: 0.7 } : { ...p, fixed: false })), ...mom.params];
      const out = await client.refineMagneticParallel({ structure: start, magnetic: mom.magnetic, dataset: data, parameters: params, bindings: [...spec.bindings, ...mom.bindings], options });
      expect(out.status, `seed ${seed}`).toBe("converged");
      for (const [id, truth] of [...TRUE_FLAT, ["scale", 4], ["B_Mn1", 1.1], ["B_O1", 0.3]] as const) {
        const pull = (out.parameters[id]! - truth) / out.esd[id]!;
        expect(Math.abs(pull), `seed ${seed} ${id}: ${out.parameters[id]} (${out.esd[id]})`).toBeLessThan(4);
        pulls.push(pull);
      }
    }
    const rms = Math.sqrt(pulls.reduce((t, p) => t + p * p, 0) / pulls.length);
    console.log(`joint fit, 10 seeds: rms pull of the moments, the scale and two B's ${rms.toFixed(2)}, worst ${Math.max(...pulls.map(Math.abs)).toFixed(2)}`);
    expect(rms).toBeGreaterThan(0.7);
    expect(rms).toBeLessThan(1.3);
  }, 120_000);

  it("under a weighting scheme the weights are those of the fit's own total Fc², as the nuclear-only fit's are of its own", async () => {
    const g = noise(5);
    const data = datasetOf(truthI.map((i, n) => i + sigma[n]! * g()), sigma, { weighting: { a: 0.05, b: 0 } });
    const spec = buildSingleCrystalSpec(start, data, {});
    const mom = momentRows({ Mn1: [1, 2, 1], Mn2: [-0.2, 1.5, 1.5] });
    const bindings = [...spec.bindings, ...mom.bindings];
    const params = [...spec.params.map((p) => (p.id === "occ_Mn2" ? { ...p, value: 0.7 } : { ...p, fixed: false })), ...mom.params];
    const out = await client.refineMagneticParallel({ structure: start, magnetic: mom.magnetic, dataset: data, parameters: params, bindings, options });
    expect(out.message).toMatch(/weights re-evaluated at the fit's own Fc²/);
    // By hand: w = 1/[σ² + (aP)²], P = (max(Fo², 0) + 2Fc²)/3 with the total Fc² of the fit.
    const at = params.map((p) => ({ ...p, value: out.parameters[p.id]! }));
    const rows = magneticComparison(start, mom.magnetic, data, at, bindings);
    const weights = buildMagneticSingleCrystalProblem(start, mom.magnetic, data, at, bindings).weights;
    close(weights, rows.map((r) => 1 / (r.sigma! ** 2 + (0.05 * (Math.max(r.iObs, 0) + 2 * r.iTotal) / 3) ** 2)));
    for (const [id, truth] of TRUE_FLAT) expect(Math.abs((out.parameters[id]! - truth) / out.esd[id]!), id).toBeLessThan(4);
  }, 60_000);

  it("a nuclear-only fit is untouched: the same result from the refiner and its problem", () => {
    const data = datasetOf(truthI, sigma);
    const spec = buildSingleCrystalSpec(start, data, {});
    expect(refineSingleCrystal(start, data, spec.params, spec.bindings, options)).toStrictEqual(refine(buildSingleCrystalRefinementProblem(start, data, spec.params, spec.bindings), options));
  });
});

describe("the supercell of a refined structure", () => {
  it("carries no riding rule or restraint: they name the base cell's atoms, which it does not have", () => {
    const base: StructureModel = { ...structureOf(ATOMS), restraints: [{ kind: "dfix", target: 2, sigma: 0.02, pairs: [{ from: "Mn1", to: "O1", op: 0, cell: [0, 0, 0] }] }] };
    const { structure } = expandStructureToSupercell(base, [0.5, 0, 0]);
    expect(structure.sites).toHaveLength(6);
    expect(structure.restraints).toBeUndefined();
    expect(structure.riding).toBeUndefined();
  });
});
