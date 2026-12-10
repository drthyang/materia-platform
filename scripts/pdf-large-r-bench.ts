/**
 * Timings of the real-space PDF model and of a refinement on long fit windows
 * (docs/plans/PDF_LARGE_R_PERFORMANCE.md): the GaTa4Se8 demo's structure and
 * converged values with Qbroad = 0.015 Å⁻¹, against a synthetic G(r) on the
 * demo's grid (Δr 0.01 Å, the demo's Qmax) carried out to each window's end.
 * The demo's own data stop at 30 Å, so the observations are the model's curve
 * at the demo's values plus a fixed ripple, and the fits start from a scale
 * 4 % high and a cell 0.004 Å long.
 *
 * One thread, in this process, per window 1.5–R Å:
 *
 *   pairs       the pair list built (what `buildPdfProblem` builds), and one read of it
 *   G(r)        one `computeGofR` on the model grid, the pairs given
 *   bandLimit   one termination convolution of that curve, and of its data
 *               window's rows alone (`bandLimitWindow`, where the build has it)
 *   columns     one `analyticColumns` pass: Qdamp, Qbroad, δ1, δ2 and the 7 U (11 columns)
 *   LM ×1       `refine` with pdfScale and the cell length free, `maxIterations` 1:
 *               the start, one Jacobian, the trial steps, the covariance Jacobian
 *   refine      the same fit run to convergence (only with --converge, or when
 *               the state file has no converged values for the window yet)
 *   again       that fit run again from its converged values
 *   curves      `pdfCurves` at the converged values (what a page or a tool
 *               recomputes after a fit to draw it)
 *
 * Each fit is reported with its evaluations (calls of `calculate`) and its
 * pair sums (reads of the pair list): an evaluation answered from a kept
 * curve is no pair sum.
 *
 * With --pool, also MCP's `refine_pdf` on the same fit, on this machine's
 * worker threads: the wall time, and how long the main thread was busy.
 *
 * Each timing is a wall time; the processor time of the process is recorded
 * beside it (printed on its own line, and in the JSON), since another
 * program's load stretches the wall time and hardly the processor time.
 *
 * Every result is hashed (SHA-256 of the float64 bytes): two runs that print
 * the same hashes computed the same numbers bit for bit.
 *
 * Run it through scripts/pdf-large-r-bench.mjs, which bundles it for node
 * (with `--src <dir>`, against another checkout's `src`: the same script on
 * an earlier commit's code).
 * Options: --windows 25,50,75,100 · --label <name> · --json <file> ·
 * --state <file> (converged values kept between runs; default
 * dist/pdf-large-r-bench-state.json) · --converge · --pool · --only-pool ·
 * --repeat <n> (the short timings are the least of n, default 3).
 */

import { performance } from "node:perf_hooks";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import os from "node:os";
import { gata4se8PdfExample } from "@/examples/gata4se8Pdf";
import { maybeRunAsEvaluator } from "@/mcp/nodeEvaluator";
import { refine_pdf } from "@/mcp/tools";
import { refine, type RefinementProblem } from "@/core/refinement/engine";
import type { RefinementParameter, RefinementResult } from "@/core/refinement/types";
import type { PdfPattern } from "@/core/diffraction/types";
import { resolveTies } from "@/core/refinement/constraints";
import { applyParameters } from "@/core/workflow/apply";
import { expandStructureAtoms } from "@/core/diffraction/structureFactor";
import { buildPdfProblem, buildPdfSpec, pdfCurves, terminationPlanFor, windowFor, PDF_DEFAULTS } from "@/core/workflow/pdf";
import { computeGofR, pairReach, pairReachToBuild, type PdfModelParams } from "@/core/pdf/forwardModel";
import { colocatedGroups, pairSourceFor, CompactPairs } from "@/core/pdf/pairEnumerator";
import * as termination from "@/core/pdf/termination";

const { bandLimit } = termination;
/** The windowed termination, in the builds that have it. */
const bandLimitWindow = (termination as { bandLimitWindow?: (g: ArrayLike<number>, r0: number, h: number, qmax: number, offset: number, length: number) => Float64Array }).bandLimitWindow;

// Every read of a stored pair list is one pair sum (the lists here are all within the storage budget).
let pairSums = 0;
const readPairs = CompactPairs.prototype.forEachChunk;
CompactPairs.prototype.forEachChunk = function (this: CompactPairs, visit) {
  pairSums++;
  readPairs.call(this, visit);
};

