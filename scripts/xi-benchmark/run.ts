/**
 * Runs MATERIA's two ξ readings, as they are on main, on the benchmark's G(r)
 * files (make_data.py): each file through `runOne` (src/testSupport/xiBenchmark.ts).
 *
 * Usage (through run.mjs, which bundles this file):
 *   node scripts/xi-benchmark/run.mjs --data <dir> --out <file.json>
 *        [--toy domain|twin] [--average shared|parent|separate] [--joint hold,free] [--profile] [--match <substring>[,<substring>…]] [--limit <n>] [--cap-minutes 28]
 * `--toy twin` reads the twin-laminate files (make_twin_data.py) with the Pmmm
 * page model (src/testSupport/xiBenchmarkTwin.ts); `--average`, `--joint` and
 * `--profile` apply to the domain toy only.
 * Each row also carries the decomposition against the files' two limits
 * (limit_local.gr, limit_average.gr). `--redecompose` recomputes only that, from
 * the refined values already in <file.json> (no refinement).
 * Writes after every file, and skips files already in <file.json>, so a run
 * stopped by the cap keeps what it did and the next run carries on.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { maybeRunAsEvaluator } from "@/mcp/nodeEvaluator";
import { decompose, readGr, runOne, type AverageModel, type JointMode, type Row } from "@/testSupport/xiBenchmark";
import { runTwin } from "@/testSupport/xiBenchmarkTwin";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main(): Promise<void> {
  const data = arg("--data");
  const out = arg("--out");
  if (!data || !out) throw new Error("usage: --data <dir> --out <file.json>");
  const match = arg("--match");
  const limit = Number(arg("--limit") ?? Infinity);
  const capMs = Number(arg("--cap-minutes") ?? 28) * 60_000;
  const average = (arg("--average") ?? "shared") as AverageModel;
  if (average !== "shared" && average !== "parent" && average !== "separate") throw new Error("--average is shared, parent or separate");
  const joint = (arg("--joint") ?? "").split(",").filter(Boolean) as JointMode[];
  if (joint.some((m) => m !== "hold" && m !== "free")) throw new Error("--joint takes hold and/or free");
  const toy = arg("--toy") ?? "domain";
  if (toy !== "domain" && toy !== "twin") throw new Error("--toy is domain or twin");
  const truth = { gLoc: readGr(readFileSync(join(data, "limit_local.gr"), "utf8")).g, gAvg: readGr(readFileSync(join(data, "limit_average.gr"), "utf8")).g };

  if (process.argv.includes("--redecompose")) {
    if (toy === "twin") throw new Error("--redecompose reads the domain toy's rows only");
    const prior = (JSON.parse(readFileSync(out, "utf8")) as { rows: Row[] }).rows;
    const rows = prior.map((row) => ({ ...row, decomposition: decompose(readFileSync(join(data, row.file), "utf8"), row.file, truth, row) }));
    writeFileSync(out, JSON.stringify({ rows }, null, 1));
    console.log(`redecomposed ${rows.length} rows`);
    return;
  }
  const index = JSON.parse(readFileSync(join(data, "index.json"), "utf8")) as { files: { file: string; xi: number; snr: number | null; draw: number | null }[] };
  const prior: Row[] = existsSync(out) ? (JSON.parse(readFileSync(out, "utf8")) as { rows: Row[] }).rows : [];
  const done = new Set(prior.map((r) => r.file));
  const rows = [...prior];
  // --match: one substring, or several separated by commas (a file matching any).
  const matches = match ? match.split(",").filter(Boolean) : [];
  const todo = index.files.filter((f) => !done.has(f.file) && (!matches.length || matches.some((m) => f.file.includes(m)))).slice(0, limit);
  const start = performance.now();
  for (const f of todo) {
    if (performance.now() - start > capMs) {
      console.log(`stopped at the ${capMs / 60_000}-minute cap: ${todo.length - todo.indexOf(f)} files left`);
      break;
    }
    const text = readFileSync(join(data, f.file), "utf8");
    const meta = { xi: f.xi, snr: f.snr, draw: f.draw };
    const row = toy === "twin" ? await runTwin(text, f.file, meta, truth) : await runOne(text, f.file, meta, average, truth, { joint, profile: process.argv.includes("--profile") });
    rows.push(row);
    writeFileSync(out, JSON.stringify({ rows }, null, 1));
    const fmt = (v: number | null): string => (v === null ? "—" : v.toFixed(2));
    console.log(`${f.file}: ${row.seconds.toFixed(1)} s  avg Rw ${fmt(row.avg.rw)}  misfit ξ ${fmt(row.misfit.xi)}  two-phase ξ ${fmt(row.twoPhase.xi)} [${fmt(row.twoPhase.lo)}, ${fmt(row.twoPhase.hi)}]${Object.entries(row.joint ?? {}).map(([m, j]) => `  joint ${m} ${fmt(j.xi)} ± ${fmt(j.esd)}`).join("")}  ${row.twoPhase.issue ?? row.misfit.issue ?? ""}`);
  }
}

// Re-executed as a worker thread of MCP's evaluator pool, this bundle serves evaluations.
maybeRunAsEvaluator()
  .then((isEvaluator) => (isEvaluator ? undefined : main()))
  .catch((e: unknown) => {
    console.error(e);
    process.exit(1);
  });
