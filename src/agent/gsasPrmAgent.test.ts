import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import type { PowderPattern } from "@/core/diffraction/types";
import { parseCif } from "@/parsers/cif";
import { parseInstrumentParameters } from "@/parsers/instrument";
import { openedPage } from "@/app/powderPage";
import { executor, fakeHost, sessionPort } from "@/testSupport/agentHeadless";

/**
 * What the Copilot and the report say of a session opened on a classic GSAS
 * time-of-flight `.prm` (THY-88 item 6c): the Instrument card's profile line,
 * GSAS-II's reading of the file and what the file has beyond it. Synthetic
 * silicon on bank 2 (function 1) of scripts/tof-profile/fixtures/gsas-prm/three_banks.prm,
 * GSAS-II's own pattern of it (testSupport/gsasPrmPattern.json).
 */
const parse = (t: string): Record<string, unknown> => JSON.parse(t) as Record<string, unknown>;

function prmPage() {
  const g2 = JSON.parse(readFileSync("src/testSupport/gsasPrmPattern.json", "utf8")) as {
    provenance: { structure: { cif: string } };
    cases: { file: string; bank: number; x: number[]; y: number[] }[];
  };
  const c = g2.cases.find((k) => k.file === "three_banks.prm" && k.bank === 2)!;
  const text = readFileSync("scripts/tof-profile/fixtures/gsas-prm/three_banks.prm", "utf8");
  const instrument = parseInstrumentParameters(text, 2);
  const top = Math.max(...c.y);
  const pattern: PowderPattern = {
    id: "si-prm", name: "si-prm", xUnit: "tof", radiation: { kind: "neutron-tof" },
    points: c.x.map((x, i) => { const y = 40 + (1e4 * c.y[i]!) / top; return { x, yObs: y, sigma: Math.sqrt(y) }; }),
  };
  const page = openedPage(parseCif(g2.provenance.structure.cif, "si"), instrument, pattern, { instrument: { name: "three_banks.prm", text, bank: 2 }, data: { name: "si_tof.dat", text: "" } });
  return sessionPort(page.session, instrument, { instrumentOnPage: true }).port;
}

describe("the Copilot and the report on a classic GSAS .prm session", () => {
  it("get_state gives the card's line: GSAS-II's reading of the file, and what it does not use", async () => {
    const port = prmPage();
    expect(port.state().instrumentPrmBank?.bank).toBe(2);
    const { ex } = executor(fakeHost(port).host, true);
    const state = parse((await ex.run("get_state", {})).text) as { instrument: { profile: { from: string; held: string[] } } };
    expect(state.instrument.profile.from).toBe("Profile as GSAS-II reads this GSAS file (function 1), held. Sample rows start at GSAS-II's defaults for a new phase (Lorentzian microstrain 1000, size 1 µm), as GSAS-II starts them. Not used: alp-0, sig-0; 5 sample terms.");
    expect([...state.instrument.profile.held].sort()).toEqual(["tof_alpha1", "tof_beta0", "tof_beta1", "tof_sig1", "tof_sig2"]);
  }, 60_000);

  it("the report's instrument profile row is the same line", () => {
    const report = prmPage().reportInput!();
    const rows = JSON.stringify(report);
    expect(rows).toContain("Profile as GSAS-II reads this GSAS file (function 1), held.");
  }, 60_000);
});
