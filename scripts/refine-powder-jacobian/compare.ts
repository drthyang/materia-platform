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
 * `--save <file>` keeps every output bit for bit, and `--against <file>` sets
 * this run's pooled outputs against those kept (an earlier commit's, with
 * compare.mjs's `--src`). The process exits 1 when a pooled and a serial
 * output, or a pooled one and the kept one, differ in any bit.
 *
 * `--time <n>` compares nothing: it times the serial call of each case.
 *
 * Run it through compare.mjs. Data: examples/mcp and src/examples only.
 */
import os from "node:os";
import { readFileSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { deserialize, serialize } from "node:v8";
import { maybeRunAsEvaluator } from "@/mcp/nodeEvaluator";
import { build_refinement, parse_instrument, parse_powder_data, parse_structure, refine_powder } from "@/mcp/tools";
import { withFree } from "@/mcp/host";
import { buildProblemForSpec } from "@/workers/runPowder";
import { buildPowderSpec } from "@/app/powderSpec";
import { powderCurves } from "@/core/workflow/powder";
import type { PowderPattern } from "@/core/diffraction/types";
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

/**
 * Stopped on its cycle limit, on the way to the minimum: MnO, X-rays, simulated
 * with a (1 1 1) March–Dollase ratio of 0.6 and noise of a fixed seed. In a
 * cubic crystal the ratio has no first derivative at 1, so a fit started beside
 * 1 leaves it slowly, in a direction its last bits help to choose.
 */
function orientation(): Case {
  const { structure } = parse_structure({ cif: readFileSync("examples/mcp/mno.cif", "utf8") });
  const instrument = { kind: "constantWavelength" as const, wavelength: 1.5406, radiationKind: "xray" as const, u: 20, v: -20, w: 40, x: 0, y: 3 };
  const xs = Array.from({ length: 2200 }, (_, i) => 20 + i * 0.05);
  const empty: PowderPattern = { id: "p", name: "MnO, simulated", xUnit: "twoTheta", radiation: { kind: "xray", wavelength: 1.5406 }, points: xs.map((x) => ({ x, yObs: 0 })) };
  const model = (pattern: PowderPattern) => buildPowderSpec(structure, pattern, instrument, true, 3, {}, "isotropic", { preferredOrientation: [1, 1, 1] });
  const truth = model(empty);
  const { yCalc } = powderCurves(structure, empty, truth.params.map((p) => (p.kind === "scale" ? { ...p, value: 1 } : p.kind === "poRatio" ? { ...p, value: 0.6 } : p)), truth.bindings, truth.profile);
  const top = Math.max(...yCalc);
  let seed = 11;
  const rnd = (): number => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const gauss = (): number => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
  const pattern: PowderPattern = { ...empty, points: xs.map((x, i) => {
    const y = (10000 * yCalc[i]!) / top + 100;
    return { x, yObs: y + Math.sqrt(y) * gauss(), sigma: Math.sqrt(y) };
  }) };
  const spec = model(pattern);
  const start: Partial<Record<RefinementParameter["kind"], (v: number) => number>> = { scale: (v) => 2 * v, cellLength: (v) => 1.002 * v, bIso: (v) => 4 * v, poRatio: () => 1 + 1e-7, background: (v) => v, occupancy: (v) => v };
  const parameters = spec.params.map((p) => ({ ...p, value: start[p.kind]?.(p.value) ?? p.value, fixed: !(p.kind in start) || p.id === "occ_Mn1" }));
  return { name: "MnO X-ray simulated, preferred orientation, stopped at 5 cycles", args: { structure, pattern, instrument, parameters, bindings: spec.bindings, profile: spec.profile, maxIterations: 5 } };
}

function cases(): Case[] {
  const read = (f: string): string => readFileSync(f, "utf8");
  const make = (structureFile: string, patternFile: string, instrumentFile: string, fitRange?: { min: number; max: number }, bank?: number) => {
    const { structure } = parse_structure({ cif: read(structureFile) });
    const { pattern } = parse_powder_data({ text: read(patternFile), filename: patternFile.split("/").at(-1)!, ...(bank !== undefined ? { bank } : {}) });
    const instrument = parse_instrument({ text: read(instrumentFile), ...(bank !== undefined ? { bank } : {}) });
    const m = build_refinement({ structure, pattern, instrument });
    return (name: string, free: string[], start: (p: RefinementParameter) => number = (p) => p.value): Case => ({
      name,
      args: withFree({ structure, pattern, instrument, parameters: m.parameters.map((p) => ({ ...p, value: start(p) })), bindings: m.bindings, profile: m.profile, free, ...(fitRange ? { fitRange } : {}) }) as unknown as Args,
    });
  };
  const cw = make("examples/mcp/mn3ga_30k_nuclear.cif", "examples/mcp/mn3ga_30k_sim.xye", "examples/mcp/mn3ga_30k.instprm");
  // The demo's window (src/examples/mn3gaPowgen.ts): d 0.414 to 5.03 Å.
  const tof = make("examples/mcp/mn3ga.cif", "src/examples/datasets/mn3ga_powgen_600k.dat", "examples/mcp/powgen_600k.irf", { min: 0.414 * 22585.8, max: 5.03 * 22585.8 });
  // Published data shipped in examples/; bank 4 in the window its README gives.
  const powgen350 = make("examples/mn3ga-350k/Mn3Ga_350K_nuclear.cif", "examples/mn3ga-350k/PG3_45598_Bank1.fxye", "examples/mn3ga-350k/PG3_45598_Bank1.instprm");
  const nomad = make("examples/mcp/gata4se8.cif", "examples/gata4se8-nomad-300k/NOM_GaTa4Se8_at_300K.gsa", "examples/instruments/nomad/NOMAD_2023A_five_banks_Shifter_Si_640e_instrument_file.instprm", { min: 3000, max: 17067.65 }, 4);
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
    // Only rows with a closed form: the whole Jacobian changed hands, so this is where the serial path pays most.
    cw("CW simulated, only B and occupancies free", ["B_*", "occ_*"]),
    powgen350("POWGEN 350 K measured, B, occupancies and scale free", ["scale", "B_*", "occ_*"]),
    powgen350("POWGEN 350 K measured, only B and occupancies free", ["B_*", "occ_*"]),
    nomad("NOMAD GaTa4Se8 measured, only occupancies free", ["occ_*"]),
    orientation(),
  ];
}

