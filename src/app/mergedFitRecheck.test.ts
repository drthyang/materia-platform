/**
 * The re-check of a measurement merged within its batches (#275): a fit made
 * now that reopens, a time-of-flight file merged by an earlier version, the
 * counts the notice gives, and the twin test's pairs across batches.
 *
 * The projects in fixtures/mergedFit were written by main (before #275) with
 * the reviewer's invented P 2₁/c crystal: its counts there (85 reflections
 * fitted in the range, 133 in the time-of-flight file) are main's own.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { StructureModel } from "@/core/crystal/types";
import type { SingleCrystalDataset, SingleCrystalReflection } from "@/core/diffraction/types";
import { parseSymmetryOperation } from "@/core/crystal/symmetry";
import { merohedralTwinLaws } from "@/core/diagnostics/twinLaws";
import { twinLawsView } from "@/core/diagnostics/statisticsReading";
import { parseProject } from "@/core/project/io";
import type { ProjectFile, SingleCrystalWorkspace } from "@/core/project/types";
import { mulberry32 } from "@/core/refinement/multiStart";
import { ComputeClient } from "@/workers/computeClient";
import { reopenedWorkspace } from "@/app/pdfModeBasis";
import { withoutCrossBatchFit } from "@/app/reopenMergedFit";
import { pageView, singleCrystalFit, singleCrystalPage, withFit, withMerged, withOmitted, withOutlierFilter, withParameterTies, workspaceOf, type SingleCrystalPageModel } from "@/app/singleCrystalPage";

const T = 60_000;
const file = (name: string): ProjectFile => parseProject(readFileSync(`src/app/fixtures/mergedFit/${name}.materia.json`, "utf8"));
const CELL = [5, 6.3, 7.1] as const;
const CENTRIC: StructureModel = {
  id: "s", name: "s", cell: { a: CELL[0], b: CELL[1], c: CELL[2], alpha: 90, beta: 90, gamma: 90 },
  spaceGroup: { hermannMauguin: "P -1", operations: ["x,y,z", "-x,-y,-z"].map((o) => parseSymmetryOperation(o)) },
  sites: [
    { label: "Mn1", element: "Mn", position: [0, 0, 0], occupancy: 1, adp: { kind: "isotropic", bIso: 0.4 } },
    { label: "O1", element: "O", position: [0.31, 0.22, 0.4], occupancy: 1, adp: { kind: "isotropic", bIso: 0.7 } },
    { label: "O2", element: "O", position: [0.62, 0.05, 0.18], occupancy: 1, adp: { kind: "isotropic", bIso: 0.8 } },
  ],
} as StructureModel;
const sOf = (h: number, k: number, l: number): number => Math.hypot(h / CELL[0], k / CELL[1], l / CELL[2]);
const f2 = (h: number, k: number, l: number): number => {
  const s2 = sOf(h, k, l) ** 2 / 4;
  const p = (x: number, y: number, z: number): number => Math.cos(2 * Math.PI * (h * x + k * y + l * z));
  return (2 * (-3.73 * Math.exp(-0.4 * s2) * p(0, 0, 0) + 5.803 * Math.exp(-0.7 * s2) * p(0.31, 0.22, 0.4) + 5.803 * Math.exp(-0.8 * s2) * p(0.62, 0.05, 0.18))) ** 2;
};
const HKL: [number, number, number][] = [];
for (let h = -4; h < 5; h++) for (let k = -5; k < 6; k++) for (let l = -5; l < 6; l++) if ((h || k || l) && sOf(h, k, l) < 0.8) HKL.push([h, k, l]);
/** The first batch without a number, as an earlier version read a file; batch 2 at 1.4 times its scale, its low angles only. */
function measured(seed = 3): SingleCrystalDataset {
  const random = mulberry32(seed);
  const noise = (): number => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  const runs = [{ k: 1, keep: () => true }, { batch: 2, k: 1.4, keep: (h: number, k: number, l: number) => sOf(h, k, l) < 0.45 }];
  return { id: "d", name: "d", radiation: { kind: "neutron", wavelength: 1.1 }, reflections: runs.flatMap((run) => HKL.filter((q) => run.keep(...q)).map(([h, k, l]): SingleCrystalReflection => {
    const fo = 30 * run.k * f2(h, k, l);
    const sigma = 0.02 * fo + 3;
    return { h, k, l, iObs: fo + sigma * noise(), sigma, ...(run.batch !== undefined ? { batch: run.batch } : {}) };
  })) };
}
const client = new ComputeClient();
const fit = async (m: SingleCrystalPageModel): Promise<SingleCrystalPageModel> => withFit(m, await singleCrystalFit(client, m));
const free = (m: SingleCrystalPageModel): SingleCrystalPageModel => ({ ...m, params: m.params.map((p) => ({ ...p, fixed: !(p.id === "scale" || p.id.startsWith("B_")) })) });
/** The refinement state without its last fit: the key left out, as the project file leaves it. */
const withoutFit = ({ lastResult: _r, ...rest }: SingleCrystalWorkspace["refinement"]): SingleCrystalWorkspace["refinement"] => rest;
const save = (m: SingleCrystalPageModel): SingleCrystalWorkspace => JSON.parse(JSON.stringify(workspaceOf(m, { modulated: { kText: ["0", "0", "0"], ionState: {}, moment: 1, seed: 1, restarts: 1 } }))) as SingleCrystalWorkspace;

