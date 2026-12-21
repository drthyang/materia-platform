/**
 * The single-crystal page's magnetic step: Refine moments, Continue, Refine.
 * Refine moments found the truth, and the page's next Refine lost it: at a
 * nuclear scale of 4 the moments came out exactly doubled, "converged" at wR 0,
 * because only the step's own fit tied the magnetic scale to the nuclear one.
 *
 * Invented P1 cell. The Fo² are worked out here, with no code of the engine:
 * k·(|F_N|² + |F_M⊥|²), Mn b = −3.73 fm and O 5.803 fm, Mn²⁺ ⟨j0⟩ (ITC Vol. C,
 * table 4.4.5.4), 2.695 fm/µB.
 */
import { describe, expect, it } from "vitest";
import type { StructureModel } from "@/core/crystal/types";
import type { SingleCrystalDataset } from "@/core/diffraction/types";
import { parseSymmetryOperation } from "@/core/crystal/symmetry";
import { buildMagneticModel } from "@/core/magnetic/momentModel";
import { ComputeClient } from "@/workers/computeClient";
import { handoff } from "@/app/magneticStep";
import { expandStructureToSupercell } from "@/core/magnetic/magneticSupercell";
import { liveStateOf, magneticSupercellOf, momentFit, pageView, singleCrystalFit, singleCrystalPage, singleCrystalThorough, withFit, withMagneticModel, withParameter, withParameterTies, withReset, workspaceOf, type SingleCrystalPageModel } from "@/app/singleCrystalPage";

const T = 120_000;
const CELL = [5, 6.3, 7.1] as const;
const TRUTH = [1.5, 2.5, 0.8] as const;
const structure: StructureModel = {
  id: "q", name: "q", cell: { a: CELL[0], b: CELL[1], c: CELL[2], alpha: 90, beta: 90, gamma: 90 },
  spaceGroup: { hermannMauguin: "P 1", operations: [parseSymmetryOperation("x,y,z")] },
  sites: [
    { label: "Mn1", element: "Mn", oxidationState: 2, position: [0, 0, 0], occupancy: 1, adp: { kind: "isotropic", bIso: 0.4 } },
    { label: "O1", element: "O", oxidationState: -2, position: [0.31, 0.22, 0.4], occupancy: 1, adp: { kind: "isotropic", bIso: 0.4 } },
  ],
};

/** Fo² at a scale, the O atom shifted by `dx` along a and with this B. */
function measured(scale: number, dx = 0, bO = 0.4): SingleCrystalDataset {
  const reflections: SingleCrystalDataset["reflections"][number][] = [];
  for (let h = 0; h < 5; h++) for (let k = -4; k < 5; k++) for (let l = -4; l < 5; l++) {
    if (h === 0 && (k < 0 || (k === 0 && l <= 0))) continue;
    const q = [h / CELL[0], k / CELL[1], l / CELL[2]];
    const len = Math.hypot(...q);
    if (len > 0.75) continue;
    const s2 = (len / 2) ** 2;
    const phase = 2 * Math.PI * (h * (0.31 + dx) + k * 0.22 + l * 0.4);
    const [mn, o] = [-3.73 * Math.exp(-0.4 * s2), 5.803 * Math.exp(-bO * s2)];
    const nuclear = (mn + o * Math.cos(phase)) ** 2 + (o * Math.sin(phase)) ** 2;
    const j0 = 0.422 * Math.exp(-17.684 * s2) + 0.5948 * Math.exp(-6.005 * s2) + 0.0043 * Math.exp(0.609 * s2) - 0.0219;
    const along = (TRUTH[0] * q[0]! + TRUTH[1] * q[1]! + TRUTH[2] * q[2]!) / len;
    const perp2 = TRUTH[0] ** 2 + TRUTH[1] ** 2 + TRUTH[2] ** 2 - along * along;
    const i = scale * (nuclear + (2.695 * j0 * Math.exp(-0.4 * s2)) ** 2 * perp2);
    reflections.push({ h, k, l, iObs: i, sigma: 0.02 * i + 0.1 * scale });
  }
  return { id: "d", name: "d", radiation: { kind: "neutron", wavelength: 1.1 }, reflections };
}

