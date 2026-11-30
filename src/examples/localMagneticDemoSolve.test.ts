import { describe, it, expect } from "vitest";
import { parseCif } from "@/parsers/cif";
import { parseInstrumentParameters } from "@/parsers/instrument";
import { parseGsasHistogramPattern } from "@/parsers/gsasHistogram";
import { dFromTof } from "@/core/diffraction/instrument";
import { buildPowderSpec } from "@/app/powderSpec";
import { CORRECTION_KINDS } from "@/core/diffraction/corrections";
import type { ParameterKind } from "@/core/refinement/types";
import { buildPowderProblem, powderCurves } from "@/core/workflow/powder";
import { refineStaged } from "@/core/refinement/staged";
import { refine } from "@/core/refinement/engine";
import { DEFAULT_STAGE_KINDS, stagesFromKindGroups } from "@/core/workflow/structureRefinement";
import { detectExtraPeaks, annotateExtraPeaks } from "@/core/magnetic/extraPeaks";
import { applyParameters } from "@/core/workflow/apply";
import { generateReflections } from "@/core/diffraction/reflections";
import { searchPropagationVector } from "@/core/magnetic/kSearch";
import { magneticSubgroupLattice, latticeRepresentatives } from "@/core/magnetic/subgroupLattice";
import { buildMagneticPowderProblem } from "@/core/workflow/magneticPowder";
import { propagationKParameters } from "@/core/magnetic/refinableK";
import { magneticIonCandidates } from "@/core/magnetic/magneticIons";
import { applyMagneticMoments } from "@/core/workflow/magnetic";
import { momentCartesian } from "@/core/magnetic/moment";
import { formatMagneticSymbol } from "@/core/magnetic/bnsOg";
import { buildFor, fitRows, momentParameters, rankCandidates, type MagneticFit } from "@/app/magneticStep";
import { noiseOf, RANK_RESTARTS } from "@/core/magnetic/momentRestarts";
import { runMomentsFit } from "@/core/magnetic/momentsFit";
import { withinNoiseOfBest } from "@/core/diagnostics/hamilton";
import { RANK_NOISE_ALPHA } from "@/core/diagnostics/thresholds";
import { fCritical } from "@/core/math/fDistribution";
import type { SymmetryOperation } from "@/core/crystal/types";
import { dataExists, readData, DATA_DIR, LOCAL_DATA, LOCAL_REFERENCES } from "@/testSupport/data";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { localMagneticDemoFiles } from "@/examples/localMagneticDemo";
import type { Vec3 } from "@/core/math/types";

/**
 * PROVENANCE of the LOCAL magnetic demo (`localMagneticDemo.ts`): the numbers
 * it opens on are produced HERE, by the app's own machinery, from the ordered
 * bank-3 POWGEN histogram of the local magnetic TOF dataset — never typed in by
 * hand. The result is written to `data/` (`LOCAL_DATA.magneticTofSolution`), which stays
 * in the git-ignored data folder with the unpublished histogram it derives
 * from; the demo reads it from there at runtime.
 *
 *   1. nuclear staged refinement of the 100 K model against the 6 K data
 *      (scale → background → cell → TOF profile → ADP → positions);
 *   2. residual-peak detection + k-search (must find the reference k, from
 *      data/local-references.json);
 *   3. every magnetic subgroup candidate of the little group of k is refined
 *      with the nuclear model held fixed — the magnetic page's own "Rank
 *      candidates" (rankCandidates, with its restarts) — and the group chosen
 *      top-down: the maximal group with the fewest moment parameters among
 *      those within the noise of the best fit, by Hamilton's test at 5 %
 *      (topDownGroup below states N, m and b);
 *   4. the magnetic refinement of the chosen candidate, as the page's Refine
 *      moments runs it (core/magnetic/momentsFit.ts): the moments (and
 *      k's components where the little group lets k move) with every nuclear
 *      row held, then the scale and the background with the moments held,
 *      then the moments again, until they settle; it ends on a moments step.
 *      The nuclear structure of step 1 is the fixed reference: the cell, the
 *      instrument terms, the positions, ADPs and occupancies stay at their
 *      nuclear values. The scale and the background do not: the nuclear-only
 *      fit of step 1 took up magnetic intensity in them, and a moment fitted
 *      against those is too small (docs/reports/2026-11-19-moments-alternation.md).
 *      The converged values are written to the solution file (and echoed as JSON).
 *
 * Slow (minutes) and needs the git-ignored data/ folder, so it runs only with
 * LOCAL_MAGNETIC_SOLVE=1. Ordinary CI never executes it.
 * LOCAL_MAGNETIC_SOLVE=dry runs it and writes nothing: the solution file stays
 * as it is.
 */

