/**
 * Registers the built site's isolation service worker (public/isolation-sw.js),
 * which adds the headers GitHub Pages cannot send (crossOriginIsolation.ts).
 *
 * Only where it can matter: a production build (the dev and preview servers send
 * the headers themselves), a page that is not isolated already, and a browser
 * with `performance.memory` — Chromium, the one engine whose memory measurement
 * isolation unlocks. It never reloads the page: isolation takes effect from the
 * next load, and until then the memory pill counts the page alone.
 */

export interface IsolationWorkerEnv {
  readonly production: boolean;
  readonly crossOriginIsolated: boolean;
  readonly secureContext: boolean;
  readonly chromiumMemory: boolean;
  readonly serviceWorker: boolean;
}

export function shouldRegisterIsolationWorker(env: IsolationWorkerEnv): boolean {
  return env.production && !env.crossOriginIsolated && env.secureContext && env.chromiumMemory && env.serviceWorker;
}

/** Register the worker at the site's base path (its scope), if {@link shouldRegisterIsolationWorker} says so. */
export function registerIsolationWorker(base: string, production: boolean): void {
  const env: IsolationWorkerEnv = {
    production,
    crossOriginIsolated: globalThis.crossOriginIsolated === true,
    secureContext: globalThis.isSecureContext === true,
    chromiumMemory: typeof performance !== "undefined" && "memory" in performance,
    serviceWorker: typeof navigator !== "undefined" && "serviceWorker" in navigator,
  };
  if (!shouldRegisterIsolationWorker(env)) return;
  navigator.serviceWorker.register(`${base}isolation-sw.js`, { scope: base }).catch((e: unknown) => {
    // Not fatal: the page works as before, and the memory pill counts the page alone.
    console.warn("Isolation service worker not registered:", e);
  });
}
