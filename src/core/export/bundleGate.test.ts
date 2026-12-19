/**
 * What stops a GSAS-II or FullProf bundle, for every caller (THY-88 item 6c;
 * the final review of PR #254).
 *
 * 1. refinementBundle itself refuses instrument values that are not what the
 *    instrument file beside them gives as it is read today, so the page's
 *    Export menu, the Copilot's export action and MCP's export_bundle are held
 *    alike (core/diffraction/instrumentAgainstFile.ts).
 * 2, 3. A number that is not finite is refused where it is formatted
 *    (core/export/finite.ts): whatever the bundle or the structure is called,
 *    and never because a name reads "NaN" or "Infinity".
 *
 * Synthetic files, invented numbers.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import type { InstrumentParameters } from "@/core/diffraction/instrument";
import type { PowderPattern } from "@/core/diffraction/types";
import type { StructureModel } from "@/core/crystal/types";
import { parseCif } from "@/parsers/cif";
import { parseInstrumentParameters } from "@/parsers/instrument";
import { instrumentNotFromFile } from "@/core/diffraction/instrumentAgainstFile";
import { buildPowderSpec } from "@/app/powderSpec";
import { refinementBundle } from "@/core/export/bundle";
import { export_bundle, parse_instrument } from "@/mcp/tools";
import { FIVE_BANK_INSTPRM } from "@/testSupport/instprmFixtures";

const T = 60_000;
const si = parseCif((JSON.parse(readFileSync("src/testSupport/gsasPrmPattern.json", "utf8")) as { provenance: { structure: { cif: string } } }).provenance.structure.cif, "si");
const pattern: PowderPattern = {
  id: "si", name: "si", xUnit: "tof", radiation: { kind: "neutron-tof" },
  points: Array.from({ length: 300 }, (_, i) => ({ x: 14000 * (60000 / 14000) ** (i / 299), yObs: 100, sigma: 10 })),
};
const TARGETS = ["gsas2", "fullprof"] as const;
const program = (t: (typeof TARGETS)[number]): string => (t === "gsas2" ? "GSAS-II" : "FullProf");
const text = (entries: readonly { name: string; data: string | Uint8Array }[], name: string): string => String(entries.find((e) => e.name === name)!.data);

/** The bundle of the page built on an instrument, as the page and MCP both call it. */
function bundle(target: (typeof TARGETS)[number], inst: InstrumentParameters, more: Record<string, unknown> = {}, structure: StructureModel = si, data: PowderPattern = pattern) {
  const s = buildPowderSpec(structure, data, inst, true, 1);
  return refinementBundle(target, structure, data, { name: "si", params: s.params, bindings: s.bindings, instrument: inst, ...more });
}

