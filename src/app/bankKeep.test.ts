/**
 * Refinement values kept across a data-bank switch (app/bankKeep.ts): another
 * bank of the same data file, by the Data card's chooser or the same file
 * loaded again, keeps every refinement row's value (bit for bit) and its free,
 * fixed or tied state, but for the scale and background, which are each
 * bank's own (owner, 2026-12-01): the bank's stored ones, or an empty page's load's on
 * a first visit; the instrument's rows take the new bank's file
 * values (app/bankFollow.ts); one History step, which undo takes back whole;
 * a data bank the instrument file has no bank for keeps the values and Refine
 * stays held. Nothing is refined. Synthetic data; the instrument file is the
 * bundled NOMAD 2023A default.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { parseCif } from "@/parsers/cif";
import { parseGsasHistogramPattern } from "@/parsers/gsasHistogram";
import { parseInstrumentFile } from "@/parsers/instrument";
import { DEFAULT_INSTRUMENTS } from "@/app/defaultInstruments";
import { withCurrentTies } from "@/core/refinement/constraints";
import { withBackgroundTerms, withBackgroundType, withInstrumentFile, withParameter, withParameterTies, withPattern, withPhase, withoutPhase, withStructure, emptyPage, type PowderPage } from "@/app/powderPage";
import { bankCoverage, loadFollowStepLabel } from "@/app/bankFollow";
import { dataBankSwitch, followsInstrument, keptNote, keptStepLabel, landData, ownPerBank, scaleBackgroundOf, storedBankWindow, storedScaleBackground, withRefinementKept } from "@/app/bankKeep";
import { projectFileFor } from "@/app/projectIo";
import { parseProject, serializeProject } from "@/core/project/io";
import { powderWorkspaceFrom, sessionFromPowderWorkspace } from "@/app/projectIo";
import { snapProjectStructures } from "@/app/snapOnOpen";
import { lineage, recordStep, restoreStep, undoTarget } from "@/core/project/history";
import type { PowderWorkspace } from "@/core/project/types";
import type { RefinementParameter } from "@/core/refinement/types";
import { NOMAD_STYLE_GSA, multiBankGsa } from "@/testSupport/instprmFixtures";

const T = 30_000;
const NOMAD = DEFAULT_INSTRUMENTS.find((d) => d.instrument === "NOMAD")!;
const TEXT = readFileSync("examples/instruments/nomad/NOMAD_2023A_five_banks_Shifter_Si_640e_instrument_file.instprm", "utf8");
const structure = parseCif(readFileSync("examples/mcp/mno.cif", "utf8"));
const NAME = "made_up.gsa";

const patternOf = (bank: number, text = NOMAD_STYLE_GSA) => parseGsasHistogramPattern(text, "d", NAME, { bank, radiation: { kind: "neutron-tof" } });
const dataPage = (bank: number, text = NOMAD_STYLE_GSA): PowderPage => withPattern(withStructure(emptyPage(), structure), patternOf(bank, text), { name: NAME, text, bank });
const withDefault = (bank: number): PowderPage => withInstrumentFile(dataPage(bank), NOMAD.fileName, TEXT, { bundledDefault: NOMAD.id }).page;
/** The page with another bank's data on it (App.applyPowder's withPattern), before it lands. */
const toDataBank = (p: PowderPage, bank: number, text = NOMAD_STYLE_GSA): PowderPage => withPattern(p, patternOf(bank, text), { name: NAME, text, bank });
const workspaceOf = (p: PowderPage): PowderWorkspace => powderWorkspaceFrom(p.session, p.result, p.instrument, p.instrumentLoaded, { fitRange: null, displayUnit: null, manualPeakD: [] });
const row = (p: PowderPage, id: string) => p.session.powderParams.find((r) => r.id === id);
/** The rows a switch keeps: neither the instrument's nor the bank's own scale and background. */
const carried = (p: PowderPage): readonly RefinementParameter[] => p.session.powderParams.filter((r) => !followsInstrument(r) && !ownPerBank(r));
/** The bank's own rows: the Scale and Background groups. */
const own = (p: PowderPage): readonly RefinementParameter[] => p.session.powderParams.filter(ownPerBank);
const instrumentRows = (p: PowderPage): readonly RefinementParameter[] => p.session.powderParams.filter(followsInstrument);

/**
 * A page as a user leaves it after refining: a cosine background of six
 * terms, every row at a value no file or estimate gives, some rows freed and
 * some fixed, B_O1 tied to B_Mn1.
 */
function refinedOn(bank: number): PowderPage {
  const p = withDefault(bank);
  let s = withBackgroundType(p.session, "cosine");
  s = withBackgroundTerms(s, 6, p.instrument);
  s = withParameterTies(s, { equal: ["B_Mn1", "B_O1"] });
  let k = 0;
  s = {
    ...s,
    // The tied rows at what their ties give, as a refinement leaves them.
    powderParams: withCurrentTies(s.powderParams.map((r) => {
      k++;
      if (r.expression) return r;
      return { ...r, value: r.value * (1 + k * 0.0123456789) + k * 0.000317, fixed: followsInstrument(r) ? r.fixed : k % 3 === 0 };
    })),
  };
  return { ...p, session: s };
}

