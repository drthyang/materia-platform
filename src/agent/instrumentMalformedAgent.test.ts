import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { InstrumentParameters } from "@/core/diffraction/instrument";
import type { PowderPattern } from "@/core/diffraction/types";
import type { PowderWorkspace } from "@/core/project/types";
import { refinementBundle } from "@/core/export/bundle";
import { parseCif } from "@/parsers/cif";
import { parseGsasHistogramPattern } from "@/parsers/gsasHistogram";
import { parseInstrumentFile } from "@/parsers/instrument";
import { emptyPage, withInstrumentFile, withPattern, withStructure, type PowderPage } from "@/app/powderPage";
import { bankCoverage, holdNote } from "@/app/bankFollow";
import { currentInstrumentBank, instrumentFileOf } from "@/app/bankChoice";
import { buildPowderSpec } from "@/app/powderSpec";
import { powderCurves } from "@/core/workflow/powder";
import { powderWorkspaceFrom, sessionFromPowderWorkspace } from "@/app/projectIo";
import { savedInstrumentRejected } from "@/app/savedInstrument";
import { executor, fakeHost, sessionPort } from "@/testSupport/agentHeadless";
import { FIVE_BANK_INSTPRM, IRF_ZD2TOT, SEMICOLON_CW_INSTPRM, SEMICOLON_TOF_INSTPRM, SIX_BANK_GSA } from "@/testSupport/instprmFixtures";

/**
 * A GSAS-II `.instprm`, a FullProf `.irf` and a constant-wavelength file with a
 * value that cannot be read, on the page (THY-133): what get_state, the report
 * and the exports say and hold, and what a project saved before does. The
 * readers' own tests are parsers/instrumentMalformed.test.ts. Synthetic files.
 */
const T = 60_000;
const structure = parseCif(readFileSync("examples/mcp/mno.cif", "utf8"));
const tof: PowderPattern = {
  id: "d", name: "d", xUnit: "tof", radiation: { kind: "neutron-tof" },
  points: Array.from({ length: 200 }, (_, i) => ({ x: 6000 * 4 ** (i / 199), yObs: 100, sigma: 10 })),
};
const twoTheta: PowderPattern = {
  id: "d", name: "d", xUnit: "twoTheta", radiation: { kind: "xray", wavelength: 1.25 },
  points: Array.from({ length: 200 }, (_, i) => ({ x: 20 + 0.4 * i, yObs: 100, sigma: 10 })),
};
const loaded = (name: string, text: string, pattern: PowderPattern = tof): PowderPage => withInstrumentFile(withPattern(withStructure(emptyPage(), structure), pattern, { name: "d.dat", text: "" }), name, text).page;
const portOf = (p: PowderPage) => sessionPort(p.session, p.instrument, { instrumentOnPage: true }).port;
const instrumentState = async (p: PowderPage): Promise<Record<string, unknown>> =>
  (JSON.parse((await executor(fakeHost(portOf(p)).host, true).ex.run("get_state", {})).text) as { instrument: Record<string, unknown> }).instrument;

const SIG1 = SEMICOLON_TOF_INSTPRM.replace("sig-1:-30.0", "sig-1:1e309");

