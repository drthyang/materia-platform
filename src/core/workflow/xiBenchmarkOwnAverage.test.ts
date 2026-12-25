/**
 * The ξ benchmark (xiBenchmark.test.ts says what it is), the average model with
 * rows of its own: the one run no other test reads, and minutes long, so it has
 * a file of its own to run beside the others in CI.
 */
import { describe, it, expect } from "vitest";
import { run, XI_TRUE } from "@/testSupport/xiBenchmarkRuns";

describe("the ξ benchmark: the joint fit (pdfTwoPhaseJoint), ξ = 10 Å, noise-free", () => {
  it("with an average model of its own (Fe split over 6f) and a P4mm local structure, the joint fit reads 9.42 Å where two-step reads 6.17 Å", async () => {
    const row = await run("separate");
    // The split-site average describes the average structure: its fit is close.
    expect(row.avg.rw!).toBeLessThan(0.05);
    expect(row.twoPhase.xi!).toBeCloseTo(6.17, 1);
    expect(row.joint!.hold!.status).toBe("converged");
    expect(row.joint!.hold!.xi).toBeCloseTo(9.42, 1);
    // Within 6 % of the truth. Its esd (0.19 Å, scaled for the points' correlation) does not reach the
    // 0.58 Å left: noise-free, the interval carries no model error.
    expect(Math.abs(row.joint!.hold!.xi - XI_TRUE) / XI_TRUE).toBeLessThan(0.06);
    expect(row.joint!.hold!.hi95).toBeLessThan(XI_TRUE);
  }, 600_000);
});
