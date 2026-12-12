/**
 * Reopening a project, and data on a bank the file could not read (THY-88
 * item 6c; the re-check of PR #254, findings 1 and 2), and the exports' last
 * check on what they write (finding 3).
 *
 * 1. A project keeps its instrument values and the instrument file's text.
 *    Reopening takes the saved values and does not read the file again. Where
 *    today's reader refuses what they were read from, the page says so and
 *    holds every fit until the instrument file is loaded again
 *    (app/savedInstrument.ts). A project from a well-formed file reopens as
 *    before.
 * 2. Data whose bank the instrument file has and could not read: no other
 *    bank stands in for it because its difC is close. Refine is held until
 *    the user takes a bank as a starting point, the documented choice
 *    (app/bankFollow.ts).
 *
 * Synthetic files, invented numbers.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import type { InstrumentParameters } from "@/core/diffraction/instrument";
import type { PowderPattern } from "@/core/diffraction/types";
import type { PowderWorkspace } from "@/core/project/types";
import { parseCif } from "@/parsers/cif";
import { parseGsasHistogramPattern } from "@/parsers/gsasHistogram";
import { parseInstrumentFile, parseInstrumentParameters } from "@/parsers/instrument";
import { emptyPage, openedPage, withInstrumentFile, withPattern, withStructure, type PowderPage } from "@/app/powderPage";
import { buildPowderSpec } from "@/app/powderSpec";
import { powderWorkspaceFrom, sessionFromPowderWorkspace } from "@/app/projectIo";
import { powderReportInput } from "@/app/reportInputs";
import { matchingInstrumentBank, openingInstrumentBank, uncoveredDataBank } from "@/app/bankChoice";
import { agentInstrumentNotes, bankCoverage, followDataBank, holdNote, startingPointWarning, withStartingPoint } from "@/app/bankFollow";
import { savedInstrumentRejected } from "@/app/savedInstrument";
import { refinementBundle } from "@/core/export/bundle";
import { executor, fakeHost, sessionPort } from "@/testSupport/agentHeadless";
import { FIVE_BANK_INSTPRM, IRF_D2TOF_THREE, multiBankGsa } from "@/testSupport/instprmFixtures";

const T = 60_000;
const DIR = "scripts/tof-profile/fixtures/gsas-prm";
const structure = parseCif((JSON.parse(readFileSync("src/testSupport/gsasPrmPattern.json", "utf8")) as { provenance: { structure: { cif: string } } }).provenance.structure.cif, "si");
const pattern: PowderPattern = {
  id: "si", name: "si", xUnit: "tof", radiation: { kind: "neutron-tof" },
  points: Array.from({ length: 300 }, (_, i) => ({ x: 14000 * (60000 / 14000) ** (i / 299), yObs: 100, sigma: 10 })),
};
const DATA = { name: "si_tof.dat", text: "" };

/** The project file's JSON and back, as a save and a reopen. */
function reopened(p: PowderPage): PowderPage {
  const ws = JSON.parse(JSON.stringify(powderWorkspaceFrom(p.session, p.result, p.instrument, p.instrumentLoaded, { fitRange: null, displayUnit: null, manualPeakD: [] }))) as PowderWorkspace;
  const r = sessionFromPowderWorkspace(ws, [structure]);
  return { session: r.session, instrument: r.instrument, instrumentLoaded: r.instrumentLoaded, result: r.result };
}
const rejectedOn = (p: PowderPage) => savedInstrumentRejected(p.session.rawInstrument, p.instrument, p.instrumentLoaded);
const reportOf = (p: PowderPage): string => JSON.stringify(powderReportInput({
  session: p.session, refinedPhases: [structure], params: p.session.powderParams, bindings: p.session.powderBindings, result: null,
  instrument: p.instrument, instrumentLoaded: true, wR: 0.1, rExp: null, gof: null, curves: { x: [1, 2], yObs: [1, 1], yCalc: [1, 1] },
  xLabel: "TOF", ticks: [], fitRange: null, pointsInWindow: 2, tofViewOnly: false, explored: null, judgment: null,
} as unknown as Parameters<typeof powderReportInput>[0]));

