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
import type { ParameterBinding, RefinementParameter } from "@/core/refinement/types";
import { USER_TIE_GROUP, resolveTies, tiedValues, tieReferences } from "@/core/refinement/constraints";
import { overlaySavedParameters, sessionFromPowderWorkspace } from "@/app/projectIo";
import { keptRows } from "@/app/powderSession";
import { pageView, pdfPage, withPositionMode, workspaceOf } from "@/app/pdfPage";
import type { StructureModel } from "@/core/crystal/types";
import { toAnisotropic } from "@/core/crystal/adp";
import type { RefinementProblem } from "@/core/refinement/engine";
import { ridingRules } from "@/core/crystal/riding";
import { buildPowderSpec } from "@/app/powderSpec";
import { buildPowderProblem } from "@/core/workflow/powder";
import { buildPdfProblem } from "@/core/workflow/pdf";
import { build_pdf_model, build_refinement } from "@/mcp/tools";
import { withoutRiderRows } from "@/app/reopenRidingRows";
import type { PdfWorkspace, PowderWorkspace, Workspace } from "@/core/project/types";
import { reopenedWorkspace, reopenOwnModeBasis } from "@/app/pdfModeBasis";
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

/** A powder pattern and its spec, the scale putting the tallest peak near 10⁴ counts: X-ray or neutron constant wavelength, or time of flight. */
function powderCase(model: StructureModel, kind: "xray" | "neutron" | "tof") {
  const pattern: PowderPattern = kind === "tof"
    ? { id: "p", name: "p", xUnit: "tof", radiation: { kind: "neutron-tof" }, points: Array.from({ length: 900 }, (_, i) => ({ x: 3000 + i * 12, yObs: 10 })) }
    : { id: "p", name: "p", xUnit: "twoTheta", radiation: kind === "xray" ? { kind: "xray", wavelength: 0.71073, polarization: 0.5 } : { kind: "neutron", wavelength: 1.2 }, points: Array.from({ length: 900 }, (_, i) => ({ x: 5 + i * 0.05, yObs: 10 })) };
  const instrument = kind === "tof" ? { kind: "tof" as const, difC: 5000 } : { kind: "constantWavelength" as const, wavelength: kind === "xray" ? 0.71073 : 1.2, u: 0.01, v: -0.002, w: 0.003 };
  const spec = buildPowderSpec(model, pattern, instrument);
  const probe = buildPowderProblem(model, pattern, spec.params, spec.bindings, spec.profile);
  const flat = probe.calculate(Object.fromEntries(spec.params.map((p) => [p.id, p.kind === "scale" ? 0 : p.value])));
  const peaks = probe.calculate(Object.fromEntries(spec.params.map((p) => [p.id, p.value])));
  const tallest = Math.max(...Array.from(peaks, (y, i) => y - flat[i]!));
  const params = spec.params.map((p) => (p.kind === "scale" ? { ...p, value: (p.value * 1e4) / tallest } : p));
  return { pattern, spec: { ...spec, params } };
}

const pdfPattern = { id: "g", name: "g", scatteringType: "neutron", qmax: 25, points: Array.from({ length: 300 }, (_, i) => ({ r: 0.8 + 0.02 * i, gObs: 0 })) } as unknown as PdfPattern;

