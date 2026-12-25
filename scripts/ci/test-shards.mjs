/**
 * CI's check on its test machines, and the refresh of the times they are
 * planned with (shardSequencer.ts). Plain Node, no packages: the check runs on
 * a machine that installs nothing.
 *
 *   node scripts/ci/test-shards.mjs check <folder>
 *     The folder holds one sub-folder per machine, test-report-<i>-of-<n>, with
 *     the report.json vitest wrote there. Fails unless all n machines reported,
 *     each ran at least one file, no test failed, and the files they ran are
 *     the repository's test files, each exactly once.
 *
 *   node scripts/ci/test-shards.mjs refresh <run id> [<run id> …]
 *     Downloads those CI runs' reports (needs gh) and rewrites test-times.json
 *     with the median time of each test file. Commit the result.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const TIMES = fileURLToPath(new URL("./test-times.json", import.meta.url));

/** A path from the machine that ran the file, as the repository has it. */
const inRepo = (path) => (path.includes("/src/") ? path.slice(path.indexOf("/src/") + 1) : path);

/** Each machine's report in a folder: its name, and vitest's JSON (null when the file is not there). */
export function readReports(dir) {
  return (existsSync(dir) ? readdirSync(dir) : [])
    .filter((name) => name.startsWith("test-report-"))
    .map((name) => {
      const file = join(dir, name, "report.json");
      return { name, report: existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null };
    });
}

/** What is wrong with what the machines ran, against the repository's test files. Empty when all is well. */
export function problemsOf(reports, files) {
  const problems = [];
  const ran = new Map(); // file → the machines that ran it
  const counts = new Set();
  const reported = new Set();
  for (const { name, report } of reports) {
    const m = /^test-report-(\d+)-of-(\d+)$/.exec(name);
    if (!m) {
      problems.push(`${name}: not a machine's name`);
      continue;
    }
    counts.add(Number(m[2]));
    reported.add(Number(m[1]));
    const results = report?.testResults ?? [];
    if (results.length === 0) problems.push(`machine ${m[1]} of ${m[2]} reports no test file`);
    if (report && report.success !== true) problems.push(`machine ${m[1]} of ${m[2]} reports a failure`);
    for (const r of results) {
      const file = inRepo(r.name);
      ran.set(file, [...(ran.get(file) ?? []), m[1]]);
    }
  }
  if (counts.size === 0) problems.push("no machine reported");
  if (counts.size > 1) problems.push(`the machines do not agree on how many they are: ${[...counts].join(", ")}`);
  for (let i = 1; i <= Math.max(0, ...counts); i++) if (!reported.has(i)) problems.push(`machine ${i} of ${Math.max(...counts)} did not report`);
  if (files.length === 0) problems.push("the repository lists no test file");
  const known = new Set(files);
  for (const file of files) if (!ran.has(file)) problems.push(`${file} ran on no machine`);
  for (const [file, on] of ran) {
    if (on.length > 1) problems.push(`${file} ran ${on.length} times, on machines ${on.join(", ")}`);
    if (!known.has(file)) problems.push(`${file} ran, but is not one of the repository's test files`);
  }
  return problems;
}

/** Median seconds per test file over several runs, from the first test's start to the last one's end. */
export function medianTimes(runs) {
  const seen = new Map();
  for (const reports of runs) for (const { report } of reports) for (const r of report?.testResults ?? []) {
    const file = inRepo(r.name);
    seen.set(file, [...(seen.get(file) ?? []), Math.max(0, r.endTime - r.startTime) / 1000]);
  }
  const median = (v) => {
    const s = [...v].sort((a, b) => a - b);
    return (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2;
  };
  return Object.fromEntries([...seen].sort(([a], [b]) => (a < b ? -1 : 1)).map(([file, v]) => [file, Math.round(median(v) * 10) / 10]));
}

/** The repository's test files: what git has, by the pattern of `test.include` in vite.config.ts. */
const testFiles = () => execFileSync("git", ["ls-files", "-z", "--", "src"], { encoding: "utf8" }).split("\0").filter((f) => /\.(test|spec)\.ts$/.test(f));

function check(dir) {
  const files = testFiles();
  const reports = readReports(dir);
  const total = (key) => reports.reduce((n, { report }) => n + (report?.[key] ?? 0), 0);
  for (const { name, report } of reports) console.log(`${name}: ${report?.testResults?.length ?? 0} files, ${report?.numPassedTests ?? 0} tests passed`);
  console.log(`${reports.length} machines, ${total("numPassedTests")} tests passed, ${total("numPendingTests")} skipped, ${total("numFailedTests")} failed; ${files.length} test files in the repository`);
  const problems = problemsOf(reports, files);
  for (const p of problems) console.log(`::error::${p}`);
  if (problems.length === 0) console.log("Every test file ran on exactly one machine.");
  return problems.length === 0;
}

function refresh(runs) {
  const read = runs.map((run) => {
    const dir = mkdtempSync(join(tmpdir(), "materia-test-times-"));
    try {
      execFileSync("gh", ["run", "download", run, "--pattern", "test-report-*", "--dir", dir], { stdio: "inherit" });
      return readReports(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  const seconds = medianTimes(read);
  writeFileSync(TIMES, `${JSON.stringify({ refresh: "node scripts/ci/test-shards.mjs refresh <run id> [<run id> …]", runs, seconds }, null, 1)}\n`);
  console.log(`${Object.keys(seconds).length} test files' times written to ${TIMES}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, ...args] = process.argv.slice(2);
  if (command === "check" && args.length === 1) process.exitCode = check(args[0]) ? 0 : 1;
  else if (command === "refresh" && args.length > 0) refresh(args);
  else {
    console.error("usage: test-shards.mjs check <folder> | refresh <run id> [<run id> …]");
    process.exitCode = 2;
  }
}
