/**
 * A list of F with a minus sign (a FullProf .int with Itypdata 1, a CIF loop of
 * F). A reduction that lists F has to write an intensity below background as
 * −√|I|: it is read back as that intensity, −F². It was squared like the
 * others, so every weak reflection came in as positive.
 *
 * Known answer: one invented P−1 crystal, its intensities with counting noise,
 * written twice: as F² with σ(F²), and as F with the σ(F) from which the
 * reader's rule gives the same σ(F²). The two files are the same data, so they
 * must be read as the same reflections and give the same fit.
 */
import { describe, expect, it } from "vitest";
import { loadReflectionDataset } from "@/app/loadData";
import { intFiles } from "@/app/intExport";
import { NEW_MODULATED, projectFileFor } from "@/app/projectIo";
import { reportInputOf, singleCrystalPage, workspaceOf } from "@/app/singleCrystalPage";
import { parseSymmetryOperation } from "@/core/crystal/symmetry";
import type { StructureModel } from "@/core/crystal/types";
import { squaredF, squaredFromText } from "@/core/diffraction/squaredF";
import { hklf4ScaleFactor, singleCrystalHkl } from "@/core/export/data";
import { nuclearStructureFactorSquared } from "@/core/diffraction/structureFactor";
import type { SingleCrystalDataset } from "@/core/diffraction/types";
import { mulberry32 } from "@/core/refinement/multiStart";
import { parseProject, serializeProject } from "@/core/project/io";
import { refine } from "@/core/refinement/engine";
import type { ParameterBinding, RefinementParameter } from "@/core/refinement/types";
import { buildSingleCrystalRefinementProblem } from "@/core/workflow/singleCrystalRefinement";
import { parse_single_crystal_data } from "@/mcp/tools";
import { parseFullProfInt } from "@/parsers/fullprofInt";
import { parseFcf, parseShelxHkl } from "@/parsers/shelxHkl";

const B = 0.8;
const crystal: StructureModel = {
  id: "s", name: "s", cell: { a: 6.1, b: 7.3, c: 8.2, alpha: 81, beta: 97, gamma: 104 },
  spaceGroup: { hermannMauguin: "P -1", number: 2, operations: ["x,y,z", "-x,-y,-z"].map(parseSymmetryOperation) },
  sites: ([["Fe1", "Fe", [0.13, 0.27, 0.41]], ["O1", "O", [0.38, 0.09, 0.22]], ["O2", "O", [0.71, 0.44, 0.17]], ["C1", "C", [0.55, 0.83, 0.36]]] as const)
    .map(([label, element, position]) => ({ label, element, position: [...position] as [number, number, number], occupancy: 1, adp: { kind: "isotropic" as const, bIso: B } })),
};
const NEUTRON = { kind: "neutron", wavelength: 1.5 } as const;
type Row = readonly [h: number, k: number, l: number, g: number, s: number];
const text = (itypdata: 0 | 1, rows: readonly Row[]): string => ["Invented", "(3i4,2f16.8,i4)", `1.5000 ${itypdata} 0`, ...rows.map(([h, k, l, g, s]) => [h, k, l].map((x) => String(x).padStart(4)).join("") + g.toFixed(8).padStart(16) + s.toFixed(8).padStart(16) + "   1"), ""].join("\n");
const fcf = (rows: readonly Row[]): string => ["loop_", "_refln_index_h", "_refln_index_k", "_refln_index_l", "_refln_F_meas", "_refln_F_sigma", ...rows.map((r) => r.join(" ")), ""].join("\n");
/** Two more reflections, so that one negative F is a third of the list. */
const POSITIVE: Row[] = [[1, 0, 0, 10, 0.5], [1, 1, 0, 8, 0.5]];
const load = (t: string, name = "x.int") => loadReflectionDataset(t, crystal, "d", name);