describe("pull request 300, fix round 1", () => {
  // The methyl's hydrogens anisotropic, their U shared: before riding they are anisotropic, so they ride on C1 (applyRiding).
  const shared = ridingRules(base, { sharedU: [["methyl"]] }).rules;
  const anisoH = { ...base, riding: shared, sites: base.sites.map((s) => (/^H1/.test(s.label) ? { ...s, adp: toAnisotropic(s.adp, base.cell) } : s)) };
  const isoShared = { ...base, riding: shared };

  it("1: anisotropic hydrogens with a shared U ride: B_C1's column carries them (powder X-ray, neutron, TOF; PDF); a U-mode row on such a hydrogen goes to finite differences", () => {
    for (const kind of ["xray", "neutron", "tof"] as const) {
      const { pattern, spec } = powderCase(anisoH, kind);
      const params = spec.params.map((p) => ({ ...p, fixed: p.kind !== "bIso" }));
      const errors = worst(() => buildPowderProblem(anisoH, pattern, params, spec.bindings, spec.profile), params.filter((p) => !p.fixed));
      expect(errors.has("B_C1"), kind).toBe(true);
      for (const [id, e] of errors) expect(e, `${kind} ${id}`).toBeLessThan(1e-5);
    }
    const built = build_pdf_model({ structure: anisoH, pattern: pdfPattern });
    // An MCP caller's row on H1A's own U modes, which rides: no analytic column (its true derivative is 0).
    const h1a: RefinementParameter = { id: "U_H1A_0", label: "H1A U11", kind: "uAniso", value: 0.02, initialValue: 0.02, fixed: false };
    const params = [...built.parameters.map((p) => ({ ...p, fixed: !(p.kind === "bIso" || p.kind === "uAniso") })), h1a];
    const bindings = [...built.bindings, { parameterId: "U_H1A_0", kind: "uAniso" as const, targetId: anisoH.id, targetKey: "H1A", uBasis: [1, 0, 0, 0, 0, 0] as [number, number, number, number, number, number] }];
    const problem = buildPdfProblem(anisoH, pdfPattern, params, bindings);
    const free = params.filter((p) => !p.fixed);
    expect(problem.analyticColumns!(free, free.map((p) => p.value))[free.findIndex((p) => p.id === "U_H1A_0")]).toBeNull();
    const errors = worst(() => buildPdfProblem(anisoH, pdfPattern, params, bindings), free);
    expect(errors.has("B_C1")).toBe(true);
    for (const [id, e] of errors) expect(e, `PDF ${id}`).toBeLessThan(1e-5);
  });

  it("2: hydrogens sharing one refined U_iso have one row, bound to each; its column as a fresh problem's central difference", () => {
    const { pattern, spec } = powderCase(isoShared, "xray");
    const row = spec.params.filter((p) => p.id.startsWith("B_shared_"));
    expect(row.map((p) => p.label)).toEqual(["H1A…H1C shared B (3 H)"]);
    expect(spec.bindings.filter((b) => b.parameterId === row[0]!.id).map((b) => b.targetKey)).toEqual(["H1A", "H1B", "H1C"]);
    const params = spec.params.map((p) => ({ ...p, fixed: p.kind !== "bIso" }));
    const errors = worst(() => buildPowderProblem(isoShared, pattern, params, spec.bindings, spec.profile), params.filter((p) => !p.fixed));
    expect(errors.has(row[0]!.id)).toBe(true);
    for (const [id, e] of errors) expect(e, id).toBeLessThan(1e-5);
    // Set once, the three follow.
    expect(build_pdf_model({ structure: isoShared, pattern: pdfPattern }).parameters.filter((p) => p.id.startsWith("B_shared_"))).toHaveLength(1);
  });

  it("3: a riding hydrogen has no B, U or position row of its own on the powder and PDF pages, the Copilot and MCP; a free hydride keeps its position", () => {
    const free = { ...base, riding: ridingRules(base, { refine: ["H3'"] }).rules };
    for (const ids of [powderCase(free, "neutron").spec.params.map((p) => p.id), build_pdf_model({ structure: free, pattern: pdfPattern }).parameters.map((p) => p.id), build_refinement({ structure: free, pattern: powderCase(free, "neutron").pattern }).parameters.map((p) => p.id)]) {
      expect(ids.filter((id) => /^(B|U|pos)_H1|^(B|U|pos)_H3[AB]/.test(id))).toEqual([]);
      expect(ids.filter((id) => /^B_H3'/.test(id))).toEqual([]);
      expect(ids.filter((id) => /^pos_H3'_/.test(id)).length).toBeGreaterThan(0);
      expect(ids).toContain("B_C1");
    }
  });

  it("3: a saved powder or PDF project holding such rows opens without them, said once", () => {
    const old = buildPowderSpec(base, powderCase(base, "neutron").pattern, { kind: "constantWavelength", wavelength: 1.2 });
    const ws = { technique: "powder", refinement: { parameters: old.params, bindings: old.bindings } } as unknown as Workspace;
    const opened = withoutRiderRows([structure], ws);
    const ids = (opened.workspace as unknown as { refinement: { parameters: RefinementParameter[] } }).refinement.parameters.map((p) => p.id);
    expect(ids.filter((id) => /^(B|pos)_H/.test(id))).toEqual([]);
    expect(ids).toContain("B_C1");
    // The words since round 2 (item 4): "B, U or position".
    expect(opened.note).toMatch(/^\d+ rows on riding hydrogens' own B, U or position \(.*\) are not kept: a riding hydrogen's values follow its parent, as on the single-crystal page\./);
    // Without riding hydrogens nothing is said.
    expect(withoutRiderRows([base], ws).note).toBeNull();
  });

  it("4: the path: an MCP caller's structure carrying riding rules (MCP takes the structure object as given); build_refinement and build_pdf_model take it", () => {
    const { pattern } = powderCase(structure, "neutron");
    const r = build_refinement({ structure, pattern });
    expect(r.parameters.some((p) => p.id === "B_C1")).toBe(true);
    expect(r.parameters.some((p) => p.id === "B_H1A")).toBe(false);
    // The scale that puts the tallest peak near 10⁴ counts (the central difference then sees the peaks, not rounding).
    const probe = buildPowderProblem(structure, pattern, r.parameters, r.bindings, r.profile);
    const flat = probe.calculate(Object.fromEntries(r.parameters.map((p) => [p.id, p.kind === "scale" ? 0 : p.value])));
    const peaks = probe.calculate(Object.fromEntries(r.parameters.map((p) => [p.id, p.value])));
    const tallest = Math.max(...Array.from(peaks, (y, i) => y - flat[i]!));
    const params = r.parameters.map((p) => ({ ...p, ...(p.kind === "scale" ? { value: (p.value * 1e4) / tallest } : {}), fixed: p.kind !== "bIso" }));
    const errors = worst(() => buildPowderProblem(structure, pattern, params, r.bindings, r.profile), params.filter((p) => !p.fixed));
    for (const [id, e] of errors) expect(e, id).toBeLessThan(1e-5);
  });
});

describe("pull request 300, fix round 2", () => {
  const shared = ridingRules(base, { sharedU: [["methyl"]] }).rules;
  const isoShared = { ...base, riding: shared };
  const anisoOne = { ...base, riding: shared, sites: base.sites.map((s) => (s.label === "H1A" ? { ...s, adp: toAnisotropic(s.adp, base.cell) } : s)) };
  /** A powder workspace as an earlier version saved it: every site its own B row. */
  const oldWorkspace = (model: StructureModel, edit: (p: RefinementParameter) => RefinementParameter = (p) => p, extra: { lastResult?: unknown } = {}) => {
    const old = buildPowderSpec(base, powderCase(base, "neutron").pattern, { kind: "constantWavelength", wavelength: 1.2 });
    void model;
    return { technique: "powder", refinement: { parameters: old.params.map(edit), bindings: old.bindings, ...extra } } as unknown as Workspace;
  };
  const rowsOf = (ws: Workspace) => (ws as unknown as { refinement: { parameters: RefinementParameter[]; bindings: ParameterBinding[]; lastResult?: unknown } }).refinement;

  it("2: an old shared-U group's separate rows become its one row: equal values kept exactly; unequal, their mean, said, the fit cleared", () => {
    const equal = withoutRiderRows([isoShared], oldWorkspace(isoShared, (p) => (/^B_H1[ABC]$/.test(p.id) ? { ...p, value: 2.75 } : p)));
    const row = rowsOf(equal.workspace).parameters.find((p) => p.id === "B_shared_1")!;
    expect(row.value).toBe(2.75);
    expect(rowsOf(equal.workspace).parameters.some((p) => /^B_H1/.test(p.id))).toBe(false);
    expect(rowsOf(equal.workspace).bindings.filter((b) => b.parameterId === "B_shared_1").map((b) => b.targetKey)).toEqual(["H1A", "H1B", "H1C"]);
    const vals: Record<string, number> = { B_H1A: 2.5, B_H1B: 2.75, B_H1C: 3.0 };
    const unequal = withoutRiderRows([isoShared], oldWorkspace(isoShared, (p) => (vals[p.id] !== undefined ? { ...p, value: vals[p.id]!, esd: 0.1 } : p), { lastResult: { status: "converged" } }));
    expect(rowsOf(unequal.workspace).parameters.find((p) => p.id === "B_shared_1")!.value).toBeCloseTo(2.75, 12);
    expect(rowsOf(unequal.workspace).lastResult).toBeUndefined();
    expect(rowsOf(unequal.workspace).parameters.some((p) => p.esd !== undefined)).toBe(false);
    expect(unequal.note).toMatch(/are one shared row now, "H1A…H1C shared B \(3 H\)", at their mean 2\.75; the saved fit and its esds are cleared\./);
    // The PDF page's spec takes the saved value, not the structure's mean (6.47 before).
    const spec = build_pdf_model({ structure: isoShared, pattern: pdfPattern });
    expect(overlaySavedParameters(spec.parameters, rowsOf(equal.workspace).parameters).find((p) => p.id === "B_shared_1")!.value).toBe(2.75);
  });

  it("3: PDF Irreps make no position mode of riding hydrogens alone, and no binding on them", () => {
    const m = withPositionMode(pdfPage(structure, pdfPattern), "irreps");
    const v = pageView(m);
    const onRider = v.spec.bindings.filter((b) => b.kind === "positionShift" && /^H(1|3[AB])/.test(b.targetKey ?? ""));
    expect(onRider).toEqual([]);
    expect(v.spec.params.some((p) => p.id.startsWith("mode_"))).toBe(true);
    // Reopened, nothing to say: the rows are the spec's.
    const ws = { technique: "pdf", refinement: { parameters: m.params, bindings: v.spec.bindings } } as unknown as Workspace;
    expect(withoutRiderRows([structure], ws).note).toBeNull();
  });

  it("4: the note says what was removed: U rows too; a row bound to a parent and a rider loses only the rider", () => {
    const old = buildPowderSpec(base, powderCase(base, "neutron").pattern, { kind: "constantWavelength", wavelength: 1.2 });
    const bindings = [...old.bindings, { parameterId: "B_C1", kind: "bIso" as const, targetId: base.id, targetKey: "H1A" }];
    const ws = { technique: "powder", refinement: { parameters: old.params, bindings } } as unknown as Workspace;
    const opened = withoutRiderRows([structure], ws);
    expect(opened.note).toMatch(/rows on riding hydrogens' own B, U or position/);
    expect(opened.note).toContain(`${old.params.find((p) => p.id === "B_C1")!.label} no longer moves the riding hydrogen H1A, which follows its parent.`);
    expect(rowsOf(opened.workspace).bindings.filter((b) => b.parameterId === "B_C1").map((b) => b.targetKey)).toEqual(["C1"]);
  });

  it("6: an anisotropic member of a shared-U group rides on its parent, and the row's label says so", () => {
    const { spec } = powderCase(anisoOne, "neutron");
    expect(spec.params.find((p) => p.id === "B_shared_1")!.label).toBe("H1B…H1C shared B (2 H; H1A, anisotropic, rides on C1)");
  });
});

describe("pull request 300, re-checks of round 2", () => {
  const shared = ridingRules(base, { sharedU: [["methyl"]] }).rules;
  const rowsOf = (ws: Workspace) => (ws as unknown as { refinement: { parameters: RefinementParameter[]; bindings: ParameterBinding[] } }).refinement;
  it("3: two phases' shared rows are each the phase's own (p0_, p1_), with their own values", () => {
    const a = { ...base, id: "a", riding: shared };
    const b = { ...base, id: "b", riding: shared };
    const old = buildPowderSpec(base, powderCase(base, "neutron").pattern, { kind: "constantWavelength", wavelength: 1.2 });
    const phase = (i: number, id: string, v: number) => ({
      params: old.params.map((p) => ({ ...p, id: `p${i}_${p.id}`, ...(/^B_H1[ABC]$/.test(p.id) ? { value: v } : {}) })),
      bindings: old.bindings.filter((x) => x.targetId === base.id).map((x) => ({ ...x, parameterId: `p${i}_${x.parameterId}`, targetId: id })),
    });
    const [p0, p1] = [phase(0, "a", 2.75), phase(1, "b", 4.25)];
    const ws = { technique: "pdf", refinement: { parameters: [...p0.params, ...p1.params], bindings: [...p0.bindings, ...p1.bindings] } } as unknown as Workspace;
    const r = rowsOf(withoutRiderRows([a, b], ws).workspace);
    expect([r.parameters.find((p) => p.id === "p0_B_shared_1")!.value, r.parameters.find((p) => p.id === "p1_B_shared_1")!.value]).toEqual([2.75, 4.25]);
  });

  it("4: an Irreps project saved by this version reopens unchanged: the riders' modes are left out of the basis check", () => {
    const m = withPositionMode(pdfPage(structure, pdfPattern), "irreps");
    const v = pageView(m);
    const ws = { technique: "pdf", positionMode: "irreps", refinement: { parameters: m.params, bindings: v.spec.bindings } } as unknown as PdfWorkspace;
    expect(reopenOwnModeBasis([structure], ws).kind).toBe("unchanged");
  });
});


describe("pull request 300, the owner's D-42: a row tied to a row that goes is held, never rewritten; every project opens", () => {
  const rowsOf = (ws: Workspace) => (ws as unknown as { refinement: { parameters: RefinementParameter[]; bindings: ParameterBinding[] } }).refinement;
  /** A project main wrote (every site its own row), on powder or PDF, its rows edited. */
  const written = (technique: "powder" | "pdf", edit: Record<string, Partial<RefinementParameter>>) => {
    const old = technique === "powder"
      ? (({ params, bindings }) => ({ params, bindings }))(buildPowderSpec(base, powderCase(base, "neutron").pattern, { kind: "constantWavelength", wavelength: 1.2 }))
      : (({ parameters, bindings }) => ({ params: parameters, bindings }))(build_pdf_model({ structure: base, pattern: pdfPattern }));
    const params = old.params.map((p) => (edit[p.id] ? { ...p, ...edit[p.id], ...(edit[p.id]!.expression ? { fixed: true } : {}) } : p));
    return { technique, refinement: { parameters: params, bindings: old.bindings } } as unknown as Workspace;
  };
  /** The calculated curve of a set of rows, on the structure with its riding hydrogens. */
  const curve = (technique: "powder" | "pdf", ws: Workspace): Float64Array => {
    const r = rowsOf(ws);
    const values = Object.fromEntries(r.parameters.map((p) => [p.id, p.value]));
    if (technique === "powder") {
      const { pattern, spec } = powderCase(structure, "neutron");
      return buildPowderProblem(structure, pattern, r.parameters, r.bindings, spec.profile).calculate(values);
    }
    return buildPdfProblem(structure, pdfPattern, r.parameters, r.bindings).calculate(values);
  };
  const resolved = (ws: Workspace) => { const r = rowsOf(ws); return resolveTies(r.parameters, Object.fromEntries(r.parameters.map((p) => [p.id, p.value]))); };
  // [name, the rows' edits, the rows held]
  const cases: [string, Record<string, Partial<RefinementParameter>>, string[]][] = [
    ["C2 follows H3'", { "B_H3'": { value: 2.4 }, B_C2: { expression: `= "B_H3'"` } }, ["B_C2"]],
    ["Codex P1: N1, N2, C2 = H3A; C3 = C2 − 0.4", { B_H3A: { value: 2.4 }, B_C3: { value: 2, expression: "= B_C2-0.4" }, B_N1: { expression: "= B_H3A" }, B_N2: { expression: "= B_H3A" }, B_C2: { expression: "= B_H3A" } }, ["B_N1", "B_N2", "B_C2"]],
    ["Codex P2: C2 = H3A at 2.4000000000001; N1 = 10¹³·C2 − 2.4·10¹³", { B_H3A: { value: 2.4000000000001 }, B_C3: { value: 2 }, B_C2: { expression: "= B_H3A" }, B_N1: { expression: "= 10000000000000*B_C2-24000000000000.0" } }, ["B_C2"]],
    ["Claude P3: the parent's row is itself tied (C3 = N1)", { B_H3A: { value: 2.4 }, B_N1: { value: 2 }, B_C3: { expression: "= B_N1" }, B_C2: { expression: "= B_H3A" } }, ["B_C2"]],
    ["C2 = H3A, C3 = C2 − 0.4", { B_H3A: { value: 2.4 }, B_C3: { value: 2, expression: "= B_C2-0.4" }, B_C2: { expression: "= B_H3A" } }, ["B_C2"]],
    ["C3 = C2, C2 = H3A / 1.2", { B_H3A: { value: 2.4 }, B_C3: { expression: "= B_C2" }, B_C2: { expression: "= 0.8333333333333334*B_H3A" } }, ["B_C2"]],
    ["C2 = H3A − 1.0000000000001", { B_H3A: { value: 2.4 }, B_C3: { value: 2 }, B_C2: { expression: "= B_H3A-1.0000000000001" } }, ["B_C2"]],
    ["C2 = 10²¹·H3A + 2", { B_H3A: { value: 2.4 }, B_C3: { value: 2 }, B_C2: { expression: "= 1000000000000000000000*B_H3A+2" } }, ["B_C2"]],
    ["a tie on a dropped position row", { pos_C2_0: { expression: "= pos_H3A_0" } }, ["pos_C2_0"]],
  ];
  for (const technique of ["powder", "pdf"] as const) {
    for (const [name, edit, heldIds] of cases) {
      it(`${technique}, ${name}: held at the saved values, no tie written, the curve unchanged, the note true, a second reopen silent`, () => {
        const ws = written(technique, edit);
        for (const id of heldIds) expect(rowsOf(ws).parameters.some((p) => p.id === id), `${technique} makes ${id}`).toBe(true);
        const opened = reopenedWorkspace([structure], ws);
        const r = rowsOf(opened.workspace);
        const [before, after] = [resolved(ws), resolved(opened.workspace)];
        // Every row kept has the value it had, bit for bit.
        for (const p of r.parameters) expect(after[p.id], p.id).toBe(before[p.id]);
        // No tie is written: every tie kept is the saved one, and names a row that is there.
        const savedTie = new Map(rowsOf(ws).parameters.map((p) => [p.id, p.expression]));
        for (const p of r.parameters) if (p.expression) {
          expect(p.expression).toBe(savedTie.get(p.id));
          expect(tieReferences(p.expression).every((id) => r.parameters.some((q) => q.id === id)), p.expression).toBe(true);
        }
        // The held rows: untied, fixed, at their saved value; said with their old tie and that value.
        for (const id of heldIds) {
          const p = r.parameters.find((q) => q.id === id)!;
          expect([p.expression, p.fixed, p.value]).toEqual([undefined, true, before[id]]);
          expect(opened.note).toContain(`${p.label} was tied "${savedTie.get(id)}" to `);
          expect(opened.note).toContain(`; held at ${String(before[id])}, its saved value.`);
        }
        expect(r.parameters.filter((p) => !p.expression && savedTie.get(p.id)).map((p) => p.id).sort()).toEqual([...heldIds].sort());
        const [y0, y1] = [curve(technique, ws), curve(technique, opened.workspace)];
        expect(Array.from(y1)).toEqual(Array.from(y0));
        expect(reopenedWorkspace([structure], opened.workspace).note).toBeNull();
      });
    }
  }

  // A tie the page cannot work out (Claude's P3 at d4c30955: reopenRidingRows.ts:43 threw): left as it is, as main leaves it; the project opens.
  const broken: [string, Record<string, Partial<RefinementParameter>>, string[]][] = [
    ["a stale tie (N1 = B_GONE)", { B_N1: { expression: "= B_GONE" } }, ["B_N1"]],
    ["a loop (N1 = N2, N2 = N1)", { B_N1: { expression: "= B_N2" }, B_N2: { expression: "= B_N1" } }, ["B_N1", "B_N2"]],
    ["an unparsable tie (N1 = N2·N2)", { B_N1: { expression: "= B_N2*B_N2" } }, ["B_N1"]],
    ["a loop through a dropped row (C2 = H3A, H3A = C2)", { B_C2: { expression: "= B_H3A" }, B_H3A: { expression: "= B_C2" } }, ["B_C2"]],
  ];
  for (const technique of ["powder", "pdf"] as const) {
    for (const [name, edit, kept] of broken) {
      it(`${technique}, ${name}: the project opens; that tie is left as saved; the riding hydrogens' rows go`, () => {
        const ws = written(technique, edit);
        let opened: ReturnType<typeof reopenedWorkspace> | undefined;
        expect(() => { opened = reopenedWorkspace([structure], ws); }).not.toThrow();
        const r = rowsOf(opened!.workspace);
        for (const id of kept) expect(r.parameters.find((p) => p.id === id)!.expression, id).toBe(edit[id]!.expression);
        expect(r.parameters.some((p) => p.id === "B_H1A")).toBe(false);
        expect(reopenedWorkspace([structure], opened!.workspace).note).toBeNull();
      });
    }
  }

  it("a row tied to a merged shared-group row is held too, its note naming the row and the group; equal merged rows keep their esd", () => {
    const shared = { ...base, riding: ridingRules(base, { sharedU: [["methyl"]] }).rules };
    const old = buildPowderSpec(base, powderCase(base, "neutron").pattern, { kind: "constantWavelength", wavelength: 1.2 });
    const ws = { technique: "powder", refinement: { parameters: old.params.map((p) => (/^B_H1[ABC]$/.test(p.id) ? { ...p, value: 2.75, esd: 0.1 } : p.id === "B_C2" ? { ...p, expression: "= B_H1B+0.5", fixed: true } : p)), bindings: old.bindings } } as unknown as Workspace;
    const opened = reopenedWorkspace([shared], ws);
    const r = rowsOf(opened.workspace);
    expect(r.parameters.find((p) => p.id === "B_shared_1")!.esd).toBe(0.1);
    const c2 = r.parameters.find((p) => p.id === "B_C2")!;
    expect([c2.expression, c2.value]).toEqual([undefined, 3.25]);
    const label = old.params.find((p) => p.id === "B_H1B")!.label;
    expect(opened.note).toContain(`${c2.label} was tied "= B_H1B+0.5" to ${label} (one shared row now, "`);
    expect(opened.note).toContain("held at 3.25, its saved value.");
  });
});

describe("pull request 300, the owner's D-56: no kept row changes value on reopen, through the pages' own restore", () => {
  type Rows = { readonly parameters: RefinementParameter[]; readonly bindings: ParameterBinding[]; readonly lastResult?: unknown };
  const rowsOf = (ws: Workspace) => (ws as unknown as { refinement: Rows }).refinement;
  const neutron = powderCase(base, "neutron");
  const instrument = { kind: "constantWavelength" as const, wavelength: 1.2, u: 0.01, v: -0.002, w: 0.003 };
  /** A project as main wrote it (every site its own row, by the pages' own writers), its rows edited, a converged fit. */
  const written = (technique: "powder" | "pdf", edit: Record<string, Partial<RefinementParameter>>): Workspace => {
    const change = (p: RefinementParameter): RefinementParameter => (edit[p.id] ? { ...p, ...edit[p.id], ...(edit[p.id]!.expression ? { fixed: true } : {}) } : p);
    if (technique === "pdf") {
      const ws = workspaceOf(pdfPage(base, pdfPattern));
      const parameters = ws.refinement.parameters.map((p) => change(p.kind === "pdfScale" ? { ...p, value: 1 } : p));
      return { ...ws, refinement: { ...ws.refinement, parameters, lastResult: { status: "converged", parameters: {} } } } as unknown as Workspace;
    }
    const spec = buildPowderSpec(base, neutron.pattern, instrument);
    const ws = { technique: "powder", pattern: neutron.pattern, instrument, instrumentLoaded: false, profile: spec.profile, backgroundTerms: 6, siteTies: {}, source: "p", refinement: { parameters: neutron.spec.params.map(change), bindings: spec.bindings, lastResult: { status: "converged", parameters: {} } } };
    return ws as unknown as Workspace;
  };
  /** Reopened as the app does (reopenedWorkspace), then restored by the page: the PDF page's restore, or the powder session and its next rebuild. */
  const restored = (technique: "powder" | "pdf", model: StructureModel, ws: Workspace) => {
    const opened = reopenedWorkspace([model], ws);
    if (technique === "pdf") {
      const rows = workspaceOf(pdfPage(model, pdfPattern, { restore: opened.workspace as PdfWorkspace })).refinement;
      return { opened, rows: { parameters: [...rows.parameters], bindings: [...rows.bindings] } as Rows };
    }
    const session = sessionFromPowderWorkspace(opened.workspace as PowderWorkspace, [model]).session;
    const spec = buildPowderSpec(model, neutron.pattern, instrument);
    return { opened, session, rows: { parameters: keptRows(spec.params, session.powderParams), bindings: spec.bindings } as Rows };
  };
  const worked = (rows: readonly RefinementParameter[]) => tiedValues(rows, Object.fromEntries(rows.map((p) => [p.id, p.value])));
  const curve = (technique: "powder" | "pdf", model: StructureModel, rows: Rows): number[] => {
    const values = resolveTies(rows.parameters, Object.fromEntries(rows.parameters.map((p) => [p.id, p.value])));
    return Array.from(technique === "powder"
      ? buildPowderProblem(model, neutron.pattern, rows.parameters, rows.bindings, neutron.spec.profile).calculate(values)
      : buildPdfProblem(model, pdfPattern, rows.parameters, rows.bindings).calculate(values));
  };

  for (const technique of ["powder", "pdf"] as const) {
    it(`${technique} leaves an old unquoted H3' tie alone when removing the rider's row`, () => {
      const expression = "= B_H3'";
      const ws = written(technique, { B_C2: { expression, value: 2.4 } });
      const { opened, rows, session } = restored(technique, structure, ws);
      const follower = (params: readonly RefinementParameter[]) => params.find((p) => p.id === "B_C2")!;
      expect(follower(opened.workspace.refinement.parameters).expression).toBe(expression);
      expect(opened.workspace.refinement.parameters.some((p) => p.id === "B_H3'")).toBe(false);
      if (session) expect(follower(session.powderParams).expression).toBe(expression);
      expect(follower(rows.parameters).expression).toBeUndefined();
      expect(follower(rows.parameters).value).toBe(2.4);
      // A user tie is carried onto the rebuilt row and must parse there.
      const tagged = written(technique, { B_C2: { expression, value: 2.4, group: USER_TIE_GROUP } });
      expect(() => restored(technique, structure, tagged)).toThrow(/Unsupported tie expression/);
    });

    it(`${technique}, Codex P1: a free hydrogen alone in a shared-U group, the only riding one: its row becomes the group's at its saved value, the curve unchanged`, () => {
      const alone = { ...base, riding: ridingRules(base, { refine: ["H1A"], sharedU: [["H1A"]] }).rules.filter((r) => r.site === "H1A") };
      const ws = written(technique, { B_H1A: { value: 2.75 } });
      const { opened, rows } = restored(technique, alone, ws);
      expect(rows.parameters.find((p) => p.id === "B_shared_1")!.value).toBe(2.75);
      expect(rows.parameters.some((p) => p.id === "B_H1A")).toBe(false);
      expect(rows.bindings.filter((b) => b.targetKey === "H1A" && b.kind === "bIso").map((b) => b.parameterId)).toEqual(["B_shared_1"]);
      // Every other row the page restores has its saved value, bit for bit.
      const [before, after] = [worked(rowsOf(ws).parameters), worked(rows.parameters)];
      for (const p of rows.parameters) if (p.id !== "B_shared_1") expect(after[p.id], p.id).toBe(before[p.id]);
      expect(curve(technique, alone, rows)).toEqual(curve(technique, alone, rowsOf(ws)));
      expect(reopenedWorkspace([alone], opened.workspace).note).toBeNull();
    });

    it(`${technique}, Codex P2: a tie loop through a rider (N1 ↔ H3A) with N2 = 2·N1 and C2 = N2 + 0.5 saved at 5 and 7: N2 and C2 are held there, said with their ties`, () => {
      const ws = written(technique, { B_N1: { value: 2, expression: "= B_H3A" }, B_H3A: { value: 2.4, expression: "= B_N1" }, B_N2: { value: 5, expression: "= 2*B_N1" }, B_C2: { value: 7, expression: "= B_N2+0.5" } });
      const { opened, rows } = restored(technique, structure, ws);
      const after = worked(rows.parameters);
      const before = worked(rowsOf(ws).parameters);
      expect([after.B_N1, after.B_N2, after.B_C2]).toEqual([2, 5, 7]);
      // Every row kept has its saved value, bit for bit.
      for (const p of rows.parameters) if (before[p.id] !== undefined) expect(after[p.id], p.id).toBe(before[p.id]);
      const label = (id: string) => rowsOf(ws).parameters.find((p) => p.id === id)!.label;
      for (const [id, tie, v] of [["B_N2", "= 2*B_N1", 5], ["B_C2", "= B_N2+0.5", 7]] as const) {
        const p = rows.parameters.find((q) => q.id === id)!;
        expect([p.expression, p.fixed, p.value]).toEqual([undefined, true, v]);
        expect(opened.note).toContain(`${label(id)} was tied "${tie}"`);
        expect(opened.note).toContain(`held at ${v}, its saved value.`);
      }
      // N1's tie is left as saved (the page cannot work it out); the project opens.
      expect(rowsOf(opened.workspace).parameters.find((p) => p.id === "B_N1")!.expression).toBe("= B_H3A");
      expect(reopenedWorkspace([structure], opened.workspace).note).toBeNull();
    });
  }

  it("Claude P3: a shared group's member whose own tie goes with the merge is said", () => {
    const shared = { ...base, riding: ridingRules(base, { sharedU: [["methyl"]] }).rules };
    const ws = written("powder", { B_C3: { value: 2.75 }, B_H1A: { expression: "= B_C3" }, B_H1B: { value: 2.75 }, B_H1C: { value: 2.75 } });
    const opened = reopenedWorkspace([shared], ws);
    const r = rowsOf(opened.workspace);
    expect(r.parameters.find((p) => p.id === "B_shared_1")!.value).toBe(2.75);
    const label = rowsOf(ws).parameters.find((p) => p.id === "B_H1A")!.label;
    expect(opened.note).toContain(`${label}'s own tie, "= B_C3", went with it.`);
    expect(reopenedWorkspace([shared], opened.workspace).note).toBeNull();
  });

  it("Claude P3: in a project of two phases a held row's note names the phase of the row that went", () => {
    const a = { ...base, id: "a", name: "alpha", riding: rules };
    const b = { ...base, id: "b", name: "beta", riding: rules };
    const old = buildPowderSpec(base, neutron.pattern, instrument);
    const phase = (i: number, id: string) => ({
      params: old.params.map((p) => ({ ...p, id: `p${i}_${p.id}`, label: `${i === 0 ? "alpha" : "beta"}: ${p.label}`, ...(i === 1 && p.id === "B_C2" ? { expression: "= p1_B_H3A", fixed: true } : {}) })),
      bindings: old.bindings.filter((x) => x.targetId === base.id).map((x) => ({ ...x, parameterId: `p${i}_${x.parameterId}`, targetId: id })),
    });
    const [p0, p1] = [phase(0, "a"), phase(1, "b")];
    const ws = { technique: "powder", refinement: { parameters: [...p0.params, ...p1.params], bindings: [...p0.bindings, ...p1.bindings] } } as unknown as Workspace;
    const opened = withoutRiderRows([a, b], ws);
    expect(opened.note).toContain(`beta: ${old.params.find((p) => p.id === "B_C2")!.label} was tied "= p1_B_H3A" to beta: H3A's B (H3A now follows C3);`);
  });
});
