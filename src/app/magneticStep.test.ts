import { describe, it, expect } from "vitest";
import { parse_structure, simulate_pattern } from "@/mcp/tools";
import { loadedSession } from "@/app/powderSession";
import { powderMomentFit, powderPageCurves, refinedPhasesOf, residualPeaksOf, weightedR } from "@/app/powderPage";
import { applyMagneticMoments } from "@/core/workflow/magnetic";
import { momentFit as singleCrystalMomentFit, singleCrystalPage, type SingleCrystalCompute } from "@/app/singleCrystalPage";
import { MagneticStep, bestRanked, candidatesOf, firstOpen, fitMoments, momentParameters, buildFor, powderTwins, rankCandidates, rankWithinNoise, stepView, type MagneticFit, type RankEntry, type StepInputs } from "@/app/magneticStep";
import { latticeRepresentatives, magneticSubgroupLattice, type LatticeCandidate } from "@/core/magnetic/subgroupLattice";
import { magneticComponentCurve } from "@/core/workflow/magneticPowder";
import { sessionPort } from "@/testSupport/agentHeadless";
import { corundumPage } from "@/testSupport/scPages";
import { MAGNETIC_TRUTH, mn3gaMagneticSession } from "@/agent/evals/pages";
import { knownPhaseStructure } from "@/core/diagnostics/knownPhases";
import { ComputeClient } from "@/workers/computeClient";
import type { InstrumentParameters } from "@/core/diffraction/instrument";
import type { MagneticModel } from "@/core/magnetic/types";
import type { RefinementParameter } from "@/core/refinement/types";
import type { Vec3 } from "@/core/math/types";

/**
 * The magnetic analysis step (magneticStep.ts), which the panel and the
 * Agent's headless page both run. The headless page once kept its own copy:
 * it searched k without the lattice's centring, fitted the moments over the
 * whole pattern, the primary phase only and the default background basis,
 * scored the nuclear model its own way, ranked only the maximal groups,
 * stopped the ranking at a failed fit, and left the k rows fixed on Continue.
 * The panel's own fit dropped the background basis too, and both freed the
 * phase gauge of a two-arm k.
 */

/** α-Fe (Im-3m) with the CsCl-type antiferromagnet's peaks (h + k + l odd), k = (0 0 1). */
function bccPage(): ReturnType<typeof sessionPort> {
  const instrument: InstrumentParameters = { kind: "constantWavelength", radiationKind: "neutron", wavelength: 2.4, u: 3889, v: -6417, w: 3098, x: 0, y: 0 };
  const structure = parse_structure({
    cif: `data_fe
_cell_length_a 2.8665
_cell_length_b 2.8665
_cell_length_c 2.8665
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
_symmetry_space_group_name_H-M 'I m -3 m'
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
_atom_site_occupancy
_atom_site_B_iso_or_equiv
Fe1 Fe3+ 0 0 0 1 0.4
`,
  }).structure;
  const sim = simulate_pattern({ structure, instrument, xMin: 10, xMax: 140, points: 1300 });
  const top = Math.max(...sim.curves.yCalc);
  const twoTheta = (d: number): number => (360 / Math.PI) * Math.asin(2.4 / (2 * d));
  const odd = [[1, 0, 0], [1, 1, 1], [2, 1, 0]].map(([h, k, l]) => twoTheta(2.8665 / Math.hypot(h!, k!, l!)));
  const points = sim.curves.x.map((x, i) => {
    const y = sim.curves.yCalc[i]! + 50 + odd.reduce((sum, c) => sum + 0.15 * top * Math.exp(-0.5 * ((x - c) / 0.25) ** 2), 0);
    return { x, yObs: y, sigma: Math.sqrt(y) };
  });
  const pattern = { id: "p", name: "sim", xUnit: "twoTheta" as const, radiation: { kind: "neutron" as const, wavelength: 2.4 }, wavelength: 2.4, points };
  return sessionPort(loadedSession(structure, pattern, instrument), instrument);
}

