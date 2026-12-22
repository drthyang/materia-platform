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
import { squaredFromText } from "@/core/diffraction/squaredF";
import { nuclearStructureFactorSquared } from "@/core/diffraction/structureFactor";
import type { SingleCrystalDataset } from "@/core/diffraction/types";
import { mulberry32 } from "@/core/refinement/multiStart";
import { parseProject, serializeProject } from "@/core/project/io";
import { refine } from "@/core/refinement/engine";
import type { ParameterBinding, RefinementParameter } from "@/core/refinement/types";
import { buildSingleCrystalRefinementProblem } from "@/core/workflow/singleCrystalRefinement";
import { parse_single_crystal_data } from "@/mcp/tools";
import { parseFullProfInt } from "@/parsers/fullprofInt";
import { parseFcf } from "@/parsers/shelxHkl";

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
    const r = load(text(1, [[1, 0, 0, 10, 0.5], [0, 0, 1, -3, 1], [0, 1, 0, -0.2, 0.5], [1, 1, 0, 0, 0.5]])).dataset.reflections;
    expect(r.map((x) => [x.iObs, x.sigma])).toEqual([[100, 10], [-9, 6], [-(0.2 ** 2), 0.5], [0, 0.5]]);
    expect(parseFcf(fcf([[0, 0, 1, -3, 1]])).reflections[0]).toMatchObject({ intensity: -9, sigma: 6 });
  });

  it("is the same data as its F² file, in every reader, and the same fit", () => {
    expect(negative / rows.length).toBeGreaterThan(0.15);
    const f2 = load(text(0, rows)).dataset;
    const files = [load(text(1, listOfF(rows))).dataset, parse_single_crystal_data({ text: text(1, listOfF(rows)) }).dataset, load(fcf(listOfF(rows)), "x.fcf").dataset, parse_single_crystal_data({ text: fcf(listOfF(rows)), name: "x.fcf" }).dataset];
    for (const d of files) {
      expect(d.squaredFrom).toEqual({ negative, signed: true });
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
      expect(d.squaredFrom).toEqual({ negative: 0 });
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
    const one = (f: number, s: number) => () => load(text(1, [[1, 0, 0, 40, 0.5], [0, 1, 0, f, s]]));
    for (const s of [0.1, 0.3, 0.31, 0.7]) expect(one(-10 * s, s)).not.toThrow();
    expect(one(-5.01, 0.5)).toThrow("FullProf .int: line 5: 0 1 0 has F = -5.01 with σ(F) = 0.5, which as an intensity, −F², is 5.01σ(F²) below zero. A measured intensity is not below −5σ, so the minus signs of this file are phase signs, not weak intensities. Load the F² of your data reduction, or this list with every F positive.");
    // Refused only among F: an F² of −25.1 is what it says.
    expect(() => load(text(0, [[0, 1, 0, -25.1, 5]]))).not.toThrow();
  });

  it("without a σ(F) a minus sign cannot be told from a phase: refused too", () => {
    expect(() => load(text(1, [[0, 1, 0, -0.2, 0]]))).toThrow(/line 4: 0 1 0 has F = -0\.2 and no σ\(F\).*cannot be told from a phase sign/);
    expect(() => load(text(1, [[0, 1, 0, 0.2, 0]]))).not.toThrow();
  });
});

describe("what is said", () => {
  const rule = "the file lists F, not F²: read as F² with σ(F²) = 2|F|σ(F), but at least 2σ(F)², MATERIA's own rule for a weak F: its σ(F²) is rebuilt from σ(F) and may be off";
  it("on the page, over MCP and in the report", () => {
    const t = text(1, [[1, 0, 0, 10, 0.5], [0, 0, 1, -3, 1]]);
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
    expect(reopen({ ...old, squaredFrom: { negative: 2, signed: true } }).squaredFrom).toEqual({ negative: 2, signed: true });
  });
});
