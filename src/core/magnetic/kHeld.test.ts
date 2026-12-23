/**
 * Task 041 (the owner's decision, 2026-12-22): on the powder page a
 * commensurate k (each component the fraction p/q, q ≤ 12, it is written as:
 * kFraction) is held, never refined. Its k rows are not offered (the page's
 * Continue with k, MCP's build_magnetic_model with refineK: the reason in the
 * notes), and a powder fit refuses a k row it would move (free, or tied to a
 * free row) by name. An incommensurate k still refines. Invented model.
 */
import { describe, expect, it } from "vitest";
import type { StructureModel } from "@/core/crystal/types";
import type { PdfPattern, PowderPattern } from "@/core/diffraction/types";
import type { RefinementParameter } from "@/core/refinement/types";
import type { Vec3 } from "@/core/math/types";
import { parseSymmetryOperation } from "@/core/crystal/symmetry";
import { buildMagneticModel } from "@/core/magnetic/momentModel";
import { commensurateKText, offeredKParameters, propagationKParameters, resolvePropagation, savedKOffModel } from "@/core/magnetic/refinableK";
import { buildMagneticSingleCrystalProblem } from "@/core/workflow/magnetic";
import { buildMpdfProblem } from "@/core/workflow/mpdf";
import { buildMagneticPowderProblem } from "@/core/workflow/magneticPowder";
import * as tools from "@/mcp/tools";
import { resolveTies } from "@/core/refinement/constraints";
import { withFitResult, withHeldModelK } from "@/app/powderPage";
import type { Session } from "@/app/powderSession";
import type { RefinementResult } from "@/core/refinement/types";

const structure: StructureModel = {
  id: "helix", name: "helix",
  cell: { a: 4, b: 4.6, c: 5, alpha: 90, beta: 90, gamma: 90 },
  spaceGroup: { hermannMauguin: "P 1", operations: [parseSymmetryOperation("x,y,z")] },
  sites: [{ label: "Fe1", element: "Fe", oxidationState: 3, position: [0, 0, 0], occupancy: 1, adp: { kind: "isotropic", bIso: 0.3 } }],
};
const build = (k: Vec3) => buildMagneticModel(structure, k, ["Fe1"], structure.spaceGroup.operations, { moment: 2 });
const pattern: PowderPattern = { id: "p", name: "p", xUnit: "twoTheta", radiation: { kind: "neutron", wavelength: 1.5 }, points: Array.from({ length: 100 }, (_, i) => ({ x: 10 + i, yObs: 1 })) };
const HELD = "k = (0, 0, 1/4) is commensurate (each component a fraction with denominator ≤ 12): it is held, never refined; k is refined only for an incommensurate k";

describe("task 041: a commensurate k is held on the powder page", () => {
  it("which k are commensurate: as written, each component p/q with q ≤ 12", () => {
    expect(commensurateKText([0, 0, 0.25])).toBe(HELD);
    // Written 0.3333, read as ⅓: named since round 2 (item 6).
    expect(commensurateKText([0, 0, 0.3333])).toMatch(/^k = \(0, 0, 0\.3333\), read as \(0, 0, 1\/3\) \(more decimals for an incommensurate k\), is commensurate/);
    expect(commensurateKText([0.1, 0.2, 0.3])).not.toBeNull();
    expect(commensurateKText([0, 0, 0.2317])).toBeNull();
    expect(commensurateKText([0, 0, 0.165])).toBeNull();
  });

  it("its rows are not offered, with the reason; an incommensurate k's are; a self-conjugate k keeps its own reason", () => {
    const quarter = build([0, 0, 0.25]);
    expect(propagationKParameters(structure, quarter.magnetic).params.length).toBeGreaterThan(0);
    expect(offeredKParameters(structure, quarter.magnetic)).toEqual({ params: [], bindings: [], directions: [], notes: [HELD] });
    expect(offeredKParameters(structure, build([0, 0, 0.2317]).magnetic).params.length).toBeGreaterThan(0);
    expect(offeredKParameters(structure, build([0, 0, 0.5]).magnetic).notes[0]).toMatch(/self-conjugate/);
  });

  it("MCP's build_magnetic_model with refineK: no k rows, the reason in kRefinement.notes", () => {
    const b = tools.build_magnetic_model({ structure, ionLabels: ["Fe1"], k: [0, 0, 0.25], moment: 2, refineK: true });
    expect(b.kRefinement?.parameterIds).toEqual([]);
    expect(b.kRefinement?.notes).toEqual([HELD]);
    expect(b.parameters.some((p) => p.kind === "propagationK")).toBe(false);
  });

  it("a powder fit refuses a k row it would move, by name: free, or tied to a free row", () => {
    const m = build([0, 0, 0.25]);
    const rows = propagationKParameters(structure, m.magnetic);
    const free = rows.params.map((p) => ({ ...p, fixed: false })) as RefinementParameter[];
    const k3 = free.find((p) => p.id === "prop_k3")!;
    expect(() => buildMagneticPowderProblem(structure, m.magnetic, pattern, [...m.params, ...free], [...m.bindings, ...rows.bindings]))
      .toThrow(`${free.find((p) => !p.expression)!.label} is free, but ${HELD}. Hold it.`);
    // k₃ tied to a free row of its own.
    const lead: RefinementParameter = { id: "lead", label: "lead", kind: "scale", value: 0.25, initialValue: 0.25, fixed: false };
    const tied = rows.params.map((p) => (p.id === "prop_k3" ? { ...p, fixed: true, expression: "= lead" } : { ...p, fixed: true })) as RefinementParameter[];
    expect(() => buildMagneticPowderProblem(structure, m.magnetic, pattern, [...m.params, lead, ...tied], [...m.bindings, ...rows.bindings]))
      .toThrow(`${k3.label} is tied to lead, which is free, but ${HELD}. Hold lead or remove the tie.`);
  });
});

