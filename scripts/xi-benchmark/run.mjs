/**
 * Bundles scripts/xi-benchmark/run.ts with esbuild (the core imports through
 * the `@/` alias, as the MCP server's do) and runs it under plain node, so
 * MCP's evaluator pool can re-execute the bundle as its worker threads.
 *
 * Usage: node scripts/xi-benchmark/run.mjs --data <dir> --out <file.json> [run.ts options]
 */
import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const outfile = resolve(root, "dist/xi-benchmark.mjs");
await build({
  entryPoints: [resolve(root, "scripts/xi-benchmark/run.ts")],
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