const QBROAD = 0.015;
const R_MIN = 1.5;
const R_STEP = 0.01;
const ANALYTIC_IDS = ["qdamp", "qbroad", "delta1", "delta2"];
const LM_FREE = ["pdfScale", "cell_a"];

interface Args {
  windows: number[];
  label: string;
  json: string | null;
  state: string;
  converge: boolean;
  pool: boolean;
  onlyPool: boolean;
  repeat: number;
}

function parseArgs(argv: readonly string[]): Args {
  const value = (name: string): string | undefined => {
    const at = argv.indexOf(name);
    return at >= 0 ? argv[at + 1] : undefined;
  };
  return {
    windows: (value("--windows") ?? "25,50,75,100").split(",").map(Number).filter((w) => w > R_MIN),
    label: value("--label") ?? "run",
    json: value("--json") ?? null,
    state: resolve(value("--state") ?? "dist/pdf-large-r-bench-state.json"),
    converge: argv.includes("--converge"),
    pool: argv.includes("--pool") || argv.includes("--only-pool"),
    onlyPool: argv.includes("--only-pool"),
    repeat: Math.max(1, Number(value("--repeat") ?? 3)),
  };
}

const sha = (parts: readonly (Float64Array | string)[]): string => {
  const h = createHash("sha256");
  for (const p of parts) h.update(typeof p === "string" ? p : new Uint8Array(p.buffer, p.byteOffset, p.byteLength));
  return h.digest("hex").slice(0, 16);
};

/** A result's numbers, in a fixed order, as float64 bytes and text. */
function resultHash(r: RefinementResult): string {
  const ids = Object.keys(r.parameters).sort();
  return sha([
    r.status,
    Float64Array.from(ids.map((id) => r.parameters[id]!)),
    Float64Array.from(Object.keys(r.esd).sort().map((id) => r.esd[id]!)),
    Float64Array.from(r.history.map((h) => h.chiSquared)),
    Float64Array.from([r.agreement.rFactor, r.agreement.rWeighted ?? NaN, r.agreement.rExpected ?? NaN, r.agreement.goodnessOfFit ?? NaN]),
    JSON.stringify(r.diagnostics ?? null),
  ]);
}

/**
 * The least of `n` timings of `run`, and its last value: the wall time (ms),
 * and the processor time this process spent (`cpu`, ms, user + system), which
 * a busy machine inflates far less than it does the wall time.
 */
function timed<T>(n: number, run: () => T): { ms: number; cpu: number; value: T } {
  let best = Infinity;
  let cpu = Infinity;
  let value!: T;
  for (let i = 0; i < n; i++) {
    const c0 = process.cpuUsage();
    const t0 = performance.now();
    value = run();
    best = Math.min(best, performance.now() - t0);
    const c = process.cpuUsage(c0);
    cpu = Math.min(cpu, (c.user + c.system) / 1000);
  }
  return { ms: best, cpu, value };
}

/** `problem` with its evaluations counted, and the pair sums since it was wrapped. */
function counted(problem: RefinementProblem): { problem: RefinementProblem; calls: () => number; sums: () => number } {
  let calls = 0;
  const sums0 = pairSums;
  return {
    problem: { ...problem, calculate: (values, options) => { calls++; return problem.calculate(values, options); } },
    calls: () => calls,
    sums: () => pairSums - sums0,
  };
}

interface WindowRow {
  window: number;
  gridPoints: number;
  pairs: number;
  pairStore: string;
  pairBuildMs: number;
  pairReadMs: number;
  gofrMs: number;
  bandLimitMs: number;
  bandLimitWindowMs: number | null;
  columnsMs: number;
  columns: number;
  lm1Ms: number;
  lm1Evals: number;
  lm1Sums: number;
  refineMs: number | null;
  refineEvals: number | null;
  refineSums: number | null;
  refineIterations: number | null;
  refineStatus: string | null;
  againMs: number;
  againEvals: number;
  againSums: number;
  againIterations: number;
  againStatus: string;
  curvesMs: number;
  rw: number;
  poolMs: number | null;
  poolBusyMs: number | null;
  poolWorkers: number | null;
  /** Processor time (ms) of each timed row, by the row's name. */
  cpu: Record<string, number>;
  load: number[];
  hashes: Record<string, string>;
}

