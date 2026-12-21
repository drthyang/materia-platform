/**
 * FullProf .int files on the page: a file that lists F, and satellites through
 * an export and back. Every number is invented.
 */
import { describe, expect, it } from "vitest";
import { loadReflectionDataset, readNote } from "@/app/loadData";
import { intFiles } from "@/app/intExport";
import { buildSingleCrystalRefinementProblem } from "@/core/workflow/singleCrystalRefinement";
import { refine } from "@/core/refinement/engine";
import { fullprofBundle, gsas2Bundle } from "@/core/export/bundle";
import { writeFullProfInt } from "@/core/export/fullprofInt";
import { parseFullProfInt } from "@/parsers/fullprofInt";
import { parseFcf } from "@/parsers/shelxHkl";
import { parse_single_crystal_data, write_single_crystal_data } from "@/mcp/tools";
import { parseSymmetryOperation } from "@/core/crystal/symmetry";
import type { SingleCrystalDataset, SingleCrystalReflection } from "@/core/diffraction/types";
import type { StructureModel } from "@/core/crystal/types";
import type { ParameterBinding, RefinementParameter } from "@/core/refinement/types";

const structure: StructureModel = {
  id: "s", name: "s", cell: { a: 5, b: 6, c: 7, alpha: 90, beta: 90, gamma: 90 },
  spaceGroup: { hermannMauguin: "P 1", operations: [parseSymmetryOperation("x,y,z")] },
  sites: [
    { label: "Mn1", element: "Mn", position: [0, 0, 0], occupancy: 1, adp: { kind: "isotropic", bIso: 0.6 } },
    { label: "O1", element: "O", position: [0.21, 0.33, 0.42], occupancy: 1, adp: { kind: "isotropic", bIso: 0.9 } },
  ],
};
const int = (third: string, rows: readonly string[], format = "(3i4,2f10.3,i4)", k: readonly string[] = []): string => ["Invented", format, third, ...k, ...rows, ""].join("\n");
const row = (h: number, k: number, l: number, g: number, s: number, cod = 1): string => [h, k, l].map((x) => String(x).padStart(4)).join("") + g.toFixed(3).padStart(10) + s.toFixed(3).padStart(10) + String(cod).padStart(4);
const rowK = (h: number, k: number, l: number, nv: number, g: number, s: number, cod = 1): string => [h, k, l, nv].map((x) => String(x).padStart(4)).join("") + g.toFixed(3).padStart(10) + s.toFixed(3).padStart(10) + String(cod).padStart(4);
const load = (text: string, role: "nuclear" | "magnetic" = "nuclear") => loadReflectionDataset(text, structure, "d", "x.int", { role });
const hkl = (rs: readonly SingleCrystalReflection[]): number[][] => rs.map((r) => [r.h, r.k, r.l]);
const data = (reflections: readonly SingleCrystalReflection[]): SingleCrystalDataset => ({ id: "d", name: "d", radiation: { kind: "neutron", wavelength: 1.5 }, reflections });

