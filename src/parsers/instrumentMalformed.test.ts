/**
 * A GSAS-II `.instprm`, a FullProf `.irf` and a constant-wavelength GSAS `.prm`
 * with a value that is not a plain, finite number (THY-133). The rule is the
 * time-of-flight `.prm` reader's (instrumentPrmMalformed.test.ts): a value is
 * read whole or refused, never cut short, replaced or passed over, and what is
 * refused is named with its reason.
 *  - A value the calculation places the peaks or sets the intensities with
 *    (difC, difA, difB, Zero; the wavelengths, their ratio, the polarization):
 *    the bank is not read. The file's other banks are; a file with no readable
 *    bank is refused.
 *  - A profile term: no profile is assembled from the rest. The bank is its
 *    calibration alone.
 *  - Any other value the reader takes: left out and named.
 *
 * Synthetic files, invented numbers. Each expected value is read off the file's
 * text by hand.
 */
import { describe, expect, it } from "vitest";
import { parseInstrumentFile, parseInstrumentParameters, type InstrumentBank } from "@/parsers/instrument";
import { bankAdvice, instrumentBankOptions, matchingInstrumentBank, unreadBanksNote, unusedNote } from "@/app/bankChoice";
import { fileProfileNote } from "@/app/tofWidthNote";
import { tofFileProfileOf } from "@/app/powderSpec";
import { parse_instrument } from "@/mcp/tools";
import { FIVE_BANK_INSTPRM, IRF_NPROF10, IRF_TWO_BANKS, IRF_ZD2TOT, SEMICOLON_CW_INSTPRM, SEMICOLON_TOF_INSTPRM } from "@/testSupport/instprmFixtures";

const FWHM2 = 8 * Math.log(2);
const only = (text: string): InstrumentBank => {
  const file = parseInstrumentFile(text);
  expect(file.banks).toHaveLength(1);
  expect(file.unread).toBeUndefined();
  return file.banks[0]!;
};
/** A copy of `text` with one piece replaced; the piece must be there. */
const swap = (text: string, from: string, to: string): string => {
  expect(text).toContain(from);
  return text.replace(from, to);
};
/** Every number inside a value. */
const numbersIn = (x: unknown): number[] => (typeof x === "number" ? [x] : x instanceof Map ? [] : x !== null && typeof x === "object" ? Object.values(x).flatMap(numbersIn) : []);

const TOF_PROFILE = ["alpha", "beta0", "beta1", "betaQ", "sig0", "sig1", "sig2", "sigQ", "gamX", "gamY", "gamZ", "alpha0", "profileProgram"];

