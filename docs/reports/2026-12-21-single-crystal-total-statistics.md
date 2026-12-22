# R1, wR2, GooF and the σ filter read the magnetic model too

2026-12-21 · follows #267 and #269

## What a user saw

With a magnetic model on the single-crystal page, the fit, the plot and the
Validation tab's verdict took the total intensity, nuclear and magnetic. The σ
filter, R1, wR2, GooF, the largest outliers and the suggested weighting took the
nuclear part alone. An invented triclinic crystal, 3 µB, the true model, Gaussian
noise of σ:

| | k = 0, before | now | satellites at (0, 0, ½), before | now |
| --- | --- | --- | --- | --- |
| R1 | 19.32 % | 0.97 % | 29.08 % | 1.26 % |
| wR2 | 39.90 % | 2.52 % | 189.39 % | 3.06 % |
| GooF | 16.49 | 1.04 | 63.23 | 1.02 |
| largest misfit | 34.1σ | 3.6σ | 267.1σ | 3.6σ |
| suggested WGHT a, b | 0, 16.5 | 0.009, 0 | 0.302, 16.3 | 0.006, 0 |
| cut by the filter at 6σ | 105 of 128 | 0 | 121 of 256 | 0 |

**The filter moved moments.** Refined with it on at 6σ, twelve seeds each, truth 3 µB:

| | Before | Now | No filter |
| --- | --- | --- | --- |
| k = 0 | 2.790 ± 0.188 | 2.997 ± 0.017 | 2.997 ± 0.017 |
| satellites | 3.011 ± 0.027 | 2.997 ± 0.004 | 2.997 ± 0.004 |

± is the scatter over the seeds. The filter is off unless switched on.

## What changed