describe("a .int file that lists F", () => {
  const F = int("1.5000 1 0", [row(1, 0, 0, 10, 0.5), row(0, 1, 0, 0.2, 0.5), row(0, 0, 1, -3, 1), row(1, 1, 0, 0, 0.5), row(1, 1, 1, 4, 0)]);

  it("is read as F², σ(F²) = 2|F|σ(F), and 2σ(F)² where |F| is below σ(F)", () => {
    const r = load(F).dataset.reflections;
    expect(r.map((x) => x.iObs)).toEqual([100, 0.2 ** 2, 9, 0, 16]);
    expect(r.map((x) => x.sigma)).toEqual([10, 0.5, 6, 0.5, undefined]);
    // Every reader of the format: the companion magnetic file and the MCP tool.
    expect(load(F, "magnetic").dataset.reflections).toEqual(r);
    expect(parse_single_crystal_data({ text: F }).dataset.reflections).toEqual(r);
  });

  it("says so, with the negative F it squared", () => {
    const said = "the file lists F, not F²: read as F² with σ(F²) = 2|F|σ(F), at least 2σ(F)²; 1 negative F squared like the others";
    expect(load(F).remarks).toEqual([said]);
    expect(readNote(load(F), "a.int")).toBe(`Read “a.int”: ${said}.`);
    expect(parse_single_crystal_data({ text: F }).note).toBe(`FullProf .int: ${said}.`);
    expect(load(int("1.5000 0 0", [row(1, 0, 0, 10, 0.5)])).remarks).toBeUndefined();
    expect(readNote({}, "a.int")).toBeNull();
  });

  it("gives the fit F² gives, within the esds", () => {
    // F² of a displaced atom with a larger B, with invented errors on F.
    const truth: StructureModel = { ...structure, sites: structure.sites.map((s) => (s.label === "O1" ? { ...s, position: [0.23, 0.33, 0.42], adp: { kind: "isotropic", bIso: 1.4 } } : s)) };
    const params: RefinementParameter[] = [
      { id: "scale", label: "k", kind: "scale", value: 1, initialValue: 1, fixed: false, min: 0 },
      { id: "x", label: "x", kind: "atomX", value: 0.21, initialValue: 0.21, fixed: false },
      { id: "B", label: "B", kind: "bIso", value: 0.9, initialValue: 0.9, fixed: false },
    ];
    const bindings: ParameterBinding[] = [{ parameterId: "scale", kind: "scale", targetId: "d" }, { parameterId: "x", kind: "atomX", targetId: "s", targetKey: "O1" }, { parameterId: "B", kind: "bIso", targetId: "s", targetKey: "O1" }];
    const index: SingleCrystalReflection[] = [];
    for (let h = 0; h <= 3; h++) for (let k = -3; k <= 3; k++) for (let l = -3; l <= 3; l++) if (h > 0 || k > 0 || (k === 0 && l > 0)) index.push({ h, k, l, iObs: 1, sigma: 1 });
    const calc = buildSingleCrystalRefinementProblem(truth, data(index), params, bindings).calculate({ scale: 1, x: 0.23, B: 1.4 });
    let seed = 7;
    const noise = (): number => { let t = 0; for (let i = 0; i < 12; i++) t += (seed = (seed * 16807) % 2147483647) / 2147483647; return t - 6; };
    const f = index.map((r, i) => ({ ...r, f: Math.sqrt(Math.max(calc[i]!, 0)) + 0.02 * noise() }));
    const asF = load(int("1.5000 1 0", f.map((r) => row(r.h, r.k, r.l, r.f * 100, 2)))).dataset;
    const asF2 = load(int("1.5000 0 0", f.map((r) => row(r.h, r.k, r.l, (r.f * 100) ** 2, 2 * Math.max(Math.abs(r.f) * 100, 2) * 2)), "(3i4,2f10.3,i4)")).dataset;
    const fit = (d: SingleCrystalDataset) => refine(buildSingleCrystalRefinementProblem(structure, d, params.map((p) => (p.id === "scale" ? { ...p, value: 1e4, initialValue: 1e4 } : p)), bindings), { maxIterations: 40 });
    const [a, b] = [fit(asF), fit(asF2)];
    for (const [id, value] of [["x", 0.23], ["B", 1.4]] as const) {
      expect(Math.abs(a.parameters[id]! - b.parameters[id]!)).toBeLessThan(0.05 * b.esd[id]!);
      expect(Math.abs(a.parameters[id]! - value)).toBeLessThan(4 * a.esd[id]!);
    }
    // F taken for F², as before, does not.
    const wrong = fit(data(f.map((r) => ({ h: r.h, k: r.k, l: r.l, iObs: r.f * 100, sigma: 2 }))));
    expect(Math.abs(wrong.parameters.B! - 1.4)).toBeGreaterThan(20 * a.esd.B!);
  });

  it("other codes on line 3 are refused by name; twinned data whose rows do not overlap are read", () => {
    const one = [row(1, 0, 0, 10, 0.5)];
    expect(() => load(int("1.5000 2 0", one))).toThrow(/line 3 gives Itypdata = 2.*0 \(F²\).*1 \(F\)/);
    expect(() => load(int("1.5000 0.5 0", one))).toThrow(/Itypdata = 0\.5/);
    expect(() => load(int("1.5000 0 2", one))).toThrow(/Ipow = 2.*powder/);
    expect(() => load(int("1.5000 0 7", one))).toThrow(/Ipow = 7/);
    expect(() => load(int("1.5000 0 1", [row(2, 0, 0, -1, 0, 2), row(0, 2, 0, 3221, 12.1)]))).toThrow(/line 4.*2 0 0.*overlap/);
    expect(load(int("1.5000 0 1", one)).kept).toBe(1);
    // A single crystal's negative intensity is a measurement.
    expect(load(int("1.5000 0 0", [row(2, 0, 0, -1, 2)])).dataset.reflections[0]!.iObs).toBe(-1);
  });

  it("an .fcf loop of F has the same rule for a weak F", () => {
    const r = parseFcf(["loop_", "_refln_index_h", "_refln_index_k", "_refln_index_l", "_refln_F_meas", "_refln_F_sigma", "1 0 0 10 0.5", "0 1 0 0 0.5", ""].join("\n")).reflections;
    expect(r.map((x) => [x.intensity, x.sigma])).toEqual([[100, 10], [0, 0.5]]);
  });
});

