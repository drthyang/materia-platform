/**
 * Pull request 298, fix round 1. Invented crystal: P 2₁ (b unique), Mn on a
 * general position, k = (0, ½, 0), every equivalent measured, nuclear and
 * satellites, F² as the model gives them (app/satellitesUnmerged.test.ts).
 */
import { describe, expect, it } from "vitest";
import type { StructureModel } from "@/core/crystal/types";
import type { SingleCrystalDataset, SingleCrystalReflection } from "@/core/diffraction/types";
import { parseSymmetryOperation } from "@/core/crystal/symmetry";
import { buildMagneticModel } from "@/core/magnetic/momentModel";
import { handoff } from "@/app/magneticStep";
import { parseProject } from "@/core/project/io";
import { projectFileFor } from "@/app/projectIo";
import { liveStateOf, pageView, reportInputOf, singleCrystalPage, withLoadedStructure, withMagneticModel, withMerged, withOmitted, workspaceOf, type SingleCrystalPageModel } from "@/app/singleCrystalPage";
import { SC_PLANS, equivalenceKey, equivalentsView, failedMeasurements, fileIndices, matchFile, mateTakenText, omitPlan, SATELLITE_EQUIVALENTS_READING, SATELLITE_NOT_IN_DATA, SATELLITE_OUT_OF_FIT } from "@/agent/scTools";
import { laueRotations } from "@/core/diffraction/merge";
import { liveTool } from "@/agent/tools";
import { satellitesKeptText } from "@/core/diffraction/satellites";

const structure: StructureModel = {
  id: "s", name: "s", cell: { a: 5, b: 6, c: 7, alpha: 90, beta: 90, gamma: 90 },
  spaceGroup: { hermannMauguin: "P 1 21 1", operations: ["x,y,z", "-x,y+1/2,-z"].map((o) => parseSymmetryOperation(o)) },
  sites: [
    { label: "Mn1", element: "Mn", position: [0.12, 0.23, 0.31], occupancy: 1, adp: { kind: "isotropic", bIso: 0.5 } },
    { label: "O1", element: "O", position: [0.41, 0.07, 0.66], occupancy: 1, adp: { kind: "isotropic", bIso: 0.8 } },
  ],
};
const set = (reflections: readonly SingleCrystalReflection[]): SingleCrystalDataset => ({ id: "d", name: "d", radiation: { kind: "neutron", wavelength: 1.2 }, reflections });
const build = buildMagneticModel(structure, [0, 0.5, 0], ["Mn1"], structure.spaceGroup.operations, { moment: 2 });
const amps = Object.fromEntries(build.params.map((p, i) => [p.id, [3, 1, 0.5][i] ?? 0]));
const withModel = (m: SingleCrystalPageModel): SingleCrystalPageModel => { const h = handoff(build, amps, null); return withMagneticModel(m, h.magnetic, h.params, h.bindings); };
const hkl: [number, number, number][] = [];
for (let h = -2; h <= 2; h++) for (let k = -2; k <= 2; k++) for (let l = -2; l <= 2; l++) if ((h || k || l) && Math.hypot(h / 5, k / 6, l / 7) < 0.5) hkl.push([h, k, l]);
const DATA: SingleCrystalDataset = (() => {
  const rows: SingleCrystalReflection[] = [...hkl.map(([h, k, l]) => ({ h, k, l, iObs: 1, sigma: 1 })), ...hkl.map(([h, k, l]) => ({ h, k: k + 0.5, l, iObs: 1, sigma: 1 }))];
  const fc = pageView(withModel(singleCrystalPage(structure, set(rows)))).comparison.rows.map((r) => r.fcSq);
  return set(rows.map((r, i) => ({ ...r, iObs: 10 * fc[i]!, sigma: 0.1 * fc[i]! + 0.01 })));
})();
const SAT = { h: 1, k: 0.5, l: 1 };

