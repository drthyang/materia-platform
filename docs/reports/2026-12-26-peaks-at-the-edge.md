# Peaks at the edge of the data

2026-12-26

## What was wrong

On constant-wavelength data the reflections stopped at the Bragg angles of the first and the last measured point. A reflection just outside was left out whole, though part of its peak lay inside the data. The zero shift, the sample displacement and transparency, the Kα₂ line, the width and the asymmetry were not considered. Nothing was said.

Data that begin at or below 0°, or end above 180°, lost peaks too. The sine of the angle folds back there, so the range came out too short.

## What changed

A measured point now gets the nuclear reflections past the data's ends whose drawn peak reaches it, on 2θ, Q and d axes, but for the exceptions in the bullets below and under Limits. The peak's reach is the one it is drawn with: its position with all corrections, its ±20 widths, Kα₂ and the asymmetry included.

- **Long d (low angle).** The list goes past the data up to the longest d whose peak still reaches in. A peak that reaches over others that do not is included. One case near 180° is missed (Limits, Kα₂).
- **Short d (high angle).** The list goes past the data as far as the peaks reach in one unbroken run, and at most to half the d-spacing of the last point. This is the time-of-flight rule.
- **None past 170°, at either end.** A line outside the measured range is added only up to 2θ = 170°, because the width formulas grow without limit near 180°. Lines inside the range are always listed. The angle is the Bragg angle of the main wavelength, without the zero shift: the end of the data is read the same way, and a Kα doublet is drawn whole or not at all. On d and Q axes the same reflections are left out. So data from 172° do not get a line at 171°, but do get one at 169° that reaches in.
- **F_obs.** A reflection outside the data takes its share of the observed intensity only where its peak is drawn.
- The end of the list moves in small fixed steps, so that a fit does not rebuild it at every step.

A listed reflection that does not reach the data adds exactly nothing.

## What stays

- Time of flight: every number.
- The X-ray limit at d = 0.25 Å: lines below it are listed only inside data that lie wholly below it, as before. It now also holds for data that begin below 0°, where it was passed over.
- The magnetic satellites' range, by an earlier decision.
- The Le Bail fit and the cell check, which read their own range.
- The tick marks and the rows of the reflection tables: they list the data's own range. For data that begin below 0° or end above 180° that range is no longer cut short: a cell of 4.5 Å with data from −30° to 60° has 46 rows, not 37, as with data from 10°.

## What moves

Bundled examples at the same data (the 30 K file as it was) and the same parameters:

| example | points that move | wR old → new (%) |
|---|---|---|
| Mn₃Ga POWGEN, time of flight | 0 | 3.8766 → 3.8766 |
| GaTa₄Se₈ NOMAD, time of flight | 0 | 2.4794 → 2.4794 |
| Mn₃Ga 350 K, time of flight | 0 | 29.9565 → 29.9565 |
| Mn₃Ga 30 K simulation, nuclear model at its start | 277 of 6251 | 19.6929 → 19.7048 |
| the same with its magnetic model | the same | 28.3716 → 28.3800 |

The largest change in the 30 K simulation is at its last point, 130.00°: 268.45 → 299.72, where the strongest peak has 24 200. In its reflection table the observed intensity of the lines near d = 0.85 to 0.86 Å moves by up to 1.3 % (0.7 % in the amplitude F_obs; the largest is 5 2 5). F_calc does not move.

That file, `examples/mcp/mn3ga_30k_sim.xye`, was simulated by the old code and no longer fitted its own model at the last points, so it is made again. 273 of its 6251 values change, all above 124.5°: by 1.3σ at the last point (264.70 → 285.66), 0.7σ at 129.90°, 0.2σ at 129.50° and under 0.05σ below 129°. It still lacks the tails of the magnetic lines past 130°, because the satellites keep their range. When they get the same rule, the file must be made once more.

The demo patterns the page makes itself contain the new peaks near their last point, 120°. The curve calculated from the old demo data at the page's own widths is bit-identical.

## Limits