/** F with its sign, and the σ(F) from which 2·max(|F|, σ)·σ is σ(F²). */
const asF = (i: number, s: number): [number, number] => {
  const f = Math.sqrt(Math.abs(i));
  return [Math.sign(i) * f, s / 2 <= f * f ? s / (2 * f) : Math.sqrt(s / 2)];
};
/** The crystal measured: every intensity with a Gaussian error of `noise` × the mean one. */
function measured(seed: number, noise: number): Row[] {
  const u = mulberry32(seed);
  const gauss = (): number => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u());
  const hkl: [number, number, number][] = [];
  for (let h = 0; h <= 6; h++) for (let k = -7; k <= 7; k++) for (let l = -8; l <= 8; l++) if (h > 0 || k > 0 || (k === 0 && l > 0)) hkl.push([h, k, l]);
  const f2 = hkl.map(([h, k, l]) => nuclearStructureFactorSquared(crystal, NEUTRON, h, k, l));
  const s = (noise * f2.reduce((a, b) => a + b, 0)) / f2.length;
  return hkl.map(([h, k, l], i) => [h, k, l, f2[i]! + s * gauss(), s]);
}
const listOfF = (rows: readonly Row[]): Row[] => rows.map(([h, k, l, i, s]) => [h, k, l, ...asF(i, s)]);
/** Scale and one B for all, from 1 and 0.5. */
function fit(dataset: SingleCrystalDataset): { scale: number; b: number; esd: number; wR2: number } {
  const params: RefinementParameter[] = [
    { id: "scale", label: "scale", kind: "scale", value: 1, initialValue: 1, fixed: false },
    { id: "B", label: "B", kind: "bIso", value: 0.5, initialValue: 0.5, fixed: false },
  ];
  const bindings: ParameterBinding[] = [{ parameterId: "scale", kind: "scale", targetId: "d" }, ...crystal.sites.map((s) => ({ parameterId: "B", kind: "bIso" as const, targetId: "s", targetKey: s.label }))];
  const r = refine(buildSingleCrystalRefinementProblem(crystal, dataset, params, bindings));
  return { scale: r.parameters.scale!, b: r.parameters.B!, esd: r.esd.B!, wR2: r.agreement.rWeighted! };
}

describe("a list of F with negative F", () => {
  const rows = measured(7, 0.45);
  const negative = rows.filter((r) => r[3] < 0).length;

  it("is read as the intensities it stands for: F² = −F², σ(F²) as before", () => {
    const r = load(text(1, [[1, 0, 0, 10, 0.5], [0, 0, 1, -3, 1], [0, 1, 0, -0.2, 0.5], [1, 1, 0, 0, 0.5], [1, 1, 1, 2, 0.5]])).dataset.reflections;
    expect(r.map((x) => [x.iObs, x.sigma])).toEqual([[100, 10], [-9, 6], [-(0.2 ** 2), 0.5], [0, 0.5], [4, 2]]);
    expect(parseFcf(fcf([[0, 0, 1, -3, 1], ...POSITIVE])).reflections[0]).toMatchObject({ intensity: -9, sigma: 6 });
  });

  it("is the same data as its F² file, in every reader, and the same fit", () => {
    expect(negative / rows.length).toBeGreaterThan(0.15);
    const f2 = load(text(0, rows)).dataset;
    const files = [load(text(1, listOfF(rows))).dataset, parse_single_crystal_data({ text: text(1, listOfF(rows)) }).dataset, load(fcf(listOfF(rows)), "x.fcf").dataset, parse_single_crystal_data({ text: fcf(listOfF(rows)), name: "x.fcf" }).dataset];
    for (const d of files) {
      expect(d.squaredFrom).toEqual({ negative, of: rows.length, signed: true });
      d.reflections.forEach((r, i) => {
        expect(r.iObs).toBeCloseTo(f2.reflections[i]!.iObs, 4);
        expect(r.sigma!).toBeCloseTo(f2.reflections[i]!.sigma!, 4);
      });
    }
    const [a, b] = [fit(files[0]!), fit(f2)];
    expect(a.b).toBeCloseTo(b.b, 5);
    expect(a.scale).toBeCloseTo(b.scale, 5);
    expect(a.wR2).toBeCloseTo(b.wR2, 5);
    // The truth is within the errors.
    expect(Math.abs(a.b - B)).toBeLessThan(3 * a.esd);
  });

  it("a list without a negative F is read to the last bit as before, with nothing about signs", () => {
    const list = listOfF(rows).map(([h, k, l, f, s]): Row => [h, k, l, Math.abs(f), s]);
    for (const d of [load(text(1, [...list, [9, 0, 0, -0, 0.5]])).dataset, load(fcf([...list, [9, 0, 0, -0, 0.5]]), "x.fcf").dataset]) {
      expect(d.squaredFrom).toEqual({ negative: 0, of: list.length + 1 });
      expect(Object.is(d.reflections.at(-1)!.iObs, 0)).toBe(true);
    }
    // The reader's rule before this change, on the numbers as the file prints them.
    const read = load(text(1, list)).dataset.reflections;
    list.forEach(([, , , f, s], i) => {
      const [g, e] = [Number(f.toFixed(8)), Number(s.toFixed(8))];
      expect([read[i]!.iObs, read[i]!.sigma]).toEqual([g * g, 2 * Math.max(Math.abs(g), e) * e]);
    });
  });

  it("goes out again as a file of F² with the same intensities", () => {
    const d = load(text(1, listOfF(rows))).dataset;
    const out = intFiles({ name: "s", title: "s", wavelength: 1.5, nuclear: d, magnetic: null, k: NEW_MODULATED.kText }).files[0]!.text;
    const back = parseFullProfInt(out);
    expect(back.itypdata).toBe(0);
    back.reflections.forEach((r, i) => expect(Math.abs(r.iObs - d.reflections[i]!.iObs)).toBeLessThan(1e-3 * d.reflections[i]!.sigma!));
  });
});

