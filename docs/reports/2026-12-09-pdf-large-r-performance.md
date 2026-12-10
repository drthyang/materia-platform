# PDF refinement on long fit windows: the baseline, and Track 1

Branch `claude/priceless-jang-7c4632`, 2026-12-09 and 2026-12-10. The plan is
[`docs/plans/PDF_LARGE_R_PERFORMANCE.md`](../plans/PDF_LARGE_R_PERFORMANCE.md):
a real-space refinement to 75–100 Å is slow, and the plan splits the remedy
into Track 1 (five commits that leave every number bit-identical) and Track 2
(three that move results by round-off). This report covers the measurement the
plan lacked and Track 1's Commits 1, 2, 4 and 5. Commit 3 is deferred (its
gain is a few per cent) and Track 2 is not started.

The rules the work keeps: the Farrow 2007 equations, the ±5σ window, the exact
direct sinc termination, uniform weights and float64 are untouched. No
histogram binning, no float32, no FFT on a whole G(r).

## The benchmark

`node scripts/pdf-large-r-bench.mjs` (the script is `scripts/pdf-large-r-bench.ts`,
bundled with esbuild as the MCP server is, and run under plain node). The model
is the GaTa₄Se₈ demo's: F-43m, 52 atoms per cell, anisotropic ADPs, X-ray,
Δr = 0.01 Å, Q_max = 27 Å⁻¹ (the demo's; the plan's table said 25), δ1 and δ2
at the demo's converged values, Q_damp = 0.0414 Å⁻¹, and Q_broad set to
0.015 Å⁻¹. The demo's data stop at 30 Å, so the observations are synthetic: the
model's own curve at those values, plus a fixed ripple 0.02·sin(1.7 r) so that
no fit ends on round-off. The fits start from a scale 4 % high and a cell
0.004 Å long.

Per fit window 1.5–R Å, on one thread:

| Row | What is timed |
| --- | --- |
| pairs | the compact pair list built (`pairSourceFor`), and one read of it |
| G(r) | one `computeGofR` on the model grid, the pairs given |
| bandLimit | one termination convolution of that curve |
| columns | one `analyticColumns` pass: Q_damp, Q_broad, δ1, δ2 and the 7 U (11 columns, their terminations included) |
| LM ×1 | `refine` with `pdfScale` and the cell length free, `maxIterations` 1: the start, one Jacobian, the trial, the covariance Jacobian |
| refine | the same fit to convergence (default tolerance, at most 30 cycles) |
| again | that fit run again from its converged values |
| curves | `pdfCurves` at the converged values: what the page and `refine_pdf` computed after a fit to draw it |

Each fit is reported with its evaluations (calls of `calculate`) and its pair
sums (reads of the pair list); after Commit 1 an evaluation answered from a
kept curve is no pair sum. With `--pool` (or `--only-pool`) it also runs MCP's
`refine_pdf` on the same fit over the machine's worker threads, and reports
the wall time and how long the main thread was busy
(`performance.eventLoopUtilization`). The short timings (to 50 Å, and every
`bandLimit`) are the least of 3; the long ones are single runs. Beside each
wall time the script records the process's processor time.

`--src <dir>` bundles the same script against another checkout's `src`, so
one harness times every commit: the before/after tables below are the script
bundled against `git archive <commit> src` of each.

