import { afterEach, describe, expect, it, vi } from "vitest";
import { CELL_CHECK_TIMED_OUT, CELL_CHECK_TIME_LIMIT_MS } from "@/agent/powderTools";
import { mn3gaSession } from "@/agent/evals/pages";
import { executor, fakeHost, sessionPort } from "@/testSupport/agentHeadless";

afterEach(() => vi.restoreAllMocks());

describe("the Agent's cell check has a time limit (THY-131)", () => {
  it("past the limit the Le Bail fit is stopped at its next evaluation: a refusal, and no verdict", async () => {
    const { port } = sessionPort(mn3gaSession());
    const { ex } = executor(fakeHost(port).host, "auto");
    // A clock that runs a third of the limit at every reading: the fit is past its deadline within a few evaluations.
    // The deadline reads the monotonic clock (performance.now), so that is the clock mocked here.
    const t0 = performance.now();
    let reads = 0;
    vi.spyOn(performance, "now").mockImplementation(() => t0 + ++reads * (CELL_CHECK_TIME_LIMIT_MS / 3));
    const started = Date.now();
    const out = await ex.run("check_cell_symmetry", {});
    expect(out.isError).toBe(true);
    expect(out.text).toContain(CELL_CHECK_TIMED_OUT);
    expect(out.text).not.toMatch(/"passed"|unindexedPeaks|Rwp \d/);
    expect(reads).toBeLessThan(12); // stopped between evaluations, not at the end of a stage
    expect(Date.now() - started).toBeLessThan(2000);
    expect(CELL_CHECK_TIMED_OUT).toBe("The cell check was stopped at its time limit (60 s) before the Le Bail fit finished: there is no result, so the cell is neither confirmed nor questioned. Tell the user; do not run it again unchanged. A narrower fit window (check_fit_range) makes the fit shorter.");
  });

  it("within the limit the check answers as before, with no status word on a converged fit", async () => {
    const { port } = sessionPort(mn3gaSession());
    const { ex } = executor(fakeHost(port).host, "auto");
    const out = await ex.run("check_cell_symmetry", {});
    expect(out.isError).toBeFalsy();
    const answer = JSON.parse(out.text) as { passed: boolean; leBail: Record<string, unknown>; reading: string };
    expect(typeof answer.passed).toBe("boolean");
    expect(Object.keys(answer.leBail).sort()).toEqual(["Rwp", "background", "fwhm"]);
    expect(answer.reading).not.toMatch(/stalled|the cap/);
  });
});
