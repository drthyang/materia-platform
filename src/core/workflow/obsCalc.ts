/**
 * Per-reflection observed vs calculated integrated intensities for a powder
 * pattern (the data behind an F_obs vs F_calc plot).
 *
 * Powder intensities overlap, so |F_obs| is not measured directly — it is
 * *apportioned* from the observed profile. Two decompositions are offered:
 *
 *  - **Rietveld** (default): weight the partition by the *calculated* peak
 *    intensities, I_obs(k) = Σᵢ [ Sₖ·I_calc(k) / Σⱼ Sⱼ·I_calc(j) ]·(y_obs−bkg).
 *    Exact and cheap, but model-BIASED: overlapping reflections are pulled onto
 *    the F_obs = F_calc line (a perfect fit trivially gives I_obs = I_calc), so
 *    the plot flatters the model.
 *  - **Le Bail**: partition by the peak SHAPES with FREE intensities, seeded
 *    EQUAL (not from I_calc) and iterated to self-consistency,
 *    I_obs(k) ← Σᵢ [ Sₖ·I_obs(k) / Σⱼ Sⱼ·I_obs(j) ]·(y_obs−bkg). Structure-
 *    INDEPENDENT, so a wrong |F_calc| shows up as a genuine off-diagonal point.
 *    (Exactly coincident reflections still can't be separated — Le Bail splits
 *    them by profile alone, which for identical profiles is an even split.)
 *
 * `Sₖ` is the model's own peak profile (accurate, d-dependent), not a simplified
 * single-FWHM approximation. Returns intensities; |F| ∝ √I.
 */

import type { StructureModel } from "@/core/crystal/types";
import type { PowderPattern } from "@/core/diffraction/types";
import type { MagneticModel } from "@/core/magnetic/types";
import type { ParameterBinding, RefinementParameter } from "@/core/refinement/types";
import { resolveTies } from "@/core/refinement/constraints";
import { applyParameters } from "@/core/workflow/apply";
import { applyMagneticMoments } from "@/core/workflow/magnetic";
import { listedDRange, magneticDRange, modelledFitRange, placePeaks, powderCurveWeights, reflectionDRange, reflectionsOf, startValues, type PowderProfile } from "@/core/workflow/powder";
import { phaseBindingsFor } from "@/core/workflow/multiPhase";
import { magneticPhaseBindings } from "@/core/workflow/magneticPowder";
import { generateReflections } from "@/core/diffraction/reflections";
import { powderPeakIntensities, lorentzPolarization } from "@/core/diffraction/intensity";
import { satelliteIntensities } from "@/core/magnetic/powderAverage";
import { evaluateBackground } from "@/core/diffraction/background";
import { shapeAt, synthesizePattern, PEAK_WINDOW_FWHM, type ProfilePeak } from "@/core/diffraction/profile";
import { minMax } from "@/core/math/extent";

export interface ReflectionObsCalc {
  /** Nuclear Bragg reflection, or a magnetic satellite at G ± k. */
  readonly kind: "nuclear" | "magnetic";
  readonly h: number;
  readonly k: number;
  readonly l: number;
  readonly d: number;
  readonly iObs: number;
  readonly iCalc: number;
  /** Insufficient coverage or TOF centre outside the scan. Use only the residual. */
  readonly misfitOnly?: true;
  /** Single crystal: the batch it was measured in, where batches are kept apart. */
  readonly batch?: number;
  /**
   * The crystallographic phase this reflection belongs to (multi-phase powder):
   * the primary structure is index 0, extra phases follow in load order.
   * `phaseId` matches the phase's id (and its Bragg-tick row) so a scatter click
   * spotlights the right phase; `phaseLabel` names it for the legend. Absent on
   * the single-crystal path, which passes no phase metadata.
   */
  readonly phaseId?: string;
  readonly phaseLabel?: string;
  readonly phaseIndex?: number;
  /** σ of iObs, when known (single crystal). */
  readonly sigma?: number;
  /**
   * The fit's χ² attributed to this reflection, when attribution was requested:
   * Σᵢ fₖᵢ·δᵢ², with fₖᵢ this peak's share of the calculated intensity at point
   * i (background included in the denominator, so background-only points stay
   * unattributed) and δᵢ = (y_obs − y_calc)/σᵢ.
   */
  readonly chi2?: number;
  /** Share-weighted mean of δ under the peak: > 0 under-calculated, < 0 over-calculated. */
  readonly misfitMean?: number;
  /** Share-weighted mean of sign(x − centre)·δ: large when the residual has ± lobes. */
  readonly misfitLobe?: number;
}