describe("pull request 299, fix round 1", () => {
  const m = build([0, 0, 0.25]);
  const rows = propagationKParameters(structure, m.magnetic);
  const k3 = rows.params.find((p) => p.id === "prop_k3")!;
  const held = rows.params.map((p) => ({ ...p, fixed: true })) as RefinementParameter[];

  it("1: a row of another kind bound to k moves it: refused in the powder fit, the single-crystal fit and the magnetic PDF", () => {
    for (const kind of ["cellLength", "momentMode"] as const) {
      const other: RefinementParameter = { id: "other", label: `a ${kind} row`, kind, value: 0.25, initialValue: 0.25, fixed: false };
      const bindings = [...m.bindings, ...rows.bindings, { parameterId: "other", kind: "propagationK" as const, targetId: m.magnetic.id, targetKey: "k3" }];
      const params = [...m.params, ...held, other];
      expect(() => buildMagneticPowderProblem(structure, m.magnetic, pattern, params, bindings), kind).toThrow(`a ${kind} row is free, but ${HELD}. Hold it.`);
      const dataset = { id: "d", name: "d", radiation: { kind: "neutron" as const, wavelength: 1.2 }, reflections: [{ h: 1, k: 0, l: 0.25, iObs: 1, sigma: 1 }] };
      expect(() => buildMagneticSingleCrystalProblem(structure, m.magnetic, dataset, params, bindings), kind).toThrow("Single-crystal refinement keeps k fixed");
      const pdf = { id: "g", name: "g", scatteringType: "neutron", qmax: 25, points: Array.from({ length: 60 }, (_, i) => ({ r: 0.5 + 0.05 * i, gObs: 0 })) } as unknown as PdfPattern;
      expect(() => buildMpdfProblem(structure, m.magnetic, pdf, params, bindings), kind).toThrow("The magnetic PDF keeps k fixed");
    }
  });

  it("2: a constant tie (= 0*scale+0.25) moves no k: the fit builds with the scale free", () => {
    const scale: RefinementParameter = { id: "lead", label: "lead", kind: "scale", value: 17, initialValue: 17, fixed: false };
    const tied = held.map((p) => (p.id === "prop_k3" ? { ...p, expression: "= 0*lead+0.25" } : p));
    expect(() => buildMagneticPowderProblem(structure, m.magnetic, pattern, [...m.params, scale, ...tied], [...m.bindings, ...rows.bindings])).not.toThrow();
  });

  it("3: the refusal prints k's fractions as read: (0, 0, 1/3), not 0.3333333333", () => {
    expect(commensurateKText([0, 0, 1 / 3])).toBe("k = (0, 0, 1/3) is commensurate (each component a fraction with denominator ≤ 12): it is held, never refined; k is refined only for an incommensurate k");
    expect(commensurateKText([-0.25, 0.5, 0])).toMatch(/^k = \(−1\/4, 1\/2, 0\)/);
  });

  it("4: a saved k row off the model's fraction: kept and shown, restored and held in one click; refining it refused until then", () => {
    const saved = held.map((p) => (p.id === "prop_k3" ? { ...p, value: 0.2503 } : p));
    const bindings = [...m.bindings, ...rows.bindings];
    const off = savedKOffModel(m.magnetic, saved, bindings)!;
    expect(off).toEqual({ line: "Saved k₃ = 0.2503; the model's k₃ = ¼.", label: "Restore and hold ¼", restore: [{ id: "prop_k3", value: 0.25, untie: false }], k: [0, 0, 0.25] });
    // Held, the saved calculation stands: the fit builds, at the row's k.
    expect(() => buildMagneticPowderProblem(structure, m.magnetic, pattern, [...m.params, ...saved], bindings)).not.toThrow();
    // Freed, refused, with the line and the button's words.
    const freed = saved.map((p) => (p.id === "prop_k3" ? { ...p, fixed: false } : p));
    expect(() => buildMagneticPowderProblem(structure, m.magnetic, pattern, [...m.params, ...freed], bindings)).toThrow(`${k3.label} is free, but ${HELD}. Hold it. Saved k₃ = 0.2503; the model's k₃ = ¼. Restore and hold ¼ first.`);
    // Restored: nothing to say.
    const restored = saved.map((p) => { const r = off.restore.find((x) => x.id === p.id); return r ? { ...p, value: r.value, fixed: true } : p; });
    expect(savedKOffModel(m.magnetic, restored, bindings)).toBeNull();
    // An incommensurate model: nothing to restore to.
    const inc = build([0, 0, 0.2317]);
    const incRows = propagationKParameters(structure, inc.magnetic);
    expect(savedKOffModel(inc.magnetic, incRows.params.map((p) => ({ ...p, value: p.value + 0.001 })), incRows.bindings)).toBeNull();
  });

  it("5: a mixed k ((1/4, 0, 0.2317)) is not held now: its rows are offered per symmetry, as on main", () => {
    const mixed = build([0.25, 0, 0.2317]);
    expect(offeredKParameters(structure, mixed.magnetic)).toEqual(propagationKParameters(structure, mixed.magnetic));
  });
});

