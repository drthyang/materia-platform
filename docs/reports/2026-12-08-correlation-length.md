# The correlation length of a local distortion, from the average model's misfit

The user's request of 2026-12-07: "Using a boxcar refinement to estimate the
correlation length", with the method of their CoFeSn study (JACS, Supporting
Information): a P6/mmm fit of the 100 K X-ray PDF over 2.41–100 Å, the
integrated difference curve in 5 Å boxes every 2.5 Å, and an exponential decay
fitted to it, ξ_c = 26.27 Å. Their script, `corr_length.py`, was the
reference. The user's decisions: the exponential decay; the residual of the
fit on the page, as in the paper, not a refit per box; the integrated
difference only, not parameter tracks; and the estimate in the app, the Agent,
MCP and the report.

## What changed, and why

| Item | Built as |
| --- | --- |
| The estimate | `core/workflow/pdfCorrelationLength.ts`. The boxes are the boxcar plan's (`boxcarWindows`). Each box gives ∫\|G_obs − G_calc\| dr = Σ\|ΔG\|·Δr over its grid points (Å⁻¹), centred on the mean r of its points as the script took it. y = a·exp(−r_b/ξ) + bk is fitted to the box integrals, unweighted, with a, bk ≥ 0. For a fixed ξ the model is linear in (a, bk), so ξ is found by a one-dimensional search of the profiled residual (a log grid from a fiftieth of the box spacing to 100× the span, then golden section): no starting values, no local minimum of a three-parameter search. The esds come from the Jacobian scaled by the residual variance, as scipy's `curve_fit` gives them (`absolute_sigma=False`), which is what the script reported. |
| Refusals | Before a refinement; a range outside the fit window (the model is calculated only there; a box with no calculated G(r) is refused in the core as well, for MCP callers); fewer than 4 boxes; a misfit that does not fall with r (a = 0 at every ξ); a decay inside the first step, or a straight line with no floor (ξ at either end of the search). |
| Cautions | ξ over a third of the box centres' span (the misfit has not levelled off, so ξ trades off against the floor); ξ under two steps; overlapping boxes (step < width), whose shared points make the esd an understatement; rows edited since the last refinement. |
| The Boxcar view | A toggle, **Refine per box \| Correlation length**. The second view refines nothing: the tab's range and width (shared with the scan) and its own step, 2.5 Å by default (the user's request of 2026-12-08: the scan keeps its 1 Å), ξ ± esd with a and bk, the cautions, the box integrals with the fitted curve and the floor, and an Export CSV of the boxes and the fit. It follows the fit on screen. |
| The report | Once the view is opened (or the Agent estimates), the Boxcar plan carries `xi: true` and the report gains "Correlation length of the local misfit": ξ, a and bk in IUCr esd notation, the method and the cautions, read from the fit as it stands when the report is written. HTML and Markdown; the frozen Markdown of the validation is unchanged. |
| The Agent | `correlation_length` (effect `compute`: no card), 5 Å every 2.5 Å over the fit window by default. It returns the boxes, ξ, a, bk with esds, the cautions or the issue, and a reading that names ξ as the decay length of the average model's misfit; it shows the estimate in the view, and counts as local-structure evidence. `audited: "whole"`, so a ξ the Agent quotes in its report passes the number audit. |
| MCP | `estimate_correlation_length` on `refine_pdf`'s residual, by default over the span where the residual has a calculated G(r) (refine_pdf's fit window). |
| The method | `pdf-workflow` gains one paragraph on the correlation length as the user's method; its MCP map and the PDF knowledge note (§6, with the caution that the Q_damp envelope and the peak broadening also make the misfit fall with r) say how to read it. |
| Project format | An optional `boxcar.plan.xi` and `boxcar.plan.xiStep` (the ξ view's step), checked by `core/project/validate.ts`; no schema version change. New data or a new structure drops `xi` with the tab's range and start, and keeps the step, as it keeps the scan's. |

## Evidence

- `src/core/workflow/pdfCorrelationLength.test.ts`:
  - An exact decay gives a, ξ and bk to 10⁻⁶; a misfit |ΔG| = 0.3·exp(−r/20) + 0.02 gives ξ = 20 Å through the boxes (a box only rescales an exponential).
  - A noisy decay (numpy `default_rng(7)`) matches scipy 1.13.1's `curve_fit`: ξ 22.43661, a 92.7111, bk 9.33384, esds 1.59506, 3.15914, 1.31768, residual sum of squares 372.96935.
  - The refusals and cautions, each by its own case.
  - **The published value**, from the owner's PDFgui export of the 100 K fit (not in the repository; set `MATERIA_XI_JACS_FIT` to run it): the script's 37 boxes give ξ = 26.27 Å, as published. MATERIA's own plan adds the box that ends at 100 Å, which the script's loop leaves out (38 boxes): ξ = 27.5 ± 4.5 Å, within its esd.
- `src/agent/correlationLength.test.ts`, on the GaTa₄Se₈ demo over 1.5–28 Å: blocked before a refinement and past the window; 9 boxes on the default 2.5 Å step while the scan keeps 1 Å, and a step set on either leaves the other; the report (HTML and Markdown) and the project carry ξ and the step once estimated, and a project reopens with them; the Agent's call asks nothing, shows the plan on the tab and reaches the report.
- In the browser (dev server, the GaTa₄Se₈ PDF demo): the view refuses before Refine, estimates after it, and switches back and forth; no new console errors. The HTML report is a download, so its section was checked by the tests, not by eye.

## What changes for users

The Boxcar view has a second view, and the report a section once it is used.
An MCP client has one more tool (43). Nothing else moves: the scan, its plan
and its results are as before.

## What it means for the validation

Arms B and C see one more tool on the PDF page: the two model-text snapshots
gain its block, and nothing else in them moved. Arm B's `pdf-workflow` gains
one paragraph. The system prompt and the frozen report are unchanged. No
golden, demo snapshot or pinned number moved in `npm test`; the live evals were
not run.

## Not done

- The PDF page's tools offered to a local model now take 35.0 % of all the
  tools' text, against the test's 35 % limit (`toolScope.test.ts`): the
  description was shortened to fit, and the next PDF tool will have to make
  room or the budget be revisited.
- ξ was checked on the PDFgui fit's residual, not on a MATERIA fit of the
  CoFeSn data.
- Not built, by the user's choice: the residual of a refit per box, and the
  decay fitted to a parameter's boxcar track.
- The ξ the view gives on the GaTa₄Se₈ demo (about 3.5 Å) is not checked
  against anything.

## Checks

`npm run build` (with `tsc -b`) and `npm run lint` are clean. `npm test`, with
`MATERIA_XI_JACS_FIT` set: 462 files passed, 42 skipped; 4181 tests passed,
402 skipped; 0 failed.
