/**
 * The axial asymmetry's default (the owner's decision, 2026-12-12; THY-88
 * item 4): ON when a loaded instrument file gives S/L and H/L, at the file's
 * values with no floor; off otherwise. Only a load decides it: a saved
 * project opens as it was saved, and the user (and the Agent) can still
 * switch it off.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseCif } from "@/parsers/cif";
import { parseInstrumentParameters } from "@/parsers/instrument";
import { parsePowderData } from "@/parsers/powderData";
import { parseProject, serializeProject } from "@/core/project/io";
import type { InstrumentParameters } from "@/core/diffraction/instrument";
import type { PowderPattern } from "@/core/diffraction/types";
import type { StructureModel } from "@/core/crystal/types";
import { loadedSession, newSession, type Session } from "@/app/powderSession";
import { resolveTies } from "@/core/refinement/constraints";
import {
  emptyPage, openedPage, powderPageCurves, withBackgroundTerms, withCorrections, withInstrumentFile, withPattern, withStructure, type PowderPage,
} from "@/app/powderPage";
import { withRefinementKept } from "@/app/bankKeep";
import { powderWorkspaceFrom, projectFileFor, sessionFromPowderWorkspace } from "@/app/projectIo";
import { executor, fakeHost, sessionPort } from "@/testSupport/agentHeadless";

const DIR = resolve(__dirname, "../../examples/mcp");
const read = (name: string): string => readFileSync(resolve(DIR, name), "utf8");
const DATA = { name: "mn3ga_30k_sim.xye", text: read("mn3ga_30k_sim.xye") };
/** Example 3's GSAS-II instrument file (constant wavelength, U V W, SH/L:0.002) with another SH/L, or none (null). */
const instprm = (shl: string | null): { name: string; text: string } => {
  const text = read("mn3ga_30k.instprm");
  expect(text).toMatch(/^SH\/L:0\.002$/m);
  return { name: "mn3ga_30k.instprm", text: shl === null ? text.replace(/^SH\/L:.*\n/m, "") : text.replace(/^SH\/L:.*$/m, `SH/L:${shl}`) };
};
const structure = (): StructureModel => ({ ...parseCif(read("mn3ga_30k_nuclear.cif"), "loaded"), id: "loaded" });
const pattern = (): PowderPattern => parsePowderData(DATA.text, { id: "loaded-powder", name: DATA.name, xUnit: "twoTheta", radiation: { kind: "neutron", wavelength: 1.54 } });

/** A page opened as a user loads the files: the structure, the instrument file, then the data. */
const opened = (shl: string | null): PowderPage => {
  const file = instprm(shl);
  return openedPage(structure(), parseInstrumentParameters(file.text), pattern(), { instrument: file, data: DATA });
};
const asymRows = (s: Session) => s.powderParams.filter((p) => p.kind === "asymSL" || p.kind === "asymHL");
const yCalc = (s: Session): readonly number[] => powderPageCurves(s).curves.yCalc;
const VIEW = { fitRange: null, displayUnit: null, manualPeakD: [] };
/** The session through a project file and back. */
const reopened = (p: PowderPage) => {
  const ws = powderWorkspaceFrom(p.session, null, p.instrument, p.instrumentLoaded, VIEW);
  const file = parseProject(serializeProject(projectFileFor({ structures: [p.session.structure], workspace: ws, title: "t" })));
  if (file.workspace.technique !== "powder") throw new Error("technique");
  return { workspace: file.workspace, ...sessionFromPowderWorkspace(file.workspace, file.structures) };
};