/**
 * Every carried row of `after` is `before`'s, bit for bit, in value, free
 * state and tie. Since 2026-12-01 the scale and background are each bank's
 * own, so they (and the background's type and terms) are not among the kept
 * rows: expectOwnScaleBackground checks them.
 */
function expectKept(before: PowderPage, after: PowderPage): void {
  const was = carried(before);
  const now = carried(after);
  expect(now.map((r) => r.id)).toEqual(was.map((r) => r.id));
  for (const r of was) {
    const n = now.find((x) => x.id === r.id)!;
    expect(n.value, r.id).toBe(r.value);
    expect(n.fixed, r.id).toBe(r.fixed);
    expect(n.expression, r.id).toBe(r.expression);
    expect(n.group, r.id).toBe(r.group);
  }
  expect(row(after, "B_O1")!.expression).toBe("= B_Mn1");
  // Never refined: no fit result on the page.
  expect(after.result).toBeNull();
}

/** `after`'s own scale and background are `source`'s, bit for bit: each row's value, starting value, free state and tie, and the background's type and terms. */
function expectOwnScaleBackground(after: PowderPage, source: PowderPage): void {
  const want = own(source);
  expect(own(after).map((r) => r.id)).toEqual(want.map((r) => r.id));
  for (const r of want) {
    const n = row(after, r.id)!;
    expect(n.value, r.id).toBe(r.value);
    expect(n.initialValue, r.id).toBe(r.initialValue);
    expect(n.fixed, r.id).toBe(r.fixed);
    expect(n.expression, r.id).toBe(r.expression);
    expect(n.group, r.id).toBe(r.group);
  }
  expect(after.session.powderProfile.backgroundType).toBe(source.session.powderProfile.backgroundType);
  expect(after.session.backgroundTerms).toBe(source.session.backgroundTerms);
}

/**
 * Bank `bank` of the file loaded onto an EMPTY page (the structure, the data,
 * then the NOMAD default on instrument bank `instrumentBank`, the data's own
 * by default): what a first visit to a bank starts its scale and background
 * from (hub decision, 2026-12-01: nothing from the bank left, not even its
 * term count).
 */
function emptyPageLoad(bank: number, opts: { readonly structure?: typeof structure; readonly instrumentBank?: number } = {}): PowderPage {
  const st = opts.structure ?? structure;
  const data = withPattern(withStructure(emptyPage(), st), patternOf(bank), { name: NAME, text: NOMAD_STYLE_GSA, bank });
  return withInstrumentFile(data, NOMAD.fileName, TEXT, { bundledDefault: NOMAD.id, bank: opts.instrumentBank ?? bank }).page;
}

