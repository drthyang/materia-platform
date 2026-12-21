/**
 * Does a flat single-phase `refine_powder` return the same numbers with and
 * without MCP's worker pool, and which Jacobian does each path take?
 *
 * The tool itself runs both times, in this process. It pools on this machine's
 * worker threads; for the serial run `os.availableParallelism` reads 1, which
 * is what the tool sees on a single-core machine (a pool needs at least 2
 * workers, so 3 cores). Each path runs twice, to tell a path difference from a
 * run-to-run one, and both are set against the engine run directly on the same
 * problem with the closed-form columns off and on.
 *
 * `--time <n>` then times the serial call of each case: the median of n, after
 * one to warm up. `--json <file>` writes every result, to compare two commits.
 * The process exits 1 when a pooled and a serial result differ in any bit.
 *
 * Run it through compare.mjs. Data: examples/mcp and src/examples only.
 */
import os from "node:os";
import { readFileSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { maybeRunAsEvaluator } from "@/mcp/nodeEvaluator";
import { build_refinement, parse_instrument, parse_powder_data, parse_structure, refine_powder } from "@/mcp/tools";
import { withFree } from "@/mcp/host";
import { buildProblemForSpec } from "@/workers/runPowder";
import type { RefinementParameter, RefinementResult } from "@/core/refinement/types";
import { engineRuns, refine, type EngineRun } from "./recordedEngine";

type Args = Parameters<typeof refine_powder>[0];
interface Case { name: string; args: Args }

let workersStarted = 0;
process.on("worker", () => { workersStarted++; });
const realCores = os.availableParallelism;
function setCores(f: () => number): void {
  os.availableParallelism = f;
  syncBuiltinESMExports();
}

function cases(): Case[] {
  const read = (f: string): string => readFileSync(f, "utf8");
  const make = (structureFile: string, patternFile: string, instrumentFile: string, fitRange?: { min: number; max: number }) => {
    const { structure } = parse_structure({ cif: read(structureFile) });
    const { pattern } = parse_powder_data({ text: read(patternFile) });
    const instrument = parse_instrument({ text: read(instrumentFile) });
    const m = build_refinement({ structure, pattern, instrument });
    return (name: string, free: string[], start: (p: RefinementParameter) => number = (p) => p.value): Case => ({
      name,
      args: withFree({ structure, pattern, instrument, parameters: m.parameters.map((p) => ({ ...p, value: start(p) })), bindings: m.bindings, profile: m.profile, free, ...(fitRange ? { fitRange } : {}) }) as unknown as Args,
    });
  };
  const cw = make("examples/mcp/mn3ga_30k_nuclear.cif", "examples/mcp/mn3ga_30k_sim.xye", "examples/mcp/mn3ga_30k.instprm");
  // The demo's window (src/examples/mn3gaPowgen.ts): d 0.414 to 5.03 Å.
  const tof = make("examples/mcp/mn3ga.cif", "src/examples/datasets/mn3ga_powgen_600k.dat", "examples/mcp/powgen_600k.irf", { min: 0.414 * 22585.8, max: 5.03 * 22585.8 });
  const base = ["scale", "bkg*", "cell_*"];
  // Every occupancy beside the scale is one direction too many, and the start is poor: the hard end of what a caller may ask.
  const poor = (p: RefinementParameter): number => (p.kind === "cellLength" ? p.value * 1.003 : p.kind === "bIso" ? p.value * 3 : p.kind === "occupancy" ? 0.8 : p.value);
  return [
    cw("CW simulated, no B or occupancy free (control)", [...base, "profU", "profV", "profW"]),
    cw("CW simulated, B free", [...base, "profU", "profV", "profW", "B_*"]),
    cw("CW simulated, B and one occupancy free", [...base, "profU", "profV", "profW", "B_*", "occ_Mn1*"]),
    cw("CW simulated, every B and occupancy free with the scale, poor start", [...base, "profU", "profV", "profW", "B_*", "occ_*"], poor),
    tof("POWGEN 600 K measured, every B and occupancy free with the scale, poor start", [...base, "B_*", "occ_*"], poor),
    tof("POWGEN 600 K measured, no B or occupancy free (control)", base),
    tof("POWGEN 600 K measured, B free", [...base, "B_*"]),
  ];
}

interface Ran { result: RefinementResult; workers: number | null; threads: number; run: EngineRun | undefined }

async function viaTool(args: Args, cores: () => number): Promise<Ran> {
  setCores(cores);
  engineRuns.length = 0;
  const before = workersStarted;
  try {
    const out = await refine_powder(structuredClone(args));
    await new Promise((r) => setImmediate(r));
    if (engineRuns.length !== 1) throw new Error(`expected one engine run, saw ${engineRuns.length}`);
    return { result: out.result, workers: out.parallel?.workers ?? null, threads: workersStarted - before, run: engineRuns[0] };
  } finally {
    setCores(realCores);
  }
}

function direct(args: Args, analyticDerivatives: boolean): RefinementResult {
  const { structure, pattern, parameters, bindings, profile, fitRange } = structuredClone(args);
  const problem = buildProblemForSpec({ kind: "powder", structure, pattern, parameters, bindings, ...profile, ...(fitRange ? { fitRange } : {}) });
  return refine(problem, { maxIterations: args.maxIterations ?? 20, analyticDerivatives });
}

/** The numbers a caller reads from a result, by name. */
function numbers(r: RefinementResult): Map<string, number> {
  const out = new Map<string, number>();
  for (const [id, v] of Object.entries(r.parameters)) out.set(`value ${id}`, v);
  for (const [id, v] of Object.entries(r.esd)) out.set(`esd ${id}`, v);
  for (const [k, v] of Object.entries(r.agreement)) if (typeof v === "number") out.set(`agreement ${k}`, v);
  r.history.forEach((h, i) => out.set(`history ${i} chiSquared`, h.chiSquared));
  return out;
}

function compare(a: RefinementResult, b: RefinementResult, free: readonly RefinementParameter[]) {
  const [na, nb] = [numbers(a), numbers(b)];
  const keys = [...new Set([...na.keys(), ...nb.keys()])];
  const differ = keys.filter((k) => !Object.is(na.get(k), nb.get(k)));
  const perParameter = free.map((p) => {
    const [va, vb, esd] = [a.parameters[p.id]!, b.parameters[p.id]!, b.esd[p.id] ?? NaN];
    const [ea, eb] = [a.esd[p.id] ?? NaN, b.esd[p.id] ?? NaN];
    return { id: p.id, a: va, b: vb, diff: va - vb, inEsd: Math.abs(va - vb) / esd, esdRel: Math.abs(ea - eb) / Math.abs(eb) };
  });
  return { identical: differ.length === 0 && a.status === b.status, differ: differ.length, of: keys.length, perParameter };
}

const describeRun = (r: Ran): string => {
  const e = r.run!;
  return `${e.driver}, parallel ${r.workers === null ? "null" : `{ workers: ${r.workers} }`}, threads started ${r.threads}, pool batches ${e.poolBatches} (${e.poolSets} sets), analyticDerivatives ${String(e.analyticDerivatives)}, analyticOnDriver ${String(e.analyticOnDriver)}, closed-form columns used ${e.analyticColumns}`;
};
const summary = (r: RefinementResult): string => `${r.status}, ${r.history.length} history rows, wR ${r.agreement.rWeighted}`;

async function main(): Promise<void> {
  console.log(`node ${process.version}, ${realCores()} cores`);
  const option = (name: string): string | undefined => { const at = process.argv.indexOf(name); return at < 0 ? undefined : process.argv[at + 1]; };
  const repeats = Number(option("--time") ?? 0);
  const record: unknown[] = [];
  for (const { name, args } of cases()) {
    const free = args.parameters.filter((p) => !p.fixed && !p.expression);
    const pooled = await viaTool(args, realCores);
    const pooledAgain = await viaTool(args, realCores);
    const serial = await viaTool(args, () => 1);
    const serialAgain = await viaTool(args, () => 1);
    if (pooled.workers === null || pooled.threads !== pooled.workers || pooled.run!.poolSets === 0) throw new Error("the pooled run did not pool");
    if (serial.workers !== null || serial.threads !== 0) throw new Error("the serial run pooled");
    const [fd, analytic] = [direct(args, false), direct(args, true)];
    const same = (a: RefinementResult, b: RefinementResult): string => {
      const c = compare(a, b, free);
      return c.identical ? "identical" : `DIFFERENT (${c.differ} of ${c.of} numbers)`;
    };
    const c = compare(pooled.result, serial.result, free);
    const worst = c.perParameter.reduce((m, p) => (p.inEsd > m.inEsd ? p : m));
    const worstEsd = c.perParameter.reduce((m, p) => (p.esdRel > m.esdRel ? p : m));
    console.log(`\n== ${name}\n   free: ${free.map((p) => p.id).join(" ")}`);
    console.log(`   pooled: ${describeRun(pooled)}\n           ${summary(pooled.result)}`);
    console.log(`   serial: ${describeRun(serial)}\n           ${summary(serial.result)}`);
    console.log(`   pooled vs pooled again:                ${same(pooled.result, pooledAgain.result)}`);
    console.log(`   serial vs serial again:                ${same(serial.result, serialAgain.result)}`);
    console.log(`   pooled vs engine, closed form off:     ${same(pooled.result, fd)}`);
    console.log(`   serial vs engine, closed form on:      ${same(serial.result, analytic)}`);
    console.log(`   POOLED vs SERIAL:                      ${same(pooled.result, serial.result)}`);
    if (!c.identical) {
      console.log(`   largest value difference: ${worst.id} ${worst.a} vs ${worst.b}, ${worst.inEsd.toExponential(2)} esd`);
      console.log(`   largest esd difference:   ${worstEsd.id}, ${worstEsd.esdRel.toExponential(2)} relative`);
      for (const p of c.perParameter) console.log(`     ${p.id.padEnd(10)} pooled ${p.a}  serial ${p.b}  diff ${p.diff.toExponential(2)}  (${p.inEsd.toExponential(2)} esd)`);
    }
    if (!c.identical) process.exitCode = 1;
    let serialMs: number | undefined;
    if (repeats > 0) {
      const times: number[] = [];
      for (let i = 0; i <= repeats; i++) {
        const t0 = performance.now();
        await viaTool(args, () => 1);
        if (i > 0) times.push(performance.now() - t0);
      }
      serialMs = times.sort((x, y) => x - y)[Math.floor(times.length / 2)]!;
      console.log(`   serial call, median of ${repeats}: ${serialMs.toFixed(0)} ms (${times[0]!.toFixed(0)}–${times.at(-1)!.toFixed(0)})`);
    }
    record.push({ name, serialMs, free: free.map((p) => p.id), pooled: { run: pooled.run, workers: pooled.workers, result: pooled.result }, serial: { run: serial.run, result: serial.result }, compare: c });
  }
  const json = option("--json");
  if (json) writeFileSync(json, JSON.stringify(record, null, 1));
}

// A worker thread of the pool re-runs this bundle: it serves evaluations and nothing else.
if (!(await maybeRunAsEvaluator())) await main();