- `magneticRefinementComparison` (`core/workflow/magnetic.ts`) is the nuclear-only
  comparison on the total Fc², given as the joint fit is given it (#267). The
  page's `fullComparison`, `comparison` and `obsCalc` all read it, so the filter,
  the statistics and the plot are one calculation.
- **A satellite's extinction factor is 1**: it has no nuclear part. It had the
  factor of the nuclear formula at a point that is not on the lattice, so the
  filter's cut on y could drop it, and so could the Agent's `test_extinction`.
- **Refine moments no longer runs on what the σ cut leaves.** Before a magnetic
  model is on the page the cut can only judge by the nuclear part, so it left out
  the reflections the moments show in. The step takes every reflection kept, less
  the hand omissions, those outside the resolution range, and the cut on y.

## Every reader

| Reader | With a magnetic model, before | Now |
| --- | --- | --- |
| Quality card: R1, wR2, GooF, "obs > 2σ" | nuclear part | total |
| Largest outliers | nuclear part | total |
| σ filter, its count, the Agent's preview of it | nuclear part | total |
| Suggested weighting (page) | nuclear part | total |
| Suggested weighting (Agent) | total | total, unchanged |
| CIF `_refine_ls_R_factor_gt`, `_wR_factor_ref`, `_goodness_of_fit_all` | nuclear part | total |
| Report: R1, wR2, GooF | nuclear part | total |
| Agent: `agreement` in `get_state` and `assess_refinement` | nuclear part | total |
| Agent: extinction factors, batches, the scheme's esd in the rows | left out | given |
| Agent: a reflection against its equivalents | Fo² against the nuclear part | against the total |
| The scale restarted for another wavelength or probe | nuclear part | total |
| Plot, Validation tab, verdict | total | total, bit for bit |

With no magnetic model nothing moves by a bit: 40 pages (extinction, a twin,
batches, a weighting scheme, the filter), every reader above and eight fits.

Three calculations still take the nuclear part alone, and should: the starting
scale of a file as it is loaded, when there is no magnetic model; the supercell
panel's starting scale, over the nuclear file; and the Flack x, which is for X-rays.

## Review round 1

- **Another wavelength could empty the fit.** The scale restarted from the nuclear
  part. k = 0, true scale 10, 1.1 to 1.2 Å, the filter on at 6σ: the scale went to
  13.21, all 166 reflections were cut, and Refine stopped with "Cannot read
  properties of undefined". It stays at 10.00 and nothing is cut.
- **A filter that leaves nothing** gives a sentence in the notice bar, and no fit
  starts.
- **A filter that cuts more than half** of the satellites, or of all reflections,
  says so under the filter, in `get_state` and on the Agent's card. From twice the
  true moment it cuts nearly every satellite, and the moments cannot move. The
  filter itself is unchanged.
- **Refine moments says how many reflections it fits** when the refinement page's
  σ cut would leave some out. Fitting a second time with the cut applied was
  measured and not built: the next section.
- **The CIF** says in `_refine_special_details` that its statistics include a
  magnetic model the file does not contain.
- **Two GooF values** stand in the report and on the page under a weighting scheme:
  the refinement's, by the scheme, and the verdict's, by 1/σ². Each is named now.

## Review round 2: the notices

Four said something untrue. No fit, filter or statistic moves: 72 pages (six filter
settings, with and without a magnetic model and satellites), each with its
reflections, statistics, fit and moments fit, are bit for bit as before.

- **A σ limit of 0** switches the σ cut off. The Agent's card counted by it and said
  "There is no reflection to fit". It counts as the page does, and every place that
  names the filter's limits says "with no σ cut", not "0σ".
- **The satellites' warning** said that the moments "cannot move". They can, to wrong
  values: it says how many satellites are left to fit them.
- **Refine moments' note** called reflections cut for their extinction misfits. Each
  reason has its own count.
- **"Every reflection fitted"** with the filter off, where omissions by hand or the
  resolution range still apply: it gives the number.

Refine moments with nothing to fit says so beside its button, and no longer meets the
engine's own error.

## Refine moments twice: measured, not built

The owner chose "fit twice when the filter is on": every reflection first, the σ cut
against that fit's total, then the same search again from its result. It had to bring
back a case from the review, moments of 0.5 to 0.6 µB with one reflection 25σ off,
where 6 of 12 seeds end wrong. It does not, so it is not in the page.

| Moments | Bad reflections | One fit | Two fits | One fit: median error of the step | Two fits |
| --- | --- | --- | --- | --- | --- |
| 0.57 µB | none | 0 of 52 | 0 of 52 | 0.052 µB | 0.052 |
| 0.57 µB | one, 25σ | **19 of 52** (6 of the first 12) | **19 of 52** (the same 6) | 0.137 | 0.069 |
| 0.57 µB | two, 25σ | 48 of 52 | 45 of 52 | 0.450 | 0.407 |
| 0.8 µB | none | 0 of 52 | 0 of 52 | 0.040 | 0.040 |
| 0.8 µB | one | 0 of 52 | 0 of 52 | 0.099 | 0.040 |
| 0.8 µB | two | 21 of 52 | 15 of 52 | 0.194 | 0.044 |
| 3 µB | none | 0 of 52 | 0 of 52 | 0.018 | 0.018 |
| 3 µB | one | 0 of 52 | 0 of 52 | 0.038 | 0.018 |
| 3 µB | two | 0 of 52 | 0 of 52 | 0.069 | 0.020 |
| 0.57 µB, satellites | one | 0 of 52 | 0 of 52 | 0.045 | 0.015 |

"Wrong" is more than 0.2 µB rms from the truth; k = 0 but for the last row; every fit
starts from the truth, as in the review.

- **The bad reflection is cut before the second fit every time.** What is left does not
  tell the two answers apart: in 15 of the 19 wrong cases the wrong moments fit it as
  well as the right ones or better, and in the 6 the two differ by 0.02 to 0.5 in χ²,
  with 151 degrees of freedom. The second search, whether it kicks its start or not,
  stays where the first one ended.
- **A second fit halves the step's error** where the first ends near the truth. After
  Continue and Refine, whose filter cuts the bad reflection too, one fit and two end
  the same: 19 of 52 wrong by either way, and equal medians.
- **The base's "0 of 12"**, from the filter that judged by the nuclear part, came of
  starting at the truth. From the app's own start it is wrong in 19 of 52 at 0.57 µB,
  and in 20 with no bad reflection at all, where one fit on every reflection is wrong
  in 36 and 3. At 3 µB it is wrong in 51 of 52 even from the truth, and with
  satellites at 0.57 µB in 32.
- **Weak moments at k = 0 with a bad reflection are where one fit is worse than the
  base**: from the truth 19 of 52 against 1 at 0.57 µB, and with two bad ones 48
  against 4, and 21 against 0 at 0.8 µB.

## Satellites in R1 and wR2

They count, each as one reflection, as they do in the fit.

- Jana2020 gives overall factors over all reflections and, beside them, blocks for
  the nuclear and the magnetic ones: in its NiTe2O5 example 582 reflections, then
  472 and 110.
- The CIF core dictionary defines `_refine_ls_R_factor_gt` over the significant
  reflections "included in the refinement" and `_refine_ls_wR_factor_ref` over
  those included in it; a group of reflections has `_refine_ls_class_*`. So the
  CIF's items describe the joint fit, satellites among them, and
  `_refine_ls_number_reflns` already counted them.
- FullProf's own definitions for integrated intensities were not found in a source
  to cite.

The overall factors can hide a poor magnetic fit when most reflections are
nuclear. Separate factors for the satellites, as Jana prints, are not here.

## Evidence

- `src/app/magneticStatistics.test.ts` (23 tests; of the first 12, 11 fail before the change, and 7 of the 8 added in review fail before that round). The
  intensities come from `testSupport/modulatedCrystal.ts`, which has no code of the
  engine; R1, wR2 and GooF are summed in the test from the plotted Fo² and Fc², to
  12 digits, for k = 0, satellites, extinction, a twin, batches and a weighting
  scheme. GooF is within 0.15 of 1 on three seeds each.
- A bad measurement, 30σ off, is still cut.
- In the app, a saved project of such a crystal: the card shows R1 1.25 %, wR2
  3.08 %, GooF 0.99, the CIF 0.0125, 0.0308 and 0.987, and the filter at 6σ keeps
  all 412 reflections.
- Two expectations in `src/agent/scTools.test.ts` changed: the Agent's card for a
  filter that cuts 390 and 393 of 414 reflections now carries the sentence above. No
  golden or pin changed.

## What it means for the validation

Nothing pinned moves. A single-crystal case with a magnetic model would now give
the Agent the joint fit's R1, wR2 and GooF.

## Not done

- **Separate factors for magnetic reflections**: the owner's choice.
- **A file with satellites and no magnetic model** is judged as before, with a
  nuclear Fc² at points that are not on the lattice.

## Checks

`npm run lint` and `npm run build` are clean. `npm test`, with #270 and
#271 merged in: 524 files passed, 42 skipped; 5111 tests passed, 404 skipped; 0 failed.
