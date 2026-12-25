/// <reference types="vitest/config" />
import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath, URL } from "node:url";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { normalize, resolve, sep } from "node:path";
import { anthropicProxy } from "./src/agent/proxy";
import { crossOriginIsolationHeaders } from "./src/app/crossOriginIsolation";
import { runRecorder, type RunRecorder } from "./src/agent/replay/recorder";
import { ShardSequencer } from "./scripts/ci/shardSequencer";

/** The recorder, saying where each turn went. */
function announced(recorder: RunRecorder, say: (id: string) => void): RunRecorder {
  return { exchange: (body, stream) => { const id = recorder.exchange(body, stream); if (id) say(id); return id; } };
}
import { scriptedReplay } from "./src/agent/replay/server";

// GitHub Pages serves from a repo subpath; override with VITE_BASE if needed.
const base = process.env.VITE_BASE ?? "/materia-platform/";

/**
 * Dev-only static server for the git-ignored `data/` folder, so the app can
 * `fetch` the real (local-only) datasets — e.g. the local magnetic demo's files —
 * at runtime during development. Not applied to production builds (`apply:
 * "serve"`), so a deployed static site simply falls back to bundled structures.
 * Matches `…/data/<path>` anywhere in the URL (robust to the configured base) and
 * guards against path traversal outside `data/`.
 */
function serveLocalData(): Plugin {
  const dataDir = fileURLToPath(new URL("./data", import.meta.url));
  const dataDirWithSep = dataDir.endsWith(sep) ? dataDir : dataDir + sep;
  return {
    name: "serve-local-data",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = (req.url ?? "").split("?")[0]!;
        const match = url.match(/\/data\/(.+)$/);
        if (!match) return next();
        let decoded: string;
        try {
          decoded = decodeURIComponent(match[1]!);
        } catch {
          res.statusCode = 400;
          res.end("Bad request");
          return;
        }
        const filePath = normalize(resolve(dataDir, decoded));
        if (filePath !== dataDir && !filePath.startsWith(dataDirWithSep)) {
          res.statusCode = 403;
          res.end("Forbidden");
          return;
        }
        if (!existsSync(filePath)) {
          res.statusCode = 404;
          res.end("Not found");
          return;
        }
        readFile(filePath)
          .then((buf) => {
            res.setHeader("Content-Type", "text/plain; charset=utf-8");
            res.end(buf);
          })
          .catch(() => {
            res.statusCode = 500;
            res.end("Read error");
          });
      });
    },
  };
}

/**
 * The Agent's local proxy (src/agent/proxy.ts): `<base>api/anthropic/…`
 * forwarded to the Anthropic API with ANTHROPIC_API_KEY from the environment
 * or .env.local, so the key never reaches the page. Dev and preview servers
 * only; the static build has no server and so no proxy.
 */
function agentProxy(apiKey: string | undefined, record = false): Plugin {
  return {
    name: "agent-anthropic-proxy",
    // Only on this machine's names or the server's allowedHosts: a DNS-rebound name is refused.
    configureServer(server) {
      // MATERIA_RECORD=1: each live run through the proxy is written to data/replays/ as a replay of
      // that run (src/agent/replay/recorder.ts), played again with ?agentReplay=<the id it prints>.
      const recorder = record ? announced(runRecorder(), (id) => server.config.logger.info(`[run recorder] data/replays/${id}.json`, { timestamp: true })) : undefined;
      server.middlewares.use(anthropicProxy(apiKey, undefined, () => server.config.server.allowedHosts, recorder));
    },
    configurePreviewServer(server) {
      server.middlewares.use(anthropicProxy(apiKey, undefined, () => server.config.preview.allowedHosts));
    },
  };
}

/**
 * The dock's screenshots (scripts/agent-dock-screenshots.mjs): with
 * `?agentReplay=<id>` the page arms a cookie (src/agent/replay/arm.ts) and
 * the proxy route answers with one of the eval suite's scripted replays
 * (src/agent/replay/server.ts). `npm run dev` only: not the preview server,
 * not the static build.
 */
export function agentReplay(): Plugin {
  return {
    name: "agent-scripted-replay",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use(scriptedReplay());
    },
  };
}

export default defineConfig(({ mode }) => ({
  base,
  // Read without a prefix filter, server side only: never exposed to the page.
  plugins: [react(), serveLocalData(), agentReplay(), agentProxy(loadEnv(mode, process.cwd(), "").ANTHROPIC_API_KEY, loadEnv(mode, process.cwd(), "").MATERIA_RECORD === "1")],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  // Cross-origin isolation, so the header's memory pill can count the workers'
  // memory too (src/app/crossOriginIsolation.ts). The built site gets the same
  // headers from its service worker (public/isolation-sw.js).
  server: { headers: { ...crossOriginIsolationHeaders } },
  preview: { headers: { ...crossOriginIsolationHeaders } },
  worker: {
    format: "es",
  },
  build: {
    // The bundled Mn₃Ga POWGEN example pattern (~240 KB, embedded via ?raw) puts
    // the main chunk over Vite's default 500 KB notice; that is expected here.
    chunkSizeWarningLimit: 800,
  },
  test: {
    globals: true,
    environment: "node",
    // The pattern is written again in scripts/ci/test-shards.mjs, which checks that CI ran every test file.
    include: ["src/**/*.{test,spec}.ts"],
    // CI's machines (--shard) share the files by measured time.
    sequence: { sequencer: ShardSequencer },
  },
}));
