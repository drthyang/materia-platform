/**
 * The single-crystal page's σ filter, R1, wR2, GooF, largest outliers and
 * suggested weighting with a magnetic model on the page. They read the nuclear
 * part alone, beside a plot, a verdict and a fit of the total: a crystal fitted
 * to its noise showed a GooF of several, and the filter threw out the
 * reflections with the most magnetic intensity.
 *
 * An invented triclinic crystal, k = (0, 0, ½) and k = 0; its intensities are
 * worked out in testSupport/modulatedCrystal.ts, with no code of the engine,
 * and the sums of R1, wR2 and GooF here.
 */
import { describe, expect, it } from "vitest";
import type { StructureModel } from "@/core/crystal/types";
import type { SingleCrystalDataset } from "@/core/diffraction/types";
import { parseSymmetryOperation } from "@/core/crystal/symmetry";
import { buildMagneticModel } from "@/core/magnetic/momentModel";
import { mulberry32 } from "@/core/refinement/multiStart";
import { ComputeClient } from "@/workers/computeClient";
import { handoff } from "@/app/magneticStep";
import {
  liveStateOf, momentFit, pageView, reportInputOf, singleCrystalFit, singleCrystalPage, singleCrystalProbe, suggestedWeighting, validationVerdictOf, withFit, withMagneticModel, withOutlierFilter, withTwinLaws, withWeighting,
  type SingleCrystalPageModel,
} from "@/app/singleCrystalPage";
import { crystalIntensity, points, type M3, type ModulatedCrystal, type V3 } from "@/testSupport/modulatedCrystal";

const T = 120_000;
const SCALE = 4;
const TWIN: M3 = [[-1, 0, 0], [0, -1, 0], [0, 0, 1]];
const HALF: ModulatedCrystal = {
  cell: [5.2, 6.1, 7.3, 90, 90, 90], wavelength: 1.1, k: [0, 0, 0.5], moment: { amplitude: 3, direction: [0, 1, 0], phase: 0 },
  operations: [{ xyz: "x,y,z", R: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], t: [0, 0, 0] }],
  atoms: [
    { label: "Mn1", element: "Mn", x: [0.13, 0.21, 0.31], occupancy: 1, u: [0.006, 0.006, 0.006, 0, 0, 0] },
    { label: "O1", element: "O", x: [0.42, 0.07, 0.66], occupancy: 1, u: [0.008, 0.008, 0.008, 0, 0, 0] },
  ],
};
/** The same crystal with every moment alike in every cell: the magnetic intensity on the nuclear peaks. */
const ZERO: ModulatedCrystal = { ...HALF, k: [0, 0, 0] };
const structure: StructureModel = {
  id: "s", name: "s", cell: { a: 5.2, b: 6.1, c: 7.3, alpha: 90, beta: 90, gamma: 90 },
  spaceGroup: { hermannMauguin: "P 1", operations: [parseSymmetryOperation("x,y,z")] },
  sites: HALF.atoms.map((a) => ({ label: a.label, element: a.element, oxidationState: a.element === "Mn" ? 2 : -2, position: [...a.x] as [number, number, number], occupancy: 1, adp: { kind: "anisotropic" as const, uAniso: a.u } })),
};

