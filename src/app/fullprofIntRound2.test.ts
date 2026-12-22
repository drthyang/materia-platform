/**
 * The FullProf `.int` reader and writers, review round 2: line 3 told by its
 * numbers, empty fields and numbers Fortran does not read, satellites placed
 * over MCP and merged about one k, the file's k list written back, the rows of
 * an old project of several k, σ to four significant figures, and the rest.
 * Written files are read back by the small fixed-column reader below, not by
 * MATERIA's. Invented reflections.
 */
import { describe, expect, it } from "vitest";
import type { StructureModel } from "@/core/crystal/types";
import type { SingleCrystalDataset, SingleCrystalReflection } from "@/core/diffraction/types";
import { parseSymmetryOperation } from "@/core/crystal/symmetry";
import { writeFullProfInt } from "@/core/export/fullprofInt";
import { singleCrystalInt } from "@/core/export/data";
import { fullprofBundle, gsas2Bundle } from "@/core/export/bundle";
import { parseFullProfInt } from "@/parsers/fullprofInt";
import { merge_magnetic_supercell, parse_single_crystal_data, write_single_crystal_data } from "@/mcp/tools";
import { loadReflectionDataset } from "@/app/loadData";
import { intFiles } from "@/app/intExport";
import { reopenedWorkspace } from "@/app/pdfModeBasis";
import { singleCrystalPage, workspaceOf } from "@/app/singleCrystalPage";
import { NEW_MODULATED } from "@/app/projectIo";
import type { SingleCrystalWorkspace } from "@/core/project/types";

const structure = {
  id: "s", name: "s", cell: { a: 5, b: 6, c: 7, alpha: 90, beta: 90, gamma: 90 },
  spaceGroup: { hermannMauguin: "P 1", operations: [parseSymmetryOperation("x,y,z")] },
  sites: [{ label: "Mn1", element: "Mn", position: [0, 0, 0], occupancy: 1, adp: { kind: "isotropic", bIso: 0.6 } }],
} as unknown as StructureModel;
const pad = (x: number | string, w: number): string => String(x).padStart(w);
const ints = (w: number, ...xs: number[]): string => xs.map((x) => pad(x, w)).join("");
const set = (reflections: readonly SingleCrystalReflection[], extra: Partial<SingleCrystalDataset> = {}): SingleCrystalDataset => ({ id: "d", name: "d", radiation: { kind: "neutron", wavelength: 1.5 }, reflections, ...extra });
const kFile = (list: readonly string[], rows: readonly string[], third = "1.5000 0 0"): string => ["Invented", "(4i4,2f8.2,i4)", third, String(list.length), ...list, ...rows, ""].join("\n");
const kRow = (h: number, k: number, l: number, nv: number, g: string, s: string): string => ints(4, h, k, l, nv) + pad(g, 8) + pad(s, 8) + "   1";
const load = (text: string, role: "nuclear" | "magnetic" = "nuclear") => loadReflectionDataset(text, structure, "d", role === "magnetic" ? "x_mag.int" : "x.int", { role } as never);
const error = (f: () => unknown): string => { try { f(); return "no error"; } catch (e) { return (e as Error).message; } };

/** What a written file says, read by its columns: the k list by its own numbers, each row as H + k_nv at its real indices. */
function readBack(text: string): { readonly k: number[][]; readonly rows: { q: number[]; g: number; s: number }[] } {
  const lines = text.split("\n");
  const m = /^\((\d)i(\d+),2f(\d+)\.\d+,i(\d+)\)$/.exec(lines[1]!)!;
  const [n, wi, wf] = [Number(m[1]), Number(m[2]), Number(m[3])];
  let at = 3;
  const k: number[][] = [];
  if (n === 4) for (let i = 0, count = Number(lines[at++]); i < count; i++) k.push(lines[at++]!.trim().split(/\s+/).map(Number).slice(1));
  const rows = lines.slice(at).filter((l) => l !== "").map((line) => {
    const cut = (from: number, w: number): number => Number(line.slice(from, from + w));
    const hkl = [0, 1, 2].map((i) => cut(i * wi, wi));
    const kv = n === 4 ? k[cut(3 * wi, wi) - 1]! : [0, 0, 0];
    return { q: hkl.map((x, i) => x + kv[i]!), g: cut(n * wi, wf), s: cut(n * wi + wf, wf) };
  });
  return { k, rows };
}

