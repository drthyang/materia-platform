/**
 * A classic GSAS `.prm` time-of-flight file with a record that is incomplete
 * or holds a value that is not a number (THY-88 item 6c; the review of PR
 * #254, findings 1 to 3, and the Fortran D exponent).
 *
 * The rule: nothing that is not a finite number leaves the reader, no value is
 * taken as 0 in place of one that is missing or unreadable, and every such
 * record is named with its bank.
 *  - ICONS (difC, difA, Zero) unreadable: the bank has no calibration and is
 *    not read. The file's other banks are (GSAS-II reads each bank from its own
 *    records); a file with no readable bank is refused.
 *  - The first profile set incomplete or with an unreadable term: no profile
 *    is assembled from part of it, and nothing says "as GSAS-II reads it". The
 *    bank is its calibration alone.
 *  - Any other unreadable value (a coefficient the profile does not take,
 *    BNKPAR, FPATH1, DETAZM, ITYP): left out and named.
 *
 * Synthetic files, invented numbers. GSAS-II's own reading of the well-formed
 * files is in instrumentPrm.test.ts.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { parseInstrumentFile, parseInstrumentParameters, type InstrumentBank, type InstrumentFile } from "@/parsers/instrument";
import { tofFromD } from "@/core/diffraction/instrument";
import { tofFileProfileOf } from "@/app/powderSpec";
import { instrumentBankOptions, uncoveredDataBank, unreadBanksAgentNote, unreadBanksNote, unusedNote } from "@/app/bankChoice";
import { agentInstrumentNotes } from "@/app/bankFollow";
import { fileProfileNote } from "@/app/tofWidthNote";
import { parse_instrument } from "@/mcp/tools";

const T = 10_000;

/** The review's one-bank file (function 3), each record replaceable. */
function prm(o: { icons?: string; prcf1?: string | null; prcf11?: string | null; prcf12?: string | null; bnkpar?: string | null; extra?: readonly string[] } = {}): string {
  const line = (key: string, value: string | null | undefined, fallback: string): string[] => (value === null ? [] : [`${key}${value ?? fallback}`]);
  return [
    "INS   HTYPE   PNTR",
    `INS  1 ICONS  ${o.icons ?? "20000 0 0"}`,
    ...line("INS  1BNKPAR  ", o.bnkpar, "3 150"),
    ...line("INS  1PRCF1   ", o.prcf1, "3 8"),
    ...line("INS  1PRCF11  ", o.prcf11, "1 .02 .003 0"),
    ...line("INS  1PRCF12  ", o.prcf12, "100 2 0 0"),
    ...(o.extra ?? []),
  ].join("\n") + "\n";
}

/** Every number a file's banks hold: the parameters, and the extras that reach an export or a note. */
function numbersOf(file: InstrumentFile): number[] {
  const out: number[] = [];
  const walk = (v: unknown): void => {
    if (typeof v === "number") out.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object" && !(v instanceof Map)) Object.values(v).forEach(walk);
  };
  for (const b of file.banks) { walk(b.parameters); walk(b.extras); }
  return out;
}

const only = (text: string): InstrumentBank => {
  const file = parseInstrumentFile(text);
  expect(file.banks.length).toBe(1);
  return file.banks[0]!;
};

describe("the well-formed file of these tests", () => {
  it("is read whole: the calibration, function 3's profile as GSAS-II reads it, the geometry, nothing unread", () => {
    const file = parseInstrumentFile(prm());
    expect(file.unread).toBeUndefined();
    const b = file.banks[0]!;
    expect(b.parameters).toEqual({ kind: "tof", difC: 20000, difA: 0, zero: 0, alpha: 1, beta0: 0.02, beta1: 0.003, sig1: 100, sig2: 2, profileProgram: "gsas" });
    expect(b.extras).toEqual({ twoTheta: 150, flightPath: 23, gsasFunction: 3, gsasUnused: [{ name: "sig-0", value: 0 }, { name: "gam-0", value: 0 }, { name: "gam-1", value: 0 }] });
    expect(fileProfileNote(b.parameters, b)!.line).toContain("Profile as GSAS-II reads this GSAS file (function 3), held.");
  }, T);
});

