/**
 * The joint two-phase ξ fit as the worker runs it (and the client, in this
 * thread, where no worker exists): each form of the request in turn, serially.
 *
 * Each form is fitted from two starts, as the MCP tool `fit_two_phase_correlation_length`
 * does: the two-step's length and twice it. The lower Rw is kept, and ends that disagree
 * by more than two combined esds or 5 % are named in a warning (the fit has more than one
 * minimum near its start). Unlike the tool, a start that fails or gives a non-finite Rw
 * does not cost the other start's result.
 */

import { jointTwoPhaseFit, type JointTwoPhaseFit } from "@/core/workflow/pdfTwoPhaseJoint";
import type { RefinePdfTwoPhaseRequest } from "@/workers/protocol";

/** A length as the MCP tool's warning writes it (three decimals, trailing zeros dropped). */
const fmtR = (x: number): string => String(+x.toFixed(3));

/**
 * One form's joint fit from two starts: the length given and twice it. Each
 * start is run on its own: one that throws leaves the other's result, with a
 * warning (both throwing rethrows the first's error). Of two results the lower
 * Rw is kept, a finite Rw before a non-finite one; ends that disagree by more
 * than two combined esds or 5 % add the MCP tool's warning.
 */
export function jointFromTwoStarts(fit: (length: number) => JointTwoPhaseFit, length0: number): JointTwoPhaseFit {
  const lengths = [length0, 2 * length0] as const;
  const tried = lengths.map((length) => {
    try {
      return { length, fit: fit(length) };
    } catch (e) {
      return { length, error: e };
    }
  });
  const ok = tried.filter((t): t is { length: number; fit: JointTwoPhaseFit } => "fit" in t);
  if (ok.length === 0) throw tried[0]!.error;
  if (ok.length === 1) {
    const failed = tried.find((t) => !("fit" in t))! as { length: number; error: unknown };
    const why = failed.error instanceof Error ? failed.error.message : String(failed.error);
    const kept = ok[0]!;
    return { ...kept.fit, warnings: [...kept.fit.warnings, `The joint fit from ${fmtR(failed.length)} Å failed (${why}); the fit from ${fmtR(kept.length)} Å is kept.`] };
  }
  const [a, b] = [ok[0]!.fit, ok[1]!.fit];
  const best = Number.isFinite(b.rw) && (!Number.isFinite(a.rw) || b.rw < a.rw) ? b : a;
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