describe("a list of F with phase signs", () => {
  // F of a centrosymmetric crystal as a refinement calculates or prints it: |F| with the phase, 0 or π, as a sign.
  const u = mulberry32(3);
  const signed = listOfF(measured(5, 0.02)).map(([h, k, l, f, s]): Row => [h, k, l, u() < 0.5 ? -Math.abs(f) : Math.abs(f), s]);

  it("is refused, with the reflection and the reason, by every reader", () => {
    const at = signed.findIndex(([, , , f, s]) => f < -10 * s);
    const [h, k, l] = signed[at]!;
    for (const read of [() => load(text(1, signed)), () => parse_single_crystal_data({ text: text(1, signed) })]) {
      expect(read).toThrow(new RegExp(`^FullProf \\.int: line ${at + 4}: ${h} ${k} ${l} has F = -\\d.*phase signs, not weak intensities`));
    }
    for (const read of [() => load(fcf(signed), "x.fcf"), () => parse_single_crystal_data({ text: fcf(signed), name: "x.fcf" })]) {
      expect(read).toThrow(new RegExp(`^\\.fcf: line ${at + 7}: ${h} ${k} ${l} has F = -\\d.*phase signs, not weak intensities`));
    }
  });

  it("the limit is −5σ(F²), which is F = −10σ(F); one reflection below it is enough", () => {
    const one = (f: number, s: number) => () => load(text(1, [[1, 0, 0, 40, 0.5], [0, 1, 0, f, s], [1, 1, 0, 8, 0.5]]));
    for (const s of [0.1, 0.3, 0.31, 0.7]) expect(one(-10 * s, s)).not.toThrow();
    expect(one(-5.01, 0.5)).toThrow("FullProf .int: line 5: 0 1 0 has F = -5.01 with σ(F) = 0.5, which as an intensity, −F², is 5.01σ(F²) below zero. A measured intensity is not below −5σ, so the minus signs of this file are phase signs, not weak intensities. Load the F² of your data reduction, or this list with every F positive.");
    // A shade over the limit is not said to be on it.
    expect(one(-10.000001, 1)).toThrow("has F = -10.000001 with σ(F) = 1, which as an intensity, −F², is more than 5σ(F²) below zero. A measured");
    expect(one(-10.02, 1)).toThrow("is 5.01σ(F²) below zero");
    // Refused only among F: an F² of −25.1 is what it says.
    expect(() => load(text(0, [[0, 1, 0, -25.1, 5]]))).not.toThrow();
  });

  it("without a σ(F) a minus sign cannot be told from a phase: refused too", () => {
    expect(() => load(text(1, [[0, 1, 0, -0.2, 0]]))).toThrow(/line 4: 0 1 0 has F = -0\.2 and no σ\(F\).*cannot be told from a phase sign/);
    expect(() => load(text(1, [[0, 1, 0, 0.2, 0]]))).not.toThrow();
  });
});

