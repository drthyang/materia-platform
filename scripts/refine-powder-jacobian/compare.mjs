/**
 * Bundles compare.ts for plain node and runs it. The bundle matters: MCP's
 * evaluator pool starts only from a plain-JS entry, which its worker threads
 * re-run, so under vitest `refine_powder` never pools.
 *
 * Usage:  node scripts/refine-powder-jacobian/compare.mjs [--json <file>]
 */
import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const recorder = resolve(here, "recordedEngine.ts");
const tmp = mkdtempSync(join(tmpdir(), "refine-powder-jacobian-"));
const outfile = join(tmp, "compare.mjs");

await build({
  entryPoints: [resolve(here, "compare.ts")],
  outfile,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  alias: { "@": resolve(root, "src") },
  banner: { js: "import { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);" },
  logLevel: "warning",
  plugins: [{
    name: "recorded-engine",
    setup(b) {
      // Everyone gets the recorder; the recorder gets the engine.
      b.onResolve({ filter: /^@\/core\/refinement\/engine$/ }, (a) => (a.importer === recorder ? undefined : { path: recorder }));
    },
  }],
});
const run = spawnSync(process.execPath, [outfile, ...process.argv.slice(2)], { stdio: "inherit", cwd: root });
rmSync(tmp, { recursive: true, force: true });
process.exit(run.status ?? 1);