describe("satellites in an exported .int", () => {
  const mixed: SingleCrystalReflection[] = [
    { h: 1, k: 0, l: 0.5, iObs: 12.5, sigma: 0.25 }, { h: 1, k: 0, l: 1, iObs: 300.25, sigma: 2 }, { h: -2, k: 1.217, l: 0.54, iObs: 0.034, sigma: 0.002 },
    { h: 2, k: 0.783, l: 1.46, iObs: 7, sigma: 0.5 }, { h: 0, k: 0, l: -1.5, iObs: 8, sigma: 0.5 }, { h: 1 / 3, k: 1 / 3, l: 0, iObs: 5, sigma: 1 },
  ];
  const files = (nuclear: readonly SingleCrystalReflection[], magnetic: readonly SingleCrystalReflection[] | null = null, k: readonly [string, string, string] = ["1/2", "0", "0"]) =>
    intFiles({ name: "s", title: "s", wavelength: 1.5, nuclear: data(nuclear), magnetic: magnetic ? data(magnetic) : null, k });

  it("(1, 0, ½) comes back as itself, with every other k, −k, k = 0, σ and code", () => {
    const { files: [file] } = files(mixed.map((r, i) => ({ ...r, code: i + 1 })));
    const parsed = parseFullProfInt(file!.text, { strict: true });
    expect(parsed.kVectors).toEqual([[0, 0, 0.5], [0, 0, 0], [0, 0.217, -0.46], [0, -0.217, 0.46], [0.3333333333, 0.3333333333, 0]]);
    expect(parsed.reflections[0]).toMatchObject({ h: 1, k: 0, l: 0, kIndex: 1 });
    const back = load(file!.text);
    expect(back.dataset.reflections).toEqual(mixed.map((r, i) => ({ ...r, h: Number(r.h.toFixed(10)), k: Number(r.k.toFixed(10)), code: i + 1 })));
    expect(back.remarks).toEqual(["5 satellites placed at H + k, k = (0, 0, 0.5), (0, 0.217, -0.46), (0, -0.217, 0.46), (0.3333333333, 0.3333333333, 0)"]);
    // Written again, the same file.
    expect(intFiles({ name: "s", title: "s", wavelength: 1.5, nuclear: back.dataset, magnetic: null, k: ["0", "0", "0"] }).files[0]!.text).toBe(file!.text);
    expect(write_single_crystal_data({ dataset: data(mixed) }).text).toContain("(4i4,2f8.2,i4)");
  });

  it("the pair: _mag is written at the panel's k, and read back as the fundamentals", () => {
    const nuc = [{ h: 1, k: 0, l: 0, iObs: 10, sigma: 1 }];
    const mag = [{ h: 0, k: 0, l: 0, iObs: 3, sigma: 0.5 }, { h: -1, k: 2, l: 0, iObs: 4, sigma: 0.5 }];
    const { files: [n, m], notes } = files(nuc, mag, ["1/4", "0", "-1/4"]);
    expect([n!.name, m!.name]).toEqual(["s_nuc.int", "s_mag.int"]);
    expect(n!.text).toBe(writeFullProfInt(nuc, { title: "s", wavelength: 1.5 }));
    expect(parseFullProfInt(m!.text, { strict: true }).kVectors).toEqual([[0.25, 0, -0.25]]);
    expect(notes).toEqual(["s_mag.int: its reflections are written as satellites at k = (0.25, 0, -0.25), the k in the magnetic panel."]);
    expect(load(m!.text, "magnetic").dataset.reflections).toEqual(mag.map((r) => ({ ...r, code: 1 })));
    expect(hkl(load(m!.text).dataset.reflections)).toEqual([[0.25, 0, -0.25], [-0.75, 2, -0.25]]);
    expect(() => files(nuc, mag, ["1/x", "0", "0"])).toThrow(/k in the magnetic panel/);
  });

  it("a magnetic file at k and −k is read about one k; one with two different k is refused", () => {
    const text = (k2: string): string => int("1.5000 0 0", [rowK(1, 0, 0, 1, 5, 1), rowK(1, 2, 0, 2, 6, 1)], "(4i4,2f10.3,i4)", ["2", "1 0.217 0 0", `2 ${k2}`]);
    const both = load(text("-0.217 0 0"), "magnetic");
    // (1, 2, 0) − k is the Friedel opposite of (−1, −2, 0) + k.
    expect(hkl(both.dataset.reflections)).toEqual([[1, 0, 0], [-1, -2, 0]]);
    expect(both.remarks).toEqual(["satellites of k = (0.217, 0, 0), as the file gives it; 1 at −k listed as the Friedel opposite at +k"]);
    expect(hkl(load(text("0.783 0 0"), "magnetic").dataset.reflections)).toEqual([[1, 0, 0], [-2, -2, 0]]);
    expect(() => load(text("0 0.5 0"), "magnetic")).toThrow(/more than one propagation vector.*\(0\.217, 0, 0\).*\(0, 0\.5, 0\)/);
  });

  it("nothing is rounded: what cannot be written is refused", () => {
    const at = (l: number): SingleCrystalReflection => ({ h: 1, k: 0, l, iObs: 1, sigma: 1 });
    expect(() => writeFullProfInt([at(0.5)], { wavelength: 1, format: "(3i4,2f8.2,i4)" })).toThrow(/1 0 0\.5.*no column/);
    expect(() => writeFullProfInt([at(0.5)], { wavelength: 1, kVectors: [[0, 0, 0.5]] })).toThrow(/whole numbers; 1 0 0\.5 is not/);
    expect(() => writeFullProfInt([{ ...at(1), kIndex: 1 }], { wavelength: 1 })).toThrow(/propagation vector/);
    expect(() => writeFullProfInt([{ ...at(1), kIndex: 3 }], { wavelength: 1, kVectors: [[0, 0, 0.5]] })).toThrow(/number 3/);
    expect(() => writeFullProfInt([at(1)], { wavelength: 1, kVectors: [[0, 0, 0.5], [0, 0.5, 0]] })).toThrow(/which of the 2/);
    expect(() => writeFullProfInt(Array.from({ length: 25 }, (_, i) => at(0.1 + i / 100)), { wavelength: 1 })).toThrow(/25 propagation vectors.*24/);
    // The bundles hold the nuclear structure, with no propagation vector.
    expect(() => fullprofBundle(structure, data([at(0.5)]))).toThrow(/satellite/);
    expect(() => gsas2Bundle(structure, data([at(0.5)]))).toThrow(/satellite/);
  });

  it("whole indices are written as they were, byte for byte", () => {
    const rs = [{ h: 1, k: 0, l: -2, iObs: 100.256, sigma: 2.5 }, { h: 0, k: 3, l: 1, iObs: -1.5, sigma: 0.7, code: 2 }];
    expect(files(rs).files).toEqual([{ name: "s.int", text: "s\n(3i4,2f8.2,i4)\n1.5000 0 0\n   1   0  -2  100.26    2.50   1\n   0   3   1   -1.50    0.70   2\n" }]);
  });
});