type Output = Awaited<ReturnType<typeof refine_powder>>;
interface Ran { output: Omit<Output, "parallel">; result: RefinementResult; workers: number | null; threads: number; run: EngineRun | undefined }

async function viaTool(args: Args, cores: () => number): Promise<Ran> {
  setCores(cores);
  engineRuns.length = 0;
  const before = workersStarted;
  try {
    const out = await refine_powder(structuredClone(args));
    await new Promise((r) => setImmediate(r));
    if (engineRuns.length !== 1) throw new Error(`expected one engine run, saw ${engineRuns.length}`);
    const output: Partial<Output> = { ...out };
    delete output.parallel; // which path ran, not what it computed
    return { output: output as Ran["output"], result: out.result, workers: out.parallel?.workers ?? null, threads: workersStarted - before, run: engineRuns[0] };
  } finally {
    setCores(realCores);
  }
}

function direct(args: Args, analyticDerivatives: boolean): RefinementResult {
  const { structure, pattern, parameters, bindings, profile, fitRange } = structuredClone(args);
  const problem = buildProblemForSpec({ kind: "powder", structure, pattern, parameters, bindings, ...profile, ...(fitRange ? { fitRange } : {}) });
  return refine(problem, { maxIterations: args.maxIterations ?? 20, analyticDerivatives });
}

/** Every value inside `x`, by its path: numbers, and the strings, flags and empty containers beside them. */
function leaves(x: unknown, path = "", out = new Map<string, unknown>()): Map<string, unknown> {
  if (x === null || typeof x !== "object") return out.set(path, x);
  const entries = Object.entries(x);
  if (entries.length === 0) return out.set(path, Array.isArray(x) ? "[]" : "{}");
  for (const [k, v] of entries) leaves(v, path ? `${path}/${k}` : k, out);
  return out;
}

/** The paths at which two values differ (`Object.is`, so to the last bit), of all the paths either has. */
function differences(a: unknown, b: unknown): { paths: string[]; of: number } {
  const [la, lb] = [leaves(a), leaves(b)];
  const keys = [...new Set([...la.keys(), ...lb.keys()])];
  return { paths: keys.filter((k) => la.has(k) !== lb.has(k) || !Object.is(la.get(k), lb.get(k))), of: keys.length };
}

/** The comparison must see one last bit anywhere in the result, the diagnostics and the history included. */
function selfCheck(r: RefinementResult): void {
  const up = (v: number): number => v * (1 + 2 ** -52);
  const last = r.history.at(-1)!;
  const changed: [string, unknown][] = [
    ["diagnostics/conditionNumber", { ...r, diagnostics: { ...r.diagnostics!, conditionNumber: up(r.diagnostics!.conditionNumber!) } }],
    [`history/${r.history.length - 1}/chiSquared`, { ...r, history: [...r.history.slice(0, -1), { ...last, chiSquared: up(last.chiSquared) }] }],
  ];
  if (differences(r, structuredClone(r)).paths.length !== 0) throw new Error("self-check: a copy reads as different");
  for (const [path, other] of changed) {
    const seen = differences(r, other).paths;
    if (seen.length !== 1 || seen[0] !== path) throw new Error(`self-check: a changed ${path} reads as [${seen.join(", ")}]`);
  }
  console.log(`self-check: one last bit changed in ${changed.map(([p]) => p).join(" and in ")} is seen`);
}

