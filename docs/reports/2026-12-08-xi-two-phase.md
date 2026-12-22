# The correlation length by a two-phase crossover fit

The user's request of 2026-12-08 ("add the two-phase ξ fit to MATERIA"),
after a study of how to normalize the misfit for a correlation length. The
user's own conclusion was "my method was not correct, I want a more robust
one". The study, its scripts and its numbers are in the session notes (`xPDF_two_phase_xi_method.md`, `xi-normalization-study.md`); its findings are summarized here.

## Why the misfit's decay is not enough

The method shipped first ([2026-12-08 · The correlation length](./2026-12-08-correlation-length.md))
fits a·exp(−r_b/ξ) + bk to ∫|G_obs − G_calc| per box. The misfit fades with r
for reasons other than the local order: the Q_damp envelope, the peak
broadening, and, for a strain-like distortion, a splitting that grows with r.
Dividing by an envelope does not fix this:

- Dividing by exp(−(Q_damp·r)²/2) multiplies the noise by about 270 at 100 Å.
  On the CoFeSn 100 K data, the fit collapses: ξ lands on its 0.5 Å bound.
- Keeping the envelope in the forward model removes Q_damp but nothing else.
  For the CoFeSn Cmmm distortion the expected misfit ⟨|G_loc − G_avg|⟩ rises
  about 2× relative to the envelope between 5 and 45 Å. On synthetic G(r)
  with a known ξ, the Q_damp-only forward model returned 15, 87 and unbounded
  for a true ξ of 10, 25 and 50 Å.

The published PDF work tracks quantities from which the envelope cancels:

- a refined distortion parameter in sliding windows (Frandsen et al.,
  PRB 98, 180505 (2018); Koch et al., FeSe; Shatnawi et al.,
  PRB 93, 165138 (2016))
- two-phase models
- in mPDF, ξ as a model parameter, with exp(−r/ξ) on the model and Q_damp
  applied separately (diffpy.mpdf)

## What changed

| Item | Built as |
| --- | --- |
| The model | `core/workflow/pdfTwoPhaseXi.ts`: G(r) ≈ c·[G_avg + a·γ(r)·(G_loc − G_avg)], γ = exp(−r/ξ) or the spherical-domain overlap 1 − 3r/2d + r³/2d³. For each length the model is linear in (c, c·a): a 480-node log grid, then golden section, with no starting values. Interval where Δχ² ≤ 1 (and 3.84) on N_ind = span·Qmax/π points. Also returns the gate (the share of the average model's misfit D explains inside the local box), the Δχ² of dropping the local term and of a term that never fades, and the residual projected on D box by box. |
| The local model | `localModelParameters`: one boxcar box's refined values for the structural rows (positions or modes, cell, ADPs, occupancies). The scale, Q_damp, Q_broad, δ1, δ2, sratio, rcut and spdiameter stay the average fit's, so D is the structures' difference alone. On the page, the box is the tab's pick (`BoxcarPlan.xiLocal`), else the lowest-r box of the first pass. |
| Refusals | No crossover read (Δχ² < 4 for the local term); a < 0; local values equal to the fit's; too few points. Blocked before a refinement, before a scan, on a multi-phase or mPDF page, and with a range outside the fit window. |
| Cautions | A gate below 0.5; a crossover not finished in the range (only a lower bound is given); a never-fading term almost as good; a > 1.3 (the local box averages a fading distortion); ξ under half the local box. |
| The view | Correlation length gains a reading toggle (**Two-phase fit**, the default, or **Misfit decay**) and a **Local model** picker over the scan's boxes. The reading shows ξ and d with intervals, a, Rw against the average's, the gate and the Δχ². The caption says what the interval carries. The plot shows γ_b ± esd against both fitted a·γ(r) curves; points beyond the frame are pinned to its edge. **Export CSV** gives the projection and both fits. |
| Project file | `BoxcarPlan.xiMethod` (`"twoPhase"` \| `"misfit"`, absent means two-phase) and `xiLocal` (`{ direction, window }`), both validated. A rebuild drops `xiLocal` with the run. |
| Report | A "Correlation length of the local structure" section (HTML and Markdown) when the tab reads two-phase. The misfit's section appears only when the tab reads the misfit. |
| Agent | `correlation_length` reads two-phase by default (`kind: "misfit"` gives the old reading) through a new port method, `twoPhaseXi`. The description was rewritten to the same length: the PDF base stage is at 0.3495 of the 0.35 budget. |
| MCP | `fit_two_phase_correlation_length`: the average's `parameters` plus one box's `local.values` and `window`. It computes both G(r)s itself and refuses unknown ids. |
| Misfit decay | Unchanged, except that the signal warning's advice now points to the two-phase fit. |
| Docs | Changelog; user guide (two-phase steps); `pdf-workflow` skill; knowledge note §6; `AGENT_TOOLS.md` regenerated. |

## Evidence

- **Cross-check against an independent implementation.** A numpy
  PDFfit2-like calculator reproduces PDFfit2's stored G_calc of the 100 K fit
  to R = 0.0018. With its G_avg (P6/mmm refit over 2.4–100 Å) and G_loc (Cmmm
  refit at 2.4–10 Å on the same data), the TypeScript module gives:

  | | TypeScript | Python |
  | --- | --- | --- |
  | ξ | 10.08 Å, 1σ 9.04–11.21, 95 % 8.09–12.42 | 10.0 Å, 1σ 9.1–11.1, 95 % 8.1–12.4 |
  | d | 39.1 Å | 39.2 Å |
  | gate | 0.28 | 0.28 |
  | Δχ² (no local term / never fades) | 144.7 / 127.3 | 144.7 / 127.3 |
  | γ_b in the first box | 1.028 ± 0.124 | 1.028 ± 0.124 |

  The test runs when `MATERIA_XI_TWO_PHASE_CURVES` points to the curves, which
  are the owner's data and not in the repository.
- **`pdfTwoPhaseXi.test.ts`** (synthetic, seeded band-limited noise):
  - ξ = 8 and 20 Å are recovered within 5 % with a ≈ 1 and c = 1.02, inside
    the 95 % interval.
  - A d = 30 Å sphere is recovered within 5 %, and the sphere form fits it
    better than the exponential.
  - The box projection follows γ(r_b).
  - A never-fading term gives a lower bound and its warning.
  - Each refusal is covered.
  - A misfit the local model does not describe gives a low gate and its
    warning.
  - The interval narrows with Qmax, and without one the caption says it is
    too narrow.
- **`agent/twoPhaseXi.test.ts`**, on the GaTa₄Se₈ demo with data built to
  hold exp(−r/6)·(G_loc − G_avg):
  - The page recovers ξ = 6 Å within 3 % from the lowest-r box, ignoring that
    box's own ×1.3 scale.
  - Another box gives its own reading.
  - The report and the project file carry the result; bad values are refused.
  - The Agent answers two-phase by default and opens the view.
  - MCP gives the page's numbers.
- **`app/ui/twoPhaseXiView.dom.test.ts`**:
  - The view shows the toggle, the picker, ξ and d with intervals, the gate,
    the caption and the plot.
  - A pick and a switch of reading reach the plan.
  - Before a scan, the view says to run one.
- **The study's known-ξ test at the CoFeSn noise level** (Python, 20 draws
  each): the two-phase fit gives 4.8, 10.2, 24.6 and 48.7 Å for true 5, 10,
  25 and 50 Å, and is unbounded for ∞. The misfit's decay gives 3.0, 8.8, 47,
  53 and 66 Å. The 1σ interval covered the truth in 10–13 of 20 draws, about
  half the time, and the caption says so.

