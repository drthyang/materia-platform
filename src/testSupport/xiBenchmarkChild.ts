/**
 * The ξ benchmark's pipeline run in a child process, for tests.
 *
 * `runOne` refines synchronously: in a vitest worker it holds the event loop
 * for the whole run (about 8 s locally, 40 s on CI), so the worker's RPC to
 * the runner (`onTaskUpdate`) times out and the shard fails though every test
 * passed. Here the pipeline runs in a child node process, which the test
 * awaits, so the worker's loop stays free. The child runs the same code: its
 * CLI (xiBenchmarkCli.ts) is bundled once per test process with esbuild, as
 * scripts/xi-benchmark/run.mjs bundles the runner, and MCP's evaluator pool
 * runs in it as on the command line (bit-identical to the serial refinement).
 */
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { AverageModel, JointMode, Row } from "@/testSupport/xiBenchmark";

const here = dirname(fileURLToPath(import.meta.url));
const src = resolve(here, "..");
let bundled: Promise<string> | null = null;

/** The CLI bundled into a fresh temporary directory, once per test process. */
function bundle(): Promise<string> {
  bundled ??= (async () => {
    const { build } = await import("esbuild");
    const outfile = join(mkdtempSync(join(tmpdir(), "xi-benchmark-")), "cli.mjs");
    await build({
      entryPoints: [join(here, "xiBenchmarkCli.ts")],
      outfile,
      bundle: true,
      platform: "node",
      format: "esm",
      target: "node20",
      alias: { "@": src },
      nodePaths: [resolve(src, "../node_modules")],
      banner: { js: "import { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);" },
      logLevel: "warning",
    });
    return outfile;
  })();
  return bundled;
}

/** `runOne` on a fixture file, in a child process: the same row, with the test's event loop left free. */
export async function runOneInChild(args: { readonly dir: string; readonly file: string; readonly xi: number; readonly average: AverageModel; readonly truth: boolean; readonly toy?: "domain" | "twin"; readonly joint?: readonly JointMode[] }): Promise<Row> {
  const entry = await bundle();
  return new Promise<Row>((resolveRow, reject) => {
    const child = spawn(process.execPath, [entry, JSON.stringify(args)], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (b: Buffer) => (out += b.toString()));
    child.stderr.on("data", (b: Buffer) => (err += b.toString()));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) return reject(new Error(`the benchmark's child exited with code ${code}: ${err.trim().slice(-2000)}`));
      const last = out.trim().split("\n").at(-1) ?? "";
      try {
        resolveRow(JSON.parse(last) as Row);
      } catch (e) {
        reject(new Error(`the benchmark's child wrote no row: ${String(e)}; ${out.slice(-500)}`));
      }
    });
  });
}