describe("GSAS-II .instprm: the calibration", () => {
  it("difC:2D+4 is refused, not read as 2", () => {
    expect(() => parseInstrumentFile("Type:PNT\ndifC:2D+4\ndifA:1.5\nZero:0.5\n"))
      .toThrow('GSAS-II .instprm: difC "2D+4" has a Fortran D exponent, which is not read (write 2E+4)');
    // Written as the message says, it is 2 × 10⁴.
    expect(only("Type:PNT\ndifC:2E+4\ndifA:1.5\nZero:0.5\n").parameters).toMatchObject({ kind: "tof", difC: 20000, difA: 1.5, zero: 0.5 });
  });

  it("whatever is not a whole plain number is refused with its key and its text, in every calibration value", () => {
    const said: readonly (readonly [string, string])[] = [
      ["1D+0", 'has a Fortran D exponent, which is not read (write 1E+0)'],
      ["1e309", "is not a finite number"],
      ["12abc", "is not a number"],
      ["12 34", "is not a number"],
      ["nan", "is not a number"],
      ["1,5", "is not a number"],
      ["5.0 us", "is not a number"],
      ["1.5E", "is not a number"],
    ];
    for (const key of ["difC", "difA", "difB", "Zero"]) {
      for (const [value, why] of said) {
        const lines = new Map([["Type", "PNT"], ["difC", "20000.0"], ["difA", "1.5"], ["difB", "0.0"], ["Zero", "0.5"]]).set(key, value);
        expect(() => parseInstrumentFile([...lines].map(([k, v]) => `${k}:${v}`).join("\n")), `${key}:${value}`).toThrow(`GSAS-II .instprm: ${key} "${value}" ${why}`);
      }
    }
    expect(() => parseInstrumentFile("Type:PNT\ndifC:20000.0\nZero:\n")).toThrow("GSAS-II .instprm: Zero has no value");
  });

  it("difC of zero or below is refused", () => {
    for (const v of ["0", "0.0", "-22585.8"]) expect(() => parseInstrumentFile(`Type:PNT\ndifC:${v}\n`), v).toThrow(`GSAS-II .instprm: difC "${v}" is not above 0`);
  });

  it("of a key given twice the last counts, readable or not", () => {
    expect(only("difC:20000\ndifC:21000\n").parameters).toMatchObject({ difC: 21000 });
    expect(() => parseInstrumentFile("difC:20000\ndifC:2D+4\n")).toThrow('difC "2D+4"');
  });

  it("one bank of several: it is named with its reason, and the others are read as they stand", () => {
    const file = parseInstrumentFile(swap(FIVE_BANK_INSTPRM, "difC:3320.25", "difC:3.32025D+3"));
    const reason = 'difC "3.32025D+3" has a Fortran D exponent, which is not read (write 3.32025E+3)';
    expect(file.unread).toEqual([{ bank: 2, record: "difC", reason }]);
    expect(file.banks).toEqual(parseInstrumentFile(FIVE_BANK_INSTPRM).banks.filter((b) => b.bank !== 2));
    expect(instrumentBankOptions(file)!.map((o) => o.bank)).toEqual([1, 3, 4, 5]);
    expect(() => parseInstrumentParameters(swap(FIVE_BANK_INSTPRM, "difC:3320.25", "difC:0"), 2)).toThrow('Bank 2 of the instrument file was not read: difC "0" is not above 0');
    // No other bank stands in for it, however close its difC.
    expect(matchingInstrumentBank(file, { bank: 2, difC: 1210.5 })).toBeNull();
    expect(parse_instrument({ text: swap(FIVE_BANK_INSTPRM, "difC:3320.25", "difC:3.32025D+3") }).fileBanks).toEqual({ read: 1, inFile: [1, 3, 4, 5], notRead: [{ bank: 2, reason }] });
  });

  it("no bank that can be read: every bank's reason", () => {
    expect(() => parseInstrumentFile("#Bank 1: a\ndifC:0\n#Bank 4: b\ndifC:500\nZero:x\n"))
      .toThrow('GSAS-II .instprm: bank 1 not read: difC "0" is not above 0; bank 4 not read: Zero "x" is not a number');
  });
});