describe("pull request 299, fix round 2", () => {
  const m = build([0, 0, 0.25]);
  const rows = propagationKParameters(structure, m.magnetic);
  const bindings = [...m.bindings, ...rows.bindings];
  const held = rows.params.map((p) => ({ ...p, fixed: true })) as RefinementParameter[];
  const scale: RefinementParameter = { id: "lead", label: "lead", kind: "scale", value: 17, initialValue: 17, fixed: false };

  it("1: a project main saved after refining k (model and row 0.2486, the row built at ¼) shows the mismatch and refuses k", () => {
    const mainSaved = { ...m.magnetic, propagation: [[0, 0, 0.2486]] as Vec3[] };
    const saved = held.map((p) => (p.id === "prop_k3" ? { ...p, value: 0.2486 } : p));
    const off = savedKOffModel(mainSaved, saved, bindings)!;
    expect(off.line).toBe("Saved k₃ = 0.2486; the model's k₃ = ¼.");
    expect(off.k).toEqual([0, 0, 0.25]);
    const freed = saved.map((p) => (p.id === "prop_k3" ? { ...p, fixed: false } : p));
    expect(() => buildMagneticPowderProblem(structure, mainSaved, pattern, [...m.params, ...freed], bindings)).toThrow(`is free, but ${HELD}. Hold it. Saved k₃ = 0.2486; the model's k₃ = ¼. Restore and hold ¼ first.`);
  });

  it("1: a fit that does not move k never writes a held row's value into the model", () => {
    const saved = held.map((p) => (p.id === "prop_k3" ? { ...p, value: 0.2503 } : p));
    const s = { structure, extraPhases: [], magnetic: m.magnetic, powderParams: [...m.params, scale, ...saved], powderBindings: bindings } as unknown as Session;
    // A fit's result carries every row's value, the held k row's too.
    const after = withFitResult(s, { parameters: { ...Object.fromEntries(s.powderParams.map((p) => [p.id, p.value])), lead: 20 } } as unknown as RefinementResult);
    expect(after.magnetic!.propagation[0]).toEqual([0, 0, 0.25]);
    // The notice stays, and Restore sets the row and the model.
    expect(savedKOffModel(after.magnetic!, after.powderParams, bindings)!.line).toBe("Saved k₃ = 0.2503; the model's k₃ = ¼.");
  });

  it("2: Restore removes a tie on the k row (the row it followed unchanged), holds it at the fraction and sets the model's k", () => {
    const tied = held.map((p) => (p.id === "prop_k3" ? { ...p, value: 0.2503, expression: "= lead" } : p));
    const params = [...m.params, { ...scale, value: 0.2503 }, ...tied];
    const off = savedKOffModel(m.magnetic, params, bindings)!;
    expect(off.line).toBe("Saved k₃ = 0.2503; the model's k₃ = ¼. Restore removes the tie on k₃; the row it followed is unchanged.");
    const s = { structure, extraPhases: [], magnetic: { ...m.magnetic, propagation: [[0, 0, 0.2503]] }, powderParams: params, powderBindings: bindings } as unknown as Session;
    const back = withHeldModelK(s, off);
    const k3 = back.powderParams.find((p) => p.id === "prop_k3")!;
    expect([k3.value, k3.fixed, k3.expression]).toEqual([0.25, true, undefined]);
    expect(back.powderParams.find((p) => p.id === "lead")!.value).toBe(0.2503);
    expect(back.magnetic!.propagation[0]).toEqual([0, 0, 0.25]);
    expect(savedKOffModel(back.magnetic!, back.powderParams, bindings)).toBeNull();
  });

  it("4: a tie judged by value: one that stays at 0.25 whatever lead does moves nothing; a real tie does", () => {
    const tied = (expression: string) => held.map((p) => (p.id === "prop_k3" ? { ...p, expression } : p));
    // (The tie parser takes no "sum(lead, −lead)"; a sum with factor 0 is the constant it can write.)
    for (const constant of ["= 0.25+0*sum(lead)", "= 0*lead+0.25"]) expect(() => buildMagneticPowderProblem(structure, m.magnetic, pattern, [...m.params, scale, ...tied(constant)], bindings), constant).not.toThrow();
    expect(() => buildMagneticPowderProblem(structure, m.magnetic, pattern, [...m.params, scale, ...tied("= 0.01*lead+0.08")], bindings)).toThrow("Hold lead or remove the tie");
  });

  it("5: a k binding to another key moves no k; a row reading as the same fraction (0.3333 for ⅓) is no mismatch", () => {
    const other: RefinementParameter = { id: "other", label: "other", kind: "cellLength", value: 5, initialValue: 5, fixed: false };
    expect(() => buildMagneticPowderProblem(structure, m.magnetic, pattern, [...m.params, ...held, other], [...bindings, { parameterId: "other", kind: "propagationK" as const, targetId: m.magnetic.id, targetKey: "k4" }])).not.toThrow();
    const third = build([0, 0, 0.3333]);
    const r3 = propagationKParameters(structure, third.magnetic);
    expect(savedKOffModel(third.magnetic, r3.params.map((p) => ({ ...p, value: p.id === "prop_k3" ? 0.3333 : p.value })), r3.bindings)).toBeNull();
  });

  it("6: a rough decimal (0.17) is held as ⅙, and the refusal and the k-held tooltip name the fraction it was read as", () => {
    expect(commensurateKText([0, 0, 0.17])).toBe("k = (0, 0, 0.17), read as (0, 0, 1/6) (more decimals for an incommensurate k), is commensurate (each component a fraction with denominator ≤ 12): it is held, never refined; k is refined only for an incommensurate k");
    expect(offeredKParameters(structure, build([0, 0, 0.17]).magnetic).notes[0]).toContain("read as (0, 0, 1/6)");
  });
});

