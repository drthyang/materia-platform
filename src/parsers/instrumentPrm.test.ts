/**
 * The classic GSAS `.prm` time-of-flight reader (THY-88 item 6c) against
 * GSAS-II's own reading of the same files.
 *
 * The files are synthetic (scripts/tof-profile/fixtures/gsas-prm, invented
 * numbers), one per TOF profile function GSAS-II's reader knows, in both of
 * the PRCF layouts it reads, and a three-bank file. What GSAS-II makes of each
 * is in testSupport/gsasPrmReading.json, written by GSAS-II v5.11.0 (tag 5849,
 * checkout 46b3d7b): GSASIIscriptable.load_iprms(path, reader, bank) →
 * GSASIIfiles.SetPowderInstParms, bank None for a one-bank file and 1 … N for
 * the three-bank one (the command is in the file's provenance).
 *
 * GSAS-II's mapping, PRCF coefficient (1-based, four to a PRCF1c row) → key,
 * by profile function (GSASIIfiles.SetPowderInstParms):
 *   1    alpha ← 2 (alp-1), beta-0 ← 3, beta-1 ← 4, sig-1 ← 6, sig-2 ← 7
 *   3, 5 alpha ← 1 (alp),   beta-0 ← 2, beta-1 ← 3, sig-1 ← 5, sig-2 ← 6
 *   4    alpha ← 1 (alp),   beta-0 ← 2, beta-1 ← 3, sig-1 ← 4
 *   every other key of the bank (difB, beta-q, sig-0, sig-q, X, Y, Z) is 0.
 * The names are the GSAS manual's (26 Sept 2004, "TOF profile functions");
 * the terms read keep their definitions (α = alp/d, β = bet-0 + bet-1/d⁴,
 * σ² = … + sig-1·d² + sig-2·d⁴), which are GSAS-II's.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { defaultInstrumentBank, instrumentBank, parseInstrumentFile, parseInstrumentParameters, type InstrumentBank } from "@/parsers/instrument";
import { tofFileProfileOf } from "@/app/powderSpec";
import { instrumentBankOptions, openingInstrumentBank, unusedNote } from "@/app/bankChoice";
import { parse_instrument } from "@/mcp/tools";
import { fileProfileNote } from "@/app/tofWidthNote";

const T = 10_000;
const DIR = "scripts/tof-profile/fixtures/gsas-prm";
const prm = (name: string): string => readFileSync(`${DIR}/${name}`, "utf8");

interface G2Bank {
  readonly read: boolean;
  readonly inst?: Readonly<Record<string, number | string>>;
  readonly pdabc?: readonly (readonly number[])[];
  readonly itype?: string;
  readonly sampleAzimuth?: number;
  readonly warning?: string;
}
const G2 = JSON.parse(readFileSync("src/testSupport/gsasPrmReading.json", "utf8")) as { files: Record<string, Record<string, G2Bank>> };

/** GSAS-II's key of each TOF field of the app. */
const KEYS: readonly (readonly [string, string])[] = [
  ["difC", "difC"], ["difA", "difA"], ["difB", "difB"], ["zero", "Zero"], ["alpha", "alpha"],
  ["beta0", "beta-0"], ["beta1", "beta-1"], ["betaQ", "beta-q"],
  ["sig0", "sig-0"], ["sig1", "sig-1"], ["sig2", "sig-2"], ["sigQ", "sig-q"],
  ["gamX", "X"], ["gamY", "Y"], ["gamZ", "Z"],
];
/** The profile terms GSAS-II takes from the file, by function (the mapping above). */
const TAKEN: Readonly<Record<number, readonly string[]>> = {
  1: ["alpha", "beta0", "beta1", "sig1", "sig2"],
  // Under the older PRCF header only (GSASIIfiles.py:323–327): alpha and sig-1 from alp-1, beta-1 = 1/switch, and beta-0 GSAS-II's own 0.
  2: ["alpha", "beta0", "beta1", "sig1"],
  3: ["alpha", "beta0", "beta1", "sig1", "sig2"],
  4: ["alpha", "beta0", "beta1", "sig1"],
  5: ["alpha", "beta0", "beta1", "sig1", "sig2"],
};
const PROFILE_FIELDS = ["alpha", "alpha0", "beta0", "beta1", "betaQ", "sig0", "sig1", "sig2", "sigQ", "gamX", "gamY", "gamZ"];