describe("axial asymmetry: on from the load when the instrument file gives S/L and H/L", () => {
  it("instrument, then data: on, at the file's values, the rows held, H/L following S/L", () => {
    const p = opened("0.002");
    expect(p.session.corrections).toEqual({ asymmetry: true });
    const [sl, hl] = asymRows(p.session);
    // GSAS-II's SH/L = (S + H)/L, S and H equal: 0.002 is 0.001 each.
    expect(sl).toMatchObject({ kind: "asymSL", value: 0.001, initialValue: 0.001, fixed: true });
    expect(hl).toMatchObject({ kind: "asymHL", value: 0.001, expression: "= asymSL" });
    // It is drawn: the pattern differs from the same rows without the correction.
    const off = withCorrections(p.session, { asymmetry: false }, p.instrument);
    const a = yCalc(p.session);
    const b = yCalc(off);
    expect(Math.max(...a.map((v, i) => Math.abs(v - b[i]!)))).toBeGreaterThan(0);
  });

  it("uses the file's value as it is, with no 0.002 floor", () => {
    for (const [text, each] of [["0.0005", 0.00025], ["0.002", 0.001], ["0.03", 0.015]] as const) {
      const [sl, hl] = asymRows(opened(text).session);
      expect(sl?.value).toBe(each);
      expect(hl?.value).toBe(each);
    }
  });

  it("data, then the instrument file: the same", () => {
    const file = instprm("0.002");
    const dataFirst = withPattern(withStructure(emptyPage(), structure()), pattern(), DATA);
    expect(dataFirst.session.corrections).toBeUndefined();
    const p = withInstrumentFile(dataFirst, file.name, file.text).page;
    expect(p.session.corrections).toEqual({ asymmetry: true });
    expect(asymRows(p.session).map((r) => r.value)).toEqual([0.001, 0.001]);
    // The instrument, then a structure on the data: the model starts afresh, with the file's asymmetry.
    const again = withStructure(p, structure());
    expect(again.session.corrections).toEqual({ asymmetry: true });
    expect(asymRows(again.session).map((r) => r.value)).toEqual([0.001, 0.001]);
  });

  it("a session built on a loaded instrument has it too (loadedSession, newSession)", () => {
    const inst = parseInstrumentParameters(instprm("0.002").text);
    const s = loadedSession(structure(), pattern(), inst);
    expect(s.corrections).toEqual({ asymmetry: true });
    expect(asymRows(s).map((r) => r.value)).toEqual([0.001, 0.001]);
    expect(newSession(structure(), inst).corrections).toEqual({ asymmetry: true });
    const bare = parseInstrumentParameters(instprm(null).text);
    expect(loadedSession(structure(), pattern(), bare).corrections).toBeUndefined();
    expect(newSession(structure(), bare).corrections).toBeUndefined();
  });

  it("a file without S/L and H/L, or with SH/L 0, leaves it off", () => {
    for (const shl of [null, "0", "0.0"]) {
      const p = opened(shl);
      expect(p.session.corrections).toBeUndefined();
      expect(asymRows(p.session)).toEqual([]);
    }
    // S/L given and H/L 0 (a GSAS type-3 .prm can say so): the file gives them, so it is on.
    const oneZero: InstrumentParameters = { ...(parseInstrumentParameters(instprm(null).text) as Extract<InstrumentParameters, { kind: "constantWavelength" }>), asymmetry: { sl: 0.004, hl: 0 } };
    expect(openedPage(structure(), oneZero, pattern()).session.corrections).toEqual({ asymmetry: true });
    // No Caglioti profile in the file: the correction has nothing to work on, so it stays off.
    const noProfile: InstrumentParameters = { kind: "constantWavelength", wavelength: 1.54, asymmetry: { sl: 0.001, hl: 0.001 } };
    expect(openedPage(structure(), noProfile, pattern()).session.corrections).toBeUndefined();
  });

  it("the user can still switch it off, and a later change of the settings leaves it off", () => {
    const p = opened("0.002");
    const off = withCorrections(p.session, { asymmetry: false }, p.instrument);
    expect(off.corrections).toEqual({});
    expect(asymRows(off)).toEqual([]);
    expect(asymRows(withBackgroundTerms(off, 6, p.instrument))).toEqual([]);
    // And on again, at the file's values.
    expect(asymRows(withCorrections(off, { asymmetry: true }, p.instrument)).map((r) => r.value)).toEqual([0.001, 0.001]);
  });

  it("an instrument file without them, loaded after one with them, switches it off; the other corrections stay", () => {
    const p = opened("0.002");
    const withTexture = { ...p, session: withCorrections(p.session, { preferredOrientation: [0, 0, 1] }, p.instrument) };
    expect(withTexture.session.corrections).toEqual({ asymmetry: true, preferredOrientation: [0, 0, 1] });
    const bare = instprm(null);
    const next = withInstrumentFile(withTexture, bare.name, bare.text).page;
    expect(next.session.corrections).toEqual({ preferredOrientation: [0, 0, 1] });
    expect(asymRows(next.session)).toEqual([]);
    expect(next.session.powderParams.some((r) => r.kind === "poRatio")).toBe(true);
    // And back on with a file that gives them, at that file's values.
    const other = instprm("0.006");
    const back = withInstrumentFile(next, other.name, other.text).page;
    expect(back.session.corrections).toEqual({ preferredOrientation: [0, 0, 1], asymmetry: true });
    expect(asymRows(back.session).map((r) => r.value)).toEqual([0.003, 0.003]);
  });

  it("another bank with the refinement kept keeps the asymmetry as it was, off included", () => {
    const p = opened("0.002");
    const before = { ...p, session: withCorrections(p.session, { asymmetry: false }, p.instrument) };
    const file = instprm("0.002");
    const after = withInstrumentFile(before, file.name, file.text).page;
    expect(after.session.corrections).toEqual({ asymmetry: true });
    const kept = withRefinementKept(before, after);
    expect(kept.session.corrections).toEqual({});
    expect(asymRows(kept.session)).toEqual([]);
  });
});

