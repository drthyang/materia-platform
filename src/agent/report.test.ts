import { describe, it, expect } from "vitest";
import { moveTo, recordStep, type ProjectHistory } from "@/core/project/history";
import type { Workspace } from "@/core/project/types";
import type { ParameterKind, RefinementParameter, RefinementResult } from "@/core/refinement/types";
import type { ReportInput } from "@/core/export/report";
import { DETAIL_CHECKS, summaryParameters } from "@/core/export/reportMarkdownFrozen";
import { buildAgentReport, comparedRefinements, freeSummary, historySteps, recordChecks, reportFileBase } from "@/agent/report";
import { corundumPage } from "@/testSupport/scPages";
import { buildSingleCrystalSpec } from "@/core/workflow/singleCrystalRefinement";
import { withAdpModel } from "@/core/crystal/adp";
import { emptyRecord } from "@/agent/method";
import { parse_structure, simulate_pattern } from "@/mcp/tools";
import { bundledSession, loadedSession } from "@/app/powderSession";
import { executor, fakeHost, headlessHistory, pdfPort, sessionPort, singleCrystalPort } from "@/testSupport/agentHeadless";
import type { AgentPort } from "@/agent/port";
import { mn3gaPowgenExample } from "@/examples/mn3gaPowgen";
import type { AgentReport } from "@/agent/report";
import type { InstrumentParameters } from "@/core/diffraction/instrument";
import type { PowderPattern } from "@/core/diffraction/types";

const row = (id: string, kind: ParameterKind, fixed = true): RefinementParameter => ({ id, label: id, kind, value: 1, initialValue: 1, fixed });
const ALL = [row("scale", "scale"), ...[0, 1, 2, 3].map((i) => row(`bkg${i}`, "background")), row("cell_a", "cellLength"), row("x_O1", "atomX"), row("B_O1", "bIso")];
const freeing = (ids: readonly string[]): RefinementParameter[] => ALL.map((p) => (ids.includes(p.id) ? { ...p, fixed: false } : p));
const result = (wR: number, gof: number, status = "converged"): RefinementResult =>
  ({ status, parameters: {}, esd: {}, agreement: { rFactor: wR, rWeighted: wR, goodnessOfFit: gof }, history: [] }) as unknown as RefinementResult;
const ws = (params: RefinementParameter[], extra: Record<string, unknown> = {}): Workspace =>
  ({ technique: "powder", pattern: { id: "p", points: [] }, backgroundTerms: 4, refinement: { parameters: params, bindings: [], ...extra } }) as unknown as Workspace;

/** A History as an analysis leaves it: a load, freeing, refinements, a settings change, and a dead-end branch. */
function analysis(): ProjectHistory {
  let h = recordStep(null, { kind: "load", label: "Loaded PbSO4.cif", structures: [], workspace: ws(ALL) });
  const base = freeing(["scale", "bkg0", "bkg1", "bkg2", "bkg3", "cell_a"]);
  h = recordStep(h, { kind: "edit", structures: [], workspace: ws(base), actor: "agent" });
  h = recordStep(h, { kind: "refine", label: "Refine", structures: [], workspace: ws(base, { lastResult: result(0.1203, 3.1) }), actor: "agent" });
  const afterFirst = h.current;
  h = recordStep(h, { kind: "settings", label: "Background terms 4 → 6", structures: [], workspace: { ...ws(base, { lastResult: result(0.1203, 3.1) }), backgroundTerms: 6 } as unknown as Workspace, actor: "agent" });
  const atoms = freeing(["scale", "x_O1", "B_O1"]);
  h = recordStep(h, { kind: "edit", structures: [], workspace: { ...ws(atoms), backgroundTerms: 6 } as unknown as Workspace, actor: "agent" });
  h = recordStep(h, { kind: "refine", label: "Refine", structures: [], workspace: { ...ws(atoms, { lastResult: result(0.0412, 1.62, "max-iterations") }), backgroundTerms: 6 } as unknown as Workspace, actor: "agent" });
  const leaf = h.current;
  // A branch the analysis left: back to the first refinement, one more try, then back to the leaf.
  h = moveTo(h, afterFirst);
  h = recordStep(h, { kind: "refine", label: "Escape minimum", structures: [], workspace: ws(base, { lastResult: result(0.13, 3.3) }), actor: "agent" });
  return moveTo(h, leaf);
}