describe("a fit made now, merged, the first batch without a number", () => {
  it("a legacy fit saved after tying and releasing a row still passes the R check with one fewer esd", async () => {
    const m = await fit(await fit(free(withMerged(singleCrystalPage(CENTRIC, measured()), true))));
    const released = withParameterTies(withParameterTies(m, { equal: ["B_O1", "B_O2"] }), { release: ["B_O2"] });
    expect(released.result).toBeNull();
    const { B_O2: _lost, ...esd } = m.result!.esd;
    expect(Object.keys(esd).length).toBe(Object.keys(m.result!.esd).length - 1);
    const ws = save({ ...released, result: { ...m.result!, esd } });
    const { workspace, note } = withoutCrossBatchFit([CENTRIC], ws);
    expect(note).toBeNull();
    expect(workspace.refinement.lastResult).toEqual(ws.refinement.lastResult);
    // Its released value differs from the fitted one, so the page still clears the result.
    expect(singleCrystalPage(CENTRIC, ws.dataset, { restore: workspace }).result).toBeNull();
  }, T);

  it("with the σ filter, when the last Refine moved its cut: not shown, and its R factors are indeed not those on the page's reflections (LIMITATIONS.md)", async () => {
    const converged = await fit(await fit(free(withMerged(singleCrystalPage(CENTRIC, measured()), true))));
    const once = await fit(withOutlierFilter(converged, { on: true, cutoffSigma: 6 }));
    const ws = save(once);
    const page = singleCrystalPage(CENTRIC, ws.dataset, { restore: { ...ws, refinement: withoutFit(ws.refinement) } });
    const at = { ...page, params: page.params.map((p) => ({ ...p, value: once.result!.parameters[p.id] ?? p.value })) };
    const { r1, wr2 } = pageView(at).comparison.agreement;
    const off = Math.max(Math.abs(r1 / once.result!.agreement.rFactor! - 1), Math.abs(wr2 / once.result!.agreement.rWeighted! - 1));
    const { note } = withoutCrossBatchFit([CENTRIC], ws);
    // The fit was made now on these reflections; the filter's cut, chosen at the start of the last Refine, cannot be worked out again.
    expect(off).toBeGreaterThan(1e-3);
    expect(note).not.toBeNull();
    if (note) expect(note).toMatch(/^The fit saved in this project is not shown\. Its R factors are not those of its parameters on the reflections of this page/);
  }, T);
});

