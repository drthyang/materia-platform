/**
 * The classic GSAS `.prm` time-of-flight reader follows GSAS-II's scripting
 * reader, `GSASIIscriptable.load_iprms` (v5.11.0, checkout 46b3d7b), on three
 * points the owner decided on 2026-12-12 (THY-88 item 6c, PR #254 item 9):
 *
 * (a) Function 2 under the OLDER `PRCF` header gives the terms GSAS-II reads
 *     (GSASIIfiles.py:323–327: alpha and sig-1 from alp-1, beta-1 = 1/switch,
 *     beta-0 = 0), with GSAS-II's own warning shown. Under a `PRCF1` header:
 *     none, as before.
 * (b) A line with a `#` anywhere in it is skipped whole
 *     (GSASIIscriptable.py:585: `if '#' in line: continue`).
 * (c) A file with no final newline loses the last character of its last line
 *     (`Iparm[line[:12]] = line[12:-1]`): Zero 2.917 is read as 2.91. A
 *     deliberate match to GSAS-II. What the cut makes unreadable is refused.
 *
 * GSAS-II's own reading of the fixtures is in testSupport/gsasPrmReading.json
 * (its provenance says how it was made; the four fixtures of these points were
 * added on 2026-12-13 with the files already there read again, unchanged).
 * Synthetic files, invented numbers.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { GSAS2_FUNCTION_2_WARNING, parseInstrumentFile, parseInstrumentParameters, type InstrumentBank } from "@/parsers/instrument";
import type { PowderPattern } from "@/core/diffraction/types";
import { parseCif } from "@/parsers/cif";
import { buildPowderSpec, tofFileProfileOf } from "@/app/powderSpec";
import { buildPowderProblem } from "@/core/workflow/powder";
import { unusedNote } from "@/app/bankChoice";
import { fileProfileNote, prmWarningLine } from "@/app/tofWidthNote";
import { parse_instrument } from "@/mcp/tools";

const T = 10_000;
const DIR = "scripts/tof-profile/fixtures/gsas-prm";
const fixture = (name: string): string => readFileSync(`${DIR}/${name}`, "utf8");
interface G2Bank { readonly read: boolean; readonly inst?: Readonly<Record<string, number | string>>; readonly warning?: string; readonly error?: string }
const G2 = (JSON.parse(readFileSync("src/testSupport/gsasPrmReading.json", "utf8")) as { files: Record<string, Record<string, G2Bank>> }).files;
const only = (text: string): InstrumentBank => {
  const file = parseInstrumentFile(text);
  expect(file.banks.length).toBe(1);
  return file.banks[0]!;
};
const KEYS: readonly (readonly [string, string])[] = [["difC", "difC"], ["difA", "difA"], ["zero", "Zero"], ["alpha", "alpha"], ["beta0", "beta-0"], ["beta1", "beta-1"], ["sig1", "sig-1"], ["sig2", "sig-2"]];
/** Every calibration and profile key, the page's against GSAS-II's, to 1e-12. */
function expectAsGsas2(bank: InstrumentBank, g: G2Bank): void {
  const p = bank.parameters as unknown as Record<string, number | undefined>;
  for (const [field, key] of KEYS) {
    const want = g.inst![key] as number;
    expect(Math.abs((p[field] ?? 0) - want) <= 1e-12 * Math.max(1, Math.abs(want)), `${key}: page ${p[field] ?? 0}, GSAS-II ${want}`).toBe(true);
  }
}
/** A one-bank function-3 file whose last line is its ICONS record, ended as given. */
const endingWith = (icons: string, eol = "\n"): string => ["INS   HTYPE   PNTR", "INS  1BNKPAR  3 150", "INS  1PRCF1   3 8", "INS  1PRCF11  1 .02 .003 0", "INS  1PRCF12  100 2 0 0", `INS  1 ICONS  ${icons}`].join(eol);