describe("re-check finding 1: a project saved from a file today's reader refuses", () => {
  // The review's file: ICONS without Zero. The reader before this one gave difC, difA and function 3's profile from it.
  const TEXT = ["INS   HTYPE   PNTR", "INS  1 ICONS  20000 0", "INS  1BNKPAR  3 150", "INS  1PRCF1   3 8", "INS  1PRCF11  1 .02 .003 0", "INS  1PRCF12  100 2 0 0"].join("\n");
  const AS_SAVED: InstrumentParameters = { kind: "tof", difC: 20000, difA: 0, alpha: 1, beta0: 0.02, beta1: 0.003, sig1: 100, sig2: 2, profileProgram: "gsas" };
  const REASON = "the file is not read (bank 1 not read: ICONS has 2 values where difC, difA and Zero are expected)";
  const old = (): PowderPage => reopened(openedPage(structure, AS_SAVED, pattern, { instrument: { name: "old.prm", text: TEXT }, data: DATA }));

  it("a fresh load of the file is refused", () => {
    expect(() => parseInstrumentFile(TEXT)).toThrow("bank 1 not read: ICONS has 2 values");
  }, T);

  it("reopened: the saved values are on the page unchanged, and the page says the file does not give them", () => {
    const p = old();
    expect(p.instrument).toEqual(AS_SAVED);
    expect(p.session.powderParams.filter((r) => r.kind === "tofFileProfile").length).toBeGreaterThan(0);
    const r = rejectedOn(p)!;
    expect(r.reason).toBe(REASON);
    expect(r.line).toBe("Refine is off: old.prm is not read as this project saved it.");
    expect(r.detail).toBe(`The instrument values on the page were read from old.prm when this project was made. Read today, ${REASON}. A record that is incomplete, or holds a value that is not a plain number, is no longer completed or passed over. The saved values stay on the page as they were saved, and no fit runs on them: Refine, Prefit, the magnetic step's fits and the posterior are off, and the GSAS-II and FullProf bundles are not written. Load the instrument file again, corrected where it is refused (Load instrument…): the page then takes what the file gives. Nothing is changed until you do.`);
  }, T);

  it("get_state says so, claims no file profile, and refine is refused with the reason", async () => {
    const p = old();
    const { port } = sessionPort(p.session, p.instrument, { instrumentOnPage: true });
    const notes = port.state().instrumentNotes!;
    expect(notes.refineHeld).toBe(`Refine is held: the instrument values on the page were read from old.prm when this project was made, and the file is not read that way now (${REASON}). The calibration and profile shown are the saved ones, not the file's as read today; do not rely on them. The user can load the instrument file again, corrected where it is refused: the page then takes what the file gives.`);
    const { ex, asked } = executor(fakeHost(port).host, "auto");
    const state = JSON.parse((await ex.run("get_state", {})).text) as { instrument: { refineHeld?: string; profile?: { from: string }; savedValuesRejected?: unknown } };
    expect(state.instrument.refineHeld).toBe(notes.refineHeld);
    expect(state.instrument.profile!.from).toBe("Profile as saved with the project, held: the instrument file is not read this way now (refineHeld says why).");
    expect(state.instrument.savedValuesRejected).toBeUndefined();
    expect(JSON.stringify(state)).not.toContain("as the file gives it");
    expect(JSON.stringify(state)).not.toContain("as GSAS-II reads");
    expect((await ex.run("refine", {})).text).toContain("Refine is held: the instrument values on the page were read from old.prm");
    expect(asked).toEqual([]);
  }, T);

  it("the report says so in place of the file's profile line", () => {
    const rows = reportOf(old());
    expect(rows).toContain(`The instrument values are the ones saved with the project, read from old.prm when it was made; read today, ${REASON}. No fit runs on them until the instrument file is loaded again.`);
    expect(rows).not.toContain("Profile as");
  }, T);

  it("loading the corrected file takes what it gives, and the hold is gone", () => {
    const fixed = withInstrumentFile(old(), "old.prm", TEXT.replace("20000 0", "20000 0 0")).page;
    expect(rejectedOn(fixed)).toBeNull();
    expect(fixed.instrument).toEqual({ ...AS_SAVED, zero: 0 });
    expect(agentInstrumentNotes(fixed.session.rawInstrument, true, null, fixed.instrument)).toBeUndefined();
  }, T);

  it("the other ways a saved value is no longer the file's: a cut profile row, a bank now unread, another calibration", () => {
    const cut = ["INS   HTYPE   PNTR", "INS  1 ICONS  20000 0 0", "INS  1PRCF1   3 8", "INS  1PRCF11  1 .02", "INS  1PRCF12  100 2 0 0"].join("\n");
    // The reader before this one made a profile without beta-1 from the cut row.
    const savedCut: InstrumentParameters = { kind: "tof", difC: 20000, difA: 0, zero: 0, alpha: 1, beta0: 0.02, sig1: 100, sig2: 2, profileProgram: "gsas" };
    expect(savedInstrumentRejected({ name: "cut.prm", text: cut }, savedCut, true)!.reason)
      .toBe("the profile of bank 1 is not read (PRCF11 has 2 values, and GSAS function 3 takes bet-1 from the 3rd), and the page holds a profile read from it");
    // The calibration alone, saved from the same file (a version that read no profile from a .prm): nothing it holds is refused.
    expect(savedInstrumentRejected({ name: "cut.prm", text: cut }, { kind: "tof", difC: 20000, difA: 0, zero: 0 }, true)).toBeNull();
    const two = ["INS   HTYPE   PNTR", "INS  1 ICONS  20000 0 0", "INS  2 ICONS  21000 NaN 0"].join("\n");
    expect(savedInstrumentRejected({ name: "two.prm", text: two, bank: 2 }, { kind: "tof", difC: 21000, zero: 0 }, true)!.reason).toBe('its bank 2 is not read (ICONS difA "NaN" is not a number)');
    expect(savedInstrumentRejected({ name: "two.prm", text: two }, { kind: "tof", difC: 21000, zero: 0 }, true)!.reason)
      .toBe('no bank of it gives the calibration the page holds (difC 21000, difA 0, Zero 0); not read: bank 2 (ICONS difA "NaN" is not a number)');
    expect(savedInstrumentRejected({ name: "two.prm", text: two, bank: 1 }, { kind: "tof", difC: 20000, difA: 5, zero: 0 }, true)!.reason).toBe("its bank 1 gives difC 20000, difA 0, Zero 0, and the page holds difC 20000, difA 5, Zero 0");
    expect(savedInstrumentRejected({ name: "two.prm", text: two, bank: 1 }, { kind: "tof", difC: 20000, difA: 0, zero: 0 }, true)).toBeNull();
  }, T);
});

