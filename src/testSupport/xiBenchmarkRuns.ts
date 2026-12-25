/** The noise-free ξ = 10 Å runs that xiBenchmark.test.ts and xiBenchmarkOwnAverage.test.ts read. */
import { fileURLToPath } from "node:url";
import type { Row } from "@/testSupport/xiBenchmark";
import { runOneInChild } from "@/testSupport/xiBenchmarkChild";

export const XI_TRUE = 10;
const FIXTURES = fileURLToPath(new URL("../core/workflow/fixtures/xi-benchmark/", import.meta.url));
const runs = new Map<string, Promise<Row>>();
/**
 * One run per way of making the average model, shared by the tests that read
 * it, with the joint fit (local rows held) beside the readings. The pipeline
 * runs in a child process (xiBenchmarkChild.ts): in this worker it would hold
 * the event loop long enough for vitest's RPC to time out.
 */
export const run = (average: "shared" | "parent" | "separate"): Promise<Row> => {
  if (!runs.has(average)) runs.set(average, runOneInChild({ dir: FIXTURES, file: "xi10_clean.gr", xi: XI_TRUE, average, truth: true, joint: average === "parent" ? [] : ["hold"] }));
  return runs.get(average)!;
};
