/**
 * A SHELX .hkl file measured in batches, from its text to the scale of each
 * batch. SHELXL's rule (its help on HKLF and BASF): "If BN is greater than one,
 * Fc^2 is multiplied by the (BN-1)'th coefficient specified by means of BASF
 * instructions. If BN is zero or absent, it is reset to one."
 *
 * The reader dropped the number of batch 1. In a file of batches 1 and 2 only
 * the second had one, was taken for the reference, and the page had no row for
 * its scale: two runs on different scales were fitted with one.
 *
 * Invented P1 crystal; the Fo² are worked out here, with no code of the engine
 * (Mn b −3.73 fm, O 5.803 fm).
 */
import { describe, expect, it } from "vitest";
import type { StructureModel } from "@/core/crystal/types";
import { batchesMergedNote, type SingleCrystalDataset } from "@/core/diffraction/types";
import { parseSymmetryOperation } from "@/core/crystal/symmetry";
import { mulberry32 } from "@/core/refinement/multiStart";
import { parseShelxHkl } from "@/parsers/shelxHkl";
import { ComputeClient } from "@/workers/computeClient";
import { loadReflectionDataset } from "@/app/loadData";
import { magneticSupercellOf, pageView, singleCrystalFit, singleCrystalPage, withFit, withMerged, withOmitted, workspaceOf, type SingleCrystalPageModel } from "@/app/singleCrystalPage";
import { parse_single_crystal_data, write_single_crystal_data } from "@/mcp/tools";
import { magneticComparison } from "@/core/workflow/magnetic";
import { executor, fakeHost, singleCrystalPort } from "@/testSupport/agentHeadless";

const CELL = [5, 6.3, 7.1] as const;
const LAMBDA = 1.1;
const structure: StructureModel = {
  id: "s", name: "s", cell: { a: CELL[0], b: CELL[1], c: CELL[2], alpha: 90, beta: 90, gamma: 90 },
  spaceGroup: { hermannMauguin: "P 1", operations: [parseSymmetryOperation("x,y,z")] },
  sites: [
    { label: "Mn1", element: "Mn", position: [0, 0, 0], occupancy: 1, adp: { kind: "isotropic", bIso: 0.4 } },
    { label: "O1", element: "O", position: [0.31, 0.22, 0.4], occupancy: 1, adp: { kind: "isotropic", bIso: 0.7 } },
  ],
};
/** |F|² by hand. */
function f2(h: number, k: number, l: number): number {
  const s2 = ((h / CELL[0]) ** 2 + (k / CELL[1]) ** 2 + (l / CELL[2]) ** 2) / 4;
  const phase = 2 * Math.PI * (0.31 * h + 0.22 * k + 0.4 * l);
  const [mn, o] = [-3.73 * Math.exp(-0.4 * s2), 5.803 * Math.exp(-0.7 * s2)];
  return (mn + o * Math.cos(phase)) ** 2 + (o * Math.sin(phase)) ** 2;
}
const HKL = (() => {
  const out: [number, number, number][] = [];
  for (let h = -3; h < 4; h++) for (let k = -4; k < 5; k++) for (let l = -4; l < 5; l++) if ((h || k || l) && Math.hypot(h / CELL[0], k / CELL[1], l / CELL[2]) < 0.72) out.push([h, k, l]);
  return out;
})();
const SCALE = 30;
/** An HKLF 4 file, FORMAT(3I4,2F8.2,I4): the reflections in turn in these batches, each at its scale; `written`: what the batch column holds. */
function hkl(batches: readonly { readonly n: number; readonly k: number; readonly written?: string }[], seed?: number): string {
  const random = mulberry32(seed ?? 1);
  const noise = (): number => (seed === undefined ? 0 : Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random()));
  const rows = HKL.map(([h, k, l], i) => {
    const b = batches[i % batches.length]!;
    const fo = SCALE * b.k * f2(h, k, l);
    const sigma = 0.02 * fo + 3;
    return `${[h, k, l].map((x) => String(x).padStart(4)).join("")}${(fo + sigma * noise()).toFixed(2).padStart(8)}${sigma.toFixed(2).padStart(8)}${b.written ?? String(b.n).padStart(4)}`;
  });
  return [...rows, "   0   0   0    0.00    0.00   0", ""].join("\n");
}
const load = (text: string): SingleCrystalDataset => loadReflectionDataset(text, structure, "d", "run.hkl").dataset;
const atWavelength = (d: SingleCrystalDataset): SingleCrystalDataset => ({ ...d, radiation: { kind: "neutron", wavelength: LAMBDA } });
const batchRows = (m: SingleCrystalPageModel): (readonly [string, number, boolean])[] => m.params.filter((p) => p.kind === "batchScale").map((p) => [p.id, p.value, p.fixed] as const);
const BLANK = "    ";
/** The page with the overall scale and the batches' free. */
const scalesFree = (d: SingleCrystalDataset): SingleCrystalPageModel => { const m = singleCrystalPage(structure, d); return { ...m, params: m.params.map((p) => ({ ...p, fixed: !(p.kind === "scale" || p.kind === "batchScale") })) }; };
const client = new ComputeClient();