describe("GSAS-II .instprm: the profile and the rest", () => {
  it("sig-1:1e309 is not read as infinity: the calibration alone, and the reason", () => {
    const bank = only(swap(SEMICOLON_TOF_INSTPRM, "sig-1:-30.0", "sig-1:1e309"));
    expect(bank.parameters).toEqual({ kind: "tof", difC: 7500.5, difA: -0.75, difB: 0.25, zero: 1.5 });
    expect(bank.extras.gsasProfileNotRead).toBe('sig-1 "1e309" is not a finite number');
    expect(tofFileProfileOf(bank.parameters)).toBeNull();
    expect(fileProfileNote(bank.parameters, bank)).toBeNull();
    const note = unusedNote(bank, undefined)!;
    expect(note.line).toContain('Bank 1 profile not read: sig-1 "1e309" is not a finite number.');
    expect(note.detail).toContain("Used as read, negative values included, and held fixed until you free them: difC, difA, difB and Zero.");
    expect(parse_instrument({ text: swap(SEMICOLON_TOF_INSTPRM, "sig-1:-30.0", "sig-1:1e309") }).notRead).toEqual(['profile not read (the calibration alone is returned): sig-1 "1e309" is not a finite number']);
  });

  it("each profile term in turn: never a profile from the terms that are left; a second bad term is named too", () => {
    const terms: Readonly<Record<string, string>> = { alpha: "1.25", "beta-0": "0.03", "beta-1": "0.01", "beta-q": "0.0", "sig-0": "5.0", "sig-1": "-30.0", "sig-2": "2.0", "sig-q": "10.0", X: "1.0", Y: "0.5", Z: "0.0" };
    for (const [key, value] of Object.entries(terms)) {
      const bank = only(swap(SEMICOLON_TOF_INSTPRM, `${key}:${value}`, `${key}:1D-1`));
      for (const t of TOF_PROFILE) expect(bank.parameters, `${key}: ${t}`).not.toHaveProperty(t);
      expect(bank.extras.gsasProfileNotRead).toBe(`${key} "1D-1" has a Fortran D exponent, which is not read (write 1E-1)`);
    }
    const two = only(swap(swap(SEMICOLON_TOF_INSTPRM, "alpha:1.25", "alpha:?"), "sig-2:2.0", "sig-2:?"));
    expect(two.extras.gsasProfileNotRead).toBe('alpha "?" is not a number');
    expect(two.extras.gsasNotRead).toEqual(['sig-2 "?" is not a number']);
  });

  it("the geometry: left out and named; the calibration and the profile stand", () => {
    const text = swap(SEMICOLON_TOF_INSTPRM, "2-theta:90.0", "2-theta:9D+1");
    const bank = only(text);
    expect(bank.parameters).toEqual(only(SEMICOLON_TOF_INSTPRM).parameters);
    expect(bank.extras.twoTheta).toBeUndefined();
    expect(bank.extras.flightPath).toBe(30);
    expect(bank.extras.gsasNotRead).toEqual(['2-theta "9D+1" has a Fortran D exponent, which is not read (write 9E+1)']);
    expect(fileProfileNote(bank.parameters, bank)!.line).toContain(' Not read: 2-theta "9D+1" has a Fortran D exponent, which is not read (write 9E+1).');
    // The bank's own number, in a file without bank headers.
    const numbered = only("Type:PNT\nBank:1D0\ndifC:500\n");
    expect(numbered.bank).toBeNull();
    expect(numbered.extras.gsasNotRead).toEqual(['Bank "1D0" has a Fortran D exponent, which is not read (write 1E0)']);
  });

  it("constant wavelength: the wavelengths, their ratio, the zero and the polarization refuse the file", () => {
    const cases: readonly (readonly [string, string, string])[] = [
      ["Lam1:1.25", "Lam1:1.25D0", 'Lam1 "1.25D0" has a Fortran D exponent, which is not read (write 1.25E0)'],
      ["Lam1:1.25", "Lam1:0", 'Lam1 "0" is not above 0'],
      ["Lam2:1.26", "Lam2:1.2.6", 'Lam2 "1.2.6" is not a number'],
      ["I(L2)/I(L1):0.45", "I(L2)/I(L1):half", 'I(L2)/I(L1) "half" is not a number'],
      ["Zero:0.02", "Zero:2D-2", 'Zero "2D-2" has a Fortran D exponent, which is not read (write 2E-2)'],
      ["Polariz.:0.75", "Polariz.:0.75x", 'Polariz. "0.75x" is not a number'],
    ];
    for (const [from, to, why] of cases) expect(() => parseInstrumentFile(swap(SEMICOLON_CW_INSTPRM, from, to)), to).toThrow(`GSAS-II .instprm: bank 1 not read: ${why}`);
  });

  it("constant wavelength: a profile term leaves the calibration alone", () => {
    for (const [from, to] of [["U:3.0", "U:3D0"], ["V:-1.5", "V:-1D0"], ["W:4.0", "W:4D0"], ["X:0.5", "X:5D-1"], ["Y:1.5", "Y:1D0"], ["SH/L:0.004", "SH/L:4D-3"]] as const) {
      const bank = only(swap(SEMICOLON_CW_INSTPRM, from, to));
      expect(bank.parameters, to).toEqual({ kind: "constantWavelength", radiationKind: "xray", wavelength: 1.25, zero: 0.02, polarization: 0.75, kAlpha2: { wavelength: 1.26, ratio: 0.45 } });
      expect(bank.extras.gsasProfileNotRead).toMatch(new RegExp(`^${to.split(":")[0]} "${to.split(":")[1]!.replace("+", "\\+")}" has a Fortran D exponent`));
      expect(unusedNote(bank, undefined)!.line).toContain("Bank 1 profile not read: ");
    }
    // Neutrons have no Kα₂: an unreadable second wavelength is named, and nothing it would set is missing.
    const neutron = only("Type:PNC\nLam1:1.5\nLam2:x\nU:1\nV:-1\nW:2\n");
    expect(neutron.parameters).toEqual({ kind: "constantWavelength", radiationKind: "neutron", wavelength: 1.5, u: FWHM2, v: -FWHM2, w: 2 * FWHM2 });
    expect(neutron.extras.gsasNotRead).toEqual(['Lam2 "x" is not a number']);
  });
});

