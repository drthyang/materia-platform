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
- **The local structure's structural rows are held** at their box fit
  (`localRows: "hold"`) **or refined too** (`"free"`). Which is the default is
  the user's question S2.
- **The Jacobian is analytic.** The average's columns are scaled by (1 − aγ),
  with aγ·∂G_loc added for a shared row. A free local row has aγ·∂G_loc, a has
  γ·(G_loc − G_avg), and L has a·∂γ/∂L·(G_loc − G_avg). A column the PDF
  problems cannot give falls back to finite differences.
- **The length's esd** is the engine's (the curvature times the reduced χ²),
  scaled by √(N/N_ind) for the points' correlation. The intervals are ±esd and
  ±1.96 esd. Its calibration is the user's question S1.
- **G_loc's baseline density**: the local structure's own (`rho0: "local"`,
  as two-step does today) or the average's (`"average"`). This is the hook for
  Q4, which sets the default.

**`localStructureParameters`** gives a separate local structure's rows as
G_loc takes them: its structural rows at given values, its shared rows the
average's.

**MCP `fit_two_phase_correlation_length`** gains four optional inputs:
- `localStructure: { structure, parameters, bindings }`: G_loc from a separate
  structure, refined by the client with `refine_pdf` over `local.window`.
  `local.values` becomes optional with it.
- `joint: boolean`: runs the joint fit for both forms, starting from the call's
  two-step fit.
- `localRows` and `rho0`, as above.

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
  - Every analytic column matches central differences of the joint model to
    better than 1 × 10⁻⁸ relative (the test asks for 10⁻⁴).
  - Covered: both forms, local rows held and free, a shared row (Q_broad)
    free, and G_loc on the average's density.
- **The density hook.** With the local cell 1 % longer in a, G_loc on the
  average's density differs from G_loc on its own by exactly
  −s·E(r)·4πr·(ρ_avg − ρ_loc), to 10⁻¹⁰.
- **The known answer** (`xiBenchmark.test.ts`, the committed noise-free
  ξ = 10 Å file):
  - same rows: 4.84 Å two-step → 7.21 Å joint;
  - separate structures, local rows held: 6.17 → 9.42 Å, within 6 % of 10 Å.
  - Its 95 % interval (9.05–9.79 Å) does not reach 10 Å: noise-free, the esd
    carries no model error.

JOINT_TABLES

## Questions for the user

- **S1. The joint interval.**
  - Today it is the curvature esd × √(N/N_ind), quoted as ±1σ and ±1.96σ.
  - Its coverage on the benchmark is in the tables above.
  - A profile likelihood (re-refining p at each length) is not built: about
    20× the cost.
  - Keep the esd interval, or build the profile?
- **S2. The local structure's rows in the joint fit.** Hold them at their box
  fit, or refine them too? Both are in the tables above.
- **S3. G_loc's baseline density.** The hook is built. Its default follows Q4.

## What changes for users

- The page, the report and the in-app Agent are unchanged.
- MCP's `fit_two_phase_correlation_length` takes the new optional inputs and
  returns `joint`.
- `docs/AGENT_TOOLS.md` is regenerated from its description. The in-app
  Agent's model-text snapshots do not move.

## What it means for the validation

- **Arm A.** No pinned result moved: the two-step readings are the same, bit
  for bit.
- **The benchmark.** The new test pins the joint readings beside the truth.

## Not done

- **Q3-2**: the page and UI, the worker request and the project file.
- **Q3-3**: the in-app Agent.
- **Speed.** A joint fit with the split-site average takes about 50 s, and
  about 70 s with the local rows free. It runs serially, since the average's
  six partly occupied Fe sites hold about 12× the pairs and its geometry
  changes every iteration. Q3-2 has to run it on the evaluator pool to be
  usable on the page.
- **The profile likelihood (S1)** and **Q4's default (S3)**.

## Checks

`npm run build`, `npm run lint` and `npm test` pass at the change's head.