const close = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-12 * Math.max(1, Math.abs(b));

/** The function number of a fixture, from the header record of its first profile set. */
function functionOf(text: string, bank: number): number {
  const head = text.split(/\r?\n/).find((l) => l.startsWith(`INS${String(bank).padStart(3)}PRCF1 `) || l.startsWith(`INS${String(bank).padStart(3)}PRCF  `))!;
  return parseInt(head.slice(12).trim().split(/\s+/)[0]!, 10);
}

/** Every key GSAS-II reads, against the app's bank: the value, or 0 where the app has no term. */
function expectAsGsas2(bank: InstrumentBank, g2: G2Bank): void {
  const inst = g2.inst!;
  const p = bank.parameters as unknown as Record<string, number | undefined>;
  expect(bank.parameters.kind).toBe("tof");
  for (const [field, key] of KEYS) {
    const want = inst[key] as number;
    const got = p[field] ?? 0;
    expect(close(got, want), `${key}: app ${got}, GSAS-II ${want}`).toBe(true);
  }
  // The bank angle and the flight path where the .instprm reader puts them.
  expect(close(bank.extras.twoTheta!, inst["2-theta"] as number)).toBe(true);
  expect(close(bank.extras.flightPath!, inst.fltPath as number)).toBe(true);
  expect(bank.type).toBe(inst.Type);
  expect(bank.format).toBe("prm");
}

describe("classic GSAS .prm, time of flight: every key GSAS-II reads, with GSAS-II's value", () => {
  const cases = Object.entries(G2.files).flatMap(([file, banks]) =>
    Object.entries(banks).filter(([, g]) => g.read && g.inst!.alpha !== undefined).map(([bank, g]) => ({ file, bank: Number(bank), g })));

  it("covers functions 1, 3, 4, 5 and a tabulated one, in both PRCF layouts, and three banks of one file", () => {
    expect(cases.map((c) => `${c.file}|${c.bank}`)).toEqual([
      "f1_old_layout.prm|1", "f1_one_bank.prm|1", "f2_old_layout.prm|1", "f3_incident.prm|1", "f3_no_fpath.prm|1", "f3_old_layout.prm|1",
      "f3_one_bank.prm|1", "f4_one_bank.prm|1", "f5_one_bank.prm|1", "fm3_table.prm|1", "hash_in_line.prm|1", "no_final_newline.prm|1",
      "three_banks.prm|1", "three_banks.prm|2", "three_banks.prm|3",
    ]);
  }, T);

  for (const { file, bank, g } of Object.entries(G2.files).flatMap(([file, banks]) => Object.entries(banks).map(([bank, g]) => ({ file, bank: Number(bank), g })))) {
    if (!g.read || g.inst!.alpha === undefined) continue;
    const fn = Math.abs(functionOf(prm(file), bank));
    it(`${file}, bank ${bank} (function ${fn}): GSAS-II's values to 1e-12, and only the terms it takes from the file`, () => {
      const read = instrumentBank(parseInstrumentFile(prm(file)), bank)!;
      expect(read.bank).toBe(bank);
      expectAsGsas2(read, g);
      const p = read.parameters as unknown as Record<string, number | undefined>;
      // New rows only for the terms the file gives: the others are absent, not 0.
      expect(PROFILE_FIELDS.filter((f) => p[f] !== undefined).sort()).toEqual([...TAKEN[fn]!].sort());
      expect(read.parameters.kind === "tof" && read.parameters.profileProgram).toBe("gsas");
      expect(tofFileProfileOf(read.parameters)?.lorentzForm).toBe("gsas");
      expect(read.extras.gsasFunction).toBe(functionOf(prm(file), bank));
    }, T);
  }

  it("the azimuth is the file's DETAZM, as GSAS-II puts it on the sample (not used in the calculation)", () => {
    expect(parseInstrumentFile(prm("f3_one_bank.prm")).banks[0]!.extras.azimuth).toBe(G2.files["f3_one_bank.prm"]!["1"]!.inst!.Azimuth);
    // Function 1 with a PRCF1 header: GSAS-II's instrument Azimuth is 0 whatever DETAZM says; its sample Azimuth is DETAZM.
    const f1 = G2.files["f1_one_bank.prm"]!["1"]!;
    expect([f1.inst!.Azimuth, f1.sampleAzimuth]).toEqual([0, 7.5]);
    expect(parseInstrumentFile(prm("f1_one_bank.prm")).banks[0]!.extras.azimuth).toBe(7.5);
    expect(parseInstrumentFile(prm("f4_one_bank.prm")).banks[0]!.extras.azimuth).toBeUndefined();
  }, T);
});