describe("FullProf .irf, time of flight", () => {
  it("D2TOF 20000 1D+0 5: refused, not read as difA = 5", () => {
    expect(() => parseInstrumentFile("NPROF 9\nD2TOF 20000 1D+0 5\nTWOTH 90.0\n"))
      .toThrow('FullProf .irf: D2TOF Dtt2 "1D+0" has a Fortran D exponent, which is not read (write 1E+0)');
    // Dtt1 = 20000, Dtt2 = 1, Zero = 5.
    expect(only("NPROF 9\nD2TOF 20000 1E+0 5\nTWOTH 90.0\n").parameters).toEqual({ kind: "tof", difC: 20000, difA: 1, zero: 5 });
  });

  it("each value of each form, by FullProf's name for its column", () => {
    const cases: readonly (readonly [string, string])[] = [
      ["D2TOF 2D4", 'D2TOF Dtt1 "2D4" has a Fortran D exponent, which is not read (write 2E4)'],
      ["D2TOF 20000 x", 'D2TOF Dtt2 "x" is not a number'],
      ["D2TOF 20000 1.5 1e309", 'D2TOF Zero "1e309" is not a finite number'],
      ["D2TOF 20000 1.5 -- 2.5", 'D2TOF Dtt_1overD "--" is not a number'],
      ["ZD2TOF 1.2.3 20000 1.5", 'ZD2TOF Zero "1.2.3" is not a number'],
      ["ZD2TOT 1.5 2D4 1.5", 'ZD2TOT Dtt1 "2D4" has a Fortran D exponent, which is not read (write 2E4)'],
      ["D2TOF 0 1.5 2.5", 'D2TOF Dtt1 "0" is not above 0'],
      ["ZD2TOF 2.5 -20000 1.5", 'ZD2TOF Dtt1 "-20000" is not above 0'],
      ["D2TOF", "D2TOF has no value"],
    ];
    for (const [line, why] of cases) expect(() => parseInstrumentFile(`NPROF 9\n${line}\nTWOTH 90.0\n`), line).toThrow(`FullProf .irf: ${why}`);
  });

  it("the comment line's names still go with the columns as they stand", () => {
    expect(() => parseInstrumentFile("NPROF 9\n!  Zero   Dtt2   Dtt1\nD2TOF  1D0  -2.5  5000.25\n")).toThrow('D2TOF Zero "1D0"');
  });

  it("a comment after the values is not a value", () => {
    // It was dropped before, unless it held a number: `! bank 3` made Zero 3.
    expect(only("NPROF 9\nD2TOF 20000 1.5 ! bank 3\nTWOTH 90.0 # deg\n")).toMatchObject({ parameters: { kind: "tof", difC: 20000, difA: 1.5 }, extras: { twoTheta: 90 } });
    expect(only("NPROF 9\nD2TOF 20000 1.5 ! bank 3\n").parameters).not.toHaveProperty("zero");
  });

  it("SIGMA, GAMMA, ALFBE: a value that is not a number, or too few, gives no profile from the other lines", () => {
    const cases: readonly (readonly [string, string, string])[] = [
      ["SIGMA    9.5      -44.25      4.75", "SIGMA    9.5  -4.425D+1  4.75", 'SIGMA Sig-1 "-4.425D+1" has a Fortran D exponent, which is not read (write -4.425E+1)'],
      ["SIGMA    9.5      -44.25      4.75", "SIGMA    9.5  -44.25", "SIGMA has 2 values where Sig-2, Sig-1 and Sig-0 are expected"],
      ["GAMMA    0.75       0.25     0", "GAMMA    0.75  1e309  0", 'GAMMA Gam-1 "1e309" is not a finite number'],
      ["ALFBE      0.8     0.055    1.6      0.0045", "ALFBE  0.8  O.055  1.6  0.0045", 'ALFBE beta0 "O.055" is not a number'],
    ];
    for (const [from, to, why] of cases) {
      const bank = only(swap(IRF_ZD2TOT, from, to));
      expect(bank.parameters, to).toEqual({ kind: "tof", difC: 6100.5, difA: 1.375, zero: -2.5 });
      expect(bank.extras.gsasProfileNotRead).toBe(why);
      expect(unusedNote(bank, undefined)!.line).toContain(`Bank 3 profile not read: ${why}.`);
    }
  });

  it("TWOTH, TOFRG, NPROF: left out and named, unless the reading of the calibration line needs NPROF", () => {
    const bank = only(swap(swap(IRF_ZD2TOT, "TWOTH    75.000", "TWOTH    7.5D1"), "TOFRG    500      4.0000   12000.0000", "TOFRG    500      4.0000"));
    expect(bank.parameters).toEqual(only(IRF_ZD2TOT).parameters);
    expect(bank.extras.gsasNotRead).toEqual(['TWOTH "7.5D1" has a Fortran D exponent, which is not read (write 7.5E1)', "TOFRG has 2 values where the first, the step and the last time of flight are expected"]);
    expect(bank.extras.tofRange).toBeUndefined();
    // Epithermal line: read whatever NPROF says. Thermal line alone: NPROF 10 would refuse it, so it must be read.
    expect(only("NPROF nine\nD2TOF 20000 1.5\n")).toMatchObject({ parameters: { difC: 20000, difA: 1.5 }, extras: { gsasNotRead: ['NPROF "nine" is not a number'] } });
    expect(() => parseInstrumentFile("NPROF 1D+1\nZD2TOT 1.5 20000 2.5\n")).toThrow('FullProf .irf: NPROF "1D+1" has a Fortran D exponent');
  });

  it("the thermal branch of NPROF 10, which is not used: named, and the epithermal line read", () => {
    const bank = only(swap(IRF_NPROF10, "ZD2TOT   0.5     7280.75", "ZD2TOT   0.5     7.28D+3"));
    expect(bank.parameters).toEqual(only(IRF_NPROF10).parameters);
    expect(bank.extras.gsasNotRead).toEqual(['ZD2TOT Dtt1 "7.28D+3" has a Fortran D exponent, which is not read (write 7.28E+3)']);
  });

  it("one bank of several: named, its number kept, the others read under their own", () => {
    const file = parseInstrumentFile(swap(IRF_TWO_BANKS, "D2TOF     1210.5     -0.75", "D2TOF     1210.5     -7.5D-1"));
    expect(file.unread).toEqual([{ bank: 1, record: "D2TOF", reason: 'D2TOF Dtt2 "-7.5D-1" has a Fortran D exponent, which is not read (write -7.5E-1)' }]);
    expect(file.banks).toEqual(parseInstrumentFile(IRF_TWO_BANKS).banks.filter((b) => b.bank === 4));
    // No comment numbers the banks: they are counted, the unread one too.
    const plain = parseInstrumentFile("NPROF 9\nD2TOF 0\nEND\nD2TOF 5000\nEND\nD2TOF 6000\nEND\n");
    expect(plain.unread!.map((u) => u.bank)).toEqual([1]);
    expect(plain.banks.map((b) => [b.bank, (b.parameters as { difC: number }).difC])).toEqual([[2, 5000], [3, 6000]]);
  });
});