describe("pull request 299, re-checks of round 2", () => {
  it("1: a free k row built at 0.17 is refused by the fit saying how it was read", () => {
    const m = build([0, 0, 0.17]);
    const rows = propagationKParameters(structure, m.magnetic);
    const free = rows.params.map((p) => ({ ...p, fixed: p.id !== "prop_k3" })) as RefinementParameter[];
    expect(() => buildMagneticPowderProblem(structure, m.magnetic, pattern, [...m.params, ...free], [...m.bindings, ...rows.bindings]))
      .toThrow("is free, but k = (0, 0, 0.17), read as (0, 0, 1/6) (more decimals for an incommensurate k), is commensurate");
  });

  it("2: Restore keeps a tie between k rows when the row it follows is restored too, and the button names each component", () => {
    const m = build([0.25, 0.25, 0]);
    const k1: RefinementParameter = { id: "prop_k1", label: "k1 (r.l.u.)", kind: "propagationK", value: 0.2503, initialValue: 0.25, fixed: false };
    const k2: RefinementParameter = { id: "prop_k2", label: "k2 (r.l.u.)", kind: "propagationK", value: 0.2503, initialValue: 0.25, fixed: true, expression: "= prop_k1" };
    const bindings = [...m.bindings, { parameterId: "prop_k1", kind: "propagationK" as const, targetId: m.magnetic.id, targetKey: "k1" }, { parameterId: "prop_k2", kind: "propagationK" as const, targetId: m.magnetic.id, targetKey: "k2" }];
    const off = savedKOffModel(m.magnetic, [...m.params, k1, k2], bindings)!;
    expect(off.line).toBe("Saved k₁ = 0.2503, k₂ = 0.2503; the model's k₁ = ¼, k₂ = ¼.");
    expect(off.label).toBe("Restore and hold k₁ = ¼, k₂ = ¼");
    const s = { structure, extraPhases: [], magnetic: m.magnetic, powderParams: [...m.params, k1, k2], powderBindings: bindings } as unknown as Session;
    const back = withHeldModelK(s, off).powderParams;
    expect(back.find((p) => p.id === "prop_k2")!.expression).toBe("= prop_k1");
    expect(back.find((p) => p.id === "prop_k1")).toMatchObject({ value: 0.25, fixed: true });
    expect(savedKOffModel(m.magnetic, back, bindings)).toBeNull();
  });
});

