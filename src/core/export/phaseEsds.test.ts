/**
 * Every phase of a fit is written with its own esds: cell, positions, U,
 * occupancy, in the GSAS-II and PDFgui bundles, MCP's export_bundle, the PDF
 * page's CIF and the report. The rows are bound by "a" and by the site's label,
 * which phases share, so another phase's esd could take their place: a main
 * phase of a = 4.45, esd 0.0001, was written 4.45(3), a second phase's.
 *
 * Three invented phases with the same two site labels. Each value and esd is
 * typed here, a different one for every phase, and so is what a CIF then says
 * (IUCr: 4.45 with 0.0001 is 4.45000(10); U = B/8π², 8π² = 78.957).
 */
import { describe, expect, it } from "vitest";
import type { StructureModel } from "@/core/crystal/types";
import type { PdfPattern, PowderPattern } from "@/core/diffraction/types";
import type { ParameterBinding, ParameterKind, RefinementParameter, RefinementResult } from "@/core/refinement/types";
import { parseSymmetryOperation } from "@/core/crystal/symmetry";
import { refinementBundle } from "@/core/export/bundle";
import { atomTable, cellTerms } from "@/core/export/reportTables";
import { export_bundle } from "@/mcp/tools";
import { pageView, pdfguiBundleOf, pdfPage, phaseCifOf } from "@/app/pdfPage";

const phase = (id: string, a: number): StructureModel => ({
  id, name: id,
  cell: { a, b: a, c: a, alpha: 90, beta: 90, gamma: 90 },
  spaceGroup: { hermannMauguin: "P 1", number: 1, operations: [parseSymmetryOperation("x,y,z")] },
  sites: [
    { label: "Mn1", element: "Mn", position: [0, 0, 0], occupancy: 1, adp: { kind: "anisotropic", uAniso: [0.01, 0.01, 0.01, 0, 0, 0] } },
    { label: "O1", element: "O", position: [0.25, 0.3, 0.35], occupancy: 0.9, adp: { kind: "isotropic", bIso: 0.8 } },
  ],
});
const main = phase("main", 4.4);
const second = phase("second", 4.1);
const third = phase("third", 5.0);

/** What each phase's fit gives: value and esd of a, x(O1), B(O1), occupancy(O1), U11(Mn1). */
const FIT = {
  main: { a: [4.45, 0.0001], x: [0.251, 0.0002], b: [0.79, 0.04], occ: [0.91, 0.003], u: [0.012, 0.0004] },
  second: { a: [4.2, 0.03], x: [0.24, 0.005], b: [1.6, 0.4], occ: [0.8, 0.05], u: [0.02, 0.006] },
  third: { a: [5.06, 0.002], x: [0.26, 0.0011], b: [1.18, 0.12], occ: [0.95, 0.014], u: [0.015, 0.0012] },
} as const;
type Id = keyof typeof FIT;

/** What a CIF says of them. */
const CIF: Record<Id, { a: string; x: string; u: string; occ: string; u11: string }> = {
  main: { a: "4.45000(10)", x: "0.2510(2)", u: "0.0100(5)", occ: "0.910(3)", u11: "0.0120(4)" },
  second: { a: "4.20(3)", x: "0.240(5)", u: "0.020(5)", occ: "0.80(5)", u11: "0.020(6)" },
  third: { a: "5.060(2)", x: "0.2600(11)", u: "0.0149(15)", occ: "0.950(14)", u11: "0.0150(12)" },
};

const rowsOf = (id: Id): { params: RefinementParameter[]; bindings: ParameterBinding[] } => {
  const params: RefinementParameter[] = [];
  const bindings: ParameterBinding[] = [];
  const add = (key: string, kind: ParameterKind, [value, esd]: readonly [number, number], start: number, to: Partial<ParameterBinding>[]): void => {
    params.push({ id: `${id}_${key}`, label: key, kind, value, initialValue: start, fixed: false, esd });
    for (const t of to) bindings.push({ parameterId: `${id}_${key}`, kind, targetId: id, ...t });
  };
  const f = FIT[id];
  add("a", "cellLength", f.a, 4, (["a", "b", "c"] as const).map((targetKey) => ({ targetKey })));
  // A shift from the loaded coordinate, 0.25.
  add("x", "positionShift", [f.x[0] - 0.25, f.x[1]], 0, [{ targetKey: "O1", axis: [1, 0, 0] }]);
  add("b", "bIso", f.b, 0.8, [{ targetKey: "O1" }]);
  add("occ", "occupancy", f.occ, 0.9, [{ targetKey: "O1" }]);
  add("u", "uAniso", f.u, 0.01, [{ targetKey: "Mn1", uBasis: [1, 0, 0, 0, 0, 0] }]);
  return { params, bindings };
};

