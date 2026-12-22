# The two-phase ξ refined jointly with the average model (Q3-1: core and MCP)

This is Q3 of the ξ review, built as the user chose on 2026-12-11 (option B):
the average model and a separate local structure, refined jointly with ξ and
a, with today's same-rows local model as the fallback.

This pull request is the core and MCP part only. The page and UI (Q3-2) and
the in-app Agent (Q3-3) follow after the user reviews this one. **It changes ξ
results**: it adds a new reading. Today's two-step reading is unchanged and
stays the quick estimate.

## What changed, and why

The ξ benchmark ([2026-12-11](./2026-12-11-xi-benchmark.md)) found that the
two-phase fit reads ξ short, at 0.3–0.6 × the truth. With both true curves
the formula recovers ξ to 0.1 %, so the shortfall comes from the models. The
average model is refined over the whole window without the local term, so it
takes up part of the local structure. A prototype then showed two things:

- **Refining the average jointly helps only partly with the same rows for both
  models**, reaching about 0.7 × ξ. One set of rows cannot describe both the
  average and the local structure.
- **It recovers ξ when the average model is a structure of its own.** On the
  benchmark, a split-site Pm-3m average beside a P4mm local structure recovers
  ξ to within 6 %, and exactly with the true local curve.

**`src/core/workflow/pdfTwoPhaseJoint.ts`** (new) fits

    G(r) = G_avg(r; p) + a·γ(r; L)·(G_loc(r) − G_avg(r; p))

- p is the average model's free rows, refined together with the length L and
  a through MATERIA's least-squares engine. The average's scale stands for c.
- G_loc comes from a separate local structure, or from the average's own rows
  with one box's values (the fallback). Its scale, Q_damp, Q_broad, δ and
  spdiameter follow the average's at every evaluation.
