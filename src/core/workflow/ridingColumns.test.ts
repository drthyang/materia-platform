/**
 * Task 036 (the owner's decision, 2026-12-22): the analytic Jacobian columns of
 * powder and PDF fits carry the riding hydrogens, as the single-crystal ones do.
 * A riding hydrogen's U_iso is uFactor·U_eq of its parent and its position
 * follows the atoms that place it (its parent, and its group's neighbours), so
 * a parent's B_iso or U mode moves its riders' B and a position shift of a
 * parent or a neighbour moves them. Each analytic column is checked against the
 * central difference of fresh problems. Invented data on the 1b fragment.
 */
import { describe, expect, it } from "vitest";
import type { PdfPattern, PowderPattern } from "@/core/diffraction/types";
import type { RefinementParameter } from "@/core/refinement/types";
import type { StructureModel } from "@/core/crystal/types";
import { toAnisotropic } from "@/core/crystal/adp";
import type { RefinementProblem } from "@/core/refinement/engine";
import { ridingRules } from "@/core/crystal/riding";
import { buildPowderSpec } from "@/app/powderSpec";
import { buildPowderProblem } from "@/core/workflow/powder";
import { buildPdfProblem } from "@/core/workflow/pdf";
import { build_pdf_model } from "@/mcp/tools";
import { hydrogenFragment } from "@/testSupport/scPages";

const base = hydrogenFragment();
const { rules } = ridingRules(base);
const structure = { ...base, riding: rules };

/**
 * Every analytic column against central differences of fresh problems: the worst error by row id, relative
 * to the column's largest entry. A PDF pair term is summed over ±5σ (core/pdf/gradients.ts), so the curve
 * carries steps of order e^{−12.5} of a peak where a window's edge crosses a grid point, and a central
 * difference whose step moves an edge across a point carries that step divided by its own: FD noise, which
 * comes and goes with the step. Each point's error is the closest of three steps (h/100, h/10, h); a missing
 * term shows at every step. Before the fix the riding parents' columns were off by 1 to 46 %.
 */
function worst(build: () => RefinementProblem, free: readonly RefinementParameter[]): Map<string, number> {
  const problem = build();
  const analytic = problem.analyticColumns!(free, free.map((p) => p.value));
  const all = Object.fromEntries(problem.parameters.map((q) => [q.id, q.value]));
  const out = new Map<string, number>();
  free.forEach((p, j) => {
    const col = analytic[j];
    if (!col) return;
    const h = Math.max(1e-6, Math.abs(p.value) * 1e-5);
    const central = (step: number): Float64Array => {
      const yF = build().calculate({ ...all, [p.id]: p.value + step });
      const yB = build().calculate({ ...all, [p.id]: p.value - step });
      return Float64Array.from(yF, (y, i) => (y - yB[i]!) / (2 * step));
    };
    const fds = [h / 100, h / 10, h].map(central);
    const scale = Math.max(1e-300, ...Array.from(col, Math.abs));
    let err = 0;
    for (let i = 0; i < col.length; i++) err = Math.max(err, Math.min(...fds.map((fd) => Math.abs(col[i]! - fd[i]!))) / scale);
    out.set(p.id, err);
  });
  return out;
}

describe("task 036: the analytic columns of powder and PDF fits carry the riding hydrogens", () => {
  it("powder: a riding parent's B_iso column carries its hydrogens' B (uFactor·B), as a fresh problem's central difference", () => {
    expect(rules.map((r) => `${r.site}→${r.parent} ${r.geometry} ${r.uFactor}`)).toEqual(["H3'→Ga2 fixed 1.2", "H1A→C1 methyl 1.5", "H1B→C1 methyl 1.5", "H1C→C1 methyl 1.5", "H3A→C3 methylene 1.2", "H3B→C3 methylene 1.2"]);
    const grid = Array.from({ length: 900 }, (_, i) => 5 + i * 0.05);
    const pattern: PowderPattern = { id: "p", name: "p", xUnit: "twoTheta", radiation: { kind: "xray", wavelength: 0.71073, polarization: 0.5 }, points: grid.map((x) => ({ x, yObs: 10 })) };
    const spec = buildPowderSpec(structure, pattern, { kind: "constantWavelength", wavelength: 0.71073, u: 0.01, v: -0.002, w: 0.003 });
    // The scale that puts the strongest peak near 10⁴ counts over the background: the central difference then sees the peaks, not rounding.
    const probe = buildPowderProblem(structure, pattern, spec.params, spec.bindings, spec.profile);
    const at = Object.fromEntries(spec.params.map((p) => [p.id, p.value]));
    const flat = probe.calculate(Object.fromEntries(spec.params.map((p) => [p.id, p.kind === "scale" ? 0 : p.value])));
    const peaks = probe.calculate(at);
    const tallest = Math.max(...Array.from(peaks, (y, i) => y - flat[i]!));
    const params = spec.params.map((p) => ({ ...p, ...(p.kind === "scale" ? { value: (p.value * 1e4) / tallest } : {}), fixed: !(p.kind === "bIso" || p.kind === "occupancy") }));
    const free = params.filter((p) => !p.fixed);
    const errors = worst(() => buildPowderProblem(structure, pattern, params, spec.bindings, spec.profile), free);
    expect(errors.size).toBeGreaterThan(0);
    for (const [id, e] of errors) expect(e, id).toBeLessThan(1e-5);
    expect([...errors.keys()].some((id) => /C1/.test(id))).toBe(true);
  });

  const pdfPattern = { id: "g", name: "g", scatteringType: "neutron", qmax: 25, points: Array.from({ length: 300 }, (_, i) => ({ r: 0.8 + 0.02 * i, gObs: 0 })) } as unknown as PdfPattern;
  // The carbons that carry hydrogens anisotropic: their U modes move the hydrogens' U_iso through U_eq.
  const anisotropic = { ...base, sites: base.sites.map((site) => (site.label === "C1" || site.label === "C3" ? { ...site, adp: toAnisotropic(site.adp, base.cell) } : site)) };
  const cases: [string, StructureModel][] = [
    ["each hydrogen in its group (methyl, methylene, the hydride at its offset)", structure],
    ["the carbons anisotropic", { ...anisotropic, riding: ridingRules(anisotropic).rules }],
    ["the hydride refining its own position, the methyl sharing one refined U_iso", { ...base, riding: ridingRules(base, { refine: ["H3'"], sharedU: [["methyl"]] }).rules }],
  ];
  for (const [name, model] of cases) {
    it(`PDF, ${name}: every analytic B_iso, U-mode and position-shift column, as a fresh problem's central difference`, () => {
      const built = build_pdf_model({ structure: model, pattern: pdfPattern });
      const params = built.parameters.map((p) => ({ ...p, fixed: !(p.kind === "bIso" || p.kind === "positionShift" || p.kind === "uAniso") }));
      const free = params.filter((p) => !p.fixed);
      const errors = worst(() => buildPdfProblem(model, pdfPattern, params, built.bindings), free);
      expect(errors.size).toBeGreaterThan(0);
      for (const [id, e] of errors) expect(e, id).toBeLessThan(1e-5);
    });
  }
});