describe("classic GSAS .prm: what the profile does not take is read and named", () => {
  it("function 3: sig-0, the Lorentzian gam-0, gam-1, gam-2 and the sample terms, by the GSAS manual's names", () => {
    const e = parseInstrumentFile(prm("f3_one_bank.prm")).banks[0]!.extras;
    expect(e.gsasUnused).toEqual([
      { name: "sig-0", value: 4.7 }, { name: "gam-0", value: 0.31 }, { name: "gam-1", value: 2.7 }, { name: "gam-2", value: 0.45 },
      { name: "g1ec", value: 0.11 }, { name: "g2ec", value: 0.07 }, { name: "gsf", value: 0.03 },
      { name: "rstr", value: 0.5 }, { name: "rsta", value: 0.2 }, { name: "rsca", value: 0.1 },
      { name: "L11", value: 0.011 }, { name: "L22", value: 0.012 }, { name: "L33", value: 0.013 },
      { name: "L12", value: 0.014 }, { name: "L13", value: 0.015 }, { name: "L23", value: 0.016 },
    ]);
  }, T);

  it("function 1: alp-0 and sig-0 among them; function 4: sig-2 and gam-2", () => {
    const f1 = parseInstrumentFile(prm("f1_one_bank.prm")).banks[0]!.extras.gsasUnused!;
    expect(f1.slice(0, 2)).toEqual([{ name: "alp-0", value: 0.37 }, { name: "sig-0", value: 6.1 }]);
    expect(f1.map((c) => c.name)).toEqual(["alp-0", "sig-0", "s1ec", "s2ec", "rstr", "rsta", "rsca"]);
    const f4 = parseInstrumentFile(prm("f4_one_bank.prm")).banks[0]!.extras.gsasUnused!;
    expect(f4.slice(0, 2)).toEqual([{ name: "sig-2", value: 7.7 }, { name: "gam-2", value: 0.62 }]);
    expect(f4.map((c) => c.name)).toEqual(["sig-2", "gam-2", "g2ec", "gsf", "rstr", "rsta", "rsca", "eta", "coefficient 13", "coefficient 14"]);
  }, T);

  it("a tabulated function (−3): the function-3 terms as GSAS-II reads them, and the PAB table named, not read", () => {
    const b = parseInstrumentFile(prm("fm3_table.prm")).banks[0]!;
    expect(G2.files["fm3_table.prm"]!["1"]!.pdabc!.length).toBe(4);
    expect(b.extras.pdabc).toBe(true);
    expect(b.extras.gsasFunction).toBe(-3);
  }, T);

  it("an incident-spectrum function, which GSAS-II divides the data by on import, is named, not applied", () => {
    expect(G2.files["f3_incident.prm"]!["1"]!.itype).toBe("Exponential");
    expect(parseInstrumentFile(prm("f3_incident.prm")).banks[0]!.extras.incidentSpectrum).toBe(1);
    expect(parseInstrumentFile(prm("f3_one_bank.prm")).banks[0]!.extras.incidentSpectrum).toBeUndefined();
  }, T);

  it("a second profile set (PRCF2) is counted and not read: the first set is the bank's", () => {
    expect(instrumentBank(parseInstrumentFile(prm("three_banks.prm")), 1)!.extras.otherProfileSets).toBe(1);
    expect(instrumentBank(parseInstrumentFile(prm("three_banks.prm")), 2)!.extras.otherProfileSets).toBeUndefined();
  }, T);
});