describe("the analysis from the History", () => {
  it("lists the path to the result: freeing folded into the refinement it served, stages as the reason", () => {
    const { steps, otherBranches } = historySteps("powder", analysis());
    expect(steps.map((s) => s.label)).toEqual(["Loaded PbSO4.cif", "Refine", "Background terms 4 → 6", "Refine (max-iterations)"]);
    expect(steps.map((s) => s.by)).toEqual(["user", "agent", "agent", "agent"]);
    expect(steps[1]).toMatchObject({ kind: "refine", wR: 0.1203, gof: 3.1, free: 6, refined: "scale, background ×4, cell", stages: "Scale, background, cell" });
    // The scale rides along: the reason is the positions and the ADPs.
    expect(steps[3]).toMatchObject({ wR: 0.0412, refined: "scale, positions, B", stages: "Positions · ADPs" });
    // A settings step carries no agreement of its own.
    expect(steps[2]!.wR).toBeUndefined();
    expect(otherBranches).toBe(1);
    expect(historySteps("powder", null)).toEqual({ steps: [], otherBranches: 0, rowOf: new Map() });
  });

  it("compares the single-crystal refinements made under other conditions, with the engine's U_eq", () => {
    const c = corundumPage();
    const aniso = withAdpModel(c.structure, "anisotropic");
    const spec = buildSingleCrystalSpec(aniso, c.dataset, { extinction: 0 });
    // U11 of each site at 0.004 (Al: U11 = U22 = U33 mode, so U_eq follows), esd 1e-4 on every free row.
    const params = spec.params.map((p) => (p.kind === "uAniso" || p.kind === "extinction" ? { ...p, fixed: false, value: p.kind === "extinction" ? 0.3 : p.value } : p));
    const esd = Object.fromEntries(params.filter((p) => !p.fixed).map((p) => [p.id, 1e-4]));
    const lastResult = { status: "converged", parameters: {}, esd, agreement: { rFactor: 0.1352, rWeighted: 0.1352, goodnessOfFit: 2.79 }, history: [] } as unknown as RefinementResult;
    const sc = (extra: Record<string, unknown>, wR = 0.1352, gof = 2.79): Workspace =>
      ({ technique: "singleCrystal", dataset: c.dataset, probe: "neutron", adpModel: "anisotropic", refinement: { parameters: params, bindings: spec.bindings, lastResult: { ...lastResult, agreement: { rFactor: wR, rWeighted: wR, goodnessOfFit: gof } } }, ...extra }) as unknown as Workspace;
    let h = recordStep(null, { kind: "load", label: "Loaded", structures: [], workspace: { ...sc({}), refinement: { parameters: spec.params, bindings: spec.bindings } } as unknown as Workspace });
    h = recordStep(h, { kind: "refine", label: "Refine", structures: [], workspace: sc({}), actor: "agent" });
    h = recordStep(h, { kind: "settings", label: "Extinction", structures: [], workspace: sc({ extinctionModel: "bc-1-lorentzian" }), actor: "agent" });
    h = recordStep(h, { kind: "refine", label: "Refine", structures: [], workspace: sc({ extinctionModel: "bc-1-lorentzian" }, 0.1208, 2.49), actor: "agent" });
    h = recordStep(h, { kind: "refine", label: "Refine", structures: [], workspace: sc({ extinctionModel: "bc-1-lorentzian", resolution: { dMax: 0.5 } }, 0.0938, 1.37), actor: "agent" });
    const { rowOf } = historySteps("singleCrystal", h);
    const check = comparedRefinements(h, c.structure.cell, rowOf)!;
    expect(check.name).toBe("Refinements compared");
    const rows = check.detail.replace(/^.*?the ADPs free: /, "").split("; step ");
    expect(rows, check.detail).toHaveLength(3);
    expect(rows[0]).toMatch(/^step 2: SHELXL EXTI, anisotropic, w = 1\/σ² — wR2 13\.52 %, GooF 2\.79; extinction \(SHELXL x\) 0\.30000\(10\); U_eq Al1 0\.00\d+\(\d+\), O1 0\.00\d+\(\d+\) Å²$/);
    expect(rows[1]).toMatch(/^\d: Becker–Coppens type I, Lorentzian, anisotropic, w = 1\/σ² — wR2 12\.08 %, GooF 2\.49; extinction Eg \(B–C type I\) /);
    expect(rows[2]).toMatch(/^\d: Becker–Coppens type I, Lorentzian, d ≤ 0\.5 Å, anisotropic, w = 1\/σ² — wR2 9\.38 %, GooF 1\.37;/);
    // All under the same weights: nothing to warn of.
    expect(check.detail).not.toMatch(/compare only under the same weights/);
    // One set of conditions only: nothing to compare.
    expect(comparedRefinements(recordStep(null, { kind: "refine", label: "Refine", structures: [], workspace: sc({}) }), c.structure.cell, new Map())).toBeNull();

    // Another weighting scheme is another condition, and said so: wR2 and GooF are sums under the weights.
    // An extinction held at 0 (a listing's) is none, whatever model would refine it.
    const held = params.map((p) => (p.kind === "extinction" ? { ...p, fixed: true, value: 0 } : p));
    const listing = (extra: Record<string, unknown>, wR: number, gof: number): Workspace => {
      const w = sc(extra, wR, gof) as unknown as { refinement: Record<string, unknown> };
      return { ...w, refinement: { ...w.refinement, parameters: held } } as unknown as Workspace;
    };
    let k = recordStep(null, { kind: "refine", label: "Refine", structures: [], workspace: listing({}, 0.0387, 1.75), actor: "agent" });
    k = recordStep(k, { kind: "refine", label: "Refine", structures: [], workspace: listing({ weighting: { a: 0.0374, b: 0.6277 } }, 0.0476, 0.89), actor: "agent" });
    const weighed = comparedRefinements(k, c.structure.cell, historySteps("singleCrystal", k).rowOf)!;
    expect(weighed.detail).toMatch(/^The last converged refinement under each set of conditions, the ADPs free \(wR2 and GooF compare only under the same weights\): /);
    const [unweighted, wght] = weighed.detail.replace(/^.*?weights\): /, "").split("; step ");
    expect(unweighted).toMatch(/^step 1: no extinction, anisotropic, w = 1\/σ² — wR2 3\.87 %, GooF 1\.75; U_eq /);
    expect(wght).toMatch(/^2: no extinction, anisotropic, WGHT 0\.0374 0\.6277 — wR2 4\.76 %, GooF 0\.89; U_eq /);
  });

  it("names free sets by group, ties and fixed rows left out", () => {
    expect(freeSummary([{ ...row("a", "cellLength"), fixed: false }, { ...row("c", "cellLength"), fixed: false }, { ...row("b", "cellLength"), fixed: false, expression: "= a" }, row("B", "bIso")])).toBe("cell ×2");
  });

  it("reads the record: the cell check, the symmetry review, the exceptions the user allowed", () => {
    const record = {
      ...emptyRecord("k"),
      cellCheck: { passed: false, at: 0, summary: "1 unindexed peak" },
      symmetryReviewed: { at: 0, summary: "no forbidden reflection carries intensity in the refined fit" },
      exceptions: [{ rule: "bare-occupancy" as const, reason: "anomalous contrast at the Fe edge", at: 0 }],
    };
    expect(recordChecks("powder", record)).toEqual([
      { name: "Cell check", status: "note", detail: "1 unindexed peak." },
      { name: "Symmetry review", status: "pass", detail: "No forbidden reflection carries intensity in the refined fit." },
      { name: "Method exception", status: "note", detail: "Refine an occupancy with no tie or second contrast: allowed by the user, because anomalous contrast at the Fe edge" },
    ]);
    expect(recordChecks("powder", emptyRecord("k"))).toEqual([{ name: "Cell check", status: "note", detail: "Not run in this analysis." }]);
    expect(recordChecks("pdf", emptyRecord("k"))).toEqual([]);
  });

  it("audits the account against the engine's numbers only, not the Agent's own notes", () => {
    const input: ReportInput = {
      technique: "powder", title: "PbSO₄", stats: [{ label: "wR", value: "3.71 %" }], data: [], phases: [], parameters: [], date: new Date("2026-10-10T00:00:00Z"),
    };
    const record = { ...emptyRecord("k"), notes: [{ text: "Unexplained line at d = 2.2012 Å.", at: 0 }] };
    const built = buildAgentReport({ page: "powder", input, history: null, record, checks: [], posterior: null, model: "M", narrative: "wR reached 3.71 %; the line at 2.2012 Å stays open; a = 8.4807 Å." });
    // 3.71 is the engine's; 2.2012 only the Agent's own note says; 8.4807 is nowhere.
    expect(built.unverified).toEqual(["2.2012", "8.4807"]);
    expect(built.agent.openIssues).toEqual(["Method stages not yet refined to convergence: Scale, background, cell, Positions, Profile, ADPs."]);
    expect(built.html).toContain("analysed with MATERIA Copilot");
    expect(built.markdown).toContain("a = 8.4807† Å");
    // A number the user gave (a published refinement's) is theirs to quote.
    const quoted = buildAgentReport({ page: "powder", input, history: null, record: emptyRecord("k"), checks: [], posterior: null, model: "M", narrative: "wR 3.71 % against the published 3.92 %; a = 8.4807 Å.", userText: "Compare with the published wR of 3.92 %." });
    expect(quoted.unverified).toEqual(["8.4807"]);
  });

  it("carries where the fit started, the cell check's Le Bail fit and the earlier diagnoses by step, so an account citing them cites the report", () => {
    // Live runs (2026-10-11): accounts quoted the Rw before the first refinement (16.48), the Le Bail
    // cell and an earlier diagnose_fit reading, and the audit underlined them: the report had none.
    const input: ReportInput = { technique: "powder", title: "PbSO₄", stats: [{ label: "wR", value: "4.12 %" }], data: [], phases: [], parameters: [], date: new Date("2026-10-10T00:00:00Z") };
    const h = analysis();
    const steps = h.steps.filter((st) => st.kind === "refine").map((st) => st.id);
    const record = {
      ...emptyRecord("k"),
      start: { at: 0, agreement: 0.1648 },
      cellCheck: { passed: true, at: 0, summary: "every peak indexes; no absence flagged; the Le Bail fit (every intensity free) reached Rwp 1.51 % with a 8.48072 Å, b 5.39841 Å, c 6.95893 Å" },
      diagnoses: [
        { at: 0, step: steps[0]!, summary: "GoF 3.1 (Rwp 12.03%, Rexp 3.88%). Durbin–Watson d = 0.41 < 1.75. peak-width (61.2 % of χ²): the observed lines are 2.45× broader than calculated at half maximum (median of 31 isolated lines)." },
        // At the step on screen: the report's own "Fit diagnosis" reads that fit.
        { at: 1, step: h.current, summary: "GoF 1.62 (Rwp 4.12%, Rexp 2.54%)." },
      ],
    };
    const built = buildAgentReport({
      page: "powder", input, history: h, record, checks: [], posterior: null, model: "M",
      narrative: "From wR 16.48 % to 4.12 %. The Le Bail fit gave a = 8.48072 Å at Rwp 1.51 %; before the profile the lines were 2.45× too broad (Durbin–Watson 0.41).",
    });
    expect(built.unverified).toEqual([]);
    expect(built.markdown).toContain("Before the Copilot's first refinement: wR 16.48 %.");
    expect(built.agent.checks.find((c) => c.name === "Earlier fit diagnoses")?.detail).toBe(
      "At step 2 (Refine): GoF 3.1 (Rwp 12.03%, Rexp 3.88%). Durbin–Watson d = 0.41 < 1.75. peak-width (61.2 % of χ²): the observed lines are 2.45× broader than calculated at half maximum (median of 31 isolated lines).",
    );
    // Without them, the same account is underlined where it cites them.
    const bare = buildAgentReport({ page: "powder", input, history: h, record: emptyRecord("k"), checks: [], posterior: null, model: "M", narrative: "From wR 16.48 % to 4.12 %. The Le Bail fit gave a = 8.48072 Å at Rwp 1.51 %; before the profile the lines were 2.45× too broad (Durbin–Watson 0.41)." });
    expect(bare.unverified).toEqual(["16.48", "8.48072", "1.51", "2.45", "0.41"]);
  });

  it("names the files after the title", () => {
    expect(reportFileBase("Cr₂WO₆ 4 K")).toBe("Cr2WO6_4_K_agent_report");
    expect(reportFileBase("✦")).toBe("analysis_agent_report");
  });
});

