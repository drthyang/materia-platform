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
import type { JointTwoPhaseFit } from "@/core/workflow/pdfTwoPhaseJoint";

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
