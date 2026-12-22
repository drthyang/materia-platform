/**
 * Task 045 (the owner's decision, 2026-12-22): a constant-wavelength FullProf
 * `.irf` gives U V W X Y Z on one line, and the reader kept U, V, W only, so a
 * page loaded with one started from a Lorentzian X = 1 of its own. Now
 * FullProf's X (strain, × tanθ) is the page's Y, its Y (size, × 1/cosθ) the
 * page's X, each × 100 (degrees → centidegrees); a Z other than 0 is read and
 * named "Not used" (the page has no constant Lorentzian term). Invented files.
 */
import { describe, expect, it } from "vitest";
import { parseInstrumentFile } from "@/parsers/instrument";
import { IRF_GAUSSIAN_SENTENCE, IRF_LORENTZIAN_SENTENCE, IRF_SECOND_ROW_LINE, unusedNote } from "@/app/bankChoice";
import { agentInstrumentNotes } from "@/app/bankFollow";
import { instrumentProfileRow, microstructureRows } from "@/app/reportInputs";
import { parse_instrument } from "@/mcp/tools";
import { buildPowderSpec } from "@/app/powderSpec";
import { applyParameters } from "@/core/workflow/apply";
import { exampleStructure } from "@/examples/mn3ga";
import type { PowderPattern } from "@/core/diffraction/types";

const irf = (row: string): string => ["A made-up diffractometer", "JOBT NEUT", "WAVE 1.594 1.594 0.0", "!  U V W X Y Z", ` ${row}`].join("\n") + "\n";
const bankOf = (row: string) => parseInstrumentFile(irf(row)).banks[0]!;

describe("task 045: a constant-wavelength .irf's Lorentzian", () => {
  it("FullProf's X (strain) is the page's y, its Y (size) the page's x, × 100; Z on the extras where it is not 0", () => {
    const b = bankOf("0.25 -0.30 0.20 0.012 0.034 0.005");
    expect(b.parameters).toMatchObject({ kind: "constantWavelength", u: 0.25 * 1e4, v: -0.3 * 1e4, w: 0.2 * 1e4, x: 0.034 * 100, y: 0.012 * 100 });
    expect(b.extras.lorentzZ).toBe(0.005 * 100);
    expect(unusedNote(b, "isotropic", b.parameters)!.line).toBe("Not used: FullProf's Z = 0.005°. Read as FullProf's Res = 1: the file's widths are the instrument's.");
    const zeroZ = bankOf("0.25 -0.30 0.20 0.012 0.034 0");
    expect(zeroZ.extras.lorentzZ).toBeUndefined();
    expect(unusedNote(zeroZ, "isotropic", zeroZ.parameters)!.line).toBe("Read as FullProf's Res = 1: the file's widths are the instrument's.");
  });

  it("the page's Lorentzian width is FullProf's own, H_L = X·tanθ + Y/cosθ (degrees), at every angle", () => {
    const [X, Y] = [0.012, 0.034];
    const b = bankOf(`0.25 -0.30 0.20 ${X} ${Y} 0`);
    const pattern: PowderPattern = { id: "p", name: "p", xUnit: "twoTheta", radiation: { kind: "neutron", wavelength: 1.594 }, wavelength: 1.594, points: Array.from({ length: 1401 }, (_, i) => ({ x: 10 + i * 0.1, yObs: 1, sigma: 1 })) };
    const spec = buildPowderSpec(exampleStructure(), pattern, b.parameters);
    // A fresh load starts from the file's X and Y (it started from X = 1, Y = 0).
    expect(spec.params.find((p) => p.kind === "profileX")!.value).toBeCloseTo(Y * 100, 12);
    expect(spec.params.find((p) => p.kind === "profileY")!.value).toBeCloseTo(X * 100, 12);
    const a = applyParameters(exampleStructure(), spec.bindings, Object.fromEntries(spec.params.map((p) => [p.id, p.value])));
    for (const twoTheta of [20, 60, 100, 140]) {
      const t = (twoTheta / 2) * (Math.PI / 180);
      const page = (a.lorentzian!.x / Math.cos(t) + a.lorentzian!.y * Math.tan(t)) / 100;
      expect(page, `${twoTheta}°`).toBeCloseTo(X * Math.tan(t) + Y / Math.cos(t), 12);
    }
  });

  it("a row of three values gives no Lorentzian, and the page keeps its own start", () => {
    const b = parseInstrumentFile(["A made-up diffractometer", "JOBT NEUT", "WAVE 1.594 1.594 0.0", " 0.25 -0.30 0.20"].join("\n") + "\n").banks[0]!;
    expect(b.parameters).not.toHaveProperty("x");
    expect(b.parameters).not.toHaveProperty("y");
  });
});

