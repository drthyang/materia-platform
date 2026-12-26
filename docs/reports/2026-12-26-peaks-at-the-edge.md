# Peaks at the edge of the data

2026-12-26

## What was wrong

On constant-wavelength data the reflections stopped at the Bragg angles of the first and the last measured point. A reflection just outside was left out whole, though part of its peak lay inside the data. The zero shift, the sample displacement and transparency, the Kα₂ line, the width and the asymmetry were not considered. Nothing was said.

Data that begin at or below 0°, or end above 180°, lost peaks too. The sine of the angle folds back there, so the range came out too short.

## What changed

Every measured point now gets every nuclear reflection whose drawn peak reaches it, on 2θ, Q and d axes. The peak's reach is the one it is drawn with: its position with all corrections, its ±20 widths, Kα₂ and the asymmetry included.

- **Long d (low angle).** The list goes up to the longest d-spacing the cell has. This adds a few reflections only.
- **Short d (high angle).** The list goes past the data as far as the peaks reach in one unbroken run, and at most to half the d-spacing of the last point. This is the time-of-flight rule.
- The end of the list moves in small fixed steps, so that a fit does not rebuild it at every step.

A listed reflection that does not reach the data adds exactly nothing.

## What stays

- Time of flight: every number.
- The X-ray limit at d = 0.25 Å.
- The magnetic satellites' range, by an earlier decision.
- The Le Bail fit and the cell check, which read their own range.
- The tick marks and the rows of the reflection tables: they list the data's own range.

## What moves

Bundled examples at the same data (the 30 K file as it was) and the same parameters:

| example | points that move | wR old → new (%) |
|---|---|---|
| Mn₃Ga POWGEN, time of flight | 0 | 3.8766 → 3.8766 |
| GaTa₄Se₈ NOMAD, time of flight | 0 | 2.4794 → 2.4794 |
| Mn₃Ga 350 K, time of flight | 0 | 29.9565 → 29.9565 |
| Mn₃Ga 30 K simulation, nuclear model at its start | 277 of 6251 | 19.6929 → 19.7048 |
| the same with its magnetic model | the same | 28.3716 → 28.3800 |

The largest change in the 30 K simulation is at its last point, 130.00°: 268.45 → 299.72, where the strongest peak has 24 200. In its reflection table F_obs of the lines near d = 0.85 to 0.87 Å moves by up to 1.9 %. F_calc does not move.

That file, `examples/mcp/mn3ga_30k_sim.xye`, was simulated by the old code and lacked the peak. It is made again: 273 of its 6251 values change, all above 124.5°, 47 of them by more than 0.05σ and the last by 1.3σ (264.70 → 285.66).

The demo patterns the page makes itself contain the new peaks near their last point, 120°. The curve calculated from the old demo data at the page's own widths is bit-identical.

## Limits

- **A peak moved inside by a correction.** A reflection outside the data's Bragg range can now have its drawn maximum inside the data, through a zero shift for example. It is drawn, but has no tick mark and no table row.
- **Satellites.** Bundled 30 K magnetic model, strongest satellite at 28.137°, data from 28.16°: the magnetic curve at the first point is 0. With data from 23.16° it is 204 550 there.
- **Le Bail and cell check.** An iron-like cell of 4.5 Å, data from 19.74°, just past a line: the Le Bail curve has only the background, 100, at the first point, where the data have 81 689. wR goes from 0 to 32 %. The cell check still passes.
- **Near 180°.** Widths grow with tan θ. A line near 175° can reach back into the data when the lines between do not. It is not listed, as on time of flight. With ordinary widths and data to 125° it is about 1e-5 of the strongest peak.
- **X-ray data.** Reflections below d = 0.25 Å are still not calculated, also when their peak reaches in.

## Evidence

- 28 tests in `src/core/workflow/edgePeaks.test.ts`: 23 fail on the old code. The truth is the same calculation with data 10° wider, and one height worked by hand. They cover both edges, 2θ, Q and d, Kα₂, asymmetry, displacement, transparency, direction-dependent widths, two phases, a fit whose zero shift takes a peak across the edge, and the derivatives.
- The GPU evaluator gives the same curve as the CPU for a peak just outside the data.
- The page's calculation takes as long as before (Mn₃Ga 30 K: 5.70 → 5.78 ms, best of 25).
- The full test suite was not run locally; CI runs it. The validation's pinned results were not rerun.

## For the validation

A constant-wavelength case whose first or last points lie within 20 widths of an outside line changes there. Data made by the old code lack that peak and must be made again.