describe("axial asymmetry: a saved project opens as it was saved", () => {
  it("saved with the asymmetry off beside an instrument file that gives S/L and H/L: off, and it stays off", () => {
    const p = opened("0.002");
    const off = { ...p, session: withCorrections(p.session, { asymmetry: false }, p.instrument) };
    const back = reopened(off);
    // As a project saved before this default: no corrections block, an instrument with S/L and H/L.
    expect("corrections" in back.workspace).toBe(false);
    expect(back.instrument).toMatchObject({ asymmetry: { sl: 0.001, hl: 0.001 } });
    expect(back.session.corrections).toBeUndefined();
    expect(back.session.powderParams).toEqual(off.session.powderParams);
    expect(asymRows(back.session)).toEqual([]);
    expect(yCalc(back.session)).toEqual(yCalc(off.session));
    // The page's own controls rebuild the rows: still off.
    expect(asymRows(withBackgroundTerms(back.session, 6, back.instrument))).toEqual([]);
  });

  it("saved with the asymmetry on, at refined values: the same values, free as they were", () => {
    const p = opened("0.002");
    const refined = { ...p, session: { ...p.session, powderParams: p.session.powderParams.map((r) => (r.kind === "asymSL" ? { ...r, value: 0.0042, fixed: false } : r)) } };
    const back = reopened(refined);
    expect(back.session.corrections).toEqual({ asymmetry: true });
    // The H/L row, tied and left at 0.001 here, opens at the S/L it follows (the owner's decision, 2026-12-21); every other row as saved.
    expect(back.session.powderParams).toEqual(refined.session.powderParams.map((r) => (r.kind === "asymHL" ? { ...r, value: 0.0042 } : r)));
    expect(asymRows(back.session)[0]).toMatchObject({ value: 0.0042, initialValue: 0.001, fixed: false });
    expect(yCalc(back.session)).toEqual(yCalc(refined.session));
    // A rebuild keeps the refined value, not the file's.
    expect(asymRows(withBackgroundTerms(back.session, 6, back.instrument))[0]).toMatchObject({ value: 0.0042, fixed: false });
  });
});

describe("axial asymmetry: the Agent", () => {
  const parse = (text: string): Record<string, unknown> => JSON.parse(text) as Record<string, unknown>;

  it("get_state says it is on from the file, and set_corrections switches it off", async () => {
    const p = opened("0.002");
    const { port, session } = sessionPort(p.session, p.instrument, { instrumentOnPage: true });
    const { ex } = executor(fakeHost(port).host, true);
    const state = parse((await ex.run("get_state", {})).text);
    expect((state.instrument as { asymmetry: string }).asymmetry).toBe("S/L 0.001, H/L 0.001 in the file — on");
    expect(state.settings).toMatchObject({ corrections: { asymmetry: true } });
    expect(parse((await ex.run("set_corrections", { asymmetry: true })).text)).toMatchObject({ unchanged: true });
    await ex.run("set_corrections", { asymmetry: false });
    expect(asymRows(session())).toEqual([]);
    expect((parse((await ex.run("get_state", {})).text).instrument as { asymmetry: string }).asymmetry).toMatch(/in the file — off until set_corrections switches it on/);
  });
});