describe("pull request 295, review round 1", () => {
  it("1: a comment after the row (FullProf's manual writes \"! U V W X Y Z\" there) does not lose the profile", () => {
    const b = bankOf("0.25 -0.30 0.20 0.012 0.034 0   ! U V W X Y Z");
    expect(b.parameters).toMatchObject({ u: 0.25 * 1e4, v: -0.3 * 1e4, w: 0.2 * 1e4, x: 0.034 * 100, y: 0.012 * 100 });
    expect(b.extras.gsasProfileNotRead).toBeUndefined();
  });

  it("2: a row of four values (no Y) gives no Lorentzian, as one of three", () => {
    const b = bankOf("0.21 -0.43 0.37 0.081");
    expect(b.parameters).toMatchObject({ u: 0.21 * 1e4 });
    expect(b.parameters).not.toHaveProperty("x");
    expect(b.parameters).not.toHaveProperty("y");
  });

  it("3, 4, 5: Z in the file's own letter, value and unit, on the card, the report, MCP and the Copilot; the X/Y convention; Res = 1", () => {
    const text = irf("0.25 -0.30 0.20 0.012 0.034 0.02");
    const b = parseInstrumentFile(text).banks[0]!;
    const note = unusedNote(b, "isotropic", b.parameters)!;
    expect(note.line).toBe("Not used: FullProf's Z = 0.02°. Read as FullProf's Res = 1: the file's widths are the instrument's.");
    expect(note.detail).toContain("FullProf's Z = 0.02°, a constant Lorentzian width, is read and not used: the page's Lorentzian has no constant term.");
    expect(note.detail).toContain("FullProf's Y (size, × 1/cosθ) as X and its X (strain, × tanθ) as Y, × 100.");
    // The report's row.
    const row = instrumentProfileRow(b.parameters, true, null, b)[0]!;
    expect(row.value).toContain("X 3.4, Y 1.2 (Lorentzian, centideg; GSAS-II's convention: FullProf's Y as X, its X as Y, × 100)");
    expect(row.value).toContain("Not used: FullProf's Z = 0.02°.");
    expect(row.value).toContain("Read as FullProf's Res = 1");
    // MCP.
    expect((parse_instrument({ text }) as { notUsed?: string }).notUsed).toBe("FullProf's Z = 0.02°, a constant Lorentzian width, is read and not used: the page's Lorentzian has no constant term.");
    // The Copilot (get_state's instrument notes).
    expect(agentInstrumentNotes({ name: "d1b.irf", text }, true, null, b.parameters)?.notUsed).toBe("FullProf's Z = 0.02°, a constant Lorentzian width, is read and not used: the page's Lorentzian has no constant term.");
    // A project saved before task 045 (no X, Y on its instrument): the report shows no X, Y; Z is still the file's.
    const { x: _x, y: _y, ...old } = b.parameters as { x?: number; y?: number } & typeof b.parameters;
    const oldRow = instrumentProfileRow(old as typeof b.parameters, true, null, b)[0]!;
    expect(oldRow.value).not.toContain("Lorentzian, centideg");
  });
});

