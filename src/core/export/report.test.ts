import { describe, it, expect } from "vitest";
import type { LinearRestraint, RefinementParameter, RefinementResult } from "@/core/refinement/types";
import type { StructureModel } from "@/core/crystal/types";
import { exampleStructure } from "@/examples/mn3ga";
import { reportHtml, formatParameterValue, parameterUnit, qualityItems, statisticsRows, type ReportInput } from "@/core/export/report";
import { reportMarkdown } from "@/core/export/reportMarkdown";
import { frozenReportMarkdown } from "@/core/export/reportMarkdownFrozen";
import { formatWithEsd } from "@/core/export/cif";
import { parseImageCode } from "@/core/crystal/geometry";
import { uEquivalent } from "@/core/crystal/adp";
import { buildSpaceGroup } from "@/core/crystal/spaceGroups";
import { niceTicks, patternFigureSvg } from "@/core/export/reportFigures";
import { atomTable, cellLineText, cellTerms } from "@/core/export/reportTables";
import { asFraction, formulaHtml, formulaParts, formulasText, minus, spaceGroupHtml, spaceGroupText, symbolHtml, symbolText } from "@/core/export/reportTypeset";
import { correlationCaveats, meaningfulCorrelations, pdfResultParagraph, powderCaveats, powderResultParagraph, singleCrystalCaveats, singleCrystalResultParagraph, type PowderResultInput } from "@/core/export/reportResult";
import { powderAcceptance } from "@/core/diagnostics/powderAcceptance";
import type { ValidationVerdict } from "@/core/diagnostics/validationChecks";
import { groupOfOperations, magneticReportSection, pdfReportInput, powderMomentLimits, reportFileName, subjectOf } from "@/app/reportInputs";
import { AGENT, AGENT_CHECKS, DATE, cmcm, magneticAgentInput, pdfCandidateInput, powderInput, sharedUInput, singleCrystalInput } from "@/testSupport/reportFixtures";

/** The report as a reader opens it: what comes before the appendix, and the appendix (whose parts are collapsed). */
function parts(html: string): { summary: string; appendix: string } {
  const i = html.indexOf('<section id="appendix"');
  expect(i).toBeGreaterThan(0);
  return { summary: html.slice(0, i), appendix: html.slice(i) };
}
function mdParts(md: string): { summary: string; appendix: string } {
  const i = md.indexOf("## Appendix");
  expect(i).toBeGreaterThan(0);
  return { summary: md.slice(0, i), appendix: md.slice(i) };
}
/** The text a reader sees: tags dropped, entities read. */
const text = (html: string): string => html.replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");