const pattern: PowderPattern = {
  id: "p", name: "p", xUnit: "twoTheta", radiation: { kind: "neutron", wavelength: 1.5 },
  points: [{ x: 10, yObs: 100 }, { x: 10.05, yObs: 120 }, { x: 10.1, yObs: 90 }],
};
/** The fit of these phases, its rows in the order given: the last row bound by "a" was the one that stayed. */
const fitOf = (order: readonly Id[]): { params: RefinementParameter[]; bindings: ParameterBinding[] } => {
  const all = order.map(rowsOf);
  return { params: all.flatMap((r) => r.params), bindings: all.flatMap((r) => r.bindings) };
};

/** The numbers of a CIF as it writes them. */
const said = (cif: string): { a: string; x: string; u: string; occ: string; u11: string } => {
  const o1 = cif.match(/^\s*O1 O (.*)$/m)![1]!.split(/\s+/);
  return {
    a: cif.match(/_cell_length_a\s+(\S+)/)![1]!,
    x: o1[0]!, occ: o1[3]!, u: o1[5]!,
    u11: cif.match(/^\s*Mn1 (0\.\S+) /m)![1]!,
  };
};
const cifsOf = (files: readonly { readonly name: string; readonly data?: unknown; readonly text?: string }[]): Record<string, ReturnType<typeof said>> =>
  Object.fromEntries(files.filter((f) => f.name.endsWith(".cif")).map((f) => [f.name.replace(/\.cif$/, ""), said(String(f.data ?? f.text))]));

describe("a GSAS-II bundle of three phases", () => {
  it.each([
    ["the main phase's rows first", ["main", "second", "third"]],
    ["the main phase's rows last", ["third", "second", "main"]],
  ] as [string, Id[]][])("writes each phase with its own esds, %s", (_, order) => {
    expect(cifsOf(refinementBundle("gsas2", main, pattern, { ...fitOf(order), phases: [second, third] }))).toEqual(CIF);
  });

  it("gives a phase whose rows are held no esd, not another phase's", () => {
    const fit = fitOf(["main", "second"]);
    const held = fit.params.map((p) => (p.id.startsWith("main_") ? { ...p, fixed: true, esd: undefined } : p)) as RefinementParameter[];
    const cifs = cifsOf(refinementBundle("gsas2", main, pattern, { params: held, bindings: fit.bindings, phases: [second] }));
    expect(cifs.main).toEqual({ a: "4.45000", x: "0.25100", u: "0.01001", occ: "0.9100", u11: "0.01200" });
    expect(cifs.second).toEqual(CIF.second);
  });

  it("the same with only the other phases' ids, and over MCP", () => {
    expect(cifsOf(refinementBundle("gsas2", main, pattern, { ...fitOf(["main", "second", "third"]), otherPhaseIds: ["second", "third"] }))).toEqual({ main: CIF.main });
    const { params, bindings } = fitOf(["main", "second", "third"]);
    const result = { status: "converged", iterations: 3, parameters: Object.fromEntries(params.map((p) => [p.id, p.value])), esd: Object.fromEntries(params.map((p) => [p.id, p.esd!])), agreement: { rFactor: 0.05, rWeighted: 0.06, rExpected: 0.05, goodnessOfFit: 1.2 }, history: [] } as unknown as RefinementResult;
    const bare = params.map(({ esd: _, ...p }) => p);
    const out = export_bundle({ target: "gsas2", structure: main, pattern, parameters: bare, bindings, result, extraPhases: [second, third] });
    expect(cifsOf(out.files)).toEqual(CIF);
  });

  it.each(["gsas2", "fullprof"] as const)("%s: a phase of the fit that was not passed stops the bundle; its cell was written as the main phase's", (target) => {
    const { params, bindings } = fitOf(["main", "second", "third"]);
    expect(() => export_bundle({ target, structure: main, pattern, parameters: params, bindings, extraPhases: [second] })).toThrow(/the fit has rows of the phase “third”, which was not given/);
    // One phase under another id than its rows' is no second phase.
    expect(() => refinementBundle(target, main, pattern, { ...fitOf(["second"]) })).not.toThrow();
  });
});