describe("item 1: line 3 is told from a reflection by its numbers", () => {
  it("at every width of the index columns, with 0 to 6 blanks before it", () => {
    for (const w of [3, 4, 5, 6]) for (const variant of [false, true]) for (let blanks = 0; blanks <= 6; blanks++) for (const third of ["1.5460 1 0", "1.5460  1  0", "1.5460   1   0"]) {
      const format = `(${variant ? 4 : 3}i${w},2f8.2,i4)`;
      const row = (h: number): string => ints(w, h, 0, 0, ...(variant ? [1] : [])) + pad("10.00", 8) + pad("0.50", 8) + "   1";
      const text = ["Invented", format, " ".repeat(blanks) + third, ...(variant ? ["1", "1 0 0 0.5"] : []), row(1), row(2), ""].join("\n");
      const p = parseFullProfInt(text);
      expect([p.wavelength, p.itypdata, p.ipow, p.reflections.length], `${format} "${" ".repeat(blanks) + third}"`).toEqual([1.546, 1, 0, 2]);
      expect(p.reflections.map((r) => [r.h, r.k, r.l, r.iObs])).toEqual([[1, 0, 0, 100], [2, 0, 0, 100]]);
    }
  });

  it("a file without line 3 still begins with its first reflection", () => {
    const p = parseFullProfInt(["Invented", "(3i4,2f8.2,i4)", "   1   0   0   10.00    0.50   1", "   2   0   0   20.00    0.50   1", ""].join("\n"));
    expect([p.wavelength, p.itypdata, p.reflections.length]).toEqual([undefined, undefined, 2]);
  });
});

describe("item 2: a field left empty, or no Fortran number, is refused by name", () => {
  it("on line 3, in the count and in the list", () => {
    const nuclear = (third: string): string => ["Invented", "(3i4,2f8.2,i4)", third, "   1   0   0   10.00    0.50   1", ""].join("\n");
    expect(error(() => parseFullProfInt(nuclear("1.5,,1,0")))).toBe('FullProf .int: line 3: a field is left empty in "1.5,,1,0". Fortran reads it as the value the variable had before, which MATERIA does not guess: write every number.');
    expect(error(() => parseFullProfInt(nuclear("1.5 0x1 0")))).toBe('FullProf .int: line 3: "0x1" in "1.5 0x1 0" is not a number as Fortran reads one.');
    expect(error(() => parseFullProfInt(nuclear("1.5 0b1 0")))).toMatch(/"0b1" in "1\.5 0b1 0" is not a number as Fortran reads one/);
    expect(error(() => parseFullProfInt(kFile(["1 0,,0.5,0"], [kRow(1, 0, 0, 1, "10.00", "0.50")])))).toMatch(/^FullProf \.int: line 5: a field is left empty in "1 0,,0\.5,0"/);
    // Fortran reads three values and stops: what follows them is not read.
    expect(parseFullProfInt(nuclear("1.5 1 0 extra text")).itypdata).toBe(1);
    expect(parseFullProfInt(nuclear("1.5d0, 1, 0")).wavelength).toBe(1.5);
  });
});

