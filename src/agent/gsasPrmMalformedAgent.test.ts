import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import type { PowderPattern } from "@/core/diffraction/types";
import { parseCif } from "@/parsers/cif";
import { parseInstrumentFile } from "@/parsers/instrument";
import { emptyPage, withInstrumentFile, withPattern, withStructure } from "@/app/powderPage";
import { buildPowderSpec } from "@/app/powderSpec";
import { refinementBundle } from "@/core/export/bundle";
import { executor, fakeHost, sessionPort } from "@/testSupport/agentHeadless";

/**
 * A classic GSAS time-of-flight `.prm` with records that cannot be read, on
 * the page (THY-88 item 6c; the review of PR #254): what get_state, the report
 * and the exports say and hold. The reader's own tests are
 * parsers/instrumentPrmMalformed.test.ts.
 *
 * The file: bank 1 with a profile row cut short (function 3, PRCF11 without
 * bet-1), bank 2 with a D exponent in ICONS. Synthetic, invented numbers.
 */
const parse = (t: string): Record<string, unknown> => JSON.parse(t) as Record<string, unknown>;
const TEXT = [
  "INS   HTYPE   PNTR",
  "INS  1 ICONS  20000 0 0",
  "INS  1BNKPAR  3 150",
  "INS  1PRCF1   3 8",
  "INS  1PRCF11  1 .02",
  "INS  1PRCF12  100 2 0 0",
  "INS  2 ICONS  2D+4 0 0",
].join("\n") + "\n";
const structure = parseCif((JSON.parse(readFileSync("src/testSupport/gsasPrmPattern.json", "utf8")) as { provenance: { structure: { cif: string } } }).provenance.structure.cif, "si");
const pattern: PowderPattern = {
  id: "si", name: "si", xUnit: "tof", radiation: { kind: "neutron-tof" },
  points: Array.from({ length: 400 }, (_, i) => ({ x: 12000 * (60000 / 12000) ** (i / 399), yObs: 100, sigma: 10 })),
};

function page() {
  const loaded = withInstrumentFile(withPattern(withStructure(emptyPage(), structure), pattern, { name: "si_tof.dat", text: "" }), "cut.prm", TEXT);
  return { loaded, port: sessionPort(loaded.page.session, loaded.page.instrument, { instrumentOnPage: true }).port };
}

describe("a classic GSAS .prm with an incomplete profile row and an unreadable bank, on the page", () => {
  it("loads bank 1 as its calibration alone: the page's own profile rows, none of the file's", () => {
    const { loaded } = page();
    expect(loaded.bank.bank).toBe(1);
    expect(loaded.page.instrument).toEqual({ kind: "tof", difC: 20000, difA: 0, zero: 0 });
    expect(loaded.page.session.powderParams.some((p) => p.kind === "tofFileProfile")).toBe(false);
    expect(loaded.page.session.powderParams.every((p) => Number.isFinite(p.value))).toBe(true);
  }, 60_000);

  it("get_state: no file profile is claimed; the profile that was not read and the bank that was not are both said", async () => {
    const { port } = page();
    const { ex } = executor(fakeHost(port).host, true);
    const state = parse((await ex.run("get_state", {})).text) as { instrument: Record<string, unknown> };
    expect(state.instrument.profile).toBeUndefined();
    expect(state.instrument.fileNotRead).toBe("The profile of bank 1 is not read: PRCF11 has 2 values, and GSAS function 3 takes bet-1 from the 3rd. No profile is assembled from part of a set, and a value that is missing or is not a plain number is not taken as 0: the peak shape is the page's own refinable profile, starting from its generic values (α₁ = 1.5, β₀ = 0.02). Correct the record in the file and load it again to use the file's profile.");
    expect(state.instrument.banksNotRead).toBe('Bank 2 of the instrument file was not read: ICONS difC "2D+4" has a Fortran D exponent, which is not read (write 2E+4). It has no calibration here and cannot be applied; the file\'s other banks are read. The user can correct the record in the file and load it again.');
    expect(JSON.stringify(state)).not.toContain("as GSAS-II reads");
  }, 60_000);

  it("the report says the file's profile was not read, and why", () => {
    const rows = JSON.stringify(page().port.reportInput!());
    expect(rows).toContain("Not read: PRCF11 has 2 values, and GSAS function 3 takes bet-1 from the 3rd. The calibration (difC, difA, Zero) is the file's; the peak shape is the page's own profile.");
    expect(rows).not.toContain("as GSAS-II reads");
  }, 60_000);

  it("the GSAS-II and FullProf bundles hold no NaN or Infinity; the .instprm's profile is the page's own, not the cut row's", () => {
    const inst = parseInstrumentFile(TEXT).banks[0]!.parameters;
    const spec = buildPowderSpec(structure, pattern, inst, true, 1);
    for (const program of ["gsas2", "fullprof"] as const) {
      const entries = refinementBundle(program, structure, pattern, { name: "si", params: spec.params, bindings: spec.bindings, instrument: inst, rawInstrument: { name: "cut.prm", text: TEXT } });
      for (const e of entries) {
        if (typeof e.data !== "string" || e.name === "cut.prm") continue;
        expect(/\bNaN\b|Infinity/.test(e.data), `${program}: ${e.name}`).toBe(false);
      }
      // The page's generic rise term (1.5), not the file's alp (1): nothing of the cut set is written as read.
      if (program === "gsas2") expect(String(entries.find((e) => e.name === "si.instprm")!.data)).toMatch(/^alpha:1\.5$/m);
    }
  }, 60_000);
});