/** The app's compute client, each magnetic powder fit it is asked for recorded; `fail` makes the first one throw. */
function recordingClient(fail = false): { client: ComputeClient; fits: RefinementParameter[][] } {
  const fits: RefinementParameter[][] = [];
  class Recording extends ComputeClient {
    override async refineMagneticPowderParallel(...args: Parameters<ComputeClient["refineMagneticPowderParallel"]>): ReturnType<ComputeClient["refineMagneticPowderParallel"]> {
      fits.push([...args[0].parameters]);
      if (fail && fits.length === 1) throw new Error("the fit diverged");
      return super.refineMagneticPowderParallel(...args);
    }
  }
  return { client: new Recording(), fits };
}

const TWO_ARM: Vec3 = [0, 0, 0.25];

describe("the magnetic step on the Agent's page, as on the app's", () => {
  it("searches k against the lattice's centring", () => {
    // Without it, the primitive lattice indexes the h + k + l odd peaks at k = 0.
    const { port } = bccPage();
    const found = port.magnetic!()!.searchK();
    expect(found[0]!.label).toBe("(0 0 1)");
  }, 30000);

  // The wR the step reports is the page's at the moments it fitted, whatever the page fits against.
  const fittedOn = async (change: (port: ReturnType<typeof sessionPort>["port"]) => void): Promise<{ step: number | null; page: number }> => {
    const { port } = sessionPort(mn3gaMagneticSession());
    change(port);
    const h = (): NonNullable<ReturnType<NonNullable<typeof port.magnetic>>> => port.magnetic!()!;
    h().setK([0, 0, 0.5]);
    h().choose("G2");
    const step = await h().refineMoments();
    h().apply(true);
    return { step, page: port.state().wR };
  };

  it("fits the moments in the page's window and against every phase", async () => {
    const { step, page } = await fittedOn((port) => {
      port.setFitRange({ min: 20, max: 100 });
      port.addPhase!(knownPhaseStructure("CaF₂")!);
    });
    expect(step).not.toBeNull();
    expect(step!).toBeCloseTo(page, 6);
  }, 60000);

  it("fits the moments against the page's background basis", async () => {
    const { step, page } = await fittedOn((port) => {
      port.setFitRange({ min: 20, max: 100 });
      port.setBackgroundType("cosine");
    });
    expect(step).not.toBeNull();
    expect(step!).toBeCloseTo(page, 6);
  }, 60000);

  it("fits the moments against every phase and the page's background basis together", async () => {
    // The page's multi-phase curves once drew the default Chebyshev basis while the fit used the page's (7.536 against 7.522 here).
    const { step, page } = await fittedOn((port) => {
      port.setFitRange({ min: 20, max: 100 });
      port.addPhase!(knownPhaseStructure("CaF₂")!);
      port.setBackgroundType("cosine");
    });
    expect(step).not.toBeNull();
    expect(step!).toBeCloseTo(page, 6);
  }, 60000);

  it("compares the groups with the page's own nuclear-only wR", () => {
    const { port, session } = sessionPort(mn3gaMagneticSession());
    port.setFitRange({ min: 20, max: 100 });
    port.addPhase!(knownPhaseStructure("CaF₂")!);
    const window = port.state().fitRange;
    expect(port.magnetic!()!.state().baselineAgreement).toBeCloseTo(weightedR(session(), powderPageCurves(session()).nuclear, window), 9);
  }, 30000);

  it("a commensurate k is held, never refined: Continue with k is refused with the reason, and goes on with k held (task 041)", () => {
    const { port, session } = sessionPort(mn3gaMagneticSession());
    const h = (): NonNullable<ReturnType<NonNullable<typeof port.magnetic>>> => port.magnetic!()!;
    h().setK(TWO_ARM);
    h().choose(h().state().candidates.find((c) => c.momentParameters > 0)!.id);
    expect(() => h().continueToRefinement(true)).toThrow("k = (0, 0, 0.25) is commensurate (each component a fraction with denominator ≤ 12): it is held, never refined; k is refined only for an incommensurate k");
    h().continueToRefinement(false);
    expect(session().powderParams.some((p) => p.kind === "propagationK")).toBe(false);
  }, 30000);

  it("hands Continue's rows over with an incommensurate k free and the phase gauge held", () => {
    const { port, session } = sessionPort(mn3gaMagneticSession());
    const h = (): NonNullable<ReturnType<NonNullable<typeof port.magnetic>>> => port.magnetic!()!;
    h().setK([0, 0, 0.2317]);
    h().choose(h().state().candidates.find((c) => c.momentParameters > 0)!.id);
    h().continueToRefinement(true);
    const rows = session().powderParams.filter((p) => p.kind === "momentMode" || p.kind === "propagationK");
    expect(rows.filter((p) => p.label.includes("[phase gauge]")).map((p) => p.fixed)).toEqual([true]);
    expect(rows.filter((p) => p.kind === "propagationK" && !p.expression).every((p) => !p.fixed)).toBe(true);
    expect(rows.filter((p) => p.kind === "momentMode" && !p.label.includes("[phase gauge]")).every((p) => !p.fixed)).toBe(true);
  }, 30000);

  it("fits the moments through the page's compute client with the phase gauge held", async () => {
    const { client, fits } = recordingClient();
    const { port } = sessionPort(mn3gaMagneticSession(), undefined, { client });
    const h = (): NonNullable<ReturnType<NonNullable<typeof port.magnetic>>> => port.magnetic!()!;
    h().setK(TWO_ARM);
    h().choose(h().state().candidates.find((c) => c.momentParameters > 0)!.id);
    await h().refineMoments();
    // Refine moments runs as rounds (core/magnetic/momentsFit.ts): a moments step, then per round the scale and the
    // background with the moments held and a moments step again. It starts and ends on a moments step.
    expect(fits.length).toBeGreaterThanOrEqual(3);
    expect(fits.length % 2).toBe(1);
    fits.forEach((rows, i) => {
      const moments = rows.filter((p) => p.kind === "momentMode");
      const free = rows.filter((p) => !p.fixed && !p.expression);
      if (i % 2 === 0) {
        // A moments step: the phase gauge held, every other moment row free, and no nuclear row with them.
        expect(moments.filter((p) => p.label.includes("[phase gauge]")).map((p) => p.fixed)).toEqual([true]);
        expect(moments.filter((p) => !p.label.includes("[phase gauge]")).every((p) => !p.fixed)).toBe(true);
        expect(free.every((p) => p.kind === "momentMode")).toBe(true);
      } else {
        // The step between: the scale and the background, every moment row held.
        expect(moments.every((p) => p.fixed)).toBe(true);
        expect(free.length).toBeGreaterThan(0);
        expect(free.every((p) => p.kind === "scale" || p.kind === "background")).toBe(true);
      }
    });
  }, 60000);

  it("marks a group whose fit fails and ranks the rest", async () => {
    const { client } = recordingClient(true);
    const { port } = sessionPort(mn3gaMagneticSession(), undefined, { client });
    const h = (): NonNullable<ReturnType<NonNullable<typeof port.magnetic>>> => port.magnetic!()!;
    h().setK([0, 0, 0.5]);
    await h().rank("open", 0);
    const fitted = h().state().candidates.filter((c) => c.fit);
    expect(fitted.filter((c) => c.fit!.status === "failed")).toHaveLength(1);
    expect(fitted.filter((c) => c.fit!.status === "ok").length).toBeGreaterThan(1);
  }, 60000);

  it("ranks every index section that is open, the chosen group's among them", async () => {
    const { port } = sessionPort(mn3gaMagneticSession());
    const h = (): NonNullable<ReturnType<NonNullable<typeof port.magnetic>>> => port.magnetic!()!;
    h().setK([0, 0, 0.5]);
    // At the Z point of P6₃/mmc the 6₃ squares to an anti-translation: no group
    // closes on the whole little group, and the first section open is index 4.
    const lowest = Math.min(...h().state().candidates.map((c) => c.index));
    expect(lowest).toBe(4);
    const deeper = h().state().candidates.find((c) => c.index === 8 && c.momentParameters > 0)!;
    h().choose(deeper.id);
    await h().rank("open", 0);
    const ranked = h().state().candidates.filter((c) => c.fit);
    expect(ranked.some((c) => c.index === 4)).toBe(true);
    expect(ranked.some((c) => c.index === 8)).toBe(true);
    expect(ranked.every((c) => c.index === 4 || c.index === 8)).toBe(true);
  }, 120000);
});