describe("items 3 and 4: MCP places satellites, and merges them about one k", () => {
  const one = kFile(["1 0 0 0.5"], [kRow(1, 0, 1, 1, "12.50", "0.30"), kRow(2, 0, 0, 1, "40.00", "1.00")]);
  const nuclear = ["Invented", "(3i4,2f8.2,i4)", "1.5000 0 0", "   1   0   1  100.00    1.00   1", "   2   0   0  120.00    1.00   1", ""].join("\n");

  it("H = (1, 0, 1) with k = (0, 0, ½) comes back as (1, 0, 1.5), as on the page", () => {
    const mcp = parse_single_crystal_data({ text: one, name: "x.int" });
    expect(mcp.dataset.reflections.map((r) => [r.h, r.k, r.l])).toEqual([[1, 0, 1.5], [2, 0, 0.5]]);
    expect(mcp.dataset.reflections.map((r) => [r.h, r.k, r.l])).toEqual(load(one).dataset.reflections.map((r) => [r.h, r.k, r.l]));
    expect(mcp.note).toBe("FullProf .int: 2 satellites placed at H + k, k = (0, 0, 0.5).");
  });

  it("parse, merge and write: the supercell's whole indices, with no k number", () => {
    const [nuc, mag] = [parse_single_crystal_data({ text: nuclear, name: "n.int" }), parse_single_crystal_data({ text: one, name: "m.int", skipForwardBeam: false })];
    const merged = merge_magnetic_supercell({ nuclearDataset: nuc.dataset, magneticDataset: mag.dataset, k: [0, 0, 0.5] });
    // In the 1×1×2 cell: H → (h, k, 2l), a satellite at H + k → (h, k, 2l + 1).
    expect(merged.dataset.reflections.map((r) => [r.h, r.k, r.l, "kIndex" in r])).toEqual([[1, 0, 2, false], [2, 0, 0, false], [1, 0, 3, false], [2, 0, 1, false]]);
    expect(readBack(write_single_crystal_data({ dataset: merged.dataset }).text).rows.map((r) => r.q)).toEqual([[1, 0, 2], [2, 0, 0], [1, 0, 3], [2, 0, 1]]);
  });

  it("parse, then write with the vectors parse returned, as before: the same file", () => {
    const mcp = parse_single_crystal_data({ text: one, name: "x.int" });
    const back = readBack(write_single_crystal_data({ dataset: mcp.dataset, kVectors: mcp.kVectors }).text);
    expect(back).toEqual(readBack(write_single_crystal_data({ dataset: mcp.dataset }).text));
    expect(back.rows.map((r) => r.q)).toEqual([[1, 0, 1.5], [2, 0, 0.5]]);
  });

  it("a magnetic file of two k is refused, not put at the first k's node", () => {
    const two = kFile(["1 0 0 0.5", "2 0.5 0 0"], [kRow(1, 0, 1, 1, "50.00", "1.00"), kRow(1, 0, 1, 2, "70.00", "1.00")]);
    const [nuc, mag] = [parse_single_crystal_data({ text: nuclear, name: "n.int" }), parse_single_crystal_data({ text: two, name: "m.int" })];
    expect(error(() => merge_magnetic_supercell({ nuclearDataset: nuc.dataset, magneticDataset: mag.dataset, k: [0, 0, 0.5] }))).toBe("(1.5, 0, 1) is not a satellite of k = (0, 0, 0.5), and the supercell is built for that k. Load the satellites of one k at a time.");
    // Rows of an earlier reading, fundamentals numbered for two vectors.
    const old = set([{ h: 1, k: 0, l: 1, iObs: 50, sigma: 1, kIndex: 1 }, { h: 1, k: 0, l: 1, iObs: 70, sigma: 1, kIndex: 2 }] as unknown as SingleCrystalReflection[]);
    expect(error(() => merge_magnetic_supercell({ nuclearDataset: nuc.dataset, magneticDataset: old, k: [0, 0, 0.5] }))).toMatch(/^The magnetic reflections are of 2 propagation vectors/);
    // At −k: the Friedel opposite at +k. With k = (0, 0, ¼), (1, 0, −¼) is (−1, 0, 0) + k's opposite: in the 1×1×4 cell, (−1, 0, 1).
    const minus = merge_magnetic_supercell({ nuclearDataset: nuc.dataset, magneticDataset: set([{ h: 1, k: 0, l: 0.25, iObs: 5, sigma: 1 }, { h: 1, k: 0, l: -0.25, iObs: 5, sigma: 1 }]), k: [0, 0, 0.25] });
    expect(minus.dataset.reflections.slice(2).map((r) => [r.h, r.k, r.l])).toEqual([[1, 0, 1], [-1, 0, 1]]);
  });
});