describe("the well-formed fixtures GSAS-II's reading is checked on", () => {
  it("are read whole: no bank unread, no profile or value not read", () => {
    const dir = "scripts/tof-profile/fixtures/gsas-prm";
    // All but the two made to be refused (instrumentPrmLoadIprms.test.ts): a cut last line, a function 2 with switch = 0.
    const names = readdirSync(dir).filter((n) => n.endsWith(".prm") && n !== "no_final_newline_cut.prm" && n !== "f2_old_zero_switch.prm");
    expect(names.length).toBe(15);
    for (const name of names) {
      const file = parseInstrumentFile(readFileSync(`${dir}/${name}`, "utf8"));
      expect(file.unread, name).toBeUndefined();
      for (const b of file.banks) expect([b.extras.gsasProfileNotRead, b.extras.gsasNotRead], `${name}, bank ${b.bank}`).toEqual([undefined, undefined]);
      expect(numbersOf(file).every(Number.isFinite), name).toBe(true);
    }
  }, T);
});

describe("finding 1: a calibration value that is not a finite number never leaves the reader", () => {
  it("ICONS Zero \"1D+0\": the file's one bank is refused, naming the bank, the record and the value", () => {
    expect(() => parseInstrumentFile(prm({ icons: "20000 0 1D+0" }))).toThrow('GSAS .prm: bank 1 not read: ICONS Zero "1D+0" has a Fortran D exponent, which is not read (write 1E+0)');
    expect(() => parseInstrumentParameters(prm({ icons: "20000 0 1D+0" }))).toThrow(/bank 1 not read: ICONS Zero "1D\+0"/);
    expect(() => parse_instrument({ text: prm({ icons: "20000 0 1D+0" }) })).toThrow(/bank 1 not read: ICONS Zero "1D\+0"/);
  }, T);

  it("ICONS difA \"1e309\" (too large to hold): refused, not read as Infinity", () => {
    expect(() => parseInstrumentFile(prm({ icons: "20000 1e309 0" }))).toThrow('GSAS .prm: bank 1 not read: ICONS difA "1e309" is not a finite number');
  }, T);

  it("whatever ICONS holds, the file is refused or every number read from it is finite, and TOF(d) with it", () => {
    const tokens = ["1D+0", "2d-3", "1e309", "-1e309", "NaN", "nan", "Infinity", "-Infinity", "inf", "0x10", "1_0", "1.5,", "abc", "1.2.3", "--1", "1e", "22585.80-2.500", "+", "."];
    let refused = 0;
    for (const bad of tokens) {
      for (const icons of [`${bad} 0 0`, `20000 ${bad} 0`, `20000 0 ${bad}`]) {
        let file: InstrumentFile;
        try {
          file = parseInstrumentFile(prm({ icons }));
        } catch (e) {
          refused++;
          expect((e as Error).message, icons).toContain(`bank 1 not read: ICONS`);
          expect((e as Error).message, icons).toContain(`"${bad}"`);
          continue;
        }
        expect(numbersOf(file).every(Number.isFinite), icons).toBe(true);
        expect(Number.isFinite(tofFromD(file.banks[0]!.parameters as Extract<InstrumentBank["parameters"], { kind: "tof" }>, 1)), icons).toBe(true);
      }
    }
    // None of these is a plain number: every one is refused.
    expect(refused).toBe(tokens.length * 3);
  }, T);

  it("plain numbers are read as before: signs, a leading or trailing point, an E exponent of either case", () => {
    expect(only(prm({ icons: "+2.E4 -.5 1e-1" })).parameters).toMatchObject({ difC: 20000, difA: -0.5, zero: 0.1 });
    expect(only(prm({ icons: "2.0E+04\t0.\t-3.40" })).parameters).toMatchObject({ difC: 20000, difA: 0, zero: -3.4 });
  }, T);

  it("ICONS with fewer than its three values: refused, not completed with zeros", () => {
    expect(() => parseInstrumentFile(prm({ icons: "20000 0" }))).toThrow("GSAS .prm: bank 1 not read: ICONS has 2 values where difC, difA and Zero are expected");
    expect(() => parseInstrumentFile(prm({ icons: "20000" }))).toThrow("ICONS has 1 value where difC, difA and Zero are expected");
  }, T);

  it("an ICONS record out of GSAS's columns (no bank number): the same checks", () => {
    const off = (icons: string): string => ["INS   BANK      1", "INS   HTYPE   PNTR", `INS  1  ICONS   ${icons}`].join("\n") + "\n";
    expect(only(off("22585.74      3.915      -1.200")).parameters).toEqual({ kind: "tof", difC: 22585.74, difA: 3.915, zero: -1.2 });
    expect(() => parseInstrumentFile(off("22585.74 3.915 1D+0"))).toThrow('GSAS .prm: ICONS Zero "1D+0" has a Fortran D exponent, which is not read (write 1E+0)');
    expect(() => parseInstrumentFile(off("22585.74 1e309 0"))).toThrow('GSAS .prm: ICONS difA "1e309" is not a finite number');
    expect(() => parseInstrumentFile(off("22585.74"))).toThrow("GSAS .prm: ICONS has 1 value where difC, difA and Zero are expected");
  }, T);
});

