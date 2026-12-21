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
import { singleCrystalCifText } from "@/app/reportInputs";
import { executor, fakeHost, singleCrystalPort } from "@/testSupport/agentHeadless";
import {
  filterWarning, liveStateOf, magneticCifNote, momentFit, momentFitNote, nothingToFit, pageView, reportInputOf, singleCrystalFit, singleCrystalPage, singleCrystalProbe, singleCrystalThorough, suggestedWeighting, validationVerdictOf, withFit,
  withMagneticModel, withOutlierFilter, withRadiation, withTwinLaws, withWeighting,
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

describe("another wavelength or probe with a magnetic model", () => {
  it("restarts the scale from the total: 1.1 to 1.2 Å keeps it, and the 6σ filter cuts nothing", () => {
    for (const crystal of [ZERO, HALF]) {
      const { page } = pageOf(crystal, 1);
      const next = withRadiation(filtered(page), { wavelength: 1.2 });
      const scale = next.params.find((p) => p.kind === "scale")!.value;
      // Without extinction the wavelength is in no Fc²: the scale that fits is the one the data were made with.
      expect(Math.abs(scale / SCALE - 1)).toBeLessThan(0.01);
      expect(pageView(next).excluded).toBe(0);
    }
  });

  it("without one, the scale is the nuclear fit's, as before", () => {
    const { bare } = pageOf(ZERO, 1);
    const next = withRadiation(bare, { wavelength: 1.2 });
    const v = pageView(next);
    const at1 = v.comparison.rows.map((r) => ({ ...r, c: r.fcSq / next.params.find((p) => p.kind === "scale")!.value }));
    expect(next.params.find((p) => p.kind === "scale")!.value).toBeCloseTo(at1.reduce((t, r) => t + (r.foSq * r.c) / r.sigma ** 2, 0) / at1.reduce((t, r) => t + r.c ** 2 / r.sigma ** 2, 0), 10);
  });
});

describe("a filter that cuts too much says so", () => {
  const withScale = (m: SingleCrystalPageModel, value: number): SingleCrystalPageModel => ({ ...m, params: m.params.map((p) => (p.kind === "scale" ? { ...p, value } : p)) });

  it("every reflection: a plain sentence on the page and to the Agent, and no fit starts", async () => {
    const { page } = pageOf(ZERO, null);
    const none = filtered(withScale(page, 40), 2);
    const n = page.dataset.reflections.length;
    expect(pageView(none).activeDataset.reflections).toHaveLength(0);
    const said = `There is no reflection to fit: the filter leaves out all ${n}. Switch it off or loosen its limits, and check the model and its scale.`;
    expect(nothingToFit(none)).toBe(said);
    expect(filterWarning(none)).toBe(said);
    expect(nothingToFit(page)).toBeNull();
    const client = new ComputeClient();
    await expect(singleCrystalFit(client, none)).rejects.toThrow(said);
    await expect(singleCrystalThorough(client, none)).rejects.toThrow(said);
    // Refine moments too, where the cut on extinction leaves it nothing.
    const { bare } = pageOf(ZERO, 1, { extinction: 5000 });
    const extinguished = withOutlierFilter(bare, { on: true, cutoffSigma: 0, minExtinction: 1 });
    expect(pageView(extinguished).activeDataset.reflections).toHaveLength(0);
    expect(momentFitNote(extinguished)).toMatch(/^There is no reflection to fit: /);
    const build = buildMagneticModel(structure, [0, 0, 0], ["Mn1"], structure.spaceGroup.operations, { moment: 1 });
    await expect(momentFit(client, extinguished, build.magnetic, build.params, build.bindings, { restarts: 0 })).rejects.toThrow(/^There is no reflection to fit: the filter leaves out all \d+\./);
    // The page's own Refine resolves to the sentence, and leaves the page as it was.
    const { port } = singleCrystalPort(structure, page.dataset);
    port.setOutlierFilter({ on: true, cutoffSigma: 0.0001 });
    const { ex } = executor(fakeHost(port).host, "auto");
    const before = port.state().parameters;
    expect(await port.refine()).toBe(`failed: There is no reflection to fit: the filter leaves out all ${n}. Switch it off or loosen its limits, and check the model and its scale.`);
    expect(port.state().parameters).toEqual(before);
    expect((await ex.run("get_state", {})).text).toContain("There is no reflection to fit");
  });

  it("the satellites, from a start at twice the moment: how many are left; nothing at the truth", () => {
    const { page: twice } = pageOf(HALF, 1, {}, 6);
    const satellites = twice.dataset.reflections.filter((r) => !Number.isInteger(r.l)).length;
    const cut = satellites - pageView(filtered(twice)).activeDataset.reflections.filter((r) => !Number.isInteger(r.l)).length;
    expect(cut).toBeGreaterThan(satellites / 2);
    expect(filterWarning(filtered(twice))).toBe(`The filter leaves out ${cut} of ${satellites} satellites against the model as it is, so ${satellites - cut === 0 ? "none is" : `${satellites - cut} ${satellites - cut === 1 ? "is" : "are"}`} left to fit the moments. With moments far from the right ones it cuts the reflections they show in, and the fit can end at wrong moments. Refine with the filter off first.`);
    expect(filterWarning(twice)).toBeNull();
    expect(filterWarning(filtered(pageOf(HALF, 1).page))).toBeNull();
  });

  it("more than half of all, with no satellites", () => {
    const { bare } = pageOf(ZERO, 1);
    const m = filtered(bare);
    const [cut, all] = [pageView(m).excluded, bare.dataset.reflections.length];
    expect(cut).toBeGreaterThan(all / 2);
    expect(filterWarning(m)).toBe(`The filter leaves out ${cut} of ${all} reflections against the model as it is, more than half. Check the model, its scale and the filter's limits before refining with it on.`);
  });
});

describe("what the page, the CIF and the report say", () => {
  it("Refine moments: how many reflections it fits, when the σ cut would leave some out", () => {
    const { bare } = pageOf(ZERO, 5);
    const m = filtered(bare);
    const [cut, all] = [pageView(m).excluded, bare.dataset.reflections.length];
    expect(momentFitNote(m)).toBe(`Refine moments and the ranking of the groups fit ${all} reflections. Among them are ${cut} that the refinement page's filter leaves out for their misfit: it judges by the model without the moments being fitted, so that cut is not applied here, and a bad measurement among them counts.`);
    expect(momentFitNote(bare)).toBeNull();
    expect(liveStateOf(m, { busy: false }).outlierFilter.moments).toEqual({ fitted: all, misfit: cut, satellites: 0 });
  });

  it("reflections cut for their extinction are not called misfits, here or there", () => {
    // Strong extinction, no magnetic model yet: the cut on y takes strong nuclear reflections, and satellites by a factor they do not have.
    const { bare } = pageOf(HALF, 1, { extinction: 60 });
    const y = withOutlierFilter(bare, { on: true, cutoffSigma: 0, minExtinction: 0.8 });
    const satellite = (r: { l: number }): boolean => !Number.isInteger(r.l);
    const cut = pageView(y).keptDataset.reflections.filter((r) => !pageView(y).activeDataset.reflections.includes(r));
    const [ofSatellites, ofNuclear] = [cut.filter(satellite).length, cut.filter((r) => !satellite(r)).length];
    expect(ofSatellites).toBeGreaterThan(0);
    expect(ofNuclear).toBeGreaterThan(0);
    const n = bare.dataset.reflections.length - ofNuclear;
    expect(momentFitNote(y)).toBe(`Refine moments and the ranking of the groups fit ${n} reflections. Among them are ${ofSatellites} satellites that the refinement page's filter leaves out by an extinction factor, which a satellite does not have. ${ofNuclear} are left out here too, for their extinction.`);
    expect(liveStateOf(y, { busy: false }).outlierFilter.moments).toEqual({ fitted: n, misfit: 0, satellites: ofSatellites });
    // Both cuts: each with its own count.
    const both = withOutlierFilter(y, { cutoffSigma: 6 });
    const note = momentFitNote(both)!;
    const misfit = liveStateOf(both, { busy: false }).outlierFilter.moments!.misfit;
    expect(misfit).toBeGreaterThan(0);
    expect(note).toContain(`${misfit} that the refinement page's filter leaves out for their misfit`);
    expect(note).toContain(`${ofNuclear} are left out here too, for their extinction.`);
  });

  it("a σ limit of 0 switches the σ cut off, on the Agent's card too: nothing cut, nothing claimed", async () => {
    const { page } = pageOf(HALF, 1);
    const { port } = singleCrystalPort(structure, page.dataset);
    port.setOutlierFilter({ cutoffSigma: 0 });
    const seen: string[] = [];
    const { ex } = executor(fakeHost(port).host, (entry) => { seen.push(entry.preview ?? ""); return true; });
    const out = (await ex.run("set_outlier_filter", { on: true })).text;
    expect(port.state().outlierFilter.excluded).toBe(0);
    expect(seen).toEqual(["Outlier filter on with no σ cut: leaves out 0 reflections against the current model"]);
    expect(out).not.toMatch(/no reflection to fit|leaves out all/);
    expect((await ex.run("get_state", {})).text).toContain("on with no σ cut: 0 reflections left out");
    expect(JSON.stringify(port.reportInput!())).not.toMatch(/σ > 0\b/);
  });

  it("the filter off: every reflection, or as many as the omissions and the range leave", async () => {
    const { page } = pageOf(HALF, 1);
    const n = page.dataset.reflections.length;
    const { port } = singleCrystalPort(structure, page.dataset);
    const seen: string[] = [];
    const { ex } = executor(fakeHost(port).host, (entry) => { seen.push(entry.preview ?? ""); return true; });
    port.setOutlierFilter({ on: true });
    await ex.run("set_outlier_filter", { on: false });
    const first = page.dataset.reflections[0]!;
    port.setOmitted([{ h: first.h, k: first.k, l: first.l, reason: "test" }]);
    port.setOutlierFilter({ on: true });
    await ex.run("set_outlier_filter", { on: false });
    expect(seen).toEqual(["Outlier filter off: every reflection fitted", `Outlier filter off: ${n - 1} of ${n} reflections fitted; the omissions by hand and the resolution range still apply`]);
  });

  it("the CIF says its statistics include a magnetic model that is not in it", () => {
    const { page, bare } = pageOf(HALF, 1);
    const satellites = page.dataset.reflections.filter((r) => !Number.isInteger(r.l)).length;
    const note = magneticCifNote(page)!;
    expect(note).toBe(`The refinement includes a magnetic model that this file does not contain. The R factors, the goodness of fit and the numbers of reflections and parameters are those of the nuclear and magnetic model together, over ${page.dataset.reflections.length} reflections, ${satellites} of them magnetic satellites.`);
    expect(magneticCifNote(bare)).toBeNull();
    const cif = singleCrystalCifText({ structure, params: page.params, result: null, bindings: pageView(page).bindings, refinement: { r1: 0.01, specialDetails: note } });
    expect(cif).toContain(`_refine_special_details\n;\n${note}\n;`);
  });

  it("under a weighting scheme the report names the two GooF values", () => {
    const { page } = pageOf(HALF, 2);
    const weighted = JSON.stringify(reportInputOf(withWeighting(page, { a: 0.05, b: 0.4 })));
    expect(weighted).toMatch(/GooF = [\d.]+ \(weights WGHT 0\.05 0\.4\) over all/);
    expect(weighted).toMatch(/GooF \(weights 1\/σ²\) = [\d.]+/);
    expect(validationVerdictOf(withWeighting(page, { a: 0.05, b: 0.4 }))!.checks[0]!.title).toMatch(/^GooF \(weights 1\/σ²\) [\d.]+$/);
    // Without one there is one GooF, and its name is as it was.
    expect(JSON.stringify(reportInputOf(page))).not.toMatch(/GooF \(weights/);
    expect(validationVerdictOf(page)!.checks[0]!.title).toMatch(/^GooF [\d.]+$/);
  });
});

describe("a page with no magnetic model", () => {
  it("shows the plotted sums, as before", () => {
    const { bare } = pageOf(ZERO, 1);
    near(pageView(bare).comparison.agreement, byHand(bare));
  });
});
