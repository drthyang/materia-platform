# The two-phase ξ interval: the crossing found on the profile

The ξ benchmark ([2026-12-11](./2026-12-11-xi-benchmark.md)) found that the
two-phase fit's 1σ interval comes out up to 3× too narrow on clean data. This
change fixes how the interval's ends are found. It is the user's call whether
it stands in for Q5 of the ξ review (an effective count or a block bootstrap);
it does not build Q5.

## What changed, and why

`profileFit` (core/workflow/pdfTwoPhaseXi.ts) searches the length on a
480-node log grid, from a grid step to a hundred times the range, then refines
the best length by golden section. It read each interval end, where Δχ²
crosses 1 or 3.84, off the same grid. It walked out from the best node to the
first node outside, and drew a straight line in Δχ² between that node and the
last node inside.

Two things went wrong, both worst when the interval is narrower than a step:

- **The nodes are 2.3 % apart in length.** On clean data the true 1σ
  half-width can be well under that: 0.8 % of ξ at ξ = 20 Å, SNR 30 on the
  benchmark. A straight line between nodes then meets Δχ² = 1 far inside the
  true crossing. Δχ² rises as the square of the distance from the best length,
  so the chord to a node 2–3 half-widths out reaches 1 early.
- **The best node itself counted as inside** even when the refined best
  length lay between nodes and the node was already past the crossing.

Now the grid only brackets each crossing:

1. It walks out from the refined best length to the first node outside.
2. It bisects the profile itself, χ² of the two-column least squares at each
   length, between that node and the last point inside (a node, or the best
   length).

The search, ξ, d, a, c, the gate, the Δχ² of the alternatives and the boxes are
unchanged. Bisection to 10⁻¹² in ln L costs about 50 more evaluations of the
profile per end, a few milliseconds.

## Evidence

**The test.** "The Δχ² interval" in `pdfTwoPhaseXi.test.ts` works out the
interval independently: the two-column least squares at each length, scaled as
the module scales it, the crossing found by bisection. It checks the module
against it to 10⁻³ of the width, for:

- exp at ξ = 10 Å with noise rms 0.02 and 0.002;
- exp at ξ = 20 Å with noise rms 0.0005;
- the sphere at d = 30 Å with noise rms 0.002.

Before the change all four failed: the 1σ ends were off by 4 % of the width
even at rms 0.02, and by over 100 % at 0.0005.

**The benchmark, before and after.** The same 546 files and the same
refinements; only the two-phase intervals moved.

Each cell gives before → after where they differ.

**Shared rows** (273 files; largest change: refined value 0.0e+00, ξ or d 0.0e+00 Å, interval bound 5.3e-04 × ξ true)

| ξ true | noise | two-phase ξ / ξ true | 1σ covers | 95 % covers | misfit ξ / ξ true | ξ ± esd covers | true curves: 1σ covers | 95 % covers |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 5 Å | noise-free | 0.60 | n/a | n/a | 0.78 | n/a | n/a | n/a |
| 5 Å | SNR 30 | 0.61 | 0 % | 0 % | 0.77 | 97 % | 57 % → 63 % | 93 % → 97 % |
| 5 Å | SNR 10 | 0.61 | 0 % | 0 % | 0.73 | 70 % | 73 % | 97 % |
| 5 Å | SNR 3 | 0.61 | 3 % | 40 % | 0.80 | 70 % | 73 % | 100 % |
| 10 Å | noise-free | 0.48 | n/a | n/a | 0.57 | n/a | n/a | n/a |
| 10 Å | SNR 30 | 0.48 | 0 % | 0 % | 0.57 | 3 % | 57 % → 60 % | 90 % → 93 % |
| 10 Å | SNR 10 | 0.48 | 0 % | 0 % | 0.58 | 30 % | 60 % → 63 % | 90 % |
| 10 Å | SNR 3 | 0.46 | 0 % | 0 % | 0.53 | 43 % | 73 % | 100 % |
| 20 Å | noise-free | 0.32 | n/a | n/a | 0.36 | n/a | n/a | n/a |
| 20 Å | SNR 30 | 0.33 | 0 % | 0 % | 0.35 | 0 % | 33 % → 67 % | 93 % |
| 20 Å | SNR 10 | 0.32 | 0 % | 0 % | 0.35 | 0 % | 77 % → 80 % | 93 % |
| 20 Å | SNR 3 | 0.28 | 0 % | 0 % | 0.32 | 20 % | 70 % | 93 % |

**Parent average** (273 files; largest change: refined value 0.0e+00, ξ or d 0.0e+00 Å, interval bound 5.7e-04 × ξ true)