/** What the χ² attribution is measured against (Rietveld decomposition only). */
export interface MisfitAttribution {
  /** The calculated pattern the fit is judged against, background included. */
  readonly yCalc: readonly number[];
  /** σ of every observation. */
  readonly sigma: readonly number[];
  /** Restrict both the intensity partition and χ² to these fitted points. */
  readonly include?: readonly boolean[];
  /** Further restrict χ² attribution without changing the partition or half-peak test. */
  readonly chi2Include?: readonly boolean[];
}

/** One peak (nuclear or magnetic) contributing to the decomposition. */
interface Component {
  readonly kind: "nuclear" | "magnetic";
  readonly h: number;
  readonly k: number;
  readonly l: number;
  readonly d: number;
  readonly iCalc: number;
  readonly sub: ProfilePeak[];
  /** A reflection outside the listed range whose peak reaches the data: it shares the intensity and gets no row. */
  readonly unlisted?: boolean;
  readonly phaseIndex: number;
  readonly phaseId: string;
  readonly phaseLabel: string;
}

/** Sum each side of the half-peak test with compensation so mirrored halves tie. */
function area(shape: Float64Array, fitted: readonly boolean[], included: boolean): number {
  let sum = 0, correction = 0;
  for (let i = 0; i < shape.length; i++) {
    if (fitted[i] !== included || !(shape[i]! > 0)) continue;
    const value = shape[i]!;
    const next = sum + value;
    correction += sum >= value ? (sum - next) + value : (value - next) + sum;
    sum = next;
  }
  return sum + correction;
}

/** Intensity-weighted centre (pattern x-unit) of a placed peak's sub-peaks. */
function peakCenter(sub: readonly ProfilePeak[], second = false): number | undefined {
  // A reflection sits where its first line does; a Kα₂ copy is not its position.
  const line = sub.filter((pk) => !pk.secondLine === !second);
  if (line.length === 0) return undefined;
  let w = 0;
  let c = 0;
  for (const pk of line) { w += pk.intensity; c += pk.intensity * pk.center; }
  return w > 0 ? c / w : line[0]!.center;
}

/**
 * Rietveld-decomposed observed vs calculated intensities per reflection for the
 * current parameters. Each peak shares in the fitted points it reaches. At
 * least half its calculated intensity must be fitted to report intensities
 * on the scale of the whole measured pattern.
 *
 * Multi-phase aware: pass the impurity/secondary phases in `extraPhases` and the
 * apportionment denominator sums every phase's peaks, so an observed peak shared
 * by two phases is split between them instead of being credited wholesale to the
 * primary phase (which inflated its F_obs). Each returned reflection is tagged
 * with its phase (`phaseId`/`phaseLabel`/`phaseIndex`) so the plot can colour it.
 * The phases share one instrument/background (bindings are routed per phase
 * exactly as `computePattern` does), so the decomposition matches the real
 * multi-phase pattern.
 *
 * Pass `misfit` (Rietveld path) to also attribute the fit's χ² to each
 * reflection and read the residual's shape under it (`chi2`, `misfitMean`,
 * `misfitLobe`) — what the Validation view's worst-peaks list is built from.
 */
/** Le Bail intensity-extraction cycles for the structure-independent F_obs. */
const LEBAIL_CYCLES = 12;

