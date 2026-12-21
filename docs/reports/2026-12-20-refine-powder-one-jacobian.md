# `refine_powder`: no `staged` option, and one Jacobian on every machine

Two faults of the MCP tool `refine_powder`, found by reading the code and then
measured. The owner chose both remedies on 2026-12-20.

## What changed, and why

| Item | Built as |
| --- | --- |
| `staged` did nothing | The tool accepted `staged` and never handed it to the runner: it only turned the worker pool off. A call with `staged: true` ran one fit with every freed parameter free, and did not say so. The option leaves the schema and the handler. Such a call now follows the pool rule of any other fit. |
| Two Jacobians | Without the pool, the tool ran on the shared serial runner, whose default takes the occupancy and B_iso columns from their formula. The pool computes them by finite differences. The code said the two were bit-identical; with B or an occupancy free they were not. The pooled path is the reference: the tool now gives both paths the same options, with the formula off. |

The shared default (`SERIAL_DEFAULTS` in `src/workers/runPowder.ts`) is not
touched. It also serves the app's worker and in-thread fits, the PDF and mPDF
runners and the eval pages.

## Evidence

`refinePowderStaged.test.ts` (new) records every least-squares run the engine
executes: one, with every freed parameter free, also for a client that still
sends `staged: true`. Two of its tests fail on the old tool.

`refinePowderJacobian.test.ts` (new) runs the tool on the pool code and
without it, and compares the whole results with `Object.is`: three sets of free
parameters, each failing before the change. It also holds a multi-phase fit and
the shared runner's own default where they were.

`node scripts/refine-powder-jacobian/compare.mjs` does the same on real worker
threads, on simulated patterns and the published ones in `examples/` and
`src/examples/`. A serial run is the tool told that the machine has one core.
With `--src` it runs an earlier commit's code, and `--time 5` times the serial
call:

| Case | Pooled, before → after | Serial against pooled, before | After | Serial time, before → after |
| --- | --- | --- | --- | --- |
| Simulated, no B or occupancy free | same bits | same bits | same bits | 250 → 249 ms (× 1.00) |
| Simulated, B free | same bits | 5·10⁻⁹ esd | same bits | 366 → 428 ms (× 1.17) |
| Simulated, B and one occupancy free | same bits | 8·10⁻¹⁰ esd | same bits | 710 → 849 ms (× 1.20) |
| Simulated, every B and occupancy free, poor start (stops at its 20 cycles) | same bits | 6·10⁻⁶ esd | same bits | 2041 → 2635 ms (× 1.29) |
| Simulated, only B and occupancies free | same bits | 8·10⁻⁹ esd | same bits | 430 → 769 ms (× 1.79) |
| POWGEN 600 K, no B or occupancy free | same bits | same bits | same bits | 626 → 562 ms (× 0.90) |
| POWGEN 600 K, B free | same bits | 2·10⁻⁹ esd | same bits | 699 → 707 ms (× 1.01) |
| POWGEN 600 K, every B and occupancy free, poor start | same bits | 2·10⁻⁶ esd | same bits | 1095 → 1219 ms (× 1.11) |
| POWGEN 350 K, B, occupancies and scale free | same bits | 4·10⁻⁸ esd | same bits | 907 → 1315 ms (× 1.45) |
| POWGEN 350 K, only B and occupancies free | same bits | 7·10⁻¹⁰ esd | same bits | 1086 → 1753 ms (× 1.61) |
| NOMAD GaTa₄Se₈, only occupancies free | same bits | 2·10⁻¹¹ esd | same bits | 948 → 2083 ms (× 2.20) |
| MnO X-ray simulated, preferred orientation, stopped at 5 cycles | same bits | 1·10⁻⁵ esd | same bits | 18 → 20 ms (× 1.11) |

"Same bits" covers every value the tool returns: the whole result with its
diagnostics and history, the refined rows and the residual (9 000 to 74 000
values a case). The script first checks that it sees one last bit changed in
`diagnostics.conditionNumber`. Differences are the largest of any refined
value.

Times are the mean of two rounds, each the median of 5 calls, on one machine
with nothing heavy running. The POWGEN 600 K control runs the same arithmetic
before and after, so its × 0.90 is the size of the timing noise. What decides
the cost is how much of the Jacobian had a closed form: little with the cell
and the background free too, most of it with only B and occupancies free. An
independent review, with its own set-up, measured 1.7 to 1.8 times on two of
these patterns and 3.5 times on GaTa₄Se₈ with only occupancies free.

The differences are no bound. A converged, well-posed fit moved far below an
esd. A fit stopped on its cycle limit, or one with a direction the data do not
fix, can move further, because the two paths are cut off on the way: the
review measured 2.3·10⁻³ esd on MnO, X-rays, with preferred orientation,
stopped at 10 cycles (not reproduced here; the last row is this report's own
such case).

## What changes for users

- An MCP client no longer sees `staged` on `refine_powder`. One that still
  sends it gets the fit it always got, with no error: the server drops any
  argument a tool does not declare. No description named the option, so no
  other text a model reads changes, and `docs/AGENT_TOOLS.md` regenerates the
  same.
- With the pool (3 or more processor cores), no number moves, except for a call that sent
  `staged: true`: it now runs on the pool, so its last digits move as in the
  table.
- Without the pool, a single-phase fit with B or an occupancy free moves in its
  last digits: far below an esd when it converged and is well posed, possibly
  more when it stopped on its cycle limit or is degenerate. It takes up to
  about 30 % longer with the cell and the background free too, and 1.5 to 2.2
  times as long with only B and occupancies (and the scale) free; the review
  saw 3.5 times.
- `refine_pdf`, `refine_mpdf`, `refine_magnetic_powder` and the app do not
  change.

## What it means for the validation

No golden, snapshot or pinned number moved. The in-app Agent does not call this
tool.

## Not done

- The app has the same split by reading: its pool takes finite differences for
  a powder fit, and its single-worker path the shared default. Not measured.
- The server drops unknown arguments of every tool without saying so. That rule
  is as it was.

## Checks

`npm run lint` and `npm run build` are clean. `npm test`: 512 files passed, 42
skipped; 4895 tests passed, 404 skipped; 0 failed.