describe("pull request 295, fix round 2", () => {
  it("2: U, V and W in each program's convention: the page's FWHM², FullProf's FWHM² in degrees², GSAS-II's of σ²", () => {
    const b = bankOf("0.25 -0.30 0.20 0.012 0.034 0");
    const detail = unusedNote(b, "isotropic", b.parameters)!.detail;
    expect(detail).toBe(`${IRF_GAUSSIAN_SENTENCE} ${IRF_LORENTZIAN_SENTENCE}`);
    expect(IRF_GAUSSIAN_SENTENCE).toBe("The page holds U, V and W as the Gaussian FWHM² in centidegrees²: FullProf's are FWHM² in degrees², so × 10⁴ (GSAS-II's U, V and W are of the variance σ², 8 ln 2 times smaller).");
    expect(detail).not.toContain("GSAS-II holds");
  });

  it("3: the X and Y words only where the page holds the file's X and Y (a project saved before 045, a row of four values)", () => {
    const b = bankOf("0.25 -0.30 0.20 0.012 0.034 0");
    const { x: _x, y: _y, ...old } = b.parameters as { x?: number; y?: number } & typeof b.parameters;
    const four = bankOf("0.21 -0.43 0.37 0.081");
    for (const [what, bank, held] of [["saved before 045", b, old as typeof b.parameters], ["four values", four, four.parameters]] as const) {
      const note = unusedNote(bank, "isotropic", held)!;
      expect(note.line, what).toBe("Read as FullProf's Res = 1: the file's U, V and W are the instrument's.");
      expect(note.detail, what).toBe(IRF_GAUSSIAN_SENTENCE);
      const row = instrumentProfileRow(held, true, null, bank)[0]!.value;
      expect(row, what).toContain("Read as FullProf's Res = 1: the file's U, V and W are the instrument's.");
      expect(row, what).not.toContain("Lorentzian");
    }
    // Where it holds them, as before.
    expect(unusedNote(b, "isotropic", b.parameters)!.line).toBe("Read as FullProf's Res = 1: the file's widths are the instrument's.");
  });

  it("4: one formatting, 10 figures: the report's X and Y, the microstructure rows' instrument X and Y, Z", () => {
    const b = bankOf("0.25 -0.30 0.20 0.012 0.034 0.0123456789012");
    expect(unusedNote(b, "isotropic", b.parameters)!.line).toBe("Not used: FullProf's Z = 0.0123456789°. Read as FullProf's Res = 1: the file's widths are the instrument's.");
    const row = (o: { id: string; kind: "profileX" | "profileY"; value: number }) => ({ ...o, label: o.id, initialValue: o.value, fixed: false });
    const params = [row({ id: "profX", kind: "profileX", value: 0.034 * 100 }), row({ id: "profY", kind: "profileY", value: 0.012 * 100 })];
    const result = { status: "converged", parameters: { profX: 3.4, profY: 1.2 }, esd: {} } as unknown as Parameters<typeof microstructureRows>[1];
    const rows = microstructureRows(params, result, 1.594);
    expect(rows.map((r) => r.value).join(" | ")).toContain("the instrument's X = 3.4, Y = 1.2 subtracted");
    expect(rows.map((r) => r.value).join(" | ")).not.toContain("3.4000000000000004");
  });

  it("5: a FullProf value outside the page's range starts at the nearest bound, and the card says so", () => {
    const cases: [string, Record<string, number>, string][] = [
      ["0.25 -0.30 0.20 0.012 -0.01 0", { x: 0, y: 0.012 * 100 }, "FullProf's Y = −0.01° is outside the page's range; X starts at 0."],
      ["0.25 -0.30 0.20 0.012 1.5 0", { x: 100, y: 0.012 * 100 }, "FullProf's Y = 1.5° is outside the page's range; X starts at 100."],
      ["0.25 -0.30 0.20 -0.6 0.034 0", { x: 0.034 * 100, y: -50 }, "FullProf's X = −0.6° is outside the page's range; Y starts at −50."],
    ];
    for (const [r, xy, line] of cases) {
      const b = bankOf(r);
      expect(b.parameters, r).toMatchObject(xy);
      expect(unusedNote(b, "isotropic", b.parameters)!.line, r).toBe(`Read as FullProf's Res = 1: the file's widths are the instrument's. ${line}`);
      // The rows start there, inside their bounds.
      const pattern: PowderPattern = { id: "p", name: "p", xUnit: "twoTheta", radiation: { kind: "neutron", wavelength: 1.594 }, points: [{ x: 10, yObs: 1 }, { x: 11, yObs: 1 }] };
      const spec = buildPowderSpec(exampleStructure(), pattern, b.parameters);
      for (const p of spec.params.filter((q) => q.kind === "profileX" || q.kind === "profileY")) expect(p.value >= p.min! && p.value <= p.max!, `${r} ${p.id}`).toBe(true);
      // MCP and the Copilot read the same line.
      expect((parse_instrument({ text: irf(r) }) as { notUsed?: string }).notUsed, r).toBe(line);
      expect(agentInstrumentNotes({ name: "d1b.irf", text: irf(r) }, true, null, b.parameters)?.notUsed, r).toBe(line);
    }
  });

  it("6: the second wavelength's profile row is not used, and said", () => {
    const text = ["A made-up X-ray diffractometer", "JOBT XRAY", "WAVE 1.5406 1.5444 0.5", "!  U V W X Y Z", " 0.004 -0.002 0.003 0.01 0.02 0", " 0.005 -0.003 0.004 0.01 0.02 0"].join("\n") + "\n";
    const b = parseInstrumentFile(text).banks[0]!;
    expect(b.parameters).toMatchObject({ u: 0.004 * 1e4, x: 2, y: 1 });
    expect(b.extras.secondWavelengthRow).toBe(true);
    expect(unusedNote(b, "isotropic", b.parameters)!.line).toBe(`Read as FullProf's Res = 1: the file's widths are the instrument's. ${IRF_SECOND_ROW_LINE}`);
    expect(IRF_SECOND_ROW_LINE).toBe("The second wavelength's profile row is not used.");
    // One wavelength, one row: nothing said.
    expect(bankOf("0.25 -0.30 0.20 0.012 0.034 0").extras.secondWavelengthRow).toBeUndefined();
  });
});

describe("pull request 295, after round 2: a minus sign for \"-\"", () => {
  it("Z, the report's X and Y, and the microstructure rows write −", () => {
    const b = bankOf("0.25 -0.30 0.20 -0.6 0.034 -0.01");
    expect(unusedNote(b, "isotropic", b.parameters)!.line).toBe("Not used: FullProf's Z = −0.01°. Read as FullProf's Res = 1: the file's widths are the instrument's. FullProf's X = −0.6° is outside the page's range; Y starts at −50.");
    const row = instrumentProfileRow(b.parameters, true, null, b)[0]!.value;
    expect(row).toContain("Y −50 (Lorentzian");
    // The Lorentzian and Z parts (U, V, W keep main's three decimals, as for every instrument file).
    expect(row.slice(row.indexOf(" · X "))).not.toMatch(/ -\d/);
  });
});