- **The local structure's structural rows are refined too** (`localRows:
  "free"`, the default by the user's decision S2) **or held** at their box
  fit (`"hold"`).
- **The Jacobian is analytic, and since 42d1b1b3 the fit uses it.** The
  average's columns are scaled by (1 − aγ), with aγ·∂G_loc added for a shared
  row. A free local row has aγ·∂G_loc, a has γ·(G_loc − G_avg), and L has
  a·∂γ/∂L·(G_loc − G_avg). A column the PDF problems cannot give falls back
  to finite differences.
  - **Correction (second review, F1).** Until 42d1b1b3 the fit never asked
    the engine for these columns, so it ran on central differences
    throughout. This report said "the Jacobian is analytic" of code the fit
    did not run. **Every table and timing below was made on central
    differences**, and is marked so where it matters.
  - **F2, fixed with it.** With an average restraint and the local rows free,
    a local row's column was one entry short per restraint. The engine read
    NaN there and never moved the row. The columns are now as long as the
    observations.
- **The length's esd** is the engine's (the curvature times the reduced χ²),
  scaled by √(N/N_ind) for the points' correlation. The intervals are ±esd and
  ±1.96 esd. This is the quoted interval (the user's decision S1).
- **G_loc's baseline density**: the local structure's own (`rho0: "local"`,
  as two-step does today, and the default accepted by the user) or the
  average's (`"average"`).

**`localStructureParameters`** gives a separate local structure's rows as
G_loc takes them: its structural rows at given values, its shared rows the
average's.

**MCP `fit_two_phase_correlation_length`** gains five optional inputs:
- `localStructure: { structure, parameters, bindings }`: G_loc from a separate
  structure, refined by the client with `refine_pdf` over `local.window`.
  `local.values` becomes optional with it.
- `joint: boolean`: runs the joint fit for both forms, starting from the call's
  two-step fit.
- `localRows` and `rho0`, as above.
- `local.free`: with the same-rows fallback and `localRows: "free"`, the ids
  of the rows the box refined. Only these are freed. `local.values` cannot say
  which they are (the boxcar's `evolution` names every row, the held ones
  too), so without `local.free` no local row is freed and a warning says so.
  With a `localStructure`, its rows' own `fixed` flags say which refine.
- The joint fit run through this tool applies no restraints. The tool takes
  none, so the average fit's are not carried into it (the core applies the
  average's when it is given them). The description says so.

The output gains `joint: { exp, sphere }`, each with the length, esd,
intervals, a, the scale, Rw, the status, the average's joint values and
warnings. Without the new inputs the tool returns what it did before, plus
`joint: null`.

**The benchmark** (`src/testSupport/xiBenchmark.ts`, `scripts/xi-benchmark/run.ts`)
gains:
- a third workflow, "separate": the page's model is the split-site Pm-3m
  average, and a P4mm local structure is refined by `refine_pdf` over the
  lowest box;
- `--joint hold,free`: the joint fit, exp form, beside the readings;
- `scripts/xi-benchmark/joint_table.py`, which gives the tables below.

## Evidence

- **The Jacobian against finite differences** (`pdfTwoPhaseJoint.test.ts`).
  - The test asks every analytic column to match central differences of the
    joint model to 10⁻⁴ relative, at its own point (δ1 and δ2 held there).
  - **Measured by the second review** against Richardson-extrapolated
    differences at a generic point (δ1, δ2, Q_broad, spdiameter and an
    occupancy free): the length, a, Q_damp, spdiameter and occupancy columns
    agree to 10⁻¹¹ or better; the B_iso, δ1, δ2, Q_broad and position columns
    differ by 5 × 10⁻⁶ to 7 × 10⁻⁴; the sphere's length by 2 × 10⁻⁵ (the
    differences' own error at r = d).
  - Those larger differences are the PDF problem's own columns', which show
    the same against differences outside the joint fit. An earlier version of
    this line said "better than 1 × 10⁻⁸" for every column, which was
    overstated (F3).
  - Covered: both forms, local rows held and free, a shared row (Q_broad)
    free, and G_loc on the average's density.
- **The analytic fit against the finite-difference fit, with a restraint.**
  - A G(r) made with ξ = 6 Å (a = 0.8, white noise σ = 0.02, 1.5–20 Å), the
    average restraint B_Ni1 = B_Fe1 (σ 0.05), three local rows free.
  - Central differences read 6.02 Å. With the analytic option alone (before
    the columns were padded) the fit read 6.83 Å, the local rows left at
    their starts. It now reads 6.02 Å, with ξ, a and the local rows within
    10⁻⁴ of the finite-difference fit.
- **The pinned readings moved in the fourth and fifth decimal**, more than
  the seventh digit expected. No pin or tolerance is changed (the tests ask
  for 7.21 and 9.42 Å to one decimal).

  | fit (ξ = 10 Å, noise-free, local rows held) | central differences | analytic | move | esd |
  | --- | --- | --- | --- | --- |
  | same rows | 7.211225 Å | 7.211544 Å | +3.2 × 10⁻⁴ Å | 0.467 Å |
  | separate structures | 9.421409 Å | 9.421357 Å | −5.2 × 10⁻⁵ Å | 0.194 Å |
  | separate, local rows free | 10.003342 Å | 10.003338 Å | −3.9 × 10⁻⁶ Å | 0.023 Å |
  | same rows, local rows free | 8.854654 Å | 8.854414 Å | −2.4 × 10⁻⁴ Å | 0.577 Å |

  These were measured before #260 (THY-130, the G(r) termination fix),
  which changes the calculated G(r) and so moves every reading a little.
  After it, at this pull request's head, the held readings are 7.2172 Å
  (same rows, esd 0.465 Å) and 9.4350 Å (separate structures, esd 0.194 Å).
  The comparison of the two Jacobians above was not run again.

  - Iteration counts are the same (4, 4, 8, 6), and every move is under
    0.001 esd.
  - **The cause is where the fit stops, not a different minimum.** At the
    default tolerance each fit stops a little short of its minimum, and the
    two Jacobians stop at slightly different points. Run to a tolerance of
    10⁻¹⁴, the separate fit ends at 9.421175 Å on central differences and
    9.421165 Å on the analytic columns (10⁻⁵ Å apart), 2 × 10⁻⁴ Å from where
    the default stops.
  - The same-rows fit lies in a flat valley: run on, it creeps from 7.2112 to
    7.2217 Å (central differences, stalled after 247 iterations) and 7.2210 Å
    (analytic, still moving at 300). The default stops 0.01 Å, 0.02 esd,
    short of that.
- **The density hook.** With the local cell 1 % longer in a, G_loc on the
  average's density differs from G_loc on its own by exactly
  −s·E(r)·4πr·(ρ_avg − ρ_loc), to 10⁻¹⁰.
- **The known answer** (`xiBenchmark.test.ts`, the committed noise-free
  ξ = 10 Å file):
  - same rows: 4.82 Å two-step → 7.22 Å joint;
  - separate structures, local rows held: 6.17 → 9.43 Å, within 6 % of 10 Å.
  - Its 95 % interval (9.05–9.82 Å) does not reach 10 Å: noise-free, the esd
    carries no model error.
  - Measured at this pull request's head, after #260 (THY-130). The other
    readings of the same file: misfit decay 5.63 Å; with the parent average,
    two-step 5.82 Å and misfit 7.93 Å; the true average beside the refined
    local model, 9.80 Å. Before #260 these were 4.84, 7.21, 6.17, 9.42,
    5.67, 5.85, 7.94 and 9.79 Å.

**The benchmark, "separate" workflow.**
- The page's model is the split-site Pm-3m average; the local structure is
  P4mm, refined over 1.5–6.5 Å.
- Draws 00–09 of each noise level, plus the noise-free files: 93 files.
- Two-step is today's reading with that local structure; joint is the new
  fit, with the local rows held or freed.
- ξ read / ξ true, median (16–84 %), and how often each interval holds ξ true.
  The 93 rows, and the profile subset's 6, are in
  `~/.local/share/materia-review/2026-12-11/xi-benchmark/joint-runs/`;
  `scripts/xi-benchmark/joint_table.py` on them gives these tables:

**separate** (93 files)

| ξ true | noise | two-phase, two-step | 1σ / 95 % hold | joint, local rows hold | ±esd / ±1.96 esd hold | joint, local rows free | ±esd / ±1.96 esd hold |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 5 Å | noise-free | 0.83 | n/a | 1.05 | n/a | 1.00 | n/a |
| 5 Å | SNR 30 | 0.83 (0.82–0.84) | 0 % / 0 % | 1.05 (1.05–1.07) | 10 % / 100 % | 1.02 (1.00–1.03) | 50 % / 90 % |
| 5 Å | SNR 10 | 0.85 (0.83–0.89) | 0 % / 20 % | 1.08 (1.02–1.13) | 30 % / 90 % | 1.05 (1.02–1.07) | 70 % / 90 % |
| 5 Å | SNR 3 | 0.85 (0.64–0.94) | 50 % / 70 % | 1.01 (0.75–1.13) | 70 % / 80 % | 0.94 (0.74–1.07) | 70 % / 90 % |
| 10 Å | noise-free | 0.62 | n/a | 0.94 | n/a | 1.00 | n/a |
| 10 Å | SNR 30 | 0.62 (0.61–0.62) | 0 % / 0 % | 0.95 (0.93–0.97) | 10 % / 40 % | 1.01 (0.99–1.02) | 60 % / 90 % |
| 10 Å | SNR 10 | 0.62 (0.60–0.64) | 0 % / 0 % | 0.91 (0.89–0.97) | 30 % / 50 % | 0.99 (0.96–1.02) | 70 % / 90 % |
| 10 Å | SNR 3 | 0.58 (0.54–0.61) | 0 % / 0 % | 0.86 (0.74–0.96) | 50 % / 60 % | 0.98 (0.86–1.08) | 80 % / 100 % |
| 20 Å | noise-free | 0.52 | n/a | 0.95 | n/a | 1.00 | n/a |
| 20 Å | SNR 30 | 0.52 (0.51–0.52) | 0 % / 0 % | 0.96 (0.92–0.96) | 0 % / 20 % | 1.00 (0.99–1.02) | 70 % / 100 % |
| 20 Å | SNR 10 | 0.51 (0.46–0.53) | 0 % / 0 % | 0.91 (0.86–1.01) | 30 % / 40 % | 1.01 (0.97–1.06) | 50 % / 90 % |
| 20 Å | SNR 3 | 0.46 (0.40–0.51) | 0 % / 0 % | 0.62 (0.54–0.82) | 0 % / 20 % | 0.89 (0.80–0.96) | 50 % / 80 % |
| all | pooled, noisy | | 6 % / 10 % |  | 26 % / 56 % |  | 63 % / 91 % |

- **Two-step reads short with any local model:** 0.46–0.85 × ξ, its
  intervals holding the truth 6 % and 10 % of the time.
- **Joint, local rows held:** 0.62–1.08 × ξ, short where the local box fit
  left part of the distortion out. Its intervals hold the truth 26 % and 56 %
  of the time: the remaining bias is larger than the noise.
- **Joint, local rows freed: 0.89–1.05 × ξ at every ξ and noise level** (the
  lowest, 0.89 (0.80–0.96), at 20 Å and SNR 3), with
  ±esd and ±1.96 esd holding the truth 63 % and 91 % of the time (nominal 68 %
  and 95 %).
  - The local fraction comes out at a median of 1.001, the domain picture's
    value, against 1.60 with the rows held.
  - All 93 fits converged in both modes.
  - It takes a median of 91 s against 56 s, on central differences (see
    Speed, below, for the analytic timings).

**S1: the covariance esd against the profile likelihood.**
- A subset, with local rows held: ξ = 10 Å, the noise-free file and SNR 10
  draws 00–04.
- The profile refits the average's rows and a at fixed ξ, stepped out from the
  best ξ by half an esd at a time, until Δχ² on N_ind passes 3.84. Δχ² is
  counted as the two-step interval counts it. It is benchmark code
  (`jointProfile`, src/testSupport/xiBenchmark.ts), not in the product.

| file | joint ξ (Å) | ±esd 1σ | profile 1σ | ±1.96 esd | profile 95 % | holds 10 Å: esd 1σ / 95 % | profile 1σ / 95 % |
| --- | --- | --- | --- | --- | --- | --- | --- |
| xi10_clean | 9.42 | 9.23–9.62 | 9.23–9.61 | 9.04–9.80 | 9.06–9.80 | no / no | no / no |
| xi10_snr10_00 | 9.33 | 8.90–9.76 | 8.92–9.76 | 8.48–10.17 | 8.55–10.20 | no / yes | no / yes |
| xi10_snr10_01 | 8.08 | 7.68–8.47 | 7.71–8.47 | 7.31–8.85 | 7.37–8.87 | no / no | no / no |
| xi10_snr10_02 | 9.61 | 9.17–10.05 | 9.18–10.06 | 8.74–10.48 | 8.80–10.51 | yes / yes | yes / yes |
| xi10_snr10_03 | 9.85 | 9.41–10.29 | 9.43–10.29 | 8.99–10.72 | 9.05–10.74 | yes / yes | yes / yes |
| xi10_snr10_04 | 8.87 | 8.45–9.29 | 8.49–9.27 | 8.05–9.68 | 8.15–9.67 | no / no | no / no |

The table was measured before #260 (THY-130). At this pull request's head,
after it, xi10_clean reads 9.435 Å, with ±esd 9.241–9.629 Å and ±1.96 esd
9.055–9.815 Å; it still does not reach 10 Å. The profile columns and the
noisy files were not run again.

Each profile took 249–301 s (about 9 refits at fixed ξ, on central
differences, which `jointProfile` still uses); the esd comes with the fit.

On these data the profile is close to quadratic. Its 1σ ends match ±esd to
within 0.04 Å. Its 95 % ends match ±1.96 esd less closely: the upper ends to
within 0.03 Å, the lower ends by up to 0.10 Å (8.05 against 8.15 Å on
xi10_snr10_04). Both give the same verdict on every file.

That agreement is not a calibration. Both scale Δχ² the same way, by the best
fit's residual variance and N_ind/N, so they can agree and still be too narrow
or too wide together. It shows only that a quadratic esd is enough here, so
the profile's cost buys nothing. Whether either interval is right is what the
coverage in the tables measures: 63 % / 91 % with the local rows freed. Where
coverage falls short, it is set by the joint fit's remaining bias, not by how
the interval is drawn.

## The user's decisions (2026-12-12)

- **S1: the quoted interval stays the scaled esd.** It is the curvature esd ×
  √(N/N_ind), quoted as ±esd and ±1.96 esd.
  - An optional profile "check interval" beside it is a planned follow-up. It
    is not built here: `jointProfile` is benchmark code, not in the product.
- **S2: the local structure's rows refine by default; hold is the option.**
  `localRows` defaults to "free" in the core and in the MCP tool.
  - **What moves.** A joint fit called without `localRows` now refines the
    local rows that are not fixed. On the benchmark that reads 0.89–1.05 × ξ
    where hold reads 0.62–1.08 ×.
  - With a `localStructure`, those are its rows that are not `fixed`.
  - In the same-rows fallback they are the rows `local.free` names. With none
    named nothing is freed, and the warning that says so now also comes on
    the default.
  - The pinned benchmark fits name their mode and do not move: 7.22 and
    9.43 Å (7.217 and 9.435 Å after #260) are the hold readings.
  - Three `determined` tests ran on the old default. They now name
    `localRows: "hold"`, with the same assertions: with the same rows free in
    both models and a start at a = 0, the fit ends on a = 0 or undetermined.
  - **Not re-measured:** the same-rows fallback with rows freed across the
    noise levels. The prototype read 1.97 × ξ at 20 Å there. On the
    noise-free 10 Å file it reads 8.85 Å (before #260), against 7.22 Å held.
- **Accepted as built:**
  - the explicit `local.free` for the same-rows fallback;
  - the lowest Rw of the two starts as the choice between them;
  - the warning on a floating origin in a polar local model (reported, not
    prevented);
  - S3: G_loc's baseline on the local structure's own density (`rho0:
    "local"`), with `"average"` as the option.
- **Restraints through the MCP are a separate issue, THY-135.** The joint fit
  run through the tool applies none; the core applies the average's when it
  is given them.
- **The γ form: a caution, and Δχ² between the forms fitted. No laminate
  form.**
  - Wherever the tool reports ξ it now says: "ξ assumes a crossover form; it
    is not a domain or twin size." This is in the MCP description and in the
    result's new `forms.note`.
  - The result's new `forms` gives Δχ² between the two forms already fitted,
    sphere − exp: `twoStep` for the two-step fits and `joint` for the joint
    fits. It is counted as `support` is: on the better fit's residual
    variance, cut by N_ind/N. Positive means exp(−r/ξ) fits better, negative
    the spherical regions.
  - **Checked** on a G(r) made with γ = exp(−r/6 Å) (white noise σ = 0.02,
    1.5–20 Å, local rows free): the joint fits give ξ = 6.00 Å (Rw 0.41 %)
    and d = 16.2 Å (Rw 0.48 %), Δχ² = +54.7 on 147 independent points.
  - **Not measured:** how reliably Δχ² tells exp from sphere across the
    benchmark's noise levels. The γ-form study measured exp against the
    laminate form, which is not built.

## Measured for the user's questions

- **S1. The joint interval.**
  - Today it is the curvature esd × √(N/N_ind), quoted as ±1σ and ±1.96σ.
  - **Measured:** its 1σ ends match a profile likelihood's to within 0.04 Å
    on the subset, and its 95 % lower ends to within 0.10 Å, at none of the profile's cost (about 9 refits, 250–300 s per
    fit). The two share one normalization, so the match shows only that the
    profile is quadratic. The evidence for the interval is its coverage:
    63 % and 91 % with the local rows freed (nominal 68 % and 95 %).
  - The literature follow-up recommends the profile, with the esd as a check
    only.
  - **Recommendation from the data:** keep the esd interval, and keep the
    profile as a benchmark check.
  - **Decided:** the esd interval (above).
- **S2. The local structure's rows in the joint fit.**
  - **Measured:** freed recovers ξ to 0.89–1.05 × at every level, with
    near-nominal coverage (63 % / 91 %) and a median a of 1.00. Held reads
    0.62–1.08 × with 26 % and 56 % coverage.
  - The literature follow-up leans to hold, because a and the local amplitude
    correlate. Here freeing converged in all 93 fits, and a came out at the
    domain picture's value.
  - **Recommendation from the data:** free, as the default.
  - **Decided:** free (above).
- **S3. G_loc's baseline density.** The hook is built. **Decided:** the
  local structure's own density stays the default.

## Still open

- **The "a above 1.5" warning.** On the 93 stored rows it fires on 64 fits
  with the local rows held and on 1 with them freed. Whether 1.5 is the right
  line is not decided.

## What changes for users

- The page, the report and the in-app Agent are unchanged.
- MCP's `fit_two_phase_correlation_length` takes the new optional inputs and
  returns `joint` and `forms`.
- `docs/AGENT_TOOLS.md` is regenerated from its description. The in-app
  Agent's model-text snapshots do not move.

## What it means for the validation

- **Arm A.** No pinned result moved: the two-step readings are the same, bit
  for bit.
- **The benchmark.** The new test pins the joint readings beside the truth.

## Not done

- **Q3-2**: the page and UI, the worker request and the project file.
- **Q3-3**: the in-app Agent.
- **Speed.** On central differences (the 93 files), a joint fit with the
  split-site average took a median of 56 s, and 91 s with the local rows free.
  On the analytic columns the noise-free ξ = 10 Å file takes 21 s for 48 s,
  and 55 s for 99 s with the local rows free (one file, one start; the 93
  files were not rerun). The MCP tool runs two starts per form. It runs
  serially, since the average's
  six partly occupied Fe sites hold about 12× the pairs and its geometry
  changes every iteration. Q3-2 has to run it on the evaluator pool to be
  usable on the page.
- **The profile "check interval" in the product (S1's follow-up).**
- **Restraints through the MCP tool (THY-135).**
- **The joint fit on the twin laminate** (#251) and **the same-rows joint
  fit across the noise levels**. The known-answer test pins its noise-free
  value, 7.22 Å for 10 Å; the prototype gave about 0.7 × ξ at SNR 10.

## Checks

`npm run build`, `npm run lint` and `npm test` pass at the change's head.
