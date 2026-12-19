/**
 * How a joint two-phase fit's uncertainty is read, as made or as stored in a
 * project (where NaN is null and older results have no `determined`): one
 * reading for the page, the report and the CSV, so they cannot disagree.
 *
 * - `determined`: the fit's own flag when it is a boolean; unset (absent or
 *   null), whether a finite esd was kept.
 * - `esd`: kept only when determined, finite and not negative.
 * - Each interval: only with an esd, both ends finite and in order.
 */
import { formDeltaChi2, formsNote, type JointTwoPhaseFit } from "@/core/workflow/pdfTwoPhaseJoint";
import type { TwoPhaseEstimate } from "@/core/workflow/pdfTwoPhaseXi";

export interface JointUncertainty {
  readonly determined: boolean;
  readonly esd: number | null;
  readonly interval: { readonly lo: number; readonly hi: number } | null;
  readonly interval95: { readonly lo: number; readonly hi: number } | null;
}

const finite = (x: number | null | undefined): x is number => typeof x === "number" && Number.isFinite(x);

export function jointUncertainty(f: JointTwoPhaseFit): JointUncertainty {
  const flag = f.determined as boolean | null | undefined;
  const esdOk = finite(f.esd) && f.esd >= 0;
  const determined = flag === true || flag === false ? flag : esdOk;
  const esd = determined && esdOk ? f.esd : null;
  const range = (iv: { readonly lo: number; readonly hi: number } | null | undefined) =>
    esd !== null && iv && finite(iv.lo) && finite(iv.hi) && iv.lo <= iv.hi ? { lo: iv.lo, hi: iv.hi } : null;
  return { determined, esd, interval: range(f.interval), interval95: range(f.interval95) };
}

/**
 * A joint fit's warnings as the page and the report list them: each once, in
 * the order given (ξ's first), with the form it came from ("ξ: " or "d: ")
 * when only one form gave it.
 */
export function jointWarningLines(exp: { readonly warnings?: readonly string[] | null } | null | undefined, sphere: { readonly warnings?: readonly string[] | null } | null | undefined): string[] {
  const ofExp = exp?.warnings ?? [];
  const ofSphere = sphere?.warnings ?? [];
  return [...new Set([...ofExp, ...ofSphere])].map((w) => (ofExp.includes(w) && ofSphere.includes(w) ? w : `${ofExp.includes(w) ? "ξ" : "d"}: ${w}`));
}

/** The caution wherever ξ is shown, and Δχ² between the two forms fitted (sphere − exp), as the MCP tool's `forms`. */
export interface TwoPhaseForms {
  /** The two-step fits (c, a and the length free). */
  readonly twoStep: number | null;
  /** The joint fits given, when both forms were fitted. */
  readonly joint: number | null;
  /** The caution and both Δχ² in words (pdfTwoPhaseJoint's formsNote). */
  readonly note: string;
}

/**
 * Δχ² between the forms for a two-step reading and a joint result (null: none
 * to count), counted as `fit_two_phase_correlation_length` counts its `forms`
 * (tools.ts): the two-step fits free c, a and the length; the joint fits the
 * rows they refined, the length and a. Null without a ξ to caution. One
 * reading for the page and the report.
 */
export function twoPhaseForms(e: TwoPhaseEstimate | null | undefined, joint: { readonly exp: JointTwoPhaseFit | null; readonly sphere: JointTwoPhaseFit | null } | null): TwoPhaseForms | null {
  if (!e?.fits) return null;
  const twoStep = formDeltaChi2(e.fits.exp, e.fits.sphere, { points: e.points, independent: e.independent, free: 3 });
  // A stored result may hold null where the engine gives a number or a record.
  const rows = (f: JointTwoPhaseFit): number => Object.keys(f.average ?? {}).length + Object.keys(f.local ?? {}).length;
  const jointDelta = joint?.exp && joint.sphere
    ? formDeltaChi2({ rw: joint.exp.rw ?? NaN }, { rw: joint.sphere.rw ?? NaN }, { points: joint.exp.points, independent: joint.exp.independent, free: rows(joint.exp) + 2 })
    : null;
  return { twoStep, joint: jointDelta, note: formsNote(twoStep, jointDelta, e.independent) };
}

/** A Δχ² as it is shown: signed, one decimal ("+12.3", "−0.4"). */
export function signedDeltaChi2(x: number): string {
  return `${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(1)}`;
}