describe("pull request 298, fix round 1", () => {
  it("1: a project with an omitted satellite saves and reopens, merged and unmerged", () => {
    for (const merged of [false, true]) {
      const m = withOmitted(withMerged(withModel(singleCrystalPage(structure, DATA)), merged), [{ ...SAT, reason: "a detector edge" }]);
      const text = JSON.stringify(projectFileFor({ structures: [structure], workspace: workspaceOf(m, { modulated: { kText: ["0", "1/2", "0"], ionState: {}, moment: 1, seed: 1, restarts: 1 } }), title: "sat" }));
      const file = parseProject(text);
      if (file.workspace.technique !== "singleCrystal") throw new Error("technique");
      expect(file.workspace.omitted, `merged ${merged}`).toEqual([{ ...SAT, reason: "a detector edge" }]);
      const back = singleCrystalPage(structure, DATA, { restore: file.workspace });
      expect(back.omitted, `merged ${merged}`).toEqual([{ ...SAT, reason: "a detector edge" }]);
      expect(pageView(back).omittedCount, `merged ${merged}`).toBe(1);
    }
  });

  it("2: the nearest row within 0.001 (inclusive), the requested batch first; two equally near refused, naming both", () => {
    expect(fileIndices([{ h: 1, k: 0, l: 0.3333 }, { h: 1, k: 0, l: 0.3337 }], 1, 0, 0.3336)).toEqual([1, 0, 0.3337]);
    expect(fileIndices([{ h: 1, k: 0, l: 0.3337 }, { h: 1, k: 0, l: 0.3333 }], 1, 0, 0.3336)).toEqual([1, 0, 0.3337]);
    const batches = [{ h: 1, k: 0, l: 0.3333, batch: 1 }, { h: 1, k: 0, l: 0.3345, batch: 2 }];
    expect(fileIndices(batches, 1, 0, 0.334, 2)).toEqual([1, 0, 0.3345]);
    expect(fileIndices(batches, 1, 0, 0.334, 1)).toEqual([1, 0, 0.3333]);
    // 0.3343 against 0.3333 is 0.001 apart (0.0010000000000000009 in binary): within.
    expect(fileIndices([{ h: 1, k: 0, l: 0.3333 }], 1, 0, 0.3343)).toEqual([1, 0, 0.3333]);
    expect(() => fileIndices([{ h: 1, k: 0, l: 0.3333 }, { h: 1, k: 0, l: 0.3339 }], 1, 0, 0.3336)).toThrow("1 0 0.3336 is as near to 1 0 0.3333 as to 1 0 0.3339 in the file: name the one meant by the file's own indices");
  });

  it("3, 7: reflection_equivalents on a satellite: itself and −H; relatives related, not equivalent; without a model, in the data and out of the fit", () => {
    const m = withModel(singleCrystalPage(structure, DATA));
    const under = equivalentsView(liveStateOf(m, { busy: false }), SAT.h, SAT.k, SAT.l) as { measured: number; measurements: string[]; relatedNotEquivalent: string[]; reading: string };
    expect(under.measured).toBe(2);
    expect(under.measurements.map((x) => x.split(",")[0])).toEqual(expect.arrayContaining(["1 0.5 1", "-1 -0.5 -1"]));
    expect(under.relatedNotEquivalent.map((x) => x.split(",")[0]).sort()).toEqual(["-1 0.5 -1", "1 -0.5 1"]);
    expect(under.reading).toBe(SATELLITE_EQUIVALENTS_READING);
    // The data: the two relatives' Fc² differ from the pair's (the magnetic structure does not keep the nuclear class).
    const none = singleCrystalPage(structure, DATA);
    const out = equivalentsView(liveStateOf(none, { busy: false }), SAT.h, SAT.k, SAT.l) as { measured: number; note: string };
    expect(out.measured).toBe(2);
    expect(out.note).toBe(SATELLITE_OUT_OF_FIT);
    const absent = equivalentsView(liveStateOf(none, { busy: false }), 9, 0.5, 9) as { measured: number; note: string };
    expect(absent).toMatchObject({ measured: 0, note: SATELLITE_NOT_IN_DATA });
    // A satellite's relatives are no match for it (no silent match to a relative).
    expect(fileIndices([{ h: -1, k: 0.5, l: -1 }], 1, 0.5, 1)).toEqual([1, 0.5, 1]);
    // The assessment compares a satellite with its Friedel mate alone.
    const rot = laueRotations(structure.spaceGroup.operations);
    expect(equivalenceKey(rot, SAT)).toBe(equivalenceKey(rot, { h: -1, k: -0.5, l: -1 }));
    expect(equivalenceKey(rot, SAT)).not.toBe(equivalenceKey(rot, { h: -1, k: 0.5, l: -1 }));
    // Whole indices: the Laue class, as before.
    expect(equivalenceKey(rot, { h: 1, k: 1, l: 1 })).toBe(equivalenceKey(rot, { h: -1, k: 1, l: -1 }));
  });

  it("3: omit under a model of a satellite the file does not hold says it is not in the file", () => {
    const m = withModel(singleCrystalPage(structure, DATA));
    expect(() => omitPlan(liveStateOf(m, { busy: false }), { omit: [{ h: 9, k: 0.5, l: 9 }] })).toThrow("no measurement 9 0.5 9 in the data: the file has no such satellite, nor its Friedel mate");
  });

  it("4: the descriptions say what the tools give for a satellite", () => {
    expect(liveTool("reflection_equivalents")!.description).toContain("its equivalents are itself and its Friedel mate −H alone");
    expect(liveTool("omit_reflections")!.description).toContain("a satellite is matched only to itself, or to its Friedel mate −H");
  });

  it("5: whole indices keep the label typed (main's): −1 1 4 is not renamed", () => {
    expect(fileIndices([{ h: 1, k: 0, l: 4 }], -1, 1, 4)).toEqual([-1, 1, 4]);
  });

  it("6: a satellite omitted under a model goes with the model: the report then counts no omission", () => {
    const m = withOmitted(withModel(singleCrystalPage(structure, DATA)), [{ ...SAT }]);
    const none = withMagneticModel(m, null);
    expect(none.omitted).toEqual([]);
    const merged = withMagneticModel(withOmitted(withMerged(withModel(singleCrystalPage(structure, DATA)), true), [{ ...SAT }]), null);
    expect(merged.omitted).toEqual([]);
    expect(JSON.stringify(reportInputOf(merged))).not.toContain("omitted by hand");
  });
});

