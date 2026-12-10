/**
 * How much memory MATERIA holds, for the header's memory pill.
 *
 * Two sources, both Chromium-only:
 *
 *  - `performance.measureUserAgentSpecificMemory()` counts the page AND its
 *    workers — where the fits run (workers/computeClient.ts). Chromium offers it
 *    only on a cross-origin-isolated page (app/crossOriginIsolation.ts) in a
 *    renderer process locked to one site (desktop Chrome; not every embedded
 *    Chromium). It answers at the browser's next garbage collection, which can
 *    take up to about 20 s on an idle page, and counts only the workers alive
 *    then.
 *  - `performance.memory` counts the page's own JavaScript heap, at once. It is
 *    the fallback where the first source is refused.
 *
 * Other browsers have neither, and the pill stays away. Both count typed-array
 * buffers (a 400 MB Float64Array adds 400 MB to either).
 */

/** One entry of a `measureUserAgentSpecificMemory()` result. */
export interface MemoryBreakdownEntry {
  readonly bytes: number;
  /** The contexts the bytes belong to; empty for memory shared between them. */
  readonly attribution: readonly { readonly url?: string; readonly scope?: string }[];
  /** "JavaScript", "DOM", "Canvas", "Shared"… */
  readonly types: readonly string[];
}

export interface MemoryMeasurement {
  readonly bytes: number;
  readonly breakdown: readonly MemoryBreakdownEntry[];
}

/** The parts of the browser this module reads, so tests can stand in for them. */
export interface MemoryEnv {
  readonly crossOriginIsolated?: boolean;
  readonly performance?: {
    readonly measureUserAgentSpecificMemory?: () => Promise<MemoryMeasurement>;
    readonly memory?: { readonly usedJSHeapSize: number };
  };
  /** In GiB, rounded by the browser (Chrome reports 16 on a 16 GB Mac). */
  readonly navigator?: { readonly deviceMemory?: number };
}

export interface MemoryReading {
  /** "all": the page and its workers; "page": the page's JavaScript heap only. */
  readonly scope: "all" | "page";
  readonly bytes: number;
  /** Scope "all": the page's share (every entry attributed to the window). */
  readonly page?: number;
  /** Scope "all": the workers' share, and how many there were. */
  readonly workers?: number;
  readonly workerCount?: number;
  /** The device's memory as the browser reports it, in bytes; absent where it reports none. */
  readonly device?: number;
  /** Scope "page" only: the page-and-workers measurement is on its way (the page's heap stands in until it comes). */
  readonly pending?: boolean;
}

const isWorkerScope = (scope: string | undefined): boolean => !!scope && scope.endsWith("WorkerGlobalScope");

/**
 * Split a measurement into the page's share and the workers'. An entry counts
 * for the page when every context it names is the window, for the workers when
 * every one is a worker; what is left (memory shared between contexts, or not
 * attributed) is in the total only. Each worker has a JavaScript entry of its
 * own, so those entries count the workers.
 */
export function summarizeMeasurement(m: MemoryMeasurement): { bytes: number; page: number; workers: number; workerCount: number } {
  let page = 0;
  let workers = 0;
  let workerCount = 0;
  for (const e of m.breakdown) {
    if (e.attribution.length === 0) continue;
    if (e.attribution.every((a) => a.scope === "Window")) page += e.bytes;
    else if (e.attribution.every((a) => isWorkerScope(a.scope))) {
      workers += e.bytes;
      if (e.attribution.length === 1 && e.types.includes("JavaScript")) workerCount += 1;
    }
  }
  return { bytes: m.bytes, page, workers, workerCount };
}

function deviceBytes(env: MemoryEnv): number | undefined {
  const gib = env.navigator?.deviceMemory;
  return typeof gib === "number" && gib > 0 ? gib * 2 ** 30 : undefined;
}

/**
 * The page's JavaScript heap, read at once; null where the browser has no
 * `performance.memory`. `pending`: the page-and-workers measurement has been
 * asked for and this reading stands in until it comes.
 */