describe("refinement report (HTML)", () => {
  it("is a complete document: the result, the structure, the fit, the caveats, then the appendix, everything escaped", () => {
    const html = reportHtml(powderInput());
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain("<title>Mn&lt;3&gt;Ga &lt;test&gt; · Rietveld refinement report</title>");
    expect(html).not.toContain("Mn<3>Ga");
    expect(html).toContain("MATERIA · Rietveld refinement · 2026-09-16");
    const order = ["<h2>Result</h2>", "<h2>Structure</h2>", "<h2>Fit</h2>", "<h2>Quality and caveats</h2>", "<h2>Appendix</h2>", ">Data and model<", ">Refinement statistics<", ">Every parameter<", ">Conventions and software<"].map((t) => html.indexOf(t));
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(html).not.toContain("<h2>Magnetic structure</h2>"); // no magnetic model → no section
    // A paper, not a dashboard: no tiles, no cards; booktabs tables.
    expect(html).not.toContain('class="stat"');
    expect(html).not.toContain('class="card');
    expect(html).toContain('<table class="bt atoms">');
    // Without the app's judgment the Result falls back to the summary sentence.
    expect(html).toContain('<p class="lede">Rietveld refinement summary sentence.</p>');
  });

  it("gives the cell as its independent parameters and the atoms in crystallographic convention", () => {
    const html = reportHtml(powderInput());
    const a = formatWithEsd(exampleStructure().cell.a, 0.00031, 5);
    // Hexagonal: a = b with its esd, c held, V; no angle the symmetry fixes.
    expect(text(html)).toContain(`a = b = ${a} Å, c = ${exampleStructure().cell.c.toFixed(5)} Å, V = `);
    expect(html).not.toContain("90.0000");
    expect(html).not.toContain("120.0000");
    // The atom table: Wyckoff positions, fractions where the symmetry fixes a coordinate, B with its esd.
    expect(html).toContain("<th>Wyckoff</th>");
    expect(text(html)).toMatch(/Mn16h0\.\d{4}0\.\d{4}1\/4/);
    expect(text(html)).toContain("Ga12d1/32/33/4"); // 2d: 1/3, 2/3, 3/4 from the CIF's 0.3333, 0.6667
    expect(text(html)).toContain("0.62(5)");
    // Numbers aligned on the decimal point: the integer and fractional parts in boxes.
    expect(html).toMatch(/<td class="n"><span class="ip" style="min-width:\d+(\.\d+)?ch">0<\/span><span class="fp" style="min-width:\d+ch">\.62\(5\)<\/span><\/td>/);
    // What the numbers are, said once.
    expect(html.match(/Fractions: coordinates fixed by the site symmetry/g)).toHaveLength(1);
    expect(html.match(/no esds, as the covariance is not carried to the lengths/g)).toHaveLength(1);
    // The shells as small tables, not a run-on line.
    expect(html).toContain('<table class="bt mini">');
    expect(html).not.toContain(" · Ga1 ");
  });

  it("puts the agreement indices in one line and the other refined values in a compact table", () => {
    const html = reportHtml({ ...powderInput(), indices: [{ symbol: "R_wp", value: "3.86 %" }, { symbol: "χ^2", value: "1.96" }, { symbol: "GoF", value: "1.40" }, { symbol: "points", value: "301", count: true }] });
    expect(html).toContain('<p class="indices"><span class="nw"><i>R</i><sub>wp</sub> = 3.86 %</span>, <span class="nw"><i>χ</i><sup>2</sup> = 1.96</span>, <span class="nw">GoF = 1.40</span> · <span class="nw">301 points</span></p>');
    expect(html).toContain("<h3>Other refined values</h3>");
    expect(text(html)).toContain("scale0.01234(12)");
    // The stats stand in without indices.
    expect(text(reportHtml(powderInput()))).toContain("wR = 3.86 %, GoF (S) = 1.40");
  });

  it("keeps everything in the appendix: every parameter with its status, the statistics, the data, the conventions", () => {
    const { summary, appendix } = parts(reportHtml(powderInput()));
    for (const moved of ["bkg c0", "tied · = cell_a", "Final χ² (Σ w Δ²)", "1234.50", "scale / B_iso Mn1 0.930", "wR definition note.", "MATERIA Workbench v0.1.0", "PG3_1.gsa"]) {
      expect(summary, moved).not.toContain(moved);
      expect(appendix, moved).toContain(moved);
    }
    // Collapsed on screen, opened for print.
    const details = appendix.match(/<details[^>]*>/g) ?? [];
    expect(details.length).toBe(4);
    for (const d of details) expect(d).not.toMatch(/\bopen\b/);
    expect(reportHtml(powderInput())).toMatch(/@media print \{[^]*details::details-content \{ content-visibility: visible; display: block; \}/);
  });

  it("lists the page's limitations among the caveats", () => {
    expect(reportHtml(powderInput())).toContain('<li class="t-warn"><span class="dot" title="attention"></span><span class="lbl">Limitation</span> Scale and B_iso are strongly correlated.</li>');
  });

  it("draws the fit figure with excluded regions, tick rows and a legend", () => {
    const html = reportHtml(powderInput());
    expect(html).toContain('aria-label="Observed, calculated and difference curves"');
    expect(html).toContain('class="excl"');
    expect(html).toContain(">Mn3Ga</text>");
    expect(html).toContain(">observed</text>");
    expect(html).toContain('<path class="calc"');
    expect(html).toContain('<path class="diff"');
  });

  it("renders the magnetic section: k, the group with its primes, the moments with |m|, the projection", () => {
    const { structure, k, cand, params, magnetic } = cmcm();
    const html = reportHtml({
      ...powderInput(),
      phases: [{ structure, params: [], bindings: [] }],
      magnetic: { magnetic, k, group: { symbol: "Cm'cm'", numbers: "BNS 63.462 · OG 63.9.520", index: cand.index }, params, status: "Refined jointly with the atomic structure against the powder pattern." },
    });
    expect(html).toContain("<h2>Magnetic structure</h2>");
    expect(html).toContain("magnetic space group Cm′cm′");
    expect(html).toContain("BNS 63.462");
    expect(html).toContain("<i>k</i> = (0 0 0)");
    expect(html).toContain("magnetic cell: the nuclear cell (k = 0)");
    expect(html).toContain("Refined jointly with the atomic structure");
    expect(html).toContain("<polygon");
    expect(html).toContain('aria-label="Projection of the magnetic structure down c-star with moment arrows"');
    // Every carried sublattice at 2.500 µB, in the |m| column.
    expect((html.match(/<span class="ip" style="min-width:1ch">2<\/span><span class="fp" style="min-width:4ch">\.500<\/span><\/td><\/tr>/g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect(html).toContain("Moment parameter");
  });

  it("renders the single-crystal figure and groups its parameters: no background or peak shape", () => {
    const base = powderInput();
    const html = reportHtml({ ...base, technique: "singleCrystal", figure: { kind: "fobsFcalc", points: [{ obs: 100, calc: 98 }, { obs: 25, calc: 30, magnetic: true }, { obs: 4, calc: 4.5 }], caption: "F plot." } });
    expect(html).toContain("Single-crystal refinement");
    expect(html).toContain("3 reflections · 1 magnetic");
    expect(html).toContain('<path class="ptmag"');
    const p = (id: string, kind: RefinementParameter["kind"], label: string): RefinementParameter => ({ id, label, kind, value: 0.1, initialValue: 0.1, fixed: false, esd: 0.01 });
    const parameters = [p("scale", "scale", "scale k = OSF²"), p("twin_1", "twinFraction", "inversion twin fraction (Flack x)"), p("extinction", "extinction", "extinction (SHELXL x)"), p("pos_A_0", "positionShift", "A x"), p("rot_C1", "ridingTorsion", "C1 methyl torsion (AFIX 137)")];
    const sc = reportHtml({ ...base, technique: "singleCrystal", parameters });
    for (const title of ["Scale", "Twin fractions", "Extinction", "Atoms", "Riding groups"]) expect(sc).toContain(`<h4>${title} <span class="meta">`);
    expect(sc).not.toContain("Peak shape");
    expect(reportMarkdown({ ...base, technique: "singleCrystal", parameters })).toContain("**Twin fractions** — 1 parameter, 1 refined");
  });
});

describe("limitations in a short line, in full in the appendix", () => {
  const long = "B(W1) refined to 0 Å² (its lower bound) and is tied to B_Co1 by the B-at-0 rule (alternative: rule A: B(Co1 +5) (B_Co1), same coordination (6 O), different cation (W site vs Co site/Fe site/Ni site/…), refined to 0.6(2) Å² (a different cation (W site vs Co site/Fe site/Ni site/…): check it is physically sensible)). Its value follows the tie; it is not measured on its own.";
  const short = "B(W1) refined to 0 and is tied to B(Co1 +5) = 0.6(2) Å² (same 6-O coordination, different cation); not measured on its own — check it is physically sensible";
  const input = (): ReportInput => ({ ...powderInput(), warnings: [long], limitations: [{ text: short, detail: long }] });

  it("the caveats list the short line, marked for its account in the appendix's Caveats in full", () => {
    const html = reportHtml(input());
    const { summary, appendix } = parts(html);
    expect(text(summary)).toContain(`Limitation ${short}.`);
    expect(text(summary)).not.toContain("by the B-at-0 rule");
    expect(summary).toContain('href="#caveats-in-full"');
    expect(html).toContain('<details id="caveats-in-full">');
    expect(text(appendix)).toContain(long);
    expect(qualityItems(input()).find((c) => c.label === "Limitation")).toEqual({ tone: "warn", label: "Limitation", text: short, detail: long });
    // The Markdown file the viewer saves does the same.
    const md = mdParts(reportMarkdown(input()));
    expect(md.summary).toContain(`- **Limitation:** ${short}. \\*`);
    expect(md.appendix).toContain("Caveats in full");
    expect(md.appendix).toContain(long);
  });

  it("the frozen layout the Agent and its audit read keeps the limitations in full, as before", () => {
    const frozen = frozenReportMarkdown({ ...input(), date: DATE });
    expect(frozen).toContain(`> ⚠ ${long}`);
    expect(frozen).not.toContain(short);
    expect(frozen).toBe(frozenReportMarkdown({ ...powderInput(), warnings: [long], date: DATE }));
  });

  it("without short lines the limitations stand as written, and nothing goes to the appendix", () => {
    const html = reportHtml({ ...powderInput(), warnings: [long] });
    expect(text(parts(html).summary)).toContain(`Limitation ${long}`);
    expect(html).not.toContain('id="caveats-in-full"');
  });
});

describe("the analysis as the Agent ran it", () => {
  const withAgent = (): ReportInput => ({ ...powderInput(), agent: AGENT });

  it("gives the Copilot's account as the Result, the open issues and the Bayesian check among the caveats, the record in the appendix", () => {
    const html = reportHtml(withAgent());
    const { summary, appendix } = parts(html);
    expect(html).toContain("MATERIA · Rietveld refinement · analysed with MATERIA Copilot · 2026-09-16");
    // The account, labelled, its unverified numbers marked.
    expect(summary).toContain("The Copilot's account");
    expect(summary).toContain("<p>I refined the structure stage by stage.</p>");
    expect(summary).toContain('<span class="unverified" title="Not among the values this report computed">7.77</span>');
    expect(summary).toContain("in its own words, as are its notes");
    // The open issue as a caveat; the Bayesian check with its caveat.
    expect(summary).toContain('<span class="lbl">Residual peaks</span> 1 peak on no phase\'s reflection: d = 2.2012&nbsp;Å.');
    expect(summary).toContain("Bayesian check");
    expect(summary).toContain("12 walkers × 2300 steps");
    expect(summary).toContain("0.571 – 0.672");
    expect(summary).toContain("not final values to quote");
    expect(summary).toContain("P(B_Mn1 &gt; B_Ga1) = 0.98");
    // The steps, the method, every check (escaped) and the notes: the appendix's.
    for (const moved of ["3 steps from the History · model Claude Opus 5.5 · Anthropic API", "positions ×8, B ×5, scale", "12.03", "✓ Cell check", "○ Occupancy, if needed", "2 steps on branches the analysis left are kept in the History, not shown.", "d = 2.2012 Å <unexplained>.", "The Copilot's notes"]) {
      expect(text(summary), moved).not.toContain(moved);
      expect(text(appendix), moved).toContain(moved);
    }
    expect(appendix).toContain('<span class="stage done">✓ Cell check</span>');
    expect(appendix).toContain("d = 2.2012 Å &lt;unexplained&gt;.");
    expect(appendix).toContain('<th class="n">GoF</th>');
    expect(appendix).toContain('pattern &amp; at <span class="unverified" title="Not among the values this report computed">9.99</span> Å');
    expect(html).not.toContain("<unexplained>");
  });

  it("drops the GoF column on the PDF page and names its agreement Rw", () => {
    const html = reportHtml({ ...powderInput(), agent: { ...AGENT, agreementLabel: "Rw", steps: AGENT.steps.map(({ gof: _g, ...st }) => st), posterior: null, narrative: "", unverified: [] } });
    expect(html).toContain('<th class="n">Rw (%)</th>');
    expect(html).not.toContain(">GoF</th>");
    expect(html).not.toContain("Bayesian check");
    expect(html).not.toContain("The Copilot's account");
  });

  it("carries the same report as Markdown, the figure embedded and the unverified numbers marked †", () => {
    const md = reportMarkdown(withAgent());
    expect(md.startsWith("# Mn<3>Ga <test>\n")).toBe(true);
    expect(md).toContain("*MATERIA · Rietveld refinement · analysed with MATERIA Copilot · 2026-09-16*");
    const order = ["## Result", "## Structure", "## Fit", "## Quality and caveats", "## Appendix", "### A. Data and model", "### B. Refinement statistics", "### C. The analysis step by step", "### D. Every parameter", "### E. Conventions and software"].map((t) => md.indexOf(t));
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(md).toContain("> I refined the structure stage by stage.\n>\n> The fit reaches wR 3.86 % with B = 0.62(5) Å²; the extra line at 7.77† Å is open.");
    expect(md).toContain("- The 2.2012 Å line is also in the 300 K pattern & at 9.99† Å.");
    expect(md).toContain("| # | Step | By | Refined | Free | wR (%) | GoF |");
    expect(md).toContain("| 3 | Refine · Positions · ADPs | Copilot | positions ×8, B ×5, scale | 14 | 3.86 | 1.40 |");
    expect(md).toContain("- **Residual peaks:** 1 peak on no phase's reflection: d = 2.2012 Å.");
    expect(md).toContain("**Bayesian check** — ensemble MCMC, 12 walkers × 2300 steps");
    // The cell line and the atom table, as in the HTML.
    expect(md).toContain(`a = b = ${formatWithEsd(exampleStructure().cell.a, 0.00031, 5)} Å, c = `);
    expect(md).toMatch(/\| Site \| Wyckoff \| x \| y \| z \| Occ\. \| B_iso \(Å²\) \|/);
    expect(md).toMatch(/!\[Observed, calculated and difference pattern\]\(data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+\)/);
    const svg = new TextDecoder().decode(Uint8Array.from(atob(md.match(/base64,([A-Za-z0-9+/=]+)\)/)![1]!), (c) => c.charCodeAt(0)));
    expect(svg).toContain("<style>");
    expect(md).toContain("| B_iso Mn1 | 0.62(5) | Å² | refined |");
    expect(md).toContain("| b (= a) | 5.43210 | Å | tied · = cell_a |");
    expect(reportMarkdown({ ...powderInput(), data: [{ label: "Data | file", value: "a|b" }] })).toContain("| **Data \\| file** | a\\|b |");
  });

  it("keeps the results, their uncertainties and every consequential limit before the appendix", () => {
    const input = magneticAgentInput();
    const { summary } = parts(reportHtml(input));
    const md = mdParts(reportMarkdown(input)).summary;
    const required = [
      formatWithEsd(exampleStructure().cell.a, 0.00031, 5), "0.62(5)", "0.01234(12)", "Cm′cm′", formatWithEsd(2.5, 0.04, 3),
      "cannot fix the absolute moment direction", "B_iso Ga1 at its lower bound 0", "d = 2.2012 Å", "Scale and B_iso are strongly correlated.",
      "0.571", "The structure refines to wR 3.86 %",
    ];
    for (const item of required) {
      expect(text(summary), item).toContain(item);
      expect(md, item).toContain(item);
    }
  });
});

describe("report tables: the cell and the atoms in crystallographic convention", () => {
  const withGroup = (hm: string, cell: StructureModel["cell"]): StructureModel => ({ ...exampleStructure(), cell, spaceGroup: buildSpaceGroup(hm, cell), sites: [] });
  const cellOf = (st: StructureModel, esd: Record<string, number> = {}): string => {
    const params: RefinementParameter[] = Object.entries(esd).map(([k, e]) => ({ id: `cell_${k}`, label: k, kind: "cellLength", value: st.cell[k as "a"], initialValue: st.cell[k as "a"], fixed: false, esd: e }));
    const bindings = params.map((p) => ({ parameterId: p.id, kind: "cellLength" as const, targetId: st.id, targetKey: p.label }));
    return cellLineText(cellTerms({ structure: st, params, bindings }));
  };

  it("names the parameters the symmetry holds equal once, and leaves out the angles it fixes", () => {
    expect(cellOf(withGroup("P 63/m m c", { a: 5.41964, b: 5.41964, c: 4.37366, alpha: 90, beta: 90, gamma: 120 }), { a: 0.00005, b: 0.00005, c: 0.00007 }))
      .toMatch(/^a = b = 5\.41964\(5\) Å, c = 4\.37366\(7\) Å, V = 111\.25\d\(\d\) Å³$/);
    expect(cellOf(withGroup("F m -3 m", { a: 4.4561, b: 4.4561, c: 4.4561, alpha: 90, beta: 90, gamma: 90 }))).toBe("a = b = c = 4.45610 Å, V = 88.484 Å³");
    expect(cellOf(withGroup("P n m a", { a: 5.5, b: 7.7, c: 5.4, alpha: 90, beta: 90, gamma: 90 }))).toBe("a = 5.50000 Å, b = 7.70000 Å, c = 5.40000 Å, V = 228.690 Å³");
    // Monoclinic: β is free, α and γ are not.
    const mono = cellOf(withGroup("P 1 21/c 1", { a: 7, b: 9, c: 11, alpha: 90, beta: 110, gamma: 90 }));
    expect(mono).toContain("β = 110.0000°");
    expect(mono).not.toMatch(/[αγ]/);
    // Triclinic: all six.
    const tri = cellOf(withGroup("P -1", { a: 5, b: 6, c: 7, alpha: 80, beta: 85, gamma: 95 }));
    for (const t of ["a = 5.00000 Å", "b = 6.00000 Å", "c = 7.00000 Å", "α = 80.0000°", "β = 85.0000°", "γ = 95.0000°"]) expect(tri).toContain(t);
  });

  it("prints a refined coordinate with its esd, a symmetry-fixed one as a fraction, a held free one with four decimals", () => {
    const st = exampleStructure();
    const mn = st.sites.find((s) => s.label === "Mn1")!;
    const shift: RefinementParameter = { id: "pos_Mn1", label: "Mn1 x", kind: "positionShift", value: 0, initialValue: 0, fixed: false, esd: 0.00004 };
    const t = atomTable({ structure: st, params: [shift], bindings: [{ parameterId: "pos_Mn1", kind: "positionShift", targetId: st.id, targetKey: "Mn1", axis: [1, 2, 0] }] }, "powder");
    const row = t.rows.find((r) => r.label === "Mn1")!;
    expect(row.x).toBe(formatWithEsd(mn.position[0], 0.00004, 5)); // x of (x, 2x, 1/4), refined
    expect(row.y).toBe(formatWithEsd(mn.position[1], 0.00008, 5)); // y = 2x carries twice its esd
    expect(row.z).toBe("1/4");
    expect(row.wyckoff).toBe("6h");
    const ga = t.rows.find((r) => r.label === "Ga1")!;
    expect([ga.x, ga.y, ga.z]).toEqual(["1/3", "2/3", "3/4"]);
    expect(t.symmetryFixed).toBe(true);
    // Unrefined, a free coordinate is the value held: four decimals, no esd.
    expect(atomTable({ structure: st, params: [], bindings: [] }, "powder").rows.find((r) => r.label === "Mn1")!.x).toBe(mn.position[0].toFixed(4));
  });

  it("typesets symbols, formulas and space groups as a paper does", () => {
    expect(spaceGroupHtml("P 63/m m c")).toBe('<span class="sg"><i>P</i>6<sub>3</sub>/<i>mmc</i></span>');
    expect(spaceGroupHtml("F m -3 m")).toBe('<span class="sg"><i>Fm</i><span class="ovl">3</span><i>m</i></span>');
    expect(spaceGroupText("P 63/m m c")).toBe("P6₃/mmc");
    expect(spaceGroupText("R -3 c:H")).toBe("R-3c:H");
    expect(spaceGroupText("P 1 21/c 1")).toBe("P12₁/c1");
    expect(formulaHtml("Mn3Ga")).toBe("Mn<sub>3</sub>Ga");
    expect(formulaParts("Eu324")).toBeNull(); // a sample name, not a formula
    expect(formulaParts("ABO4")).toBeNull();
    expect(formulasText("the Mn3Ga Ga1 occupancy")).toBe("the Mn₃Ga Ga1 occupancy"); // a site label is never a formula
    expect(symbolHtml("R_wp")).toBe("<i>R</i><sub>wp</sub>");
    expect(symbolHtml("GoF")).toBe("GoF");
    expect(symbolText("R_wp")).toBe("Rwp");
    expect(symbolText("wR_2")).toBe("wR2");
    expect(symbolText("χ^2")).toBe("χ²");
    expect(asFraction(0.3333)).toBe("1/3");
    expect(asFraction(-0.25)).toBe("−1/4");
    expect(asFraction(0.1665)).toBe("1/6"); // a fixed coordinate a CIF rounded
    expect(asFraction(0.1665, 5e-5)).toBeNull(); // a free one is not read as a fraction
    expect(minus("-0.0123(4) and x = -1")).toBe("−0.0123(4) and x = −1");
  });
});

describe("correlations worth reading", () => {
  const p = (id: string, kind: RefinementParameter["kind"]): RefinementParameter => ({ id, label: id, kind, value: 1, initialValue: 1, fixed: false });
  const result = (pairs: [string, string, number][]): RefinementResult =>
    ({ status: "converged", parameters: {}, esd: {}, agreement: { rFactor: 0 }, history: [], diagnostics: { svdZeroCount: 0, highCorrelations: pairs.map(([a, b, c]) => ({ parameterIdA: a, parameterIdB: b, coefficient: c })) } }) as unknown as RefinementResult;

  it("leaves out one curve's coefficients and a restraint's pair, keeps the structural pairs", () => {
    const params = [p("bkg0", "background"), p("bkg1", "background"), p("U", "profileU"), p("W", "profileW"), p("scale", "scale"), p("B_Mn1", "bIso"), p("occ_A", "occupancy"), p("occ_C", "occupancy")];
    const restraint: LinearRestraint = { id: "r", label: "Σ occ", target: 1, sigma: 0.01, terms: [{ parameterId: "occ_A", coefficient: 1 }, { parameterId: "occ_C", coefficient: 1 }] };
    const c = meaningfulCorrelations(result([["bkg0", "bkg1", 0.995], ["U", "W", -0.97], ["scale", "B_Mn1", 0.962], ["occ_A", "occ_C", -0.99]]), params, [restraint]);
    expect(c.pairs.map((x) => `${x.a}/${x.b}`)).toEqual(["scale/B_Mn1"]);
    expect(c.curveOnly).toBe(true);
    expect(correlationCaveats(c)[0]!.text).toBe("scale ↔ B_Mn1 0.962 (|ρ| ≥ 0.95: esds inflated)");
    // Only the background's among themselves: said so, not listed.
    const none = meaningfulCorrelations(result([["bkg0", "bkg1", 0.995]]), params);
    expect(none.pairs).toEqual([]);
    expect(correlationCaveats(none)[0]).toEqual({ tone: "ok", label: "Correlations", text: "none at |ρ| ≥ 0.95 (the background coefficients among themselves aside)" });
  });
});

describe("the Result paragraph per verdict state", () => {
  const scale: RefinementParameter = { id: "scale", label: "scale", kind: "scale", value: 1.2, initialValue: 1, fixed: false };
  const occ: RefinementParameter = { id: "occ_Ga1", label: "Mn3Ga: Ga1 occ", kind: "occupancy", value: 1.005, initialValue: 1.005, fixed: true };
  const fit = (gof: number, status: RefinementResult["status"] = "converged", shift = 0.001): RefinementResult =>
    ({ status, parameters: { scale: 1.2 }, esd: { scale: 0.01 }, agreement: { rFactor: 0.03, rWeighted: 0.0401, rExpected: 0.0401 / gof, goodnessOfFit: gof }, history: [{}, {}], diagnostics: { svdZeroCount: 0, highCorrelations: [], maxShiftOverEsd: shift } }) as unknown as RefinementResult;
  function input(o: { gof: number | null; result: RefinementResult | null; parameters?: RefinementParameter[]; snapshot?: boolean; cause?: PowderResultInput["headlineCause"] }): PowderResultInput {
    const parameters = o.parameters ?? [scale];
    const acceptance = powderAcceptance({ gof: o.gof ?? 0, result: o.result, parameters, structures: [], snapshot: o.snapshot ?? false, topCause: o.cause, canExport: true });
    return {
      subject: "Mn₃Ga (P6₃/mmc)", against: "neutron time-of-flight data", free: 9, points: 3125, rwp: 0.0401, rexp: o.gof ? 0.0401 / o.gof : null, gof: o.gof,
      result: o.result, parameters, acceptance, headlineCause: o.cause,
      causes: o.cause ? [{ title: "Peak tails", phrase: o.cause.phrase, share: o.cause.share, evidence: "The observed peaks have longer tails than the model's." }] : [],
    };
  }

  it("a fair fit: the verdict against the bar, the misfit's cause, the held input, the esds, the cross-check", () => {
    const i = input({ gof: 3.05, result: fit(3.05), parameters: [scale, occ], cause: { phrase: "the peak tails", share: 0.85, first: false } });
    expect(powderResultParagraph(i)).toBe(
      "Rietveld refinement of Mn₃Ga (P6₃/mmc) against neutron time-of-flight data: 9 free parameters over 3125 points. " +
      "It converged in 2 cycles at {{R_wp}} = 4.01 % ({{R_exp}} = 1.31 %, GoF = 3.05). " +
      "The fit is fair, above the acceptance bar (good ≤ 2.5): most of the misfit is in the peak tails (about 85 % of χ²). " +
      "The Mn3Ga Ga1 occupancy is held at 1.005, outside [0, 1] (an input, not refined); the esds are likely too small; and the cross-check in GSAS-II and FullProf is still to do.",
    );
    const caveats = powderCaveats(i);
    expect(caveats.map((c) => c.label)).toEqual(["Goodness of fit", "Peak tails", "Physical sanity", "Esds", "Correlations", "Cross-check"]);
    expect(caveats[0]).toEqual({ tone: "warn", label: "Goodness of fit", text: "GoF 3.05, fair: above the acceptance bar (good ≤ 2.5)" });
    expect(caveats[1]!.text).toBe("about 85 % of χ² — the observed peaks have longer tails than the model's");
    expect(caveats[2]!.text).toBe("Mn3Ga Ga1 occupancy held at 1.005 (0.5% over 1: an input the fit never moved)");
  });

  it("a good fit, physically sane: within the bar, the cross-check the step left", () => {
    const p = powderResultParagraph(input({ gof: 1.8, result: fit(1.8) }));
    expect(p).toContain("GoF = 1.80). The fit is good, within the acceptance bar (good ≤ 2.5) and physically sane.");
    expect(p).toContain("The cross-check in GSAS-II and FullProf is the step left.");
  });

  it("an excellent, a poor and a too-good fit", () => {
    expect(powderResultParagraph(input({ gof: 1.2, result: fit(1.2) }))).toContain("GoF = 1.20). The fit is excellent, close to the noise, and physically sane.");
    expect(powderResultParagraph(input({ gof: 6.5, result: fit(6.5), cause: { phrase: "the peak positions", share: 0.4, first: true } })))
      .toContain("GoF = 6.50). The fit is poor, far from the data, and no value should be trusted yet: the misfit in the peak positions comes first, as the method refines the cell, zero and background before the rest.");
    expect(powderResultParagraph(input({ gof: 0.6, result: fit(0.6) }))).toContain("GoF = 0.60 is below 0.8: the σ's are overestimated or the model has more parameters than the data support, so the esds are optimistic.");
  });

  it("a blocker makes it not acceptable, whatever the GoF", () => {
    const negative: RefinementParameter = { id: "B_O1", label: "B(O1)", kind: "bIso", value: -0.4, initialValue: -0.4, fixed: true };
    expect(powderResultParagraph(input({ gof: 1.2, result: fit(1.2), parameters: [scale, negative] }))).toContain("It is not acceptable: 1 physical problem to fix first (B(O1) held at -0.4, negative).");
  });

  it("states where the values come from when they are not a converged refinement's", () => {
    expect(powderResultParagraph(input({ gof: null, result: null, snapshot: true }))).toContain("The values are a converged snapshot at {{R_wp}} = 4.01 %, which carries no esds or correlations: refining once gives them.");
    // A snapshot's curves still have a GoF (the Validation tab's): the verdict reads it.
    expect(powderResultParagraph(input({ gof: 3.05, result: null, snapshot: true }))).toContain("The values are a converged snapshot at {{R_wp}} = 4.01 % ({{R_exp}} = 1.31 %, GoF = 3.05), which carries no esds or correlations: refining once gives them. The fit is fair, above the acceptance bar (good ≤ 2.5).");
    expect(powderResultParagraph(input({ gof: null, result: null, parameters: [{ ...scale, initialValue: 1.2 }] }))).toContain("The model has not been refined; the starting values give {{R_wp}} = 4.01 %.");
    expect(powderResultParagraph(input({ gof: 3, result: fit(3), parameters: [{ ...scale, value: 1.5 }] }))).toContain("The values were edited after the last refinement, so its esds no longer apply");
    expect(powderResultParagraph(input({ gof: 3, result: fit(3, "diverged") }))).toContain("The last refinement diverged: its values and esds are not meaningful.");
    expect(powderResultParagraph(input({ gof: 3, result: fit(3, "maxIterations") }))).toContain("It stopped before converging (cycle limit)");
    expect(powderResultParagraph(input({ gof: 3, result: fit(3, "converged", 2.5) }))).toContain("It is still moving (last shift 2.50 esd) at {{R_wp}} = 4.01 %");
  });

  it("a single crystal states its GooF and what to resolve; a PDF its relative Rw", () => {
    const verdict: ValidationVerdict = { headline: "", tone: "warn", checks: [{ id: "gof", status: "ok", title: "GooF 1.01", detail: "close to the statistical floor" }, { id: "completeness", status: "warn", title: "Only 85.0% complete", detail: "…" }] };
    const result = fit(1.01);
    expect(singleCrystalResultParagraph({ subject: "Al₂O₃ (R-3c:H)", against: "414 reflections (139 unique) of neutron data", free: 6, agreement: "{{R_1}} = 0.87 %", result, parameters: [scale], verdict }, false))
      .toBe("Single-crystal refinement of Al₂O₃ (R-3c:H) against 414 reflections (139 unique) of neutron data: 6 free parameters. It converged in 2 cycles at {{R_1}} = 0.87 %. At GooF = 1.01 the fit is close to the statistical floor. To resolve before quoting the result: only 85.0% complete.");
    expect(pdfResultParagraph({ subject: "GaTa₄Se₈ (F-43m)", against: "X-ray G(r) over r = 1.50–28.00 Å (2651 points)", free: 2, rw: 0.0812, result, parameters: [scale], assessment: null }, false))
      .toContain("It converged in 2 cycles at {{R_w}} = 8.12 %. G(r) points are strongly correlated, so {{R_w}} is a relative measure with no statistical acceptance bar, and the esds are optimistic.");
  });

  it("names a second phase as a paper does", () => {
    const st = exampleStructure();
    expect(subjectOf([st])).toBe("Mn₃Ga (P6₃/mmc)");
    expect(subjectOf([st, { ...st, name: "MnO", spaceGroup: { ...st.spaceGroup, hermannMauguin: "F m -3 m" } }])).toBe("Mn₃Ga (P6₃/mmc), with MnO (Fm-3m) as a second phase,");
  });

  it("puts the app's caveats first, then the page's limitations and the Agent's open issues; the composed Result says whose words it is", () => {
    const items = qualityItems({ ...powderInput(), assessment: { result: "x", caveats: [{ tone: "ok", label: "Correlations", text: "none" }] }, agent: AGENT_CHECKS });
    expect(items.map((c) => c.label)).toEqual(["Correlations", "Limitation", "Bounds", "Residual peaks"]);
    const html = reportHtml({ ...powderInput(), assessment: { result: "The fit is fair, with {{R_wp}} = 4.01 %.", caveats: [] } });
    expect(html).toContain('<p class="lede">The fit is fair, with <i>R</i><sub>wp</sub> = 4.01&nbsp;%.</p>');
    expect(html).toContain("Composed by MATERIA from its own checks of this fit, not by a model.");
  });
});

describe("report helpers", () => {
  it("shows R percentages and dimensionless goodness of fit", () => {
    const rows = statisticsRows({
      technique: "powder", title: "Scan", stats: [], data: [], phases: [], parameters: [],
      result: {
        status: "converged", parameters: {}, esd: {}, history: [],
        agreement: { rFactor: 0.09, rWeighted: 0.09351, rExpected: 0.08312, goodnessOfFit: 1.125 },
      },
    });
    // 100 × 0.09351 = 9.351, 100 × 0.08312 = 8.312. S = 9.351 / 8.312 = 1.125.
    expect(rows.filter((r) => ["Weighted R", "Expected R", "Goodness of fit S"].includes(r.label))).toEqual([
      { label: "Weighted R", value: "9.351 %" },
      { label: "Expected R", value: "8.312 %" },
      { label: "Goodness of fit S", value: "1.125" },
    ]);
  });

  it("formats parameter values by kind, with esds when present", () => {
    const p = (kind: RefinementParameter["kind"], value: number, esd?: number): RefinementParameter =>
      ({ id: "x", label: "x", kind, value, initialValue: value, fixed: false, ...(esd !== undefined ? { esd } : {}) });
    expect(formatParameterValue(p("cellLength", 5.43217, 0.00031))).toBe("5.4322(3)");
    expect(formatParameterValue(p("cellLength", 5.43217))).toBe("5.43217");
    expect(formatParameterValue(p("scale", 0.0123456))).toBe("0.012346");
    expect(formatParameterValue(p("scale", 1234567))).toBe("1.2346e+6");
    expect(formatParameterValue(p("momentMode", -0.0004))).toBe("0.000");
  });

  it("prints a broadening or displacement row's unit as the fit computes with it, with no conversion", () => {
    // Rows as structureRefinement.ts and corrections.ts emit them. The values go to the model as they are:
    // S_HKL into σ²(1/d²) in Å⁻⁴, Y⊥ and Y∥ into Y·tanθ/100 degrees, s into Δ2θ = s·cosθ degrees.
    const row = (id: string, label: string, kind: RefinementParameter["kind"], value: number): RefinementParameter =>
      ({ id, label, kind, value, initialValue: value, fixed: false });
    const rows = [
      row("stephens_0", "strain S400", "stephensStrain", 2.5e-7),
      row("mustrainPerp", "mustrain Y⊥", "mustrainPerp", 12.3),
      row("mustrainPar", "mustrain Y∥", "mustrainPar", 23.4),
      row("sampleDispl", "sample displ. (°·cosθ)", "sampleDisplacement", 0.0456),
      row("mustrainIso", "mustrain (×10⁻⁶)", "mustrainIso", 1234),
    ];
    const input: ReportInput = { ...powderInput(), parameters: [...powderInput().parameters, ...rows] };
    const md = reportMarkdown(input);
    for (const line of [
      "| strain S400 | 2.5000e-7 | Å⁻⁴ | refined |",
      "| mustrain Y⊥ | 12.300 | centidegrees 2θ | refined |",
      "| mustrain Y∥ | 23.400 | centidegrees 2θ | refined |",
      "| sample displ. (°·cosθ) | 0.045600 | ° 2θ | refined |",
      "| mustrain (×10⁻⁶) | 1234.0 | ×10⁻⁶ | refined |",
    ]) expect(md, line).toContain(line);
    const shown = text(reportHtml(input));
    for (const cells of ["strain S4002.5000e-7Å⁻⁴", "mustrain Y⊥12.300centidegrees 2θ", "mustrain Y∥23.400centidegrees 2θ", "sample displ. (°·cosθ)0.045600° 2θ"]) expect(shown, cells).toContain(cells);
    // The sibling rows, which had no unit: each is the unit placePeaks computes with (the widths divided by 100 to reach degrees).
    const siblings = [
      row("profU", "prof U", "profileU", 149.72), row("profV", "prof V", "profileV", -149.72), row("profW", "prof W", "profileW", 149.72),
      row("profX", "size (Lorentzian X)", "profileX", 2.9), row("profY", "mustrain (Lorentzian Y)", "profileY", 17.05),
      row("sizePerp", "size X⊥", "anisoSizePerp", 1.1), row("sizePar", "size X∥", "anisoSizePar", 2.2),
      row("sampleTransp", "transparency (°·sin2θ)", "sampleTransparency", 0.0031),
    ];
    expect(siblings.map((p) => parameterUnit(p, siblings))).toEqual([
      "centidegrees²", "centidegrees²", "centidegrees²", "centidegrees 2θ", "centidegrees 2θ", "centidegrees 2θ", "centidegrees 2θ", "° 2θ",
    ]);
    const mdSiblings = reportMarkdown({ ...powderInput(), parameters: [...powderInput().parameters, ...siblings] });
    for (const line of ["| prof U | 149.72 | centidegrees² | refined |", "| mustrain (Lorentzian Y) | 17.050 | centidegrees 2θ | refined |", "| size X⊥ | 1.1000 | centidegrees 2θ | refined |", "| transparency (°·sin2θ) | 0.0031000 | ° 2θ | refined |"]) expect(mdSiblings, line).toContain(line);
    // Rows with no single unit stay blank: a scale, a background term, an occupancy, the asymmetry, μR.
    for (const kind of ["scale", "background", "occupancy", "asymSL", "asymHL", "absorption", "peakWidth"] as const) expect(parameterUnit(row("x", "x", kind, 1), siblings), kind).toBe("");
    // None of the four is a microstrain in 10⁻⁶ or a height in µm.
    for (const wrong of ["| strain S400 | 2.5000e-7 | ×10⁻⁶", "| mustrain Y⊥ | 12.300 | ×10⁻⁶", "| mustrain Y∥ | 23.400 | ×10⁻⁶", "| µm |"]) expect(md, wrong).not.toContain(wrong);
  });

  it("on time of flight the zero is in µs and each calibration term has its own unit", () => {
    // T = zero + difC·d + difA·d² + difB/d, T in µs and d in Å (core/diffraction/instrument.ts).
    const row = (id: string, label: string, kind: RefinementParameter["kind"], value: number, fixed: boolean): RefinementParameter =>
      ({ id, label, kind, value, initialValue: value, fixed });
    const zero = row("zero", "zero shift", "zeroShift", -3.21, false);
    const tof = [row("tof_difC", "TOF difC", "tofCalibration", 5262.31, true), row("tof_difA", "TOF difA", "tofCalibration", -1.23, true), row("tof_difB", "TOF difB", "tofCalibration", 0.45, true), zero];
    expect(tof.map((p) => parameterUnit(p, tof))).toEqual(["µs/Å", "µs/Å²", "µs·Å", "µs"]);
    // Constant wavelength: no calibration rows, the zero in degrees of 2θ, as before.
    expect(parameterUnit(zero, [zero])).toBe("° 2θ");
    // A calibration row that is none of the three gets no unit, never a wrong one; the id is matched whole.
    for (const id of ["tof_other", "x_tof_difC", "tof_difCx", "difC"]) expect(parameterUnit(row(id, "TOF other", "tofCalibration", 1, true), tof), id).toBe("");
    // Every other kind keeps its unit by kind.
    expect(parameterUnit(row("a", "a", "cellLength", 5, false), tof)).toBe("Å");
    expect(parameterUnit(row("scale", "scale", "scale", 1, false), tof)).toBe("");

    const input: ReportInput = { ...powderInput(), parameters: [...powderInput().parameters, ...tof] };
    const md = reportMarkdown(input);
    for (const line of ["| zero shift | −3.2100 | µs |", "| zero shift | −3.2100 | µs | refined |", "| TOF difC | 5262.310 | µs/Å | fixed |", "| TOF difA | −1.230 | µs/Å² | fixed |", "| TOF difB | 0.450 | µs·Å | fixed |"]) expect(md, line).toContain(line);
    expect(md).not.toContain("| zero shift | −3.2100 | ° 2θ");
    const shown = text(reportHtml(input));
    for (const cells of ["zero shift−3.2100µs", "TOF difC5262.310µs/Åfixed", "TOF difA−1.230µs/Å²fixed", "TOF difB0.450µs·Åfixed"]) expect(shown, cells).toContain(cells);
    const cw: ReportInput = { ...powderInput(), parameters: [...powderInput().parameters, { ...zero, value: 0.0123, initialValue: 0.0123 }] };
    expect(reportMarkdown(cw)).toContain("| zero shift | 0.0123 | ° 2θ | refined |");
  });

  it("the frozen layout prints the same units (the freeze lifted for unit labels only, 2026-11-28)", () => {
    // reportMarkdownFrozen.ts keeps its own copy of the unit table; this holds it to report.ts's for every row #213 corrected.
    const row = (id: string, label: string, kind: RefinementParameter["kind"], value: number, fixed = false): RefinementParameter =>
      ({ id, label, kind, value, initialValue: value, fixed });
    const cwRows = [
      row("stephens_0", "strain S400", "stephensStrain", 2.5e-7),
      row("mustrainPerp", "mustrain Y⊥", "mustrainPerp", 12.3), row("mustrainPar", "mustrain Y∥", "mustrainPar", 23.4),
      row("sampleDispl", "sample displ. (°·cosθ)", "sampleDisplacement", 0.0456), row("sampleTransp", "transparency (°·sin2θ)", "sampleTransparency", 0.0031),
      row("zero", "zero shift", "zeroShift", 0.0123),
      row("profU", "prof U", "profileU", 149.72), row("profV", "prof V", "profileV", -149.72), row("profW", "prof W", "profileW", 149.72),
      row("profX", "size (Lorentzian X)", "profileX", 2.9), row("profY", "mustrain (Lorentzian Y)", "profileY", 17.05),
      row("sizePerp", "size X⊥", "anisoSizePerp", 1.1), row("sizePar", "size X∥", "anisoSizePar", 2.2),
    ];
    const tofRows = [
      row("tof_difC", "TOF difC", "tofCalibration", 5262.31, true), row("tof_difA", "TOF difA", "tofCalibration", -1.23, true), row("tof_difB", "TOF difB", "tofCalibration", 0.45, true),
      row("zero", "zero shift", "zeroShift", -3.21), row("mustrainIso", "mustrain (×10⁻⁶)", "mustrainIso", 1234), row("stephens_0", "strain S400", "stephensStrain", 2.5e-7),
    ];
    const cw = frozenReportMarkdown({ ...powderInput(), parameters: [...powderInput().parameters, ...cwRows] });
    for (const line of [
      "| strain S400 | 2.5000e-7 | Å⁻⁴ | refined |",
      "| mustrain Y⊥ | 12.300 | centidegrees 2θ | refined |", "| mustrain Y∥ | 23.400 | centidegrees 2θ | refined |",
      "| sample displ. (°·cosθ) | 0.045600 | ° 2θ | refined |", "| transparency (°·sin2θ) | 0.0031000 | ° 2θ | refined |",
      "| zero shift | 0.0123 | ° 2θ | refined |",
      "| prof U | 149.72 | centidegrees² | refined |", "| prof V | -149.72 | centidegrees² | refined |", "| prof W | 149.72 | centidegrees² | refined |",
      "| size (Lorentzian X) | 2.9000 | centidegrees 2θ | refined |", "| mustrain (Lorentzian Y) | 17.050 | centidegrees 2θ | refined |",
      "| size X⊥ | 1.1000 | centidegrees 2θ | refined |", "| size X∥ | 2.2000 | centidegrees 2θ | refined |",
    ]) expect(cw, line).toContain(line);
    const tof = frozenReportMarkdown({ ...powderInput(), parameters: [...powderInput().parameters, ...tofRows] });
    for (const line of [
      "| TOF difC | 5262.310 | µs/Å | fixed |", "| TOF difA | -1.230 | µs/Å² | fixed |", "| TOF difB | 0.450 | µs·Å | fixed |",
      "| zero shift | -3.2100 | µs | refined |", "| mustrain (×10⁻⁶) | 1234.0 | ×10⁻⁶ | refined |", "| strain S400 | 2.5000e-7 | Å⁻⁴ | refined |",
    ]) expect(tof, line).toContain(line);
    // (This layout writes a minus as "-", as it did.) The labels it had are gone from both tables.
    for (const md of [cw, tof]) for (const old of ["| µm |", "| µs | fixed |", "| strain S400 | 2.5000e-7 | ×10⁻⁶", "| mustrain Y⊥ | 12.300 | ×10⁻⁶", "| zero shift | -3.2100 | ° 2θ"]) expect(md, old).not.toContain(old);
    // Unit for unit, the frozen layout's table rows are the current layout's.
    for (const rows of [cwRows, tofRows]) {
      const input: ReportInput = { ...powderInput(), parameters: [...powderInput().parameters, ...rows] };
      const frozen = frozenReportMarkdown(input);
      for (const p of rows) {
        const cellsOf = (md: string): string[] => md.split("\n").filter((l) => l.startsWith(`| ${p.label} | `)).map((l) => l.split(" | ")[2]!.replace(/ \|$/, ""));
        expect(cellsOf(frozen).length, p.label).toBeGreaterThan(0);
        expect(new Set(cellsOf(frozen)), p.label).toEqual(new Set([parameterUnit(p, input.parameters)]));
        expect(new Set(cellsOf(reportMarkdown(input))), p.label).toEqual(new Set([parameterUnit(p, input.parameters)]));
      }
    }
    // Not part of the approval: a distortion-mode amplitude still reads "shift (frac.)" in both layouts.
    const mode: ReportInput = { ...powderInput(), parameters: [...powderInput().parameters, row("mode_1", "mode 1 @ Γ (Mn1)", "positionShift", 0.0321)] };
    expect(frozenReportMarkdown(mode)).toContain("| mode 1 @ Γ (Mn1) | 0.03210 | shift (frac.) | refined |");
  });

  it("picks nice axis ticks", () => {
    expect(niceTicks(0, 100, 5).ticks).toEqual([0, 20, 40, 60, 80, 100]);
    expect(niceTicks(1.2, 4.9, 7).step).toBe(0.5);
    expect(niceTicks(3, 3).ticks).toEqual([3]);
  });

  it("thins a huge pattern to a bounded SVG", () => {
    const n = 60000;
    const x = Array.from({ length: n }, (_, i) => i);
    const y = x.map((v) => Math.sin(v / 500));
    const svg = patternFigureSvg({ x, yObs: y, yCalc: y, diff: y.map(() => 0) }, { xLabel: "x" });
    expect(svg.length).toBeLessThan(400_000);
    expect(svg).toContain('class="obsline"');
  });
});

describe("report file name", () => {
  it("reduces the structure name to a safe token, falling back to the id", () => {
    const base = exampleStructure();
    expect(reportFileName({ ...base, name: "(Co,Ni)Ti₂O₄" })).toBe("Co_Ni_Ti2O4_report.html");
    expect(reportFileName({ ...base, name: "Mn₃Ga" })).toBe("Mn3Ga_report.html");
    expect(reportFileName({ ...base, id: "s1", name: "☃" })).toBe("s1_report.html");
  });
});

describe("magnetic report section (reportInputs)", () => {
  it("names a standard group from its operations", () => {
    const { structure, magnetic, cand } = cmcm();
    const g = groupOfOperations(structure, magnetic);
    const identity = cand.settingMatch!.identity;
    expect(g.numbers).toContain(`BNS ${identity.bnsNumber}`);
    expect(g.setting).toBe(cand.settingMatch!.transformation);
    expect(g.index).toBe(cand.index);
    expect(g.symbol.replace(/[\s′']/g, "")).toBe(identity.bnsSymbol.replace(/[\s'′]/g, ""));
  });

  it("prefers the applied model, reports joint refinement from the esds, else the explored candidate", () => {
    const { structure, k, params, magnetic } = cmcm();
    const withEsd = params.map((p) => ({ ...p, esd: 0.05 }));
    const result = { esd: Object.fromEntries(params.map((p) => [p.id, 0.05])) } as unknown as RefinementResult;
    const joint = magneticReportSection({ structure, applied: magnetic, params: withEsd, result, explored: null, against: "the powder pattern" });
    expect(joint.section?.status).toMatch(/^Refined jointly/);
    expect(joint.section?.group.index).toBe(6);
    expect(joint.summary).toContain("|m| = 2.50 µB");
    const carried = magneticReportSection({ structure, applied: magnetic, params, result: null, explored: null, against: "the powder pattern" });
    expect(carried.section?.status).toMatch(/^Included in the model/);
    const explored = { magnetic, params, bindings: [], k, group: { symbol: "Cm′cm′ (explored)" }, agreement: 0.074, agreementLabel: "wR" };
    expect(magneticReportSection({ structure, applied: null, params, result: null, explored, against: "the powder pattern" }).section?.status).toContain("wR = 7.4 %");
    expect(magneticReportSection({ structure, applied: null, params, result: null, explored: null, against: "x" }).section).toBeNull();
  });

  it("words the provenance by the free set: jointly only with nuclear rows free, else the moments with the nuclear model held", () => {
    const { structure, params, magnetic } = cmcm();
    const scale: RefinementParameter = { id: "scale", label: "scale", kind: "scale", value: 1, initialValue: 1, fixed: true };
    const momentEsds = Object.fromEntries(params.map((p) => [p.id, 0.05]));
    const result = (esd: Record<string, number>): RefinementResult => ({ status: "converged", parameters: {}, esd, agreement: {}, history: [{}], diagnostics: { svdZeroCount: 0, highCorrelations: [] } }) as unknown as RefinementResult;
    const base = { structure, applied: magnetic, params: [scale, ...params], explored: null, against: "the powder pattern" } as const;
    // The moments alone (the magnetic page's Refine moments, the local magnetic demo's last step): every nuclear row held.
    const held = magneticReportSection({ ...base, result: result(momentEsds) });
    expect(held.section?.provenance).toBe("Moments refined against the powder pattern with the nuclear model held; the moment esds come from that fit.");
    expect(held.sentence).toMatch(/, moments refined with the nuclear model held\.$/);
    // Where that fit's esds carry the held scale's and background's uncertainty (the engine's esdIncludes), the sentence says so.
    const withRows = { ...result(momentEsds), diagnostics: { svdZeroCount: 0, highCorrelations: [], esdIncludes: ["scale", "bkg0"] } } as unknown as RefinementResult;
    expect(magneticReportSection({ ...base, result: withRows }).section?.provenance).toBe("Moments refined against the powder pattern with the nuclear model held; the moment esds come from that fit and include the uncertainty of the scale and the background.");
    // The moments and nuclear rows together.
    const joint = magneticReportSection({ ...base, result: result({ ...momentEsds, scale: 0.01 }) });
    expect(joint.section?.provenance).toBe("Refined jointly with the atomic structure against the powder pattern; the moment esds come from that fit.");
    expect(joint.sentence).toMatch(/, refined jointly with the atomic structure\.$/);
    // Moments held by the last refinement, or never refined.
    expect(magneticReportSection({ ...base, result: result({ scale: 0.01 }) }).section?.provenance).toBe("Included in the model and in the calculated pattern; the last refinement held the moments, which are as loaded or as set on the magnetic page.");
    expect(magneticReportSection({ ...base, result: null }).sentence).toMatch(/, included in the model \(not refined in this session\)\.$/);
    // The frozen layout's words stay as they were (the Agent's number audit and the evals read them).
    expect(held.section?.status).toBe("Refined jointly with the atomic structure against the powder pattern; the moment esds come from that fit.");
    expect(held.summary).toMatch(/, refined jointly with the atomic structure\.$/);
    const input: ReportInput = { ...powderInput(), phases: [{ structure, params: [], bindings: [] }], magnetic: held.section };
    expect(text(reportHtml(input))).toContain("Moments refined against the powder pattern with the nuclear model held");
    expect(reportMarkdown(input)).toContain("Moments refined against the powder pattern with the nuclear model held");
    expect(frozenReportMarkdown(input)).toContain("*Refined jointly with the atomic structure against the powder pattern; the moment esds come from that fit.*");
    expect(frozenReportMarkdown(input)).not.toContain("nuclear model held");
  });

  it("the Result paragraph says the moments were refined with the nuclear model held, the frozen summary keeps its words (a PDF's spin model)", () => {
    const { structure, params, magnetic } = cmcm();
    const scaleRow: RefinementParameter = { id: "pdfScale", label: "PDF scale", kind: "pdfScale", value: 1, initialValue: 1, fixed: true };
    const result = { status: "converged", parameters: {}, esd: Object.fromEntries(params.map((p) => [p.id, 0.05])), agreement: { rWeighted: 0.1 }, history: [{}], diagnostics: { svdZeroCount: 0, highCorrelations: [] } } as unknown as RefinementResult;
    const pattern = { id: "g", name: "g.gr", scatteringType: "neutron" as const, points: Array.from({ length: 30 }, (_, i) => ({ r: 1 + 0.1 * i, gObs: Math.sin(i) })) };
    const input = pdfReportInput({ phases: [structure], params: [scaleRow, ...params], bindings: [], result, pattern, rw: 0.1, fitRange: { min: 1, max: 3.9 }, curves: { x: [], yObs: [], yCalc: [], diff: [] }, positionMode: "atomic", spinModel: magnetic, explored: null, findings: null, current: true });
    expect(input.assessment?.result).toContain("moments refined with the nuclear model held.");
    expect(input.assessment?.result).not.toContain("jointly");
    expect(input.summary).toContain("refined jointly with the atomic structure");
  });

  it("states the powder's limits on the moment direction by the crystal system", () => {
    const hexagonal = exampleStructure();
    expect(powderMomentLimits(hexagonal)).toEqual([expect.stringMatching(/cannot fix the absolute moment direction/), expect.stringMatching(/angle to the unique axis/)]);
    expect(powderMomentLimits({ ...hexagonal, spaceGroup: { ...hexagonal.spaceGroup, number: 225 } })[1]).toMatch(/only the size of each moment, \|m\|/);
    expect(powderMomentLimits({ ...hexagonal, spaceGroup: { ...hexagonal.spaceGroup, number: 63 } })).toHaveLength(1);
  });
});

describe("PDF report (reportInputs)", () => {
  it("shows boxcar Rw percentages in Markdown", () => {
    const md = reportMarkdown({
      technique: "pdf", title: "Scan", stats: [], data: [], phases: [], parameters: [],
      boxcar: {
        width: 3, free: ["a", "b"], columns: ["a (Å)", "b (Å)"], decimals: 3,
        rows: [
          { r: [1.25, 4.25], rw: 0.1234, values: [4.123, 5.234] },
          { r: [4.25, 7.25], rw: 0.0567, values: [4.321, 5.432] },
        ],
      },
    });
    // Only Rw changes units. 100 × 0.1234 = 12.34 and 100 × 0.0567 = 5.67.
    const table = md.split("\n\n").find((part) => part.includes("Rw (%)"))!;
    const [header, , ...rows] = table.split("\n");
    expect([header, ...rows]).toEqual([
      "| r (Å) | Rw (%) | a (Å) | b (Å) |",
      "| 1.25–4.25 | 12.34 | 4.123 | 5.234 |",
      "| 4.25–7.25 | 5.67 | 4.321 | 5.432 |",
    ]);
  });

  it("carries the mPDF page's candidate, labelled as under exploration, its indices and its boxcar scan", () => {
    const input = pdfCandidateInput();
    expect(input.magnetic?.status).toContain("Candidate under exploration");
    expect(input.summary).toContain("not part of the refinement");
    expect(input.indices?.map((i) => i.symbol)).toEqual(["R_w", "r", "points", "free parameters"]);
    const html = reportHtml(input);
    expect(html).toContain('<h3 id="local">Local versus average: boxcar scan</h3>');
    expect(text(html)).toContain("Rw = 8.10 %");
    const nuclearOnly = pdfReportInput({ phases: [cmcm().structure], params: [], bindings: [], result: null, pattern: { id: "g", name: "g", scatteringType: "xray", points: [{ r: 1, gObs: 0 }] }, rw: 0.08, fitRange: { min: 1, max: 2 }, curves: { x: [], yObs: [], yCalc: [], diff: [] }, positionMode: "atomic", spinModel: null, explored: null });
    expect(nuclearOnly.magnetic).toBeNull();
    expect(nuclearOnly.summary).toContain("No magnetic (mPDF) component is included.");
  });
});

describe("the cross-check names the technique's own programs", () => {
  const converged = { status: "converged", parameters: {}, esd: {}, agreement: { rWeighted: 0.0812 }, history: [{}, {}], diagnostics: { svdZeroCount: 0, highCorrelations: [] } } as unknown as RefinementResult;
  const scaleRow: RefinementParameter = { id: "pdfScale", label: "PDF scale", kind: "pdfScale", value: 0.09, initialValue: 0.09, fixed: false };
  const pattern = { id: "g", name: "g.gr", scatteringType: "xray" as const, points: Array.from({ length: 30 }, (_, i) => ({ r: 1 + 0.1 * i, gObs: Math.sin(i) })) };
  /** A refined nuclear PDF, as the PDF page assembles it (its assessment read, its fit current). */
  const nuclearPdf = (): ReportInput => ({
    ...pdfReportInput({ phases: [exampleStructure()], params: [scaleRow], bindings: [], result: converged, pattern, rw: 0.0812, fitRange: { min: 1, max: 3.9 }, curves: { x: [], yObs: [], yCalc: [], diff: [] }, positionMode: "atomic", spinModel: null, explored: null, findings: null, current: true }),
    date: DATE,
  });

  it("a PDF report names PDFgui / diffpy-CMI (PDFfit2), never GSAS-II or FullProf: Result, caveats and footer", () => {
    const input = nuclearPdf();
    expect(input.assessment?.result).toContain("The cross-check in PDFgui / diffpy-CMI (PDFfit2) is still to do.");
    expect(input.assessment?.caveats.at(-1)).toEqual({
      tone: "info", label: "Cross-check",
      text: "reproduce the fit in PDFgui / diffpy-CMI (PDFfit2): the Export menu writes a PDFgui / diffpy-CMI bundle with the structure, the data and a PDFfit2 script that refines the same parameters",
    });
    const footer = "MATERIA is in public beta: reproduce a result you publish in PDFgui / diffpy-CMI (PDFfit2); the Export menu writes a PDFgui / diffpy-CMI bundle with the structure, the data and a PDFfit2 script.";
    for (const doc of [text(reportHtml(input)), reportMarkdown(input)]) {
      expect(doc).not.toMatch(/GSAS|FullProf/);
      expect(doc).toContain(footer);
      expect(doc).not.toContain("diffpy.mpdf");
    }
  });

  it("a magnetic PDF adds diffpy.mpdf for its magnetic term, which the bundle does not carry", () => {
    const input = pdfCandidateInput();
    const md = reportMarkdown(input);
    expect(md).not.toMatch(/GSAS|FullProf/);
    expect(md).toContain("reproduce a result you publish in PDFgui / diffpy-CMI (PDFfit2), and its magnetic term in diffpy.mpdf; the Export menu writes a PDFgui / diffpy-CMI bundle");
    const result = pdfResultParagraph({ subject: "Mn₃Ga (Cmcm)", against: "neutron G(r)", free: 3, rw: 0.08, result: converged, parameters: [scaleRow], assessment: null, magnetic: "Magnetic PDF (mPDF) spin model: …" }, false);
    expect(result).toContain("The cross-check in PDFgui / diffpy-CMI (PDFfit2), with the magnetic term in diffpy.mpdf, is still to do.");
    // Nothing to cross-check before a refinement, or after one that diverged.
    expect(pdfResultParagraph({ subject: "s", against: "a", free: 1, rw: 0.3, result: null, parameters: [], assessment: null }, false)).not.toContain("cross-check");
  });

  it("a Rietveld report names GSAS-II and FullProf; a single crystal SHELXL, JANA2020 or FullProf", () => {
    const powder = text(reportHtml(powderInput()));
    expect(powder).toContain("reproduce a result you publish in GSAS-II or FullProf; the Export menu writes a GSAS-II and a FullProf bundle.");
    expect(powder).not.toMatch(/PDFgui|diffpy|SHELXL/);
    const sc = text(reportHtml(singleCrystalInput()));
    expect(sc).toContain("reproduce a result you publish in SHELXL, JANA2020 or FullProf; the Export menu writes the CIF and the reflections as a FullProf .int.");
    expect(sc).not.toMatch(/GSAS|PDFgui|diffpy/);
    const verdict: ValidationVerdict = { headline: "", tone: "ok", checks: [] };
    expect(singleCrystalCaveats({ subject: "s", against: "a", free: 1, agreement: "{{R_1}} = 1 %", result: null, parameters: [], verdict }).at(-1)).toEqual({
      tone: "info", label: "Cross-check", text: "reproduce the refinement in SHELXL, JANA2020 or FullProf: the Export menu writes the CIF and the reflections as a FullProf .int",
    });
  });
});

describe("single-crystal report geometry", () => {
  it("gives U_eq by the full formula in a monoclinic cell (B_eq on a powder), a molecule's bonds, rings and hydrogen bonds", () => {
    const input = singleCrystalInput();
    const md = reportMarkdown(input);
    const adp = input.phases[0]!.structure.sites[0]!.adp;
    const uEq = adp.kind === "anisotropic" ? uEquivalent(adp.uAniso, input.phases[0]!.structure.cell) : NaN;
    expect(md).toContain("U_eq (Å²)");
    expect(md).toContain(uEq.toFixed(5));
    expect(reportHtml(input)).toContain("<i>U</i><sub>eq</sub> (Å²)");
    expect(reportMarkdown({ ...input, technique: "powder" })).toContain((8 * Math.PI * Math.PI * uEq).toFixed(3));
    // The covalent bonds in place of the cation shells, an image by its code; the rings and hydrogen bonds.
    expect(md).toContain("| C1–C2 | 1.381(2) |");
    expect(md).toContain("| S1–S2 [2_554] | 2.0222(5) |");
    expect(md).toContain("**Ring centroids.** Cg1: C1–C6. Fe1···Cg1 1.65.");
    expect(md).toContain("**Hydrogen bonds.** N1–H1···O2 0.88 1.95 2.81 165°.");
    const html = reportHtml(input);
    expect(text(html)).toContain("S1–S2 [2_554]2.0222(5)");
    expect(html).toContain("riding");
    expect(html).not.toContain("shell out to 3.2 Å");
  });

  it("explains a code past ±4 cells only where one is shown, and writes it everywhere as the tools do", () => {
    const input = singleCrystalInput();
    const phase = input.phases[0]!;
    const words = "[k+(a,b,c)] marks an image moved by more than four cells along an axis: operation k, then the lattice translation (a, b, c), with no 5 added.";
    expect(reportMarkdown(input)).not.toContain("[k+(a,b,c)]");
    expect(text(reportHtml(input))).not.toContain("[k+(a,b,c)]");
    // A negative translation keeps the code's own minus sign, which parseImageCode reads: the typeset one (−) is for numbers.
    for (const far of ["1+(6,0,0)", "1+(-6,-7,0)", "12+(0,5,-11)"]) {
      expect(parseImageCode(far)).not.toBeNull();
      for (const change of [
        { bonds: [{ from: "S1", to: "S2", length: "2.0222(5)", image: far }] },
        { rings: { rings: ["Cg1: C1–C6"], contacts: [`Fe1···Cg1 [${far}] 1.65`] } },
        { hydrogenBonds: [`N1–H1···O2 [${far}] 0.88 1.95 2.81 165°`] },
      ]) {
        const changed = { ...input, phases: [{ ...phase, ...change }] };
        const at = `${far} in ${Object.keys(change)[0]}`;
        for (const shown of [reportMarkdown(changed), text(reportHtml(changed)), frozenReportMarkdown(changed)]) expect(shown, at).toContain(`[${far}]`);
        for (const shown of [reportMarkdown(changed), text(reportHtml(changed))]) expect(shown, at).toContain(words);
      }
      expect(minus(`bond to C2 [${far}], shift (-0.0123, -4, 5) and -6`)).toBe(`bond to C2 [${far}], shift (−0.0123, −4, 5) and −6`);
    }
    // Numbers in a table are set as before, a triple of them included.
    expect(minus("(-6,-7,0) -1.5(2)")).toBe("(−6,−7,0) −1.5(2)");
  });

  it("shows a single crystal's isotropic displacement parameters as U_iso, with their esds", () => {
    expect(reportMarkdown(sharedUInput())).toContain("| H11A…H15C shared U_iso (15 H) | 0.087(8) | Å² | refined |");
    expect(reportMarkdown({ ...sharedUInput(), technique: "powder" })).toContain("| H11A…H15C shared B (15 H) | 6.9(6) | Å² | refined |");
  });

  it("dates the report by its input and sets no label in capitals", () => {
    const html = reportHtml({ ...powderInput(), date: DATE });
    expect(html).toContain("2026-09-16");
    expect(html).not.toMatch(/text-transform: uppercase/);
  });
});