describe("finding 2: an incomplete profile set gives no profile, and nothing says GSAS-II reads it", () => {
  const CALIBRATION = { kind: "tof", difC: 20000, difA: 0, zero: 0 };

  it("PRCF11 cut short of bet-1: the calibration alone, the reason on the bank, the page's own profile", () => {
    const b = only(prm({ prcf11: "1 .02" }));
    expect(b.parameters).toEqual(CALIBRATION);
    expect(b.extras.gsasProfileNotRead).toBe("PRCF11 has 2 values, and GSAS function 3 takes bet-1 from the 3rd");
    expect(tofFileProfileOf(b.parameters)).toBeNull();
    // No "Profile as GSAS-II reads this GSAS file": there is no file profile to describe.
    expect(fileProfileNote(b.parameters, b)).toBeNull();
    const note = unusedNote(b, undefined)!;
    expect(note.line).toBe("Bank 1 profile not read: PRCF11 has 2 values, and GSAS function 3 takes bet-1 from the 3rd.");
    expect(note.detail).toContain("The profile of bank 1 is not read: PRCF11 has 2 values, and GSAS function 3 takes bet-1 from the 3rd. No profile is assembled from part of a set, and a value that is missing or is not a plain number is not taken as 0: the peak shape is the page's own refinable profile");
    expect(note.detail).not.toContain("which the page has no function for");
    expect(note.detail).not.toContain("GSAS-II reads");
    // The values that are there are kept as read and not used; none is a profile term.
    expect(b.extras.gsasUnused).toEqual([{ name: "alp", value: 1 }, { name: "bet-0", value: 0.02 }, { name: "sig-1", value: 100 }, { name: "sig-2", value: 2 }, { name: "gam-0", value: 0 }, { name: "gam-1", value: 0 }]);
  }, T);

  it("parse_instrument returns the calibration alone and says why", () => {
    const r = parse_instrument({ text: prm({ prcf11: "1 .02" }) });
    expect(r).toEqual({ ...CALIBRATION, fileBanks: { read: 1, inFile: [1] }, notRead: ["profile not read (the calibration alone is returned): PRCF11 has 2 values, and GSAS function 3 takes bet-1 from the 3rd"] });
    expect("notRead" in parse_instrument({ text: prm() })).toBe(false);
  }, T);

  it("a row that is missing, rows without their header, a function number that is not a whole number", () => {
    expect(only(prm({ prcf12: null })).extras.gsasProfileNotRead).toBe("PRCF12 is missing: GSAS function 3 takes sig-1 from it");
    expect(only(prm({ prcf12: "100" })).extras.gsasProfileNotRead).toBe("PRCF12 has 1 value, and GSAS function 3 takes sig-2 from the 2nd");
    expect(only(prm({ prcf11: "" })).extras.gsasProfileNotRead).toBe("PRCF11 has 0 values, and GSAS function 3 takes alp from the 1st");
    expect(only(prm({ prcf1: null })).extras.gsasProfileNotRead).toBe("PRCF11 has no header record PRCF1 before it, which gives the profile function");
    expect(only(prm({ prcf1: "3.5 8" })).extras.gsasProfileNotRead).toBe('PRCF1 function number "3.5" is not a whole number');
    expect(only(prm({ prcf1: "" })).extras.gsasProfileNotRead).toBe("PRCF1 has no function number");
    for (const o of [{ prcf12: null }, { prcf12: "100" }, { prcf11: "" }, { prcf1: null }, { prcf1: "3.5 8" }, { prcf1: "" }]) {
      const b = only(prm(o));
      expect(b.parameters, JSON.stringify(o)).toEqual(CALIBRATION);
      expect(fileProfileNote(b.parameters, b), JSON.stringify(o)).toBeNull();
      expect(unusedNote(b, undefined)!.line, JSON.stringify(o)).toMatch(/^Bank 1 profile not read: PRCF1/);
    }
    // No profile set at all is no fault: a calibration alone, as before.
    const bare = only(prm({ prcf1: null, prcf11: null, prcf12: null }));
    expect(bare.parameters).toEqual(CALIBRATION);
    expect(bare.extras.gsasProfileNotRead).toBeUndefined();
    expect(unusedNote(bare, undefined)).toBeNull();
  }, T);

  it("every function GSAS-II maps, cut before each term it takes in turn: never a profile from the terms that are left", () => {
    // [function, PRCF11, PRCF12, how many values of each row the function needs]
    const cases: readonly [number, string, string, number, number][] = [[1, ".4 1 .02 .003", "6 100 2 0", 4, 3], [3, "1 .02 .003 5", "100 2 0 0", 3, 2], [4, "1 .02 .003 100", "2 0 0 0", 4, 0], [5, "1 .02 .003 5", "100 2 0 0", 3, 2]];
    for (const [fn, r1, r2, need1, need2] of cases) {
      const full = only(prm({ prcf1: `${fn} 8`, prcf11: r1, prcf12: r2 }));
      expect(full.parameters.kind === "tof" && full.parameters.profileProgram, `function ${fn}`).toBe("gsas");
      for (let keep = 0; keep < need1; keep++) {
        const b = only(prm({ prcf1: `${fn} 8`, prcf11: r1.split(" ").slice(0, keep).join(" "), prcf12: r2 }));
        expect(b.parameters, `function ${fn}, PRCF11 cut to ${keep}`).toEqual(CALIBRATION);
        expect(b.extras.gsasProfileNotRead, `function ${fn}, PRCF11 cut to ${keep}`).toMatch(new RegExp(`^PRCF11 has ${keep} values?, and GSAS function ${fn} takes `));
      }
      for (let keep = 0; keep < need2; keep++) {
        const b = only(prm({ prcf1: `${fn} 8`, prcf11: r1, prcf12: r2.split(" ").slice(0, keep).join(" ") }));
        expect(b.parameters, `function ${fn}, PRCF12 cut to ${keep}`).toEqual(CALIBRATION);
        expect(b.extras.gsasProfileNotRead, `function ${fn}, PRCF12 cut to ${keep}`).toMatch(new RegExp(`^PRCF12 has ${keep} values?, and GSAS function ${fn} takes `));
      }
    }
  }, T);

  it("the older layout (PRCF, PRCF 1, PRCF 2) the same, with its own record names", () => {
    const older = (row1: string): string => ["INS   HTYPE   PNTR", "INS  1 ICONS  20000 0 0", "INS  1BNKPAR  3 150", "INS  1PRCF    3 8", `INS  1PRCF 1  ${row1}`, "INS  1PRCF 2  100 2 0 0"].join("\n") + "\n";
    expect(only(older("1 .02 .003 0")).parameters).toMatchObject({ alpha: 1, beta1: 0.003, profileProgram: "gsas" });
    const b = only(older("1 .02"));
    expect(b.parameters).toEqual(CALIBRATION);
    expect(b.extras.gsasProfileNotRead).toBe("PRCF 1 has 2 values, and GSAS function 3 takes bet-1 from the 3rd");
  }, T);
});