describe("classic GSAS .prm: function 2 (Ikeda–Carpenter) under a PRCF1 header is not a function of this page", () => {
  it("the calibration as GSAS-II reads it; no profile term, so the page's own profile starts from its seeds", () => {
    // Under the older PRCF header GSAS-II takes three terms and warns: the loop above checks them (f2_old_layout.prm).
    for (const file of ["f2_one_bank.prm"]) {
      const g = G2.files[file]!["1"]!;
      const b = parseInstrumentFile(prm(file)).banks[0]!;
      const p = b.parameters;
      if (p.kind !== "tof") throw new Error("TOF expected");
      for (const [field, key] of [["difC", "difC"], ["difA", "difA"], ["zero", "Zero"]] as const) expect(close(p[field] ?? 0, g.inst![key] as number), key).toBe(true);
      expect(PROFILE_FIELDS.filter((f) => (p as unknown as Record<string, unknown>)[f] !== undefined)).toEqual([]);
      expect(p.profileProgram).toBeUndefined();
      expect(tofFileProfileOf(p)).toBeNull();
      expect(b.extras.gsasFunction).toBe(2);
      expect(b.extras.gsasUnused!.map((c) => c.name)).toEqual(["alp-0", "alp-1", "beta", "switch", "sig-0", "sig-1", "sig-2", "gam-0", "gam-1", "gam-2", "stec", "ptec", "difc", "difa", "zero"]);
      expect(close(b.extras.twoTheta!, g.inst!["2-theta"] as number)).toBe(true);
      expect(close(b.extras.flightPath!, g.inst!.fltPath as number)).toBe(true);
    }
    // GSAS-II: no profile keys with a PRCF1 header; with the older header it reads three and warns that function 2 gives no valid GSAS-II coefficients.
    expect(G2.files["f2_one_bank.prm"]!["1"]!.inst!.alpha).toBeUndefined();
    expect(G2.files["f2_old_layout.prm"]!["1"]!.warning).toContain("profile function #2");
    expect(G2.files["f2_old_layout.prm"]!["1"]!.inst).toMatchObject({ alpha: 0.05, "beta-0": 0, "beta-1": 1 / 0.9, "sig-1": 0.05, "sig-2": 0 });
  }, T);

  it("the Instrument card names it as read and not used", () => {
    const note = unusedNote(parseInstrumentFile(prm("f2_one_bank.prm")).banks[0]!, undefined)!;
    expect(note.line).toBe("Not used: the file's TOF profile (GSAS function 2).");
    expect(note.detail).toContain("GSAS profile function 2");
  }, T);
});

describe("classic GSAS .prm: several banks, chosen as the .instprm's are", () => {
  const text = prm("three_banks.prm");

  it("every bank of the file, numbered by its INS records; opens on the lowest, or on the data's bank", () => {
    const file = parseInstrumentFile(text);
    expect(file.banks.map((b) => b.bank)).toEqual([1, 2, 3]);
    expect(defaultInstrumentBank(file).bank).toBe(1);
    expect(defaultInstrumentBank(file, 3).bank).toBe(3);
    expect(openingInstrumentBank(file, { bank: 2 }).bank).toBe(2);
    expect(instrumentBankOptions(file)!.map((o) => o.label)).toEqual(["Bank 1 · 2θ 90° · difC 22586", "Bank 2 · 2θ 150° · difC 6106", "Bank 3 · 2θ 63° · difC 9132"]);
    const two = parseInstrumentParameters(text, 2);
    expect(two.kind === "tof" && two.difC).toBe(6106.25);
    expect(() => parseInstrumentParameters(text, 4)).toThrow(/Bank 4 not found/);
  }, T);

  it("parse_instrument says which bank it read and which the file holds", () => {
    expect(parse_instrument({ text, bank: 3 }).fileBanks).toEqual({ read: 3, inFile: [1, 2, 3] });
    expect(parse_instrument({ text }).fileBanks).toEqual({ read: 1, inFile: [1, 2, 3] });
  }, T);
});

