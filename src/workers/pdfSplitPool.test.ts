import { describe, it, expect } from "vitest";
import { refine, refineParallel } from "@/core/refinement/engine";
import { buildPdfProblem } from "@/core/workflow/pdf";
import type { PdfPattern } from "@/core/diffraction/types";
import { BAND_LIMIT_INLINE_PRODUCTS, runBandLimitJob, splitsByBlock } from "@/workers/pdfSplitPool";
import { bandLimit } from "@/core/pdf/termination";
import { expectBitIdentical, gataSplitCase, inProcessSplitPool, mixedSiteSplitCase, type RecordedJob, type SplitCase } from "@/testSupport/pdfSplitCases";

/**
 * The driver's side of a split PDF pool (workers/pdfSplitPool), which the
 * browser's pool and MCP's both run: the workers' blocks joined, the
 * termination shared among the workers by rows, the windows placed. Whatever
 * the number of workers and however the termination is shared, the vectors
 * are `calculate`'s and `analyticColumns`', bit for bit.
 */
describe("the split PDF pool's driver", () => {
  for (const make of [gataSplitCase, mixedSiteSplitCase]) {
    const c = make();
    it(`gives calculate and the analytic columns bit for bit, the termination shared by rows or summed by the driver: ${c.name}`, async () => {
      const whole = c.build(c.params);
      const free = c.params.filter(c.free);
      const window = whole.split.window;
      expect(whole.split.termination).not.toBeNull();
      expect(window.offset).toBeGreaterThan(0);
      expect(window.offset + window.length).toBeLessThan(whole.split.gridLength);
      for (const count of [1, 3, 7, 16]) {
        const jobs: RecordedJob[] = [];
        const shared = inProcessSplitPool(c, c.params, count, 0, jobs);
        const none: RecordedJob[] = [];
        const inline = inProcessSplitPool(c, c.params, count, Infinity, none);
        for (const [s, values] of c.sets.entries()) {
          const refG = whole.calculate(values);
          jobs.length = 0;
          // Two sets in one batch: each worker gets a contiguous run of the window's rows, of both curves.
          const got = await shared.evaluate([values, c.sets[0]!]);
          expectBitIdentical(got[0]!, refG, `${count} workers, shared, set ${s}, G`);
          expect(jobs.map((j) => j.worker)).toEqual(Array.from({ length: count }, (_, w) => w));
          expect(jobs.every((j) => j.curves === 2)).toBe(true);
          expect(jobs[0]!.offset).toBe(window.offset);
          jobs.forEach((j, w) => w > 0 && expect(j.offset).toBe(jobs[w - 1]!.offset + jobs[w - 1]!.length));
          expect(jobs.reduce((n, j) => n + j.length, 0)).toBe(window.length);
          expectBitIdentical((await inline.evaluate([values]))[0]!, refG, `${count} workers, on the driver, set ${s}, G`);

          const freeValues = free.map((p) => values[p.id]!);
          const refCols = whole.analyticColumns!(free, freeValues);
          const analytic = refCols.filter((col) => col !== null).length;
          expect(analytic).toBeGreaterThan(4);
          jobs.length = 0;
          const cols = await shared.analyticColumns!(free, freeValues);
          const own = await inline.analyticColumns!(free, freeValues);
          refCols.forEach((col, j) => {
            if (!col) return expect([cols[j], own[j]]).toEqual([null, null]);
            expectBitIdentical(cols[j]!, col, `${count} workers, shared, set ${s}, ∂/∂${free[j]!.id}`);
            expectBitIdentical(own[j]!, col, `${count} workers, on the driver, set ${s}, ∂/∂${free[j]!.id}`);
          });
          // The columns left to finite differences are not sent.
          expect(jobs.every((j) => j.curves === analytic)).toBe(true);
        }
        expect(none.length).toBe(0);
      }
    }, 120_000);
  }

  it("by default sums a single short curve itself and shares a Jacobian's worth", async () => {
    const c = gataSplitCase();
    const whole = c.build(c.params);
    const free = c.params.filter(c.free);
    const values = c.sets[1]!;
    const freeValues = free.map((p) => values[p.id]!);
    const analytic = whole.analyticColumns!(free, freeValues).filter((col) => col !== null).length;
    const one = whole.split.window.length * whole.split.gridLength;
    expect(one).toBeLessThan(BAND_LIMIT_INLINE_PRODUCTS);
    expect(analytic * one).toBeGreaterThan(BAND_LIMIT_INLINE_PRODUCTS);
    const jobs: RecordedJob[] = [];
    const pool = inProcessSplitPool(c, c.params, 3, undefined, jobs);
    await pool.evaluate([values]);
    expect(jobs.length).toBe(0);
    await pool.analyticColumns!(free, freeValues);
    expect(jobs.length).toBe(3);
  });

  it("a problem with no termination: the window is cut from the joined curve, and no worker is asked", async () => {
    const c = gataSplitCase();
    const { qmax: _qmax, ...rest } = c.pattern;
    const plain: PdfPattern = rest;
    const bare: SplitCase = { ...c, pattern: plain, build: (params, shard) => buildPdfProblem(c.structure, plain, params, c.bindings, c.restraints, c.fitRange, shard) };
    const whole = bare.build(bare.params);
    expect(whole.split.termination).toBeNull();
    expect(whole.split.window).toEqual({ offset: 0, length: whole.split.gridLength });
    const jobs: RecordedJob[] = [];
    const pool = inProcessSplitPool(bare, bare.params, 4, 0, jobs);
    for (const [s, values] of bare.sets.entries()) {
      expectBitIdentical((await pool.evaluate([values]))[0]!, whole.calculate(values), `set ${s}`);
    }
    expect(jobs.length).toBe(0);
  });

  it("refines on the pool to the serial result bit for bit, the driver's own problem never evaluating", async () => {
    const c = gataSplitCase();
    const start = c.params.map((p) => (c.free(p) && p.id !== "spdiameter" ? { ...p, fixed: false, value: p.id === "cell_a" ? p.value * 1.002 : p.id.startsWith("U_") ? p.value * 1.1 : p.id.startsWith("pos") ? 0.002 : p.value * 1.03 } : { ...p, fixed: true }));
    const opts = { maxIterations: 2, analyticDerivatives: true } as const;
    const serial = refine(c.build(start), opts);
    const driver = { ...c.build(start), calculate: (): Float64Array => { throw new Error("the driver evaluated"); }, analyticColumns: (): (Float64Array | null)[] => { throw new Error("the driver took the columns"); } };
    for (const inlineBelow of [0, undefined, Infinity]) {
      const pooled = await refineParallel(driver, opts, inProcessSplitPool(c, start, 3, inlineBelow), { analyticOnDriver: true });
      expect(pooled).toStrictEqual(serial);
    }
  }, 60_000);

  it("a termination job is bandLimit's rows of each curve, and a spec splits only as a single-phase PDF", () => {
    const g = Float64Array.from({ length: 300 }, (_, k) => Math.sin(0.37 * k) / (1 + 0.01 * k));
    const h = Float64Array.from(g, (v) => 2 * v + 0.1);
    const [a, b] = runBandLimitJob({ curves: [g, h], r0: 0.4, step: 0.01, qmax: 25, offset: 20, length: 200 });
    expectBitIdentical(a!, bandLimit(g, 0.4, 0.01, 25).subarray(20, 220), "first curve");
    expectBitIdentical(b!, bandLimit(h, 0.4, 0.01, 25).subarray(20, 220), "second curve");
    const c = gataSplitCase();
    const spec = { kind: "pdf" as const, structure: c.structure, pattern: c.pattern, parameters: c.params, bindings: [...c.bindings] };
    expect(splitsByBlock(spec)).toBe(true);
    expect(splitsByBlock({ ...spec, extraPhases: [] })).toBe(true);
    expect(splitsByBlock({ ...spec, extraPhases: [c.structure] })).toBe(false);
  });
});