function benchWindow(rMax: number, args: Args, state: Record<string, Record<string, number>>): { row: WindowRow; pattern: PdfPattern; start: RefinementParameter[]; bindings: ReturnType<typeof buildPdfSpec>["bindings"]; restraints: ReturnType<typeof buildPdfSpec>["restraints"] } {
  const ex = gata4se8PdfExample();
  const fitRange = { min: R_MIN, max: rMax };
  const nPoints = Math.round(rMax / R_STEP);
  const blank: PdfPattern = {
    id: "bench", name: `GaTa4Se8 synthetic to ${rMax} Å`, scatteringType: ex.pattern.scatteringType,
    ...(ex.pattern.qmax !== undefined ? { qmax: ex.pattern.qmax } : {}),
    points: Array.from({ length: nPoints }, (_, k) => ({ r: (k + 1) * R_STEP, gObs: 0 })),
  };
  const spec = buildPdfSpec(ex.structure, blank);
  for (const id of Object.keys(ex.refinedParams)) {
    if (!spec.params.some((p) => p.id === id)) throw new Error(`the demo's value ${id} has no row in the spec`);
  }
  // The demo's converged values, Qbroad set, every row held: the truth.
  const truth: RefinementParameter[] = spec.params.map((p) => {
    const v = p.id === "qbroad" ? QBROAD : ex.refinedParams[p.id] ?? p.value;
    return { ...p, value: v, initialValue: v, fixed: true };
  });
  const truthValues = Object.fromEntries(truth.map((p) => [p.id, p.value]));
  const hashes: Record<string, string> = {};
  const load0 = os.loadavg()[0]!;

  // The model at the truth: the grid, the atoms, the pairs.
  const rValues = blank.points.map((p) => p.r);
  const { i0, i1 } = windowFor(rValues, fitRange);
  const plan = terminationPlanFor(blank, rValues.slice(i0, i1));
  const grid = plan.modelGrid;
  const applied = applyParameters(ex.structure, spec.bindings, resolveTies(truth, truthValues));
  const cell = applied.model.cell;
  const atoms = expandStructureAtoms(applied.model);
  const params: PdfModelParams = { scatteringType: blank.scatteringType, ...(applied.pdf ?? PDF_DEFAULTS) };
  const groups = colocatedGroups(atoms);
  const rReach = grid[grid.length - 1]! + pairReachToBuild(pairReach(cell, atoms, params, grid[grid.length - 1]!));
  const few = rMax <= 50 ? args.repeat : 1;

  // The observations: the model at the truth, plus a fixed ripple (a fit of exact data ends on round-off).
  const truthProblem = buildPdfProblem(ex.structure, blank, truth, spec.bindings, spec.restraints, fitRange);
  const yTruth = truthProblem.calculate(truthValues);
  hashes.calc = sha([yTruth]);
  const pattern: PdfPattern = { ...blank, points: blank.points.map((p, k) => ({ r: p.r, gObs: yTruth[k]! + (p.r >= R_MIN ? 0.02 * Math.sin(1.7 * p.r) : 0) })) };

  // The fit: the scale and the cell length free, from a start beside the truth.
  const start: RefinementParameter[] = truth.map((p) => {
    if (p.id === "pdfScale") return { ...p, value: p.value * 1.04, fixed: false };
    if (p.id === "cell_a") return { ...p, value: p.value + 0.004, fixed: false };
    return p;
  });
  if (start.filter((p) => !p.fixed).map((p) => p.id).join() !== LM_FREE.join()) throw new Error("the free set is not pdfScale and cell_a");
  const fitted = { pattern, start, bindings: spec.bindings, restraints: spec.restraints };
  if (args.onlyPool) {
    const none = NaN;
    return {
      ...fitted,
      row: {
        window: rMax, gridPoints: grid.length, pairs: none, pairStore: "—", pairBuildMs: none, pairReadMs: none, gofrMs: none, bandLimitMs: none, bandLimitWindowMs: null,
        columnsMs: none, columns: 0, lm1Ms: none, lm1Evals: 0, lm1Sums: 0, refineMs: null, refineEvals: null, refineSums: null, refineIterations: null, refineStatus: null,
        againMs: none, againEvals: 0, againSums: 0, againIterations: 0, againStatus: "—", curvesMs: none, rw: none, poolMs: null, poolBusyMs: null, poolWorkers: null, cpu: {},
        load: [load0, os.loadavg()[0]!], hashes,
      },
    };
  }

  const built = timed(few, () => pairSourceFor(cell, atoms, rReach, groups));
  const pairs = built.value;
  const read = timed(few, () => {
    let n = 0;
    pairs.forEachChunk((c) => { n += c.length; });
    return n;
  });
  const g = timed(few, () => computeGofR(cell, atoms, grid, params, pairs, groups));
  hashes.gofr = sha([g.value]);
  const limited = timed(args.repeat, () => bandLimit(g.value, grid[0]!, plan.step, plan.qmax));
  hashes.bandLimit = sha([limited.value]);
  // The data window's rows alone, as the problem asks for them; the hash is of bandLimit's own rows there.
  const windowed = bandLimitWindow && plan.terminate ? timed(args.repeat, () => bandLimitWindow(g.value, grid[0]!, plan.step, plan.qmax, plan.sliceOffset, i1 - i0)) : null;
  hashes.window = sha([windowed ? windowed.value : limited.value.subarray(plan.sliceOffset, plan.sliceOffset + (i1 - i0))]);

  // The analytic pass, on the problem whose pairs the truth's evaluation has built.
  const analyticFree = truth.filter((p) => ANALYTIC_IDS.includes(p.id) || p.id.startsWith("U_"));
  const cols = timed(1, () => truthProblem.analyticColumns!(analyticFree, analyticFree.map((p) => p.value)));
  if (cols.value.some((c) => c === null)) throw new Error("an analytic column came back null");
  hashes.columns = sha(cols.value.map((c) => c!));

  const build = (ps: readonly RefinementParameter[]): RefinementProblem => buildPdfProblem(ex.structure, pattern, ps, spec.bindings, spec.restraints, fitRange);
  const options = { analyticDerivatives: true };

  const one = counted(build(start));
  const lm1 = timed(1, () => refine(one.problem, { ...options, maxIterations: 1 }));
  const lm1Sums = one.sums();
  hashes.lm1 = resultHash(lm1.value);

  const key = String(rMax);
  const cpu: Record<string, number> = { pairBuild: built.cpu, pairRead: read.cpu, gofr: g.cpu, bandLimit: limited.cpu, ...(windowed ? { bandLimitWindow: windowed.cpu } : {}), columns: cols.cpu, lm1: lm1.cpu };
  let refineMs: number | null = null;
  let refineEvals: number | null = null;
  let refineSums: number | null = null;
  let refineIterations: number | null = null;
  let refineStatus: string | null = null;
  if (args.converge || !state[key]) {
    const full = counted(build(start));
    const fit = timed(1, () => refine(full.problem, { ...options, maxIterations: 30 }));
    refineMs = fit.ms;
    cpu.refine = fit.cpu;
    refineEvals = full.calls();
    refineSums = full.sums();
    refineIterations = fit.value.history.length;
    refineStatus = fit.value.status;
    hashes.refine = resultHash(fit.value);
    if (state[key] && Object.keys(fit.value.parameters).some((id) => !Object.is(state[key]![id], fit.value.parameters[id]))) {
      throw new Error(`window ${rMax}: the converged values differ from the state file's (not bit-identical to the run that wrote it)`);
    }
    state[key] = fit.value.parameters;
  }
  const converged = start.map((p) => ({ ...p, value: state[key]![p.id] ?? p.value }));

  const second = counted(build(converged));
  const again = timed(1, () => refine(second.problem, { ...options, maxIterations: 30 }));
  const againSums = second.sums();
  hashes.again = resultHash(again.value);

  const drawn = timed(few, () => pdfCurves(ex.structure, pattern, converged, spec.bindings, fitRange));
  hashes.curves = sha([Float64Array.from(drawn.value.yCalc)]);

  const row: WindowRow = {
    window: rMax,
    gridPoints: grid.length,
    pairs: read.value,
    pairStore: pairs instanceof CompactPairs ? `${(pairs.bytes / 2 ** 20).toFixed(1)} MiB` : "streamed",
    pairBuildMs: built.ms,
    pairReadMs: read.ms,
    gofrMs: g.ms,
    bandLimitMs: limited.ms,
    bandLimitWindowMs: windowed ? windowed.ms : null,
    columnsMs: cols.ms,
    columns: cols.value.length,
    lm1Ms: lm1.ms,
    lm1Evals: one.calls(),
    lm1Sums,
    refineMs, refineEvals, refineSums, refineIterations, refineStatus,
    againMs: again.ms,
    againEvals: second.calls(),
    againSums,
    againIterations: again.value.history.length,
    againStatus: again.value.status,
    curvesMs: drawn.ms,
    rw: again.value.agreement.rWeighted ?? NaN,
    poolMs: null, poolBusyMs: null, poolWorkers: null,
    cpu: { ...cpu, again: again.cpu, curves: drawn.cpu },
    load: [load0, os.loadavg()[0]!],
    hashes,
  };
  return { ...fitted, row };
}