describe("refinement values kept across a data-bank switch", () => {
  it("the chooser: bank 4 → 3 keeps every refinement row, and the instrument rows take bank 3's file values", () => {
    const before = refinedOn(4);
    const l = landData(before, toDataBank(before, 3), `Loaded data ${NAME}, bank 3`, "chooser");
    expect(l.kept).toEqual({ from: 4, to: 3 });
    expect(l.follow!.bank).toBe(3);
    expect(l.label).toBe("Data bank 4 → 3, bank 3's own scale and background");
    // Bank 3 was never on the page: its scale and background start as bank 3 loaded onto an empty page gives them.
    expect(l.restored).toBe(false);
    expect(l.note).toBe("Bank 3's scale and background start fresh; the rest kept from bank 4.");
    expectKept(before, l.page);
    expectOwnScaleBackground(l.page, emptyPageLoad(3));
    expect(l.page.session.rawData!.bank).toBe(3);
    expect(l.page.session.pattern).toEqual(patternOf(3));
    // The instrument follows: bank 3 of the file, its rows at the file's values, as the default clicked on bank 3 gives them.
    expect(l.page.instrument).toEqual(parseInstrumentFile(TEXT).banks.find((b) => b.bank === 3)!.parameters);
    expect(l.page.session.rawInstrument).toEqual({ name: NOMAD.fileName, text: TEXT, bank: 3, bundledDefault: NOMAD.id });
    const fresh = instrumentRows(withDefault(3));
    expect(instrumentRows(l.page).map((r) => r.id)).toEqual(fresh.map((r) => r.id));
    for (const r of fresh) {
      expect(row(l.page, r.id)!.value, r.id).toBe(r.value);
      expect(row(l.page, r.id)!.fixed, r.id).toBe(r.fixed);
    }
    expect(row(l.page, "zero")!.value).not.toBe(row(before, "zero")!.value);
  }, T);

  it("the instrument rows are the ones #179's switch marks (Instrument / profile), and every other row is kept", () => {
    const before = refinedOn(2);
    const ids = before.session.powderParams.map((r) => `${r.id}:${followsInstrument(r) ? "instrument" : "kept"}`);
    expect(ids).toContain("zero:instrument");
    expect(ids).toContain("tof_difC:instrument");
    expect(ids).toContain("tof_sig1:instrument");
    expect(ids).toContain("scale:kept");
    expect(ids).toContain("bkg0:kept");
    expect(ids).toContain("cell_a:kept");
    expect(ids).toContain("tofSampleGauss:kept");
    expect(ids).toContain("B_Mn1:kept");
  });

  it("a fresh load of the same file (opening on bank 1) keeps the values too; another file or the same bank does not", () => {
    const before = refinedOn(4);
    const l = landData(before, toDataBank(before, 1), `Loaded data ${NAME}, bank 1`, "load");
    expect(l.kept).toEqual({ from: 4, to: 1 });
    expect(l.label).toBe("Data bank 4 → 1, bank 1's own scale and background");
    expectKept(before, l.page);
    expectOwnScaleBackground(l.page, emptyPageLoad(1));
    expect(l.page.session.rawInstrument!.bank).toBe(1);
    // Another file: a new dataset, its scale and background start afresh (the load's own step).
    const other = multiBankGsa([1, 2, 3, 4, 5].map((bank) => ({ bank, difC: [1450, 2860, 5600, 9050, 9900][bank - 1]! })), ["# Instrument: NOMAD"]);
    const o = landData(before, withPattern(before, patternOf(1, other), { name: "next.gsa", text: other, bank: 1 }), "Loaded data next.gsa, bank 1", "load");
    expect(o.kept).toBeNull();
    expect(o.label).toBe(loadFollowStepLabel("Loaded data next.gsa, bank 1", 1));
    expect(o.page.session.powderProfile.backgroundType).not.toBe("cosine");
    expect(dataBankSwitch({ name: NAME, text: NOMAD_STYLE_GSA, bank: 4 }, { name: NAME, text: NOMAD_STYLE_GSA, bank: 4 })).toBeNull();
    expect(dataBankSwitch({ name: NAME, text: NOMAD_STYLE_GSA }, { name: NAME, text: NOMAD_STYLE_GSA })).toBeNull();
    expect(dataBankSwitch(undefined, { name: NAME, text: NOMAD_STYLE_GSA, bank: 2 })).toBeNull();
  }, T);

  it("is one History step: undo gives back the previous bank, its data, its instrument and every value", () => {
    const before = refinedOn(4);
    const l = landData(before, toDataBank(before, 3), `Loaded data ${NAME}, bank 3`, "chooser");
    let history = recordStep(null, { kind: "load", label: "Refined bank 4", structures: [structure], workspace: workspaceOf(before) });
    history = recordStep(history, { kind: "load", label: l.label, structures: [structure], workspace: workspaceOf(l.page) });
    expect(lineage(history).map((s) => s.label)).toEqual(["Refined bank 4", "Data bank 4 → 3, bank 3's own scale and background"]);
    // As App.goToStep restores a step: its structures read with the snap a project's open applies (snapOnOpen.ts).
    const step = restoreStep(history, undoTarget(history)!);
    const snapped = snapProjectStructures(step.structures, step.workspace);
    expect(snapped.snapped).toEqual([]);
    const undone = sessionFromPowderWorkspace(step.workspace as PowderWorkspace, [...snapped.structures]);
    expect(undone.session.rawData!.bank).toBe(4);
    expect(undone.session.rawInstrument!.bank).toBe(4);
    expect(undone.session.pattern.points).toEqual(before.session.pattern.points);
    expect(undone.instrument).toEqual(before.instrument);
    expect(undone.session.powderProfile.backgroundType).toBe("cosine");
    expect(undone.session.backgroundTerms).toBe(6);
    expect(undone.session.powderParams).toEqual(before.session.powderParams);
    for (const r of before.session.powderParams) expect(undone.session.powderParams.find((x) => x.id === r.id)!.value, r.id).toBe(r.value);
  }, T);

  it("bank 6, which the 2023A file does not cover: the values are kept, the instrument stays, and Refine is held", () => {
    const before = refinedOn(4);
    const l = landData(before, toDataBank(before, 6), `Loaded data ${NAME}, bank 6`, "chooser");
    expect(l.follow).toBeNull();
    expect(l.kept).toEqual({ from: 4, to: 6 });
    expect(l.label).toBe("Data bank 4 → 6, bank 6's own scale and background");
    expectKept(before, l.page);
    expectOwnScaleBackground(l.page, emptyPageLoad(6, { instrumentBank: 4 }));
    // The instrument held is bank 4's, its rows at bank 4's file values.
    expect(l.page.session.rawInstrument!.bank).toBe(4);
    expect(l.page.instrument).toEqual(before.instrument);
    for (const r of instrumentRows(withDefault(4))) expect(row(l.page, r.id)!.value, r.id).toBe(r.value);
    const c = bankCoverage(l.page.session, l.page.instrument, l.page.instrumentLoaded)!;
    expect(c.uncovered.dataBank).toBe(6);
    expect(c.startingPoint).toBe(false);
  }, T);

  it("view-only rows (TOF data with no instrument) are not kept, and the page says nothing of it", () => {
    const before = dataPage(4);
    const after = toDataBank(before, 3);
    expect(withRefinementKept(before, after)).toBe(after);
    const l = landData(before, after, `Loaded data ${NAME}, bank 3`, "chooser");
    expect(l.kept).toBeNull();
    expect(l.label).toBe(`Loaded data ${NAME}, bank 3`);
  });

  it("names the step and the card's line", () => {
    expect(keptStepLabel({ from: 4, to: 3 })).toBe("Data bank 4 → 3, bank 3's own scale and background");
    expect(keptStepLabel({ from: 4, to: 5 }, true)).toBe("Data bank 4 → 5, bank 5's own scale, background and fit window");
    // The card's line says first that the scale and background are the bank's own (2026-12-01).
    expect(keptNote({ from: 4, to: 3 })).toBe("Bank 3's scale and background start fresh; the rest kept from bank 4.");
    expect(keptNote({ from: 3, to: 4 }, false, true)).toBe("Bank 4's own scale and background restored; the rest kept from bank 3.");
    expect(keptNote({ from: 4, to: 5 }, true)).toBe("Bank 5's scale and background start fresh, its fit window set; the rest kept from bank 4.");
    expect(keptNote({ from: 5, to: 4 }, true, true)).toBe("Bank 4's own scale and background restored, its fit window set; the rest kept from bank 5.");
  });
});

