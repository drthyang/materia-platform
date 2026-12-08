import { describe, it, expect, vi } from "vitest";
import { formatBytes, memoryShare, memoryTooltip, readMemory, readPageHeap, summarizeMeasurement, type MemoryEnv, type MemoryMeasurement } from "@/app/memoryUsage";

const MB = 2 ** 20;
const GB = 2 ** 30;

/**
 * What desktop Chrome 158 returned on the isolated dev server with two workers
 * each holding a 160 MB Float64Array (rounded to whole bytes as listed there):
 * one JavaScript entry per worker, the window's own, and unattributed entries.
 */
const twoWorkers: MemoryMeasurement = {
  bytes: 367_600_000,
  breakdown: [
    { bytes: 100_000, attribution: [], types: ["DOM"] },
    { bytes: 160_300_000, attribution: [{ url: "blob:http://localhost:5173/w", scope: "DedicatedWorkerGlobalScope" }], types: ["JavaScript"] },
    { bytes: 21_700_000, attribution: [{ url: "http://localhost:5173/materia-platform/", scope: "Window" }], types: ["JavaScript"] },
    { bytes: 160_300_000, attribution: [{ url: "blob:http://localhost:5173/w", scope: "DedicatedWorkerGlobalScope" }], types: ["JavaScript"] },
    { bytes: 25_200_000, attribution: [], types: ["Shared"] },
  ],
};

describe("summarizeMeasurement", () => {
  it("splits the page's share from the workers' and counts the workers", () => {
    expect(summarizeMeasurement(twoWorkers)).toEqual({ bytes: 367_600_000, page: 21_700_000, workers: 320_600_000, workerCount: 2 });
  });

  it("keeps memory shared between the page and a worker in the total only", () => {
    const s = summarizeMeasurement({
      bytes: 30,
      breakdown: [
        { bytes: 10, attribution: [{ scope: "Window" }], types: ["JavaScript"] },
        { bytes: 20, attribution: [{ scope: "Window" }, { scope: "DedicatedWorkerGlobalScope" }], types: ["JavaScript"] },
      ],
    });
    expect(s).toEqual({ bytes: 30, page: 10, workers: 0, workerCount: 0 });
  });

  it("counts the page's canvas and DOM with the page", () => {
    const s = summarizeMeasurement({
      bytes: 3,
      breakdown: [
        { bytes: 1, attribution: [{ scope: "Window" }], types: ["JavaScript"] },
        { bytes: 2, attribution: [{ scope: "Window" }], types: ["Canvas"] },
      ],
    });
    expect(s.page).toBe(3);
  });
});

describe("readMemory", () => {
  const heap = { usedJSHeapSize: 50 * MB };

  it("measures the page and its workers on an isolated page", async () => {
    const measure = vi.fn(async () => twoWorkers);
    const env: MemoryEnv = { crossOriginIsolated: true, performance: { measureUserAgentSpecificMemory: measure, memory: heap }, navigator: { deviceMemory: 16 } };
    const r = await readMemory(env, true);
    expect(measure).toHaveBeenCalledOnce();
    expect(r).toMatchObject({ scope: "all", bytes: 367_600_000, page: 21_700_000, workers: 320_600_000, workerCount: 2, device: 16 * GB });
  });

  it("falls back to the page's heap where the browser refuses the measurement", async () => {
    const env: MemoryEnv = {
      crossOriginIsolated: true,
      performance: { measureUserAgentSpecificMemory: () => Promise.reject(new DOMException("not available", "SecurityError")), memory: heap },
    };
    expect(await readMemory(env, true)).toEqual({ scope: "page", bytes: 50 * MB });
  });

  it("does not ask for the measurement on a page that is not isolated, or once told not to", async () => {
    const measure = vi.fn(async () => twoWorkers);
    expect(await readMemory({ crossOriginIsolated: false, performance: { measureUserAgentSpecificMemory: measure, memory: heap } }, true)).toMatchObject({ scope: "page" });
    expect(await readMemory({ crossOriginIsolated: true, performance: { measureUserAgentSpecificMemory: measure, memory: heap } }, false)).toMatchObject({ scope: "page" });
    expect(measure).not.toHaveBeenCalled();
  });

  it("gives nothing in a browser with neither source (Safari, Firefox)", async () => {
    expect(await readMemory({ crossOriginIsolated: false, performance: {} }, true)).toBeNull();
    expect(readPageHeap({})).toBeNull();
  });

  it("marks the page's heap as a stand-in while the measurement is on its way", () => {
    expect(readPageHeap({ performance: { memory: heap } }, true)).toEqual({ scope: "page", bytes: 50 * MB, pending: true });
  });
});

describe("formatBytes", () => {
  it("reads in MB below a gigabyte and in GB above, in binary units", () => {
    expect(formatBytes(0)).toBe("0.0 MB");
    expect(formatBytes(8.4 * MB)).toBe("8.4 MB");
    expect(formatBytes(184 * MB)).toBe("184 MB");
    expect(formatBytes(999.6 * MB)).toBe("1.0 GB");
    expect(formatBytes(1.24 * GB)).toBe("1.2 GB");
    expect(formatBytes(123 * GB)).toBe("123 GB");
  });
});

describe("memoryShare", () => {
  const at = (bytes: number) => memoryShare({ scope: "all", bytes, device: 16 * GB });

  it("is the share of the device's memory, orange past half and red past three quarters", () => {
    expect(at(4 * GB)).toEqual({ fraction: 0.25, level: "ok" });
    expect(at(8 * GB)?.level).toBe("high");
    expect(at(12 * GB)?.level).toBe("critical");
    expect(at(20 * GB)).toEqual({ fraction: 1, level: "critical" });
  });

  it("is absent where the browser reports no device memory", () => {
    expect(memoryShare({ scope: "page", bytes: MB })).toBeNull();
  });
});

describe("memoryTooltip", () => {
  it("names the page's, the workers' and the shared parts, and the device size", () => {
    const t = memoryTooltip({ scope: "all", bytes: 368 * MB, page: 22 * MB, workers: 320 * MB, workerCount: 2, device: 16 * GB });
    expect(t).toContain("Memory in use: 368 MB — the page 22 MB, 2 workers 320 MB, shared 26 MB.");
    expect(t).toContain("share of the 16 GB this device reports");
    expect(t).toContain("next garbage collection");
  });

  it("says so when no worker is running", () => {
    expect(memoryTooltip({ scope: "all", bytes: 46 * MB, page: 43 * MB, workers: 0, workerCount: 0 })).toContain("no workers running");
  });

  it("tells a stand-in apart from a browser that refuses the measurement", () => {
    expect(memoryTooltip({ scope: "page", bytes: 32 * MB, pending: true })).toContain("for now");
    expect(memoryTooltip({ scope: "page", bytes: 32 * MB })).toContain("the fits' workers are not counted");
  });
});