describe("a file whose profile cannot be read", () => {
  it(".instprm, time of flight: the page's own profile rows; get_state and the report say why", async () => {
    const p = loaded("made_up.instprm", SIG1);
    expect(p.instrument).toEqual({ kind: "tof", difC: 7500.5, difA: -0.75, difB: 0.25, zero: 1.5 });
    expect(p.session.powderParams.some((r) => r.kind === "tofFileProfile")).toBe(false);
    expect(p.session.powderParams.every((r) => Number.isFinite(r.value))).toBe(true);
    const inst = await instrumentState(p);
    expect(inst.profile).toBeUndefined();
    expect(inst.fileNotRead).toBe("The profile of bank 1 is not read: sig-1 \"1e309\" is not a finite number. No profile is assembled from part of a set, and a value that is missing or is not a plain number is not taken as 0: the peak shape is the page's own refinable profile, starting from its generic values (α₁ = 1.5, β₀ = 0.02). Correct the record in the file and load it again to use the file's profile.");
    expect(JSON.stringify(portOf(p).reportInput!())).toContain('Not read: sig-1 \\"1e309\\" is not a finite number. The calibration (difC, difA, Zero) is the file\'s; the peak shape is the page\'s own profile.');
  }, T);

  it("constant wavelength: the same, in its own words", async () => {
    const p = loaded("made_up.instprm", SEMICOLON_CW_INSTPRM.replace("W:4.0", "W:4D0"), twoTheta);
    const inst = await instrumentState(p);
    expect(inst.fileNotRead).toBe("The profile of bank 1 is not read: W \"4D0\" has a Fortran D exponent, which is not read (write 4E0). No profile is assembled from part of a set, and a value that is missing or is not a plain number is not taken as 0: the peak shape is the page's own refinable profile, starting from its generic values. Correct the record in the file and load it again to use the file's profile.");
    expect(JSON.stringify(portOf(p).reportInput!())).toContain("The calibration (the wavelength and Zero) is the file's; the peak shape is the page's own profile.");
  }, T);

  it("a value beside the profile: the file's profile stands, and its line names the value", async () => {
    const inst = await instrumentState(loaded("made_up.irf", IRF_ZD2TOT.replace("TWOTH    75.000", "TWOTH    7.5D1")));
    expect((inst.profile as { from: string }).from).toBe("Profile as the file gives it, held, by FullProf's NPROF 9 function: its Lorentzian part and alph0 are not yet checked against a FullProf run, and it is not verified for Jana. Not read: TWOTH \"7.5D1\" has a Fortran D exponent, which is not read (write 7.5E1).");
    expect(inst.fileNotRead).toBeUndefined();
  }, T);

  it("a file read whole says none of this", async () => {
    for (const [name, text, pattern] of [["a.instprm", SEMICOLON_TOF_INSTPRM, tof], ["b.irf", IRF_ZD2TOT, tof], ["c.instprm", SEMICOLON_CW_INSTPRM, twoTheta]] as const) {
      const p = loaded(name, text, pattern);
      expect(JSON.stringify(await instrumentState(p)), name).not.toMatch(/[Nn]ot read/);
      expect(portOf(p).state().instrumentPrmBank, name).toBeUndefined();
    }
  }, T);

  it("the GSAS-II bundle writes the page's instrument, not the file's lines with the unreadable value; the .pcr takes no cut-short angle", () => {
    const text = SIG1.replace("2-theta:90.0", "2-theta:9D+1").replace(/;/g, "\n");
    const inst = parseInstrumentFile(text).banks[0]!.parameters;
    const spec = buildPowderSpec(structure, tof, inst, true, 1);
    const bundle = (program: "gsas2" | "fullprof", t: string, i: InstrumentParameters) => refinementBundle(program, structure, tof, { name: "m", params: spec.params, bindings: spec.bindings, instrument: i, rawInstrument: { name: "made_up.instprm", text: t } });
    const out = String(bundle("gsas2", text, inst).find((e) => e.name === "m.instprm")!.data);
    expect(out).not.toMatch(/1e309|9D\+1|Infinity|NaN/);
    // The calibration and the flight path are the file's, the rise (1.5) the page's own, not the file's 1.25.
    for (const line of ["difC:7500.5", "difA:-0.75", "Zero:1.5", "fltPath:30", "alpha:1.5"]) expect(out.split("\n")).toContain(line);
    // As shipped, beside it.
    expect(bundle("gsas2", text, inst).find((e) => e.name === "made_up.instprm")!.data).toBe(text);
    const angle = (t: string): string => String(bundle("fullprof", t, inst).find((e) => e.name.endsWith(".pcr"))!.data);
    const plain = SEMICOLON_TOF_INSTPRM.replace(/;/g, "\n");
    // Without a readable angle the .pcr is the one of a file that gives none; 9° (the old reading of 9D+1) is another.
    expect(angle(text)).toBe(angle(plain.replace("2-theta:90.0\n", "")));
    expect(angle(plain.replace("2-theta:90.0", "2-theta:9"))).not.toBe(angle(text));
  }, T);
});

