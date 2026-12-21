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
threads, on the simulated Mn₃Ga 30 K pattern and the measured POWGEN 600 K one.
A serial run is the tool told that the machine has one core. With `--src` it
runs an earlier commit's code:

| Case | Pooled, before → after | Serial against pooled, before | After | Serial time, before → after |
| --- | --- | --- | --- | --- |
| Simulated, no B or occupancy free | same bits | same bits | same bits | 244 → 243 ms |
| Simulated, B free | same bits | 5·10⁻⁹ esd | same bits | 356 → 415 ms (+16 %) |
| Simulated, B and one occupancy free | same bits | 8·10⁻¹⁰ esd | same bits | 701 → 840 ms (+20 %) |
| Simulated, every B and occupancy free, poor start | same bits | 6·10⁻⁶ esd | same bits | 2016 → 2622 ms (+30 %) |
| Measured, every B and occupancy free, poor start | same bits | 2·10⁻⁶ esd | same bits | 1009 → 1250 ms (+24 %) |
| Measured, no B or occupancy free | same bits | same bits | same bits | 494 → 487 ms |
| Measured, B free | same bits | 2·10⁻⁹ esd | same bits | 648 → 714 ms (+10 %) |

"Same bits" covers every number of the result: values, esds, agreement,
history and diagnostics. Differences are the largest of any refined value.
Times are medians of 5 calls on one machine.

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
  last digits and takes 10 to 30 % longer.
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
