/**
 * Runs the long-window PDF benchmark (scripts/pdf-large-r-bench.ts) under plain
 * node: the script is bundled with esbuild first (the core imports through the
 * `@/` alias), as the MCP server is, so the timings are V8's on the code a
 * build ships, not a dev server's transform.
 *
 * Usage:  node scripts/pdf-large-r-bench.mjs [--windows 25,50,75,100] [--label <name>]
 *           [--json <file>] [--state <file>] [--converge] [--pool] [--only-pool] [--repeat <n>]
 *           [--src <dir>] [--out <file>] [--build-only]
 *
 * The first line's options are the script's own; see its header. `--src`
 * bundles the script against another checkout's `src` (an earlier commit's
 * code under the same harness), `--out` names the bundle, and `--build-only`
 * stops after bundling: builds of several commits can then be run in turn.
 */

import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
/** The value of an option of this runner's own, taken out of the arguments the script gets. */
function take(name) {
  const at = argv.indexOf(name);
  if (at < 0) return undefined;
  const [, value] = argv.splice(at, 2);
  return value;
}
// --src <dir>: bundle against another checkout's `src` (this script on an earlier commit's code).
const src = resolve(take("--src") ?? resolve(root, "src"));
// --out <file>: where the bundle goes (several builds kept side by side).
const outfile = resolve(take("--out") ?? resolve(root, "dist/pdf-large-r-bench.mjs"));
const buildOnly = argv.includes("--build-only");

await build({
  entryPoints: [resolve(root, "scripts/pdf-large-r-bench.ts")],
  outfile,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  alias: { "@": src },
  // Another checkout's files resolve their packages from this one.
  nodePaths: [resolve(root, "node_modules")],
  banner: { js: "import { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);" },
  logLevel: "warning",
  // The script looks for `bandLimitWindow`, which an earlier commit's code does not export.
  logOverride: { "import-is-undefined": "silent" },
});

if (buildOnly) {
  console.log(`built ${outfile} (src: ${src})`);
  process.exit(0);
}
const run = spawnSync(process.execPath, [outfile, ...argv], { stdio: "inherit", cwd: root });
process.exit(run.status ?? 1);