describe("fit windows stored per bank with the data file", () => {
  const WINDOWS = { "4": { min: 3000, max: 17067.65 }, "5": { min: 4000, max: 15300 } };
  /** The refined bank-4 page with the file's windows (as the NOMAD example carries them). */
  const windowed = (): PowderPage => {
    const p = refinedOn(4);
    return { ...p, session: { ...p.session, rawData: { ...p.session.rawData!, bankWindows: WINDOWS } } };
  };
  const workspaceAt = (p: PowderPage, fitRange: { min: number; max: number } | null): PowderWorkspace =>
    powderWorkspaceFrom(p.session, p.result, p.instrument, p.instrumentLoaded, { fitRange, displayUnit: null, manualPeakD: [] });

  it("4 → 5 → 4 gives each bank's window exactly, keeps every value, and Undo restores the window and the bank", () => {
    const at4 = windowed();
    const to5 = landData(at4, toDataBank(at4, 5), `Loaded data ${NAME}, bank 5`, "chooser");
    expect(to5.window).toEqual({ min: 4000, max: 15300 });
    expect(to5.label).toBe("Data bank 4 → 5, bank 5's own scale, background and fit window");
    expect(to5.page.session.rawData!.bankWindows).toEqual(WINDOWS);
    expectKept(at4, to5.page);
    const back = landData(to5.page, toDataBank(to5.page, 4), `Loaded data ${NAME}, bank 4`, "chooser");
    expect(back.window).toEqual({ min: 3000, max: 17067.65 });
    expect(back.page.session.rawData!.bank).toBe(4);
    expectKept(at4, back.page);
    expectOwnScaleBackground(back.page, at4);
    // The steps as App records them: each with the window the page then shows.
    let history = recordStep(null, { kind: "load", label: "Refined bank 4", structures: [structure], workspace: workspaceAt(at4, WINDOWS["4"]) });
    history = recordStep(history, { kind: "load", label: to5.label, structures: [structure], workspace: workspaceAt(to5.page, to5.window) });
    const undone = sessionFromPowderWorkspace(restoreStep(history, undoTarget(history)!).workspace as PowderWorkspace, [structure]);
    expect(undone.view.fitRange).toEqual({ min: 3000, max: 17067.65 });
    expect(undone.session.rawData!.bank).toBe(4);
    expect(undone.session.powderParams).toEqual(at4.session.powderParams);
  }, T);

  it("a bank with no stored window gets the whole data, as before, and keeps the file's windows for later", () => {
    const at4 = windowed();
    const to3 = landData(at4, toDataBank(at4, 3), `Loaded data ${NAME}, bank 3`, "chooser");
    expect(to3.window).toBeNull();
    expect(to3.label).toBe("Data bank 4 → 3, bank 3's own scale and background");
    expect(to3.page.session.rawData!.bankWindows).toEqual(WINDOWS);
    expect(storedBankWindow(to3.page.session.rawData, 5)).toEqual({ min: 4000, max: 15300 });
  }, T);

  it("another file drops the windows; a file without them switches as before", () => {
    const at4 = windowed();
    const other = multiBankGsaOther();
    const l = landData(at4, toDataBank(at4, 5, other), `Loaded data ${NAME}, bank 5`, "load");
    expect(l.window).toBeNull();
    expect(l.page.session.rawData!.bankWindows).toBeUndefined();
    const plain = refinedOn(4);
    const p = landData(plain, toDataBank(plain, 5), `Loaded data ${NAME}, bank 5`, "chooser");
    expect(p.window).toBeNull();
    expect(p.page.session.rawData!.bankWindows).toBeUndefined();
  }, T);

  it("is saved inside the data file's record and read back; a project without it opens unchanged", () => {
    const at4 = windowed();
    const save = (p: PowderPage) => serializeProject(projectFileFor({ structures: [structure], workspace: workspaceAt(p, WINDOWS["4"]), title: "t", step: 0 }));
    const back = parseProject(save(at4));
    expect((back.workspace as PowderWorkspace).rawData!.bankWindows).toEqual(WINDOWS);
    expect(sessionFromPowderWorkspace(back.workspace as PowderWorkspace, back.structures).session.rawData!.bankWindows).toEqual(WINDOWS);
    // Without the map: the file has no such key and reads back as it was written.
    const plain = refinedOn(4);
    const text = save(plain);
    expect(text).not.toContain("bankWindows");
    const reread = parseProject(text);
    expect(reread).toEqual(parseProject(text));
    // The record as the page holds it, with its reading of TOF abscissae stated (GSAS-II's: parsers/tofBins.ts).
    expect((reread.workspace as PowderWorkspace).rawData).toEqual({ ...plain.session.rawData, tofAbscissae: "binEdges" });
    // A malformed map is refused with its path.
    const bad = text.replace(`"bank": 4`, `"bank": 4, "bankWindows": { "x": { "min": 1, "max": 2 } }`);
    expect(bad).not.toBe(text);
    expect(() => parseProject(bad)).toThrow(/bankWindows/);
  }, T);
});