describe("item 5: the file's k list is written back as the file gave it", () => {
  const cases: [string, string[], string[]][] = [
    ["(0.75, 0, 0)", ["1 0.75 0 0"], [kRow(1, 0, 0, 1, "12.50", "0.30")]],
    ["(0, 0, 1)", ["1 0 0 1"], [kRow(1, 0, 0, 1, "12.50", "0.30")]],
    ["(0, 0, −½)", ["1 0 0 -0.5"], [kRow(1, 0, 0, 1, "12.50", "0.30")]],
    ["a list in the order 2, 1", ["2 0.5 0 0", "1 0 0 0.5"], [kRow(1, 0, 0, 2, "20.00", "0.50"), kRow(1, 0, 1, 1, "12.50", "0.30")]],
  ];
  for (const [name, list, rows] of cases) {
    it(name, () => {
      const read = load(kFile(list, rows));
      const given = parseFullProfInt(kFile(list, rows));
      for (const text of [intFiles({ name: "s", title: "s", wavelength: 1.5, nuclear: read.dataset, magnetic: null, k: ["", "", ""] }).files[0]!.text, singleCrystalInt(read.dataset), write_single_crystal_data({ dataset: read.dataset }).text]) {
        const back = readBack(text);
        expect(back.k).toEqual(given.kVectors);
        expect(back.rows.map((r) => r.q)).toEqual(read.dataset.reflections.map((r) => [r.h, r.k, r.l]));
      }
    });
  }

  it("a magnetic partner at k = (0, 0, ½) by every writer: a satellite, not a plain 1 0 0", () => {
    const mag = load(kFile(["1 0 0 0.5"], [kRow(1, 0, 0, 1, "12.50", "0.30")]), "magnetic").dataset;
    for (const text of [write_single_crystal_data({ dataset: mag }).text, singleCrystalInt(mag)]) expect(readBack(text)).toMatchObject({ k: [[0, 0, 0.5]], rows: [{ q: [1, 0, 0.5] }] });
  });

  it("is kept by a saved project", () => {
    const read = load(kFile(["1 0.75 0 0"], [kRow(1, 0, 0, 1, "12.50", "0.30")]));
    const ws = JSON.parse(JSON.stringify(workspaceOf(singleCrystalPage(structure, read.dataset), { modulated: NEW_MODULATED }))) as SingleCrystalWorkspace;
    expect(ws.dataset.kVectors).toEqual([[0.75, 0, 0]]);
  });
});

describe("item 6: rows of a second k in a project an earlier version saved", () => {
  const old = set([{ h: 1, k: 0, l: 0, iObs: 12.5, sigma: 0.3, kIndex: 1 }, { h: 1, k: 0, l: 0, iObs: 20, sigma: 0.5, kIndex: 2 }] as unknown as SingleCrystalReflection[]);
  const SEVERAL = "its reflections are numbered for 2 propagation vectors (1, 2 of their file's list), which this project does not keep: an earlier version read them all at one k. Load the file again";

  it("are refused on export, not written at the panel's k", () => {
    const nuclear = set([{ h: 1, k: 0, l: 0, iObs: 50, sigma: 1 }]);
    expect(error(() => intFiles({ name: "s", title: "s", wavelength: 1.5, nuclear, magnetic: old, k: ["1/4", "0", "1/4"] }))).toBe(`The pair is not written: the magnetic data ${SEVERAL}, then export again.`);
  });

  it("are named when the project opens", () => {
    const ws = workspaceOf(singleCrystalPage(structure, set([{ h: 1, k: 0, l: 0, iObs: 50, sigma: 1 }])), { magneticDataset: old, modulated: NEW_MODULATED });
    expect(reopenedWorkspace([structure], ws).note).toBe(`The magnetic data of this project: ${SEVERAL} before exporting or merging them.`);
  });
});