describe("classic GSAS .prm: records GSAS-II needs and the file lacks", () => {
  it("no FPATH1: the flight path is GSAS-II's, 20 m plus the bank's distance", () => {
    const g = G2.files["f3_no_fpath.prm"]!["1"]!;
    expect(g.inst!.fltPath).toBeCloseTo(23.183, 12);
    expect(close(parseInstrumentFile(prm("f3_no_fpath.prm")).banks[0]!.extras.flightPath!, g.inst!.fltPath as number)).toBe(true);
  }, T);

  it("no BNKPAR: GSAS-II reads nothing; the page reads the calibration and the profile, without angle or flight path", () => {
    expect(G2.files["f3_no_bnkpar.prm"]!["1"]!.read).toBe(false);
    const b = parseInstrumentFile(prm("f3_no_bnkpar.prm")).banks[0]!;
    const ref = parseInstrumentFile(prm("f3_one_bank.prm")).banks[0]!;
    expect(b.parameters).toEqual(ref.parameters);
    expect(b.extras.twoTheta).toBeUndefined();
    expect(b.extras.flightPath).toBeUndefined();
  }, T);

  it("a calibration alone (no PRCF): difC, difA, Zero, and no profile, as before", () => {
    const p = parseInstrumentParameters(["INS   BANK      1", "INS   HTYPE   PNTR", "INS  1 ICONS   22585.74      3.915      -1.200"].join("\n"));
    expect(p).toEqual({ kind: "tof", difC: 22585.74, difA: 3.915, zero: -1.2 });
    // An ICONS record out of GSAS's columns (hand-edited): its calibration still, as before; no bank number.
    const off = parseInstrumentFile(["INS   BANK      1", "INS   HTYPE   PNTR", "INS  1  ICONS   22585.74      3.915      -1.200"].join("\n")).banks;
    expect(off.map((b) => [b.bank, b.parameters])).toEqual([[null, { kind: "tof", difC: 22585.74, difA: 3.915, zero: -1.2 }]]);
  }, T);
});

describe("classic GSAS .prm: what the Instrument card and get_state say", () => {
  const noteOf = (file: string, bank = 1) => {
    const b = instrumentBank(parseInstrumentFile(prm(file)), bank)!;
    return fileProfileNote(b.parameters, b)!;
  };

  it("function 3: GSAS-II's reading, held, and the file's other terms named as read and not used", () => {
    const note = noteOf("f3_one_bank.prm");
    expect(note.line).toBe("Profile as GSAS-II reads this GSAS file (function 3), held. Sample rows start at GSAS-II's defaults for a new phase (Lorentzian microstrain 1000, size 1 µm), as GSAS-II starts them. Not used: sig-0, gam-0, gam-1, gam-2; 12 sample terms.");
    expect(note.detail).toContain("It is read as GSAS-II reads it: alpha is the file's alp, beta-0 is the file's bet-0, beta-1 is the file's bet-1, sig-1 is the file's sig-1 and sig-2 is the file's sig-2, each the same function of d in both programs");
    expect(note.detail).toContain("The file's sig-0 = 4.7, gam-0 = 0.31, gam-1 = 2.7 and gam-2 = 0.45 are read and not used, as GSAS-II reads this file.");
    expect(note.detail).toContain("Its sample terms (g1ec, g2ec, gsf, rstr, rsta, rsca, L11, L22, L33, L12, L13, L23) are read and not used");
    expect(note.detail).toContain("The bank's 2θ and flight path (BNKPAR, FPATH1) and its azimuth (DETAZM) are read and not used in the calculation.");
    // Nothing of an .instprm's wording that would be untrue here.
    expect(note.detail).not.toContain("Every profile term of the file is used as read");
  }, T);

  it("function 1 names alp-0; function 4 has no sig-2 in its σ²; the table, the incident spectrum and a second set are named", () => {
    expect(noteOf("f1_one_bank.prm").line).toContain("Not used: alp-0, sig-0; 5 sample terms.");
    expect(noteOf("f1_one_bank.prm").detail).toContain("alpha is the file's alp-1");
    expect(noteOf("f4_one_bank.prm").detail).toContain("σ² = sig-1·d².");
    expect(noteOf("f4_one_bank.prm").line).toContain("Not used: sig-2, gam-2; 8 sample terms.");
    expect(noteOf("fm3_table.prm").line).toContain("; the tabulated profile.");
    expect(noteOf("fm3_table.prm").detail).toContain("GSAS profile function 3 with a tabulated profile");
    expect(noteOf("f3_incident.prm").line).toContain("; the incident spectrum.");
    expect(noteOf("f3_incident.prm").detail).toContain("The incident-spectrum function (ITYP 1) is not applied");
    expect(noteOf("three_banks.prm", 1).detail).toContain("other profile sets for this bank (PRCF2 …) are not read");
    expect(noteOf("three_banks.prm", 2).detail).not.toContain("PRCF2");
  }, T);
});