describe("finding 3: a bank that cannot be read is named, never dropped in silence", () => {
  const two = ["INS   HTYPE   PNTR", "INS  1 ICONS  20000 0 0", "INS  2 ICONS  2D+4 0 0"].join("\n") + "\n";
  const REASON = 'ICONS difC "2D+4" has a Fortran D exponent, which is not read (write 2E+4)';

  it("the other bank is read, and the file says which bank was not and why", () => {
    const file = parseInstrumentFile(two);
    expect(file.banks.map((b) => b.bank)).toEqual([1]);
    expect(file.unread).toEqual([{ bank: 2, record: "ICONS", reason: REASON }]);
    expect(file.banks[0]!.parameters).toEqual({ kind: "tof", difC: 20000, difA: 0, zero: 0 });
  }, T);

  it("asking for that bank is an error with the reason, not \"not found\"", () => {
    expect(() => parseInstrumentParameters(two, 2)).toThrow(`Bank 2 of the instrument file was not read: ${REASON}`);
    expect(() => parse_instrument({ text: two, bank: 2 })).toThrow(`Bank 2 of the instrument file was not read: ${REASON}`);
    expect(() => parseInstrumentParameters(two, 3)).toThrow(/Bank 3 not found/);
  }, T);

  it("parse_instrument lists it apart from the banks it can return", () => {
    expect(parse_instrument({ text: two }).fileBanks).toEqual({ read: 1, inFile: [1], notRead: [{ bank: 2, reason: REASON }] });
  }, T);

  it("the Instrument card and get_state say so; a file read whole says nothing", () => {
    const file = parseInstrumentFile(two);
    const note = unreadBanksNote(file)!;
    expect(note.line).toBe(`Bank 2 not read: ${REASON}.`);
    expect(note.detail).toContain(`Bank 2 of the instrument file was not read: ${REASON}.`);
    expect(note.detail).toContain("is not taken as 0, so such a bank has no calibration: it is not offered and cannot be applied.");
    expect(unreadBanksAgentNote(file)).toBe(`Bank 2 of the instrument file was not read: ${REASON}. It has no calibration here and cannot be applied; the file's other banks are read. The user can correct the record in the file and load it again.`);
    expect(agentInstrumentNotes({ name: "two.prm", text: two }, true, null)).toEqual({ banksNotRead: unreadBanksAgentNote(file) });
    expect(unreadBanksNote(parseInstrumentFile(prm()))).toBeNull();
    expect(agentInstrumentNotes({ name: "one.prm", text: prm() }, true, null)).toBeUndefined();
  }, T);

  it("the bank that was read is not taken for the data of the bank that was not: Refine is held for data bank 2", () => {
    const file = parseInstrumentFile(two);
    const current = file.banks[0]!;
    // One readable bank: no chooser, and the unread bank is in none.
    expect(instrumentBankOptions(file)).toBeNull();
    expect(uncoveredDataBank(file, current, { bank: 2 })).toMatchObject({ dataBank: 2, instrumentBank: 1, fileBanks: [1] });
    expect(uncoveredDataBank(file, current, { bank: 1 })).toBeNull();
    // A file that has one bank and nothing unread pairs with data that state no DIFC, as before.
    const one = parseInstrumentFile(prm());
    expect(uncoveredDataBank(one, one.banks[0]!, { bank: 2 })).toBeNull();
  }, T);

  it("three banks, the middle one unreadable: the chooser offers the two that were read", () => {
    const three = ["INS   HTYPE   PNTR", "INS  1 ICONS  20000 0 0", "INS  2 ICONS  6000 0", "INS  3 ICONS  9000 1.5 -2"].join("\n") + "\n";
    const file = parseInstrumentFile(three);
    expect(instrumentBankOptions(file)!.map((o) => o.bank)).toEqual([1, 3]);
    expect(file.unread).toEqual([{ bank: 2, record: "ICONS", reason: "ICONS has 2 values where difC, difA and Zero are expected" }]);
    expect(parse_instrument({ text: three, bank: 3 }).fileBanks).toEqual({ read: 3, inFile: [1, 3], notRead: [{ bank: 2, reason: "ICONS has 2 values where difC, difA and Zero are expected" }] });
  }, T);

  it("a bank with records and no ICONS among them is not read, and said so", () => {
    const noIcons = ["INS   HTYPE   PNTR", "INS  1 ICONS  20000 0 0", "INS  2BNKPAR  3 150", "INS  2PRCF1   3 8", "INS  2PRCF11  1 .02 .003 0", "INS  2PRCF12  100 2 0 0"].join("\n") + "\n";
    const file = parseInstrumentFile(noIcons);
    expect(file.banks.map((b) => b.bank)).toEqual([1]);
    expect(file.unread).toEqual([{ bank: 2, record: "ICONS", reason: "ICONS is missing (the bank has BNKPAR, PRCF1, PRCF11, PRCF12)" }]);
    expect(() => parseInstrumentParameters(noIcons, 2)).toThrow("Bank 2 of the instrument file was not read: ICONS is missing (the bank has BNKPAR, PRCF1, PRCF11, PRCF12)");
  }, T);

  it("no bank that can be read: the file is refused, with every bank's reason", () => {
    const none = ["INS   HTYPE   PNTR", "INS  1 ICONS  20000 0 x", "INS  2 ICONS  2D+4 0 0"].join("\n") + "\n";
    expect(() => parseInstrumentFile(none)).toThrow(`GSAS .prm: bank 1 not read: ICONS Zero "x" is not a number; bank 2 not read: ${REASON}`);
  }, T);
});