describe("FullProf .irf, constant wavelength", () => {
  const irf = (o: { wave?: string; row?: string; zer?: string; jobt?: string } = {}): string =>
    ["Resolution of a made-up diffractometer", `JOBT ${o.jobt ?? "XRAY"}`, `WAVE ${o.wave ?? "1.5 1.6 0.5"}`, ...(o.zer !== undefined ? [`ZER ${o.zer}`] : []), "!  U V W X Y Z", ` ${o.row ?? "0.004 -0.002 0.003 0 0 0"}`].join("\n") + "\n";

  it("as written: λ₁, λ₂, their ratio, and U, V, W in degrees² × 10⁴", () => {
    expect(only(irf({ zer: "0.25" })).parameters).toEqual({ kind: "constantWavelength", radiationKind: "xray", wavelength: 1.5, zero: 0.25, kAlpha2: { wavelength: 1.6, ratio: 0.5 }, u: 0.004 * 1e4, v: -0.002 * 1e4, w: 0.003 * 1e4 });
  });

  it("WAVE and ZER: refused, never shifted (`1D0 1.6 0.5` was λ = 1.6)", () => {
    const cases: readonly (readonly [Parameters<typeof irf>[0], string])[] = [
      [{ wave: "1D0 1.6 0.5" }, 'WAVE first wavelength "1D0" has a Fortran D exponent, which is not read (write 1E0)'],
      [{ wave: "0 1.6 0.5" }, 'WAVE first wavelength "0" is not above 0'],
      [{ wave: "1.5 x 0.5" }, 'WAVE second wavelength "x" is not a number'],
      [{ wave: "1.5 1.6 5D-1" }, 'WAVE ratio "5D-1" has a Fortran D exponent, which is not read (write 5E-1)'],
      [{ zer: "1D-1" }, 'ZER "1D-1" has a Fortran D exponent, which is not read (write 1E-1)'],
    ];
    for (const [o, why] of cases) expect(() => parseInstrumentFile(irf(o)), why).toThrow(`FullProf .irf: ${why}`);
    // Neutrons have no Kα₂: named, and nothing it would set is missing.
    const n = only(irf({ jobt: "NEUT", wave: "1.5 x 1.0" }));
    expect(n.parameters).toMatchObject({ radiationKind: "neutron", wavelength: 1.5 });
    expect(n.extras.gsasNotRead).toEqual(['WAVE second wavelength "x" is not a number']);
  });

  it("the U V W line: the calibration alone, not silence, and no later line in its place", () => {
    const bank = only(irf({ row: "4D-3 -0.002 0.003 0 0 0\n 7 8 9 0 0 0" }));
    expect(bank.parameters).toEqual({ kind: "constantWavelength", radiationKind: "xray", wavelength: 1.5, kAlpha2: { wavelength: 1.6, ratio: 0.5 } });
    expect(bank.extras.gsasProfileNotRead).toBe('U "4D-3" has a Fortran D exponent, which is not read (write 4E-3)');
    expect(unusedNote(bank, undefined)!.line).toBe('Profile not read: U "4D-3" has a Fortran D exponent, which is not read (write 4E-3).');
    expect(only(irf({ row: "0.004 oops 0.003 0 0 0" })).extras.gsasProfileNotRead).toBe('V "oops" is not a number');
  });

  it("a title that starts with a digit is not a row of numbers", () => {
    const text = irf().replace("Resolution of a made-up diffractometer", "3T9 resolution 2004");
    expect(only(text).parameters).toEqual(only(irf()).parameters);
    expect(only(text).extras).toEqual({});
  });
});