describe("what is left (LIMITATIONS.md)", () => {
  it("a tie or omission clears the fit, and an old file that kept it is checked", async () => {
    const m = await fit(await fit(free(withMerged(singleCrystalPage(CENTRIC, measured()), true))));
    const tied = withParameterTies(m, { equal: ["B_O1", "B_O2"] });
    const r = pageView(tied).activeDataset.reflections[0]!;
    const omitted = withOmitted(m, [{ h: r.h, k: r.k, l: r.l }]);
    for (const after of [tied, omitted]) {
      expect(after.result).toBeNull();
      expect(withoutCrossBatchFit([CENTRIC], save({ ...after, result: m.result })).workspace.refinement.lastResult).toBeUndefined();
    }
  }, T);
});

describe("a project main saved merged", () => {
  it("a time-of-flight file read with the monochromatic probe, batches 1 and 2: its fit merged across them, and is not shown", () => {
    const f = file("toffile_cwprobe_overlap_12");
    const ws = f.workspace as SingleCrystalWorkspace;
    expect([ws.dataset.radiation.kind, ws.probe, ws.merged]).toEqual(["neutron-tof", "neutron", true]);
    const { workspace, note } = reopenedWorkspace(f.structures, ws);
    expect((workspace as SingleCrystalWorkspace).refinement.lastResult).toBeUndefined();
    expect(note).toMatch(/^The fit saved in this project is not shown\. It merged the equivalents of batches 1 and 2 together/);
    expect(note).toContain("(133, now 161)");
  });

  it("with a resolution limit, the notice counts the reflections fitted, not the whole merges: 85 then, 113 now", () => {
    const f = file("unnum_b2_resolution");
    const ws = f.workspace as SingleCrystalWorkspace;
    expect(ws.resolution).toEqual({ dMin: 1.45 });
    const now = singleCrystalPage(f.structures[0]!, ws.dataset, { restore: { ...ws, refinement: withoutFit(ws.refinement) } });
    expect(pageView(now).activeDataset.reflections).toHaveLength(113);
    const { note } = reopenedWorkspace(f.structures, ws);
    expect(note).toContain("(85, now 113)");
  });
});

describe("the twin test's pairs across batches", () => {
  // P 4 in a tetragonal cell: the lattice's 4/mmm twins it by h, k, l → k, h, −l. Batch 1 holds h > k > 0, batch 2 the partners.
  const P4: StructureModel = {
    id: "t", name: "t", cell: { a: 5, b: 5, c: 7, alpha: 90, beta: 90, gamma: 90 },
    spaceGroup: { hermannMauguin: "P 4", operations: ["x,y,z", "-y,x,z", "-x,-y,z", "y,-x,z"].map((o) => parseSymmetryOperation(o)) },
    sites: [],
  } as unknown as StructureModel;
  const random = mulberry32(5);
  const one: { h: number; k: number; l: number; intensity: number; sigma: number; batch: number }[] = [];
  for (let h = 1; h <= 5; h++) for (let k = 1; k < h; k++) for (const l of [-3, -2, -1, 1, 2, 3]) one.push({ h, k, l, intensity: 100 + 900 * random(), sigma: 5, batch: 1 });
  const both = [...one, ...one.map((r) => ({ ...r, h: r.k, k: r.h, intensity: 100 + 900 * random(), batch: 2 }))];

  // In 4/m, (h, k, l) and (h, k, −l) are one reflection: the pairs are half the rows of a batch.
  const n = one.length / 2;
  it("says that the pairs were measured, each side in another batch, not that none was", () => {
    const [law] = merohedralTwinLaws(both, P4.cell, P4.spaceGroup);
    expect(law!.indices).toBe("h, k, l → k, h, −l");
    expect([law!.pairs, law!.pairsAcrossBatches]).toEqual([0, n]);
    const view = twinLawsView([law!]) as { laws: { alpha: string }[] };
    expect(view.laws[0]!.alpha).toBe(`no acentric pair (h, R·h) measured above 3σ in one batch: ${n} pairs have their two sides in different batches, whose scales can differ, so the test does not compare them`);
    // In one batch: the pairs are read, and nothing is said of batches.
    const [same] = merohedralTwinLaws(both.map(({ batch: _b, ...r }) => r), P4.cell, P4.spaceGroup);
    expect([same!.pairs, same!.pairsAcrossBatches]).toEqual([n, undefined]);
  });
});
