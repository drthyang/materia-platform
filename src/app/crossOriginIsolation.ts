/**
 * The response headers that make the page cross-origin isolated
 * (`self.crossOriginIsolated`). Chromium measures the memory of the page AND its
 * workers (`performance.measureUserAgentSpecificMemory()`, read by the header's
 * memory pill) only on an isolated page.
 *
 * `credentialless`, not `require-corp`: a cross-origin resource loaded without
 * CORS (the Google Fonts stylesheet in index.html) is fetched without cookies
 * instead of being refused for want of a Cross-Origin-Resource-Policy header.
 * A browser that does not know the value (Safari) treats it as `unsafe-none`:
 * the page is then not isolated, and nothing else changes.
 *
 * The dev and preview servers send these headers (vite.config.ts). GitHub Pages
 * cannot set headers, so the built site adds them in a service worker
 * (public/isolation-sw.js, which repeats the two values; a test keeps them in
 * step). No imports: vite.config.ts loads this file outside the `@/` alias.
 */
export const crossOriginIsolationHeaders = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "credentialless",
} as const;