Every result is hashed (SHA-256 of the float64 bytes of the curve, the
columns, and each fit's values, esds, χ² history and diagnostics). Two builds
that print the same hashes computed the same numbers bit for bit, on windows
far longer than the unit tests can afford.

**The machine.** An Apple M2 (4 performance and 4 efficiency cores, 16 GB),
node 26.9.0. It was in use during the runs (a video call, a drawing program
and Spotlight indexing each held a core at times), and the 1-minute load
average is printed with every window. A window that ran under a high load is
marked.

## The baseline (`d3419e5`, before any change)

This replaces the plan's §1 table, which was never re-measured.

| Fit window | Model grid | Ordered pairs | Pair list | Build | Read | 1× G(r) | 1× bandLimit | columns (11) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1.5–25 Å | 2,631 | 208,960 | 0.4 MiB | 9 ms | 5 ms | 149 ms | 6.9 ms | 0.49 s |
| 1.5–50 Å | 5,131 | 1,463,368 | 2.8 MiB | 26 ms | 33 ms | 1.23 s | 24 ms | 3.79 s |
| 1.5–75 Å | 7,631 | 4,795,112 | 9.2 MiB | 67 ms | 126 ms | 5.16 s | 53 ms | 13.4 s |
| 1.5–100 Å | 10,131 | 11,152,344 | 21.3 MiB | 224 ms | 361 ms | 16.6 s ¹ | 99 ms | 43.2 s |

| Fit window | LM ×1 | refine | again | curves | `refine_pdf`, 6 worker threads |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1.5–25 Å | 1.33 s (8 evaluations) | 2.59 s (16, 3 cycles) | 1.15 s (7, 1 cycle) | 0.17 s | 1.75 s wall, 0.70 s main thread |
| 1.5–50 Å | 10.5 s (8) | 35.4 s (25, 3 cycles) | 31.6 s (23, 2 cycles) | 1.28 s | 24.6 s wall, 18.7 s main thread |
| 1.5–75 Å | 39.9 s (8) | 78.6 s (16, 3 cycles) | 35.5 s (7, 1 cycle) | 5.98 s | 101.5 s wall, 77.2 s main thread ¹ |
| 1.5–100 Å | 112.3 s (8) | 284.3 s (16, 3 cycles) ¹ | 96.5 s (7, 1 cycle) | 13.6 s | 186.2 s wall, 87.3 s main thread ¹ |

¹ Under load from other programs (the 1-minute load average passed 50 during
the 75 Å window's pool run and stood at 144 when the 100 Å window began). The
100 Å window's other rows give 13.6–14.0 s per evaluation, so its G(r) and
`refine` rows are high by about a fifth. These rows are measured again in the
comparison at the end.

What the baseline says, against the plan's draft table:

- **One G(r) costs less than half the draft's figure** (149 ms, 1.23 s,
  5.16 s against 375 ms, 2.36 s, 9.65 s; about 14 s at 100 Å against 26 s).
  The scaling is the draft's: the pairs grow as R³ and each pair's window as
  R, so the pair sum grows as R⁴ once Q_broad·r dominates the width.
- **The termination is a small term.** One `bandLimit` is 53 ms at 75 Å and
  99 ms at 100 Å, where the draft had 297 ms and about 650 ms: 1 % of an
  evaluation or less. The draft's "3–12 s per cycle" on the browser's UI
  thread is, from these numbers, about 0.1 s per evaluation and about 1.2 s
  for an analytic pass of 11 columns at 100 Å. Commit 4's gain is bounded by
  that.
- **The pair list is cheap**: built in 0.22 s and read in 0.36 s at 100 Å,
  2–3 % of an evaluation. Commit 3 (deferred) could save a part of the read.
- **A fit's cost is its count of evaluations.** LM ×1 is 8 of them: the
  start, three for the Jacobian (the scale's forward point and the cell's two),
  the trial, and three more for the covariance. Each costs one G(r) to within
  a few per cent. The scale's set is a whole pair sum whose result differs
  from the start's by a factor (Commit 1), and "again" spends 3 of its 7 on a
  Jacobian it already has (Commit 2).
- **The fit at 50 Å tries 12 steps in its three cycles** where the other
  windows try 3 (25 evaluations against 16), and its second run takes a second
  cycle (23 against 7). That is the engine's step search on this problem, not
  a cost of the model; it is left as found.
- **MCP's `refine_pdf` gains little from its pool on this fit.** The pool
  holds whole replicas, so only the Jacobian's three sets run on workers; the
  start, every trial and the final curve run on the main thread (18.7 of
  24.6 s at 50 Å). Commit 5 splits every evaluation across the workers.

## Track 1

Five builds, each the benchmark bundled against one commit's `src`: the
baseline `d3419e5`, Commit 1 `26181ef`, Commit 2 `fb3faf2`, Commit 4 `7e7e275`
and Commit 5 `4c7b442` (the head). They were run on 2026-12-10, one build at a
time and interleaved window by window, so the builds of one window ran under
the same conditions. A first attempt overnight, the five side by side, gave
the hashes below but no usable times (the machine slept and ran at load
200–500: one LM step read 25 minutes).

**Every number is the same.** At 25, 50 and 75 Å the five builds print the
same hashes: the curve, the termination, the 11 analytic columns, and every
fit's values, esds, χ² history and diagnostics. At 100 Å the baseline and the
head do. The pooled `refine_pdf` returns the serial fit's result and curve,
hash for hash, in every build at every window.

### What each commit removes from a fit

Evaluations and pair sums (exact counts, the same at every window):

| | LM ×1 | refine (25, 75 Å) | refine (50 Å) | again (25, 75, 100 Å) | again (50 Å) |
| --- | ---: | ---: | ---: | ---: | ---: |
| baseline | 8 / 8 | 16 / 16 | 25 / 25 | 7 / 7 | 23 / 23 |
| Commit 1 | 8 / 6 | 16 / 12 | 25 / 21 | 7 / 6 | 23 / 20 |
| Commit 2 | 8 / 6 | 16 / 12 | 25 / 21 | 4 / 3 | 23 / 20 |
| Commits 4, 5 | 8 / 6 | 16 / 12 | 25 / 21 | 4 / 3 | 23 / 20 |

(evaluations / pair sums). Commit 1 takes the scale's set of every Jacobian
off the pair sum. Commit 2 drops the covariance Jacobian of a fit whose last
cycle took no step; the second run at 50 Å takes a step in its last cycle, so
it still needs that Jacobian, and gains only Commit 1's.

### One thread

Wall time, 1-minute load average in brackets. Processor time agrees with wall
time within 2 % except where marked.

| Window | Build | LM ×1 | refine | again | 1× G(r) | 1× bandLimit (window rows) |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 25 Å ¹ | baseline | 1.64 s | 3.04 s | 1.36 s | 183 ms | 9 ms |
| | Commit 1 | 1.14 s | 2.60 s | 1.33 s | 177 ms | 9 ms |
| | Commit 2 | 1.29 s | 2.42 s | 0.62 s | 180 ms | 9 ms |
| | Commit 4 | 1.27 s | 2.64 s | 0.61 s | 185 ms | 8 ms (7 ms) |
| | Commit 5 | 1.18 s | 2.41 s | 0.58 s | 180 ms | 10 ms (6 ms) |
| 50 Å (3–13) | baseline | 10.37 s | 33.4 s | 30.5 s | 1.25 s | 25 ms |
| | Commit 1 | 7.75 s | 27.0 s | 26.7 s | 1.23 s | 24 ms |
| | Commit 2 | 8.03 s | 27.3 s | 25.7 s | 1.27 s | 25 ms |
| | Commit 4 | 7.88 s | 26.9 s | 25.7 s | 1.23 s | 24 ms (22 ms) |
| | Commit 5 | 7.82 s | 28.2 s | 25.9 s | 1.23 s | 24 ms (23 ms) |
| 75 Å (5–50) | baseline | 38.9 s | — | 37.0 s | 4.69 s | 54 ms |
| | Commit 1 | 29.0 s | — | 29.1 s | 4.67 s | 53 ms |
| | Commit 2 | 30.0 s ² | — | 14.8 s | 4.69 s | 53 ms |
| | Commit 4 | 29.2 s | — | 14.5 s | 4.69 s | 54 ms (50 ms) |
| | Commit 5 | 30.3 s | — | 15.5 s | 4.81 s | 54 ms (50 ms) |
| 100 Å | baseline (13–56) | 102.0 s | — | 93.7 s | 12.5 s | 94 ms |
| | Commit 5 (56–15) | 77.2 s | — | 37.8 s | 14.3 s ³ | 102 ms (94 ms) |

¹ Load 275 falling to 157: the processor times are given, the wall times
being up to 15 % higher. ² Processor time; the wall time, 32.1 s, ran into a
load of 50. ³ Processor time, 15.8 s wall, at a load of 56 (the code of the
pair sum is the same in both builds; at 25–75 Å, measured quietly, the two
agree within 2 %).

The `refine` row at 75 and 100 Å was not run again (each fit is 16
evaluations, 80 s and 4 minutes at the baseline); its counts are those of the
first run, and it gains as LM ×1 does.

A fit's time follows its pair sums: one LM step at 75 Å takes 6/8 of the
baseline's time (38.9 → 29.0 s), and a fit run again at its minimum 3/7 of it
(37.0 → 14.8 s). At 100 Å these are 102 → 77 s and 94 → 38 s.

### Commit 1 — the scale's column without a pair sum

`computeGofR` is now `scaleGofR(computeUnscaledGofR(...), scale)`, the same
product on the same float64 values. The single-phase problem keeps the
unscaled curve of the last point it evaluated, keyed by exclusion (every id
but those bound to `pdfScale` alone, compared with `Object.is`); the
multi-phase problem keeps one per phase. `jacobianPlan` puts the linear
columns' sets first, so the scale's set follows the point itself wherever
`pdfScale` stands in the list.

Evidence: `pdf.test.ts` asserts bit-identity across scales (0 and 3e-7
included), a scale tied to another row and a width tied to the scale, a
refinement against a problem that keeps nothing (`toStrictEqual`), and no pair
pass for the scale's set with `pdfScale` first and last in the list and a cell
length free. With the reordering in `jacobianPlan` taken out, the last test
fails (the scale's set then comes after the cell's −h point).

Gain: 2 of 8 evaluations of an LM step with the scale and one cell length free,
about a quarter of a cycle's time from 50 Å up.

### Commit 2 — one Jacobian for a fit that ends without a step, and the curve kept

The covariance of a fit whose last cycle accepted no step comes from that
cycle's normal matrix and floors; evaluating them again gave the same numbers.
The engine also keeps the curve a refinement ended on in a WeakMap beside the
result (`yCalcOfResult`); the worker sends it beside the result and the client
records it for its copy. The PDF page draws a single-phase fit from it while
the page stands exactly where the fit ended, and MCP's `refine_pdf` reports
it as its residual.

Evidence: `engine.test.ts` asserts one Jacobian and the same esds,
correlations and diagnostics as a covariance computed afresh at the same
point, for the serial and the parallel driver; an existing test that counted
two Jacobians at the minimum now counts one. `pdfPage.test.ts` asserts the
page's curve after a fit is `pdfCurves`' bit for bit with no pair pass, that a
row moved by a few ulps, another window or a reopened project computes it, and
that a saved project holds no curve.

Gain: 3 of 7 evaluations of a fit run again at its minimum (37.0 → 14.8 s at
75 Å, 94 → 38 s at 100 Å), and after every fit one evaluation that the page
(on its own thread) or `refine_pdf` made to draw it: 4.9 s at 75 Å, 12.7 s at
100 Å. Not measured in the browser.

`src/app/pdfPage.ts` is being edited on another branch. The change there is
small: one import, one helper (`fittedCurve`), one WeakMap and three lines in
`View.curves` and `pdfFit`.

### Commit 4 — the termination's rows on the pool's workers

`bandLimitWindow` sums the rows of a window and no others: each row as two
loops (j < i, j ≥ i) in place of one with |i − j|, the same products added in
the same order. The sampled kernel is kept between calls. The split pool's
driver now shares the joined curves' termination among its workers by rows
(`bandLimitBatch`), and only joins and places; under 5·10⁶ kernel products it
sums the termination itself.

Evidence: `termination.test.ts` holds `bandLimitWindow` to a word-for-word
copy of the old loop on aligned and unaligned grids, windows across the odd
reflection's last row, and rows shared 2, 3, 7 and 16 ways. Reversing the two
loops of a row fails it, and the Track 1 gate below.

On one thread the commit gains nothing measurable: the window's rows take
50 ms where the whole curve takes 54 ms at 75 Å, under 1 % of an evaluation.
Its gain is where the sum runs, measured with MCP's split pool (Commit 5): the
head against the head with the termination kept on the driver
(`BAND_LIMIT_INLINE_PRODUCTS = Infinity`, built for the measurement only):

| Window | Main thread busy, workers sum the termination | Main thread busy, the driver sums it | Wall, either |
| --- | ---: | ---: | ---: |
| 25 Å | 66 ms | 136 ms | 1.1 s |
| 50 Å | 233 ms | 944 ms | 12.3–12.5 s |
| 75 Å | 124 ms | 1,020 ms | 19.5–20.3 s |

For this fit (two free parameters, no analytic columns) that is 0.9 s of
driver time at 75 Å; with 11 analytic columns an analytic pass alone carries
about 0.6 s of termination at 75 Å and 1.1 s at 100 Å. In the browser the
driver is the page's thread; the browser itself was not measured. Kept: the
gain is measurable, on the thread it was for.

### Commit 5 — the split pool in MCP, and up to 16 workers where a pool splits

MCP's worker-thread pool now splits a single-phase PDF problem by grid block,
through the browser pool's driver (`workers/pdfSplitPool.ts`); `refine_pdf`
runs its staged sequence on the pool; and a split pool takes up to 16 workers
in both runtimes (replica pools stay at 6). On this 8-core machine the pool
has 7 workers.

MCP's `refine_pdf` to convergence (wall / main thread busy), load 6–55:

| Window | Baseline (6 replicas) | Commit 4 (6 replicas) | Head (7 shards) |
| --- | ---: | ---: | ---: |
| 1.5–25 Å | 2.02 s / 0.80 s | 1.56 s / 0.55 s | 1.09 s / 0.07 s |
| 1.5–50 Å | 23.8–24.0 s / 16.8–16.9 s | 23.7–23.9 s / 15.9–16.1 s | 7.65–7.76 s / 0.08–0.10 s |
| 1.5–75 Å | 54.5 s / 21.7 s | 49.6 s / 16.8 s | 20.3 s / 0.12 s |
| 1.5–100 Å | 174.0 s / 53.5 s | — | 40.8 s / 0.09 s |

The 50 Å row is two runs each, interleaved (a first run read 27.4 s for the
baseline and 34.2 s for Commit 4 at a rising load, which nothing in Commits
1–4 could cause; repeated, the two agree). On the replica pool Commit 1 gains
little: the scale's set goes to a worker whose kept curve is another point's.

On the GaTa₄Se₈ demo's own data (the U's, δ1, the scale and the cell free;
three runs each, alternated, load 87–160): `refine_pdf` flat on 1.5–12 Å
0.63–0.66 s before, 0.56–0.89 s after; staged on 1.5–12 Å 2.6–3.0 s before
(on one thread), 1.4–2.3 s after (on the pool); flat on 1.5–28 Å 5.0–6.9 s
before, 2.1–2.3 s after; the boxcar over 2–14 Å 1.4–1.5 s before, 1.3 s
after. A first pair of runs, during a jump of the load to 80, read 3.1 s for
the head's short flat fit against 0.65 s; repeated, that did not recur. The
results are the same hash for hash. The split pool spends more processor time
in all (1.5–4×): each shard enumerates its own pairs, with a margin, and the
short pairs in every shard.