const CIF = `${LOCAL_DATA.magneticTof}/structure_100K.cif`;
const INST = `${LOCAL_DATA.magneticTof}/instrument_bank3.instprm`;
const GSA = `${LOCAL_DATA.magneticTof}/PG3_powder_6K.gsa`;
const has = !!process.env.LOCAL_MAGNETIC_SOLVE && !!LOCAL_REFERENCES?.magneticTof && dataExists(CIF) && dataExists(INST) && dataExists(GSA);
/** Run the solve and leave the solution file alone. */
const DRY = process.env.LOCAL_MAGNETIC_SOLVE === "dry";
const K: Vec3 = LOCAL_REFERENCES?.magneticTof?.k ?? [0, 0, 0];

describe.skipIf(!has)("local magnetic demo — solve the magnetic structure with the app's own tools", () => {
  it("nuclear refinement → k-search → candidate ranking → magnetic refinement (moments in rounds with the scale and the background, the nuclear structure held)", { timeout: 40 * 60 * 1000 }, async () => {
    const structure = parseCif(readData(CIF), "local");
    const instrument = parseInstrumentParameters(readData(INST));
    if (instrument.kind !== "tof") throw new Error("bank-3 instprm should be TOF");
    const pattern = parseGsasHistogramPattern(readData(GSA), "local-powder", "ordered bank 3", { radiation: { kind: "neutron-tof" } });
    const dArr = pattern.points.map((p) => dFromTof(instrument, p.x));
    console.log(`[local] ${pattern.points.length} pts · TOF ${pattern.points[0]!.x.toFixed(0)}–${pattern.points[pattern.points.length - 1]!.x.toFixed(0)} µs · d ${Math.min(...dArr).toFixed(3)}–${Math.max(...dArr).toFixed(3)} Å`);

    // 1. Nuclear staged refinement. The stage plan unlocks kind-groups in
    // order; every structural / profile / microstructure row is sent as
    // unlockable except occupancy, the Gaussian U and the TOF calibration.
    // sig-q stays at its .instprm calibration too: it is the σ² term linear in
    // d (GSAS-II getTOFsig), and over this bank's d range it is not separable
    // from sig-0 and the isotropic Mustrain (∝ d²). Freed with them, both
    // esds exceed their values (ρ(sig-0, sig-q) ≈ −0.98), the pair drifts
    // along that direction, and the stage guard rejects the positions stage.
    const spec = buildPowderSpec(structure, pattern, instrument, true, 6, { positions: true, adp: true });
    const unlock = new Set<ParameterKind>([
      "positionShift", "bIso", "uAniso", "poRatio", ...CORRECTION_KINDS,
      "peakWidth", "profileV", "profileW", "profileX", "profileY", "asymSL", "asymHL", "zeroShift", "tofProfile",
      "stephensStrain", "anisoSizePerp", "anisoSizePar", "mustrainIso",
      // An instrument file's profile is held as the instrument's (its rows tofFileProfile); the sample's
      // Lorentzian rows beside it are what the profile stage refines (DEFAULT_STAGE_KINDS).
      "tofSampleLorentz", "tofSampleSize",
    ]);
    const heldAtCalibration = new Set(["tof_sigQ"]);
    const t0 = Date.now();
    const staged = refineStaged(
      spec.params.map((p) => (unlock.has(p.kind) && !heldAtCalibration.has(p.id) ? { ...p, fixed: false } : p)),
      (params) => buildPowderProblem(structure, pattern, params, spec.bindings, spec.profile),
      stagesFromKindGroups(DEFAULT_STAGE_KINDS),
      { maxIterations: 12 },
    );
    const nuclear = staged.parameters;
    const nuclearWr = staged.final?.agreement.rWeighted ?? NaN;
    console.log(`[local] nuclear staged: wR ${(100 * nuclearWr).toFixed(2)}% · ${staged.stages.map((s) => `${s.name} ${(100 * (s.result.agreement.rWeighted ?? 0)).toFixed(1)}%`).join(" → ")} · ${((Date.now() - t0) / 1000).toFixed(0)} s`);
    expect(Number.isFinite(nuclearWr)).toBe(true);

    // 2. Residual peaks → k-search, exactly as the magnetic page does it: peaks
    //    ≥ 3σ, annotated against the nuclear reflections, included when I/σ ≥ 5
    //    and off any nuclear position, significance-weighted (capped at 20).
    const curves = powderCurves(structure, pattern, nuclear, spec.bindings, spec.profile);
    const sigma = pattern.points.map((p) => p.sigma!);
    const detected = detectExtraPeaks(dArr, curves.yObs, curves.yCalc, { pointSigma: sigma, minSignificance: 3, limit: 24 });
    const applied = applyParameters(structure, spec.bindings, Object.fromEntries(nuclear.map((p) => [p.id, p.value]))).model;
    const nuclearRefl = generateReflections(applied.cell, applied.spaceGroup, 0.9, 25).map((r) => ({ d: r.d, hkl: `${r.h} ${r.k} ${r.l}`, phaseLabel: "nuclear" }));
    const peaks = annotateExtraPeaks(detected, nuclearRefl);
    const included = peaks.filter((p) => (p.significance ?? Infinity) >= 5 && !p.nearNuclear);
    const kCands = searchPropagationVector(structure.cell, included.map((p) => p.d), {
      tolerance: 0.02, maxQ: 0, weights: included.map((p) => Math.min(p.significance ?? 1, 20)),
    });
    console.log(`[local] residual peaks: ${peaks.length} detected · ${included.length} included (I/σ ≥ 5, off nuclear) · ${peaks.filter((p) => p.nearNuclear).length} at nuclear positions`);
    console.log(`[local] peaks d/Å (I/σ): ${peaks.map((p) => `${p.d.toFixed(3)}(${(p.significance ?? 0).toFixed(1)}${p.nearNuclear ? "·nuc" : ""})`).join(" ")}`);
    console.log(`[local] top k: ${kCands.slice(0, 6).map((c) => `${c.label} ${c.matched}/${c.total} rmsd ${c.rmsd.toFixed(4)} score ${c.score.toFixed(3)}`).join(" | ")}`);
    const kRank = kCands.findIndex((c) => c.k[0] === K[0] && c.k[1] === K[1] && c.k[2] === K[2]);
    console.log(`[local] k = (${K.join(" ")}) ranks #${kRank + 1} from the nuclear-fit residual (the 6 K − 100 K difference analysis in realLocalMagnetic.test.ts puts it first)`);

    // 3. Rank every candidate magnetic group at k against the data, the nuclear
    //    model held: the page's own ranking (rankCandidates — each group fitted
    //    from its seeds and from RANK_RESTARTS kicked starts, the lowest wR
    //    kept) of the page's moment model (buildFor: the co-located ions of the
    //    mixed site share one moment), through the page's in-thread fit.
    const ions = magneticIonCandidates(structure).map((i) => i.siteLabel);
    console.log(`[local] magnetic ions: ${ions.join(", ")}`);
    const reps = latticeRepresentatives(magneticSubgroupLattice(structure.spaceGroup.operations, K));
    const dims = momentParameters(structure, reps, ions, K, { sameSite: true, magnitudes: false, flippedUnits: [] });
    const buildOf = (ops: readonly SymmetryOperation[]) => buildFor(structure, K, ions, ops, { sameSite: true, magnitudes: false, flippedUnits: [] });
    const nuclearFixed = nuclear.map((p) => ({ ...p, fixed: true }));
    const fit: MagneticFit = {
      agreementLabel: "wR",
      refine: async (magnetic, momentParams, momentBindings) => {
        const res = refine(buildMagneticPowderProblem(structure, magnetic, pattern, [...nuclearFixed, ...momentParams], [...spec.bindings, ...momentBindings], spec.profile), { maxIterations: 20 });
        const values: Record<string, number> = {};
        for (const p of momentParams) values[p.id] = res.parameters[p.id] ?? p.value;
        return { values, agreement: res.agreement.rWeighted ?? null, ...noiseOf(res) };
      },
    };
    const t1 = Date.now();
    const results = await rankCandidates({ structure, reps, dims, scope: "all", open: new Set(), build: buildOf, fit });
    const ranked: Ranked[] = [];
    for (const rep of reps) {
      const e = results[rep.candidate.id];
      if (e?.status !== "ok" || e.wR == null || e.chi2 === undefined || e.dof === undefined) continue;
      const build = buildOf(rep.candidate.operations);
      // The page's label: the group in its magnetic cell, type IV at this k
      // (the anti-translation the k gives the doubled cell).
      const std = rep.candidate.standard ?? rep.settingMatch?.identity;
      ranked.push({
        id: rep.candidate.id,
        label: std ? `${formatMagneticSymbol(std.bnsSymbol)} BNS ${std.bnsNumber}` : rep.candidate.label,
        index: rep.index,
        parameters: fitRows(build).filter((p) => !p.fixed).length,
        wR: e.wR, chi2: e.chi2, dof: e.dof, values: e.values,
        moments: e.magnitudes.map((m) => `${m.label} ${m.value.toFixed(2)}`).join(", "),
        ops: rep.candidate.operations.map((o) => ({ xyz: o.xyz, timeReversal: (o.timeReversal ?? 1) as 1 | -1 })),
      });
    }
    console.log(`[local] ranked ${ranked.length} groups (${RANK_RESTARTS} restarts each) in ${((Date.now() - t1) / 1000).toFixed(0)} s`);
    const { chosen, equivalent, tests } = topDownGroup(ranked, RANK_NOISE_ALPHA);
    for (const r of [...ranked].sort((a, b) => a.chi2 - b.chi2)) {
      const t = tests.get(r.id);
      console.log(`[local]   ${r.label} (index ${r.index}, m = ${r.parameters} moment parameters; the page counts ${dims[reps.findIndex((x) => x.candidate.id === r.id)]}): wR ${(100 * r.wR).toFixed(3)}% · χ² ${r.chi2.toFixed(1)}, ν = N − m = ${r.dof} · |M| ${r.moments}${t ? ` · vs the best: b = ${t.b}, F = ${t.F.toFixed(2)} (F_crit ${t.Fcrit.toFixed(2)}), R = ${t.R.toFixed(5)} (R_crit ${t.Rcrit.toFixed(5)}) → ${t.F > t.Fcrit ? "worse beyond the noise" : "within the noise"}` : " · the best χ²"}`);
    }
    console.log(`[local] baseline nuclear wR ${(100 * nuclearWr).toFixed(2)}% · Hamilton at α = ${RANK_NOISE_ALPHA}, N = ${ranked[0]!.dof + ranked[0]!.parameters} points: ${equivalent.length} group(s) within the noise of the best (${equivalent.map((r) => r.label).join("; ")}) → top-down: ${chosen.label} (index ${chosen.index}, m = ${chosen.parameters})`);
    const best = chosen;
    // The reference's group (data/local-references.json, the one the demo test checks): a maximal candidate. A
    // nuclear fit that stops short hands the ranking a lower-symmetry group, so the solve stops here rather than
    // write it.
    const refDemo = LOCAL_REFERENCES!.magneticTof!.demo;
    expect(chosen.index).toBe(refDemo.candidateIndex);
    expect(chosen.label).toBe(`${refDemo.bnsSymbol} BNS ${refDemo.bnsNumber}`);

    // 4. The magnetic refinement of the chosen candidate, as the page's Refine
    //    moments runs it: rounds of the magnetic rows (every nuclear row held)
    //    and of the scale and the background (the magnetic rows held), ending
    //    on a moments step. The cell, the instrument terms, the positions, ADPs
    //    and occupancies stay at their nuclear values; no step frees a magnetic
    //    and a nuclear row together. k's free components refine with the
    //    moments where the little group lets k move (a k at a zone-boundary
    //    point has none).
    const bestBuild = buildOf(best.ops.map((o) => ({ ...parseXyz(o.xyz), timeReversal: o.timeReversal })));
    const kRows = propagationKParameters(structure, bestBuild.magnetic);
    console.log(`[local] k rows: ${kRows.params.length > 0 ? kRows.params.map((p) => p.id).join(", ") : `none — ${kRows.notes.join("; ")}`}`);
    const magneticRows = [...fitRows(bestBuild, best.values), ...kRows.params.map((p) => ({ ...p, fixed: !!p.expression }))];
    const finalParams = [...nuclearFixed, ...magneticRows];
    const free = finalParams.filter((p) => !p.fixed).map((p) => p.id);
    expect(free.length).toBeGreaterThan(0);
    expect(free.every((id) => magneticRows.some((p) => p.id === id))).toBe(true);
    // The moments fit decides its own rows: the free magnetic rows in a moments step, the scale and the background between.
    const rounds = await runMomentsFit({
      rows: finalParams, magnetic: bestBuild.magnetic,
      fit: (rows, options) => refine(buildMagneticPowderProblem(structure, bestBuild.magnetic, pattern, rows, [...spec.bindings, ...bestBuild.bindings, ...kRows.bindings], spec.profile), options),
    });
    if (rounds.cancelled) throw new Error("the rounds were cancelled");
    const reRefined = Object.keys(rounds.reRefined);
    const fitted = rounds.result;
    const finalValues: Record<string, number> = {};
    for (const p of finalParams) finalValues[p.id] = rounds.values[p.id] ?? p.value;
    // The nuclear structure is the reference the moments are measured against: of the nuclear rows only the scale and the background moved.
    for (const p of nuclear) if (!reRefined.includes(p.id)) expect(finalValues[p.id], p.id).toBe(p.value);
    expect(rounds.settled).toBe(true);
    console.log(`[local] rounds: ${rounds.rounds}, last shift ${rounds.lastShiftOverEsd.toFixed(3)} esd · re-refined ${reRefined.join(", ")}`);
    const finalWr = fitted.agreement.rWeighted ?? NaN;
    const finalMag = applyMagneticMoments(bestBuild.magnetic, bestBuild.bindings, finalValues);
    const esd = fitted.esd ?? {};
    // |M| of the tied cations and its esd, from the free rows' esds and their
    // correlation where the fit reports one (|ρ| below the report's floor is taken as 0).
    const sizeOf = (v: Record<string, number>) => Math.hypot(...momentCartesian(structure.cell, applyMagneticMoments(bestBuild.magnetic, bestBuild.bindings, v).moments[0]!));
    const size = sizeOf(finalValues);
    const grad = free.map((id) => {
      const h = 1e-4 * Math.max(1, Math.abs(finalValues[id]!));
      return (sizeOf({ ...finalValues, [id]: finalValues[id]! + h }) - size) / h;
    });
    const correlations = [...(fitted.diagnostics?.highCorrelations ?? []), ...(fitted.diagnostics?.moderateCorrelations ?? [])];
    const rho = (a: string, b: string) => (a === b ? 1 : correlations.find((c) => (c.parameterIdA === a && c.parameterIdB === b) || (c.parameterIdA === b && c.parameterIdB === a))?.coefficient ?? 0);
    let sizeVar = 0;
    free.forEach((a, i) => free.forEach((b, j) => { sizeVar += grad[i]! * grad[j]! * (esd[a] ?? NaN) * (esd[b] ?? NaN) * rho(a, b); }));
    const sizeEsd = Math.sqrt(sizeVar);
    console.log(`[local] magnetic refinement (free in the moments steps: ${free.join(", ")}; the scale and the background between them): wR ${(100 * finalWr).toFixed(3)}% GoF ${(fitted.agreement.goodnessOfFit ?? NaN).toFixed(2)} (${fitted.status}) · ranked ${(100 * best.wR).toFixed(3)}% · |M| ${size.toFixed(3)}(${sizeEsd.toFixed(3)}) µB`);
    console.log(`[local] moments: ${free.map((id) => `${id} ${finalValues[id]!.toFixed(3)}±${(esd[id] ?? NaN).toFixed(3)}`).join(" · ")} · components per site: ${finalMag.moments.map((m) => `${m.siteLabel} (${m.components.map((c) => c.toFixed(3)).join(", ")})`).join(" ")} · correlations reported: ${correlations.map((c) => `${c.parameterIdA}~${c.parameterIdB} ${c.coefficient.toFixed(2)}`).join(", ") || "none"}`);
    const solution = {
      k: K,
      group: best.label,
      ops: best.ops,
      ions,
      backgroundTerms: 6,
      params: Object.fromEntries(Object.entries(finalValues).map(([k, v]) => [k, Number(v.toPrecision(10))])),
      /** The rows the moments steps refined: the magnetic parameters only (the moments, and k's free components). */
      free,
      /** The nuclear rows the rounds re-refined with the magnetic model, between the moments steps: the scale and the background. */
      reRefined,
      rounds: rounds.rounds,
      nuclearWr: Number(nuclearWr.toPrecision(6)),
      /** wR of the magnetic refinement (the last moments step of the rounds). */
      magneticWr: Number(finalWr.toPrecision(6)),
      /** |M| (µB) of the tied cations and its esd: the demo test checks the demo carries it. */
      moment: Number(size.toPrecision(6)),
      momentEsd: Number(sizeEsd.toPrecision(3)),
      selection: { test: "Hamilton (F on χ²)", alpha: RANK_NOISE_ALPHA, observations: best.dof + best.parameters },
      withinNoise: equivalent.map((r) => r.label),
      ranking: ranked.map((r) => ({
        label: r.label, index: r.index, parameters: r.parameters, wR: Number(r.wR.toPrecision(6)),
        chi2: Number(r.chi2.toPrecision(8)), dof: r.dof, moments: r.moments,
      })),
      solvedAt: new Date().toISOString(),
    };
    const out = resolve(DATA_DIR, localMagneticDemoFiles(LOCAL_DATA).solution);
    if (DRY) console.log(`[local] dry run: ${out} is left as it is`);
    else {
      writeFileSync(out, JSON.stringify(solution, null, 2) + "\n");
      console.log(`[local] solution written to ${out}`);
    }
    console.log("[local-json] " + JSON.stringify(solution));
    expect(finalWr).toBeLessThan(nuclearWr);
    // The ranking fitted the same free rows from the same nuclear model: the final step converges it, never above it.
    expect(finalWr).toBeLessThanOrEqual(best.wR * (1 + 1e-6));
  });
});