describe("a project saved from a well-formed instrument file reopens as before", () => {
  it("every .prm fixture, each bank: the same page after a save and a reopen, and nothing held", () => {
    for (const name of ["f1_one_bank.prm", "f2_one_bank.prm", "f3_one_bank.prm", "f3_old_layout.prm", "f3_no_bnkpar.prm", "f4_one_bank.prm", "f5_one_bank.prm", "fm3_table.prm", "three_banks.prm"]) {
      const text = readFileSync(`${DIR}/${name}`, "utf8");
      const file = parseInstrumentFile(text);
      for (const b of file.banks) {
        const p = withInstrumentFile(withPattern(withStructure(emptyPage(), structure), pattern, DATA), name, text, { bank: b.bank! }).page;
        const q = reopened(p);
        expect(q.instrument, `${name} bank ${b.bank}`).toEqual(p.instrument);
        expect(q.session.powderParams, `${name} bank ${b.bank}`).toEqual(JSON.parse(JSON.stringify(p.session.powderParams)));
        expect(q.session.rawInstrument, `${name} bank ${b.bank}`).toEqual(p.session.rawInstrument);
        expect(rejectedOn(q), `${name} bank ${b.bank}`).toBeNull();
        expect(agentInstrumentNotes(q.session.rawInstrument, true, bankCoverage(q.session, q.instrument, true), q.instrument), `${name} bank ${b.bank}`).toBeUndefined();
      }
      // As the reader before the bank-by-bank one saved it: the first ICONS record's calibration alone, no bank recorded.
      const first = file.banks[0]!.parameters;
      if (first.kind !== "tof") throw new Error("TOF expected");
      const calibrationOnly: InstrumentParameters = { kind: "tof", difC: first.difC, difA: first.difA!, zero: first.zero! };
      const earlier = reopened(openedPage(structure, calibrationOnly, pattern, { instrument: { name, text }, data: DATA }));
      expect(earlier.instrument, name).toEqual(calibrationOnly);
      expect(rejectedOn(earlier), name).toBeNull();
    }
  }, T);

  it("a GSAS-II .instprm and a FullProf .irf are not checked at all, whatever the page holds", () => {
    const moved: InstrumentParameters = { kind: "tof", difC: 1, zero: 99, alpha: 7, profileProgram: "gsas" };
    expect(savedInstrumentRejected({ name: "five.instprm", text: FIVE_BANK_INSTPRM, bank: 2 }, moved, true)).toBeNull();
    expect(savedInstrumentRejected({ name: "three.irf", text: IRF_D2TOF_THREE }, moved, true)).toBeNull();
    const instprm = withInstrumentFile(withPattern(withStructure(emptyPage(), structure), pattern, DATA), "five.instprm", FIVE_BANK_INSTPRM, { bank: 3 }).page;
    const q = reopened(instprm);
    expect(q.instrument).toEqual(instprm.instrument);
    expect(rejectedOn(q)).toBeNull();
    // A constant-wavelength .prm, and no instrument loaded.
    const cw = ["INS   BANK      1", "INS   HTYPE   PXCR", "INS  1 ICONS  1.540500  1.544300       0.0         0       0.7    0       0.5   ", "INS  1PRCF1     3    8      0.01", "INS  1PRCF11   2.0   -2.0   5.0   0.1", "INS  1PRCF12   2.0   3.0   0.01   0.01"].join("\n");
    expect(savedInstrumentRejected({ name: "cw.prm", text: cw }, parseInstrumentParameters(cw), true)).toBeNull();
    expect(savedInstrumentRejected({ name: "old.prm", text: "INS   HTYPE   PNTR\nINS  1 ICONS  20000 0" }, { kind: "tof", difC: 20000 }, false)).toBeNull();
  }, T);
});