### The Track 1 gate

`core/workflow/pdfTrack1.test.ts` keeps the pair sum of `computeGofR` and the
whole-curve `bandLimit` as they stood at `d3419e5`, word for word, in a
problem that keeps nothing between evaluations, and asserts `Object.is`
identity against it, on GaTa₄Se₈ and the shared-site wolframite: `calculate`
over a sequence of points that revisits and rescales, the analytic columns,
and flat (analytic and finite-difference) and staged refinements, serial and
on an in-process split pool. `pdfSplit.test.ts`,
`pdfAnalyticJacobian.test.ts` and `pdffit2Golden.test.ts` are unchanged since
`d3419e5` and pass; `pdf/gradients.ts` and `pdf/partials.ts`, which Track 1
does not touch, are unchanged too.

## What changes for users

Nothing in any result. A PDF fit at 75–100 Å takes a quarter less time per
cycle on one thread, a fit run again at its minimum about 60 % less, and
MCP's `refine_pdf` 2.7–4.3× less from 50 Å up, with its main thread idle
during the fit. After a fit the page and `refine_pdf` no longer evaluate the
model once more. In the app, a single-phase PDF fit's termination runs on the
workers, and the pool may take up to 16 of them (more than 7 only on a
machine with more than 8 cores).

## What it means for the validation

