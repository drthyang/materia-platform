/**
 * Review round 1 of #281 (no error bar after a hand edit): the twin row, the
 * cell volume, the phase fractions, the coordinates an edited row does not
 * reach, a selective reset, the atom table's note. Invented crystals; the
 * fits are given by hand.
 */
import { describe, expect, it } from "vitest";
import type { StructureModel } from "@/core/crystal/types";
import type { RefinementParameter, RefinementResult } from "@/core/refinement/types";
import { parseSymmetryOperation } from "@/core/crystal/symmetry";
import { cellVolumeEsd } from "@/core/crystal/cellEsd";
import { INVERSION_TWIN } from "@/core/diffraction/types";
import { fractionsOf } from "@/core/diagnostics/phaseFractions";
import { atomTable, atomTableNote } from "@/core/export/reportTables";
import { shownEsds } from "@/core/refinement/constraints";
import { singleCrystalCifText, withEsds } from "@/app/reportInputs";
import { pageView, reportInputOf, singleCrystalPage, withAdpModel, withParameter, withReset, withTwinLaws, type SingleCrystalPageModel } from "@/app/singleCrystalPage";
import { emptyPage, withFixed, withPageParameterTies, withPattern, withStructure } from "@/app/powderPage";
import { sessionPort } from "@/testSupport/agentHeadless";
import { pdfPage, withReset as pdfReset } from "@/app/pdfPage";
import { gata4se8PdfExample } from "@/examples/gata4se8Pdf";

const fitOf = (params: readonly RefinementParameter[], esd: Readonly<Record<string, number>>, combinationEsd?: Readonly<Record<string, number>>): RefinementResult => ({
  status: "converged", iterations: 3, parameters: Object.fromEntries(params.map((p) => [p.id, p.value])), esd: { ...esd }, ...(combinationEsd ? { combinationEsd: { ...combinationEsd } } : {}),
  agreement: { rFactor: 0.05, rWeighted: 0.06, rExpected: 0.05, goodnessOfFit: 1.2 }, history: [],
} as unknown as RefinementResult);
const P1 = [parseSymmetryOperation("x,y,z")];
const crystal = (ops = P1, symbol = "P 1"): StructureModel => ({
  id: "s", name: "s", cell: { a: 4, b: 5, c: 6, alpha: 90, beta: 90, gamma: 90 },
  spaceGroup: { hermannMauguin: symbol, operations: ops },
  sites: [
    { label: "Mn1", element: "Mn", position: [0, 0, 0], occupancy: 1, adp: { kind: "isotropic", bIso: 0.5 } },
    { label: "O1", element: "O", position: [0.3, 0.2, 0.4], occupancy: 1, adp: { kind: "isotropic", bIso: 0.8 } },
  ],
});
const data = { id: "d", name: "d", radiation: { kind: "neutron" as const, wavelength: 1.1 }, reflections: [{ h: 1, k: 0, l: 0, iObs: 10, sigma: 1 }, { h: 0, k: 1, l: 1, iObs: 20, sigma: 1 }] };
const row = (m: SingleCrystalPageModel, id: string): RefinementParameter => m.params.find((p) => p.id === id)!;
const fitted = (m: SingleCrystalPageModel, esd: Readonly<Record<string, number>>, combination?: Readonly<Record<string, number>>): SingleCrystalPageModel => ({ ...m, params: m.params.map((p) => (esd[p.id] !== undefined ? { ...p, fixed: false } : p)), result: fitOf(m.params, esd, combination) });
const twinning = (m: SingleCrystalPageModel): string => (reportInputOf(m) as unknown as { data?: { label: string; value: string }[] }).data?.find((r) => r.label === "Twinning")?.value ?? JSON.stringify(reportInputOf(m)).match(/"Twinning","value":"([^"]*)"/)?.[1] ?? "";