describe("the batch number, from the file to the row", () => {
  it("batches 1 and 2: every reflection keeps its number, and the page has the second's scale, held at 1 until it is freed", () => {
    const d = load(hkl([{ n: 1, k: 1 }, { n: 2, k: 1.4 }]));
    expect(d.reflections.slice(0, 4).map((r) => r.batch)).toEqual([1, 2, 1, 2]);
    expect(batchRows(singleCrystalPage(structure, d))).toEqual([["bscale_2", 1, true]]);
  });

  it("a blank or a 0 is batch 1, as SHELXL resets it", () => {
    for (const written of [BLANK, "   0", "   1", ""]) {
      const d = load(hkl([{ n: 1, k: 1, written }, { n: 2, k: 1.4 }]));
      expect(d.reflections.slice(0, 4).map((r) => r.batch), JSON.stringify(written)).toEqual([1, 2, 1, 2]);
    }
    const mixed = load(hkl([{ n: 1, k: 1, written: BLANK }, { n: 1, k: 1 }, { n: 1, k: 1, written: "   0" }, { n: 2, k: 1.4 }]));
    expect(mixed.reflections.slice(0, 4).map((r) => r.batch)).toEqual([1, 1, 1, 2]);
    expect(batchRows(singleCrystalPage(structure, mixed)).map(([id]) => id)).toEqual(["bscale_2"]);
  });

  it("batches 2 and 3 with no 1: the first there is the reference, one row", () => {
    const m = singleCrystalPage(structure, load(hkl([{ n: 2, k: 1 }, { n: 3, k: 0.8 }])));
    expect(batchRows(m)).toEqual([["bscale_3", 1, true]]);
  });

  it("one batch only, whatever its number: no row", () => {
    for (const n of [1, 3]) expect(batchRows(singleCrystalPage(structure, load(hkl([{ n, k: 1 }]))))).toEqual([]);
  });

  it("a file without batches is read as before: no reflection has a number", () => {
    for (const written of [BLANK, "   1", "   0", ""]) for (const r of parseShelxHkl(hkl([{ n: 1, k: 1, written }])).reflections) expect(r).not.toHaveProperty("batch");
  });

  it("free-format rows too", () => {
    const d = load("1 0 0 100.0 2.0 1\n0 1 0 90.0 2.0 2\n0 0 1 80.0 2.0\n");
    expect(d.reflections.map((r) => r.batch)).toEqual([1, 2, 1]);
  });

  it("HKLF 5, where the column is the twin component, is still refused, not read as batches", () => {
    expect(() => load(hkl([{ n: 1, k: 1 }, { n: 2, k: 1, written: "  -2" }]))).toThrow(/HKLF 5/);
    expect(() => loadReflectionDataset(hkl([{ n: 1, k: 1 }, { n: 2, k: 1 }]), structure, "d", "run.hkl", { wavelength: 0.7, hklf: 5 })).toThrow(/HKLF 5/);
  });

  it("a negative number is refused with both of its meanings: a twin component (HKLF 5), a reflection set aside for R_free (HKLF 4)", () => {
    const text = hkl([{ n: 1, k: 1 }, { n: 2, k: 1, written: "  -2" }]);
    const [h, k, l] = HKL[1]!;
    expect(() => load(text)).toThrow(`The number after σ is negative in this file (${h} ${k} ${l} has -2)`);
    expect(() => load(text)).toThrow(/HKLF 5 .*twin component.*HKLF 4 .*R_free.*take the minus signs out/);
  });

  it("a record of h k l all zero ends the file, however short: nothing after it is read", () => {
    const [head, tail] = [hkl([{ n: 1, k: 1 }]).split("\n").slice(0, 5), hkl([{ n: 1, k: 1 }]).split("\n").slice(5, 9)];
    for (const end of ["   0   0   0", "   0   0   0    0.00", "   0   0   0    0.00    0.00   0", "0 0 0", "0 0 0 0. 0."]) {
      const parsed = parseShelxHkl([...head, end, ...tail].join("\n"));
      expect(parsed.reflections.length, JSON.stringify(end)).toBe(5);
      expect(parsed.skipped, JSON.stringify(end)).toBe(0);
    }
    // One with an intensity is the forward beam, or a satellite at k: it ends nothing.
    expect(parseShelxHkl([...head, "   0   0   0  100.00    2.00", ...tail].join("\n")).reflections).toHaveLength(10);
  });

  it("the MCP reader gives the same numbers", () => {
    const { dataset } = parse_single_crystal_data({ text: hkl([{ n: 1, k: 1 }, { n: 2, k: 1.4 }]), name: "run.hkl", wavelength: LAMBDA } as Parameters<typeof parse_single_crystal_data>[0]);
    expect(dataset.reflections.slice(0, 4).map((r) => r.batch)).toEqual([1, 2, 1, 2]);
  });

  it("a measurement of batch 1 can be omitted by its number", () => {
    const m = singleCrystalPage(structure, load(hkl([{ n: 1, k: 1 }, { n: 2, k: 1.4 }])));
    const [h, k, l] = HKL[0]!;
    expect(pageView(withOmitted(m, [{ h, k, l, batch: 1, reason: "test" }])).omittedCount).toBe(1);
    expect(pageView(withOmitted(m, [{ h, k, l, batch: 2, reason: "test" }])).omittedCount).toBe(0);
  });
});