Nothing moves: every curve, column and fit is bit-identical at every commit.

## Checks

At the head, `4c7b442` (the last commit adds only this report and the
benchmark's options):

- `npm run typecheck`, `npm run lint`, `npm run build` and `npm run build:mcp`
  pass.
- `npm test`: 472 files passed and 42 skipped; 4312 tests passed, 403
  skipped, none failed (2026-12-10, 556 s). An earlier full run, overnight at
  a load of 200–500, took 7.8 hours and failed 14 tests, every one on its
  time limit; their nine files then passed (one of them run on its own: its
  test takes 31–34 s of a 60 s limit when the machine is free).
- The benchmark script type-checks with the app's settings (`npm run
  typecheck` does not cover `scripts/`).

Per commit: the full suite passed at Commit 1 (4282 tests) and Commit 2
(4289); at Commit 4 the refinement, worker, PDF, page and MCP suites passed
(603 tests). Two mutation checks: with `jacobianPlan`'s reordering taken out,
the scale-last test of Commit 1 fails; with the two loops of a termination row
swapped, the termination tests and the Track 1 gate fail.

## Not done

- The browser was not measured: neither the in-app fit's wall time on the Web
  Worker pool nor the page's longest task (plan §5.4). The Commit 2 and 4
  gains in the app are inferred from the same code measured under node.
- Commit 3 (deferred: a few per cent) and Track 2 (Commits 6–8).
- The plan's §5 audit at 100 Å on the shared-site wolframite and a hexagonal
  model belongs to the end of Track 2.
- The 50 Å fit's step search (12 trial steps in three cycles) is the engine's,
  left as found.