describe("1: the twin row of the report", () => {
  it("an inversion twin's fraction edited: the Flack x has no esd", () => {
    const m = withTwinLaws(singleCrystalPage(crystal(), data), [INVERSION_TWIN]);
    const id = m.params.find((p) => p.kind === "twinFraction")!.id;
    const fit = fitted(withParameter(m, id, { value: 0.1 }), { [id]: 0.017, scale: 0.1 });
    expect(twinning(fit)).toMatch(/Flack x = 0\.10\d*\(\d+\)/);
    expect(twinning(withParameter(fit, id, { value: 0.3 }))).toMatch(/Flack x = 0\.300(?!\()/);
  });

  it("a two-fold law beside: the first domain has no esd when a fraction was edited", () => {
    const twofold = { matrix: [[-1, 0, 0], [0, 1, 0], [0, 0, -1]] as [[number, number, number], [number, number, number], [number, number, number]] };
    const m = withTwinLaws(singleCrystalPage(crystal(), data), [twofold, INVERSION_TWIN]);
    const ids = m.params.filter((p) => p.kind === "twinFraction").map((p) => p.id);
    const base = ids.reduce((x, id) => withParameter(x, id, { value: 0.1 }), m);
    const fit = fitted(base, Object.fromEntries(ids.map((id) => [id, 0.02])), { twin_first: 0.02, flack: 0.02 });
    expect(twinning(fit)).toMatch(/first domain[^;]*fraction 0\.80\d*\(\d+\)/);
    expect(twinning(withParameter(fit, ids[0]!, { value: 0.3 }))).not.toMatch(/first domain[^;]*fraction 0\.60\d*\(/);
  });
});

describe("2: the cell volume", () => {
  const P4 = ["x,y,z", "-x,-y,z", "-y,x,z", "y,-x,z"].map((o) => parseSymmetryOperation(o));
  it("no su on V when a cell parameter behind it has none (edited, NaN)", () => {
    const cell = { a: 4, b: 4, c: 6.3, alpha: 90, beta: 90, gamma: 90 };
    expect(cellVolumeEsd(cell, { a: 0.001, b: 0.001, c: 0.002 }, P4)).toBeGreaterThan(0);
    expect(cellVolumeEsd(cell, { a: 0.001, b: 0.001, c: Number.NaN }, P4)).toBeUndefined();
  });
});

describe("3: the phase fractions", () => {
  it("a cell length edited: no fraction has an esd; nothing edited, they have", () => {
    const one = crystal();
    const phases = [one, { ...one, id: "t", name: "t" }];
    const rows: RefinementParameter[] = [
      { id: "p0_scale", label: "s0", kind: "scale", value: 1, initialValue: 1, fixed: false },
      { id: "p1_scale", label: "s1", kind: "scale", value: 2, initialValue: 2, fixed: false },
      { id: "p0_cell_a", label: "a", kind: "cellLength", value: 4, initialValue: 4, fixed: false },
    ];
    const fit = fitOf(rows, { p0_scale: 0.01, p1_scale: 0.02, p0_cell_a: 0.001 });
    expect(fractionsOf(phases, rows, fit)!.every((f) => f.esd !== undefined)).toBe(true);
    const edited = rows.map((p) => (p.id === "p0_cell_a" ? { ...p, value: 4.1 } : p));
    expect(fractionsOf(phases, edited, fit)!.every((f) => f.esd === undefined)).toBe(true);
  });
});

describe("4 and 9: the coordinates an edited row does not reach, and the note", () => {
  const m = singleCrystalPage(crystal(), data);
  const rows = m.params.filter((p) => p.kind === "positionShift" && p.id.includes("O1")).map((p) => p.id);
  const fit = fitted(m, Object.fromEntries([...rows.map((id) => [id, 0.002] as const), ["scale", 0.1] as const]));
  const cifLine = (x: SingleCrystalPageModel): string => /^\s*O1\s.*$/m.exec(singleCrystalCifText({ structure: pageView(x).refinedStructure, params: x.params, result: x.result, bindings: pageView(x).bindings, refinement: {} as never }))![0]!;
  const note = (x: SingleCrystalPageModel): string => atomTableNote(atomTable({ structure: pageView(x).refinedStructure, params: withEsds(x.params, x.result), bindings: pageView(x).bindings }, "singleCrystal"));

  it("x edited: the CIF has no fitted uncertainties", () => {
    expect(rows).toHaveLength(3);
    const parts = cifLine(withParameter(fit, rows[0]!, { value: 0.01 })).trim().split(/\s+/);
    expect(parts[2]).not.toMatch(/\(/);
    expect(parts[3]).not.toMatch(/\(\d+\)/);
    expect(parts[4]).not.toMatch(/\(\d+\)/);
    expect(note(withParameter(fit, rows[0]!, { value: 0.01 }))).not.toMatch(/changed since the last fit/);
  });

  it("only the scale edited: the atom table says nothing of a change", () => {
    expect(note(withParameter(fit, "scale", { value: 2 }))).not.toMatch(/changed/);
  });
});

describe("6: a selective reset is an edit of those rows", () => {
  it("single crystal: the fit and its esds go", () => {
    const m = fitted(withParameter(singleCrystalPage(crystal(), data), "B_O1", { value: 1.2 }), { B_Mn1: 0.03, B_O1: 0.04 });
    const reset = withReset(m, ["B_O1"]);
    expect(reset.result).toBeNull();
    expect(shownEsds(reset.params, reset.result)).toEqual({});
    expect(shownEsds(reset.params, reset.result).B_O1).toBeUndefined();
    // Every row reset: the fit goes, as before.
    expect(withReset(m).result).toBeNull();
  });

  it("PDF: the same", () => {
    const demo = gata4se8PdfExample();
    const page = pdfPage(demo.structure, demo.pattern, { preset: { values: demo.refinedParams, fitRange: { min: 1.5, max: 6 } } });
    const moved = { ...page, params: page.params.map((p) => (p.id === "delta2" ? { ...p, value: p.value + 1 } : p)) };
    const m = { ...moved, result: fitOf(moved.params, { pdfScale: 0.01, delta2: 0.05 }) };
    const reset = pdfReset(m, ["delta2"]);
    expect(reset.result).toBeNull();
    expect(shownEsds(reset.params, reset.result)).toEqual({});
  });
});

describe("round 2", () => {
  it("2: a held row that was edited is edited: U_eq has no esd when a held U row moved", () => {
    const aniso = withAdpModel(singleCrystalPage(crystal(), data), true);
    const u = aniso.params.filter((p) => p.kind === "uAniso" && p.id.includes("O1")).map((p) => p.id);
    // The fit refined O1's U rows; then U11's row is held and raised by 0.012.
    const fit = fitted(aniso, Object.fromEntries(u.map((id) => [id, 0.005])));
    const held = { ...fit, params: fit.params.map((p) => (p.id === u[0] ? { ...p, fixed: true } : p)) };
    const edited = withParameter(held, u[0]!, { value: row(held, u[0]!).value + 0.012 });
    const ueq = (x: SingleCrystalPageModel): string => atomTable({ structure: pageView(x).refinedStructure, params: withEsds(x.params, x.result), bindings: pageView(x).bindings }, "singleCrystal").rows.find((r) => r.label === "O1")!.adp;
    expect(ueq(held)).toMatch(/\(\d+\)/);
    expect(ueq(edited)).not.toMatch(/\(/);
  });

  describe("3: a tie made after a fit on the powder page", () => {
    const one = crystal([parseSymmetryOperation("x,y,z"), parseSymmetryOperation("-x,-y,-z")], "P -1");
    const pattern = { id: "d", name: "d", xUnit: "twoTheta", radiation: { kind: "neutron", wavelength: 1.5 }, points: Array.from({ length: 200 }, (_, i) => ({ x: 20 + 0.4 * i, yObs: 100, sigma: 10 })) } as never;
    const page = withPattern(withStructure(emptyPage(), one), pattern, { name: "d", text: "" });
    const rows = page.session.powderParams.map((p) => (p.id === "B_Mn1" || p.id === "B_O1" || p.id === "scale" ? { ...p, fixed: false } : p));
    const fittedPage = { ...page, session: { ...page.session, powderParams: rows }, result: fitOf(rows, { B_Mn1: 0.03, B_O1: 0.05, scale: 0.2 }) };

    it("the follower takes the leader's value and the fit goes", () => {
      const tied = withPageParameterTies(fittedPage, { equal: ["B_Mn1", "B_O1"] });
      expect(tied.session.powderParams.find((p) => p.id === "B_O1")!.value).toBe(rows.find((p) => p.id === "B_Mn1")!.value);
      expect(withPageParameterTies(tied, { equal: ["B_Mn1", "B_O1"] })).toBe(tied);
      expect(withFixed(fittedPage.session, [{ id: "B_Mn1", fixed: false }])).toBe(fittedPage.session);
      expect(tied.result).toBeNull();
      expect(shownEsds(tied.session.powderParams, tied.result)).toEqual({});
    });

    it("5: the Copilot's test page clears the fit on resetting some rows or all", async () => {
      const { port } = sessionPort(fittedPage.session);
      expect(await port.refine()).toBeNull();
      expect(port.state().result).not.toBeNull();
      port.reset([port.state().parameters.find((p) => !p.expression && p.value !== p.initialValue)!.id]);
      expect(port.state().result).toBeNull();
      expect(await port.refine()).toBeNull();
      expect(port.state().result).not.toBeNull();
      port.reset();
      expect(port.state().result).toBeNull();
    }, 60_000);
  });
});
