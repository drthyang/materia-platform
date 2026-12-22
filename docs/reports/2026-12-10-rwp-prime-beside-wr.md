# Rwp′ beside wR: agreement figures for data on a high background

The user's finding of 2026-12-09, on a NOMAD time-of-flight file whose banks
lie between about 100.0 and 101.2 after the bin widths are divided out: the
wR on the powder page was very low for such data only because the offset is
far larger than the diffraction signal, not because the fit was good. The
plot's y axis was fixed by its own change
([2026-12-09 · The plots' y axis](./2026-12-09-plot-y-range-and-zoom.md)),
which left the R factors alone and listed this as a change of its own.

## The finding

wR = √[Σw(y_o − y_c)² / Σw·y_o²] is computed correctly. Checked against a
closed form (a box peak of height 1 on 10 of 100 points over a constant B,
the calculated peak at half height), the engine's and the Validation view's
wR agree with it to 12 places for B from 0 to 1000. But its denominator
grows as B² while the misfit does not, so for the same miss wR falls as 1/B:
50 % at B = 0, 0.158 % at B = 100, 0.0158 % at B = 1000, while the
background-subtracted Rwp′ stays at 50 % and the GoF at 0.527.

The background-subtracted form already existed, in the Validation view only
(`powderValidation`'s `rwpBkg`, "Rwp′ bkg-sub"), inside a collapsed section.
The Copilot's verdict and the report's verdict come from the GoF bands, not
from wR, but both quoted the bare wR beside them.

## What changed, and why

| Item | Built as |
| --- | --- |
| One formula | `powderAgreement` (`core/diagnostics/powderValidation.ts`): the agreement set and its background-subtracted forms over the fitted points, now the only place R_p′, R_wp′ and R_exp′ are written. `powderValidation` calls it. It adds `netToTotal` = Σw(y_o − y_b)² / Σw·y_o² = (R_wp / R_wp′)². |
| The page's figures | `pageAgreement` (`app/powderPage.ts`): `weightedR`'s points and weights (the excluded plateau, a TOF calc > 0, the window the reflection list reaches) handed to `powderAgreement`, with the background on screen. Its `rwp` is `weightedR` to 14 places on the Mn₃Ga demo. |
| The headers | "Rwp′" between wR and GoF in the powder plot's header and the magnetic page's pattern header, coloured by the GoF as wR is. "…" while a fit runs, "—" without a background curve. Before a refinement the background is the one seeded from the data's lower envelope at load, and the tooltip says so. |
| The note | `OFFSET_DOMINATED` = 0.01, `offsetDominated`, `offsetNote`: when the share above the background is under 1 % (wR under a tenth of Rwp′), a line under the header and in the Validation view's Agreement section says wR is low because of the background and to read Rwp′ and GoF, with the share and the wR of a pattern with no peaks (√share). The threshold was set after measuring the shipped demos: 0.044 (Mn₃Ga POWGEN) and 0.094 (GaTa₄Se₈ NOMAD bank 4), so a threshold of 0.1 would have flagged both. |
| The Copilot | The live state carries the page's `agreement`. `get_state` adds `rwpBackgroundSubtracted`; on such data `get_state` and `assess_refinement` add `wRBelowBackground`, and the Agent's report checks add "wR and the background". A reference `{{RwpBkg}}` for replies. `diagnose_fit` already gave `rwpBackgroundSubtracted`. |
| The report | Rwp′ in the indices (typeset R_wp′), the statistics, the summary line, the Result paragraph ("Rwp = 0.07 % (Rwp′ = 71.21 % with the background subtracted, …)") and the notes. On such data the Result paragraph says why Rwp is low and what a pattern with no peaks would give, and a caveat "Agreement" repeats it. |
| Unchanged | wR's definition, the weights, what the refinement minimises, the GoF and every verdict. |

## Evidence

- `src/core/diagnostics/powderValidation.test.ts`, "an offset under the
  peaks": a Gaussian peak of height h on a constant B, the calculated peak at
  (1 − e)·h. R_wp′ = R_p′ = e for any weights; R_wp = e·h·√Σg² /
  √(N·B² + 2·B·h·Σg + h²·Σg²) for constant σ, checked to 12 places for
  B = 0, 1, 10, 100, 1000; GoF unchanged with B; R_wp′/R_wp as the closed form
  for B up to 10⁴ and → B·√N/(h·√Σg²) at 10⁶; the same under counting
  weights; the note at B = 100 and not at B = 0 or 1, and a calculated
  pattern equal to the background has R_wp = √netToTotal and R_wp′ = 1.
- `src/app/pageAgreement.test.ts`: on the Mn₃Ga demo the page's set has
  `weightedR` and `curvesGoodnessOfFit` as its R_wp and GoF (3125 points,
  wR 3.88 %, Rwp′ 18.5 %, no note); a box peak on B = 1, 100, 10⁴ laid on the
  demo's abscissae and window gives `weightedR` and R_wp′ as their closed forms.
- `src/agent/offsetBackground.test.ts`: the synthetic Mn₃Ga pattern scaled to
  peaks of at most 1 on 100, loaded as a file is and refined through the
  Copilot. wR/Rwp′ = √netToTotal to 12 places; `get_state`,
  `assess_refinement` and the report carry the figures and the note; the
  refined page with its scale at 0 reads the wR the report quotes for a
  pattern with no peaks, to 12 places.
- `src/agent/liveContracts.test.ts` pins `rwpBackgroundSubtracted` in
  `get_state`; `src/agent/report.test.ts` pins the statistics header
  `| wR | Rwp′ | R exp | GoF (S) |` on the Mn₃Ga + MnO demo.
- The app in its own browser pane on the same pattern (peaks of 1 on 100,
  σ = 0.02, the Mn₃Ga CIF): on load wR 0.08 %, Rwp′ 79.98 %, GoF 4.27, with
  the note and the "not refined yet" tooltip; after Refine wR 0.07 %,
  Rwp′ 72.14 %, GoF 3.41, the Validation view's note giving 0.000088 % above
  the background and wR 1/1065 of Rwp′. The Mn₃Ga demo shows wR 3.88 %,
  Rwp′ 18.51 %, GoF 2.96 on both its pages and no note. Export ▾ → Report on
  the offset pattern (the download intercepted) gives Rwp′ = 72.14 % in the
  Result paragraph, the explanation, the caveat and the typeset symbol.

## What changes for users

The powder headers show three figures instead of two. On data whose
background or offset carries wR's denominator, a line says why wR is low and
which figures to read. The report and the Copilot quote Rwp′ beside wR.

## What it means for the validation

The Agent's `get_state` has one more key on every powder page with a
background curve (`rwpBackgroundSubtracted`), and one more
(`wRBelowBackground`) on such data, on `assess_refinement` too. wR, the GoF
and the verdicts are computed as before, so no pinned number should move;
the eval checks (`agent/evals/evalsChecks.test.ts`) passed when last run on
this change before the merge, and the model-text snapshots
(`agent/modelText.test.ts`) pass unchanged after it.

## Not done

- The plot-data export (`materia-plot-data` version 1, #232) gives wR, R_exp
  and the GoF without Rwp′; adding it is a change of the format's version.
- The MCP server's tools (`refine_powder`, `evaluate_pattern`,
  `assess_refinement`) quote the engine's wR without Rwp′; they take no
  background curve from a page.
- The user's NOMAD file itself was not loaded; the evidence is the synthetic
  pattern on the same offset.

## Checks

On the merged tree (main at 7c6cbf3): `npm run typecheck`, `npm run lint`
and `npm run build` pass. The affected test files and main's changed ones,
67 files: 704 passed, 2 skipped, 0 failed (`npx vitest run` on the agent's
report, contract, reference, executor and offset tests, `src/core/export`,
`src/core/diagnostics`, the page's agreement, snapshot and judgment tests,
`bankFollow`, `defaultInstruments`, and the plot tests #232 and #233 added).
Not run here: the whole suite. Its last run, before the Copilot and report
part and on a machine at load average 59 to 234 on 8 cores, had 4237 passed
and 25 failed, every one a timeout; the 15 files re-run on their own then
passed, the last test alone in 16 s. CI's four shards run the whole suite.