interface Terms { readonly extinction?: number; readonly twin?: number; readonly batch?: number }
/** Nuclear reflections and, where k ≠ 0, the satellites, with Gaussian noise of σ; the page at the truth, everything but the scale and the moment held. */
function pageOf(crystal: ModulatedCrystal, seed: number | null, o: Terms = {}, moment = 3): { bare: SingleCrystalPageModel; page: SingleCrystalPageModel } {
  const random = mulberry32(seed ?? 1);
  const noise = (): number => (seed === null ? 0 : Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random()));
  const terms = { scale: SCALE, ...(o.extinction ? { extinction: o.extinction } : {}), ...(o.twin ? { twin: { R: TWIN, fraction: o.twin } } : {}) };
  const shifts: V3[] = crystal.k[2] ? [[0, 0, 0], crystal.k] : [[0, 0, 0]];
  const reflections = shifts.flatMap((shift) => points(crystal, 0.62, shift).map(([h, k, l], i) => {
    const q: V3 = [h + shift[0], k + shift[1], l + shift[2]];
    const f2 = crystalIntensity(crystal, q, terms) * (o.batch && i % 2 ? o.batch : 1);
    const sigma = 0.02 * f2 + 1;
    return { h: q[0], k: q[1], l: q[2], iObs: f2 + sigma * noise(), sigma, ...(o.batch ? { batch: i % 2 ? 2 : 1 } : {}) };
  }));
  const data: SingleCrystalDataset = { id: "d", name: "d", radiation: { kind: "neutron", wavelength: crystal.wavelength }, reflections };
  let bare = singleCrystalPage(structure, data);
  if (o.twin) bare = withTwinLaws(bare, [{ matrix: TWIN }]);
  const at: Record<string, number> = { scale: SCALE, extinction: o.extinction ?? 0, twin_1: o.twin ?? 0, bscale_2: o.batch ?? 1 };
  bare = { ...bare, params: bare.params.map((p) => ({ ...p, value: at[p.id] ?? p.value, fixed: p.id !== "scale" })) };
  const build = buildMagneticModel(structure, [...crystal.k], ["Mn1"], structure.spaceGroup.operations, { moment: 1 });
  const h = handoff(build, Object.fromEntries(build.params.map((p) => [p.id, p.kind === "momentY" || /_y$|_1$/i.test(p.id) ? moment : 0])), null);
  return { bare, page: withMagneticModel(bare, h.magnetic, h.params, h.bindings) };
}
const momentY = (m: SingleCrystalPageModel): number => Math.abs(m.magnetic!.moments[0]!.components[1]!);
const filtered = (m: SingleCrystalPageModel, cutoffSigma = 6): SingleCrystalPageModel => withOutlierFilter(m, { on: true, cutoffSigma });

/** SHELXL's R1 (Fo² > 2σ), wR2 and GooF, from the plotted Fo² and Fc². */
function byHand(m: SingleCrystalPageModel, w: (r: { iObs: number; iCalc: number; sigma?: number }) => number = (r) => 1 / r.sigma! ** 2): { r1: number; wr2: number; goof: number; observed: number; total: number } {
  const rows = pageView(m).obsCalc;
  const n = m.params.filter((p) => !p.fixed && !p.expression).length;
  let [a, b, c, d, observed] = [0, 0, 0, 0, 0];
  for (const r of rows) {
    a += w(r) * (r.iObs - r.iCalc) ** 2;
    b += w(r) * r.iObs ** 2;
    if (r.iObs > 2 * r.sigma!) { observed++; c += Math.abs(Math.sqrt(r.iObs) - Math.sqrt(r.iCalc)); d += Math.sqrt(r.iObs); }
  }
  return { r1: c / d, wr2: Math.sqrt(a / b), goof: Math.sqrt(a / (rows.length - n)), observed, total: rows.length };
}
const near = (got: ReturnType<typeof byHand>, want: ReturnType<typeof byHand>): void => {
  expect([got.observed, got.total]).toEqual([want.observed, want.total]);
  for (const key of ["r1", "wr2", "goof"] as const) expect(got[key], key).toBeCloseTo(want[key], 12);
};

describe("R1, wR2 and GooF with a magnetic model", () => {
  const CASES: readonly (readonly [string, ModulatedCrystal, Terms])[] = [
    ["satellites, k = (0, 0, ½)", HALF, {}],
    ["on the nuclear peaks, k = 0", ZERO, {}],
    ["satellites, with extinction, a twin and two batches", HALF, { extinction: 2, twin: 0.3, batch: 0.6 }],
  ];
  it.each(CASES)("%s: the sums over the plotted intensities, and near 1 for the true model with noise", (_n, crystal, o) => {
    for (const seed of [1, 2, 3]) {
      const { page } = pageOf(crystal, seed, o);
      const ag = pageView(page).comparison.agreement;
      near(ag, byHand(page));
      expect(ag.goof).toBeGreaterThan(0.85);
      expect(ag.goof).toBeLessThan(1.15);
      expect(ag.total).toBe(page.dataset.reflections.length);
    }
  });

  it("every place that shows them says the same: the Agent's state and the report", () => {
    const { page } = pageOf(HALF, 1);
    const ag = pageView(page).comparison.agreement;
    expect(liveStateOf(page, { busy: false }).agreement).toEqual(ag);
    expect(JSON.stringify(reportInputOf(page))).toContain(`GooF = ${ag.goof.toFixed(2)} over all ${ag.total}, on the nuclear and magnetic intensity together`);
    expect(validationVerdictOf(page)).not.toBeNull();
  });

  it("under a weighting scheme, by the scheme's weights at the total Fc²", () => {
    const { page: plain } = pageOf(HALF, 2);
    const page = withWeighting(plain, { a: 0.05, b: 0.4 });
    const p = (r: { iObs: number; iCalc: number }): number => (Math.max(r.iObs, 0) + 2 * r.iCalc) / 3;
    near(pageView(page).comparison.agreement, byHand(page, (r) => 1 / (r.sigma! ** 2 + (0.05 * p(r)) ** 2 + 0.4 * SCALE * p(r))));
    const row = liveStateOf(page, { busy: false }).rows[5]!;
    expect(row.deltaOverEsd).toBeCloseTo((row.foSq - row.fcSq) / Math.sqrt(row.sigma ** 2 + (0.05 * p({ iObs: row.foSq, iCalc: row.fcSq })) ** 2 + 0.4 * SCALE * p({ iObs: row.foSq, iCalc: row.fcSq })), 10);
  });

  it("the largest outliers and the suggested weighting are the total's: with noise of σ alone, none beyond 5σ and no scheme to speak of", () => {
    const { page } = pageOf(HALF, 3);
    for (const r of pageView(page).comparison.rows) expect(Math.abs(r.deltaOverSigma)).toBeLessThan(5);
    expect(suggestedWeighting(page).a).toBeLessThan(0.02);
  });
});