describe("the zero of a constant-wavelength file whose profile is not read", () => {
  const TEXT = "Type:PNC\nLam:1.5\nZero:0.25\nU:3\nV:-1.5\nW:4D0\n";
  // Drawn with the zero at 0.25°, on the page's own model.
  const neutron: PowderPattern = (() => {
    const empty: PowderPattern = { ...twoTheta, radiation: { kind: "neutron", wavelength: 1.5 }, points: Array.from({ length: 1600 }, (_, i) => ({ x: 20 + 0.05 * i, yObs: 1 })) };
    const spec = buildPowderSpec(structure, empty, { kind: "constantWavelength", radiationKind: "neutron", wavelength: 1.5, zero: 0.25, u: 300, v: -300, w: 900 }, true, 1);
    const { yCalc } = powderCurves(structure, empty, spec.params.map((r) => (r.kind === "scale" ? { ...r, value: 1 } : r.kind === "background" ? { ...r, value: 0 } : r.kind === "zeroShift" ? { ...r, value: 0.25 } : r)), spec.bindings, spec.profile);
    const top = Math.max(...yCalc);
    return { ...empty, points: empty.points.map((q, i) => ({ ...q, yObs: (1e4 * yCalc[i]!) / top + 20 })) };
  })();
  it("has its row at the file's value, is in the calculated pattern and in both bundles", () => {
    const p = loaded("made_up.instprm", TEXT, neutron);
    expect(p.session.powderParams.find((r) => r.kind === "zeroShift")).toMatchObject({ value: 0.25, fixed: true });
    // The report says the wavelength and Zero are the file's: they are.
    expect(JSON.stringify(portOf(p).reportInput!())).toContain("The calibration (the wavelength and Zero) is the file's");
    const at = (zero: number) => powderCurves(structure, p.session.pattern, p.session.powderParams.map((r) => (r.kind === "zeroShift" ? { ...r, value: zero } : r)), p.session.powderBindings, p.session.powderProfile).yCalc;
    expect(at(0.25)).not.toEqual(at(0));
    const bundle = (program: "gsas2" | "fullprof") => refinementBundle(program, structure, p.session.pattern, { name: "m", params: p.session.powderParams, bindings: p.session.powderBindings, instrument: p.instrument, rawInstrument: { name: "made_up.instprm", text: TEXT } });
    expect(String(bundle("gsas2").find((e) => e.name === "m.instprm")!.data)).toMatch(/^Zero:0\.25$/m);
  }, T);
});