describe("classic GSAS .prm, constant wavelength", () => {
  /** GSAS's columns: 10 to a field after ICONS, λ₁ λ₂ zero – POLA, the Kα₂ ratio in 56–65. */
  const prm = (o: { icons?: readonly [string, string, string]; pola?: string; ratio?: string; htype?: string | null; head?: string; r1?: string; r2?: string } = {}): string => {
    const f = (s: string): string => s.padStart(10);
    const [l1, l2, z] = o.icons ?? ["1.500000", "1.600000", "2.0"];
    return [
      "INS   BANK      1",
      ...(o.htype === null ? [] : [`INS   HTYPE   ${o.htype ?? "PXCR"}`]),
      `INS  1 ICONS${f(l1)}${f(l2)}${f(z)}${f("0")}${f(o.pola ?? "0.7")}    0${f(o.ratio ?? "0.5")}   `,
      `INS  1PRCF1 ${o.head ?? "    3    8      0.01"}`,
      `INS  1PRCF11   ${o.r1 ?? "2.0  -3.0   5.0   0.1"}`,
      `INS  1PRCF12   ${o.r2 ?? "1.5   2.5   0.002   0.003"}`,
    ].join("\n") + "\n";
  };
  const CAL = { kind: "constantWavelength", radiationKind: "xray", wavelength: 1.5, zero: 0.02, polarization: 0.7, kAlpha2: { wavelength: 1.6, ratio: 0.5 } };

  it("as written: the zero in centidegrees, GU GV GW as variances, LX LY and S/L H/L as they are", () => {
    const bank = only(prm());
    expect(bank.parameters).toEqual({ ...CAL, u: 2 * FWHM2, v: -3 * FWHM2, w: 5 * FWHM2, x: 1.5, y: 2.5, asymmetry: { sl: 0.002, hl: 0.003 } });
    expect(bank.extras).toEqual({});
  });

  it("ICONS: refused, never shifted (an unreadable λ₁ made λ₂ the wavelength)", () => {
    const cases: readonly (readonly [Parameters<typeof prm>[0], string])[] = [
      [{ icons: ["1.5D0", "1.600000", "2.0"] }, 'ICONS wavelength "1.5D0" has a Fortran D exponent, which is not read (write 1.5E0)'],
      [{ icons: ["0.0", "1.600000", "2.0"] }, 'ICONS wavelength "0.0" is not above 0'],
      [{ icons: ["1.500000", "1.6D0", "2.0"] }, 'ICONS second wavelength (columns 11 to 20) "1.6D0" has a Fortran D exponent, which is not read (write 1.6E0)'],
      [{ icons: ["1.500000", "1.600000", "2D0"] }, 'ICONS zero "2D0" has a Fortran D exponent, which is not read (write 2E0)'],
      [{ pola: "0.7x" }, 'ICONS POLA (columns 41 to 50) "0.7x" is not a number'],
      [{ ratio: "half" }, 'ICONS second-line ratio (columns 56 to 65) "half" is not a number'],
      [{ htype: null, icons: ["1.5D0", "1.600000", "2.0"] }, 'ICONS "1.5D0" has a Fortran D exponent, which is not read (write 1.5E0)'],
    ];
    for (const [o, why] of cases) expect(() => parseInstrumentFile(prm(o)), why).toThrow(`GSAS .prm: ${why}`);
  });

  it("PRCF11, PRCF12: a term that is not a number, or a row cut short, gives no profile (`2D0 -3 5` was U = −3)", () => {
    const cases: readonly (readonly [Parameters<typeof prm>[0], string])[] = [
      [{ r1: "2D0  -3.0   5.0   0.1" }, 'PRCF11 GU "2D0" has a Fortran D exponent, which is not read (write 2E0)'],
      [{ r1: "2.0  -3.0" }, "PRCF11 has 2 values where GU, GV and GW are expected"],
      [{ r2: "1e309   2.5   0.002   0.003" }, 'PRCF12 LX "1e309" is not a finite number'],
      [{ r2: "1.5" }, "PRCF12 has 1 value where LX and LY are expected"],
      [{ r2: "1.5   2.5   0.002   ?" }, 'PRCF12 H/L "?" is not a number'],
      [{ r2: "1.5   2.5   0.002" }, "PRCF12 has 3 values where LX, LY, S/L and H/L are expected"],
      [{ head: "    three    8" }, 'PRCF1 function number "three" is not a number'],
    ];
    for (const [o, why] of cases) {
      const bank = only(prm(o));
      expect(bank.parameters, why).toEqual(CAL);
      expect(bank.extras.gsasProfileNotRead).toBe(why);
    }
    // GP is not taken: the profile stands, and the value is named.
    const gp = only(prm({ r1: "2.0  -3.0   5.0   1D-1" }));
    expect(gp.parameters).toEqual(only(prm()).parameters);
    expect(gp.extras.gsasNotRead).toEqual(['PRCF11 value 4 "1D-1" has a Fortran D exponent, which is not read (write 1E-1)']);
  });

  it("X-rays, ICONS out of GSAS's columns: refused, since λ₂, POLA and the ratio are read by column; neutrons need none of them", () => {
    const loose = (htype: string): string => `INS   HTYPE   ${htype}\nINS  1 ICONS 1.5 1.6 2.0 0 0.7 0 0.5\n`;
    // Columns 11 to 20 hold ".0 0 0.7 0". Before, the file was read as λ 1.5 Å alone, its Kα₂ and polarization gone without a word.
    expect(() => parseInstrumentFile(loose("PXCR"))).toThrow('GSAS .prm: ICONS second wavelength (columns 11 to 20) ".0 0 0.7 0" is not a number');
    expect(only(loose("PNCR")).parameters).toEqual({ kind: "constantWavelength", radiationKind: "neutron", wavelength: 1.5, zero: 0.02 });
  });

  it("without HTYPE, an unreadable first ICONS does not turn a time-of-flight file into a constant-wavelength one", () => {
    // The first bank's difC was dropped and its difA read as a wavelength.
    const file = parseInstrumentFile("INS  1 ICONS   2D+4   3.5   1.5\nINS  2 ICONS   21000   4.5   2.5\n");
    expect(file.unread).toEqual([{ bank: 1, record: "ICONS", reason: 'ICONS difC "2D+4" has a Fortran D exponent, which is not read (write 2E+4)' }]);
    expect(file.banks.map((b) => b.parameters)).toEqual([{ kind: "tof", difC: 21000, difA: 4.5, zero: 2.5 }]);
  });
});