describe("item 7: F² and σ read back to four significant figures of σ", () => {
  it("5.00(0.0455), and 0.2349(0.0911)", () => {
    for (const [i, s] of [[5, 0.0455], [0.2349, 0.0911]] as const) {
      const [row] = readBack(writeFullProfInt([{ h: 1, k: 0, l: 0, iObs: i, sigma: s }], { wavelength: 1.5 })).rows;
      expect([row!.g, row!.s]).toEqual([i, s]);
    }
  });

  it("over 4000 random sets: every σ and F² within half a unit of σ's fourth figure, every index exact", () => {
    let seed = 20261221;
    const u = (): number => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const ks = [[0, 0, 0.5], [0.25, 0, -0.25], [0, 0.217, 0.46]];
    let written = 0;
    for (let n = 0; n < 4000; n++) {
      const size = 10 ** (u() * 12 - 5);
      const rs = Array.from({ length: 1 + Math.floor(u() * 5) }, () => {
        const k = u() < 0.4 ? ks[Math.floor(u() * ks.length)]! : [0, 0, 0];
        return { h: Math.floor(u() * 19) - 9 + k[0]!, k: Math.floor(u() * 19) - 9 + k[1]!, l: Math.floor(u() * 19) - 9 + k[2]!, iObs: (u() - 0.15) * size * 10 ** (u() * 3 - 3), sigma: size * 10 ** (u() * 4 - 5) };
      });
      let text: string;
      try { text = writeFullProfInt(rs, { wavelength: 1.5 }); } catch (e) { expect((e as Error).message).toMatch(/too (small|large) to write/); continue; }
      written++;
      readBack(text).rows.forEach((r, i) => {
        const o = rs[i]!;
        const t = 0.5 * 10 ** (Math.floor(Math.log10(o.sigma)) - 3) * (1 + 1e-9);
        expect(r.q.map((x, j) => Math.abs(x - [o.h, o.k, o.l][j]!) < 1e-9)).toEqual([true, true, true]);
        expect(Math.abs(r.s - o.sigma)).toBeLessThanOrEqual(t);
        expect(Math.abs(r.g - o.iObs)).toBeLessThanOrEqual(t);
      });
    }
    expect(written).toBeGreaterThan(3000);
  });

  it("a row without σ keeps four figures of its own F²", () => {
    const back = readBack(writeFullProfInt([{ h: 1, k: 0, l: 0, iObs: 9000 }, { h: 0, k: 1, l: 0, iObs: 4.4 }, { h: 0, k: 0, l: 1, iObs: 0.004321 }], { wavelength: 1.5 })).rows;
    expect(back.map((r) => r.g)).toEqual([9000, 4.4, 0.004321]);
  });

  it("what does not fit is refused by name", () => {
    expect(error(() => writeFullProfInt([{ h: 1, k: 0, l: 0, iObs: 3.2e21, sigma: 1e19 }], { wavelength: 1.5 }))).toMatch(/too large to write in fixed columns/);
  });
});

describe("item 8: the smaller ones", () => {
  it("a list longer than its count is refused, not read as two bad rows", () => {
    const text = ["Invented", "(4i4,2f8.2,i4)", "1.5000 0 0", "1", "1 0 0 0.5", "2 0.5 0 0", kRow(1, 0, 1, 1, "12.50", "0.30"), ""].join("\n");
    expect(error(() => parseFullProfInt(text))).toBe("FullProf .int: line 6: expected a reflection after the 1 propagation vector the count gives; this looks like one more: give the count of the whole list, found 2 0.5 0 0");
  });

  it("NaN is refused as no number, not as too small", () => {
    expect(error(() => writeFullProfInt([{ h: 1, k: 0, l: 0, iObs: NaN, sigma: 1 }], { wavelength: 1.5 }))).toBe("FullProf .int writer: 1 0 0 has F² NaN and σ 1: not a number, which a file cannot hold");
  });
});