describe("the bundle beside a file with a value that was not read", () => {
  const inst = parseInstrumentFile(SEMICOLON_TOF_INSTPRM).banks[0]!.parameters;
  const spec = buildPowderSpec(structure, tof, inst, true, 1);
  const files = (program: "gsas2" | "fullprof", text: string) => refinementBundle(program, structure, tof, { name: "m", params: spec.params, bindings: spec.bindings, instrument: inst, rawInstrument: { name: "made_up.instprm", text } });
  const plain = SEMICOLON_TOF_INSTPRM.replace(/;/g, "\n");
  it("takes no superseded angle: the last 2-theta is the one, readable or not", () => {
    const pcr = (text: string): string => String(files("fullprof", text).find((e) => e.name.endsWith(".pcr"))!.data);
    const none = pcr(plain.replace("2-theta:90.0\n", ""));
    expect(pcr(plain.replace("2-theta:90.0", "2-theta:70\n2-theta:7D1"))).toBe(none);
    expect(pcr(plain.replace("2-theta:90.0", "2-theta:70"))).not.toBe(none);
    expect(pcr(plain.replace("2-theta:90.0", "2-theta:60\n2-theta:70"))).toBe(pcr(plain.replace("2-theta:90.0", "2-theta:70")));
  }, T);
  it("takes the reader's angle: the last of several on a line, with any separator, and the session's own bank's", () => {
    const pcr = (text: string, bank?: number): string => String(refinementBundle("fullprof", structure, tof, { name: "m", params: spec.params, bindings: spec.bindings, instrument: inst, rawInstrument: { name: "made_up.instprm", text, ...(bank !== undefined ? { bank } : {}) } }).find((e) => e.name.endsWith(".pcr"))!.data);
    const at = (angle: string): string => plain.replace("2-theta:90.0", angle);
    const [sixty, seventy] = [pcr(at("2-theta:60")), pcr(at("2-theta:70"))];
    expect(sixty).not.toBe(seventy);
    for (const angle of ["2-theta:60;2-theta:70", "2-theta:60\n2-theta=70", "2-theta=70", "2-theta 70"]) expect(pcr(at(angle)), angle).toBe(seventy);
    // Two banks: the angle was always the first's.
    const body = (angle: string): string => at(angle).split("\n").filter((l) => !l.startsWith("#")).join("\n");
    const two = `#Bank 1: a\n${body("2-theta:60").replace("difC:7500.5", "difC:5000")}\n#Bank 2: b\n${body("2-theta:70")}\n`;
    expect(pcr(two, 2)).toBe(seventy);
    expect(pcr(two)).toBe(seventy);
  }, T);
  it("a profile refused for its size: the bundle's is the page's, and nothing of the file's", () => {
    const text = "Type:PNC\nLam:1.5\nZero:0.25\nU:1e308\nV:-1.5\nW:4\nX:0.7\nY:0.9\nSH/L:0.002\n";
    const neutron: PowderPattern = { ...twoTheta, radiation: { kind: "neutron", wavelength: 1.5 } };
    const read = parseInstrumentFile(text).banks[0]!.parameters;
    const own = buildPowderSpec(structure, neutron, read, true, 1);
    const lines = String(refinementBundle("gsas2", structure, neutron, { name: "m", params: own.params, bindings: own.bindings, instrument: read, rawInstrument: { name: "made_up.instprm", text } }).find((e) => e.name === "m.instprm")!.data).split("\n");
    expect(lines).toContain("Zero:0.25");
    for (const theirs of [/^U:1e308/, /^X:0\.7$/, /^Y:0\.9$/, /^SH\/L:0\.002$/]) expect(lines.filter((l) => theirs.test(l))).toEqual([]);
  }, T);
  it("the .instprm holds no such value, however its line is written", () => {
    for (const line of ["sig-1:3D1", "sig-1=3D1", "sig-1 3D1", "sig-1", "Bank:1D0"]) {
      const out = String(files("gsas2", `${plain}${line}\n`).find((e) => e.name === "m.instprm")!.data);
      expect(out, line).not.toMatch(/D1|D0/);
      expect(out.split("\n").filter((l) => l !== "" && !/^(#.*|[^:=\s]+:.+)$/.test(l)), line).toEqual([]);
    }
  }, T);
});

describe("data whose own bank was not read", () => {
  it("Refine is held for it, whatever the file's format; get_state names the bank and the reason", async () => {
    const text = FIVE_BANK_INSTPRM.replace("difC:3320.25", "difC:3.32025D+3");
    const data = parseGsasHistogramPattern(SIX_BANK_GSA, "d", "six.gsa", { bank: 2, radiation: { kind: "neutron-tof" } });
    const p = withInstrumentFile(withPattern(withStructure(emptyPage(), structure), data, { name: "six.gsa", text: SIX_BANK_GSA, bank: 2 }), "five.instprm", text).page;
    expect(p.instrument).toMatchObject({ difC: 1210.5 });
    const c = bankCoverage(p.session, p.instrument, p.instrumentLoaded)!;
    expect(holdNote(c.uncovered).detail).toContain('This instrument file\'s bank 2, the data\'s bank, was not read: difC "3.32025D+3" has a Fortran D exponent, which is not read (write 3.32025E+3). The file\'s banks 1, 3, 4, 5 are read');
    const inst = await instrumentState(p);
    expect(inst.refineHeld).toContain("Refine is held: data bank 2's bank in the instrument file was not read (difC \"3.32025D+3\"");
    expect(inst.banksNotRead).toBe('Bank 2 of the instrument file was not read: difC "3.32025D+3" has a Fortran D exponent, which is not read (write 3.32025E+3). It has no calibration here and cannot be applied; the file\'s other banks are read. The user can correct the record in the file and load it again.');
  }, T);
});

/**
 * PR #254 holds a reopened project whose time-of-flight `.prm` is refused today.
 * Projects from the other formats are not checked, by the brief of THY-133:
 * these tests record what they do, for the owner's choice.
 */
describe("a project saved before the reader refused its file reopens as saved, and is not held", () => {
  const reopened = (p: PowderPage): PowderPage => {
    const ws = JSON.parse(JSON.stringify(powderWorkspaceFrom(p.session, p.result, p.instrument, p.instrumentLoaded, { fitRange: null, displayUnit: null, manualPeakD: [] }))) as PowderWorkspace;
    const r = sessionFromPowderWorkspace(ws, [structure]);
    return { session: r.session, instrument: r.instrument, instrumentLoaded: r.instrumentLoaded, result: r.result };
  };
  /** The page as an earlier version left it: the values it read, beside the text it read them from. */
  const savedWith = (good: string, bad: string, name: string, values: Partial<Extract<InstrumentParameters, { kind: "tof" }>>, bank?: number): PowderPage => {
    const p = withInstrumentFile(withPattern(withStructure(emptyPage(), structure), tof, { name: "d.dat", text: "" }), name, good, bank !== undefined ? { bank } : {}).page;
    return reopened({ ...p, instrument: { ...p.instrument, ...values } as InstrumentParameters, session: { ...p.session, rawInstrument: { ...p.session.rawInstrument!, text: bad } } });
  };

  it("one bank, now refused: the misread values stay, nothing is held and nothing is said", async () => {
    const p = savedWith(SEMICOLON_TOF_INSTPRM, SEMICOLON_TOF_INSTPRM.replace("difC:7500.5", "difC:7.5005D+3"), "one.instprm", { difC: 7.5005 });
    expect(p.instrument).toMatchObject({ difC: 7.5005 });
    expect(savedInstrumentRejected(p.session.rawInstrument, p.instrument, true)).toBeNull();
    expect(instrumentFileOf(p.session.rawInstrument!.text)).toBeNull();
    expect(bankCoverage(p.session, p.instrument, true)).toBeNull();
    const inst = await instrumentState(p);
    expect(inst.refineHeld).toBeUndefined();
    expect(inst.banksNotRead).toBeUndefined();
  }, T);

  it("one bank of several, now unread: the values are taken for no other bank's; the bank is named as not read; not held", async () => {
    const bad = FIVE_BANK_INSTPRM.replace("difC:3320.25", "difC:3.32025D+3");
    const p = savedWith(FIVE_BANK_INSTPRM, bad, "five.instprm", { difC: 3.32025 }, 2);
    expect(currentInstrumentBank(instrumentFileOf(bad), p.session.rawInstrument, p.instrument)).toBeNull();
    expect(savedInstrumentRejected(p.session.rawInstrument, p.instrument, true)).toBeNull();
    const inst = await instrumentState(p);
    expect(inst.refineHeld).toBeUndefined();
    expect(inst.banksNotRead).toContain("Bank 2 of the instrument file was not read");
  }, T);

  it("a profile now refused: the saved profile rows stay and are not disowned", async () => {
    const p = savedWith(SEMICOLON_TOF_INSTPRM, SIG1, "one.instprm", {});
    expect(p.session.powderParams.some((r) => r.kind === "tofFileProfile")).toBe(true);
    const inst = await instrumentState(p);
    expect(inst.fileNotRead).toBeUndefined();
    expect((inst.profile as { from: string }).from).toContain("Profile as the file gives it, held.");
  }, T);
});