describe("the scale of a batch", () => {
  it("multiplies Fc² of its reflections and no other, as SHELXL's BASF", () => {
    const m = scalesFree(atWavelength(load(hkl([{ n: 1, k: 1 }, { n: 2, k: 1.4 }, { n: 3, k: 0.7 }]))));
    const at: Record<string, number> = { scale: SCALE, bscale_2: 1.4, bscale_3: 0.7, extinction: 0 };
    const rows = pageView({ ...m, params: m.params.map((p) => ({ ...p, value: at[p.id] ?? p.value })) }).obsCalc;
    HKL.forEach(([h, k, l], i) => { const want = SCALE * [1, 1.4, 0.7][i % 3]! * f2(h, k, l); expect(Math.abs(rows[i]!.iCalc - want)).toBeLessThan(1e-9 * 30 * 90); });
  });

  it("is recovered with its error bar from noisy data; one scale for both runs is not the crystal's", async () => {
    const pulls: number[] = [];
    for (let seed = 1; seed <= 30; seed++) {
      const m = scalesFree(atWavelength(load(hkl([{ n: 1, k: 1 }, { n: 2, k: 1.4 }], seed))));
      const { result, params } = await singleCrystalFit(client, m);
      const value = (id: string): number => params.find((p) => p.id === id)!.value;
      pulls.push((value("bscale_2") - 1.4) / result.esd.bscale_2!, (value("scale") - SCALE) / result.esd.scale!);
      expect(value("bscale_2")).toBeCloseTo(1.4, 1);
      if (seed > 1) continue;
      // As it was: one scale, between the two, and nothing else to take the difference.
      const one = await singleCrystalFit(client, { ...m, params: m.params.map((p) => (p.id === "bscale_2" ? { ...p, fixed: true } : p)) });
      expect(one.params.find((p) => p.id === "scale")!.value).toBeGreaterThan(1.1 * SCALE);
      expect(one.result.agreement.goodnessOfFit!).toBeGreaterThan(5 * result.agreement.goodnessOfFit!);
      expect(withFit(m, one).result).toBe(one.result);
    }
    const rms = Math.sqrt(pulls.reduce((t, p) => t + p * p, 0) / pulls.length);
    expect(rms).toBeGreaterThan(0.75);
    expect(rms).toBeLessThan(1.3);
  }, 60_000);
});

describe("what a batch scale does not survive: recorded for the owner, not chosen here", () => {
  it("merging the equivalents averages the batches before their scale is known, and the rows go", () => {
    // Every reflection measured in both batches.
    const text = [hkl([{ n: 1, k: 1 }]).split("\n").slice(0, -2), hkl([{ n: 2, k: 1.4 }]).split("\n")].flat().join("\n");
    const m = singleCrystalPage(structure, load(text));
    expect(batchRows(m)).toHaveLength(1);
    const merged = withMerged(m, true);
    expect(batchRows(merged)).toEqual([]);
    expect(pageView(merged).fittedSet.reflections).toHaveLength(HKL.length);
  });

  it("a project saved from a file read without the number of batch 1 opens as saved: no row, no value changed", () => {
    const m = singleCrystalPage(structure, load(hkl([{ n: 1, k: 1 }, { n: 2, k: 1.4 }])));
    const old: SingleCrystalDataset = { ...m.dataset, reflections: m.dataset.reflections.map(({ batch, ...r }) => (batch === 1 ? r : { ...r, batch: batch! })) };
    const saved = singleCrystalPage(structure, old);
    const back = singleCrystalPage(structure, old, { restore: JSON.parse(JSON.stringify(workspaceOf(saved, { modulated: { kText: ["0", "0", "0"], ionState: {}, moment: 1, seed: 1, restarts: 1 } }))) as ReturnType<typeof workspaceOf> });
    expect(batchRows(back)).toEqual([]);
    expect(back.params).toEqual(saved.params);
  });
});