describe("the σ filter with a magnetic model", () => {
  it.each([["satellites", HALF], ["k = 0", ZERO]] as const)("%s: at 6σ keeps every reflection the full model fits, and cuts a bad one", (_n, crystal) => {
    const { page } = pageOf(crystal, 1);
    expect(pageView(filtered(page)).excluded).toBe(0);
    const spoiled = { ...page, dataset: { ...page.dataset, reflections: page.dataset.reflections.map((r, i) => (i === 7 ? { ...r, iObs: r.iObs + 30 * r.sigma! } : r)) } };
    expect(pageView(filtered(spoiled)).excluded).toBe(1);
    expect(liveStateOf(filtered(spoiled), { busy: false }).allRows[7]!.deltaOverSigma).toBeGreaterThan(20);
  });

  it("the refined moment is the one without the filter, bit for bit where it cuts nothing", async () => {
    const { page } = pageOf(ZERO, 4, {}, 2.8);
    const client = new ComputeClient();
    const at = async (m: SingleCrystalPageModel): Promise<number> => momentY(withFit(m, await singleCrystalFit(client, m)));
    const [free, cut] = [await at(page), await at(filtered(page, 8))];
    expect(free).toBeCloseTo(3, 1);
    expect(cut).toBe(free);
  }, T);

  it("a satellite has no extinction factor: it has no nuclear part to be extinguished", async () => {
    const { page } = pageOf(HALF, null, { extinction: 60 });
    const rows = pageView(page).fullComparison.rows;
    const satellites = rows.filter((r) => !Number.isInteger(r.l));
    expect(satellites.length).toBeGreaterThan(20);
    for (const r of satellites) expect(r.extinction).toBe(1);
    expect(Math.min(...rows.map((r) => r.extinction))).toBeLessThan(0.8);
    const cut = pageView(withOutlierFilter(page, { on: true, cutoffSigma: 0, minExtinction: 0.8 })).activeDataset.reflections;
    expect(cut.filter((r) => !Number.isInteger(r.l)).length).toBe(satellites.length);
    // The Agent's extinction test leaves them in too.
    const probe = await singleCrystalProbe(new ComputeClient(), page, {}, { minExtinction: 0.8 });
    expect(probe.status).toBe("converged");
  }, T);
});

describe("Refine moments with the σ filter on", () => {
  it("fits the reflections the filter would cut for the moment the model does not have yet", async () => {
    const { bare } = pageOf(ZERO, 5);
    const build = buildMagneticModel(structure, [0, 0, 0], ["Mn1"], structure.spaceGroup.operations, { moment: 2 });
    const start = build.params.map((p) => ({ ...p, fixed: false }));
    const on = filtered(bare);
    // Judged by the nuclear part alone, for there is no other yet, it cuts many.
    expect(pageView(on).excluded).toBeGreaterThan(20);
    const client = new ComputeClient();
    const fit = async (m: SingleCrystalPageModel): Promise<Readonly<Record<string, number>>> => (await momentFit(client, m, build.magnetic, start, build.bindings, { restarts: 2 })).values;
    expect(await fit(on)).toEqual(await fit(bare));
  }, T);
});

describe("a page with no magnetic model", () => {
  it("shows the plotted sums, as before", () => {
    const { bare } = pageOf(ZERO, 1);
    near(pageView(bare).comparison.agreement, byHand(bare));
  });
});
