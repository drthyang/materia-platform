/**
 * How a stored joint two-phase fit's uncertainty is read (stub: today's UI reading).
 */
import type { JointTwoPhaseFit } from "@/core/workflow/pdfTwoPhaseJoint";

export interface JointUncertainty {
  readonly determined: boolean;
  readonly esd: number | null;
  readonly interval: { readonly lo: number; readonly hi: number } | null;
  readonly interval95: { readonly lo: number; readonly hi: number } | null;
}

export function jointUncertainty(f: JointTwoPhaseFit): JointUncertainty {
  return { determined: f.determined !== false, esd: f.esd, interval: f.interval, interval95: f.interval95 };
}