describe("(a) function 2 under the older PRCF header: the terms GSAS-II's scripting reader takes, with its warning", () => {
  it("alpha and sig-1 are the file's alp-1, beta-1 is 1 over its switch, beta-0 and sig-2 are 0: GSAS-II's values", () => {
    const g = G2["f2_old_layout.prm"]!["1"]!;
    expect(g.inst).toMatchObject({ alpha: 0.05, "beta-0": 0, "beta-1": 1 / 0.9, "sig-1": 0.05, "sig-2": 0 });
    const b = only(fixture("f2_old_layout.prm"));
    expectAsGsas2(b, g);
    expect(b.parameters).toMatchObject({ alpha: 0.05, beta0: 0, beta1: 1 / 0.9, sig1: 0.05, profileProgram: "gsas" });
    expect((b.parameters as { sig2?: number }).sig2).toBeUndefined();
    expect(tofFileProfileOf(b.parameters)?.lorentzForm).toBe("gsas");
    // The two values taken are not among those read and not used; the rest are, by the GSAS manual's names.
    expect(b.extras.gsasUnused!.map((c) => c.name)).toEqual(["alp-0", "beta", "sig-0", "sig-1", "sig-2", "gam-0", "gam-1", "gam-2", "stec", "ptec", "difc", "difa", "zero"]);
  }, T);

  it("GSAS-II's warning is the bank's, in GSAS-II's words: the card's line, get_state and the report's line, parse_instrument", () => {
    const g = G2["f2_old_layout.prm"]!["1"]!;
    const b = only(fixture("f2_old_layout.prm"));
    expect(b.extras.gsasWarning).toBe(GSAS2_FUNCTION_2_WARNING);
    // GSAS-II prints it on two lines between asterisks.
    expect(g.warning).toBe("***WARNING gsas profile function #2 does not give valid GSAS-II diffractometer/profile coefficients *** you should request GSAS-II instparm file from Instrument responsible");
    for (const half of GSAS2_FUNCTION_2_WARNING.split("; ")) expect(g.warning).toContain(half);
    expect(prmWarningLine(b.extras.gsasWarning!)).toBe('GSAS-II warns: "gsas profile function #2 does not give valid GSAS-II diffractometer/profile coefficients; you should request GSAS-II instparm file from Instrument responsible".');
    const note = fileProfileNote(b.parameters, b)!;
    expect(note.line).toMatch(/^Profile as GSAS-II reads this GSAS file \(function 2\), held\. GSAS-II warns: "gsas profile function #2 does not give valid GSAS-II diffractometer\/profile coefficients; you should request GSAS-II instparm file from Instrument responsible"\. Sample rows start at /);
    expect(note.detail).toContain("The page takes from it exactly what GSAS-II's scripting reader (load_iprms) takes: alpha and sig-1 are both the file's alp-1, and beta-1 is 1 over the file's switch; beta-0 and sig-2 are 0.");
    expect(note.detail).toContain("The rows are therefore not a calibration of this bank's peak shape: ask the instrument scientist for a GSAS-II .instprm.");
    expect(note.detail).not.toContain("each the same function of d in both programs");
    expect(parse_instrument({ text: fixture("f2_old_layout.prm") }).warning).toBe(`GSAS-II warns: "${GSAS2_FUNCTION_2_WARNING}". The profile terms are GSAS-II's reading of the file and are not a calibration of the peak shape.`);
  }, T);

  it("the page built on it holds those rows and calculates a finite pattern", () => {
    const inst = only(fixture("f2_old_layout.prm")).parameters;
    if (inst.kind !== "tof") throw new Error("TOF expected");
    const structure = parseCif((JSON.parse(readFileSync("src/testSupport/gsasPrmPattern.json", "utf8")) as { provenance: { structure: { cif: string } } }).provenance.structure.cif, "si");
    const pattern = { id: "p", name: "p", xUnit: "tof", radiation: { kind: "neutron-tof" }, points: Array.from({ length: 400 }, (_, i) => ({ x: inst.difC * (0.7 + (2.6 * i) / 399), yObs: 100, sigma: 10 })) } as PowderPattern;
    const spec = buildPowderSpec(structure, pattern, inst, true, 1);
    const held = Object.fromEntries(spec.params.filter((r) => r.kind === "tofFileProfile").map((r) => [r.id, r.value]));
    expect(held).toMatchObject({ tof_alpha1: 0.05, tof_beta0: 0, tof_beta1: 1 / 0.9, tof_sig1: 0.05 });
    const y = buildPowderProblem(structure, pattern, spec.params, spec.bindings, spec.profile).calculate(Object.fromEntries(spec.params.map((r) => [r.id, r.value])));
    expect(y.every(Number.isFinite)).toBe(true);
  }, 30_000);

  it("under a PRCF1 header: no profile term and no warning, as GSAS-II and as before", () => {
    expect(G2["f2_one_bank.prm"]!["1"]!.inst!.alpha).toBeUndefined();
    const b = only(fixture("f2_one_bank.prm"));
    expect((b.parameters as { profileProgram?: string }).profileProgram).toBeUndefined();
    expect(b.extras.gsasWarning).toBeUndefined();
    expect(unusedNote(b, undefined)!.line).toBe("Not used: the file's TOF profile (GSAS function 2).");
    expect("warning" in parse_instrument({ text: fixture("f2_one_bank.prm") })).toBe(false);
    // Nor for any other function.
    expect(only(fixture("f3_old_layout.prm")).extras.gsasWarning).toBeUndefined();
  }, T);

  it("switch = 0: GSAS-II divides by it and fails; the page takes no profile and says why, never Infinity", () => {
    expect(G2["f2_old_zero_switch.prm"]!["1"]).toEqual({ read: false, error: "ZeroDivisionError: float division by zero" });
    const b = only(fixture("f2_old_zero_switch.prm"));
    expect(b.parameters).toEqual({ kind: "tof", difC: 22585.8, difA: -2.5, zero: -1.2 });
    expect(b.extras.gsasProfileNotRead).toBe("PRCF 1 switch is 0.000000E+00, and GSAS function 2's beta-1 is taken as 1 over it, which is not a finite number");
    expect(b.extras.gsasWarning).toBeUndefined();
    expect(unusedNote(b, undefined)!.line).toMatch(/^Bank 1 profile not read: PRCF 1 switch is 0\.000000E\+00/);
  }, T);
});

