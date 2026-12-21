/**
 * The supercell panel (Refine magnetic supercell) with a nuclear model that has
 * more than a scale: extinction, twin domains, batch scales, a weighting
 * scheme, anisotropic displacements. The panel had one scale and none of them,
 * so the moment took up what was left out.
 *
 * An invented trigonal crystal; its intensities are worked out in
 * testSupport/modulatedCrystal.ts, with no code of the engine.
 */
import { describe, expect, it } from "vitest";
import type { StructureModel } from "@/core/crystal/types";
import type { SingleCrystalDataset } from "@/core/diffraction/types";
import { parseSymmetryOperation } from "@/core/crystal/symmetry";
import { ComputeClient } from "@/workers/computeClient";
import { pageView, singleCrystalPage, supercellMoments, withTwinLaws, withWeighting, type SingleCrystalPageModel, type SupercellHypothesis } from "@/app/singleCrystalPage";
import { crystalIntensity, points, type M3, type ModulatedCrystal, type V3 } from "@/testSupport/modulatedCrystal";
import { mulberry32 } from "@/core/refinement/multiStart";

const T = 120_000;
const TRUTH = 3;
const SCALE = 4;
const TWIN: M3 = [[0, 1, 0], [1, 0, 0], [0, 0, -1]];
const P3: ModulatedCrystal = {
  cell: [6.1, 6.1, 7.4, 90, 90, 120], wavelength: 1.1, k: [0, 0, 0.5], moment: { amplitude: TRUTH, direction: [1, 0.4, 0], phase: 0 },
  operations: [{ xyz: "x,y,z", R: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], t: [0, 0, 0] }, { xyz: "-y,x-y,z", R: [[0, -1, 0], [1, -1, 0], [0, 0, 1]], t: [0, 0, 0] }, { xyz: "-x+y,-x,z", R: [[-1, 1, 0], [-1, 0, 0], [0, 0, 1]], t: [0, 0, 0] }],
  atoms: [
    { label: "Mn1", element: "Mn", x: [0.13, 0.21, 0.31], occupancy: 1, u: [0.02, 0.03, 0.04, 0.012, 0.008, 0.004] },
    { label: "O1", element: "O", x: [0.42, 0.07, 0.66], occupancy: 1, u: [0.011, 0.016, 0.009, -0.003, 0.002, 0.001] },
  ],
};
const structure: StructureModel = {
  id: "s", name: "s", cell: { a: 6.1, b: 6.1, c: 7.4, alpha: 90, beta: 90, gamma: 120 },
  spaceGroup: { hermannMauguin: "P 3", operations: P3.operations.map((o) => parseSymmetryOperation(o.xyz)) },
  sites: P3.atoms.map((a) => ({ label: a.label, element: a.element, oxidationState: a.element === "Mn" ? 2 : -2, position: [...a.x] as [number, number, number], occupancy: 1, adp: { kind: "anisotropic" as const, uAniso: a.u } })),
};
const hypothesis: SupercellHypothesis = { k: [0, 0, 0.5], ions: [{ site: "Mn1", direction: [1, 0.4, 0], phase: 0 }], moment: 1, restarts: 1, seed: 1 };

interface Terms { readonly extinction?: number; readonly twin?: number; readonly batch?: number; readonly weighting?: { readonly a: number; readonly b: number } }
/** The page as a refinement left it, at the truth, and the satellites; with `seed`, Gaussian noise of σ. */
function measured(o: Terms, seed?: number, crystal: ModulatedCrystal = P3): { page: SingleCrystalPageModel; satellites: SingleCrystalDataset } {
  const random = mulberry32(seed ?? 1);
  const noise = (): number => (seed === undefined ? 0 : Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random()));
  const terms = { scale: SCALE, ...(o.extinction ? { extinction: o.extinction } : {}), ...(o.twin ? { twin: { R: TWIN, fraction: o.twin } } : {}) };
  // The nuclear reflections in both batches, the satellites all in the second.
  const second = (id: string, i: number): boolean => id === "m" || i % 2 === 1;
  const file = (id: string, max: number, shift: V3): SingleCrystalDataset => ({
    id, name: id, radiation: { kind: "neutron", wavelength: crystal.wavelength },
    reflections: points(crystal, max, shift).map(([h, k, l], i) => {
      const f2 = crystalIntensity(crystal, [h + shift[0], k + shift[1], l + shift[2]], terms) * (o.batch && second(id, i) ? o.batch : 1);
      const sigma = 0.02 * f2 + 0.4;
      return { h, k, l, iObs: f2 + sigma * noise(), sigma, ...(o.batch ? { batch: second(id, i) ? 2 : 1 } : {}) };
    }),
  });
  let page = singleCrystalPage(structure, file("d", 0.62, [0, 0, 0]));
  if (o.twin) page = withTwinLaws(page, [{ matrix: TWIN }]);
  if (o.weighting) page = withWeighting(page, o.weighting);
  const at: Record<string, number> = { scale: SCALE, extinction: o.extinction ?? 0, twin_1: o.twin ?? 0, bscale_2: o.batch ?? 1 };
  return { page: { ...page, params: page.params.map((p) => ({ ...p, value: at[p.id] ?? p.value, fixed: true })) }, satellites: file("m", 0.5, crystal.k) };
}
/** The panel as it was: the same page with its extinction, twin, batches and scheme taken away. */
const withoutTerms = ({ page, satellites }: ReturnType<typeof measured>): ReturnType<typeof measured> => ({
  page: { ...withWeighting(withTwinLaws(page, []), null), params: withTwinLaws(page, []).params.map((p) => (p.kind === "extinction" ? { ...p, value: 0 } : p.kind === "batchScale" ? { ...p, value: 1 } : p)) }, satellites,
});
const client = new ComputeClient();
const run = async ({ page, satellites }: ReturnType<typeof measured>, asked = hypothesis): ReturnType<typeof supercellMoments> => supercellMoments(client, page, satellites, asked);