describe("review round 3", () => {
  const nuclearFile = ["Invented", "(3i4,2f8.2,i4)", "1.5000 0 0", ints(4, 1, 0, 0) + pad("40.00", 8) + pad("1.00", 8) + "   1", ints(4, 2, 0, 0) + pad("30.00", 8) + pad("1.00", 8) + "   1", ""].join("\n");

  it("1: MCP: a k = 0 row beside satellites of another k is refused, not put at a satellite's node", () => {
    const two = kFile(["1 0 0 0", "2 0.5 0 0"], [kRow(1, 1, 0, 1, "100.00", "1.00"), kRow(1, 0, 0, 2, "10.00", "1.00")]);
    const mag = parse_single_crystal_data({ text: two, name: "m.int", skipForwardBeam: false });
    expect(mag.dataset.reflections.map((r) => [r.h, r.k, r.l])).toEqual([[1, 1, 0], [1.5, 0, 0]]);
    const nuc = parse_single_crystal_data({ text: nuclearFile, name: "n.int" });
    expect(error(() => merge_magnetic_supercell({ nuclearDataset: nuc.dataset, magneticDataset: mag.dataset, k: [0.5, 0, 0] }))).toBe("(1, 1, 0) has whole indices beside satellites at their real indices, such as (1.5, 0, 0): it is a reflection at k = 0 or of another vector of the file's list, not a satellite of k = (0.5, 0, 0), and the supercell is built for that k. Load the satellites of one k at a time.");
    // Fundamentals alone, the FullProf single-k convention, as before.
    const fundamentals = set([{ h: 1, k: 1, l: 0, iObs: 100, sigma: 1 }]);
    expect(merge_magnetic_supercell({ nuclearDataset: nuc.dataset, magneticDataset: fundamentals, k: [0.5, 0, 0] }).dataset.reflections.slice(-1).map((r) => [r.h, r.k, r.l])).toEqual([[3, 1, 0]]);
  });

  it("2: a project saved by main from a nuclear file whose one vector is k = 0 is written by every writer, as main wrote it", () => {
    // As main kept it: each row numbered 1, the list not kept.
    const old = set([{ h: 1, k: 0, l: 0, iObs: 40, sigma: 1, kIndex: 1 }, { h: 2, k: 0, l: 0, iObs: 30, sigma: 1, kIndex: 1 }] as unknown as SingleCrystalReflection[]);
    const texts = [
      intFiles({ name: "s", title: "s", wavelength: 1.5, nuclear: old, magnetic: null, k: ["", "", ""] }).files[0]!.text,
      singleCrystalInt(old),
      write_single_crystal_data({ dataset: old }).text,
    ];
    for (const text of texts) expect(readBack(text)).toMatchObject({ k: [], rows: [{ q: [1, 0, 0], g: 40 }, { q: [2, 0, 0], g: 30 }] });
    expect(() => fullprofBundle(structure, old)).not.toThrow();
    expect(() => gsas2Bundle(structure, old)).not.toThrow();
    // Kept with its list (a project made now), k = 0 is no satellite either; a satellite still is.
    expect(() => fullprofBundle(structure, { ...old, kVectors: [[0, 0, 0]] })).not.toThrow();
    expect(() => fullprofBundle(structure, { ...old, kVectors: [[0, 0, 0.5]] })).toThrow(/satellite/);
    expect(() => fullprofBundle(structure, set([{ h: 1, k: 0, l: 0.5, iObs: 1, sigma: 1 }]))).toThrow(/satellite/);
  });

  it("3: write_single_crystal_data with kVectors and no kIndex: fundamentals written at nv = 1, as main wrote them", () => {
    const fundamentals = set([{ h: 1, k: 0, l: 0, iObs: 40, sigma: 1 }, { h: 0, k: 1, l: 0, iObs: 30, sigma: 1 }]);
    const back = readBack(write_single_crystal_data({ dataset: fundamentals, kVectors: [[0.5, 0, 0]] }).text);
    expect(back).toMatchObject({ k: [[0.5, 0, 0]], rows: [{ q: [1.5, 0, 0], g: 40 }, { q: [0.5, 1, 0], g: 30 }] });
    // With two vectors given, the writer asks which is each row's; rows at their real indices about the caller's list are said to be so.
    expect(error(() => write_single_crystal_data({ dataset: fundamentals, kVectors: [[0.5, 0, 0], [0, 0.5, 0]] }))).toBe("FullProf .int writer: 1 0 0 does not say which of the 2 propagation vectors is its own (kIndex)");
    expect(error(() => write_single_crystal_data({ dataset: set([{ h: 1, k: 0, l: 0.25, iObs: 1, sigma: 1 }]), kVectors: [[0.5, 0, 0]] }))).toBe("FullProf .int writer: 1 0 0.25 is not H + k for any vector of the list given (kVectors), (0.5, 0, 0)");
  });
});