describe("(b) a line with a # anywhere in it is skipped whole", () => {
  it("the fixture: a later ICONS and PRCF12 line, each with a trailing # comment, do not replace the earlier ones (GSAS-II's values)", () => {
    const text = fixture("hash_in_line.prm");
    expect(text).toContain("INS  1 ICONS  99999.00     9.000     9.000   # an older calibration");
    const g = G2["hash_in_line.prm"]!["1"]!;
    expect(g.inst).toMatchObject({ difC: 22585.8, Zero: -1.2, "sig-1": 162.3, "sig-2": -3.9 });
    const b = only(text);
    expectAsGsas2(b, g);
    expect(b.texts.get("ICONS")).toBe("22585.80    -2.500    -1.200");
  }, T);

  it("a record's only line with a # in it is no record: the bank's ICONS is then missing, and said so", () => {
    const text = ["INS   HTYPE   PNTR", "INS  1 ICONS  20000 0 0  # bank 1", "INS  1BNKPAR  3 150", "INS  2 ICONS  21000 0 0", ""].join("\n");
    const file = parseInstrumentFile(text);
    expect(file.banks.map((b) => b.bank)).toEqual([2]);
    expect(file.unread).toEqual([{ bank: 1, record: "ICONS", reason: "ICONS is missing (the bank has BNKPAR)" }]);
    // A # at the start of a line, as before; and the same file without the # is two banks.
    expect(parseInstrumentFile(text.replace("  # bank 1", "")).banks.map((b) => b.bank)).toEqual([1, 2]);
    expect(parseInstrumentFile(`# INS  3 ICONS  1 2 3\n${text}`).banks.map((b) => b.bank)).toEqual([2]);
  }, T);
});

