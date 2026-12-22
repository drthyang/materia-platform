/**
 * The ξ benchmark's pipeline (`runOne`, xiBenchmark.ts) as a command, for
 * `runOneInChild` (xiBenchmarkChild.ts): one JSON argument in, the row as JSON
 * on the last line of stdout. Run from its esbuild bundle, so MCP's evaluator
 * pool can re-execute the bundle as its worker threads.
 *
 * Argument: { dir, file, xi, average, truth, toy, joint }: the fixture
 * directory, the G(r) file in it, the known ξ, the way to make the average
 * model, whether to read the two limits (limit_local.gr, limit_average.gr) for
 * the decomposition, the toy ("domain", the default, or "twin": the twin
 * laminate through xiBenchmarkTwin.ts), and the joint fit's modes to run (the
 * domain toy only).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { maybeRunAsEvaluator } from "@/mcp/nodeEvaluator";
import { readGr, runOne, type AverageModel, type JointMode } from "@/testSupport/xiBenchmark";
import { runTwin } from "@/testSupport/xiBenchmarkTwin";

interface Args {
  readonly dir: string;
  readonly file: string;
  readonly xi: number;
  readonly average: AverageModel;
  readonly truth: boolean;
  readonly toy?: "domain" | "twin";
  /** The joint fit's modes to run beside the readings (runOne's `opts.joint`). */
  readonly joint?: readonly JointMode[];
}

async function main(): Promise<void> {
  const args = JSON.parse(process.argv[2] ?? "{}") as Args;
  const read = (name: string): string => readFileSync(join(args.dir, name), "utf8");
  const truth = args.truth ? { gLoc: readGr(read("limit_local.gr")).g, gAvg: readGr(read("limit_average.gr")).g } : undefined;
  const meta = { xi: args.xi, snr: null, draw: null };
  const row = args.toy === "twin" ? await runTwin(read(args.file), args.file, meta, truth) : await runOne(read(args.file), args.file, meta, args.average, truth, { joint: args.joint ?? [] });
  process.stdout.write(`\n${JSON.stringify(row)}\n`);
}

maybeRunAsEvaluator()
  .then((isEvaluator) => (isEvaluator ? undefined : main()))
  .catch((e: unknown) => {
    console.error(e);
    process.exit(1);
  });
