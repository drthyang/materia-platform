/**
 * CI's test machines: how the test files are shared out (scripts/ci/shardSequencer.ts),
 * and the check on what the machines ran (scripts/ci/test-shards.mjs, run here as CI runs it).
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { longestFirst, measuredTimes, planShards } from "../../scripts/ci/shardSequencer";

const REPO = resolve(__dirname, "../..");
const FILES = execFileSync("git", ["ls-files", "-z", "--", "src"], { cwd: REPO, encoding: "utf8" }).split("\0").filter((f) => /\.(test|spec)\.ts$/.test(f));

describe("the plan for CI's test machines", () => {
  it("gives every file to exactly one machine, with the committed times, with none and with wrong ones", () => {
    const wrong = Object.fromEntries(FILES.map((f, i) => [f, (i * 37) % 11 ? 0 : 1e6]));
    for (const times of [measuredTimes(), {}, wrong]) for (const count of [1, 4, 12, 40]) {
      const plan = planShards(FILES, times, count);
      expect(plan).toHaveLength(count);
      expect(plan.flat().sort()).toEqual([...FILES].sort());
    }
  });

  it("does not depend on the order the files were found in", () => {
    const times = measuredTimes();
    expect(planShards([...FILES].reverse(), times, 12)).toEqual(planShards(FILES, times, 12));
  });

  it("runs a file without a time, and ignores a time without a file", () => {
    const plan = planShards(["src/new.test.ts", "src/a.test.ts", "src/b.test.ts"], { "src/a.test.ts": 100, "src/b.test.ts": 1, "src/gone.test.ts": 500 }, 2);
    expect(plan.flat().sort()).toEqual(["src/a.test.ts", "src/b.test.ts", "src/new.test.ts"]);
    // A new file is taken to be of ordinary length: after the long one, before the short one.
    expect(longestFirst(["src/b.test.ts", "src/new.test.ts", "src/a.test.ts"], { "src/a.test.ts": 100, "src/b.test.ts": 1 })).toEqual(["src/a.test.ts", "src/new.test.ts", "src/b.test.ts"]);
  });

  it("puts the longest files on different machines", () => {
    const times = { "src/a.test.ts": 300, "src/b.test.ts": 290, "src/c.test.ts": 280 };
    expect(planShards([...Object.keys(times), "src/d.test.ts"], times, 3).map((m) => m[0])).toEqual(["src/a.test.ts", "src/b.test.ts", "src/c.test.ts"]);
  });
});

describe("the check on what CI's test machines ran", () => {
  let dir = "";
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  type Machine = { files: string[]; success?: boolean };
  /** The check's exit code and words, for machines that ran the files given (null: a machine whose report is not there). */
  function check(machines: (Machine | null)[], count = machines.length): { ok: boolean; says: string } {
    dir = mkdtempSync(join(tmpdir(), "materia-ci-shards-"));
    machines.forEach((m, i) => {
      if (!m) return;
      const at = join(dir, `test-report-${i + 1}-of-${count}`);
      mkdirSync(at);
      const testResults = m.files.map((f) => ({ name: `/home/runner/work/materia-platform/materia-platform/${f}`, startTime: 0, endTime: 1 }));
      writeFileSync(join(at, "report.json"), JSON.stringify({ success: m.success ?? true, numPassedTests: m.files.length, numPendingTests: 0, numFailedTests: 0, testResults }));
    });
    const run = spawnSync(process.execPath, [join(REPO, "scripts/ci/test-shards.mjs"), "check", dir], { cwd: REPO, encoding: "utf8" });
    return { ok: run.status === 0, says: run.stdout + run.stderr };
  }
  const half = Math.ceil(FILES.length / 2);
  const [one, two] = [FILES.slice(0, half), FILES.slice(half)];

  it("passes when every file ran on exactly one machine", () => {
    expect(check([{ files: one }, { files: two }])).toMatchObject({ ok: true, says: expect.stringContaining("Every test file ran on exactly one machine.") });
  });

  it("fails when a file ran on no machine", () => {
    expect(check([{ files: one }, { files: two.slice(1) }])).toMatchObject({ ok: false, says: expect.stringContaining(`::error::${two[0]} ran on no machine`) });
  });

  it("fails when a file ran on two machines", () => {
    expect(check([{ files: one }, { files: [one[0]!, ...two] }])).toMatchObject({ ok: false, says: expect.stringContaining(`::error::${one[0]} ran 2 times, on machines 1, 2`) });
  });

  it("fails when a machine did not report, even if the others ran every file", () => {
    expect(check([{ files: one }, { files: two }, null])).toMatchObject({ ok: false, says: expect.stringContaining("::error::machine 3 of 3 did not report") });
    expect(check([null, null])).toMatchObject({ ok: false, says: expect.stringContaining("::error::no machine reported") });
  });

  it("fails when a machine ran no file, or reports a failure", () => {
    expect(check([{ files: FILES }, { files: [] }])).toMatchObject({ ok: false, says: expect.stringContaining("::error::machine 2 of 2 reports no test file") });
    expect(check([{ files: one }, { files: two, success: false }])).toMatchObject({ ok: false, says: expect.stringContaining("::error::machine 2 of 2 reports a failure") });
  });

  it("fails when a file ran that is not one of the repository's test files", () => {
    expect(check([{ files: one }, { files: [...two, "src/unknown.test.ts"] }])).toMatchObject({ ok: false, says: expect.stringContaining("::error::src/unknown.test.ts ran, but is not") });
  });
});