describe("what is said when batches are lost", () => {
  /** Every reflection in both batches, the second 1.4 times the first. */
  const both = (): SingleCrystalDataset => load([hkl([{ n: 1, k: 1 }]).split("\n").slice(0, -2), hkl([{ n: 2, k: 1.4 }]).split("\n")].flat().join("\n"));
  const LOST = "The file has batches 1 and 2. Merging averages them as measured, before the scale of one against the other is known, and takes their scales out of the fit";

  it("merging: on the Agent's card and in its result; the mean is neither batch's", async () => {
    const { port } = singleCrystalPort(structure, both());
    const seen: string[] = [];
    const { ex } = executor(fakeHost(port).host, (entry) => { seen.push(entry.preview ?? ""); return true; });
    const out = JSON.parse((await ex.run("merge_equivalents", { on: true })).text) as { note: string };
    expect(seen.join("\n")).toContain(LOST);
    expect(out.note).toContain(LOST);
    const row = port.state().rows[0]!;
    // Between 1 and 1.4, by the σ of the two.
    expect(row.foSq / (SCALE * f2(row.h, row.k, row.l))).toBeGreaterThan(1.05);
    expect(row.foSq / (SCALE * f2(row.h, row.k, row.l))).toBeLessThan(1.35);
    // One batch: nothing to say.
    expect(batchesMergedNote(load(hkl([{ n: 1, k: 1 }])))).toBeNull();
  });

  it("the Agent reads one scale while every batch's is held at 1, and each batch's own once it is not", async () => {
    const { port } = singleCrystalPort(structure, atWavelength(load(hkl([{ n: 1, k: 1 }, { n: 2, k: 1.4 }, { n: 3, k: 0.7 }], 1))));
    const { ex } = executor(fakeHost(port).host, "auto");
    const read = async (tool: string): Promise<string> => (await ex.run(tool, {})).text;
    expect(await read("reflection_statistics")).toContain("3 (runs or orientations), one scale for all");
    port.setFixed([{ id: "scale", fixed: false }, { id: "bscale_2", fixed: false }]);
    await port.refine();
    const text = await read("reflection_statistics");
    expect(text).not.toContain("one scale for all");
    expect(text).toMatch(/3 \(runs or orientations\), each on its own scale against batch 1: batch 2 × 1\.\d+ \(refined\), batch 3 × 1 \(held\)/);
    const assessed = await read("assess_refinement");
    expect(assessed).not.toContain("One scale serves every batch");
    expect(assessed).toContain("The batch scales are in Fc², so K should be near 1 for a batch whose scale is refined");
  });

  it("the MCP writer of a FullProf .int says the batch numbers are not in it", () => {
    expect(write_single_crystal_data({ dataset: both() }).note).toBe("A FullProf .int file has no batch numbers: batches 1 and 2 are written as measured, with nothing to tell them apart or to scale one against the other.");
    expect(write_single_crystal_data({ dataset: load(hkl([{ n: 1, k: 1 }])) })).not.toHaveProperty("note");
  });
});

describe("the supercell panel", () => {
  it("has the scale of batch 2 from a file of batches 1 and 2, read from its text", () => {
    const nuclear = atWavelength(load(hkl([{ n: 1, k: 1 }, { n: 2, k: 1.4 }])));
    const page = singleCrystalPage(structure, nuclear);
    const m: SingleCrystalPageModel = { ...page, params: page.params.map((p) => ({ ...p, fixed: true, value: p.id === "scale" ? SCALE : p.id === "bscale_2" ? 1.4 : p.value })) };
    const fit = magneticSupercellOf(m, { ...nuclear, reflections: [] }, { k: [0, 0, 0.5], ions: [{ site: "Mn1", direction: [0, 0, 1] }], moment: 1 });
    expect(fit.parameters.filter((p) => p.kind === "batchScale").map((p) => [p.id, p.value])).toEqual([["bscale_2", 1.4]]);
    expect(fit.dataset.reflections.slice(0, 4).map((r) => r.batch)).toEqual([1, 2, 1, 2]);
    // Its nuclear intensities are the file's, batch by batch.
    const zero = fit.parameters.map((p) => (/moment/i.test(p.kind) ? { ...p, value: 0 } : p));
    const rows = magneticComparison(fit.expansion.structure, fit.magnetic, fit.dataset, zero, fit.bindings);
    HKL.forEach(([h, k, l], i) => { const want = SCALE * [1, 1.4][i % 2]! * f2(h, k, l); expect(Math.abs(rows[i]!.iNuclear - want)).toBeLessThan(1e-6 * SCALE * 90); });
  });
});