describe("each bank's own scale and background, stored with the data file", () => {
  /** The refined bank-4 page with a user tie on two background rows. */
  const at4Tied = (): PowderPage => {
    const p = refinedOn(4);
    return { ...p, session: withParameterTies(p.session, { equal: ["bkg1", "bkg2"] }) };
  };
  const switchTo = (p: PowderPage, bank: number) => landData(p, toDataBank(p, bank), `Loaded data ${NAME}, bank ${bank}`, "chooser");
  /** Bank 3's page as a user leaves it: its own background (Chebyshev, 4 terms), its scale freed and moved, a coefficient fixed. */
  const workedOn3 = (p: PowderPage): PowderPage => {
    let s = withBackgroundType(p.session, "chebyshev");
    s = withBackgroundTerms(s, 4, p.instrument);
    s = withParameter(s, "scale", { value: row(p, "scale")!.value * 1.618033, fixed: false });
    s = withParameter(s, "bkg2", { value: 0.271828, fixed: true });
    return { ...p, session: s };
  };

  it("4 → 3 → 4 gives bank 4 its own scale and background bit for bit; 3 → 4 → 3 gives bank 3 its own", () => {
    const at4 = at4Tied();
    expect(row(at4, "bkg2")!.expression).toBe("= bkg1");
    const to3 = switchTo(at4, 3);
    expect(to3.restored).toBe(false);
    expectOwnScaleBackground(to3.page, emptyPageLoad(3));
    expectKept(at4, to3.page);
    // Bank 4's own are stored with the file as the page left them.
    expect(storedScaleBackground(to3.page.session.rawData, 4)).toEqual(scaleBackgroundOf(at4.session));
    expect(storedScaleBackground(to3.page.session.rawData, 4)!.backgroundType).toBe("cosine");
    expect(storedScaleBackground(to3.page.session.rawData, 3)).toBeNull();

    const on3 = workedOn3(to3.page);
    const back = switchTo(on3, 4);
    expect(back.kept).toEqual({ from: 3, to: 4 });
    expect(back.restored).toBe(true);
    expect(back.note).toBe("Bank 4's own scale and background restored; the rest kept from bank 3.");
    expectOwnScaleBackground(back.page, at4);
    expect(row(back.page, "bkg2")!.expression).toBe("= bkg1");
    expect(back.page.session.powderProfile.backgroundType).toBe("cosine");
    expect(back.page.session.backgroundTerms).toBe(6);
    // Every other row as bank 3 left it (bank 3 kept bank 4's): the switch back keeps them too.
    expectKept(at4, back.page);
    for (const r of carried(on3)) expect(row(back.page, r.id)!.value, r.id).toBe(r.value);
    // The instrument rows are bank 4's file values again.
    for (const r of instrumentRows(withDefault(4))) expect(row(back.page, r.id)!.value, r.id).toBe(r.value);
    expect(storedScaleBackground(back.page.session.rawData, 3)).toEqual(scaleBackgroundOf(on3.session));

    const again = switchTo(back.page, 3);
    expect(again.restored).toBe(true);
    expectOwnScaleBackground(again.page, on3);
    expect(again.page.session.backgroundTerms).toBe(4);
    expect(row(again.page, "bkg2")!.value).toBe(0.271828);
    expect(row(again.page, "bkg2")!.fixed).toBe(true);
  }, T);

  it("a first visit to a bank starts as it would on an empty page, the other banks' stored values left as they are", () => {
    const at4 = at4Tied();
    const to3 = switchTo(at4, 3);
    const to5 = switchTo(workedOn3(to3.page), 5);
    expect(to5.restored).toBe(false);
    expect(to5.note).toBe("Bank 5's scale and background start fresh; the rest kept from bank 3.");
    // The first-visit start is bank 5 loaded onto an empty page (hub decision 2026-12-01; it was bank 5 loaded
    // onto bank 3's page, which carried bank 3's term count): nothing from the bank left.
    expectOwnScaleBackground(to5.page, emptyPageLoad(5));
    expect(Object.keys(to5.page.session.rawData!.bankScaleBackground!).sort()).toEqual(["3", "4"]);
    expect(storedScaleBackground(to5.page.session.rawData, 4)).toEqual(scaleBackgroundOf(at4.session));
  }, T);

  it("a first visit takes the instrument's default background type and count, not the bank left's (9 cosine terms on bank 4)", () => {
    const p = refinedOn(4);
    const at4: PowderPage = { ...p, session: withBackgroundTerms(p.session, 9, p.instrument) };
    expect(at4.session.backgroundTerms).toBe(9);
    expect(at4.session.powderProfile.backgroundType).toBe("cosine");
    const to3 = switchTo(at4, 3);
    const empty = emptyPageLoad(3);
    expect(empty.session.backgroundTerms).toBe(4);
    expect(empty.session.powderProfile.backgroundType).toBeUndefined();
    expectOwnScaleBackground(to3.page, empty);
    expect(own(to3.page).filter((r) => r.kind === "background").map((r) => r.id)).toEqual(["bkg0", "bkg1", "bkg2", "bkg3"]);
    expectKept(at4, to3.page);
    // Back on bank 4: its 9 cosine terms again.
    const back = switchTo(to3.page, 4);
    expectOwnScaleBackground(back.page, at4);
    expect(back.page.session.backgroundTerms).toBe(9);
  }, T);

  it("an added phase: each phase's scale is the bank's own; on a first visit the added phase's is estimated on that bank", () => {
    const p = refinedOn(4);
    const extra = { ...parseCif(readFileSync("examples/mcp/mn3ga.cif", "utf8")), id: "mn3ga" };
    const at4: PowderPage = { ...p, session: withParameter(withPhase(p.session, extra, p.instrument), "p1_scale", { value: 0.0123, fixed: false }) };
    expect(own(at4).map((r) => r.id)).toContain("p0_scale");
    const to3 = switchTo(at4, 3);
    expect(to3.page.session.extraPhases.map((x) => x.id)).toEqual(["mn3ga"]);
    expect(carried(to3.page).map((r) => [r.id, r.value, r.fixed, r.expression])).toEqual(carried(at4).map((r) => [r.id, r.value, r.fixed, r.expression]));
    // The primary phase's scale and the background are an empty page's load of bank 3; the added phase's, its seed on bank 3 as adding it there gives.
    const fresh = emptyPageLoad(3);
    const added: PowderPage = { ...fresh, session: withPhase(fresh.session, extra, fresh.instrument) };
    expect(row(to3.page, "p0_scale")!.value).toBe(row(fresh, "scale")!.value);
    expect(row(to3.page, "p0_scale")!.fixed).toBe(row(fresh, "scale")!.fixed);
    expect(row(to3.page, "p1_scale")!.value).toBe(row(added, "p1_scale")!.value);
    expect(own(to3.page).filter((r) => r.kind === "background")).toEqual(own(fresh).filter((r) => r.kind === "background"));
    const back = switchTo(to3.page, 4);
    expectOwnScaleBackground(back.page, at4);
    expect(row(back.page, "p1_scale")!.value).toBe(0.0123);
  }, T);

  it("a CIF replaced between visits: bank 4's stored values are for another model, so bank 4 starts fresh, and the note says so", () => {
    const to3 = switchTo(at4Tied(), 3);
    const other = { ...parseCif(readFileSync("examples/mcp/mn3ga.cif", "utf8")), id: "mn3ga" };
    expect(other.id).not.toBe(structure.id);
    const replaced = withStructure(to3.page, other);
    // The data stay, but bank 4's entry for the old model goes with it (withStructure); the file's windows and bank stay.
    expect(storedScaleBackground(to3.page.session.rawData, 4)!.phases).toEqual([structure.id]);
    expect(storedScaleBackground(replaced.session.rawData, 4)).toBeNull();
    expect(replaced.session.rawData!.bank).toBe(3);
    const back = switchTo(replaced, 4);
    expect(back.kept).toEqual({ from: 3, to: 4 });
    expect(back.restored).toBe(false);
    expect(back.note).toBe("Bank 4's scale and background start fresh; the rest kept from bank 3.");
    expectOwnScaleBackground(back.page, emptyPageLoad(4, { structure: other }));
    // The bank left is stored for the new model.
    expect(storedScaleBackground(back.page.session.rawData, 3)!.phases).toEqual([other.id]);
  }, T);

  it("Replace CIF between visits with the user's own files (both id \"loaded\", as App.onLoadCif gives every one): bank 4 starts fresh, not at the old model's scale", () => {
    // App.onLoadCif: every user CIF is `{ ...parsed, id: "loaded" }`, put on the page by withStructure (Load CIF and Replace CIF alike).
    const mine = { ...structure, id: "loaded" };
    const other = { ...parseCif(readFileSync("examples/mcp/mn3ga.cif", "utf8")), id: "loaded" };
    const onData = withPattern(withStructure(emptyPage(), mine), patternOf(4), { name: NAME, text: NOMAD_STYLE_GSA, bank: 4 });
    const loaded = withInstrumentFile(onData, NOMAD.fileName, TEXT, { bundledDefault: NOMAD.id, bank: 4 }).page;
    // 1. Bank 4's scale set to 7.5.
    const at4: PowderPage = { ...loaded, session: withParameter(loaded.session, "scale", { value: 7.5 }) };
    // 2. To bank 3. 3. Replace CIF with another structure.
    const on3 = switchTo(at4, 3).page;
    const replaced = withStructure(on3, other);
    // The data file's record stays but for the stored scales and backgrounds, which belong to the model replaced.
    const { bankScaleBackground: _forOldModel, ...data } = on3.session.rawData!;
    expect(replaced.session.rawData).toEqual(data);
    // 4. Back to bank 4: a first visit for this model, as the bank loaded onto an empty page with it gives.
    const back = switchTo(replaced, 4);
    expect(back.kept).toEqual({ from: 3, to: 4 });
    expect([back.restored, back.note, row(back.page, "scale")!.value]).toEqual([false, "Bank 4's scale and background start fresh; the rest kept from bank 3.", row(emptyPageLoad(4, { structure: other }), "scale")!.value]);
    expectOwnScaleBackground(back.page, emptyPageLoad(4, { structure: other }));
    // The same model, no replace: bank 4's own 7.5 comes back, as before.
    const same = switchTo(on3, 4);
    expect([same.restored, row(same.page, "scale")!.value]).toEqual([true, 7.5]);
  }, T);

  it("an added phase taken out between visits: bank 4 starts fresh, not a restored background beside an estimated scale", () => {
    const p = refinedOn(4);
    const extra = { ...parseCif(readFileSync("examples/mcp/mn3ga.cif", "utf8")), id: "mn3ga" };
    const at4: PowderPage = { ...p, session: withPhase(p.session, extra, p.instrument) };
    const to3 = switchTo(at4, 3);
    const single: PowderPage = { ...to3.page, session: withoutPhase(to3.page.session, "mn3ga", to3.page.instrument) };
    const back = switchTo(single, 4);
    expect(back.restored).toBe(false);
    expect(back.note).toBe("Bank 4's scale and background start fresh; the rest kept from bank 3.");
    expectOwnScaleBackground(back.page, emptyPageLoad(4));
  }, T);

  it("Undo of the switch back gives bank 3's page again, its record of bank 4 with it", () => {
    const on3 = workedOn3(switchTo(at4Tied(), 3).page);
    const back = switchTo(on3, 4);
    let history = recordStep(null, { kind: "load", label: "Worked on bank 3", structures: [structure], workspace: workspaceOf(on3) });
    history = recordStep(history, { kind: "load", label: back.label, structures: [structure], workspace: workspaceOf(back.page) });
    expect(lineage(history).map((s) => s.label)).toEqual(["Worked on bank 3", "Data bank 3 → 4, bank 4's own scale and background"]);
    const step = restoreStep(history, undoTarget(history)!);
    const undone = sessionFromPowderWorkspace(step.workspace as PowderWorkspace, [...snapProjectStructures(step.structures, step.workspace).structures]);
    expect(undone.session.rawData!.bank).toBe(3);
    expect(undone.session.powderParams).toEqual(on3.session.powderParams);
    expect(undone.session.backgroundTerms).toBe(4);
    expect(undone.session.powderProfile.backgroundType).toBe("chebyshev");
    expect(undone.session.rawData!.bankScaleBackground).toEqual(on3.session.rawData!.bankScaleBackground);
  }, T);

  it("is saved inside the data file's record and read back; a project without it opens unchanged; a malformed one is refused", () => {
    const back = switchTo(workedOn3(switchTo(at4Tied(), 3).page), 4);
    const save = (p: PowderPage) => serializeProject(projectFileFor({ structures: [structure], workspace: workspaceOf(p), title: "t", step: 0 }));
    const text = save(back.page);
    const reread = parseProject(text);
    const map = back.page.session.rawData!.bankScaleBackground!;
    expect(Object.keys(map).sort()).toEqual(["3", "4"]);
    expect((reread.workspace as PowderWorkspace).rawData!.bankScaleBackground).toEqual(map);
    const opened = sessionFromPowderWorkspace(reread.workspace as PowderWorkspace, reread.structures);
    expect(opened.session.rawData!.bankScaleBackground).toEqual(map);
    expect(opened.session.powderParams).toEqual(back.page.session.powderParams);
    // Opened and switched: bank 3 gets its own again, as on the page it was saved from.
    const reopened: PowderPage = { ...back.page, session: opened.session };
    expectOwnScaleBackground(switchTo(reopened, 3).page, switchTo(back.page, 3).page);

    // A project saved before (no switch made): no such key, and it reads back as written.
    const plain = refinedOn(4);
    const old = save(plain);
    expect(old).not.toContain("bankScaleBackground");
    const oldRead = parseProject(old);
    expect((oldRead.workspace as PowderWorkspace).rawData).toEqual({ ...plain.session.rawData, tofAbscissae: "binEdges" });
    expect(sessionFromPowderWorkspace(oldRead.workspace as PowderWorkspace, oldRead.structures).session.powderParams).toEqual(plain.session.powderParams);

    // Malformed maps are refused with their path.
    const parsed = JSON.parse(text) as { workspace: { rawData: { bankScaleBackground: Record<string, Record<string, unknown>> } } };
    const broken = (f: (m: Record<string, Record<string, unknown>>) => void): string => {
      const copy = structuredClone(parsed);
      f(copy.workspace.rawData.bankScaleBackground);
      return JSON.stringify(copy);
    };
    expect(() => parseProject(broken((m) => { m.x = m["4"]!; }))).toThrow(/bankScaleBackground/);
    expect(() => parseProject(broken((m) => { m["4"]!.backgroundTerms = 0; }))).toThrow(/bankScaleBackground\.4\.backgroundTerms/);
    expect(() => parseProject(broken((m) => { m["4"]!.backgroundType = "spline"; }))).toThrow(/bankScaleBackground\.4\.backgroundType/);
    expect(() => parseProject(broken((m) => { (m["4"]!.rows as { kind: string }[])[0]!.kind = "cellLength"; }))).toThrow(/bankScaleBackground\.4\.rows/);
    expect(() => parseProject(broken((m) => { m["4"]!.phases = []; }))).toThrow(/bankScaleBackground\.4\.phases/);
  }, T);
});