describe("the ★ and the noise", () => {
  // A maximal group with one moment parameter, and an index-12 group inside it with three that fits a little lower.
  const reps = [
    { index: 2, classId: 0, above: [], candidate: { id: "maximal" } },
    { index: 12, classId: 1, above: [0], candidate: { id: "lower" } },
  ] as unknown as LatticeCandidate[];
  const dims = [1, 3];
  const entry = (wR: number, chi2?: number, dof?: number): RankEntry => ({ status: "ok", wR, values: {}, magnitudes: [], ...(chi2 !== undefined && dof !== undefined ? { chi2, dof } : {}) });

  it("keeps the maximal group when the lower one's extra moments fit the noise only", () => {
    // wR 5.00 → 4.98 %: beyond the old tie of 10⁻⁴, within the noise (χ² 1000 → 994 on 500 points).
    expect(bestRanked({ maximal: entry(0.05, 1000, 499), lower: entry(0.0498, 994, 497) }, reps, dims)?.id).toBe("maximal");
  });

  it("takes the lower group when its moments earn their place", () => {
    expect(bestRanked({ maximal: entry(0.05, 1000, 499), lower: entry(0.045, 810, 497) }, reps, dims)?.id).toBe("lower");
  });

  it("orders the fits within the noise top-down by containment, then index (the ≈ rows)", () => {
    // A maximal (index 4); B below A (index 8); C below none of them (index 12): B has its supergroup among the
    // fits within the noise, so it is the lower symmetry the data do not ask for and goes after C.
    const three = [
      { index: 4, classId: 0, above: [], candidate: { id: "A" } },
      { index: 8, classId: 1, above: [0], candidate: { id: "B" } },
      { index: 12, classId: 2, above: [], candidate: { id: "C" } },
    ] as unknown as LatticeCandidate[];
    const fits = { A: entry(0.05, 1000, 497), B: entry(0.05, 999.9, 495), C: entry(0.05, 999.8, 491) };
    expect(rankWithinNoise(fits, three, [3, 5, 9])).toEqual(["A", "C", "B"]);
  });

  it("falls back to the tie on a fit that reports no χ² (the mPDF's)", () => {
    expect(bestRanked({ maximal: entry(0.05), lower: entry(0.0498) }, reps, dims)?.id).toBe("lower");
    expect(bestRanked({ maximal: entry(0.05), lower: entry(0.04995) }, reps, dims)?.id).toBe("maximal");
  });

  describe("an exact powder tie (THY-58)", () => {
    // Two maximal groups of one index and one moment parameter: the top-down rule cannot split them.
    // "half" fits a hair lower but puts its moment on half the ions; "all" puts one on every ion.
    const pair = [
      { index: 4, classId: 0, above: [], candidate: { id: "all" } },
      { index: 4, classId: 1, above: [], candidate: { id: "half" } },
    ] as unknown as LatticeCandidate[];
    const lines = [2934.9, 1624.6, 156.97, 3.789, 466.14];
    const fit = (wR: number, l: readonly number[], carrying: number): RankEntry => ({ ...entry(wR, 1000 * wR / 0.05, 499), lines: l, coverage: { carrying, total: 6 } });
    const scaled = (f: number): number[] => lines.map((x, i) => (i === 0 ? x * f : x));

    it("puts the group with a moment on every ion first, and names the other indistinguishable by powder", () => {
      // The same pattern and wR to ~1e-13, as P_c-3m1 and P_c-6m2 on the synthetic Mn₃Ga page; "half" lower in the last digits.
      const fits = { all: fit(0.0029, lines, 6), half: fit(0.0029 * (1 - 4e-14), scaled(1 + 3e-13), 3) };
      expect(rankWithinNoise(fits, pair, [1, 1])).toEqual(["all", "half"]);
      expect(bestRanked(fits, pair, [1, 1])?.id).toBe("all");
      expect(powderTwins(fits, rankWithinNoise(fits, pair, [1, 1]), pair)).toEqual(["half"]);
    });

    it("keeps the wR order for a near-tie just above the tolerance, in the pattern or in the wR", () => {
      const patternApart = { all: fit(0.0029, lines, 6), half: fit(0.0029 * (1 - 4e-14), scaled(1 + 2e-9), 3) };
      expect(rankWithinNoise(patternApart, pair, [1, 1])).toEqual(["half", "all"]);
      expect(powderTwins(patternApart, rankWithinNoise(patternApart, pair, [1, 1]), pair)).toEqual([]);
      const wRApart = { all: fit(0.0029, lines, 6), half: fit(0.0029 * (1 - 2e-9), lines, 3) };
      expect(rankWithinNoise(wRApart, pair, [1, 1])).toEqual(["half", "all"]);
      expect(powderTwins(wRApart, rankWithinNoise(wRApart, pair, [1, 1]), pair)).toEqual([]);
    });

    it("takes the list's order between twins with a moment on as many ions", () => {
      const fits = { all: fit(0.0029, lines, 6), half: fit(0.0029 * (1 - 4e-14), lines, 6) };
      expect(rankWithinNoise(fits, pair, [1, 1])).toEqual(["all", "half"]);
    });

    it("leaves the top-down rule first: a twin of higher index stays below, still named; a subgroup reproducing the ★ is not", () => {
      const higher = [pair[0]!, { index: 8, classId: 1, above: [], candidate: { id: "half" } }] as unknown as LatticeCandidate[];
      const fits = { all: fit(0.0029, lines, 3), half: fit(0.0029 * (1 - 4e-14), lines, 6) };
      expect(rankWithinNoise(fits, higher, [1, 1])).toEqual(["all", "half"]);
      expect(powderTwins(fits, rankWithinNoise(fits, higher, [1, 1]), higher)).toEqual(["half"]);
      const subgroup = [pair[0]!, { index: 8, classId: 1, above: [0], candidate: { id: "half" } }] as unknown as LatticeCandidate[];
      expect(powderTwins(fits, rankWithinNoise(fits, subgroup, [1, 1]), subgroup)).toEqual([]);
    });
  });

  it("refines the nuclear scale with the moments at k = 0, and holds it elsewhere", async () => {
    // At k = 0 the magnetic peaks sit on the nuclear ones: a scale refined without the moments
    // has taken part of their intensity (on Mn₃Ga, 26–29 for a true 24.4, and every ★ wrong).
    const scaleFree = async (k: Vec3): Promise<boolean> => {
      const { client, fits } = recordingClient();
      const { port } = sessionPort(mn3gaMagneticSession(), undefined, { client });
      port.magnetic!()!.setK(k);
      await port.magnetic!()!.rank("open", 0);
      return fits.length > 0 && fits.every((f) => f.some((p) => p.kind === "scale" && !p.fixed));
    };
    expect(await scaleFree([0, 0, 0])).toBe(true);
    expect(await scaleFree([0, 0, 0.5])).toBe(false);
  }, 60000);
});