describe("axial asymmetry: S/L and H/L that differ in the file (a GSAS type-3 or type-4 .prm)", () => {
  type Cw = Extract<InstrumentParameters, { kind: "constantWavelength" }>;
  const withFile = (sl: number, hl: number): InstrumentParameters => ({ ...(parseInstrumentParameters(instprm(null).text) as Cw), asymmetry: { sl, hl } });
  /** The S/L and H/L the pattern is drawn with: the rows through their ties. */
  const drawn = (s: Session): [number, number] => {
    const values: Record<string, number> = {};
    for (const p of s.powderParams) values[p.id] = p.value;
    const r = resolveTies(s.powderParams, values);
    return [r.asymSL!, r.asymHL!];
  };

  it("each starts at its own file value, H/L not tied to S/L", () => {
    const p = openedPage(structure(), withFile(0.002, 0.0005), pattern());
    const [sl, hl] = asymRows(p.session);
    expect(sl).toMatchObject({ value: 0.002, initialValue: 0.002, fixed: true });
    expect(hl).toMatchObject({ value: 0.0005, initialValue: 0.0005, fixed: true });
    expect(hl?.expression).toBeUndefined();
    // Before, H/L followed S/L by the tie, so the pattern was drawn at 0.002 and 0.002.
    expect(drawn(p.session)).toEqual([0.002, 0.0005]);
    // One of them 0 in the file: 0 it stays (the peak is then the continuous limit).
    expect(drawn(openedPage(structure(), withFile(0.004, 0), pattern()).session)).toEqual([0.004, 0]);
    // Two phases: the shared rows are the same.
    const two = loadedSession(structure(), pattern(), withFile(0.002, 0.0005), [{ ...structure(), id: "second" }]);
    expect(drawn(two)).toEqual([0.002, 0.0005]);
    expect(asymRows(two)[1]?.expression).toBeUndefined();
  });

  it("equal values keep the tie and the rows exactly as they were: H/L follows S/L", () => {
    for (const p of [opened("0.002"), openedPage(structure(), withFile(0.0011, 0.0011), pattern())]) {
      const [sl, hl] = asymRows(p.session);
      expect(hl?.expression).toBe("= asymSL");
      expect(hl?.value).toBe(sl?.value);
    }
    // No values in the file, switched on by hand: 0.01 each, tied.
    const bare = openedPage(structure(), parseInstrumentParameters(instprm(null).text), pattern());
    const on = withCorrections(bare.session, { asymmetry: true }, bare.instrument);
    expect(asymRows(on).map((r) => [r.value, r.expression])).toEqual([[0.01, undefined], [0.01, "= asymSL"]]);
  });

  it("a project saved while H/L always followed S/L reopens as saved, and keeps its tie when the rows are rebuilt", () => {
    const inst = withFile(0.002, 0.0005);
    const p = openedPage(structure(), inst, pattern());
    // As saved before: the H/L row at the file's value, tied to S/L (drawn at 0.002 and 0.002).
    const saved = { ...p, session: { ...p.session, powderParams: p.session.powderParams.map((r) => (r.kind === "asymHL" ? { ...r, expression: "= asymSL" } : r)) } };
    expect(drawn(saved.session)).toEqual([0.002, 0.002]);
    const back = reopened(saved);
    // The row opens at the value it is drawn with (the owner's decision, 2026-12-21); every other row as saved.
    expect(back.session.powderParams).toEqual(saved.session.powderParams.map((r) => (r.kind === "asymHL" ? { ...r, value: 0.002 } : r)));
    expect(yCalc(back.session)).toEqual(yCalc(saved.session));
    const rebuilt = withBackgroundTerms(back.session, 6, back.instrument);
    expect(asymRows(rebuilt)[1]?.expression).toBe("= asymSL");
    expect(drawn(rebuilt)).toEqual([0.002, 0.002]);
    // Saved under the new rule (untied): the same after a rebuild.
    const untied = reopened(p);
    expect(untied.session.powderParams).toEqual(p.session.powderParams);
    expect(drawn(withBackgroundTerms(untied.session, 6, untied.instrument))).toEqual([0.002, 0.0005]);
  });
});