describe("final review, finding 1: no caller writes out instrument values the file beside them does not give", () => {
  // The review's file and the values an earlier reader took from it (ICONS without Zero).
  const RAW = { name: "old.prm", text: "INS   HTYPE   PNTR\nINS  1 ICONS  20000 0\n" };
  const HELD: InstrumentParameters = { kind: "tof", difC: 20000, difA: 0 };
  const REASON = "the file is not read (bank 1 not read: ICONS has 2 values where difC, difA and Zero are expected)";

  it("the values are the ones a reopened project is held on", () => {
    expect(instrumentNotFromFile(RAW, HELD)).toBe(REASON);
  }, T);

  it("refinementBundle refuses both bundles, with the reason", () => {
    for (const t of TARGETS) {
      expect(() => bundle(t, HELD, { rawInstrument: RAW }), t)
        .toThrow(`${program(t)} bundle: the instrument values are not what old.prm gives as it is read now (${REASON}); the bundle is not written. Read the instrument file again and use what it gives.`);
    }
  }, T);

  it("MCP's export_bundle refuses both bundles, with the same reason", () => {
    const s = buildPowderSpec(si, pattern, HELD, true, 1);
    for (const t of TARGETS) {
      expect(() => export_bundle({ target: t, structure: si, pattern, parameters: s.params, bindings: s.bindings, instrument: HELD, rawInstrument: RAW }), t)
        .toThrow(`${program(t)} bundle: the instrument values are not what old.prm gives as it is read now (${REASON})`);
    }
  }, T);

  it("what the file gives today goes out through both callers: a well-formed .prm, any of its banks, with or without the bank named", () => {
    const three = readFileSync("scripts/tof-profile/fixtures/gsas-prm/three_banks.prm", "utf8");
    for (const bank of [1, 2, 3]) {
      const { fileBanks: _fileBanks, ...inst } = parse_instrument({ text: three, bank });
      const s = buildPowderSpec(si, pattern, inst, true, 1);
      for (const t of TARGETS) {
        const files = export_bundle({ target: t, structure: si, pattern, parameters: s.params, bindings: s.bindings, instrument: inst, rawInstrument: { name: "three_banks.prm", text: three } }).files;
        expect(files.find((f) => f.name === "three_banks.prm")!.text, `${t} bank ${bank}`).toBe(three);
        expect(bundle(t, inst, { rawInstrument: { name: "three_banks.prm", text: three, bank } }).length, `${t} bank ${bank}`).toBeGreaterThan(2);
      }
    }
    // Another bank's values under a recorded bank are not that bank's.
    expect(() => bundle("gsas2", parseInstrumentParameters(three, 2), { rawInstrument: { name: "three_banks.prm", text: three, bank: 3 } }))
      .toThrow(/GSAS-II bundle: the instrument values are not what three_banks\.prm gives as it is read now \(its bank 3 gives difC /);
  }, T);

  it("only a time-of-flight instrument beside a classic GSAS .prm is checked: an .instprm beside any values is written as before", () => {
    const moved: InstrumentParameters = { kind: "tof", difC: 12345, zero: 9 };
    for (const t of TARGETS) expect(bundle(t, moved, { rawInstrument: { name: "five.instprm", text: FIVE_BANK_INSTPRM } }).length, t).toBeGreaterThan(2);
    // With no file beside the values there is nothing to check them against.
    for (const t of TARGETS) expect(bundle(t, HELD).length, t).toBeGreaterThan(2);
  }, T);
});

describe("final review, findings 2 and 3: the numbers are checked, not the files' names or text", () => {
  it("a bundle called README_sample is checked like any other: difA = Infinity stops both", () => {
    const inst: InstrumentParameters = { kind: "tof", difC: 20000, difA: Infinity };
    expect(() => bundle("gsas2", inst, { name: "README_sample" })).toThrow("GSAS-II instrument file (.instprm): difA is Infinity, which is not a finite number; the file is not written.");
    expect(() => bundle("fullprof", inst, { name: "README_sample" })).toThrow("FullProf control file (.pcr): a value is Infinity, which is not a finite number; the file is not written.");
    // The same bundle with finite values is written under that name.
    const ok = bundle("gsas2", { kind: "tof", difC: 20000, difA: 1.5 }, { name: "README_sample" });
    expect(text(ok, "README_sample.instprm")).toMatch(/^difA:1\.5$/m);
    expect(text(bundle("fullprof", { kind: "tof", difC: 20000, difA: 1.5 }, { name: "README_sample" }), "README_sample.pcr")).toContain("COMM README_sample");
  }, T);

  it("a structure and a bundle called NaN or Infinity are written: a name is not a number", () => {
    for (const name of ["NaN", "Infinity", "-Infinity"]) {
      const named = { ...si, name };
      const g = bundle("gsas2", { kind: "tof", difC: 20000, difA: 1.5, zero: -3 }, { name }, named);
      const base = g.find((e) => e.name.endsWith(".instprm"))!.name.replace(/\.instprm$/, "");
      expect(text(g, "build_gpx.py"), name).toContain(`newgpx='${base}.gpx'`);
      expect(text(g, `${base}.instprm`), name).toMatch(/^Zero:-3$/m);
      const f = bundle("fullprof", { kind: "tof", difC: 20000, difA: 1.5, zero: -3 }, { name }, named);
      expect(text(f, `${base}.pcr`), name).toContain(`COMM ${base}`);
      expect(base, name).toContain(name.replace(/^-/, ""));
    }
  }, T);

  it("a number that is not finite under such a name is still refused, in each file that would hold it", () => {
    const named = { ...si, name: "NaN" };
    expect(() => bundle("gsas2", { kind: "tof", difC: 20000, zero: NaN }, { name: "NaN" }, named)).toThrow("GSAS-II instrument file (.instprm): Zero is NaN, which is not a finite number; the file is not written.");
    expect(() => bundle("fullprof", { kind: "tof", difC: 20000, zero: NaN }, { name: "NaN" }, named)).toThrow("FullProf control file (.pcr): a value is NaN, which is not a finite number; the file is not written.");
    // The user's own .instprm with the refined values patched in.
    const raw = { name: "x.instprm", text: "#GSAS-II instrument parameter file\nType:PNT\ndifC:20000\ndifA:0\nZero:0\n" };
    expect(() => bundle("gsas2", { kind: "tof", difC: 20000, difA: -Infinity }, { rawInstrument: raw })).toThrow("GSAS-II instrument file (.instprm): difA is -Infinity, which is not a finite number; the file is not written.");
    // The script's own numbers (a background point), which went out as 0.0.
    const s = buildPowderSpec(si, pattern, { kind: "tof", difC: 20000 }, true, 1);
    const params = s.params.map((p) => (p.kind === "background" ? { ...p, value: Infinity } : p));
    expect(() => refinementBundle("gsas2", si, pattern, { name: "si", params, bindings: s.bindings, instrument: { kind: "tof", difC: 20000 } }))
      .toThrow(/GSAS-II script \(build_gpx\.py\): a value is (Infinity|NaN), which is not a finite number; the file is not written\./);
    // The data.
    const bad: PowderPattern = { ...pattern, points: pattern.points.map((p, i) => (i === 4 ? { ...p, yObs: NaN } : p)) };
    for (const t of TARGETS) expect(() => bundle(t, { kind: "tof", difC: 20000 }, {}, si, bad), t).toThrow(`${program(t)} bundle: the intensity of point 5 of the data is NaN, which is not a finite number; the file is not written.`);
  }, T);

  it("the user's own files go out as they are, whatever their text holds", () => {
    const odd = { name: "odd.instprm", text: "Type:PNT\ndifC:20000\nnote: NaN Infinity\n" };
    for (const t of TARGETS) expect(text(bundle(t, { kind: "tof", difC: 20000, difA: 1.5, zero: -3 }, { rawInstrument: odd }), "odd.instprm"), t).toBe(odd.text);
  }, T);
});