describe("the share of negative F (the owner's decision D-37: refused above 40 %, warned of above 30 %)", () => {
  /** `negative` of 100 F, each within its −5σ(F²): σ(F) is a quarter of |F|, so one reflection says nothing. */
  const list = (negative: number, of = 100): Row[] => Array.from({ length: of }, (_, i): Row => [1 + Math.floor(i / 20), i % 20, 1, (i < negative ? -1 : 1) * (4 + (i % 7)), (4 + (i % 7)) / 4]);
  const warning = "are negative: more than weak intensities usually are, and phase signs are about half. Check that the list holds measured F";
  const readers: [string, (rows: readonly Row[]) => { negative: number; said: string }][] = [
    [".int on the page", (r) => { const d = load(text(1, r)); return { negative: d.dataset.reflections.filter((x) => x.iObs < 0).length, said: d.remarks!.join() }; }],
    [".int over MCP", (r) => { const d = parse_single_crystal_data({ text: text(1, r) }); return { negative: d.dataset.reflections.filter((x) => x.iObs < 0).length, said: d.note! }; }],
    [".fcf on the page", (r) => { const d = load(fcf(r), "x.fcf"); return { negative: d.dataset.reflections.filter((x) => x.iObs < 0).length, said: d.remarks!.join() }; }],
    [".fcf over MCP", (r) => { const d = parse_single_crystal_data({ text: fcf(r), name: "x.fcf" }); return { negative: d.dataset.reflections.filter((x) => x.iObs < 0).length, said: d.note! }; }],
  ];

  it.each(readers)("%s: 29 and 30 % read, 31, 39 and 40 % read with a warning, 41 % and a phase list of 155 in 300 refused", (_, read) => {
    for (const n of [29, 30]) {
      expect(read(list(n)).negative).toBe(n);
      expect(read(list(n)).said).not.toContain("Check that");
    }
    for (const n of [31, 39, 40]) {
      expect(read(list(n)).negative).toBe(n);
      expect(read(list(n)).said).toContain(`${n} of 100 F (${n} %) ${warning}`);
    }
    expect(() => read(list(41))).toThrow(/^(FullProf \.int|\.fcf): 41 of 100 F \(41 %\) are negative\. Of measured F few are, the weak ones below background; phase signs are about half\. Above 40 % the minus signs are taken for phase signs, and the file is not read\. Load the F² of your data reduction, or this list with every F positive\.$/);
    expect(() => read(list(155, 300))).toThrow("155 of 300 F (51.7 %) are negative");
  });

  it("the warning stays with a project, and is in the report", () => {
    const d = load(text(1, list(31))).dataset;
    const page = singleCrystalPage(crystal, d);
    expect(JSON.stringify(reportInputOf(page))).toContain(`31 of 100 F (31 %) ${warning}`);
    const back = parseProject(serializeProject(projectFileFor({ structures: [crystal], title: "p", workspace: workspaceOf(page, { modulated: NEW_MODULATED }) }))) as { workspace: { dataset: SingleCrystalDataset } };
    expect(squaredFromText(back.workspace.dataset.squaredFrom!)).toContain(`31 of 100 F (31 %) ${warning}`);
  });
});