/** The made-up six-bank file with other counts: another file of the same banks. */
function multiBankGsaOther(): string {
  return NOMAD_STYLE_GSA.replace("# File generated by a made-up reduction:", "# File generated by another made-up reduction:");
}

/**
 * A project saved before 2026-11-30 holds a TOF pattern read as written
 * (parsers/tofBins.ts, rawData.tofAbscissae "asWritten"). A bank switch reads
 * the other bank the same way, so the kept cell still fits; loading the file
 * again reads it as GSAS-II does, the structure carried (docs/PROJECT_FORMAT.md,
 * "Reading versions").
 */
describe("the reading of TOF abscissae across a bank switch and a load", () => {
  const asOld = (p: PowderPage): PowderPage => {
    const pattern = parseGsasHistogramPattern(NOMAD_STYLE_GSA, "d", NAME, { bank: 4, radiation: { kind: "neutron-tof" }, tofAbscissae: "asWritten" });
    return { ...p, session: { ...p.session, pattern, rawData: { ...p.session.rawData!, tofAbscissae: "asWritten" } } };
  };

  it("an old project's bank switch keeps its reading", () => {
    const before = asOld(refinedOn(4));
    const raw = before.session.rawData!;
    const bank3 = parseGsasHistogramPattern(NOMAD_STYLE_GSA, "d", NAME, { bank: 3, radiation: { kind: "neutron-tof" }, tofAbscissae: raw.tofAbscissae! });
    const l = landData(before, withPattern(before, bank3, { name: NAME, text: NOMAD_STYLE_GSA, bank: 3, tofAbscissae: raw.tofAbscissae! }), `Loaded data ${NAME}, bank 3`, "chooser");
    expect(l.kept).toEqual({ from: 4, to: 3 });
    expect(l.page.session.rawData!.tofAbscissae).toBe("asWritten");
    expectKept(before, l.page);
    expect(l.page.session.pattern.points.length).toBe(patternOf(3).points.length + 1);
  }, T);

  it("loading the file again reads it as GSAS-II does, the structure where the last fit left it", () => {
    const before = asOld(refinedOn(4));
    const next = withPattern(before, patternOf(4), { name: NAME, text: NOMAD_STYLE_GSA, bank: 4, tofAbscissae: "binEdges" });
    const l = landData(before, next, `Loaded data ${NAME}`, "load");
    expect(l.kept).toBeNull();
    expect(l.page.session.rawData!.tofAbscissae).toBe("binEdges");
    expect(l.page.session.pattern).toEqual(patternOf(4));
    for (const id of ["cell_a", "B_Mn1", "B_O1"]) expect(row(l.page, id)!.value, id).toBe(row(before, id)!.value);
  }, T);
});