describe("pull request 298, fix round 2", () => {
  it("1: H and −H both in the file: H itself is taken; −H only where H is not, and said; a tie only between rows near the same image", () => {
    const rows = [{ h: 1, k: 0.5, l: 1 }, { h: -1, k: -0.5, l: -1 }];
    expect(matchFile(rows, 1, 0.5, 1)).toEqual({ hkl: [1, 0.5, 1], mate: false });
    expect(matchFile(rows, -1, -0.5, -1)).toEqual({ hkl: [-1, -0.5, -1], mate: false });
    expect(matchFile([{ h: -1, k: -0.5, l: -1 }], 1, 0.5, 1)).toEqual({ hkl: [-1, -0.5, -1], mate: true });
    expect(mateTakenText({ h: 1, k: 0.5, l: 1 }, [-1, -0.5, -1])).toBe("1 0.5 1 is not in the file: its Friedel mate -1 -0.5 -1 is taken");
    // On the page (both measured): read, omit and restore take H itself.
    const m = withModel(singleCrystalPage(structure, DATA));
    const s = liveStateOf(m, { busy: false });
    expect(equivalentsView(s, 1, 0.5, 1)).toMatchObject({ reflection: "1 0.5 1", measured: 2 });
    const plan = omitPlan(s, { omit: [SAT] });
    expect(plan.added.map((o) => [o.h, o.k, o.l])).toEqual([[1, 0.5, 1]]);
    expect(plan.notes).toEqual([]);
    expect(omitPlan({ ...s, omitted: plan.next }, { restore: [SAT] }).restored).toHaveLength(1);
    // The file without H: −H taken, said.
    const noH = singleCrystalPage(structure, set(DATA.reflections.filter((r) => !(r.h === 1 && r.k === 0.5 && r.l === 1))));
    const t = liveStateOf(withModel(noH), { busy: false });
    const mate = omitPlan(t, { omit: [SAT] });
    expect(mate.added.map((o) => [o.h, o.k, o.l])).toEqual([[-1, -0.5, -1]]);
    expect(mate.notes).toEqual(["1 0.5 1 is not in the file: its Friedel mate -1 -0.5 -1 is taken"]);
  });

  it("2: loading another structure lets the satellites' omissions go with the model", () => {
    const m = withOmitted(withModel(singleCrystalPage(structure, DATA)), [{ ...SAT }, { h: 1, k: 1, l: 1 }]);
    expect(withLoadedStructure(m, { ...structure, id: "s2" }).omitted).toEqual([{ h: 1, k: 1, l: 1 }]);
  });

  it("3: a satellite that failed is compared with its Friedel mate, merged or not (H at Fo²/Fc² 0.001 in batch 1, −H on Fc² in batches 2 and 3)", () => {
    const rows: SingleCrystalReflection[] = [...hkl.map(([h, k, l]) => ({ h, k, l, iObs: 1, sigma: 1, batch: 1 })), ...hkl.map(([h, k, l]) => ({ h, k: k + 0.5, l, iObs: 1, sigma: 1, batch: 1 }))];
    const fc = pageView(withModel(singleCrystalPage(structure, set(rows)))).comparison.rows.map((r) => r.fcSq);
    const exact = rows.map((r, i) => ({ ...r, iObs: fc[i]!, sigma: 0.05 * fc[i]! + 0.01 }));
    const at = exact.findIndex((r) => r.h === 1 && r.k === 0.5 && r.l === 1);
    const mates = [2, 3].map((batch) => ({ h: -1, k: -0.5, l: -1, iObs: fc[at]!, sigma: 0.05 * fc[at]! + 0.01, batch }));
    const data = set([...exact.map((r, i) => (i === at ? { ...r, iObs: 0.001 * fc[at]! } : r)), ...mates]);
    for (const merged of [false, true]) {
      const s = liveStateOf(withMerged(withModel(singleCrystalPage(structure, data)), merged), { busy: false });
      expect(failedMeasurements(s).map((r) => `${r.h} ${r.k} ${r.l} ${r.batch}`), `merged ${merged}`).toContain("1 0.5 1 1");
    }
    // With its mate measured once only: one other cannot settle which of the two failed.
    const once = set([...exact.flatMap((r, i) => (i === at ? [{ ...r, iObs: 0.001 * fc[at]! }] : r.h === -1 && r.k === -0.5 && r.l === -1 ? [] : [r])), mates[0]!]);
    const s = liveStateOf(withModel(singleCrystalPage(structure, once)), { busy: false });
    expect(failedMeasurements(s).some((r) => r.h === 1 && r.k === 0.5 && r.l === 1)).toBe(false);
  });

  it("4: the words: a satellite's nuclear-class relatives; the tool descriptions say both decisions", () => {
    expect(satellitesKeptText({ from: 10, satellites: 4 } as never, 8)).toContain("the model can make a satellite's nuclear-class relatives unequal");
    expect(liveTool("reflection_equivalents")!.description).toContain("typed H that the file does not hold is taken as −H, and the answer says so");
    expect(liveTool("reflection_equivalents")!.description).toContain("with only one other measurement, a disagreement does not say which of the two failed");
    expect(liveTool("omit_reflections")!.description).toContain("or to its Friedel mate −H where the file holds no H, which the answer says");
  });
});