async function benchPool(row: WindowRow, w: ReturnType<typeof benchWindow>): Promise<void> {
  const ex = gata4se8PdfExample();
  const elu0 = performance.eventLoopUtilization();
  const c0 = process.cpuUsage();
  const t0 = performance.now();
  const out = await refine_pdf({ structure: ex.structure, pattern: w.pattern, parameters: w.start, bindings: w.bindings, restraints: w.restraints, fitRange: { min: R_MIN, max: row.window }, maxIterations: 30 });
  row.poolMs = performance.now() - t0;
  row.poolBusyMs = performance.eventLoopUtilization(elu0).active;
  const c = process.cpuUsage(c0);
  // Every thread's processor time: the main thread's and the workers'.
  row.cpu.pool = (c.user + c.system) / 1000;
  row.poolWorkers = out.parallel?.workers ?? 0;
  row.load = [row.load[0]!, os.loadavg()[0]!];
  row.hashes.pool = resultHash(out.result) + ":" + sha([Float64Array.from(out.residual.gCalc)]);
}

const ms = (v: number | null): string => (v === null || Number.isNaN(v) ? "—" : v >= 10000 ? `${(v / 1000).toFixed(1)} s` : `${v.toFixed(v >= 100 ? 0 : 1)} ms`);

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const state: Record<string, Record<string, number>> = existsSync(args.state) ? JSON.parse(readFileSync(args.state, "utf8")) : {};
  const rows: WindowRow[] = [];
  for (const rMax of args.windows) {
    const w = benchWindow(rMax, args, state);
    if (args.pool) await benchPool(w.row, w);
    rows.push(w.row);
    mkdirSync(dirname(args.state), { recursive: true });
    writeFileSync(args.state, JSON.stringify(state));
    const r = w.row;
    console.log(
      `[${args.label}] 1.5–${r.window} Å · grid ${r.gridPoints} · pairs ${r.pairs} (${r.pairStore}) · load ${r.load.map((l) => l.toFixed(1)).join("→")}\n` +
      `  pairs build ${ms(r.pairBuildMs)} · read ${ms(r.pairReadMs)} · G(r) ${ms(r.gofrMs)} · bandLimit ${ms(r.bandLimitMs)}${r.bandLimitWindowMs !== null ? ` (window ${ms(r.bandLimitWindowMs)})` : ""} · columns(${r.columns}) ${ms(r.columnsMs)}\n` +
      `  LM×1 ${ms(r.lm1Ms)} (${r.lm1Evals} evaluations, ${r.lm1Sums} pair sums) · refine ${ms(r.refineMs)}${r.refineEvals !== null ? ` (${r.refineEvals} evaluations, ${r.refineSums} pair sums, ${r.refineIterations} cycles, ${r.refineStatus})` : ""}` +
      ` · again ${ms(r.againMs)} (${r.againEvals} evaluations, ${r.againSums} pair sums, ${r.againIterations} cycles, ${r.againStatus}) · curves ${ms(r.curvesMs)} · Rw ${(100 * r.rw).toFixed(3)} %\n` +
      (r.poolMs !== null ? `  refine_pdf on ${r.poolWorkers} workers: wall ${ms(r.poolMs)}, main thread busy ${ms(r.poolBusyMs)}, processor time ${ms(r.cpu.pool ?? null)}\n` : "") +
      `  processor time: ${Object.entries(r.cpu).filter(([k]) => k !== "pool").map(([k, v]) => `${k} ${ms(v)}`).join(" · ")}\n` +
      `  ${Object.entries(r.hashes).map(([k, v]) => `${k} ${v}`).join(" · ")}`,
    );
  }
  if (args.json) {
    mkdirSync(dirname(resolve(args.json)), { recursive: true });
    writeFileSync(resolve(args.json), JSON.stringify({ label: args.label, node: process.version, cpu: os.cpus()[0]?.model, cores: os.availableParallelism(), rows }, null, 2));
  }
}

// Re-executed as a worker thread of MCP's evaluator pool (--pool), this bundle serves evaluations.
maybeRunAsEvaluator()
  .then((isEvaluator) => (isEvaluator ? undefined : main()))
  .catch((e) => {
    console.error(e instanceof Error ? e.stack ?? e.message : String(e));
    process.exit(1);
  });
