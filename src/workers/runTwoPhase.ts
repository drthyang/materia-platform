/**
 * The joint two-phase ξ fit as the worker runs it (and the client, in this
 * thread, where no worker exists): each form of the request in turn, serially.
 */

import { jointTwoPhaseFit, type JointTwoPhaseFit } from "@/core/workflow/pdfTwoPhaseJoint";
import type { RefinePdfTwoPhaseRequest } from "@/workers/protocol";

export function runTwoPhaseJoint(req: Omit<RefinePdfTwoPhaseRequest, "type" | "requestId">): JointTwoPhaseFit[] {
  return req.fits.map((f) =>
    jointTwoPhaseFit(req.average, req.local, req.range, {
      form: f.form,
      start: f.start,
      ...(req.localRows ? { localRows: req.localRows } : {}),
      ...(req.rho0 ? { rho0: req.rho0 } : {}),
    }),
  );
}
