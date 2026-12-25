/**
 * Which test files a CI machine runs (`npm test -- --shard=3/12`): spread by
 * measured time, where vitest itself spreads them by count.
 *
 * Every machine works out the same plan from the same commit: the files vitest
 * found, and the times in test-times.json. The times only place a file; they
 * never decide whether it runs. A file without a time is placed by a default,
 * and a time whose file is gone is not looked at. What the machines really ran
 * is checked afterwards, from their reports (test-shards.mjs).
 *
 * Refresh the times from finished CI runs:
 *   node scripts/ci/test-shards.mjs refresh <run id> [<run id> …]
 */
import { existsSync, readFileSync } from "node:fs";
import { relative, sep } from "node:path";
import type { TestSequencer, Vitest } from "vitest/node";

/** Test processes at a time on a CI machine: vitest's own choice, one fewer than its 4 processors. */
const WORKERS = 3;
/** Seconds a file takes beside its tests: starting a process and loading its modules. */
const OVERHEAD = 1;
/** Seconds assumed for a file with no measured time: about the mean of all files. */
const UNKNOWN = 10;

export type Times = Readonly<Record<string, number>>;

/** Seconds to plan with for one file. */
const cost = (file: string, times: Times): number => (Object.hasOwn(times, file) ? times[file]! : UNKNOWN) + OVERHEAD;

/** The files, longest first; equal times in path order, so that every machine sorts alike. */
export function longestFirst(files: readonly string[], times: Times): string[] {
  return [...files].sort((a, b) => cost(b, times) - cost(a, times) || (a < b ? -1 : a > b ? 1 : 0));
}

/** The files of each of `count` machines: the longest file first, each to the worker that is free first. */
export function planShards(files: readonly string[], times: Times, count: number): string[][] {
  const machines = Array.from({ length: count }, () => ({ files: [] as string[], total: 0, workers: new Array<number>(WORKERS).fill(0) }));
  for (const file of longestFirst(files, times)) {
    const free = machines.map((m) => Math.min(...m.workers));
    const first = Math.min(...free);
    // Of the machines with a worker free then, the one with the least work in all.
    const machine = machines.filter((_, i) => free[i] === first).reduce((a, b) => (b.total < a.total ? b : a));
    machine.files.push(file);
    machine.total += cost(file, times);
    machine.workers[machine.workers.indexOf(first)]! += cost(file, times);
  }
  return machines.map((m) => m.files);
}

/** The measured times, seconds by file. */
export function measuredTimes(): Times {
  const file = new URL("./test-times.json", import.meta.url);
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as { seconds: Times }).seconds : {};
}

type Specs = Parameters<TestSequencer["sort"]>[0];

/** vitest's sequencer (vite.config.ts, `test.sequence`). Without --shard it leaves vitest's own order. */
export class ShardSequencer implements TestSequencer {
  private readonly times = measuredTimes();
  constructor(private readonly ctx: Vitest) {}

  private path(spec: Specs[number]): string {
    return relative(this.ctx.config.root, spec.moduleId).split(sep).join("/");
  }

  async shard(specs: Specs): Promise<Specs> {
    const { index, count } = this.ctx.config.shard!;
    const mine = new Set(planShards(specs.map((s) => this.path(s)), this.times, count)[index - 1]);
    return specs.filter((s) => mine.has(this.path(s)));
  }

  async sort(specs: Specs): Promise<Specs> {
    if (!this.ctx.config.shard) {
      const { BaseSequencer } = await import("vitest/node");
      return new BaseSequencer(this.ctx).sort(specs);
    }
    // Longest first, as planned: a long file started last would be what the machine waits for.
    // vitest then runs the files environment by environment, in the order the environments first
    // appear here. The few files on a DOM go first: after the long queue of the others, a slow one
    // of them would be that last file.
    const order = new Map(longestFirst(specs.map((s) => this.path(s)), this.times).map((f, i) => [f, i]));
    const first = new Set(specs.filter((s) => /@vitest-environment\s/.test(readFileSync(s.moduleId, "utf8"))));
    return [...specs].sort((a, b) => Number(first.has(b)) - Number(first.has(a)) || order.get(this.path(a))! - order.get(this.path(b))!);
  }
}