export function readPageHeap(env: MemoryEnv, pending = false): MemoryReading | null {
  const heap = env.performance?.memory;
  if (!heap) return null;
  const device = deviceBytes(env);
  return { scope: "page", bytes: heap.usedJSHeapSize, ...(device !== undefined ? { device } : {}), ...(pending ? { pending } : {}) };
}

/** Whether to ask for the page-and-workers measurement at all. */
export function canMeasureAll(env: MemoryEnv): boolean {
  return env.crossOriginIsolated === true && typeof env.performance?.measureUserAgentSpecificMemory === "function";
}

/**
 * One reading: the page and its workers where the browser allows it (`all`
 * true), else the page's heap. The first source refuses for good where it
 * refuses at all (a SecurityError), so the caller stops asking once a reading
 * comes back with scope "page". Never throws; null where neither source exists.
 */
export async function readMemory(env: MemoryEnv, all: boolean): Promise<MemoryReading | null> {
  if (all && canMeasureAll(env)) {
    try {
      const m = await env.performance!.measureUserAgentSpecificMemory!();
      const device = deviceBytes(env);
      return { scope: "all", ...summarizeMeasurement(m), ...(device !== undefined ? { device } : {}) };
    } catch {
      // Refused (no site-locked process) or aborted: fall back to the page's heap.
    }
  }
  return readPageHeap(env);
}

/** Bytes in the units a person reads: "8.4 MB", "184 MB", "1.2 GB" (binary, as the OS's own monitors count). */
export function formatBytes(bytes: number): string {
  const mb = bytes / 2 ** 20;
  if (mb < 9.95) return `${mb.toFixed(1)} MB`;
  if (Math.round(mb) < 1000) return `${Math.round(mb)} MB`;
  const gb = bytes / 2 ** 30;
  return gb < 99.95 ? `${gb.toFixed(1)} GB` : `${Math.round(gb)} GB`;
}

/**
 * The share of the device's memory in use, and how it reads: past half of it the
 * bar turns orange, past three quarters red. Null without a device figure.
 */
export function memoryShare(r: MemoryReading): { fraction: number; level: "ok" | "high" | "critical" } | null {
  if (!r.device) return null;
  const fraction = Math.min(1, r.bytes / r.device);
  return { fraction, level: fraction >= 0.75 ? "critical" : fraction >= 0.5 ? "high" : "ok" };
}

/** The device's memory as people say it: "16 GB" (the browser reports whole or half GiB). */
function formatDevice(bytes: number): string {
  const gib = bytes / 2 ** 30;
  return Number.isInteger(gib) ? `${gib} GB` : formatBytes(bytes);
}

/** The pill's tooltip: what the figure counts, and what the bar is a share of. */
export function memoryTooltip(r: MemoryReading): string {
  const of = r.device ? ` The bar is its share of the ${formatDevice(r.device)} this device reports.` : "";
  if (r.scope === "all") {
    const n = r.workerCount ?? 0;
    const workers = n > 0 ? `${n} worker${n === 1 ? "" : "s"} ${formatBytes(r.workers ?? 0)}` : "no workers running";
    const shared = formatBytes(Math.max(0, r.bytes - (r.page ?? 0) - (r.workers ?? 0)));
    return `Memory in use: ${formatBytes(r.bytes)} — the page ${formatBytes(r.page ?? 0)}, ${workers}, shared ${shared}.${of} The browser measures it at its next garbage collection, so the figure can be up to about 20 s old, and a fit that ends sooner may not show.`;
  }
  const why = r.pending
    ? "for now: the measurement that counts the fits' workers too waits for the browser's next garbage collection (up to about 20 s)"
    : "the fits' workers are not counted, because this browser does not allow the full measurement here (it needs desktop Chrome on a cross-origin-isolated page)";
  return `Memory in use: ${formatBytes(r.bytes)} in this page's JavaScript heap — ${why}.${of}`;
}
