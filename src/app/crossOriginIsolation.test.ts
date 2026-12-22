import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { crossOriginIsolationHeaders } from "@/app/crossOriginIsolation";
import { shouldRegisterIsolationWorker, type IsolationWorkerEnv } from "@/app/isolationWorker";

describe("cross-origin isolation", () => {
  it("is the same pair of headers in the built site's service worker", () => {
    const sw = readFileSync(new URL("../../public/isolation-sw.js", import.meta.url), "utf8");
    for (const [name, value] of Object.entries(crossOriginIsolationHeaders)) {
      expect(sw).toContain(`"${name}": "${value}"`);
    }
    // credentialless: the Google Fonts stylesheet loads without CORS and has no CORP header.
    expect(crossOriginIsolationHeaders["Cross-Origin-Embedder-Policy"]).toBe("credentialless");
  });

  it("is sent by the dev and preview servers", () => {
    const config = readFileSync(new URL("../../vite.config.ts", import.meta.url), "utf8");
    expect(config).toContain("server: { headers: { ...crossOriginIsolationHeaders } }");
    expect(config).toContain("preview: { headers: { ...crossOriginIsolationHeaders } }");
  });
});

describe("shouldRegisterIsolationWorker", () => {
  const built: IsolationWorkerEnv = { production: true, crossOriginIsolated: false, secureContext: true, chromiumMemory: true, serviceWorker: true };

  it("registers on the built site in Chromium, when the page is not isolated yet", () => {
    expect(shouldRegisterIsolationWorker(built)).toBe(true);
  });

  it("does not register in development, on an isolated page, or outside Chromium", () => {
    expect(shouldRegisterIsolationWorker({ ...built, production: false })).toBe(false);
    expect(shouldRegisterIsolationWorker({ ...built, crossOriginIsolated: true })).toBe(false);
    expect(shouldRegisterIsolationWorker({ ...built, chromiumMemory: false })).toBe(false);
    expect(shouldRegisterIsolationWorker({ ...built, serviceWorker: false })).toBe(false);
    expect(shouldRegisterIsolationWorker({ ...built, secureContext: false })).toBe(false);
  });
});