describe("(c) a file with no final newline loses the last character of its last line, as in GSAS-II", () => {
  it("the fixture: Zero 2.917 on the last line is read as 2.91 (GSAS-II's value)", () => {
    const text = fixture("no_final_newline.prm");
    expect(text.endsWith("2.917")).toBe(true);
    const g = G2["no_final_newline.prm"]!["1"]!;
    expect(g.inst!.Zero).toBe(2.91);
    const b = only(text);
    expectAsGsas2(b, g);
    expect(b.parameters).toMatchObject({ zero: 2.91 });
    // The same file ended with a newline (LF, CRLF or CR) is read whole.
    for (const eol of ["\n", "\r\n", "\r"]) expect(only(text + eol).parameters, JSON.stringify(eol)).toMatchObject({ zero: 2.917 });
  }, T);

  it("only the last line, only without a final newline, whatever the line ends are", () => {
    for (const eol of ["\n", "\r\n", "\r"]) {
      expect(parseInstrumentParameters(endingWith("20000 1.5 2.917", eol)), JSON.stringify(eol)).toMatchObject({ difC: 20000, difA: 1.5, zero: 2.91, sig1: 100, sig2: 2 });
      expect(parseInstrumentParameters(endingWith("20000 1.5 2.917", eol) + eol), JSON.stringify(eol)).toMatchObject({ zero: 2.917 });
    }
    // A last line that is a profile row: its last value loses a digit; the lines before it are whole.
    const lastRow = ["INS   HTYPE   PNTR", "INS  1 ICONS  20000 1.5 2.917", "INS  1PRCF1   3 8", "INS  1PRCF11  1 .02 .003 0", "INS  1PRCF12  100 2.75"].join("\n");
    expect(parseInstrumentParameters(lastRow)).toMatchObject({ zero: 2.917, sig1: 100, sig2: 2.7 });
  }, T);

  it("what the cut makes unreadable is refused with its record named, never completed and never NaN", () => {
    // The third value gone: GSAS-II fails on the record (the fixture); the page refuses the bank.
    expect(G2["no_final_newline_cut.prm"]!["1"]).toEqual({ read: false, error: "IndexError: list index out of range" });
    expect(() => parseInstrumentFile(fixture("no_final_newline_cut.prm"))).toThrow("GSAS .prm: bank 1 not read: ICONS has 2 values where difC, difA and Zero are expected");
    expect(() => parseInstrumentFile(endingWith("20000 0 5"))).toThrow("bank 1 not read: ICONS has 2 values where difC, difA and Zero are expected");
    // An exponent cut to "1E+", and a D exponent cut to "1D+".
    expect(() => parseInstrumentFile(endingWith("20000 0 1E+5"))).toThrow('bank 1 not read: ICONS Zero "1E+" is not a number');
    expect(() => parseInstrumentFile(endingWith("20000 0 1D+0"))).toThrow('bank 1 not read: ICONS Zero "1D+" is not a number');
    // A profile term cut the same way: the calibration alone, and why.
    const cutTerm = ["INS   HTYPE   PNTR", "INS  1 ICONS  20000 0 0", "INS  1PRCF1   3 8", "INS  1PRCF11  1 .02 .003 0", "INS  1PRCF12  100 2e1"].join("\n");
    const b = only(cutTerm);
    expect(b.parameters).toEqual({ kind: "tof", difC: 20000, difA: 0, zero: 0 });
    expect(b.extras.gsasProfileNotRead).toBe('PRCF12 sig-2 "2e" is not a number');
    // Every number that does come out is finite.
    for (const text of [fixture("no_final_newline.prm"), cutTerm, endingWith("20000 1.5 2.917")]) {
      const p = parseInstrumentFile(text).banks[0]!.parameters as unknown as Record<string, unknown>;
      expect(Object.values(p).filter((v) => typeof v === "number").every((v) => Number.isFinite(v))).toBe(true);
    }
  }, T);
});
