# Plot data: the powder fit for an outside plotter

The user's request of 2026-12-09: the refined result's output should carry
more, "like the fit range, indices of Bragg peaks for each phase", with a
publication plotter in mind. Asked what form the plotter should take, they
chose none inside the app: "Just output data that easy to read from other
plotter, which I will build it separately. MATERIA is already big."

## What changed, and why

The powder page's CSV holds four columns (x, y_obs, y_calc, difference): no
fit range, no background, no reflections. The report draws the tick rows and
shades the fit window, but lists no indices. A plotter outside the app had
nothing to read them from.

| Item | Built as |
| --- | --- |
| The entry | **Export ▾ → Plot data (.json)** on the powder page, after CSV. One JSON file, named after the data file (`…_plot.json`). The CSV is unchanged. |
| The format | `materia-plot-data`, version 1 (`PowderPlotData` in `core/export/plotData.ts`; [PLOT_DATA_FORMAT.md](../PLOT_DATA_FORMAT.md)). Tables are columnar, one array per column, and an array of plain values is written on one line: a 4612-point pattern is a file of 91 lines. A value that is not a number is `null`. |
| The fit range | `min` and `max` in the data's unit, `dMin` and `dMax` where the axis converts, `narrowed` (false: the whole pattern), and the number of points the fit counts. |
| The curves | x, d, y_obs, σ, y_calc, background, difference, and `inFit` per point: the points wR counts (the page's own mask: the window, the masked plateau, the short-d limit). σ is the file's, or √y_obs where the file gave none, as the fit weights; `data.sigma` says which. |
| The reflections | Per phase: h, k, l, d, the position on the data's axis, and `iCalc` and `iObs`, with the phase's name, tick colour, space group and refined cell. The rows are the page's tick rows, so the file lists what the plot ticks. The magnetic reflections are a row of their own (`kind: "magnetic"`), with fractional indices. |
| The intensities | Not asked for. Added so a plotter can choose which lines to label: the Validation view's Rietveld decomposition (`powderReflectionObsCalc`), joined to the ticks by phase and index. `iCalc` is the reflection's part of y_calc summed over the points. A reflection the decomposition drops (outside the data or the window, or negligible) carries `null`. |
| The unit | Always the data's own (2θ, TOF, d or Q), whatever the plot's axis is switched to, so the file does not depend on a view choice. Each point and reflection carries d, from which a reader has Q. |
| Agreement | wR and R_exp in percent and the goodness of fit, as the page's header shows them for the curves on screen; `null` where the page shows none. |
| Where the code is | `core/export/plotData.ts` is pure (the file and its text). `app/plotDataPage.ts` adds the intensities, the cells and the positions to what the page hands in. `PowderWorkbench.tsx` passes its own values: 19 lines. |

## Evidence

- `src/core/export/plotData.test.ts` (11 tests): every column has one value
  per point; NaN becomes `null`; wR and R_exp are in percent; another phase's
  reflection with the same indices does not land on this phase; without σ in
  the file the column is √y_obs and the file says "counting statistics"; a
  column is one line; the text reads back as written.
- `src/app/plotDataPage.test.ts` (10 tests), on the Mn₃Ga demo pages, against
  analytic cases:
  - every reflection's d equals the hexagonal quadratic form at the refined
    cell to 10⁻⁶ Å, and its position equals Bragg's law at 1.54 Å to 10⁻⁵ °;
  - a window of 30–80°: `dMax` and `dMin` are Bragg's law at its ends, and
    `inFit` flags exactly the points inside;
  - with CaF₂ added: each phase lists its own reflections, d = a/√(h²+k²+l²),
    and the fluorite indices are all even or all odd (F-centring);
  - with the k = (0 0 ½) magnetic model: every magnetic index has l = n + ½,
    and (1 0 ½) carries the largest `iCalc`;
  - Σ `iCalc` equals Σ (y_calc − background) over the points to 10⁻⁴: the
    page's curves and the decomposition are two calculations of one model.
- The magnetic test found eight of 39 satellites with no intensity. They are
  the weakest (each under 0.1 % of the strongest |F_M⊥|²): the tick row keeps
  a line above 10⁻⁴ of the strongest |F_M⊥|², the decomposition above 10⁻⁴ of
  the strongest Lorentz-weighted intensity. They are written with `null`, and
  the format says so.
- The app (Vite dev server from this branch), the Mn₃Ga + MnO POWGEN demo,
  Export ▾ → Plot data (.json), the download read in the page instead of
  saved: 383 kB, 91 lines; fit range 9349.42–113673.11 µs, d 0.4139–5.0329 Å,
  3125 of 4612 points in the fit; wR 3.8766, GoF 2.9561, R_exp `null` (the
  demo opens on a snapshot, with no refinement behind it), as the page's
  header shows (3.88 %, 2.96); Mn₃Ga 383 reflections (297 with an intensity),
  MnO 58 (53). Σ `iCalc` over both phases is 0.9985 of Σ (y_calc − background).

## What changes for users

One more entry in the powder page's Export menu. Nothing else moves: the CSV,
the report and the bundles are as before.

## What it means for the validation

Nothing: no refinement code changed, and the Agent and MCP have no tool for
this export.

## Not done

- The PDF page has no such file; its CSV is unchanged.
- The report lists no indices.
- The Agent and MCP cannot write the file.
- Each phase's own calculated curve is not in the file, only the total.
- The cell and wavelength are written without esds: the CIF is the record of
  the structure.
- The magnetic row was checked in the unit test only. The start page has no
  magnetic demo to export from.

## Checks

At the code's head: `npm run build` (`tsc -b`, then `vite build`) passes;
`npm run lint` is clean. `npx vitest run`: 472 files passed, 42 skipped; 4297
tests passed, 403 skipped, none failed. That run preceded one comment's
rewording in `plotData.ts`; the two new test files were run again after it and
pass (21 tests).