describe("a Fortran D exponent is refused wherever this reader takes a number (the open choice: option iii)", () => {
  it("in ICONS: the bank; in a profile term: the profile; never a number in its place", () => {
    expect(() => parseInstrumentFile(prm({ icons: "2D+4 0 0" }))).toThrow('bank 1 not read: ICONS difC "2D+4" has a Fortran D exponent, which is not read (write 2E+4)');
    const b = only(prm({ prcf11: "1D+0 .02 .003 0" }));
    expect(b.parameters).toEqual({ kind: "tof", difC: 20000, difA: 0, zero: 0 });
    expect(b.extras.gsasProfileNotRead).toBe('PRCF11 alp "1D+0" has a Fortran D exponent, which is not read (write 1E+0)');
    expect(unusedNote(b, undefined)!.line).toBe('Bank 1 profile not read: PRCF11 alp "1D+0" has a Fortran D exponent, which is not read (write 1E+0).');
    // The value is in no list of what was read.
    expect(b.extras.gsasUnused!.map((c) => c.name)).toEqual(["bet-0", "bet-1", "sig-0", "sig-1", "sig-2", "gam-0", "gam-1"]);
    expect(b.extras.gsasNotRead).toBeUndefined();
    const sig = only(prm({ prcf12: "1.0d+2 2 0 0" }));
    expect(sig.extras.gsasProfileNotRead).toBe('PRCF12 sig-1 "1.0d+2" has a Fortran D exponent, which is not read (write 1.0E+2)');
    expect(sig.parameters.kind === "tof" && sig.parameters.profileProgram).toBeUndefined();
  }, T);

  it("in a coefficient the profile does not take: the profile stands, and the value is named as not read", () => {
    const b = only(prm({ prcf12: "100 2 3D-1 0" }));
    expect(b.parameters).toMatchObject({ alpha: 1, beta0: 0.02, beta1: 0.003, sig1: 100, sig2: 2, profileProgram: "gsas" });
    expect(b.extras.gsasProfileNotRead).toBeUndefined();
    expect(b.extras.gsasNotRead).toEqual(['PRCF12 gam-0 "3D-1" has a Fortran D exponent, which is not read (write 3E-1)']);
    expect(b.extras.gsasUnused).toEqual([{ name: "sig-0", value: 0 }, { name: "gam-1", value: 0 }]);
    const note = fileProfileNote(b.parameters, b)!;
    expect(note.line).toContain('Not read: PRCF12 gam-0 "3D-1" has a Fortran D exponent, which is not read (write 3E-1).');
    expect(note.detail).toContain('Not read, and not taken as 0: PRCF12 gam-0 "3D-1" has a Fortran D exponent, which is not read (write 3E-1).');
    expect(parse_instrument({ text: prm({ prcf12: "100 2 3D-1 0" }) }).notRead).toEqual(['PRCF12 gam-0 "3D-1" has a Fortran D exponent, which is not read (write 3E-1)']);
  }, T);

  it("in the geometry: the angle or the flight path is left out and named; the rest of the bank is read", () => {
    const angle = only(prm({ bnkpar: "3 1.5D+2" }));
    expect(angle.extras.twoTheta).toBeUndefined();
    expect(angle.extras.flightPath).toBe(23);
    expect(angle.extras.gsasNotRead).toEqual(['BNKPAR 2θ "1.5D+2" has a Fortran D exponent, which is not read (write 1.5E+2)']);
    expect(angle.parameters).toMatchObject({ difC: 20000, profileProgram: "gsas" });
    const path = only(prm({ extra: ["INS   FPATH1  6D+1"] }));
    expect(path.extras.flightPath).toBeUndefined();
    expect(path.extras.twoTheta).toBe(150);
    expect(path.extras.gsasNotRead).toEqual(['FPATH1 "6D+1" has a Fortran D exponent, which is not read (write 6E+1)']);
    expect(only(prm({ extra: ["INS   FPATH1  60"] })).extras.flightPath).toBe(63);
    const short = only(prm({ bnkpar: "3" }));
    expect([short.extras.twoTheta, short.extras.flightPath]).toEqual([undefined, undefined]);
    expect(short.extras.gsasNotRead).toEqual(["BNKPAR has 1 value where the bank's distance and 2θ are expected"]);
    const more = only(prm({ extra: ["INS   FPATH1  ", "INS  1DETAZM  x", "INS  1I ITYP  1e309 0 0"] }));
    expect(more.extras.gsasNotRead).toEqual(["FPATH1 has no value", 'DETAZM "x" is not a number', 'I ITYP "1e309" is not a finite number']);
    expect([more.extras.flightPath, more.extras.azimuth, more.extras.incidentSpectrum]).toEqual([undefined, undefined, undefined]);
    for (const b of [angle, path, short, more]) expect(numbersOf({ banks: [b] }).every(Number.isFinite)).toBe(true);
  }, T);
});