describe("pull request 298, re-checks of round 2", () => {
  const m = withModel(singleCrystalPage(structure, DATA));
  const s = liveStateOf(m, { busy: false });
  const MATE = { h: -1, k: -0.5, l: -1 };

  it("1: restore of H where only −H is omitted is refused as not omitted (H is in the file)", () => {
    const omitted = omitPlan(s, { omit: [MATE] }).next;
    expect(() => omitPlan({ ...s, omitted }, { restore: [SAT] })).toThrow("1 0.5 1 is not omitted — omitted: -1 -0.5 -1");
  });

  it("1: keep of H where only −H failed is refused as not on the failed list, not taken as −H", () => {
    // −H failed (Fo²/Fc² 0.001 in batch 1, H on Fc² in batches 1 and 2); H is not a failed measurement.
    const rows: SingleCrystalReflection[] = [...hkl.map(([h, k, l]) => ({ h, k, l, iObs: 1, sigma: 1, batch: 1 })), ...hkl.map(([h, k, l]) => ({ h, k: k + 0.5, l, iObs: 1, sigma: 1, batch: 1 }))];
    const fc = pageView(withModel(singleCrystalPage(structure, set(rows)))).comparison.rows.map((r) => r.fcSq);
    const exact = rows.map((r, i) => ({ ...r, iObs: fc[i]!, sigma: 0.05 * fc[i]! + 0.01 }));
    const at = exact.findIndex((r) => r.h === -1 && r.k === -0.5 && r.l === -1);
    const own = exact.findIndex((r) => r.h === 1 && r.k === 0.5 && r.l === 1);
    const data = set([...exact.map((r, i) => (i === at ? { ...r, iObs: 0.001 * fc[at]! } : r)), { ...exact[own]!, batch: 2 }]);
    const t = liveStateOf(withModel(singleCrystalPage(structure, data)), { busy: false });
    expect(failedMeasurements(t).map((r) => `${r.h} ${r.k} ${r.l}`)).toContain("-1 -0.5 -1");
    const keep = (SC_PLANS as unknown as Record<string, (input: unknown, s: unknown, port: unknown) => unknown>).keep_reflections!;
    expect(() => keep({ reflections: [SAT], reason: "the user's" }, t, null)).toThrow("1 0.5 1 is not on the failed list");
  });

  it("1: omit with a batch that holds only −H, H being in another batch, is refused naming H's batch", () => {
    const rows = DATA.reflections.map((r) => ({ ...r, batch: r.h === -1 && r.k === -0.5 && r.l === -1 ? 2 : 1 }));
    const t = liveStateOf(withModel(singleCrystalPage(structure, set(rows))), { busy: false });
    expect(() => omitPlan(t, { omit: [{ ...SAT, batch: 2 }] })).toThrow("no measurement 1 0.5 1 in batch 2 in the data (it was measured in batch 1)");
  });
});

