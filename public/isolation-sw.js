/*
 * Cross-origin isolation for the built site. GitHub Pages cannot set response
 * headers, so this service worker adds the two that isolate the page
 * (src/app/crossOriginIsolation.ts, whose values these must match; a test checks)
 * to the site's own documents and worker scripts. Isolation lets Chromium count
 * the workers' memory in the header's memory pill.
 *
 * Registered only by a production build in Chromium (src/app/isolationWorker.ts).
 * It caches nothing: every request still goes to the network, and every other
 * request (scripts, data, fonts, the Agent's calls) is left alone.
 */
const HEADERS = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "credentialless",
};

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
  const request = event.request;
  // The policy travels on documents and on worker scripts (a dedicated worker
  // of an isolated page must carry it too); nothing else needs it.
  if (request.mode !== "navigate" && request.destination !== "worker") return;
  if (new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(
    fetch(request).then((response) => {
      // A redirect or a network error passes through as it is: its headers are not ours to set.
      if (response.type === "opaqueredirect" || response.status === 0) return response;
      const headers = new Headers(response.headers);
      for (const [name, value] of Object.entries(HEADERS)) headers.set(name, value);
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    }),
  );
});
