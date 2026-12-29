import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { nearestPair } from "@/core/crystal/restraints";
import { radiationOf } from "@/core/diffraction/instrument";
import { INVERSION_TWIN } from "@/core/diffraction/types";
import { reportHtml, type ReportInput } from "@/core/export/report";
import { parseCif } from "@/parsers/cif";
import { parseGsasHistogramPattern } from "@/parsers/gsasHistogram";
import { readPowderData } from "@/parsers/powderData";
import { emptyPage, withInstrumentFile, withParameter, withPattern, withStructure, type PowderPage } from "@/app/powderPage";
import { loadReflectionDataset } from "@/app/loadData";
import { nothingToFit, reportInputOf, singleCrystalFit, singleCrystalPage, withFit, withFixed, withMerged, withParameter as withScParameter, withParameterTies, withRestraints, withRiding, withTwinLaws, withWeighting } from "@/app/singleCrystalPage";
import { sessionPort } from "@/testSupport/agentHeadless";
import { ComputeClient } from "@/workers/computeClient";

/**
 * The standard check, `npm run check:standard`: three cases from the files to the saved report, on the page's own
 * functions, and the numbers IN THE REPORT against values MATERIA did not make. The cases and the allowed differences
 * are the owner's (D-MATERIA-0051). They were written down before the first run: a case that fails is a fault to find,
 * not a difference to widen.
 *
 * Cases 1 and 3 read public tutorial files without a clear licence, so the repository does not hold them (docs/VALIDATION.md
 * says where they come from). In `npm test` they do not run; in the standard check a missing file is a failure.
 */
const WHOLE = process.env.STANDARD_CHECK === "1";
const FOLDER = process.env.MATERIA_CHECK_DIR ?? join(homedir(), ".local/share/materia-standard-check");

function file(name: string): string {
  const path = join(FOLDER, name);
  if (!existsSync(path)) throw new Error(`The standard check needs ${path}. Where it comes from: docs/VALIDATION.md, "The standard check".`);
  return readFileSync(path, "utf8");
}
const own = (path: string): string => readFileSync(path, "utf8");