describe("a CIF loop of F is read by its values, wherever its lines end", () => {
  const tags = ["loop_", "_refln_index_h", "_refln_index_k", "_refln_index_l", "_refln_F_meas", "_refln_F_sigma"];
  const read = (...rows: string[]) => parseFcf([...tags, ...rows, ""].join("\n"));
  const GOOD = [[1, 0, 0, 100, 20], [2, 0, 0, -9, 6], [3, 0, 0, 64, 16]];
  const got = (p: ReturnType<typeof parseFcf>) => p.reflections.map((r) => [r.h, r.k, r.l, r.intensity, r.sigma]);

  it.each([
    ["one row a line", ["1 0 0 10 1", "2 0 0 -3 1", "3 0 0 8 1"]],
    ["a comment between", ["1 0 0 10 1", "# comment", "2 0 0 -3 1", "3 0 0 8 1 # the last"]],
    ["an empty line between", ["1 0 0 10 1", "", "2 0 0 -3 1", "3 0 0 8 1"]],
    ["two rows on a line", ["1 0 0 10 1 2 0 0 -3 1", "3 0 0 8 1"]],
    ["a row over two lines", ["1 0 0", "10 1 2 0 0 -3 1", "3 0 0 8 1"]],
  ])("%s", (_, rows) => {
    expect(got(read(...rows))).toEqual(GOOD);
    expect(read(...rows).skipped).toBe(0);
  });

  /** Five columns, the values of these reflections wrapped `n` to a line (or by these counts in turn). */
  const wrapped = (rows: readonly (readonly number[])[], ...n: number[]): string => {
    const values = rows.flat().map(String);
    const lines: string[] = [];
    for (let k = 0; values.length > 0; k++) lines.push(values.splice(0, n[k % n.length]!).join(" "));
    return [tags.join(" "), ...lines, ""].join("\n");
  };
  const SIX = [[1, 0, 0, 10, 1], [2, 0, 0, -30, 1], [3, 0, 0, 8, 1], [4, 0, 0, 8, 1], [5, 0, 0, 8, 1], [6, 0, 0, 8, 1]];
  const FINE = SIX.map((r) => (r[3] === -30 ? [2, 0, 0, -3, 1] : r));
  const FINE_I = [[1, 0, 0, 100, 20], [2, 0, 0, -9, 6], ...[3, 4, 5, 6].map((h) => [h, 0, 0, 64, 16])];

  it("six values a line under five tags are six reflections, not five of the first five values of each line", () => {
    const file = wrapped(SIX, 6);
    // Codex's file, line for line.
    expect(file.split("\n").slice(1, 6)).toEqual(["1 0 0 10 1 2", "0 0 -30 1 3 0", "0 8 1 4 0 0", "8 1 5 0 0 8", "1 6 0 0 8 1"]);
    for (const read of [() => load(file, "x.fcf"), () => parse_single_crystal_data({ text: file, name: "x.fcf" })]) expect(read).toThrow(".fcf: line 2: 2 0 0 has F = -30 with σ(F) = 1, which as an intensity, −F², is 15σ(F²) below zero");
    const fine = wrapped(FINE, 6);
    expect(got(parseFcf(fine))).toEqual(FINE_I);
    expect(parseFcf(fine).skipped).toBe(0);
    for (const d of [load(fine, "x.fcf").dataset, parse_single_crystal_data({ text: fine, name: "x.fcf" }).dataset]) expect(d.reflections.map((r) => [r.h, r.k, r.l, r.iObs, r.sigma])).toEqual(FINE_I);
  });

  it("however the lines are wrapped: 1 to 31 to a line, and mixes", () => {
    for (let n = 1; n <= 31; n++) expect(got(parseFcf(wrapped(FINE, n))), `${n} to a line`).toEqual(FINE_I);
    for (const mix of [[3, 7], [6, 6, 3], [1, 9, 5], [4, 6]]) expect(got(parseFcf(wrapped(FINE, ...mix))), mix.join()).toEqual(FINE_I);
  });

  it("a quoted value with spaces, a text field and a comment are one value, one value and none", () => {
    const six = [...tags, "_refln_observed_status"];
    expect(got(parseFcf([...six, "1 0 0 10 1 'o k' 2 0", "0 -3 1 \"a 'b' c\" # 9 9 9", "3 0 0 8 1", ";two", "lines 4 0 0", ";", ""].join("\n")))).toEqual(GOOD);
  });

  it("a count that does not divide is refused, also where every line has the same", () => {
    expect(() => parseFcf([tags.join(" "), "1 0 0 10 1 0", "2 0 0 -3 1 0", "3 0 0 8 1 0", ""].join("\n"))).toThrow("CIF loop _refln_index_h (line 2): 18 values in lines of 6 do not fill rows of 5 columns");
    expect(() => parseFcf([tags.join(" "), "1 0 0 10", "2 0 0 -3", "3 0 0 8", ""].join("\n"))).toThrow("12 values in lines of 4 do not fill rows of 5 columns");
  });

  const NOT_WHOLE = "are not whole numbers. Either a column is missing (the loop's tags do not match its values), or these are satellites: load satellites as a plain h k l list or as a FullProf .int file; a CIF loop of satellites is not read.";
  const everyReader = (file: string): (() => unknown)[] => [() => parseFcf(file), () => load(file, "x.fcf"), () => load(file, "x.hkl"), () => parse_single_crystal_data({ text: file, name: "x.fcf" })];
  const asF2 = (file: string): string => file.replace("_refln_F_meas", "_refln_F_squared_meas").replace("_refln_F_sigma", "_refln_F_squared_sigma");

  it.each([
    ["(½, 0, 0)", ["0.5 0 0 20 3", "1.5 0 1 18 3", "0 0.5 0.5 12 2"], "0.5 0 0"],
    ["(0.3333, 0, 0)", ["1 0 0 20 3", "0.3333 0 0 18 3"], "0.3333 0 0"],
    ["just past the tolerance of 0.001", ["1.0011 0 0 20 3"], "1.0011 0 0"],
  ])("satellites at fractional indices, %s: refused, saying how they load, for F and F²; as a plain list they load", (_, rows, index) => {
    const file = [...tags, ...rows, ""].join("\n");
    const line = 7 + rows.findIndex((r) => r.startsWith(index));
    for (const f of [file, asF2(file)]) for (const read of everyReader(f)) expect(read).toThrow(`.fcf: line ${line}: the indices ${index} ${NOT_WHOLE}`);
    // What the message says to do instead.
    const list = load(`${rows.join("\n")}\n`, "x.txt").dataset.reflections;
    expect(list.map((r) => [r.h, r.k, r.l])).toEqual(rows.map((r) => r.split(" ").slice(0, 3).map(Number)));
  });

  it("indices within 0.001 of whole numbers, from a rounded cell transformation, are read, as on the page", () => {
    const file = [...tags, "0.9999 0 0 10 1", "2.0001 1 0 8 1", "3.001 0 -0.9995 6 1", ""].join("\n");
    for (const f of [file, asF2(file)]) {
      expect(parseFcf(f).reflections.map((r) => [r.h, r.k, r.l])).toEqual([[0.9999, 0, 0], [2.0001, 1, 0], [3.001, 0, -0.9995]]);
      for (const read of everyReader(f)) expect(read).not.toThrow();
    }
  });

  it("a column missing in every row, the count dividing all the same: the indices come out as no whole numbers, and every reader refuses it", () => {
    // Four values a row under five tags, five rows: 20 values are four rows of five, the second (0, 0, 11.5).
    const file = [...tags, "1 0 0 10.5", "2 0 0 11.5", "3 1 0 9.5", "4 0 2 8.5", "5 0 0 7.5", ""].join("\n");
    const said = `.fcf: line 8: the indices 0 0 11.5 ${NOT_WHOLE}`;
    for (const f of [file, asF2(file)]) for (const read of everyReader(f)) expect(read).toThrow(said);
    // The limit: a shift that lands on whole numbers cannot be told from a wrapped loop.
    expect(parseFcf(file.replace(/(\d+)\.5/g, "$1")).reflections).toHaveLength(4);
  });

  it("so a phase sign after a comment, or second on a line, is not missed", () => {
    expect(() => read("1 0 0 10 1", "# comment", "2 0 0 -30 1")).toThrow(".fcf: line 9: 2 0 0 has F = -30 with σ(F) = 1");
    expect(() => read("1 0 0 10 1 2 0 0 -30 1")).toThrow(".fcf: line 7: 2 0 0 has F = -30");
  });

  it("the tags on the loop_ line, and the dictionary's newer spelling with a full stop", () => {
    const one = "loop_ _refln.index_h _refln.index_k _refln.index_l _refln.F_meas _refln.F_meas_su 1 0 0 10 1 2 0 0 -3 1 3 0 0 8 1\n";
    expect(got(parseFcf(one))).toEqual(GOOD);
    expect(load(one, "x.fcf").dataset.reflections).toHaveLength(3);
  });

  it("values that fill no whole rows stop it, naming the loop: cut into rows they would shift every later one", () => {
    expect(() => read("1 0 0 10 1", "2 0 0 -3", "3 0 0 8 1")).toThrow(/_refln_index_h \(line 7\): 14 values in lines of 5\/4 do not fill rows of 5 columns/);
  });

  it("σ named _refln_F_meas_su, or _refln_F_squared_meas_su, is read", () => {
    const su = [...tags.slice(0, 5), "_refln_F_meas_su", "1 0 0 10 1", "2 0 0 -3 1", "3 0 0 8 1", ""].join("\n");
    expect(got(parseFcf(su))).toEqual(GOOD);
    const squared = [...tags.slice(0, 4), "_refln_F_squared_meas", "_refln_F_squared_meas_su", "1 0 0 100 20", ""].join("\n");
    expect(got(parseFcf(squared))).toEqual([GOOD[0]]);
  });
});

