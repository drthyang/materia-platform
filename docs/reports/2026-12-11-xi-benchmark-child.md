# The ξ benchmark's test, run in a child process

The CI run of #248 failed shard 3 with two vitest errors, `[vitest-worker]:
Timeout calling "onTaskUpdate"`, although all 1085 of the shard's tests
passed. The cause is the ξ benchmark's test
(`src/core/workflow/xiBenchmark.test.ts`, from #243). Its pipeline, `runOne`,
refines synchronously: inside the vitest worker it holds the event loop for
the whole run. That is 9.2 s locally and about 40 s on CI, with runs back to
back. Vitest's worker RPC, birpc with a 60 s timeout, cannot be answered
meanwhile. The same can flake any shard the test lands in.

## What changed

- **`src/testSupport/xiBenchmarkChild.ts`** (new): `runOneInChild` runs `runOne`
  in a child node process, which the test awaits.
- **`src/testSupport/xiBenchmarkCli.ts`** (new): the child's entry. It is
  bundled once per test process with esbuild, as
  `scripts/xi-benchmark/run.mjs` bundles the runner, and prints the row as
  JSON.
- **The child runs the same code.** MCP's evaluator pool runs in it as on the
  command line, and its result is bit-identical to the serial refinement's.
- **The test now calls `runOneInChild`.** Its assertions and pinned numbers
  are unchanged.

## Evidence

- **The test passes unchanged**, in 10 s where it took 18 s, because the child
  gets the evaluator pool.
- **The worker's event loop stays free.** A throwaway check, not committed,
  timed the longest gap between 50 ms ticks of an interval timer during one
  run:
  - in-process: 9.23 s (the whole run);
  - in a child: 0.05 s.

## What changes for users

Nothing; test-only.

## Checks

At the change's head:
- `npm run typecheck`, `npm run lint` and `npm run build` pass;
- `xiBenchmark.test.ts` passes;
- the full suite runs in CI.