describe("a value the reader forms from the file's values is checked like one it reads", () => {
  it("FPATH1 and the BNKPAR distance each finite, their sum not: no flight path, and said so; the angle and the bank are read", () => {
    const b = only(prm({ bnkpar: "1.7976931348623157e308 150", extra: ["INS   FPATH1  1.7976931348623157e308"] }));
    expect(b.extras.flightPath).toBeUndefined();
    expect(b.extras.twoTheta).toBe(150);
    expect(b.extras.gsasNotRead).toEqual(["BNKPAR distance 1.7976931348623157e308 and FPATH1 1.7976931348623157e308 add up to a flight path that is not a finite number"]);
    expect(b.parameters).toMatchObject({ difC: 20000, profileProgram: "gsas" });
    expect(numbersOf({ banks: [b] }).every(Number.isFinite)).toBe(true);
    expect(fileProfileNote(b.parameters, b)!.line).toContain("Not read: BNKPAR distance 1.7976931348623157e308 and FPATH1 1.7976931348623157e308 add up to a flight path that is not a finite number.");
    // The largest numbers that still add up are read.
    expect(only(prm({ bnkpar: "8e307 150", extra: ["INS   FPATH1  8e307"] })).extras.flightPath).toBe(1.6e308);
  }, T);
});

describe("a bank number written with a leading zero is the same bank", () => {
  it("\"INS 01 ICONS\": bank 1, read whole, as GSAS-II picks a bank's records by the number", () => {
    const padded = prm().replace(/^INS {2}1/gm, "INS 01");
    expect(padded).toContain("INS 01 ICONS  20000 0 0");
    const file = parseInstrumentFile(padded);
    expect(file.unread).toBeUndefined();
    expect(file.banks.map((b) => b.bank)).toEqual([1]);
    expect(file.banks[0]!.parameters).toEqual(only(prm()).parameters);
    expect(file.banks[0]!.extras).toEqual(only(prm()).extras);
    expect(file.banks[0]!.texts.get("ICONS")).toBe("20000 0 0");
    // The calibration alone, as the reader before this one took it.
    expect(only(["INS   HTYPE   PNTR", "INS 01 ICONS  20000 0 0"].join("\n") + "\n").parameters).toEqual({ kind: "tof", difC: 20000, difA: 0, zero: 0 });
  }, T);

  it("both spellings in one file are one bank (the last of a record given twice stands), beside a second bank", () => {
    const mixed = ["INS   HTYPE   PNTR", "INS 01 ICONS  20000 0 0", "INS  1BNKPAR  3 150", "INS  1 ICONS  20500 0 0", "INS 02 ICONS  6000 1 -2"].join("\n") + "\n";
    const file = parseInstrumentFile(mixed);
    expect(file.unread).toBeUndefined();
    expect(file.banks.map((b) => [b.bank, b.parameters.kind === "tof" && b.parameters.difC, b.extras.twoTheta])).toEqual([[1, 20500, 150], [2, 6000, undefined]]);
    expect(parseInstrumentParameters(mixed, 2)).toMatchObject({ difC: 6000, difA: 1, zero: -2 });
  }, T);
});

describe("the other readers are as they were", () => {
  it("a constant-wavelength .prm, a GSAS-II .instprm and a FullProf .irf have no unread bank", () => {
    const cw = ["INS   BANK      1", "INS   HTYPE   PXCR", "INS  1 ICONS  1.540500  1.544300       0.0         0       0.7    0       0.5   ", "INS  1PRCF1     3    8      0.01", "INS  1PRCF11   2.0   -2.0   5.0   0.1", "INS  1PRCF12   2.0   3.0   0.01   0.01"].join("\n") + "\n";
    expect(parseInstrumentFile(cw).unread).toBeUndefined();
    expect(parseInstrumentFile("Type:PNT\ndifC:20000\nZero:0\n").unread).toBeUndefined();
    expect(parseInstrumentFile("NPROF 9\nD2TOF 20000 0 0\n").unread).toBeUndefined();
  }, T);
});