/** One ranked group: its moments-only fit and the moment parameters it refined. */
interface Ranked {
  readonly id: string;
  readonly label: string;
  /** Index in the parent group (2 = maximal). */
  readonly index: number;
  /** The moment rows the fit refined (m): a mixed site's tied ions count once, a split orbit twice. */
  readonly parameters: number;
  readonly wR: number;
  readonly chi2: number;
  /** ν = N − m: the points the fit weighs less the rows it refined. */
  readonly dof: number;
  readonly values: Record<string, number>;
  readonly moments: string;
  readonly ops: { xyz: string; timeReversal: 1 | -1 }[];
}

interface HamiltonTest {
  /** The extra moment parameters of the best fit (at least 1). */
  readonly b: number;
  readonly F: number;
  readonly Fcrit: number;
  /** wR ratio and Hamilton's critical ratio √(1 + b/ν · F_crit). */
  readonly R: number;
  readonly Rcrit: number;
}

/**
 * The magnetic group, top-down (magnetic-analysis, Stage 2), with a
 * significance test for every extra parameter.
 *
 * Landau theory prefers a maximal group (one irrep), and a powder often
 * cannot tell a maximal group from its subgroups: a subgroup that contains
 * the maximal group's moment arrangement as a special case reaches the same
 * wR with its extra moment parameters at no use. Lowest wR alone hands those
 * parameters the win on round-off, or on a misfit of the nuclear model they
 * happen to absorb. So a group with more parameters is
 * chosen only when the data require it: by Hamilton's test (W. C. Hamilton,
 * Acta Cryst. 18 (1965) 502), in its F form on χ² — for the R-factor ratio
 * R = wR_f/wR_best of fits to the same points with the same weights,
 * R² − 1 = (χ²_f − χ²_best)/χ²_best, so R > R(b, ν, α) = √(1 + b/ν·F(α; b, ν))
 * exactly when F = (χ²_f − χ²_best)/b / (χ²_best/ν) > F(α; b, ν). Here N is
 * the points with weight, m the moment rows the fit refines (the nuclear
 * model is held, as the page ranks), ν = N − m of the best fit, b its extra
 * moment parameters over the group tested (at least 1: a group with as many
 * parameters is within the noise when its χ² is above the best's by less
 * than one parameter's worth), and α = RANK_NOISE_ALPHA (5 %).
 *
 * This is core/diagnostics/hamilton.ts's `withinNoiseOfBest`, the page's own
 * test, and the page's order among the fits within the noise: the lowest
 * index (a maximal group first), then the fewest moment parameters, then wR.
 * Both count a group's parameters as the rows its fit refines (fitRows; the
 * page's `momentParameters` since THY-37), not the allowed directions summed
 * over the co-located ions of a mixed site, which made b several times too
 * large.
 *
 * The test assumes independent errors. Powder residuals are serially
 * correlated, and a GoF well above 1 says the model misses more than noise,
 * so N points overstate the information: a difference the test calls
 * significant may not be, never the reverse. It errs toward the lower
 * symmetry; a group it keeps within the noise is a safe call.
 */