const client = new ComputeClient();
const build = buildMagneticModel(structure, [0, 0, 0], ["Mn1"], structure.spaceGroup.operations, { moment: 2 });
/** The nuclear model held at the scale, as after a nuclear-only fit. */
const pageAt = (scale: number, data = measured(scale)): SingleCrystalPageModel => {
  const m = singleCrystalPage(structure, data);
  return { ...m, params: m.params.map((p) => (p.id === "scale" ? { ...p, value: scale } : { ...p, fixed: true })) };
};
/** The moment on the page, along a, b, c. */
const momentOf = (m: SingleCrystalPageModel): readonly number[] => m.magnetic!.moments[0]!.components;
const nearTruth = (got: readonly number[], digits = 4): void => TRUTH.forEach((t, i) => expect(got[i]!, `component ${i}: ${got.join(", ")}`).toBeCloseTo(t, digits));

/** Refine moments from a start off the truth, then Continue. */
async function continued(m: SingleCrystalPageModel): Promise<{ found: Awaited<ReturnType<typeof momentFit>>; page: SingleCrystalPageModel }> {
  const start = build.params.map((p, i) => ({ ...p, fixed: false, value: [1, 2, 1][i]! }));
  const found = await momentFit(client, m, build.magnetic, start, build.bindings, { restarts: 0 });
  const h = handoff(build, found.values, null);
  return { found, page: withMagneticModel(m, h.magnetic, h.params, h.bindings) };
}

describe("Refine moments, Continue, Refine", () => {
  it.each([1, 4, 25, 100])("at a nuclear scale of %i the moments stay 1.5, 2.5, 0.8 µB", async (scale) => {
    const { page } = await continued(pageAt(scale));
    nearTruth(momentOf(page));
    const after = withFit(page, await singleCrystalFit(client, page));
    console.log(`scale ${scale}: after Continue and Refine ${momentOf(after).map((v) => v.toFixed(2)).join(", ")} µB, scale ${after.params.find((p) => p.id === "scale")!.value.toFixed(3)}, wR ${(100 * after.result!.agreement.rWeighted!).toFixed(2)} %, ${after.result!.status}`);
    nearTruth(momentOf(after));
    expect(after.params.find((p) => p.id === "scale")!.value).toBeCloseTo(scale, 3);
    expect(after.result!.agreement.rWeighted!).toBeLessThan(1e-4);
  }, T);

  it("the plot shows the fitted model: calculated on observed, before Refine and after", async () => {
    const { page } = await continued(pageAt(4));
    for (const r of pageView(page).obsCalc) expect(Math.abs(r.iCalc - r.iObs)).toBeLessThan(1e-3 * r.iObs + 1e-3);
    for (const r of liveStateOf(page, { busy: false }).rows) expect(Math.abs(r.deltaOverSigma)).toBeLessThan(0.05);
  }, T);

  it("Escape minimum keeps them too", async () => {
    const { page } = await continued(pageAt(4));
    const t = await singleCrystalThorough(client, page);
    nearTruth(t.magnetic!.moments[0]!.components.map((v) => v * Math.sign(t.magnetic!.moments[0]!.components[0]! * TRUTH[0])));
  }, T);

  it("refined positions and B's reach the moments fit and the joint fit", async () => {
    // The O atom 0.02 along a and its B at 1.2 from the file's: the page holds the refined values.
    const at = (m: SingleCrystalPageModel): SingleCrystalPageModel => withParameter(withParameter(m, "pos_O1_0", { value: 0.02 }), "B_O1", { value: 1.2 });
    const { page } = await continued(at(pageAt(4, measured(4, 0.02, 1.2))));
    nearTruth(momentOf(page));
    // And refined beside the moments, from the file's values.
    const freed: SingleCrystalPageModel = { ...page, params: page.params.map((p) => (p.id === "pos_O1_0" ? { ...p, value: 0.01, fixed: false } : p.id === "B_O1" ? { ...p, value: 0.6, fixed: false } : p)) };
    const after = withFit(freed, await singleCrystalFit(client, freed));
    nearTruth(momentOf(after));
    expect(after.params.find((p) => p.id === "pos_O1_0")!.value).toBeCloseTo(0.02, 5);
    expect(after.params.find((p) => p.id === "B_O1")!.value).toBeCloseTo(1.2, 4);
  }, T);
});