/** The saved report as a reader sees it: a line per row, cell or paragraph, no tags. */
function reportText(input: ReportInput | null | undefined): string {
  return reportHtml(input!)
    .replace(/<(style|svg|script)\b[^]*?<\/\1>/g, "")
    .replace(/<\/(tr|p|h\d|li)>/g, "\n")
    .replace(/<\/(td|th)>/g, " | ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;| /g, " ")
    .replace(/−/g, "-");
}

/** "0.18758(10)" as value and esd. */
interface Reading { readonly value: number; readonly esd: number }
function reading(text: string | undefined, what: string): Reading {
  const m = /^(-?\d+(?:\.(\d+))?)(?:\((\d+)\))?$/.exec(text ?? "");
  if (!m) throw new Error(`The report gives no number for ${what}: ${JSON.stringify(text)}`);
  return { value: Number(m[1]), esd: m[3] ? Number(m[3]) * 10 ** -(m[2]?.length ?? 0) : 0 };
}
const NUMBER = String.raw`(-?\d+(?:\.\d+)?(?:\(\d+\))?)`;
const after = (text: string, label: string): Reading => reading(new RegExp(`${label}\\s*${NUMBER}`).exec(text)?.[1], label);
/** The cells of the first table row that starts with `label`. */
function row(text: string, label: string): string[] {
  const line = text.split("\n").find((l) => l.trim().startsWith(`${label} |`));
  if (!line) throw new Error(`The report has no row ${label}`);
  return line.split("|").map((c) => c.trim());
}

/** One line of the small table: MATERIA's number, the outside one, the difference allowed. */
type Line = readonly [what: string, ours: number, theirs: number, allowed: number];
function compare(title: string, lines: readonly Line[]): void {
  const failed = lines.filter(([, ours, theirs, allowed]) => !(Math.abs(ours - theirs) <= allowed));
  console.log([title, "value | MATERIA's report | outside | allowed ± |", ...lines.map((l) => `${l.map((c) => (typeof c === "number" ? Number(c.toPrecision(7)) : c)).join(" | ")} | ${failed.includes(l) ? "FAIL" : "pass"}`)].join("\n"));
  expect(failed.map(([what]) => what)).toEqual([]);
}

/** A powder page's Refine pressed after each group of rows is freed. */
async function refined(page: PowderPage, backgroundTerms: number, groups: readonly RegExp[]): Promise<string> {
  const { port } = sessionPort(page.session, page.instrument, { instrumentOnPage: true });
  port.setBackgroundTerms(backgroundTerms);
  for (const group of groups) {
    port.setFixed(port.state().parameters.filter((p) => group.test(p.id)).map((p) => ({ id: p.id, fixed: false })));
    expect(await port.refine()).toBeNull();
  }
  expect(port.state().result!.status).toBe("converged");
  return reportText(port.reportInput!());
}

describe("standard check", () => {
  it.runIf(WHOLE)("1. lead sulfate, neutrons of one wavelength (D1A): GSAS-II on the same files with the same values free", async () => {
    const gsas = JSON.parse(own("scripts/standard-check/gsas2_pbso4.json")) as { wR: number; cell: Record<string, [number, number]>; positions: Record<string, [number, number]>; uiso: Record<string, [number, number]> };
    const structure = parseCif(file("pbso4/PbSO4-Wyckoff.cif"), "PbSO4");
    const withInstrumentRead = withInstrumentFile(withStructure(emptyPage(), structure), "inst_d1a.prm", file("pbso4/inst_d1a.prm")).page;
    const { instrument } = withInstrumentRead;
    if (instrument.kind !== "constantWavelength") throw new Error("inst_d1a.prm was not read as an instrument of one wavelength");
    const data = file("pbso4/PBSO4.CWN");
    const pattern = parseGsasHistogramPattern(data, "d1a", "PBSO4.CWN", { radiation: radiationOf(instrument) });
    const text = await refined(withPattern(withInstrumentRead, pattern, { name: "PBSO4.CWN", text: data }), 6, [/^cell_/, /^zero$/, /^pos_/, /^B_/, /^prof[UVW]$/, /^prof[XY]$/, /^$/]);
    compare("1. Lead sulfate against GSAS-II", [
      ...Object.entries(gsas.cell).map(([k, [v, esd]]): Line => [k, after(text, `${k} =`).value, v, 2 * esd]),
      ...Object.entries(gsas.positions).map(([name, [v, esd]]): Line => {
        const [site, axis] = name.split(".") as [string, string];
        return [name, reading(row(text, site)[1 + "xyz".indexOf(axis)], name).value, v, 2 * esd];
      }),
      // A wrong scattering length hides in the B values: with lead 5 % too high, everything else here still agrees.
      ...Object.entries(gsas.uiso).map(([site, [u, esd]]): Line => [`B ${site} (Å²)`, reading(row(text, site)[5], site).value, 8 * Math.PI ** 2 * u, 2 * 8 * Math.PI ** 2 * esd]),
      ["wR (%)", after(text, "Rwp =").value, gsas.wR, 0.3],
    ]);
  }, 300_000);

  it("2. silicon, time of flight: the values GSAS-II's simulation was made with", async () => {
    const truth = JSON.parse(own("src/testSupport/tofKnownTruth.json")) as {
      structure: { cif: string; a: number; uiso: number }; instrumentFile: string;
      cases: Record<string, { bank: number; sample: { size: number; mustrain: number }; x: number[]; yNoisy: number[] }>;
    };
    const c = truth.cases.gsas2_bank2_new_phase!;
    // The start: a cell 0.004 Å and a B off the truth, as from a CIF of another measurement.
    const cif = truth.structure.cif.replaceAll("5.431", "5.435").replace(String(truth.structure.uiso), "0.009");
    const page = withInstrumentFile(withStructure(emptyPage(), parseCif(cif, "Si")), "three_banks.instprm", own(truth.instrumentFile), { bank: c.bank }).page;
    // The simulation gives bin centres at a constant ratio r; a data file lists the bins' lower edges, 2c/(1 + r), and one more.
    const r = (c.x.at(-1)! / c.x[0]!) ** (1 / (c.x.length - 1));
    const data = [...c.x, c.x.at(-1)! * r].map((x, i) => { const y = c.yNoisy[i] ?? 0; return `${((2 * x) / (1 + r)).toFixed(4)} ${y} ${Math.sqrt(Math.max(y, 1))}`; }).join("\n");
    const { pattern } = readPowderData(data, { id: "si", name: "si.xye", xUnit: "tof", radiation: { kind: "neutron-tof" } });
    const loaded = withPattern(page, pattern, { name: "si.xye", text: data });
    const typed = withParameter(withParameter(loaded.session, "tofSampleSize", { value: c.sample.size }), "tofSampleLorentz", { value: c.sample.mustrain });
    const text = await refined({ ...loaded, session: typed }, 2, [/^cell_/, /^B_/, /^$/]);
    const a = after(text, "a = b = c ="), b = reading(row(text, "Si1")[5], "B");
    compare("2. Silicon against the values it was simulated with", [
      ["a (Å), 3 esd", a.value, truth.structure.a, 3 * a.esd],
      ["a (Å), 1 in 10,000", a.value, truth.structure.a, 1e-4 * truth.structure.a],
      ["B (Å²), 3 esd", b.value, 8 * Math.PI ** 2 * truth.structure.uiso, 3 * b.esd],
    ]);
  }, 300_000);

  it.runIf(WHOLE)("3. 1b, aluminium and gallium on one site: the authors' SHELXL refinement", async () => {
    const cif = file("GSAS-II-tutorials/sc/1b.cif");
    const structure = parseCif(cif, "1b");
    const pair = (a: string, b: string) => { const { from, to, op, cell } = nearestPair(structure, a, b)!; return { from, to, op, cell }; };
    // The authors' model (the .res in the CIF): five hydrides refined under four SADI, the other H riding, an inversion
    // twin, Al1 and Ga1 one site (their shares sum to 1, one U), WGHT 0.0271 0.2580, no extinction.
    let m = singleCrystalPage(structure, loadReflectionDataset(cif, structure, "1b-hkl", "1b.cif").dataset);
    m = withMerged(m, true);
    m = withRiding(m, true, { refine: ["H1'", "H2'", "H3'", "H4'", "H5'"] }).model;
    m = withRestraints(m, [
      { kind: "sadi", sigma: 0.005, pairs: [pair("Ga2", "H3'"), pair("Ga2", "H4'"), pair("Ga2", "H5'")] },
      { kind: "sadi", sigma: 0.02, pairs: [pair("H3'", "H4'"), pair("H3'", "H5'"), pair("H4'", "H5'")] },
      { kind: "sadi", sigma: 0.02, pairs: [pair("Al1", "H1'"), pair("Al1", "H2'")] },
      { kind: "sadi", sigma: 0.02, pairs: [pair("Ga1", "H1'"), pair("Ga1", "H2'")] },
    ]);
    m = withWeighting(withTwinLaws(m, [INVERSION_TWIN]), { a: 0.0271, b: 0.258 });
    m = withParameterTies(m, { complement: ["occ_Al1", "occ_Ga1"] });
    for (const p of m.params.filter((q) => q.id.startsWith("U_Al1_"))) m = withParameterTies(m, { equal: [p.id, p.id.replace("U_Al1_", "U_Ga1_")] });
    // The start: the share and the twin fraction off the authors' values.
    m = withScParameter(withScParameter(m, "occ_Al1", { value: 0.7 }), "twin_1", { value: 0.2 });
    m = withFixed(m, m.params.filter((p) => !p.expression).map((p) => ({ id: p.id, fixed: p.kind === "extinction" })));
    expect(nothingToFit(m)).toBeNull();
    m = withFit(m, await singleCrystalFit(new ComputeClient(), m));
    const text = reportText(reportInputOf(m));
    compare("3. 1b against SHELXL", [
      ["aluminium share", reading(row(text, "Al1")[4], "Al1 share").value, 0.844, 0.004],
      ["R1 (%)", after(text, "R1 =").value, 2.04, 0.1],
      ["wR2 (%)", after(text, "wR2 =").value, 5.04, 0.1],
      ["Flack x", after(text, "Flack x =").value, 0.435, 0.015],
    ]);
  }, 600_000);
});
