/**
 * The joint two-phase ξ fit as the worker runs it (and the client, in this
 * thread, where no worker exists): each form of the request in turn, serially.
 *
 * Each form is fitted from two starts, as the MCP tool `fit_two_phase_correlation_length`
 * does: the two-step's length and twice it. The lower Rw is kept, and ends that disagree
 * by more than two combined esds or 5 % are named in a warning (the fit has more than one
 * minimum near its start).
 */

import { jointTwoPhaseFit, type JointTwoPhaseFit } from "@/core/workflow/pdfTwoPhaseJoint";
import type { RefinePdfTwoPhaseRequest } from "@/workers/protocol";

/** A length as the MCP tool's warning writes it (three decimals, trailing zeros dropped). */
const fmtR = (x: number): string => String(+x.toFixed(3));

/** One form's joint fit from two starts: the length given and twice it. */
export function jointFromTwoStarts(fit: (length: number) => JointTwoPhaseFit, length0: number): JointTwoPhaseFit {
  const a = fit(length0);
  const b = fit(2 * length0);
  const best = Number.isFinite(b.rw) && b.rw < a.rw ? b : a;
  const spread = Math.abs(a.length - b.length);
  const tolerance = Math.max(2 * Math.hypot(Number.isFinite(a.esd) ? a.esd : 0, Number.isFinite(b.esd) ? b.esd : 0), 0.05 * best.length);
  if (!(spread <= tolerance)) {
    return { ...best, warnings: [...best.warnings, `The joint fit depends on its start: from ${fmtR(length0)} and ${fmtR(2 * length0)} Å it ended at ${fmtR(a.length)} and ${fmtR(b.length)} Å (the lower Rw is kept). The local model may match the data poorly; read ξ with care.`] };
  }
  return best;
}

export function runTwoPhaseJoint(req: Omit<RefinePdfTwoPhaseRequest, "type" | "requestId">): JointTwoPhaseFit[] {
  return req.fits.map((f) =>
    jointFromTwoStarts(
      (length) =>
        jointTwoPhaseFit(req.average, req.local, req.range, {
          form: f.form,
          start: { length, amplitude: f.start.amplitude },
          ...(req.localRows ? { localRows: req.localRows } : {}),
          ...(req.rho0 ? { rho0: req.rho0 } : {}),
        }),
      f.start.length,
    ),
  );
}