describe("whatever a value is replaced by, no reader hands on a number that is not finite, or one the file does not hold", () => {
  const JUNK = ["1D+0", "1e309", "-1e309", "NaN", "Infinity", "x", "1.2.3", "1,5"];
  it.each([["a TOF .instprm", SEMICOLON_TOF_INSTPRM], ["a CW .instprm", SEMICOLON_CW_INSTPRM], ["a TOF .irf", IRF_ZD2TOT], ["an NPROF 10 .irf", IRF_NPROF10]])("%s", (_name, text) => {
    const whole = new Set(numbersIn(parseInstrumentFile(text)));
    const places = [...text.matchAll(/(?<=[\s:])[-+]?\d+\.?\d*(?:[eE][-+]?\d+)?(?=[\s;]|$)/g)].filter((m) => !/^[!#]/.test(text.slice(text.lastIndexOf("\n", m.index) + 1)));
    expect(places.length).toBeGreaterThan(10);
    let refused = 0;
    let named = 0;
    for (const m of places) {
      for (const junk of JUNK) {
        const bad = text.slice(0, m.index) + junk + text.slice(m.index + m[0].length);
        let file;
        try { file = parseInstrumentFile(bad); } catch (e) { expect((e as Error).message).toContain(junk); refused++; continue; }
        const bank = file.banks[0]!;
        // Every number left is one the whole file gives: nothing shifted, cut short or made up.
        for (const v of numbersIn(file)) { expect(Number.isFinite(v)).toBe(true); expect([...whole], `${m[0]} → ${junk}`).toContain(v); }
        const said = [bank.extras.gsasProfileNotRead ?? "", ...(bank.extras.gsasNotRead ?? [])].join("; ");
        expect(said, `${m[0]} → ${junk} at ${m.index}`).toContain(junk);
        named++;
      }
    }
    expect(refused).toBeGreaterThan(0);
    expect(named).toBeGreaterThan(0);
  });
});

describe("the note on data whose own bank was not read", () => {
  it("does not say the file has one bank, and gives the reason with it", () => {
    const file = parseInstrumentFile("#Bank 1: a\nType:PNT\ndifC:5000\n#Bank 2: b\nType:PNT\ndifC:9D3\n");
    const advice = bankAdvice(file, file.banks[0]!, { bank: 2, difC: 9000 })!;
    const reason = 'difC "9D3" has a Fortran D exponent, which is not read (write 9E3)';
    expect(advice.line).toBe(`Bank 2 of the instrument file, the data's bank, was not read: ${reason}.`);
    expect(advice.detail).not.toContain("one bank");
    expect(advice.detail).toContain("The page keeps bank 1's parameters, which belong to another bank.");
    expect(advice.offer).toBeUndefined();
    const note = unreadBanksNote(file)!;
    expect(note.line).toBe(`Bank 2 not read: ${reason}.`);
    expect(note.detail).not.toContain("ICONS");
  });
});
