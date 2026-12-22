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
import { instrumentProfileRow } from "@/app/reportInputs";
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

  it("a numbered bank with neither difC nor a wavelength is named, not dropped: no other bank is taken for its data", () => {
    for (const one of ["Type:PNT\nZero:0\n", ""]) {
      const file = parseInstrumentFile(`#Bank 1: a\n${one}#Bank 2: b\nType:PNT\ndifC:6000\n`);
      expect(file.banks.map((b) => b.bank)).toEqual([2]);
      expect(file.unread).toEqual([{ bank: 1, record: "difC", reason: "it has neither difC (time of flight) nor a wavelength (constant wavelength)" }]);
      expect(matchingInstrumentBank(file, { bank: 1, difC: 6000 })).toBeNull();
    }
    expect(parseInstrumentFile("#Bank 1: a\ndifC:\n#Bank 2: b\ndifC:6000\n").unread).toEqual([{ bank: 1, record: "difC", reason: "difC has no value" }]);
    expect(() => parseInstrumentFile("#Bank 1: a\nZero:0\n#Bank 2: b\nZero:0\n")).toThrow("Instrument file has neither difC (TOF) nor a wavelength (CW)");
  });

  it("a header line with nothing under it does not hide the bank of the same number", () => {
    for (const title of ["#Bank 1 of a made-up instrument\n", "#Bank 1 of a made-up instrument\nZero\n"]) {
      const file = parseInstrumentFile(`${title}#Bank 1: x\nType:PNT\ndifC:5000\n`);
      expect(file.unread).toBeUndefined();
      expect(file.banks.map((b) => [b.bank, b.parameters])).toEqual([[1, { kind: "tof", difC: 5000, profileProgram: "gsas" }]]);
    }
  });

  it("a key with no value, or no separator, is given and not readable", () => {
    expect(() => parseInstrumentFile("Type:PNT\ndifC:5000\nZero\n")).toThrow("GSAS-II .instprm: Zero has no value");
    for (const [line, why] of [["sig-1", "sig-1 has no value"], ["sig-1,30", 'sig-1 ",30" is not a number'], ["sig-1=", "sig-1 has no value"]] as const) {
      const bank = only(`Type:PNT\ndifC:5000\nZero:1\nalpha:1\nbeta-0:0.04\n${line}\n`);
      expect(bank.parameters, line).toEqual({ kind: "tof", difC: 5000, zero: 1 });
      expect(bank.extras.gsasProfileNotRead).toBe(why);
    }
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

  it("a bank with no calibration line is named, and the banks after it keep their numbers", () => {
    const reason = "it has no calibration line (D2TOF, ZD2TOF, D2TOT or ZD2TOT)";
    const file = parseInstrumentFile("NPROF 9\nD2TOF 5000\nEND\nTWOTH 90\nEND\nD2TOF 7000\nEND\n");
    expect(file.banks.map((b) => [b.bank, b.parameters])).toEqual([[1, { kind: "tof", difC: 5000 }], [3, { kind: "tof", difC: 7000 }]]);
    expect(file.unread).toEqual([{ bank: 2, record: "D2TOF", reason }]);
    const numbered = parseInstrumentFile("! Bank 4\nD2TOF 5000\nEND\n! Bank 6\nTWOTH 90\nEND\n! Bank 9\nD2TOF 7000\nEND\n");
    expect(numbered.banks.map((b) => b.bank)).toEqual([4, 9]);
    expect(numbered.unread).toEqual([{ bank: 6, record: "D2TOF", reason }]);
    // Remarks between two ENDs, or after the last, are no bank.
    for (const remarks of ["", "! end of the file\nmade up in 2004\nEND\n"]) {
      const plain = parseInstrumentFile(`D2TOF 5000\nEND\n${remarks}D2TOF 7000\nEND\n${remarks}`);
      expect(plain.banks.map((b) => b.bank)).toEqual([1, 2]);
      expect(plain.unread).toBeUndefined();
    }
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
    expect(only(irf({ zer: "0.25" })).parameters).toEqual({ kind: "constantWavelength", radiationKind: "xray", wavelength: 1.5, zero: 0.25, kAlpha2: { wavelength: 1.6, ratio: 0.5 }, u: 0.004 * 1e4, v: -0.002 * 1e4, w: 0.003 * 1e4, x: 0, y: 0 });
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

  // X, Y (the row's 0 0) read since task 045: a Gaussian line.
  const GOOD = { kind: "constantWavelength", radiationKind: "xray", wavelength: 1.5, kAlpha2: { wavelength: 1.6, ratio: 0.5 }, u: 0.004 * 1e4, v: -0.002 * 1e4, w: 0.003 * 1e4, x: 0, y: 0 };
  const CALIBRATION = { kind: "constantWavelength", radiationKind: "xray", wavelength: 1.5, kAlpha2: { wavelength: 1.6, ratio: 0.5 } };
  const ROW = "0.004 -0.002 0.003 0 0 0";
  const COLUMNS = "!  U V W X Y Z\n";
  /** The file without the comment that names the columns. */
  const bare = (row: string): string => irf({ row }).replace(COLUMNS, "");

  it("the first line of numbers alone is the row, whatever comment, remark, keyword or second row stands by it", () => {
    const files: readonly (readonly [string, string])[] = [
      ["a date with a word below WAVE", bare(`10 06 2004 made-up\n ${ROW}`)],
      ["a second wavelength's row under a column comment", bare(`${ROW}\n!  U-inst V-inst W-inst X-inst Y-inst Z-inst\n 7 8 9 0 0 0`)],
      ["a comment in words above the title", `! Using values with care\n${bare(ROW)}`],
      ["a comment on the columns above the title", `! U V W from a made-up standard\n${bare(ROW)}`],
      ["the same with the row's own comment", `! U V W from a made-up standard\n${irf()}`],
      ["two numbers above the row", bare(`5 150\n ${ROW}`)],
      ["a keyword in small letters", bare(`thrg 1 0.1 100\n ${ROW}`)],
      ["the same under the column comment", irf({ row: `thrg 1 0.1 100\n ${ROW}` })],
      ["remarks above WAVE", irf().replace("JOBT", "14 07 2025 my instrument\n3 T2 2 1.5 1.2\nJOBT")],
      ["three values, not six", bare("0.004 -0.002 0.003")],
    ];
    // A row of three values has no Lorentzian to read.
    const { x: _x, y: _y, ...threeOnly } = GOOD;
    for (const [what, text] of files) {
      const bank = only(text);
      expect(bank.parameters, what).toEqual(what === "three values, not six" ? threeOnly : GOOD);
      // Two wavelengths and a second row: the second wavelength's row is not used, and said (fix round 2, item 6).
      expect(bank.extras, what).toEqual(what.startsWith("a second wavelength") ? { secondWavelengthRow: true } : {});
    }
  });

  it("a row that cannot be read is said, and no later row is taken for it", () => {
    const bad = ["4D-3 -0.002 0.003 0 0 0", "0,004 -0,002 0,003 0 0 0", "****** -0.002 0.003 0 0 0", "oops -0.002 0.003 0 0 0", "OOPS -0.002 0.003 0 0 0", "NAN -0.002 0.003 0 0 0", "0.004 oops 0.003 0 0 0", "NaN NaN NaN 0 0 0"];
    for (const row of bad) for (const text of [irf({ row }), bare(row)]) {
      const alone = only(text);
      expect(alone.parameters, row).toEqual(CALIBRATION);
      expect(alone.extras.gsasProfileNotRead, row).toBe(`no line gives U, V and W in plain numbers alone (the nearest is "${row}")`);
      const later = only(`${text} 7 8 9 0 0 0\n`);
      expect(later.parameters, row).toEqual(CALIBRATION);
      expect(later.extras.gsasProfileNotRead, row).toBe(`U, V and W are not taken, because either of two lines may give them: "7 8 9 0 0 0" or "${row}"`);
    }
    expect(unusedNote(only(irf({ row: bad[0]! })), undefined)!.line).toBe('Profile not read: no line gives U, V and W in plain numbers alone (the nearest is "4D-3 -0.002 0.003 0 0 0").');
    // Two values: not a row, and said. A file with nothing like a row says nothing.
    expect(only(bare("0.004 -0.002")).extras.gsasProfileNotRead).toBe('no line gives U, V and W in plain numbers alone (the nearest is "0.004 -0.002")');
    expect(only(irf().split("\n").slice(0, 3).join("\n")).extras).toEqual({});
  });

  it("a line of three numbers is no row where FullProf's six values speak against it", () => {
    // main took the date: U = 100000. Below WAVE, either line may be the row.
    const text = bare(`10 06 2004\n ${ROW}`);
    expect(only(text).parameters).toEqual(CALIBRATION);
    expect(only(text).extras.gsasProfileNotRead).toBe(`U, V and W are not taken, because either of two lines may give them: "10 06 2004" or "${ROW}"`);
    // Above JOBT no line is a row (after round 2, the coordinator's rule): the row below WAVE is read.
    expect(only(irf().replace("JOBT", "10 06 2004\nJOBT")).parameters).toEqual(GOOD);
    // Neither has six: which is the row cannot be told.
    expect(only(bare("10 06 2004\n 0.004 -0.002 0.003")).extras.gsasProfileNotRead).toBe('U, V and W are not taken, because either of two lines may give them: "10 06 2004" or "0.004 -0.002 0.003"');
  });

  /** What is said of a title: a line of numbers alone (its comment aside) is named as taken for the title. */
  const said = (title: string, line: number): Record<string, unknown> => {
    const t = title.split(/[!#]/)[0]!.trim().split(/\s+/);
    return t.length >= 3 && t.every((w) => Number.isFinite(Number(w))) ? { gsasNotRead: [`a line of numbers above JOBT/WAVE (line ${line}) is taken for the title`] } : {};
  };
  it("the first line is always the title, never a row: whatever numbers or comment it holds (fix round 2, item 1)", () => {
    // The reviewers' titles: on 7eb5f91e "2026 12 22 10 30 00 # calibration run" gave U/V/W/X/Y 20260000/120000/220000/3000/1000,
    // "1 2 3 4 5 6 ! title of numbers" was read and the real row ignored, "2024 05 17 # date title" lost the profile.
    for (const title of ["2026 12 22 10 30 00 # calibration run", "1 2 3 4 5 6 ! title of numbers", "2024 05 17 # date title", "10 06 2004", ROW]) {
      const bank = only(irf().replace("Resolution of a made-up diffractometer", title));
      expect(bank.parameters, title).toEqual(GOOD);
      // A title of numbers alone is said (re-check of the small round); one with words in it is not.
      expect(bank.extras, title).toEqual(said(title, 1));
    }
    // "!" lines above the title are comments; the title is the first line that is not one (Claude's re-check of bdf3c5e3:
    // "! U V W from a made-up standard" over a numeric title gave U = 20260000 and called the real row the second wavelength's).
    for (const comments of ["! U V W from a made-up standard", "! one\n! two", "  ! indented"]) {
      for (const title of ["2026 12 22 10 30 00 # calibration run", "1 2 3 4 5 6", "Resolution of a made-up diffractometer"]) {
        const bank = only(`${comments}\n${irf().replace("Resolution of a made-up diffractometer", title)}`);
        expect(bank.parameters, `${comments} / ${title}`).toEqual(GOOD);
        expect(bank.extras, `${comments} / ${title}`).toEqual(said(title, comments.split("\n").length + 1));
      }
    }
    // A title alone, no row: the calibration, and nothing said of a profile.
    for (const title of ["10 06 2004", ROW]) {
      const bank = only(`${title}\nJOBT XRAY\nWAVE 1.5 1.6 0.5\n`);
      expect(bank.parameters, title).toEqual(CALIBRATION);
      expect(bank.extras, title).toEqual(said(title, 1));
    }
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
      [{ icons: ["1.5D0", "1.600000", "2.0"] }, 'ICONS wavelength (columns 1 to 10) "1.5D0" has a Fortran D exponent, which is not read (write 1.5E0)'],
      [{ icons: ["0.0", "1.600000", "2.0"] }, 'ICONS wavelength (columns 1 to 10) "0.0" is not above 0'],
      [{ icons: ["1.500000", "1.6D0", "2.0"] }, 'ICONS second wavelength (columns 11 to 20) "1.6D0" has a Fortran D exponent, which is not read (write 1.6E0)'],
      [{ icons: ["1.500000", "1.600000", "2D0"] }, 'ICONS zero (columns 21 to 30) "2D0" has a Fortran D exponent, which is not read (write 2E0)'],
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

  it("ICONS is read at GSAS's columns, blank fields and all: a value is never the next one along", () => {
    const icons = (...f: string[]): InstrumentBank["parameters"] => only(`INS   HTYPE   PXCR\nINS  1 ICONS${f.map((x) => x.padStart(10)).join("")}\n`).parameters;
    // Zero in columns 21 to 30, centidegrees: −12.345678 is −0.12345678°. By counting words it ran into λ₂, and POLA was taken for it.
    expect(icons("1.5", "1.6", "-12.345678", "", "0.7")).toEqual({ kind: "constantWavelength", radiationKind: "xray", wavelength: 1.5, zero: -12.345678 / 100, polarization: 0.7, kAlpha2: { wavelength: 1.6, ratio: 0.5 } });
    // λ₂ blank: the zero is still the zero.
    expect(icons("1.5", "", "2.0", "", "0.7")).toEqual({ kind: "constantWavelength", radiationKind: "xray", wavelength: 1.5, zero: 0.02, polarization: 0.7 });
    expect(icons("1.5", "", "", "", "0.7")).toEqual({ kind: "constantWavelength", radiationKind: "xray", wavelength: 1.5, polarization: 0.7 });
  });

  it("a number an edge cuts, or one of two in a field, is refused for either probe: neither its sign nor its size is lost", () => {
    const cases: readonly (readonly [string, string])[] = [
      // Columns 11 to 20 end after the minus sign: the zero was +12.5 (0.125°).
      ["  1.909000   0.00  -12.50", 'second wavelength (columns 11 to 20): "-12.50" is not within them'],
      // Both in columns 11 to 20: there was no zero, and nothing was said.
      ["  1.909000  0.0  5.0", 'second wavelength (columns 11 to 20) "0.0  5.0" is not a number'],
      // Columns 21 to 30 end after "-12".
      ["  1.909000  0.000000       -12.50", 'zero (columns 21 to 30): "-12.50" is not within them'],
      ["  1.5405 1.5443", 'wavelength (columns 1 to 10): "1.5443" is not within them'],
      // An exponent the edge cuts off, and a word that is no number beyond it.
      ["  1.909000  0.000000     1.5E-1", 'zero (columns 21 to 30): "1.5E-1" is not within them'],
      ["  1.909000  0.000000     1.5D-1", 'zero (columns 21 to 30): "1.5D-1" is not within them'],
      ["  1.909000  0.000000       -12.5x", 'zero (columns 21 to 30): "-12.5x" is not within them'],
      // The zero one field too far.
      ["  1.909000  0.000000                 5.0", 'zero (columns 21 to 30) has no value, and "5.0" stands in columns 31 to 40, where GSAS-II reads none'],
    ];
    for (const htype of ["PXCR", "PNCR"]) for (const [icons, why] of cases) expect(() => parseInstrumentFile(`INS   HTYPE   ${htype}\nINS  1 ICONS${icons}\n`), icons).toThrow(`GSAS .prm: ICONS ${why}`);
  });

  it("two full fields that touch are two numbers, each at its own columns", () => {
    expect(only("INS   HTYPE   PNCR\nINS  1 ICONS  1.909000  0.000000-12.500000\n").parameters).toEqual({ kind: "constantWavelength", radiationKind: "neutron", wavelength: 1.909, zero: -0.125 });
  });

  it("without HTYPE, an unreadable first ICONS does not turn a time-of-flight file into a constant-wavelength one", () => {
    // The first bank's difC was dropped and its difA read as a wavelength.
    const file = parseInstrumentFile("INS  1 ICONS   2D+4   3.5   1.5\nINS  2 ICONS   21000   4.5   2.5\n");
    expect(file.unread).toEqual([{ bank: 1, record: "ICONS", reason: 'ICONS difC "2D+4" has a Fortran D exponent, which is not read (write 2E+4)' }]);
    expect(file.banks.map((b) => b.parameters)).toEqual([{ kind: "tof", difC: 21000, difA: 4.5, zero: 2.5 }]);
  });
});

describe("a finite number that is not one in the app's unit", () => {
  it("U, V, W: refused with the profile, not infinite", () => {
    const files: readonly (readonly [string, string])[] = [
      ["Type:PNC\nLam:1.5\nU:1e308\nV:1\nW:1\n", 'U "1e308" is too large: × 5.545, its value here, is not a finite number'],
      ["INS   HTYPE   PNCR\nINS  1 ICONS       1.5         0         0\nINS  1PRCF11   1 1e308 1 0\n", 'PRCF11 GV "1e308" is too large: × 5.545, its value here, is not a finite number'],
      ["JOBT NEUT\nWAVE 1.5 1.5 1\n 0 0 1e305 0 0 0\n", 'W "1e305" is too large: × 10000, its value here, is not a finite number'],
    ];
    for (const [text, why] of files) {
      const bank = only(text);
      expect(bank.parameters).toEqual({ kind: "constantWavelength", radiationKind: "neutron", wavelength: 1.5 });
      expect(bank.extras.gsasProfileNotRead).toBe(why);
    }
  });
});

/**
 * Every number of a file, in every format, by hand: what each field is on the
 * instrument, and what it costs when it cannot be read. `at` says where the
 * field stands in the text; no two fields have the same value, so a value that
 * moved to another field's place fails.
 */
interface Field { readonly text: string; readonly costs: "bank" | "profile" | "value"; readonly gives?: Readonly<Record<string, unknown>>; readonly extra?: Readonly<Record<string, unknown>> }
interface Format { readonly name: string; readonly file: string; readonly base: Readonly<Record<string, unknown>>; readonly extras: Readonly<Record<string, unknown>>; readonly fields: readonly Field[]; /** On the instrument only while a profile is read. */ readonly program?: string }
const V = 8 * Math.LN2;
const FORMATS: readonly Format[] = [
  {
    name: "a TOF .instprm", program: "gsas", base: { kind: "tof" }, extras: {},
    file: "Type:PNT\nBank:7\ndifC:5011.5\ndifA:1.25\ndifB:0.75\nZero:-3.5\nalpha:1.1\nbeta-0:0.041\nbeta-1:0.012\nbeta-q:0.013\nsig-0:14\nsig-1:15\nsig-2:16\nsig-q:17\nX:18\nY:19\nZ:21\n2-theta:90.5\nfltPath:22.5\nAzimuth:23.5\n",
    fields: [
      { text: "difC:5011.5", costs: "bank", gives: { difC: 5011.5 } }, { text: "difA:1.25", costs: "bank", gives: { difA: 1.25 } }, { text: "difB:0.75", costs: "bank", gives: { difB: 0.75 } }, { text: "Zero:-3.5", costs: "bank", gives: { zero: -3.5 } },
      { text: "alpha:1.1", costs: "profile", gives: { alpha: 1.1 } }, { text: "beta-0:0.041", costs: "profile", gives: { beta0: 0.041 } }, { text: "beta-1:0.012", costs: "profile", gives: { beta1: 0.012 } }, { text: "beta-q:0.013", costs: "profile", gives: { betaQ: 0.013 } },
      { text: "sig-0:14", costs: "profile", gives: { sig0: 14 } }, { text: "sig-1:15", costs: "profile", gives: { sig1: 15 } }, { text: "sig-2:16", costs: "profile", gives: { sig2: 16 } }, { text: "sig-q:17", costs: "profile", gives: { sigQ: 17 } },
      { text: "X:18", costs: "profile", gives: { gamX: 18 }, extra: { lorentzX: 18 } }, { text: "Y:19", costs: "profile", gives: { gamY: 19 }, extra: { lorentzY: 19 } }, { text: "Z:21", costs: "profile", gives: { gamZ: 21 }, extra: { lorentzZ: 21 } },
      { text: "2-theta:90.5", costs: "value", extra: { twoTheta: 90.5 } }, { text: "fltPath:22.5", costs: "value", extra: { flightPath: 22.5 } }, { text: "Azimuth:23.5", costs: "value", extra: { azimuth: 23.5 } },
    ],
  },
  {
    name: "a CW .instprm", base: { kind: "constantWavelength", radiationKind: "xray" }, extras: {},
    file: "Type:PXC\nLam1:1.25;Lam2:1.26;I(L2)/I(L1):0.45\nZero:0.02\nPolariz.:0.75\nU:3;V:-1.5;W:4\nX:0.5\nY:1.5\nZ:0.25\nAzimuth:7\n",
    fields: [
      { text: "Lam1:1.25", costs: "bank", gives: { wavelength: 1.25 } }, { text: "Lam2:1.26", costs: "bank", gives: { kAlpha2: { wavelength: 1.26, ratio: 0.45 } } }, { text: "I(L2)/I(L1):0.45", costs: "bank" }, { text: "Zero:0.02", costs: "bank", gives: { zero: 0.02 } }, { text: "Polariz.:0.75", costs: "bank", gives: { polarization: 0.75 } },
      { text: "U:3", costs: "profile", gives: { u: 3 * V } }, { text: "V:-1.5", costs: "profile", gives: { v: -1.5 * V } }, { text: "W:4", costs: "profile", gives: { w: 4 * V } }, { text: "X:0.5", costs: "profile", gives: { x: 0.5 } }, { text: "Y:1.5", costs: "profile", gives: { y: 1.5 } },
      { text: "Z:0.25", costs: "value", extra: { lorentzZ: 0.25 } }, { text: "Azimuth:7", costs: "value", extra: { azimuth: 7 } },
    ],
  },
  {
    name: "a TOF .irf", program: "fullprof", base: { kind: "tof" }, extras: { nprof: 9, reading: "D2TOF read as Dtt1, Dtt2, Dtt_1overD, Zero (FullProf's order for 4 values)" },
    file: "made up\nNPROF 9\nTOFRG 1001 2.5 12002\nD2TOF 5011.5 1.25 0.75 -3.5\nTWOTH 90.5\nSIGMA 16 15 14\nGAMMA 19 18 21\nALFBE 0.31 0.041 1.1 0.012\nEND\n",
    fields: [
      { text: "5011.5", costs: "bank", gives: { difC: 5011.5 } }, { text: "1.25", costs: "bank", gives: { difA: 1.25 } }, { text: "0.75", costs: "bank", gives: { difB: 0.75 } }, { text: "-3.5", costs: "bank", gives: { zero: -3.5 } },
      { text: "16", costs: "profile", gives: { sig2: 16 } }, { text: "15", costs: "profile", gives: { sig1: 15 } }, { text: "14", costs: "profile", gives: { sig0: 14 } },
      // One GAMMA value that cannot be read takes the line's three.
      { text: "19", costs: "profile", gives: { gamY: 19 } }, { text: "18", costs: "profile", gives: { gamX: 18 } }, { text: "21", costs: "profile", gives: { gamZ: 21 } },
      { text: "0.31", costs: "profile", gives: { alpha0: 0.31 } }, { text: "0.041", costs: "profile", gives: { beta0: 0.041 } }, { text: "1.1", costs: "profile", gives: { alpha: 1.1 } }, { text: "0.012", costs: "profile", gives: { beta1: 0.012 } },
      { text: "90.5", costs: "value", extra: { twoTheta: 90.5 } }, { text: "2.5", costs: "value", extra: { tofRange: [1001, 2.5, 12002] } },
    ],
  },
  {
    name: "a CW .irf", base: { kind: "constantWavelength", radiationKind: "xray" }, extras: {},
    file: "made up\nJOBT XRAY\nWAVE 1.25 1.26 0.45\nZER 0.02\n!  U V W X Y Z\n 0.0031 -0.0015 0.0042 0.011 0.013 0.017\n",
    fields: [
      { text: "1.25", costs: "bank", gives: { wavelength: 1.25 } }, { text: "1.26", costs: "bank", gives: { kAlpha2: { wavelength: 1.26, ratio: 0.45 } } }, { text: "0.45", costs: "bank" }, { text: "0.02", costs: "bank", gives: { zero: 0.02 } },
      { text: "0.0031", costs: "profile", gives: { u: 0.0031 * 1e4 } }, { text: "-0.0015", costs: "profile", gives: { v: -0.0015 * 1e4 } }, { text: "0.0042", costs: "profile", gives: { w: 0.0042 * 1e4 } },
      // FullProf's Lorentzian, in centidegrees: its X (strain, tanθ) is the page's y, its Y (size, 1/cosθ) its x; its Z is not used (task 045).
      { text: "0.011", costs: "profile", gives: { y: 0.011 * 100 } }, { text: "0.013", costs: "profile", gives: { x: 0.013 * 100 } }, { text: "0.017", costs: "profile", extra: { lorentzZ: 0.017 * 100 } },
    ],
  },
  {
    name: "a CW .prm", base: { kind: "constantWavelength", radiationKind: "xray" }, extras: {},
    // GSAS's columns after ICONS: λ₁ 1–10, λ₂ 11–20, zero 21–30 (centidegrees), POLA 41–50, ratio 56–65.
    file: "INS   HTYPE   PXCR\nINS  1 ICONS      1.25      1.26       2.1                0.75    0      0.45\nINS  1PRCF1     3    8      0.01\nINS  1PRCF11   3.1  -1.5   4.2   0.11\nINS  1PRCF12   0.51   1.52   0.002   0.003\n",
    fields: [
      { text: "      1.25", costs: "bank", gives: { wavelength: 1.25 } }, { text: "      1.26", costs: "bank", gives: { kAlpha2: { wavelength: 1.26, ratio: 0.45 } } }, { text: "       2.1", costs: "bank", gives: { zero: 2.1 / 100 } }, { text: "      0.75", costs: "bank", gives: { polarization: 0.75 } }, { text: "      0.45", costs: "bank" },
      { text: "3.1", costs: "profile", gives: { u: 3.1 * V } }, { text: "-1.5", costs: "profile", gives: { v: -1.5 * V } }, { text: "4.2", costs: "profile", gives: { w: 4.2 * V } },
      { text: "0.51", costs: "profile", gives: { x: 0.51 } }, { text: "1.52", costs: "profile", gives: { y: 1.52 } }, { text: "0.002", costs: "profile", gives: { asymmetry: { sl: 0.002, hl: 0.003 } } }, { text: "0.003", costs: "profile" },
      { text: "0.11", costs: "value" },
    ],
  },
];

describe("every field of a file, replaced by a text that is no number", () => {
  const JUNK = ["1D+0", "1e309", "-1e309", "NaN", "Infinity", "x", "1.2.3", "1,5", "***"];
  /** The bank the fields give, of those `keep` keeps; the profile's only while all of it is read. */
  const bankOf = (f: Format, keep: (x: Field) => boolean): { parameters: unknown; extras: Record<string, unknown> } => ({
    parameters: Object.assign({}, f.base, ...f.fields.filter(keep).map((x) => x.gives ?? {}), f.program && f.fields.every((x) => x.costs !== "profile" || keep(x)) ? { profileProgram: f.program } : {}),
    extras: Object.assign({}, f.extras, ...f.fields.filter(keep).map((x) => x.extra ?? {})),
  });
  /** An `.irf`'s Lorentzian is on the extras while its own line is read. */
  const lorentz = (f: Format, bad?: Field): object => (f.program === "fullprof" && !["19", "18", "21"].includes(bad?.text ?? "") ? { lorentzX: 18, lorentzY: 19, lorentzZ: 21 } : {});

  it.each(FORMATS.map((f) => [f.name, f] as const))("%s: read whole, field by field", (_name, f) => {
    const bank = only(f.file);
    const want = bankOf(f, () => true);
    expect(bank.parameters).toEqual(want.parameters);
    expect(bank.extras).toEqual({ ...want.extras, ...lorentz(f) });
  });

  it.each(FORMATS.map((f) => [f.name, f] as const))("%s: the field costs what it costs, and every other one stays where it was", (_name, f) => {
    for (const field of f.fields) {
      expect(f.file.split(field.text), `"${field.text}" is one place`).toHaveLength(2);
      const number = field.text.slice(field.text.lastIndexOf(":") + 1);
      for (const junk of JUNK) {
        const bad = f.file.replace(field.text, field.text.slice(0, field.text.length - number.length) + (number.startsWith(" ") ? junk.padStart(number.length) : junk));
        const at = `${field.text.trim()} → ${junk}`;
        if (field.costs === "bank") {
          expect(() => parseInstrumentFile(bad), at).toThrow(`"${junk}"`);
          continue;
        }
        const bank = only(bad);
        const want = bankOf(f, (x) => x !== field && !(field.costs === "profile" && x.costs === "profile"));
        expect(bank.parameters, at).toEqual(want.parameters);
        const { gsasProfileNotRead, gsasNotRead, ...extras } = bank.extras;
        // A profile that is not read keeps, as read and not used, the terms the page lists so.
        const kept = field.costs === "profile" && f.program === "gsas" ? Object.assign({}, ...f.fields.filter((x) => x !== field && x.costs === "profile").map((x) => x.extra ?? {})) : {};
        expect(extras, at).toEqual({ ...want.extras, ...kept, ...lorentz(f, field) });
        // The U V W line of an `.irf` has no keyword: the line is quoted, not the value.
        expect(field.costs === "profile" ? gsasProfileNotRead : gsasNotRead?.join("; "), at).toContain(f.name === "a CW .irf" ? junk : `"${junk}"`);
      }
    }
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

describe("pull request 295, after round 2: the second wavelength's row only for a real second wavelength", () => {
  const two = (wave: string): string => ["A made-up X-ray diffractometer", "JOBT XRAY", `WAVE ${wave}`, " 0.004 -0.002 0.003 0.01 0.02 0", " 0.005 -0.003 0.004 0.01 0.02 0"].join("\n") + "\n";
  it("named where λ₂ is given, not 0 and not λ₁; not for WAVE 2.4 2.4 0.0 or a λ₂ of 0", () => {
    expect(only(two("1.5406 1.5444 0.5")).extras.secondWavelengthRow).toBe(true);
    for (const wave of ["2.4 2.4 0.0", "1.5406 0 0", "1.5406"]) expect(only(two(wave)).extras.secondWavelengthRow, wave).toBeUndefined();
  });
});

describe("pull request 295, re-check of the small round", () => {
  const two = (wave: string): string => ["A made-up X-ray diffractometer", "JOBT XRAY", `WAVE ${wave}`, " 0.004 -0.002 0.003 0.01 0.02 0", " 0.005 -0.003 0.004 0.01 0.02 0"].join("\n") + "\n";
  it("a line of numbers above JOBT/WAVE is said: taken for the title, not read as the row", () => {
    const text = ["2026 12 22 10 30 00", "JOBT XRAY", "WAVE 1.5 1.6 0.5", " 0.004 -0.002 0.003 0 0 0"].join("\n") + "\n";
    const bank = parseInstrumentFile(text).banks[0]!;
    expect(bank.parameters).toMatchObject({ u: 0.004 * 1e4 });
    expect(bank.extras.gsasNotRead).toEqual(["a line of numbers above JOBT/WAVE (line 1) is taken for the title"]);
    expect(unusedNote(bank, undefined, bank.parameters)!.line).toContain("Not read: a line of numbers above JOBT/WAVE (line 1) is taken for the title.");
    expect(instrumentProfileRow(bank.parameters, true, null, bank)[0]!.value).toContain("Not read: a line of numbers above JOBT/WAVE (line 1) is taken for the title.");
    expect((parse_instrument({ text }) as unknown as { notRead?: string[] }).notRead).toContain("a line of numbers above JOBT/WAVE (line 1) is taken for the title");
    // A worded title: nothing said.
    expect(parseInstrumentFile(["A made-up one", "JOBT XRAY", "WAVE 1.5 1.6 0.5", " 0.004 -0.002 0.003 0 0 0"].join("\n")).banks[0]!.extras.gsasNotRead).toBeUndefined();
  });
  it("the second wavelength's line only where the page models Kα₂: a ratio above 0", () => {
    expect(parseInstrumentFile(two("1.5406 1.5444 0.5")).banks[0]!.extras.secondWavelengthRow).toBe(true);
    expect(parseInstrumentFile(two("1.5406 1.5444 0")).banks[0]!.extras.secondWavelengthRow).toBeUndefined();
  });
});


describe("pull request 295, Codex on the final head", () => {
  it("the report keeps the title notice where the page holds no profile from the file, and beside a profile not read", () => {
    const noRow = ["! comment", "2026 12 22", "JOBT XRAY", "WAVE 1.5"].join("\n") + "\n";
    const bank = parseInstrumentFile(noRow).banks[0]!;
    expect(bank.extras.gsasNotRead).toEqual(["a line of numbers above JOBT/WAVE (line 2) is taken for the title"]);
    expect(instrumentProfileRow(bank.parameters, true, bank, bank)).toEqual([{ label: "Instrument profile (file)", value: "Not read: a line of numbers above JOBT/WAVE (line 2) is taken for the title." }]);
    const bad = ["2026 12 22", "JOBT XRAY", "WAVE 1.5", " oops -0.002 0.003 0 0 0"].join("\n") + "\n";
    const b2 = parseInstrumentFile(bad).banks[0]!;
    expect(instrumentProfileRow(b2.parameters, true, b2, b2)[0]!.value).toMatch(/^Not read: a line of numbers above JOBT\/WAVE \(line 1\) is taken for the title\. Not read: /);
  });
  it("the second wavelength's line follows the page's Kα₂ test", () => {
    const two = (wave: string): string => ["A made-up X-ray diffractometer", "JOBT XRAY", `WAVE ${wave}`, " 0.004 -0.002 0.003 0.01 0.02 0", " 0.005 -0.003 0.004 0.01 0.02 0"].join("\n") + "\n";
    for (const wave of ["1.5 -1.6 0.4", "1.5 1.5000001 0.4"]) expect(parseInstrumentFile(two(wave)).banks[0]!.extras.secondWavelengthRow, wave).toBeUndefined();
    expect(parseInstrumentFile(two("1.5406 1.5444 0.5")).banks[0]!.extras.secondWavelengthRow).toBe(true);
  });
});
