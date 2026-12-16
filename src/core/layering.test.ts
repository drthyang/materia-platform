import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

/**
 * The golden rule of docs/ARCHITECTURE.md ("Layered architecture"): src/core
 * imports nothing above it. No application file under src/core (tests may)
 * imports the parsers, the presentation helpers, the app, the Agent, the MCP
 * server, the workers, the bundled examples, the test support, or React.
 *
 * EXCEPTIONS lists the one breach the architecture records with its reason;
 * a breach not listed fails, and so does an exception that is no longer used.
 */

const UPPER = ["app", "components", "workers", "agent", "mcp", "parsers", "visualization", "examples", "testSupport"];

/** File (relative to src) → the upper module it may import, as recorded in docs/ARCHITECTURE.md. */
const EXCEPTIONS: readonly string[] = ["core/diagnostics/knownPhases.ts → parsers/cif"];

describe("src/core imports nothing above it", () => {
  it("no application file under src/core imports an upper layer or React, but the recorded exceptions", () => {
    const src = resolve(process.cwd(), "src");
    const core = join(src, "core");
    const files: string[] = [];
    const walk = (dir: string): void => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const at = join(dir, e.name);
        if (e.isDirectory()) walk(at);
        else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) files.push(at);
      }
    };
    walk(core);
    expect(files.length).toBeGreaterThan(100);

    // Every way a module names another: `from "…"` (import and export, with or without
    // a space), a bare `import "…"`, `import(…)` (a comment such as /* @vite-ignore */
    // allowed before the string), `require(…)`, and `new URL("…", import.meta.url)`
    // (a worker's entry).
    const spec = /(?:\bfrom\s*|^\s*import\s*|\bimport\s*\(\s*(?:\/\*[\s\S]*?\*\/\s*)*|\brequire\s*\(\s*|\bnew\s+URL\s*\(\s*)["']([^"']+)["']/gm;
    const breaches: string[] = [];
    for (const f of files) {
      const text = readFileSync(f, "utf8");
      for (const m of text.matchAll(spec)) {
        const s = m[1]!;
        if (s === "react" || s.startsWith("react/") || s === "react-dom" || s.startsWith("react-dom/")) {
          breaches.push(`${relative(src, f)} → ${s}`);
          continue;
        }
        let target: string | null = null;
        if (s.startsWith("@/")) target = s.slice(2);
        else if (s.startsWith(".")) target = relative(src, resolve(dirname(f), s)).split(sep).join("/");
        if (target === null) continue;
        if (UPPER.includes(target.split("/")[0]!)) breaches.push(`${relative(src, f).split(sep).join("/")} → ${target}`);
      }
    }
    expect([...new Set(breaches)].sort()).toEqual([...EXCEPTIONS].sort());
  });
});