describe("pull request 298, checks of the last touch", () => {
  it("1: a named batch resolves a near-tie: H or −H on the whole file, then the nearest within the batch", () => {
    const rows = [{ h: 1, k: 0, l: 0.3333, batch: 1 }, { h: 1, k: 0, l: 0.3339, batch: 2 }];
    expect(matchFile(rows, 1, 0, 0.3336, 1)).toEqual({ hkl: [1, 0, 0.3333], mate: false });
    expect(matchFile(rows, 1, 0, 0.3336, 2)).toEqual({ hkl: [1, 0, 0.3339], mate: false });
    // No batch named: the tie is refused, naming both.
    expect(() => matchFile(rows, 1, 0, 0.3336)).toThrow("1 0 0.3336 is as near to 1 0 0.3333 as to 1 0 0.3339 in the file");
  });

  it("2: a refusal after the Friedel mate was taken says so, as a success does", () => {
    const noH = set(DATA.reflections.filter((r) => !(r.h === 1 && r.k === 0.5 && r.l === 1)).map((r) => ({ ...r, batch: 1 })));
    const t = liveStateOf(withModel(singleCrystalPage(structure, noH)), { busy: false });
    expect(() => omitPlan(t, { omit: [{ ...SAT, batch: 2 }] })).toThrow("no measurement -1 -0.5 -1 in batch 2 in the data (it was measured in batch 1) (1 0.5 1 is not in the file: its Friedel mate -1 -0.5 -1 is taken)");
    expect(() => omitPlan(t, { restore: [SAT] })).toThrow("(1 0.5 1 is not in the file: its Friedel mate -1 -0.5 -1 is taken)");
  });
});