describe("re-check finding 2: data on a bank the file has and could not read", () => {
  const PRM = ["INS   HTYPE   PNTR", "INS  1 ICONS  20000 0 0", "INS  2 ICONS  21000 NaN 0"].join("\n");
  const GSA = multiBankGsa([{ bank: 1, difC: 20000, start: 20000 }, { bank: 2, difC: 20100, start: 20000 }, { bank: 3, difC: 20100, start: 20000 }]);
  const mno = parseCif(readFileSync("examples/mcp/mno.cif", "utf8"));
  const page = (bank: number): PowderPage => withInstrumentFile(
    withPattern(withStructure(emptyPage(), mno), parseGsasHistogramPattern(GSA, "d", "three.gsa", { bank, radiation: { kind: "neutron-tof" } }), { name: "three.gsa", text: GSA, bank }), "two.prm", PRM).page;
  const REASON = 'ICONS difA "NaN" is not a number';

  it("no bank is taken for it by its difC: the page opens on the file's first bank and Refine is held", () => {
    const file = parseInstrumentFile(PRM);
    expect(file.unread).toEqual([{ bank: 2, record: "ICONS", reason: REASON }]);
    // Bank 1's difC is 0.5 % from the data's DIFC: close enough to pair, were bank 2 not in the file.
    expect(matchingInstrumentBank(file, { bank: 2, difC: 20100 })).toBeNull();
    expect(openingInstrumentBank(file, { bank: 2, difC: 20100 }).bank).toBe(1);
    expect(uncoveredDataBank(file, file.banks[0]!, { bank: 2, difC: 20100 })).toMatchObject({ dataBank: 2, instrumentBank: 1, fileBanks: [1], dataDifC: 20100, instrumentDifC: 20000, dataBankUnread: REASON });
    // A bank the file does not have at all still pairs by difC, as before; so does the data's own bank 1.
    expect(matchingInstrumentBank(file, { bank: 3, difC: 20100 })!.bank).toBe(1);
    expect(matchingInstrumentBank(file, { bank: 1, difC: 20000 })!.bank).toBe(1);
    expect(uncoveredDataBank(file, file.banks[0]!, { bank: 3, difC: 20100 })).toBeNull();
  }, T);

  it("on the page: the hold's lines name the unread bank, and nothing follows the data's bank", () => {
    const p = page(2);
    expect(p.instrument).toMatchObject({ difC: 20000 });
    expect(followDataBank(p)).toBeNull();
    const c = bankCoverage(p.session, p.instrument, p.instrumentLoaded)!;
    expect(c.startingPoint).toBe(false);
    const h = holdNote(c.uncovered);
    expect(h.line).toBe("Refine is off: the instrument file's bank 2 was not read, and another bank's calibration is not this bank's.");
    expect(h.detail).toContain(`This instrument file's bank 2, the data's bank, was not read: ${REASON}. The file's bank 1 is read, and none stands in for bank 2 unasked, however close its difC. The page still holds bank 1's parameters`);
    expect(h.detail).toContain("or start from another bank's parameters (the closest is bank 1's: difC 20000.0, 0.5 % from the data's DIFC 20100.0)");
    expect(h.banks.map((b) => b.bank)).toEqual([1]);
    const notes = agentInstrumentNotes(p.session.rawInstrument, true, c, p.instrument)!;
    expect(notes.refineHeld).toMatch(new RegExp(`^Refine is held: data bank 2's bank in the instrument file was not read \\(ICONS difA "NaN" is not a number; the file's bank 1 is read\\), and bank 1's calibration, which the page holds, gives wrong peak positions`));
    expect(notes.banksNotRead).toContain(`Bank 2 of the instrument file was not read: ${REASON}.`);
    // Data bank 1, and data bank 3 (not in the file): no hold.
    for (const b of [1, 3]) { const q = page(b); expect(bankCoverage(q.session, q.instrument, q.instrumentLoaded), `data bank ${b}`).toBeNull(); }
  }, T);

  it("the Copilot's refine is refused until the user takes bank 1 as a starting point; then the standing warning", async () => {
    const p = page(2);
    const held = sessionPort(p.session, p.instrument, { instrumentOnPage: true }).port;
    expect((await executor(fakeHost(held).host, "auto").ex.run("refine", {})).text).toContain("Refine is held: data bank 2's bank in the instrument file was not read");
    const over = withStartingPoint(p, 1)!;
    expect(over.session.rawInstrument!.startingPointFor).toBe(2);
    const c = bankCoverage(over.session, over.instrument, over.instrumentLoaded)!;
    expect(c.startingPoint).toBe(true);
    expect(startingPointWarning(c.uncovered).detail).toContain(`The instrument file's bank 2, the data's bank, was not read (${REASON}), and you chose to start from bank 1's parameters`);
    const notes = sessionPort(over.session, over.instrument, { instrumentOnPage: true }).port.state().instrumentNotes!;
    expect(notes.refineHeld).toBeUndefined();
    expect(notes.startingPoint).toMatch(/^Bank 1's parameters are the starting point for data bank 2/);
    // The choice is kept with the project.
    const again = reopened(over);
    expect(bankCoverage(again.session, again.instrument, again.instrumentLoaded)!.startingPoint).toBe(true);
    expect(rejectedOn(again)).toBeNull();
  }, T);
});

describe("re-check finding 3: no number that is not finite reaches a bundle's files", () => {
  const spec = (inst: InstrumentParameters) => buildPowderSpec(structure, pattern, inst, true, 1);
  const bundle = (program: "gsas2" | "fullprof", inst: InstrumentParameters, raw: { name: string; text: string } | null, more: Record<string, unknown> = {}) => {
    const s = spec(inst);
    return refinementBundle(program, structure, pattern, { name: "si", params: s.params, bindings: s.bindings, instrument: inst, ...(raw ? { rawInstrument: raw } : {}), ...more });
  };

  it("the review's file (FPATH1 and BNKPAR adding up to Infinity): the bundles are written, with no Infinity in them", () => {
    const text = ["INS   HTYPE   PNTR", "INS  1 ICONS  20000 0 0", "INS   FPATH1  1.7976931348623157e308", "INS  1BNKPAR  1.7976931348623157e308 150"].join("\n");
    const inst = parseInstrumentParameters(text);
    for (const program of ["gsas2", "fullprof"] as const) {
      const entries = bundle(program, inst, { name: "far.prm", text });
      for (const e of entries) if (typeof e.data === "string" && e.name !== "far.prm") expect(/NaN|Infinity/.test(e.data), `${program}: ${e.name}`).toBe(false);
    }
    // The angle the file gives is written; the flight path is the one derived from difC, as for a file without it.
    expect(String(bundle("gsas2", inst, { name: "far.prm", text }).find((e) => e.name === "si.instprm")!.data)).toMatch(/^2-theta:150$/m);
  }, T);

  it("whatever the instrument holds, a bundle with NaN or Infinity where a number goes is not written", () => {
    // The .instprm written from the model (no file of the user's), and the .pcr.
    expect(() => bundle("gsas2", { kind: "tof", difC: 20000, difA: Infinity }, null)).toThrow('GSAS-II bundle: si.instprm would hold a value that is not a finite number ("difA:Infinity"); the bundle is not written.');
    expect(() => bundle("gsas2", { kind: "tof", difC: 20000, zero: NaN }, null)).toThrow(/GSAS-II bundle: si\.instprm would hold a value that is not a finite number \("Zero:NaN"\)/);
    expect(() => bundle("fullprof", { kind: "tof", difC: 20000, zero: NaN }, null)).toThrow(/FullProf bundle: si\.pcr would hold a value that is not a finite number/);
    expect(() => bundle("fullprof", { kind: "tof", difC: 20000, difA: -Infinity }, null)).toThrow(/FullProf bundle: si\.pcr would hold a value that is not a finite number/);
    // The user's own .instprm with the refined values patched in is a written file too.
    const raw = { name: "x.instprm", text: "#GSAS-II instrument parameter file\nType:PNT\ndifC:20000\ndifA:0\nZero:0\n" };
    expect(() => bundle("gsas2", { kind: "tof", difC: 20000, difA: Infinity }, raw)).toThrow(/GSAS-II bundle: si\.instprm would hold a value that is not a finite number \("difA:\s*Infinity"\)/);
    // The script's own numbers: a background point that is not finite was written as 0.0.
    const s = spec({ kind: "tof", difC: 20000 });
    const params = s.params.map((p) => (p.kind === "background" ? { ...p, value: Infinity } : p));
    expect(() => refinementBundle("gsas2", structure, pattern, { name: "si", params, bindings: s.bindings, instrument: { kind: "tof", difC: 20000 } }))
      .toThrow(/GSAS-II bundle: a value for the script is (Infinity|NaN), which is not a finite number; the script is not written\./);
    // The same instrument with finite values is written, and the user's own file goes out as it is, whatever it holds.
    const odd = { name: "odd.instprm", text: "Type:PNT\ndifC:20000\nnote: NaN Infinity\n" };
    const entries = bundle("gsas2", { kind: "tof", difC: 20000, difA: 1.5, zero: -3 }, odd);
    expect(String(entries.find((e) => e.name === "odd.instprm")!.data)).toBe(odd.text);
  }, T);
});