function topDownGroup(ranked: readonly Ranked[], alpha: number): { chosen: Ranked; equivalent: Ranked[]; tests: Map<string, HamiltonTest> } {
  const within = withinNoiseOfBest(ranked.map((r) => ({ id: r.id, chi2: r.chi2, dof: r.dof, parameters: r.parameters })), alpha);
  const best = ranked.reduce((a, r) => (r.chi2 < a.chi2 ? r : a));
  const noise = best.chi2 / best.dof;
  const tests = new Map<string, HamiltonTest>();
  for (const r of ranked) {
    if (r === best) continue;
    const b = Math.max(1, best.parameters - r.parameters);
    const Fcrit = fCritical(alpha, b, best.dof);
    tests.set(r.id, { b, F: (r.chi2 - best.chi2) / b / noise, Fcrit, R: r.wR / best.wR, Rcrit: Math.sqrt(1 + (b / best.dof) * Fcrit) });
  }
  const equivalent = ranked.filter((r) => within.has(r.id)).sort((a, b) => a.index - b.index || a.parameters - b.parameters || a.wR - b.wR);
  return { chosen: equivalent[0]!, equivalent, tests };
}

import { parseSymmetryOperation } from "@/core/crystal/symmetry";
function parseXyz(xyz: string): ReturnType<typeof parseSymmetryOperation> {
  return parseSymmetryOperation(xyz);
}