describe("write_report through the Agent", () => {
  const CIF = `data_t
_cell_length_a 4.5753
_cell_length_b 4.5753
_cell_length_c 8.8537
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
_symmetry_space_group_name_H-M 'P 42/m n m'
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
_atom_site_occupancy
_atom_site_B_iso_or_equiv
W1 W6+ 0 0 0 1 0.5
Cr1 Cr3+ 0 0 0.3330 1 0.5
O1 O2- 0.2985 0.2985 0 1 0.6
O2 O2- 0.3075 0.3075 0.3400 1 0.6
`;
  const INSTRUMENT: InstrumentParameters = { kind: "constantWavelength", radiationKind: "neutron", wavelength: 2.4067, u: 3889, v: -6417, w: 3098, x: 0, y: 0 };

  function page(): ReturnType<typeof sessionPort> {
    const structure = parse_structure({ cif: CIF }).structure;
    const sim = simulate_pattern({ structure, instrument: INSTRUMENT, xMin: 10, xMax: 130, points: 600 });
    const top = Math.max(...sim.curves.yCalc);
    let seed = 7;
    const u = (): number => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const pattern: PowderPattern = {
      id: "p", name: "Cr2WO6 sim", xUnit: "twoTheta", radiation: { kind: "neutron", wavelength: 2.4067 }, wavelength: 2.4067,
      points: sim.curves.x.map((x, i) => {
        const y = (5000 * sim.curves.yCalc[i]!) / top + 60;
        return { x, yObs: y + Math.sqrt(y) * Math.sqrt(-2 * Math.log(u() + 1e-12)) * Math.cos(2 * Math.PI * u()), sigma: Math.sqrt(y) };
      }),
    };
    return sessionPort(loadedSession(structure, pattern, INSTRUMENT), INSTRUMENT);
  }
  const parse = (t: string): Record<string, unknown> => JSON.parse(t) as Record<string, unknown>;

  it("builds the report from the engine, audits the account, and adds the Bayesian check", async () => {
    const { port } = page();
    const reports: AgentReport[] = [];
    const { ex, asked } = executor(fakeHost(port).host, "auto", { onReport: (r) => reports.push(r) });

    await ex.run("check_cell_symmetry", {});
    await ex.run("set_free", { free: ["scale", "bkg0", "B_W1", "B_O2"] });
    await ex.run("set_free", { fix: ["bkg1", "bkg2", "bkg3", "cell_a", "cell_c"] });
    await ex.run("refine", {});
    await ex.run("write_note", { text: "The simulated pattern has no impurity lines; 9.8765 is a made-up number." });
    const wR = (parse((await ex.run("get_state", {})).text).lastRefinement as { wR: number }).wR;

    const askedBefore = asked.length;
    const out = parse((await ex.run("write_report", { summary: `Refined scale, background and two B values: wR ${wR.toFixed(2)} %.\n\nThe cell is a = 9.1234 Å.` })).text) as {
      shown: boolean; checks: string[]; openIssues: string[]; unverifiedNumbers?: string[]; note?: string;
    };
    // A read: nothing asked, the viewer told.
    expect(asked.length).toBe(askedBefore);
    expect(out.shown).toBe(true);
    expect(reports).toHaveLength(1);
    // The engine's checks, the record's cell check.
    for (const name of ["Convergence", "Agreement", "Correlations", "Bounds", "Residual peaks", "Serial correlation", "Bond valence", "Cell check"]) {
      expect(out.checks.some((c) => c.includes(`: ${name} — `))).toBe(true);
    }
    expect(out.openIssues[0]).toMatch(/^Method stages not yet refined to convergence: .*Positions/);
    // Only the invented numbers are unverified: the cell and the note's.
    expect(out.unverifiedNumbers).toEqual(["9.1234", "9.8765"]);
    expect(out.note).toMatch(/call write_report again/);

    const r = reports[0]!;
    expect(r.technique).toBe("powder");
    expect(r.fileBase).toBe(`${r.title}_agent_report`);
    expect(r.html).toContain("Rietveld refinement · analysed with MATERIA Copilot");
    expect(r.html).toContain("model Test model · headless");
    expect(r.html).toContain("Bond valence");
    expect(r.html).toContain(`wR ${wR.toFixed(2)} %.</p>`);
    expect(r.html).toContain('<span class="unverified" title="Not among the values this report computed">9.1234</span>');
    expect(r.markdown).toContain("a = 9.1234† Å");
    expect(r.html).not.toContain("Bayesian check");

    // The Bayesian check of this refinement joins the report…
    await ex.run("sample_posterior", { steps: 200 });
    const withPosterior = parse((await ex.run("write_report", { summary: "Same account, now with the posterior of the four free parameters." })).text) as { bayesianCheck?: string };
    expect(withPosterior.bayesianCheck).toMatch(/^included \((converged|close|not converged)\)$/);
    expect(reports[1]!.html).toContain("Bayesian check");
    expect(reports[1]!.html).toContain("12 walkers × 200 steps");
    // …and stays once a later refinement replaces the one it sampled, labelled with how far its values moved.
    await ex.run("set_free", { free: ["cell_a", "cell_c"] });
    await ex.run("refine", {});
    const later = parse((await ex.run("write_report", { summary: "After a final refinement with the cell free, the posterior is of an earlier fit." })).text) as { bayesianCheck?: string };
    expect(later.bayesianCheck).toMatch(/^included \(.*; sampled at an earlier refinement, with 4 parameters free; since then they have moved by up to \d+\.\d esd\)$/);
    expect(reports[2]!.html).toContain("of an earlier refinement · ensemble MCMC");
    expect(reports[2]!.html).toContain("Of an earlier refinement: sampled at an earlier refinement, with 4 parameters free");
    // The Markdown says the same.
    expect(reports[2]!.markdown).toContain("**Bayesian check** — of an earlier refinement");
  }, 120000);

  it("carries the phase fractions and the line broadening the sample adds, so the account can cite them", async () => {
    // Round 10 (NAC on 11-BM): the question was the profile — what the sample adds
    // to the instrument's lines — and the fluorite fraction; the report had neither.
    const { port } = page();
    const reports: AgentReport[] = [];
    const { ex } = executor(fakeHost(port).host, "auto", { onReport: (r) => reports.push(r) });
    await ex.run("add_known_phase", { name: "Al" });
    // X and Y trade at |ρ| > 0.95 on this short simulated range: Y alone, with the two scales.
    await ex.run("set_free", { free: ["p0_scale", "p1_scale", "profY"], fix: ["p0_cell_*", "bkg*"] });
    expect(parse((await ex.run("refine", {})).text).refined).toBe(true);
    await ex.run("write_report", { summary: "Refined the two scales and the Lorentzian Y on the simulated pattern; the report gives the fractions and the broadening." });
    const md = reports.at(-1)!.markdown;
    expect(md).toMatch(/\| \*\*Phase fractions\*\* \| structure [\d.()]+ wt% · Al [\d.()]+ wt% — Hill & Howard/);
    expect(md).toMatch(/\| \*\*Microstrain\*\* \| [\d.()]+ × 10⁻⁶ — Lorentzian Y, the instrument's X = 0, Y = 0 subtracted/);
    expect(md).toMatch(/\| \*\*Crystallite size\*\* \| not resolved: X is not above the instrument's/);
  }, 120000);

  it("reports a PDF fit with Rw and no GoF, and refuses a page without a report", async () => {
    const { port } = pdfPort();
    const reports: AgentReport[] = [];
    const { ex } = executor(fakeHost(port).host, "auto", { onReport: (r) => reports.push(r) });
    await ex.run("set_free", { free: ["pdfScale"] });
    await ex.run("refine", {});
    const out = parse((await ex.run("write_report", { summary: "Refined the scale of the GaTa4Se8 G(r) over the default window." })).text) as { checks: string[] };
    expect(out.checks.some((c) => /^note: Agreement — Rw = \d+\.\d\d %/.test(c))).toBe(true);
    expect(reports[0]!.html).toContain("PDF refinement · analysed with MATERIA Copilot");
    expect(reports[0]!.html).toContain('<th class="n">Rw (%)</th>');
    expect(reports[0]!.html).not.toContain(">GoF</th>");

    const { reportInput: _drop, ...bare } = port;
    const { ex: ex2 } = executor(fakeHost(bare).host, "auto");
    expect((await ex2.run("write_report", { summary: "There is nothing to build the report from here." })).text).toMatch(/this page cannot build a report/);
  }, 60000);

  it("carries the bond lengths and the last boxcar scan, so the account's lengths are the report's", async () => {
    // Round 9 (LaMnO₃): the Agent's case rested on Mn–O lengths, overall and
    // box by box, and the report had neither — every length it cited was
    // marked as one the report did not compute.
    const { port } = pdfPort();
    const reports: AgentReport[] = [];
    const { ex } = executor(fakeHost(port).host, "auto", { onReport: (r) => reports.push(r) });
    await ex.run("set_free", { free: ["pdfScale", "pos_*"] });
    await ex.run("refine", {});
    const scan = parse((await ex.run("boxcar_scan", { width: 2, step: 1, bonds: ["Ta1"] })).text) as { boxcar: { passes: { boxes: { bonds: Record<string, string[]> }[] }[] } };
    const firstBond = scan.boxcar.passes[0]!.boxes[0]!.bonds["Ta1"]![0]!; // e.g. "Se2 2.5124 ×3"
    const length = firstBond.split(" ")[1]!;
    const md = () => reports.at(-1)!.markdown;
    await ex.run("write_report", { summary: `The scan holds the Ta1 shell box by box: its shortest bond is ${length} Å in the first box.` });
    expect(md()).toContain("Local versus average");
    expect(md()).toMatch(/\| r \(Å\) \| Rw \(%\) \| Ta1–\S+( ×\d+)? \(Å\)/);
    expect(md()).toContain("Bonds (Å)");
    expect(reports.at(-1)!.html).toContain('id="local"');
    expect(reports.at(-1)!.unverified ?? []).toEqual([]);
  }, 60000);
});

describe("the bundled demos' reports: the summary first, the record in the appendix", () => {
  /** A Markdown table cell as the report writes it. */
  const asCell = (t: string): string => t.replace(/\|/g, "\\|");
  /** Write the report after the given steps and split its Markdown at the appendix. */
  async function written(port: AgentPort, run: (step: (name: string, input?: Record<string, unknown>) => Promise<string>) => Promise<void>) {
    const h = headlessHistory(port);
    const reports: AgentReport[] = [];
    const { host } = fakeHost(port, h.history, (kind, agent) => h.record(kind, agent ? "agent" : undefined), h.goTo);
    const { ex } = executor(host, "auto", { onReport: (r) => reports.push(r) });
    const step = async (name: string, input: Record<string, unknown> = {}): Promise<string> => {
      const text = (await ex.run(name, input)).text;
      if (name === "refine") h.record("refine", "agent", "Refine");
      return text;
    };
    await run(step);
    const out = JSON.parse(await step("write_report", { summary: "The refined values with their esds are in the report." })) as { checks: string[]; openIssues: string[] };
    const md = reports.at(-1)!.markdown;
    const cut = md.indexOf("## Appendix — the full record");
    const html = reports.at(-1)!.html;
    return { out, summary: md.slice(0, cut), appendix: md.slice(cut), html, state: port.state() };
  }

  /** The checklist: what the summary must keep, and what the appendix must still hold. */
  function checklist(r: Awaited<ReturnType<typeof written>>, technique: ReportInput["technique"], metrics: readonly string[]): void {
    // Fit quality, the refined structure (cell and sites with esds), the account.
    for (const m of metrics) expect(r.summary, m).toContain(m);
    expect(r.summary).toMatch(/\| a \(Å\) \| b \(Å\) \| c \(Å\) \|/);
    expect(r.summary).toMatch(/\| Site \| Type \| x \| y \| z \| Occ\. \|/);
    expect(r.summary).toMatch(/\d\(\d+\)/); // values with esds
    expect(r.summary).toContain("The refined values with their esds are in the report.");
    // Every other refined value, by its label; the parameters in full in the appendix.
    const free = summaryParameters(r.state.parameters, technique);
    expect(free.length).toBeGreaterThan(0);
    for (const p of free) expect(r.summary, p.label).toContain(asCell(p.label));
    for (const p of r.state.parameters) expect(r.appendix, p.label).toContain(asCell(p.label));
    // Every open issue in the summary; every check, with its detail, in the appendix.
    for (const issue of r.out.openIssues) expect(r.summary, issue).toContain(issue);
    for (const c of r.out.checks) {
      const [, status, name, detail] = /^(\w+): (.+?) — ([^]*)$/.exec(c)!;
      expect(r.appendix, name).toContain(asCell(detail!));
      if (status === "pass" && name !== "Data") expect(r.summary).toMatch(new RegExp(`Passed: .*${name}`));
      else if (status === "note" && !DETAIL_CHECKS.has(name!)) expect(r.summary, name).toContain(asCell(detail!));
      else if (status === "attention") expect(r.summary, name).toContain(detail!);
    }
    // The record: the steps and the method, the conventions and the software, in the appendix only.
    for (const moved of ["**How the analysis was done**", "Method (the skill", "**Software**", "MATERIA Copilot · Test model · headless"]) {
      expect(r.summary, moved).not.toContain(moved);
      expect(r.appendix, moved).toContain(moved);
    }
    // In the HTML the appendix is collapsed.
    const appendix = r.html.slice(r.html.indexOf('<section id="appendix"'));
    expect(appendix).toContain('<details id="record">');
    expect(appendix).toContain('<details id="parameters">');
  }

  it("the Mn₃Ga + MnO POWGEN demo: the phase fractions, the cells and the fit quality in the summary", async () => {
    const demo = mn3gaPowgenExample();
    const { port } = sessionPort(bundledSession(demo), demo.instrument, { instrumentOnPage: true });
    port.setFitRange(demo.fitRange);
    const r = await written(port, async (step) => {
      await step("set_free", { free: ["p0_B_Mn1", "p0_B_Ga1"] });
      await step("refine");
    });
    // Rwp′, beside wR: the demo's background is on screen (app/powderPage.ts pageAgreement).
    checklist(r, "powder", ["| wR | Rwp′ | R exp | GoF (S) |", "**Final χ² (Σ w Δ²)**", "**Phase fractions**", "### MnO"]);
    expect(r.summary).toMatch(/Mn3Ga [\d.]+\(\d+\) wt% · MnO [\d.]+\(\d+\) wt%/);
  }, 120_000);

  it("the GaTa₄Se₈ PDF demo: Rw and the envelope's refined values in the summary", async () => {
    const r = await written(pdfPort().port, async (step) => {
      await step("set_free", { free: ["pdfScale", "pos_*", "delta2"] });
      await step("refine");
    });
    checklist(r, "pdf", ["| Rw(G) |", "**Weighted R**"]);
  }, 120_000);

  it("the corundum crystal: R1, wR2, GooF, the data's numbers and the correlations in the summary", async () => {
    const c = corundumPage({ extinction: 20 });
    const r = await written(singleCrystalPort(c.structure, c.dataset).port, async (step) => {
      await step("reflection_statistics");
      await step("set_free", { free: ["pos_*", "B_*"] });
      await step("refine");
    });
    checklist(r, "singleCrystal", ["| R1 | wR2 | GooF |", "**Goodness of fit S**", "d_min", "completeness"]);
  }, 120_000);
});