describe("one restart scheme", () => {
  it("the ranking is the restart loop: one fit per start, each without restarts of its own unless the fit keeps them", async () => {
    const s = mn3gaMagneticSession();
    const k: Vec3 = [0, 0, 0.5];
    const reps = candidatesOf(s.structure, k);
    const dims = momentParameters(s.structure, reps, ["Mn1"], k, { sameSite: true, magnitudes: false, flippedUnits: [] });
    const calls: (number | undefined)[] = [];
    const fit: MagneticFit = {
      agreementLabel: "wR",
      refine: async (_magnetic, params, _bindings, options) => {
        calls.push(options?.restarts);
        return { values: Object.fromEntries(params.map((p) => [p.id, p.value])), agreement: 0.1 };
      },
    };
    const ties = { sameSite: true, magnitudes: false as const, flippedUnits: [] };
    const results = await rankCandidates({
      reps, dims, scope: "open", open: firstOpen(reps), restarts: 3, fit, structure: s.structure,
      build: (ops) => buildFor(s.structure, k, ["Mn1"], ops, ties),
    });
    const ranked = Object.values(results).filter((e) => e.status === "ok").length;
    expect(ranked).toBeGreaterThan(1);
    expect(calls).toHaveLength(ranked * 4);
    expect(calls.every((r) => r === 0)).toBe(true);
    // A fit that keeps its own starts (the mPDF's) is asked for its default in each.
    calls.length = 0;
    await rankCandidates({
      reps, dims, scope: "open", open: firstOpen(reps), restarts: 3, fit: { ...fit, nestedStarts: true }, structure: s.structure,
      build: (ops) => buildFor(s.structure, k, ["Mn1"], ops, ties),
    });
    expect(calls).toHaveLength(ranked * 4);
    expect(calls.every((r) => r === undefined)).toBe(true);
  });

  const magnetic: MagneticModel = { id: "mag", structureId: "x", propagation: [[0, 0, 0]], moments: [] };

  it("refines the single crystal's moments with its own restarts, or as many as asked", async () => {
    const asked: unknown[] = [];
    const client = {
      refineMagneticSingleCrystalMultiStart: async (_spec: unknown, multiStart: { restarts?: number }) => {
        asked.push(multiStart.restarts);
        return { final: { parameters: {}, agreement: { rWeighted: 0.1 } } };
      },
    } as unknown as SingleCrystalCompute;
    const c = corundumPage();
    const m = singleCrystalPage(c.structure, c.dataset);
    await singleCrystalMomentFit(client, m, magnetic, [], []);
    await singleCrystalMomentFit(client, m, magnetic, [], [], { restarts: 0 });
    expect(asked).toEqual([8, 0]);
  });

});

