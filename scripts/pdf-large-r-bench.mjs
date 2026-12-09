/**
 * Runs the long-window PDF benchmark (scripts/pdf-large-r-bench.ts) under plain
 * node: the script is bundled with esbuild first (the core imports through the
 * `@/` alias), as the MCP server is, so the timings are V8's on the code a
 * build ships, not a dev server's transform.
 *
 * Usage:  node scripts/pdf-large-r-bench.mjs [--windows 25,50,75,100] [--label <name>]
 *           [--json <file>] [--state <file>] [--converge] [--pool] [--repeat <n>]
 *
 * The options are the script's own; see its header.
 */

import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outfile = resolve(root, "dist/pdf-large-r-bench.mjs");

await build({
  entryPoints: [resolve(root, "scripts/pdf-large-r-bench.ts")],
  outfile,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  alias: { "@": resolve(root, "src") },
  banner: { js: "import { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);" },
  logLevel: "warning",
});

const run = spawnSync(process.execPath, [outfile, ...process.argv.slice(2)], { stdio: "inherit", cwd: root });
process.exit(run.status ?? 1);