describe("the report's tables", () => {
  it("read each phase's own rows (as before)", () => {
    const { params, bindings } = fitOf(["main", "second", "third"]);
    const refined = { ...main, cell: { ...main.cell, a: 4.45, b: 4.45, c: 4.45 } };
    const own = { structure: refined, params, bindings: bindings.filter((b) => b.targetId === "main") };
    expect(JSON.stringify(cellTerms(own))).toContain("4.45000(10)");
    expect(atomTable(own, "powder").rows.find((r) => r.label === "O1")!.occupancy).toMatch(/\(3\)$/);
  });
});

describe("the PDF page", () => {
  const cubic = (s: StructureModel): StructureModel => ({ ...s, spaceGroup: { hermannMauguin: "F -4 3 m", number: 216, operations: ["x,y,z", "-x,-y,z", "z,x,y", "y,x,z"].map(parseSymmetryOperation) }, sites: s.sites.map((q) => ({ ...q, adp: { kind: "isotropic", bIso: 0.8 } as const })) });
  const gr: PdfPattern = { id: "g", name: "g", scatteringType: "N", points: Array.from({ length: 40 }, (_, i) => ({ r: 1.5 + 0.1 * i, gObs: Math.sin(i) })) } as unknown as PdfPattern;
  const A: Record<string, number> = { main: 0.0001, second: 0.03, third: 0.002 };
  const B: Record<string, number> = { main: 0.04, second: 0.4, third: 0.12 };
  const page = (() => {
    const m = pdfPage(cubic(main), gr, { extraPhases: [cubic(second), cubic(third)] });
    const of = new Map(pageView(m).bindings.map((b) => [b.parameterId, b]));
    const params = m.params.map((p) => ({ ...p, fixed: p.kind !== "cellLength" && p.kind !== "bIso" }));
    const esd = Object.fromEntries(params.filter((p) => !p.fixed && !p.expression).map((p) => [p.id, (p.kind === "bIso" ? B : A)[of.get(p.id)!.targetId]!]));
    const result = { status: "converged", iterations: 3, parameters: Object.fromEntries(params.map((p) => [p.id, p.value])), esd, agreement: { rFactor: 0.05, rWeighted: 0.06, rExpected: 0.05, goodnessOfFit: 1.2 }, history: [] } as unknown as RefinementResult;
    return { ...m, params, result };
  })();
  const want = [
    ["main", "4.40000(10)", "0.0101(5)"],
    ["second", "4.10(3)", "0.010(5)"],
    ["third", "5.000(2)", "0.0101(15)"],
  ];
  const read = (cif: string): string[] => [cif.match(/_cell_length_a\s+(\S+)/)![1]!, cif.match(/^\s*O1 O .* Uiso (\S+)/m)![1]!];

  it("writes each phase's CIF with its own esds", () => {
    expect(want.map(([id], i) => [id, ...read(phaseCifOf(page, i, {}).text)])).toEqual(want);
  });

  it("the mCIF of the phase with the moments too", () => {
    const magnetic = { id: "mag", parentStructureId: "main", propagation: [[0, 0, 0]], moments: [{ siteLabel: "Mn1", components: [0, 0, 2], frame: "crystal", formFactorId: "Mn2" }], operations: [{ ...parseSymmetryOperation("x,y,z"), timeReversal: 1 }] } as never;
    const file = phaseCifOf(page, 0, {}, magnetic);
    expect(file.name).toBe("main_mpdf.mcif");
    expect(read(file.text)).toEqual(want[0]!.slice(1));
  });

  it("the PDFgui bundle too (as before)", () => {
    const cifs = pdfguiBundleOf(page).filter((f) => f.name.endsWith(".cif"));
    expect(cifs.map((f) => read(String(f.data)))).toEqual(want.map((w) => w.slice(1)));
  });
});