describe("pull request 299, Codex's check of the last touch", () => {
  const m = build([0.25, 0.25, 0]);
  const bindings = [...m.bindings, { parameterId: "prop_k1", kind: "propagationK" as const, targetId: m.magnetic.id, targetKey: "k1" }, { parameterId: "prop_k2", kind: "propagationK" as const, targetId: m.magnetic.id, targetKey: "k2" }];
  const k1: RefinementParameter = { id: "prop_k1", label: "k1 (r.l.u.)", kind: "propagationK", value: 0.2503, initialValue: 0.25, fixed: false };

  it("1: a tie that would not give the restored fraction (= 2*prop_k1) is removed and said; k stays (¼, ¼, 0)", () => {
    const k2: RefinementParameter = { id: "prop_k2", label: "k2 (r.l.u.)", kind: "propagationK", value: 0.5006, initialValue: 0.25, fixed: true, expression: "= 2*prop_k1" };
    const off = savedKOffModel(m.magnetic, [...m.params, k1, k2], bindings)!;
    expect(off.line).toBe("Saved k₁ = 0.2503, k₂ = 0.5006; the model's k₁ = ¼, k₂ = ¼. Restore removes the tie on k₂, which would not give the restored fraction.");
    const s = { structure, extraPhases: [], magnetic: m.magnetic, powderParams: [...m.params, k1, k2], powderBindings: bindings } as unknown as Session;
    const back = withHeldModelK(s, off).powderParams;
    expect(back.find((p) => p.id === "prop_k2")).toMatchObject({ value: 0.25, fixed: true });
    expect(back.find((p) => p.id === "prop_k2")!.expression).toBeUndefined();
  });

  it("2: 'unchanged' only where every row the tie names is unchanged", () => {
    const lead: RefinementParameter = { id: "lead", label: "lead", kind: "scale", value: 0.1, initialValue: 0.1, fixed: false };
    const k2: RefinementParameter = { id: "prop_k2", label: "k2 (r.l.u.)", kind: "propagationK", value: 0.3503, initialValue: 0.25, fixed: true, expression: "= sum(prop_k1,lead)" };
    const off = savedKOffModel(m.magnetic, [...m.params, k1, lead, k2], bindings)!;
    expect(off.line).not.toContain("unchanged");
    const k2b: RefinementParameter = { ...k2, value: 0.2503, expression: "= lead" };
    const offB = savedKOffModel(m.magnetic, [...m.params, k1, { ...lead, value: 0.2503 }, k2b], bindings)!;
    expect(offB.line).toContain("Restore removes the tie on k₂; the row it followed is unchanged.");
  });
});