describe("the step's state, as the panel keeps it", () => {
  /** A step over the magnetic Mn₃Ga page, its inputs as the workbench gives them; `set` changes them as a render would. */
  function stepOn(): { step: MagneticStep; set: (change: Partial<StepInputs>) => void; at: () => StepInputs } {
    const s = mn3gaMagneticSession();
    let at: StepInputs = {
      structure: refinedPhasesOf(s)[0]!,
      residualPeaks: residualPeaksOf(s, undefined),
      fit: powderMomentFit(new ComputeClient(), s, null),
      baselineAgreement: null,
      allowRefineK: true,
      fitContext: "data|all",
      preselect: null,
    };
    const step = new MagneticStep(() => at);
    return { step, at: () => at, set: (change) => { at = { ...at, ...change }; step.sync(); } };
  }
  const view = (step: MagneticStep): ReturnType<typeof stepView> => step.view();

  it("keeps the ranking when the page shows the model (the structure rebuilt, equal); drops it for another structure, window or k", async () => {
    const { step, set, at } = stepOn();
    step.setK([0, 0, 0.5]);
    await step.rank("open", 0);
    const ranked = Object.keys(view(step).rankResults).length;
    expect(ranked).toBeGreaterThan(1);
    // Show strips the model's rows, so the refined structure is made again, equal.
    set({ structure: structuredClone(at().structure) });
    expect(Object.keys(view(step).rankResults)).toHaveLength(ranked);
    set({ fitContext: "data|20–100" });
    expect(view(step).rankResults).toEqual({});
    // It does not come back with the window it ran on.
    set({ fitContext: "data|all" });
    expect(view(step).rankResults).toEqual({});
    await step.rank("open", 0);
    const st = at().structure;
    set({ structure: { ...st, sites: st.sites.map((x, i) => (i === 0 ? { ...x, position: [x.position[0], x.position[1], x.position[2] + 0.01] as Vec3 } : x)) } });
    expect(view(step).rankResults).toEqual({});
  }, 60000);

  it("reaches the truth through representation analysis at a non-abelian k ≠ 0, and fits it as the group list does (THY-36)", async () => {
    // Mn₃Ga's synthetic page: P6₃/mmc at k = (0,0,½), little co-group 6/mmm, small representations projective.
    const { step } = stepOn();
    step.setK([...MAGNETIC_TRUTH.k]);
    expect(view(step).irrepAnalysis).toBeNull(); // built only in its framework
    step.setFramework("irrep");
    const a = view(step).irrepAnalysis;
    if (!a || !a.available) throw new Error("no representation analysis");
    // Numbered in irrepOrder's order (THY-64): the truth's irrep, once "irrep 2 of 3" in the chain's order, is irrep 1.
    // (0, 0, ½) of P6₃/mmc is the A point (THY-73; was "k = (0, 0, 1/2) irrep n of 3").
    expect(a.terms.map((t) => [t.label, t.multiplicity, t.dim])).toEqual([
      ["A irrep 1 of 3", 1, 2], ["A irrep 2 of 3", 2, 2], ["A irrep 3 of 3", 3, 4],
    ]);
    // Irrep 1 along (a,a): the truth's group, the list's G1.
    const irrep1 = a.terms[0]!;
    step.setIrrepDirection(irrep1.label, irrep1.directions.findIndex((d) => d.symbol === "(a,a)"));
    const v = view(step);
    if (!v.combo || "failure" in v.combo) throw new Error("no isotropy subgroup");
    expect(v.combo.settingMatch?.identity.bnsNumber).toBe("164.90");
    expect(v.comboRepIdx).toBe(Number(MAGNETIC_TRUTH.id.slice(1)) - 1);
    const viaIrrep = await step.refineMoments();
    step.choose(v.comboRepIdx!);
    const viaList = await step.refineMoments();
    expect(viaIrrep).not.toBeNull();
    expect(viaIrrep!).toBeCloseTo(viaList!, 6);
  }, 60000);

  it("fits both domains of the truth's group alike: the powder line sums every member of its family (THY-58)", async () => {
    // The two P_c-3m1 domains fitted this page to wR 0.31 % and 29.6 % while each line was read at one member.
    const s = mn3gaMagneticSession();
    const structure = refinedPhasesOf(s)[0]!;
    const k: Vec3 = [...MAGNETIC_TRUTH.k];
    const lattice = magneticSubgroupLattice(structure.spaceGroup.operations, k);
    const truth = latticeRepresentatives(lattice)[Number(MAGNETIC_TRUTH.id.slice(1)) - 1]!;
    const domains = lattice.filter((m) => m.classId === truth.classId);
    expect(domains).toHaveLength(2);
    const options = { sameSite: true, magnitudes: false as const, flippedUnits: [] };
    const fit = powderMomentFit(null, s, null);
    const fits: Awaited<ReturnType<typeof fitMoments>>[] = [];
    const curves: number[][] = [];
    for (const d of domains) {
      const build = buildFor(structure, k, ["Mn1"], d.candidate.operations, options);
      fits.push(await fitMoments(fit, build));
      // The magnetic curve at the truth's moment, on the page's own profile.
      const model = applyMagneticMoments(build.magnetic, build.bindings, Object.fromEntries(build.params.map((p) => [p.id, MAGNETIC_TRUTH.moment])));
      curves.push(magneticComponentCurve(structure, model, s.pattern, s.powderParams, s.powderBindings, s.powderProfile));
    }
    const top = Math.max(...curves[0]!);
    expect(top).toBeGreaterThan(0);
    expect(Math.max(...curves[0]!.map((y, i) => Math.abs(y - curves[1]![i]!)))).toBeLessThan(1e-9 * top);
    expect(Math.abs(fits[0]!.agreement! - fits[1]!.agreement!)).toBeLessThan(1e-9 * fits[0]!.agreement!);
    // At the noise of the data, at the truth's moment.
    expect(fits[0]!.agreement!).toBeLessThan(0.005);
    for (const f of fits) expect(Math.abs(Object.values(f.values)[0]!)).toBeCloseTo(MAGNETIC_TRUTH.moment, 2);
  }, 60000);

  it("keeps each step's derived values while another step on another structure renders (the hidden powder page beside the PDF page)", () => {
    const a = stepOn();
    const b = stepOn();
    // Another structure object, as the powder and PDF pages each hold their own.
    b.set({ structure: structuredClone(b.at().structure) });
    const repsA = view(a.step).reps;
    const repsB = view(b.step).reps;
    expect(repsB).not.toBe(repsA);
    // Shared slots made these two evict each other, re-enumerating the subgroup lattice on every render.
    expect(view(a.step).reps).toBe(repsA);
    expect(view(b.step).reps).toBe(repsB);
  });

  it("drops the per-peak picks with a new criterion, and keeps those of the peaks still detected", () => {
    const { step, set, at } = stepOn();
    const rows = view(step).rows;
    expect(rows.length).toBeGreaterThan(2);
    step.setOverride(rows[0]!.key, false);
    step.setCriteria({ minSig: 4 });
    expect(step.state().overrides).toEqual({});
    step.setOverride(rows[0]!.key, false);
    step.setOverride(rows[1]!.key, false);
    set({ residualPeaks: at().residualPeaks.filter((p) => Math.abs(p.d - rows[1]!.d) > 1e-6) });
    expect(step.state().overrides).toEqual({ [rows[0]!.key]: false });
  });

  it("keeps the k-search's candidates for the peaks it ran on", () => {
    const { step } = stepOn();
    step.search();
    expect(view(step).results?.length).toBeGreaterThan(0);
    const first = view(step).rows.find((r) => r.included)!;
    step.setOverride(first.key, false);
    expect(view(step).results).toBeNull();
    step.setOverride(first.key, true);
    expect(view(step).results).toBeNull();
  });

  it("starts a ranked group from its fitted moments, and keeps an amplitude through a rebuild of the same model", async () => {
    const { step } = stepOn();
    step.setK([0, 0, 0.5]);
    await step.rank("open", 0);
    const v = view(step);
    const g2 = v.reps[1]!;
    step.choose(1);
    const entry = view(step).rankResults[g2.candidate.id]!;
    expect(entry.status).toBe("ok");
    for (const p of view(step).build!.params) expect(step.state().amps[p.id]).toBeCloseTo(entry.values[p.id]!, 12);
    const id = view(step).build!.params[0]!.id;
    step.setAmp(id, 1.7);
    step.setIons(["Mn1"]);
    expect(step.state().amps[id]).toBe(1.7);
    // A second click on the chosen row clears the choice.
    step.choose(null);
    expect(step.state().chosen).toBeNull();
  }, 60000);

  it("opens on a model: its k, its group chosen, its amplitudes fitted to its moments", () => {
    const { step, set, at } = stepOn();
    const k: Vec3 = [0, 0, 0.5];
    const reps = candidatesOf(at().structure, k);
    const build = buildFor(at().structure, k, ["Mn1"], reps[1]!.candidate.operations, { sameSite: true, magnitudes: false, flippedUnits: [] });
    const model = applyMagneticMoments(build.magnetic, build.bindings, Object.fromEntries(build.params.map((p) => [p.id, 2.5])));
    set({ preselect: model });
    expect(step.state().k).toEqual(k);
    expect(step.state().chosen).toBe(1);
    expect(step.state().open.has(reps[1]!.index)).toBe(true);
    for (const p of view(step).build!.params) expect(view(step).resolvedAmps[p.id]).toBeCloseTo(2.5, 6);
  });

  it("a moment typed after Refine moments has no esd of it until the next fit; the others keep theirs (#281)", async () => {
    const { step } = stepOn();
    step.setK([0, 0, 0.5]);
    step.choose(1);
    expect(await step.refineMoments()).not.toBeNull();
    const ids = view(step).build!.params.map((p) => p.id).filter((id) => view(step).fitRounds?.esd[id] !== undefined);
    expect(ids.length).toBeGreaterThan(0);
    const [id] = ids;
    const before = { ...view(step).fitRounds!.esd };
    step.setAmp(id!, step.state().amps[id!]! + 1);
    expect(view(step).fitRounds!.esd[id!]).toBeUndefined();
    for (const other of ids.slice(1)) {
      if (!view(step).build!.params.find((p) => p.id === other)?.expression?.includes(id!)) expect(view(step).fitRounds!.esd[other]).toBe(before[other]);
    }
    // The fit's wR stays: only the esd goes.
    expect(view(step).fitWR).not.toBeNull();
  }, 60000);

  it("a moment typed back to exactly its fitted value has its esd again (#281 round 2)", async () => {
    const { step } = stepOn();
    step.setK([0, 0, 0.5]);
    step.choose(1);
    expect(await step.refineMoments()).not.toBeNull();
    const id = view(step).build!.params.map((p) => p.id).find((x) => view(step).fitRounds?.esd[x] !== undefined)!;
    const [fitted, esd] = [step.state().amps[id]!, view(step).fitRounds!.esd[id]];
    step.setAmp(id, fitted + 0.4);
    expect(view(step).fitRounds!.esd[id]).toBeUndefined();
    step.setAmp(id, fitted);
    expect(view(step).fitRounds!.esd[id]).toBe(esd);
  }, 60000);

  it("drops the moments fit's readout for good when the group or the data change", async () => {
    const { step, set } = stepOn();
    step.setK([0, 0, 0.5]);
    step.choose(1);
    expect(await step.refineMoments()).not.toBeNull();
    expect(view(step).fitWR).not.toBeNull();
    step.choose(2);
    step.choose(1);
    expect(view(step).fitWR).toBeNull();
    await step.refineMoments();
    set({ fitContext: "other data|all" });
    expect(view(step).fitWR).toBeNull();
  }, 60000);
});