| ξ true | noise | two-phase ξ / ξ true | 1σ covers | 95 % covers | misfit ξ / ξ true | ξ ± esd covers | true curves: 1σ covers | 95 % covers |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 5 Å | noise-free | 0.67 | n/a | n/a | 1.41 | n/a | n/a | n/a |
| 5 Å | SNR 30 | 0.68 | 0 % | 0 % | 1.40 | 27 % | 57 % → 63 % | 93 % → 97 % |
| 5 Å | SNR 10 | 0.68 | 0 % | 0 % | 1.24 | 70 % | 73 % | 97 % |
| 5 Å | SNR 3 | 0.68 | 23 % | 73 % | 1.09 | 80 % | 73 % | 100 % |
| 10 Å | noise-free | 0.59 | n/a | n/a | 0.79 | n/a | n/a | n/a |
| 10 Å | SNR 30 | 0.58 | 0 % | 0 % | 0.80 | 53 % | 57 % → 60 % | 90 % → 93 % |
| 10 Å | SNR 10 | 0.58 | 0 % | 0 % | 0.78 | 43 % | 60 % → 63 % | 90 % |
| 10 Å | SNR 3 | 0.53 | 0 % | 0 % | 0.73 | 57 % | 73 % | 100 % |
| 20 Å | noise-free | 0.64 | n/a | n/a | 0.60 | n/a | n/a | n/a |
| 20 Å | SNR 30 | 0.64 | 0 % | 0 % | 0.59 | 0 % | 33 % → 67 % | 93 % |
| 20 Å | SNR 10 | 0.61 | 0 % | 0 % | 0.59 | 0 % | 77 % → 80 % | 93 % |
| 20 Å | SNR 3 | 0.45 | 0 % | 3 % | 0.48 | 17 % | 70 % | 93 % |

With the true curves, the module's intervals now agree with the exact-profile ones of the benchmark report to 3 × 10⁻⁷ of the 1σ width, on all 546 rows.

- **Main's two-phase intervals barely move, and still almost never hold ξ.**
  On main's refined models the residual carries the average model's own
  misfit, so the intervals are wide enough to span many grid steps. Their
  ends moved by at most 6 × 10⁻⁴ of ξ. The bias (0.3–0.6 × ξ) is many widths
  away. That is Q3's to fix.
- **With the true curves, the module's intervals now cover as they should.**
  They hold ξ true 69 % and 95 % of the time, pooled over the noisy
  draws, against a nominal 68 % and 95 %. Before the fix they held it 64 % and
  94 % of the time, and 33 % at ξ = 20 Å, SNR 30. These match the exact-profile
  intervals the benchmark report computed (69 % and 95 %).

## What changes for users

- **The two-phase interval is wider on clean data.** It is unchanged where
  the 1σ interval already spanned several grid steps, as at SNR 3 on the
  benchmark. ξ and d do not move.
- **The interval's caption** under the reading, also the Agent's `interval`,
  changes its second sentence. It was: "It carries the noise and the misfit
  within this model only; on synthetic G(r) it covered the true ξ about half
  the time, so read it as roughly 1.5× too narrow. The choice of local box and
  form, and Q_damp, usually move ξ more." It is now: "It treats the residual,
  misfit included, as noise; it does not carry the models' bias. On G(r) of
  known ξ it held the truth as often as it should when both
  models were right, but an average model refined without the local term
  pulled ξ well outside it. The local box, the form and Q_damp move ξ too."
- **MCP's `fit_two_phase_correlation_length` description** changes its last
  sentence. It was: "The interval carries the noise and the misfit within this
  model only — on synthetic G(r) it covered the true ξ about half the time;
  the choice of local box and form usually moves ξ more." It is now: "The
  interval treats the residual, misfit included, as noise; it does not carry
  the models' bias. On G(r) of known ξ it held the truth as
  often as it should when both models were right, but an average model
  refined without the local term pulled ξ well outside it; the choice of local
  box and form moves ξ too." `docs/AGENT_TOOLS.md` is regenerated from it.
- **The knowledge note** (`total_scattering_pdf_conventions_knowledge.md`, the
  two-phase paragraph) says the same in place of "covered the truth about half
  the time on synthetic G(r), so read it as ~1.5× too narrow".

## What it means for the validation

- **Arm A.** No pinned ξ moved.
- **The data-gated CoFeSn check** in `pdfTwoPhaseXi.test.ts`
  (`MATERIA_XI_TWO_PHASE_CURVES`, the owner's data, skipped without it) pins
  the 100 K intervals to ±0.05 Å: 9.05–11.2 Å (1σ) and 8.1–12.4 Å (95 %), from
  the grid. The independent Python implementation gave 9.1–11.1 and 8.1–12.4.
  The fixed module may move these by a few hundredths of an Å. It could not
  be run here: the data are the owner's and stay local. **The user should run
  it.** If a pin moves, update it to the new value (with the Python numbers
  beside it), never loosen the tolerance.
- **Arms B and C.** The in-app Agent's model-text snapshots
  (`src/agent/__snapshots__/model-text.arm-*.md`) did not move: neither
  sentence is in them. The caption reaches the Agent as tool output; the MCP
  description reaches MCP clients. Both changed strings are quoted above.
- **The ξ benchmark's test** (`xiBenchmark.test.ts`) pins ξ, not intervals,
  and does not move.

## Not done

- **Q5** (an effective count or a block bootstrap) is not built. With both
  models right, the Nyquist count already gives nominal coverage for noise
  correlated over π/Qmax. Whether to revisit it after Q3 is the user's call.
- **Q3**, the joint refinement that the bias calls for, is its own pull
  request.

## Checks

`npm run build`, `npm run lint` and `npm test` pass at the change's head. The
benchmark was re-run with `scripts/xi-benchmark/run.mjs`, and the tables come
from `scripts/xi-benchmark/compare_runs.py`, new here.