describe("Refine magnetic supercell", () => {
  const CASES: readonly (readonly [string, Terms])[] = [
    ["a scale alone", {}],
    ["extinction x = 1", { extinction: 1 }],
    ["extinction x = 3", { extinction: 3 }],
    ["extinction x = 30", { extinction: 30 }],
    ["a twin fraction of 0.35", { twin: 0.35 }],
    ["a second batch at 1.4", { batch: 1.4 }],
    ["all three", { extinction: 30, twin: 0.35, batch: 1.4 }],
  ];
  it.each(CASES)("finds the moment, 3 µB, with %s", async (name, terms) => {
    const data = measured(terms);
    const got = await run(data);
    const before = await run(withoutTerms(data));
    console.log(`${name}: without the terms ${before.amplitudes[0]!.amp.toFixed(3)} µB (wR ${(100 * before.result.agreement.rWeighted!).toFixed(1)} %), with them ${got.amplitudes[0]!.amp.toFixed(3)}`);
    expect(got.amplitudes).toHaveLength(1);
    expect(got.amplitudes[0]!.amp).toBeCloseTo(TRUTH, 4);
    expect(got.result.parameters.scale! * 4).toBeCloseTo(SCALE, 3);
    expect(got.result.agreement.rWeighted!).toBeLessThan(1e-4);
    expect(got).toMatchObject({ multiplicity: [1, 1, 2], atoms: 12 });
    // Left out, a term goes into the moment.
    if (Object.keys(terms).length) expect(Math.abs(before.amplitudes[0]!.amp - TRUTH)).toBeGreaterThan(0.01);
    else expect(before.amplitudes[0]!.amp).toBe(got.amplitudes[0]!.amp);
  }, T);

  it("with noise, every term on and a weighting scheme: the moment is off by its esd, over 40 seeds", async () => {
    const pulls: number[] = [];
    for (let seed = 1; seed <= 40; seed++) {
      const got = await run(measured({ extinction: 30, twin: 0.35, batch: 1.4, weighting: { a: 0.005, b: 0.02 } }, seed));
      pulls.push((got.amplitudes[0]!.amp - TRUTH) / got.result.esd.modAmp_Mn1!);
      expect(got.result.message).toContain("the weights re-evaluated at the fit's own Fc²");
    }
    const rms = Math.sqrt(pulls.reduce((t, p) => t + p * p, 0) / pulls.length);
    // 100 other seeds, run once: 1.09, mean −0.02; without the scheme 1.01.
    expect(rms).toBeGreaterThan(0.7);
    expect(rms).toBeLessThan(1.35);
    expect(Math.abs(pulls.reduce((t, p) => t + p, 0) / pulls.length)).toBeLessThan(0.5);
  }, T);

  it("a crystal in more than one part: a twin that turns k away is right on the page, low when it is not; k-domains read low", async () => {
    // k = (¼, 0, 0): the twin's own satellites are elsewhere, and 65 % of the crystal gives these.
    const quarter: ModulatedCrystal = { ...P3, k: [0.25, 0, 0], moment: { amplitude: TRUTH, direction: [0, 0, 1], phase: Math.PI / 4 } };
    const asked: SupercellHypothesis = { ...hypothesis, k: [0.25, 0, 0], ions: [{ site: "Mn1", direction: [0, 0, 1], phase: Math.PI / 4 }] };
    const twinned = measured({ twin: 0.35 }, undefined, quarter);
    expect((await run(twinned, asked)).amplitudes[0]!.amp).toBeCloseTo(TRUTH, 4);
    expect((await run(withoutTerms(twinned), asked)).amplitudes[0]!.amp).toBeLessThan(0.9 * TRUTH);
    // Three k-domains of equal volume, as the three-fold axis allows: each satellite from a third of the crystal, 3·√⅓ µB.
    const whole = measured({}, undefined, quarter);
    const domains = { ...whole, satellites: { ...whole.satellites, reflections: whole.satellites.reflections.map((r) => ({ ...r, iObs: r.iObs / 3 })) } };
    expect((await run(domains, asked)).amplitudes[0]!.amp).toBeCloseTo(TRUTH / Math.sqrt(3), 4);
  }, T);

  it("leaves the page as it was", async () => {
    const data = measured({ extinction: 3, twin: 0.35 });
    const before = JSON.stringify({ params: data.page.params, sites: pageView(data.page).refinedStructure.sites });
    await run(data);
    expect(JSON.stringify({ params: data.page.params, sites: pageView(data.page).refinedStructure.sites })).toBe(before);
  }, T);
});