- **A peak moved inside by a correction.** A reflection outside the data's Bragg range can now have its drawn maximum inside the data, through a zero shift for example. It is drawn, but has no tick mark and no table row.
- **Satellites.** Bundled 30 K magnetic model, strongest satellite at 28.137°, data from 28.16°: the magnetic curve at the first point is 0. With data from 23.16° it is 204 550 there.
- **Le Bail and cell check.** An iron-like cell of 4.5 Å, data from 19.74°, just past a line: the Le Bail curve has only the background, 100, at the first point, where the data have 81 689. wR goes from 0 to 32 %. The cell check still passes.
- **Peaks wider than the half-d limit allows.** A line below half the d of the last point is left out though its peak reaches in: cell of 4.5 Å, data from 2° to 8°, pseudo-Voigt FWHM 0.8°: 0 at the last point, where data to 40° have 8.5. As before this change.
- **Data that end near or past 170°** gain little or nothing: a line past 170° whose peak reaches in is left out, as before this change. With data to 170°, a line just past the end loses 43 % of its peak height at the last point.
- **Kα₂ close to 180°.** On data that begin past about 170°, a Kα₂ line inside them can be missing when its Kα₁ line lies before them, as before this change: iron at the corners of a 2.14207 × 2.5 × 2.61 Å cell, B = 0.5 Å², X-rays of 0.70930 and 0.71359 Å (2 : 1), Gaussian peaks of FWHM 0.1°, data from 175° to 177°: 0 at 176°, where data from 160° have 336.
- **Data on a Q or d axis** are held to the angle at the wavelength they carry. When that is too long for them (1.54 Å, Q past 8.1 Å⁻¹), no line is added at their short-d end, as before this change, and at their long-d end only lines below that Q.
- **A line that crosses 170° in a fit.** The curve jumps there: at the last point of data to 169°, by 6 % of the strongest peak; to 165°, by 0.4 %. The fit goes on. When the true line lies 0.1° or more from 170° and the data follow the rule, it finds the known cell. When a real line lies just past 170° and reaches into the data, the fit can stop with that line at 170.00°: true angle 170.02°, cell 0.00007 Å too long (of 4.57 Å), with a far smaller esd; from a start 1° away, 0.0017 Å too long. The same can happen where a line crosses the end of the data in a list that stops there.
- **The cell's esd near such a jump.** The derivative is taken with a step of 10⁻⁵ of the cell length, 0.013° for a line at 170°. When a line lies within about 0.02° of 170°, on either side, the step crosses the jump and the esd is far too small: data from 30° to 165°, line at 169.999°: 9.3 × 10⁻⁷ Å, where it is 2.5 × 10⁻⁶ Å with the line 0.02° away. The same holds at an end of the data past 170°, for lines inside too: data to 172°, line at 171.999°: 1.5 × 10⁻⁷ Å against 2.4 × 10⁻⁶ Å, and the same on the old code. At an end below 170° the old code had it and this one has not: data to 165°, line at 165.001°: 2.5 × 10⁻⁸ Å before, 2.4 × 10⁻⁶ Å now.
- **Lines that reach over a gap.** Widths grow with tan θ, so a line near 170° can reach back into the data when the lines between do not. At the short-d end it is not listed, as on time of flight.
- **Very large cells.** The list can pass the program's limit on its size where the shorter one did not (cubic, 170 Å, FWHM 3°, data to 90°). The page then says so and does not calculate, as on time of flight.
- **X-ray data.** Reflections below d = 0.25 Å are still not calculated, also when their peak reaches in.
- **F_obs of a pseudo-Voigt with one width.** When the profile has a single peak width and no Lorentzian terms, the reflection table shares the observed intensity with Gaussian peaks, though the curve is drawn half Lorentzian, as before this change. Overlapping lines suffer: a 4.5 × 4.5 × 4.52 Å cell, FWHM 0.2°, exact data: the observed intensity of 0 0 3 is 1.73 times the calculated one.

## Evidence

- 44 tests in `src/core/workflow/edgePeaks.test.ts`: 34 fail on the old code. Six of the seven on the 170° limit failed before it was added; the seventh is the fit across it. Data from 30° to 150° with a line at 179.98° had 10 978 at the first point, and have 1.1 now, the curve without that line. The truth is the same calculation with data 10° wider, and one height worked by hand. They cover both edges, 2θ, Q and d, Kα₂, asymmetry, displacement, transparency, direction-dependent widths, two phases, a fit whose zero shift takes a peak across the edge, and the derivatives.
- 7,999 random patterns (2θ, Q and d; neutrons and X-rays; triclinic cells, corrections, Kα₂, asymmetry, direction-dependent widths; data up to 179°) against a sum of peaks drawn one by one. No line at longer d was missed and none outside the rule was listed. Where no line met one of the two short-d exceptions, 7,329 patterns, the curve is that sum to 10⁻⁹.
- With a magnetic phase and a second phase, the curve the page shows is the curve the fit calculates, in 1,500 random patterns, in 480 of which the first phase's list leaves out lines between the data and 170° or 0.25 Å.
- F_obs = F_calc on exact data holds to 10⁻³ in 1,308 of the 1,528 patterns checked and to 1 % in 1,478. What is left comes from the tails of the lines inside the data, which the table does not cut at 20 widths, as before this change.
- The GPU evaluator gives the same curve as the CPU for a peak just outside the data.
- The page's calculation takes as long as before (Mn₃Ga 30 K: 2.7 → 2.8 ms, best of 60).
- One test's limit changed. The scale of a phase that is not in the data ends at 0.0013 ± 0.069, where it was below 0.00022. The test now asks for less than its esd and less than 1 % of the start.
- The full test suite passed locally before the last two tests were added (6,293 tests; 404 skipped). The validation's pinned results were not rerun.

## For the validation

A constant-wavelength case whose first or last points lie within 20 widths of an outside line changes there. Data made by the old code lack that peak and must be made again.