## The CoFeSn 100 K result

The local Cmmm model was refit on the data of JACS Fig. S1. Its fit range was
2.4–10 Å, with the instrument terms the published fit used (Q_damp 0.0334,
Q_broad 0.027; refined freely the data give 0.0332 and 0.0282).

| Fit | ξ (exponential) | d (sphere) |
| --- | --- | --- |
| Two-step | 10.0 Å | 39 Å |
| Average model's parameters refined jointly | 13.7 ± 1.8 Å | 48.5 ± 3.4 Å |
| Local model refit at 2.4–15 Å | 13.9 Å | 44.5 Å |
| Q_damp 0.0389 | 10.6 Å | 40.3 Å |

The published value from the misfit's decay is 26.3 Å. The gate is 0.28: the
Cmmm model explains 28 % of the low-r misfit, so ξ describes that part. A null
test, with a hexagonal low-r refit as the template, gives a gate of 0.09, a Δχ²
of 28 against Cmmm's 145, and ξ = 4.3 Å.

## What it means for the validation

- **No pinned number moved.**
  - The misfit's decay gives the same numbers as before.
  - The published-fit test, run with `MATERIA_XI_JACS_FIT`, still reproduces
    26.27 Å.
- **The model-text snapshots moved**, in arms B and C, by exactly this: the
  `correlation_length` description and its new `kind` input. No other
  model-visible text changed.
- **Defaults changed in three places:**
  - The Correlation length view opens on the two-phase reading.
  - The Agent's `correlation_length` reads two-phase unless asked for
    `misfit`; its tests now say `kind: "misfit"` where they read the misfit.
  - A report carries the misfit's ξ only when the tab reads the misfit.

## Not done

- **No in-browser check.** `preview_start` runs the main checkout's
  `.claude/launch.json`, which serves the main checkout's code, not this
  worktree's; an edit to that file was refused earlier the same day. The view
  was checked with a happy-dom test instead.
- **Joint refinement is not offered.** Refining the average model's
  parameters with ξ moved ξ from 10 to 14 Å on CoFeSn; the app's fit holds
  G_avg at the fit on screen (two-step).
- **No atomistic validation.** Supercells with a specified correlation
  function would test the domain picture itself.
- **Neither the gate nor the interval is calibrated beyond the synthetic test.**
- **Multi-phase and mPDF pages** are refused, not supported.