describe("a large negative intensity in an HKLF 4 file (GSAS-II bundle)", () => {
  const data = (rows: readonly (readonly [number, number])[], h = 1): SingleCrystalDataset => ({ id: "d", name: "d", radiation: NEUTRON, reflections: rows.map(([iObs, sigma], i) => ({ h, k: 0, l: i + 1, iObs, sigma })) });

  it("F = −150.0001, σ(F) = 15.001: −22500.03 and 4500.30 fit their eight characters after a factor, and read back", () => {
    const { fSq, sigma } = squaredF(-150.0001, 15.001);
    const d = data([[fSq, sigma], [80000, 90], [-9999.99, 1]]);
    const f = hklf4ScaleFactor(d);
    expect(f).toBe(0.1);
    const file = singleCrystalHkl(d);
    for (const line of file.trimEnd().split("\n")) expect(line).toHaveLength(28);
    const back = parseShelxHkl(file).reflections;
    d.reflections.forEach((r, i) => {
      expect(Math.abs(back[i]!.intensity / f - r.iObs)).toBeLessThan(0.05 + 1e-6);
      expect(Math.abs(back[i]!.sigma / f - r.sigma!)).toBeLessThan(0.05 + 1e-6);
    });
  });

  it("each value alone: what fits is not scaled, what does not is", () => {
    for (const [i, s, f] of [[-9999.99, 1, 1], [-9999.996, 1, 0.1], [99999.99, 1, 1], [99999.996, 1, 0.1], [-99999.9, 1, 0.1], [-99999.99, 1, 0.01], [-123456, 1, 0.01], [-0.18, 0.02, 1e4], [0.18, 0.02, 1e5]] as const) {
      expect(hklf4ScaleFactor(data([[i, s]])), String(i)).toBe(f);
      expect(singleCrystalHkl(data([[i, s]])).split("\n")[0]).toHaveLength(28);
    }
  });

  it("a σ that the two decimals would make 0.00 stops it, with the reflection; a σ of 0 and one of 0.01 do not", () => {
    // 10⁹ needs the factor 10⁻⁵ to fit, and σ = 1 is then 0.00001.
    expect(() => singleCrystalHkl(data([[1e9, 1]]))).toThrow("SHELX .hkl: σ = 1 of 1 0 1 would be written 0.00: the intensities are multiplied by 0.00001 to fit the format's columns, which have two decimals; the file is not written.");
    expect(() => singleCrystalHkl(data([[500, 0.004]]))).toThrow("SHELX .hkl: σ = 0.004 of 1 0 1 would be written 0.00: the format's columns have two decimals; the file is not written.");
    for (const s of [0, 1000]) expect(() => singleCrystalHkl(data([[1e9, s]]))).not.toThrow();
  });

  it("an index of more than four characters stops it, with the reflection", () => {
    expect(() => singleCrystalHkl(data([[10, 1]], -1000))).toThrow("SHELX .hkl: the index -1000 of -1000 0 1 does not fit the format's four characters; the file is not written.");
  });
});

