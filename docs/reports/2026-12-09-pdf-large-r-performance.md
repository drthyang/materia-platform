# PDF refinement on long fit windows: the baseline, and Track 1

Branch `claude/priceless-jang-7c4632`, 2026-12-09. The plan is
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
| curves | `pdfCurves` at the converged values: what the page and `refine_pdf` compute after a fit to draw it |

With `--pool` it also runs MCP's `refine_pdf` on the same fit over the
machine's worker threads, and reports the wall time and how long the main
thread was busy (`performance.eventLoopUtilization`). The short timings (to
50 Å, and every `bandLimit`) are the least of 3; the long ones are single runs.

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

## Checks

At the baseline the benchmark's own results agree with each other: the pooled
`refine_pdf` returns the serial `refine`'s result and the curve `pdfCurves`
draws, hash for hash, at all four windows.

The sections for Commits 1, 2, 4 and 5 follow as each lands.