function compare(a: RefinementResult, b: RefinementResult, free: readonly RefinementParameter[]) {
  const { paths, of } = differences(a, b);
  const perParameter = free.map((p) => {
    const [va, vb, esd] = [a.parameters[p.id]!, b.parameters[p.id]!, b.esd[p.id] ?? NaN];
    const [ea, eb] = [a.esd[p.id] ?? NaN, b.esd[p.id] ?? NaN];
    return { id: p.id, a: va, b: vb, diff: va - vb, inEsd: Math.abs(va - vb) / esd, esdRel: Math.abs(ea - eb) / Math.abs(eb) };
  });
  return { identical: paths.length === 0, differ: paths.length, of, perParameter };
}

const describeRun = (r: Ran): string => {
  const e = r.run!;
  return `${e.driver}, parallel ${r.workers === null ? "null" : `{ workers: ${r.workers} }`}, threads started ${r.threads}, pool batches ${e.poolBatches} (${e.poolSets} sets), analyticDerivatives ${String(e.analyticDerivatives)}, analyticOnDriver ${String(e.analyticOnDriver)}, closed-form columns used ${e.analyticColumns}`;
};
const summary = (r: RefinementResult): string => `${r.status}, ${r.history.length} history rows, wR ${r.agreement.rWeighted}`;

interface Saved { name: string; pooled: Ran["output"]; serial: Ran["output"] }

/** The serial call of each case, timed: the median of `repeats`, after one to warm up. */
async function time(repeats: number): Promise<void> {
  for (const { name, args } of cases()) {
    const ms: number[] = [];
    for (let i = 0; i <= repeats; i++) {
      const t0 = performance.now();
      const { workers } = await viaTool(args, () => 1);
      if (workers !== null) throw new Error("the serial run pooled");
      if (i > 0) ms.push(performance.now() - t0);
    }
    ms.sort((x, y) => x - y);
    console.log(`${ms[Math.floor(repeats / 2)]!.toFixed(0).padStart(6)} ms (${ms[0]!.toFixed(0)}–${ms.at(-1)!.toFixed(0)})  ${name}`);
  }
}

async function main(): Promise<void> {
  console.log(`node ${process.version}, ${realCores()} cores`);
  const option = (name: string): string | undefined => { const at = process.argv.indexOf(name); return at < 0 ? undefined : process.argv[at + 1]; };
  if (option("--time")) return time(Number(option("--time")));
  const saved = option("--against");
  const against = saved ? (deserialize(readFileSync(saved)) as Saved[]) : null;
  const record: Saved[] = [];
  for (const { name, args } of cases()) {
    const free = args.parameters.filter((p) => !p.fixed && !p.expression);
    const pooled = await viaTool(args, realCores);
    const pooledAgain = await viaTool(args, realCores);
    const serial = await viaTool(args, () => 1);
    const serialAgain = await viaTool(args, () => 1);
    if (record.length === 0) selfCheck(pooled.result);
    if (pooled.workers === null || pooled.threads !== pooled.workers || pooled.run!.poolSets === 0) throw new Error("the pooled run did not pool");
    if (serial.workers !== null || serial.threads !== 0) throw new Error("the serial run pooled");
    const [fd, analytic] = [direct(args, false), direct(args, true)];
    const same = (a: RefinementResult, b: RefinementResult): string => {
      const c = compare(a, b, free);
      return c.identical ? `identical (${c.of} values)` : `DIFFERENT (${c.differ} of ${c.of} values)`;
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
    // All the tool returns, not the result alone: the refined rows and the residual too.
    const whole = differences(pooled.output, serial.output);
    console.log(`   all the tool returns, pooled vs serial: ${whole.paths.length === 0 ? "identical" : `DIFFERENT (${whole.paths.length}`} ${whole.paths.length === 0 ? `(${whole.of} values)` : `of ${whole.of} values)`}`);
    if (whole.paths.length > 0) process.exitCode = 1;
    const old = against?.find((o) => o.name === name);
    if (old) {
      const moved = differences(old.pooled, pooled.output);
      console.log(`   POOLED vs POOLED of ${saved}: ${moved.paths.length === 0 ? "identical" : `MOVED at ${moved.paths.length}`} (${moved.of} values)`);
      if (moved.paths.length > 0) process.exitCode = 1;
    }
    record.push({ name, pooled: pooled.output, serial: serial.output });
  }
  const save = option("--save");
  if (save) writeFileSync(save, serialize(record));
}

// A worker thread of the pool re-runs this bundle: it serves evaluations and nothing else.
if (!(await maybeRunAsEvaluator())) await main();