describe("what is said", () => {
  const rule = "the file lists F, not F²: read as F² with σ(F²) = 2|F|σ(F), but at least 2σ(F)², MATERIA's own rule for a weak F: its σ(F²) is rebuilt from σ(F) and may be off";
  it("on the page, over MCP and in the report", () => {
    const t = text(1, [[0, 0, 1, -3, 1], ...POSITIVE, [2, 0, 0, 5, 0.5]]);
    const said = `${rule}; 1 negative F read as a negative intensity, −F²`;
    expect(load(t).remarks).toEqual([said]);
    expect(parse_single_crystal_data({ text: t }).note).toBe(`FullProf .int: ${said}.`);
    expect(JSON.stringify(reportInputOf(singleCrystalPage(crystal, load(t).dataset)))).toContain(said);
    expect(squaredFromText({ negative: 0 })).toBe(rule);
  });

  it("a project saved before says what its numbers are, and how to have them right", () => {
    const old: SingleCrystalDataset = { ...load(text(1, [[1, 0, 0, 10, 0.5]])).dataset, squaredFrom: { negative: 2 } };
    const reopen = (dataset: SingleCrystalDataset) => (parseProject(serializeProject(projectFileFor({ structures: [crystal], title: "p", workspace: workspaceOf(singleCrystalPage(crystal, dataset), { modulated: NEW_MODULATED }) }))) as { workspace: { dataset: SingleCrystalDataset } }).workspace.dataset;
    expect(squaredFromText(reopen(old).squaredFrom!)).toBe(`${rule}; 2 negative F squared like the others, as MATERIA read them before: load the file again to have them as negative intensities, −F²`);
    expect(reopen({ ...old, squaredFrom: { negative: 2, of: 9, signed: true } }).squaredFrom).toEqual({ negative: 2, of: 9, signed: true });
  });
});