describe("pull request 299, the last fix: Restore checked on the end result", () => {
  const bind = (m: ReturnType<typeof build>, ids: readonly string[]) => [...m.bindings, ...ids.map((id, i) => ({ parameterId: id, kind: "propagationK" as const, targetId: m.magnetic.id, targetKey: `k${i + 1}` }))];
  const row = (id: string, value: number, expression?: string): RefinementParameter => ({ id, label: id, kind: id.startsWith("prop_") ? "propagationK" : "scale", value, initialValue: id.startsWith("prop_") ? 0.25 : value, fixed: !!expression || !id.startsWith("prop_"), ...(expression ? { expression } : {}) });
  /** The live k after Restore: the model's k with its rows resolved. */
  const restoreAndRead = (m: ReturnType<typeof build>, params: RefinementParameter[], bindings: ReturnType<typeof bind>) => {
    const off = savedKOffModel(m.magnetic, [...m.params, ...params], bindings)!;
    const s = { structure, extraPhases: [], magnetic: m.magnetic, powderParams: [...m.params, ...params], powderBindings: bindings } as unknown as Session;
    const back = withHeldModelK(s, off);
    const values = resolveTies(back.powderParams, Object.fromEntries(back.powderParams.map((p) => [p.id, p.value])));
    return { off, back, k: resolvePropagation(back.magnetic!.propagation[0]!, bindings, values) };
  };

  it("1: a chain, k₂ = 2·k₁ and k₃ = 0.5·k₂: both ties go, and k is (¼, ¼, ¼)", () => {
    const m = build([0.25, 0.25, 0.25]);
    const { off, k } = restoreAndRead(m, [row("prop_k1", 0.2503), row("prop_k2", 0.5006, "= 2*prop_k1"), row("prop_k3", 0.2503, "= 0.5*prop_k2")], bind(m, ["prop_k1", "prop_k2", "prop_k3"]));
    expect(k).toEqual([0.25, 0.25, 0.25]);
    expect(off.line).toContain("Restore removes the tie on k₂, k₃, which would not give the restored fraction.");
  });

  it("2: k₁ = lead (an outside row) and k₂ = k₁ (a symmetry tie): k₁'s tie goes, k₂'s stays; k is (¼, ¼, 0)", () => {
    const m = build([0.25, 0.25, 0]);
    const lead: RefinementParameter = { id: "lead", label: "lead", kind: "scale", value: 0.2503, initialValue: 0.2503, fixed: false };
    const { off, back, k } = restoreAndRead(m, [lead, row("prop_k1", 0.2503, "= lead"), row("prop_k2", 0.2503, "= prop_k1")], bind(m, ["prop_k1", "prop_k2"]));
    expect(k).toEqual([0.25, 0.25, 0]);
    expect(back.powderParams.find((p) => p.id === "prop_k2")!.expression).toBe("= prop_k1");
    expect(back.powderParams.find((p) => p.id === "prop_k1")!.expression).toBeUndefined();
    expect(off.line).toContain("Restore removes the tie on k₁; the row it followed is unchanged.");
  });

  it("3: through a row that moves (middle = k₁, k₂ = 2·middle): k₂'s tie goes, and the notice does not call middle unchanged", () => {
    const m = build([0.25, 0.25, 0]);
    const { off, k } = restoreAndRead(m, [row("prop_k1", 0.2503), row("middle", 0.2503, "= prop_k1"), row("prop_k2", 0.5006, "= 2*middle")], bind(m, ["prop_k1", "prop_k2"]));
    expect(k).toEqual([0.25, 0.25, 0]);
    expect(off.line).not.toContain("unchanged");
    expect(off.line).toContain("Restore removes the tie on k₂, which would not give the restored fraction.");
  });

  it("the earlier cases on the same rule: P4mm's = prop_k1 kept, = 2*prop_k1 dropped, sum(prop_k1, lead) dropped; k lands each time", () => {
    const m = build([0.25, 0.25, 0]);
    const ids = ["prop_k1", "prop_k2"];
    expect(restoreAndRead(m, [row("prop_k1", 0.2503), row("prop_k2", 0.2503, "= prop_k1")], bind(m, ids)).k).toEqual([0.25, 0.25, 0]);
    expect(restoreAndRead(m, [row("prop_k1", 0.2503), row("prop_k2", 0.5006, "= 2*prop_k1")], bind(m, ids)).k).toEqual([0.25, 0.25, 0]);
    const lead: RefinementParameter = { id: "lead", label: "lead", kind: "scale", value: 0.1, initialValue: 0.1, fixed: false };
    expect(restoreAndRead(m, [lead, row("prop_k1", 0.2503), row("prop_k2", 0.3503, "= sum(prop_k1,lead)")], bind(m, ids)).k).toEqual([0.25, 0.25, 0]);
  });
});