export function powderReflectionObsCalc(
  structure: StructureModel,
  pattern: PowderPattern,
  parameters: readonly RefinementParameter[],
  bindings: readonly ParameterBinding[],
  profile: PowderProfile = { shape: "gaussian" },
  magnetic: MagneticModel | null = null,
  fitRange: { readonly min: number; readonly max: number } | null = null,
  extraPhases: readonly StructureModel[] = [],
  method: "rietveld" | "leBail" = "rietveld",
  misfit: MisfitAttribution | null = null,
): ReflectionObsCalc[] {
  const resolved = resolveTies(parameters, startValues(parameters));
  const multiPhase = extraPhases.length > 0;
  // Route each phase's bindings the way the real multi-phase pattern does (own
  // parameters + shared instrument). Single-phase: every binding acts on the one
  // structure, so no filtering (the scale binding targets the pattern, not the
  // structure id, and must not be dropped).
  const bindingsFor = (phaseId: string): readonly ParameterBinding[] =>
    multiPhase ? phaseBindingsFor(bindings, phaseId) : bindings;

  const phaseList = [structure, ...extraPhases].map((s, i) => ({
    applied: applyParameters(s, bindingsFor(s.id), resolved),
    index: i,
    id: s.id,
    label: s.name || (i === 0 ? "nuclear" : `phase ${i + 1}`),
  }));

  const applyLorentz = profile.lorentz ?? true;
  const x = pattern.points.map((p) => p.x);
  const yObs = pattern.points.map((p) => p.yObs);
  const { min: xMin, max: xMax } = minMax(x);
  const bgType = profile.backgroundType ?? "chebyshev";

  // Primary applied model — carries the shared background + the shared d-range,
  // and is the model the magnetic satellites ride on.
  const appliedPrimary = phaseList[0]!.applied;
  const window = modelledFitRange(pattern, phaseList.map((ph) => ph.applied), fitRange ?? undefined);
  const weights = powderCurveWeights(x, yObs, pattern.points, window);
  const fitted = x.map((_, i) => weights[i]! > 0 && (!misfit?.include || misfit.include[i] === true));
  const bkg = x.map((xv) => evaluateBackground(xv, appliedPrimary.background, bgType, xMin, xMax));
  const reachesData = (pk: ProfilePeak): boolean => pk.center + PEAK_WINDOW_FWHM * pk.fwhm >= xMin && pk.center - PEAK_WINDOW_FWHM * pk.fwhm <= xMax;

  // Nuclear peaks for every phase. Each phase gets its own cell, atoms, and any
  // per-phase anisotropic microstrain; the profile/background are shared. Pass
  // h,k,l so the apportioning sub-peak carries the *same* hkl-dependent
  // broadening the real pattern gives this reflection (Stephens / uniaxial
  // microstrain, uniaxial size) — omitting them placed an isotropic peak here
  // while `buildPeaks` placed an anisotropic one, drifting F_obs off F_calc.
  const components: Component[] = [];
  for (const ph of phaseList) {
    const { applied } = ph;
    const { dMin, dMax } = listedDRange(pattern, applied, fitRange ?? undefined);
    const reflections = generateReflections(applied.model.cell, applied.model.spaceGroup, dMin, dMax);
    // Constant wavelength: the reflections outside the data that the fit draws for the part of their peaks inside it.
    // They take their share of the observed intensity there and get no row.
    const listed = new Set(reflections.map((r) => `${r.h},${r.k},${r.l}`));
    const outside = method === "rietveld" ? reflectionsOf(applied, reflectionDRange(pattern, applied, fitRange ?? undefined)).filter((r) => !listed.has(`${r.h},${r.k},${r.l}`)) : [];
    const all = [...reflections, ...outside];
    const intensities = powderPeakIntensities(applied.model, pattern.radiation, all, applied.scale, applied.po, applyLorentz);
    all.forEach((r, i) => {
      const unlisted = i >= reflections.length;
      const sub = placePeaks(pattern, applied, [{ d: r.d, intensity: 1, h: r.h, k: r.k, l: r.l }]);
      if (unlisted && !sub.some(reachesData)) return;
      components.push({
        kind: "nuclear",
        h: r.h, k: r.k, l: r.l, d: r.d,
        iCalc: intensities[i]!.intensity,
        sub,
        ...(unlisted ? { unlisted } : {}),
        phaseIndex: ph.index, phaseId: ph.id, phaseLabel: ph.label,
      });
    });
  }

  // Magnetic satellites at G ± k (single commensurate k) on the *primary* phase,
  // on the same scale as its nuclear peaks — mirrors buildCombinedPeaks in
  // magneticPowder.ts. Only reflections carrying a non-negligible |F_M|² are
  // kept, matching the magnetic Bragg tick row.
  if (magnetic && magnetic.moments.length > 0) {
    // Moment bindings target the derived `<structure.id>-mag` id, so the plain
    // per-phase routing above would drop them all in multi-phase mode and the
    // decomposition would render baked moments instead of the live parameter
    // values. Route through the magnetic-aware set (magneticPowder.ts) instead.
    const magBindings = multiPhase ? magneticPhaseBindings(bindings, structure.id) : bindings;
    const appliedMag = applyMagneticMoments(magnetic, magBindings, resolved, appliedPrimary.model.cell);
    const magScaleBinding = magBindings.find((b) => b.kind === "magneticScale");
    const magFactor = magScaleBinding ? resolved[magScaleBinding.parameterId] ?? 1 : 1;
    const magScale = appliedPrimary.scale * magFactor;
    const mags: Component[] = [];
    // Each line's |F_M⊥|² summed over its family's members, as the powder pattern has it.
    const mag = magneticDRange(pattern, appliedPrimary);
    // As `unitMagneticIntensities` (magneticPowder.ts) forms them: the sample's
    // texture per family member, the Lorentz factor or none.
    for (const s of satelliteIntensities(appliedPrimary.model, appliedMag, mag.dMin, mag.dMax, appliedPrimary.po)) {
      const lp = applyLorentz ? lorentzPolarization(pattern.radiation, s.d) : 1;
      mags.push({
        kind: "magnetic", h: s.h, k: s.k, l: s.l, d: s.d,
        iCalc: magScale * lp * s.squared,
        // With its index, as `buildCombinedPeaks` places the real satellite:
        // the sub-peak then carries the same hkl-dependent broadening, and
        // the decomposition stays on the F_obs = F_calc line.
        sub: placePeaks(pattern, appliedPrimary, [{ d: s.d, intensity: 1, h: s.h, k: s.k, l: s.l }]),
        phaseIndex: 0, phaseId: "magnetic", phaseLabel: "magnetic",
      });
    }
    const maxMag = mags.reduce((m, c) => (c.iCalc > m ? c.iCalc : m), 0);
    if (maxMag > 0) {
      const eps = maxMag * 1e-4;
      for (const c of mags) if (c.iCalc > eps) components.push(c);
    }
  }

  // Integrate the whole peak, but keep only fitted points for the partition
  // and χ². Le Bail partitions by the unit shape, independent of the atoms.
  const total = new Float64Array(x.length);
  const leBail = method === "leBail";
  // Preserve the full listed profiles for constant-wavelength overlap without
  // a window. Coverage and χ² always follow the finite curve drawn by the fit.
  const fullProfiles = pattern.xUnit !== "tof" && (!window || fitted.every(Boolean));
  const attribute = misfit && !leBail;
  const drawnTotal = attribute && fullProfiles ? new Float64Array(x.length) : total;
  const contrib = components.map((cmp) => {
    const drawn = synthesizePattern(x, cmp.sub, profile);
    const counted = area(drawn, fitted, true);
    const inScan = pattern.xUnit !== "tof" || cmp.sub.some((pk) => pk.center >= xMin && pk.center <= xMax);
    const covered = inScan && counted > 0 && counted >= area(drawn, fitted, false);
    const full = fullProfiles && !cmp.unlisted;
    const values = full ? new Float64Array(x.length) : drawn;
    let iCalc = 0, countedCalc = 0;
    let sum = 0, countedSum = 0;
    let lo = x.length, hi = -1;
    for (let i = 0; i < x.length; i++) {
      let s = drawn[i]!;
      if (drawnTotal !== total) {
        drawn[i] = s * cmp.iCalc;
        drawnTotal[i]! += drawn[i]!;
      }
      if (full) {
        s = 0;
        for (const pk of cmp.sub) s += pk.intensity * shapeAt(x[i]!, pk, profile);
      }
      const intensity = s * cmp.iCalc;
      if (intensity > 0) iCalc += intensity;
      if (leBail) sum += s;
      if (!fitted[i]) {
        values[i] = 0;
        continue;
      }
      values[i] = leBail ? s : intensity;
      total[i]! += intensity;
      if (intensity > 0) countedCalc += intensity;
      if (leBail) {
        countedSum += s;
        if (s > 0) {
          if (i < lo) lo = i;
          hi = i;
        }
      }
    }
    return { values, drawn: attribute ? drawn : undefined, lo, hi, sum, countedSum, iCalc, countedCalc, covered, counted };
  });

  // Le Bail free-intensity decomposition (structure-independent F_obs): partition
  // (y_obs − bkg) among the SHAPES with intensities seeded EQUAL and iterated to
  // self-consistency, then put on the iCalc scale with one global least-squares
  // factor so the F_obs = F_calc diagonal stays meaningful.
  const leBailIObs = new Float64Array(components.length);
  if (leBail && components.length > 0) {
    const yNet = x.map((_, i) => Math.max(yObs[i]! - bkg[i]!, 0));
    let inten = new Float64Array(components.length).fill(1);
    for (let cycle = 0; cycle < LEBAIL_CYCLES; cycle++) {
      const yc = new Float64Array(x.length);
      for (let ri = 0; ri < components.length; ri++) {
        const { values: shp, lo, hi } = contrib[ri]!;
        for (let i = lo; i <= hi; i++) yc[i]! += inten[ri]! * shp[i]!;
      }
      const next = new Float64Array(components.length);
      for (let ri = 0; ri < components.length; ri++) {
        const { values: shp, lo, hi, sum, countedSum } = contrib[ri]!;
        let acc = 0;
        for (let i = lo; i <= hi; i++) {
          const denom = yc[i]!;
          if (denom > 1e-12) acc += (inten[ri]! * shp[i]! / denom) * yNet[i]!;
        }
        // Restore the whole peak before it shares the next cycle's counts.
        if (countedSum > 0 && countedSum !== sum) acc = (acc / countedSum) * sum;
        next[ri] = Math.max(acc, 0);
      }
      inten = next;
    }
    // Integrated observed intensity per peak (I_k·∫Sₖ), matching the accumulated
    // iCalc convention (Σᵢ Sₖ·I_calc = I_calc·∫Sₖ); one global scale to iCalc.
    const raw = contrib.map(({ sum }, ri) => inten[ri]! * sum);
    let num = 0, den = 0;
    for (let ri = 0; ri < components.length; ri++) {
      if (!contrib[ri]!.covered) continue;
      const icInt = components[ri]!.iCalc * contrib[ri]!.sum;
      num += icInt * raw[ri]!;
      den += raw[ri]! * raw[ri]!;
    }
    const gScale = den > 0 ? num / den : 1;
    for (let ri = 0; ri < components.length; ri++) leBailIObs[ri] = gScale * raw[ri]!;
  }

  // A reflection the model computes as (near-)absent — |F_calc|² a negligible
  // fraction of the strongest — cannot have its observed intensity recovered by
  // this calc-weighted Rietveld apportionment: the apportionment weight cₖ/total
  // is ~0 there, so iObs is pinned to ~0 regardless of the real data. Left in, it
  // piles up at the plot origin reading a misleading "F_obs = 0" even when the
  // pattern has a peak at that d (belonging to an overlapping allowed
  // reflection). Omit it as *unmeasurable here*, not observed-to-be-zero — the
  // difference curve, not this scatter, is where a genuine model absence shows.
  // (The magnetic satellites above are already filtered this way.) The floor is
  // per phase: a genuinely weak impurity phase must not be wiped out just because
  // a dominant main phase sets a high global maximum.
  const maxByPhase = new Map<number, number>();
  for (const cmp of components) {
    if (cmp.kind !== "nuclear" || cmp.unlisted) continue;
    maxByPhase.set(cmp.phaseIndex, Math.max(maxByPhase.get(cmp.phaseIndex) ?? 0, cmp.iCalc));
  }

  const out: ReflectionObsCalc[] = [];
  components.forEach((cmp, ri) => {
    if (cmp.unlisted) return;
    if (cmp.kind === "nuclear" && cmp.iCalc <= (maxByPhase.get(cmp.phaseIndex) ?? 0) * 1e-6) return; // near-absent → F_obs not measurable
    const { values: c, drawn, iCalc, countedCalc, covered, counted } = contrib[ri]!;
    if (counted <= 0 || countedCalc <= 0 || (!covered && !attribute)) return;
    if (!c.some((v, i) => v > 0 && total[i]! > 0)) return;
    // χ² attribution: this peak's share of the calculated intensity at each
    // fitted point (background in the denominator) times that point's δ².
    let chi2 = 0, shareSum = 0, meanSum = 0, lobeSum = 0;
    let iObs = leBailIObs[ri]!;
    if (!leBail) {
      const center = peakCenter(cmp.sub);
      // A Kα₂ line has its own lobes: each point is read against the nearer line.
      const center2 = peakCenter(cmp.sub, true);
      for (let i = 0; i < x.length; i++) {
        if (c[i]! <= 0) continue;
        if (covered && total[i]! > 0) iObs += (c[i]! / total[i]!) * (yObs[i]! - bkg[i]!);
        if (!misfit || !drawn || drawn[i]! <= 0 || center === undefined || (misfit.chi2Include && !misfit.chi2Include[i])) continue;
        const s = misfit.sigma[i]!;
        if (!(s > 0)) continue;
        const f = drawn[i]! / (drawnTotal[i]! + Math.max(bkg[i]!, 0));
        if (!(f > 0)) continue;
        const dl = (yObs[i]! - misfit.yCalc[i]!) / s;
        chi2 += f * dl * dl;
        shareSum += f;
        meanSum += f * dl;
        const near = center2 !== undefined && Math.abs(x[i]! - center2) < Math.abs(x[i]! - center) ? center2 : center;
        lobeSum += f * Math.sign(x[i]! - near) * dl;
      }
      if (covered) iObs *= iCalc / countedCalc;
    }
    out.push({
      kind: cmp.kind, h: cmp.h, k: cmp.k, l: cmp.l, d: cmp.d, iObs, iCalc,
      phaseId: cmp.phaseId, phaseLabel: cmp.phaseLabel, phaseIndex: cmp.phaseIndex,
      ...(!covered && { misfitOnly: true as const }),
      ...(attribute && {
        chi2,
        misfitMean: shareSum > 0 ? meanSum / shareSum : 0,
        misfitLobe: shareSum > 0 ? lobeSum / shareSum : 0,
      }),
    });
  });
  return out;
}