describe("the supercell panel's structure", () => {
  const K = [0, 0, 0.5] as const;
  /** x and B of the supercell's O atoms: two, one in each cell along c. */
  const oxygens = (cell: StructureModel): (readonly [number, number])[] =>
    cell.sites.filter((x) => x.element === "O").map((x) => [Number(x.position[0].toFixed(12)), x.adp.kind === "isotropic" ? x.adp.bIso : NaN] as const);

  const expanded = (m: SingleCrystalPageModel): StructureModel =>
    magneticSupercellOf(m, { ...m.dataset, reflections: [] }, { k: K, ions: [{ site: "Mn1", direction: [0, 0, 1] }], moment: 1 }).expansion.structure;

  it("is the refined one, not the one loaded", () => {
    const m = withParameter(withParameter(pageAt(4), "pos_O1_0", { value: 0.02 }), "B_O1", { value: 1.2 });
    expect(oxygens(expanded(m))).toEqual([[0.33, 1.2], [0.33, 1.2]]);
    // What the panel did before `magneticSupercellOf`, which is new: it expanded the structure as loaded, x = 0.31 and B = 0.4.
    expect(oxygens(expandStructureToSupercell(structure, K).structure)).toEqual([[0.31, 0.4], [0.31, 0.4]]);
  });

  it("has a tied row at the value its tie gives, as the fit has it", () => {
    // The O atom's B and shift follow the Mn's; its own rows still hold what they held.
    const tied = pageAt(4);
    const m: SingleCrystalPageModel = { ...tied, params: tied.params.map((p) => (p.id === "B_Mn1" ? { ...p, value: 1.2 } : p.id === "pos_Mn1_0" ? { ...p, value: 0.03 } : p.id === "B_O1" ? { ...p, value: 0.4, expression: "= B_Mn1" } : p.id === "pos_O1_0" ? { ...p, value: 0, expression: "= 3*pos_Mn1_0" } : p)) };
    expect(oxygens(expanded(m))).toEqual([[0.4, 1.2], [0.4, 1.2]]);
  });
});

describe("the page's refined structure with a tie the user made", () => {
  it("follows the leader after an edit and after a reset, before any fit: it is the structure the plot is drawn from", () => {
    const loaded = singleCrystalPage({ ...structure, sites: structure.sites.map((x) => (x.label === "O1" ? { ...x, adp: { kind: "isotropic", bIso: 0.9 } } : x)) }, measured(4));
    const bO = (m: SingleCrystalPageModel): unknown => pageView(m).refinedStructure.sites[1]!.adp;
    const tied = withParameterTies(loaded, { equal: ["B_Mn1", "B_O1"] });
    expect(bO(tied)).toEqual({ kind: "isotropic", bIso: 0.4 });
    const edited = withParameter(tied, "B_Mn1", { value: 1.2 });
    expect(bO(edited)).toEqual({ kind: "isotropic", bIso: 1.2 });
    // A reset takes the leader to 0.4 and the tied row to its own start, 0.9.
    expect(bO(withReset(edited))).toEqual({ kind: "isotropic", bIso: 0.4 });
    expect(bO(withReset(edited, ["B_Mn1"]))).toEqual({ kind: "isotropic", bIso: 0.4 });
    // The plot of the edited page is the plot of the same page with no tie and both B's at 1.2.
    const plain = withParameter(withParameter(loaded, "B_Mn1", { value: 1.2 }), "B_O1", { value: 1.2 });
    expect(pageView(edited).obsCalc.map((r) => r.iCalc)).toEqual(pageView(plain).obsCalc.map((r) => r.iCalc));
    expect(pageView(edited).refinedStructure.sites).toEqual(pageView(plain).refinedStructure.sites);
  });
});

describe("a project saved with the doubled moments", () => {
  it("reopens with its values as saved; the plot shows they do not fit, and Refine finds the truth", async () => {
    const { page } = await continued(pageAt(4));
    const doubled = build.params.map((p, i) => ({ ...p, value: 2 * TRUTH[i]!, fixed: false }));
    const h = handoff(build, Object.fromEntries(doubled.map((p) => [p.id, p.value])), null);
    const saved = JSON.parse(JSON.stringify(workspaceOf(withMagneticModel(page, h.magnetic, h.params, h.bindings), { modulated: { kText: ["0", "0", "0"], ionState: {}, moment: 1, seed: 1, restarts: 1 } }))) as ReturnType<typeof workspaceOf>;
    const back = singleCrystalPage(structure, page.dataset, { restore: saved });
    expect(momentOf(back)).toEqual(h.magnetic.moments[0]!.components);
    momentOf(back).forEach((v, i) => expect(v).toBeCloseTo(2 * TRUTH[i]!, 12));
    expect(Math.max(...pageView(back).obsCalc.map((r) => r.iCalc / r.iObs))).toBeGreaterThan(2);
    const after = withFit(back, await singleCrystalFit(client, back));
    nearTruth(momentOf(after));
  }, T);
});
