/**
 * The joint two-phase ξ fit as the worker runs it (and the client, in this
 * thread, where no worker exists): each form of the request in turn, serially,
 * each from two starts by the core's `jointFromTwoStarts` (the two-step length
 * and twice it; the lower Rw kept, a finite one first; a failed start does not
 * cost the other; a warning when they end apart), as the MCP tool does.
 */

import { jointFromTwoStarts, jointTwoPhaseFit, type JointTwoPhaseFit } from "@/core/workflow/pdfTwoPhaseJoint";
import type { RefinePdfTwoPhaseRequest } from "@/workers/protocol";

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
