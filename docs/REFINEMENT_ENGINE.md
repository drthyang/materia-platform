# Refinement Engine

The engine is a data-agnostic non-linear least-squares driver. It optimizes a
vector of numbers against a residual function and knows nothing about
crystallography. The workflow injects everything crystallographic. This is what
lets single crystal, powder and PDF share one optimizer, and what keeps the
engine testable.

## The optimization problem

The engine minimizes the weighted sum of squared residuals over the free
parameters `p`:

```
χ² = Σ_i w_i · [ y_obs,i − y_calc,i(p) ]²
```

- **Single crystal:** `i` runs over reflections, and `y = I(hkl) ∝ F²`.
- **Powder:** `i` runs over profile points, and `y = y(x_i)`.
- **PDF:** `i` runs over r points, and `y = G(r_i)`.

Weights:
- With `σ_i` present, `w_i = 1/σ_i²`.
- Single crystal without σ: unit weights.
- Powder without σ: `σ_i = √y_obs,i` (Poisson), and unit weight where
  `y_obs,i ≤ 0`.
- PDF: unit weights, even when σ is given, because G(r) point errors are
  correlated ([LIMITATIONS.md](./LIMITATIONS.md#real-space-pdf-and-magnetic-pdf)).
- In a powder pattern of raw counts a zero is a count and is fitted, with the
  file's error or, without one, unit weight. Raw counts are a file whose errors
  are √y (the median of σ²/y is 1 within 1 %, or every error is √y rounded to
  one decimal or more), or a file of whole numbers without errors, with no
  negative value but a mask in blocks. In other data the size of one count
  is not known for a zero, and zeros are left out.
- Points left out get weight 0: those outside the fit range and, in powder
  data, such zeros, the most common negative value if it comes five times or more (GSAS writes −3 outside its fit
  range), and zeros judged padding: run length × the lower median of the 20
  points on each side above 20 counts, with or without a few stray counts
  between them. The judgment on padding is MATERIA's own. One selection, made
  on the whole pattern before any fit range
  (`core/refinement/pointSelection.ts`), serves the fit, the Le Bail pre-fit,
  the page, the diagnostics and MCP; the page says how many points are left out
  and why.
- **An option, off by default** (`calculatedWeights` of the powder profile): raw
  counts weighed by the calculated curve, σ² = max(y_calc, 1). A count that came out
  low by chance has too small a σ from its own count, and the fit reads low
  ([LIMITATIONS.md](./LIMITATIONS.md), Low counts). Each cycle takes the
  weights from the curve it starts from and holds them through its trial
  steps, so where the curve is above 1 count and no point is beyond the 5σ rule
  the fit settles at Σ (y_obs − y_calc)/y_calc · ∂y_calc/∂p = 0, the Poisson best
  fit. wR, GoF, χ² and the esds are at the
  weights of the final curve, on the page, in the diagnostics and in MCP alike
  (`curveSigma` in `core/refinement/pointSelection.ts`; `weightsAt` of the
  problem). Two rules are MATERIA's own: a point more than 5 × √max(y_calc, 1)
  from the curve keeps the σ of its observed count (an impurity's peak would
  otherwise pull the background up), and below about 1 count per point the
  weights are floored at 1, so the fit is close to, not exactly at, the Poisson
  best fit. Refused on data that are not raw counts at every point.
- Two such fits have two sets of weights, so their χ² and wR cannot be compared.
  A stage's guard, the best of restarts and the magnetic tests compare what the
  fit minimises (`misfitAt` of the problem, `minimised` of the result:
  `curveMisfit`), the function of the curve whose slope is −2 (y_obs − y_calc)/σ².
- Restraints enter as extra pseudo-observation rows with `w = 1/σ²`.

## The problem interface

The domain workflow builds a `RefinementProblem` and hands it to the driver
([`refinement/engine.ts`](../src/core/refinement/engine.ts); simplified here):

```ts
interface RefinementProblem {
  parameters: RefinementParameter[];      // values, bounds, fixed/free, ties
  observations: Float64Array;             // y_obs
  weights: Float64Array;                  // w_i
  weightsAt?(yCalc: Float64Array): Float64Array;  // calculatedWeights: w_i from the calculated curve
  misfitAt?(yCalc: Float64Array): number;  // … and what such a fit minimises
  calculate(values: Record<string, number>): Float64Array;  // y_calc, aligned with observations
  analyticColumns?(freeParams, freeValues): (Float64Array | null)[];  // optional ∂y_calc/∂p
}
```

The workflow's `calculate` closure applies the values to the model through
`ParameterBinding`s. Each binding maps a parameter id onto a field of a
`UnitCell`, `AtomSite` or `MagneticMoment`, so the driver never sees
crystallographic types. `refine` evaluates serially; `refineParallel` spreads
the Jacobian columns over a worker pool and follows the identical trajectory.

## Method: Levenberg–Marquardt with SVD-stabilized Hessian solves

Gauss–Newton with adaptive damping is the standard local optimizer for
crystallographic least squares. The engine follows the robustness principles of
GSAS-II's Hessian least-squares driver, without copying its code. It scales the
Hessian, solves with a truncated pseudo-inverse, and reports near-singular
directions instead of hiding them.

Each iteration solves the damped normal equations

```
(JᵀJ + λ·diag(JᵀJ)) · Δp = −Jᵀr
```

where `r_i = √w_i · (y_obs,i − y_calc,i)` and `J_ij = ∂r_i/∂p_j`.

- **Damping.** A large λ moves toward gradient descent, which is safe but slow.
  A small λ moves toward Gauss–Newton, which is fast near the minimum. λ is
  divided by 3 after an accepted step and multiplied by 3 after a rejected one.
- **Jacobian.** Linear parameters get an exact column from one extra
  evaluation: scale, magnetic scale, background, and the PDF and mPDF scales.
  Other parameters use central finite differences (FD) unless the problem
  supplies an [analytic column](#analytic-derivatives). The linear columns'
  evaluations lead each batch, whatever the order of the parameters, so each
  follows an evaluation of the point itself. The PDF problems use that: they
  keep the curve before its scale at the last point evaluated, and a point
  that differs by `pdfScale` alone is that curve times the new scale, the
  product the model forms, with no pair sum (`scaleGofR`). The evaluations are
  independent, so the Jacobian is the same in any order.
- **Scaling.** Before each solve, column j is divided by `s_j = √(JᵀJ)_jj`, so
  the scaled normal matrix has a unit diagonal. Scale factors, cell lengths,
  ADPs and background coefficients then coexist without one unit system
  dominating the linear algebra.
- **SVD truncation.** The scaled system is solved with a symmetric
  Moore–Penrose pseudo-inverse. Singular values below
  `svdTolerance × max(singular value)` are dropped (`svdTolerance` defaults to
  1e-6), so nearly null parameter combinations cannot produce huge shifts. The
  eigen-decomposition behind it is complete (Householder reduction to
  tridiagonal form, then the implicit QL algorithm, EISPACK's tred2 and tql2;
  [linalg.ts](../src/core/math/linalg.ts)), O(P³), and done once per cycle:
  the damped matrix A + λI has A's eigenvectors, so every λ tried reuses it.
- **Dead-column guard.** A parameter with no leverage at the current point, such
  as an exactly stationary pseudo-symmetric direction, has an FD column of pure
  cancellation noise, about `eps·|√w·y|/2h`. Scaling that column to a unit
  diagonal would amplify the noise into a step rejected at every λ, stalling the
  fit. Columns at this noise floor are instead zeroed out of the scaled system:
  their step is exactly 0, and they are reported in `singularParameterIds`.
  Exact columns (linear or analytic) are exempt, because a legitimately tiny
  exact column is what the preconditioner exists to fix.
- **Bounds.** A trial step is clamped into `[min, max]`, and a parameter that
  ends on a bound is reported in `atBounds`. Each shift is also capped at 5× the
  parameter's current magnitude, so one ill-conditioned step cannot throw the
  model out of its basin. A parameter numerically at zero (its whole value
  moves the calculated pattern by less than a part per million of the pattern:
  an exact 0, or round-off such as 1e-15 Å) has no magnitude to cap by. Its
  first trial of a cycle is unlimited. Once a trial is rejected, a non-linear
  one is capped at 5× the r.m.s. magnitude of the free parameters of its kind
  that are not at zero, then a third of that on each further rejected trial
  (`zeroShiftCaps`). Without this a mode amplitude at 0 beside a small kicked
  order parameter, whose column is weak, was given a step of ångströms that no
  damping tried could shrink, and the fit stalled at once. An isotropic B is bounded below at 0: the engine
  never lets it go negative, so a B the data push below 0 ends on that bound.
  The engine does not change it; on the powder page the B-at-0 rule
  ([`diagnostics/zeroAdp.ts`](../src/core/diagnostics/zeroAdp.ts)) proposes a
  tie or a held value with a warning, which the user applies
  ([USER_GUIDE.md](./USER_GUIDE.md#when-a-b-refines-to-0)).
- **A step that can only gain round-off.** When the damped step is predicted to
  lower χ² by less than 1e-12 of it, no trial is evaluated, since its round-off
  would decide whether it is accepted, and the cycle ends as when every trial is
  rejected (`stepPredictsRoundOff`). It applies only to a step that is the
  damped solution itself: not one cut by a shift limit or a bound, whose
  prediction can be negative where a smaller step still descends, and not while
  a parameter at zero has a cap due on the next trial.
- **A trial point the model cannot evaluate.** A trial step whose χ² is not
  finite, or whose `calculate` throws a `ModelDomainError`, is rejected like an
  uphill one and λ grows. A cell length driven to 0 or below is such a point:
  `generateReflections` refuses it with a `ReflectionLimitError`, as it refuses
  a list too large to enumerate. The result's message counts these steps and
  gives the first one's reason. An error at the starting point, or at a
  Jacobian point beside an accepted one, still ends the refinement, and so does
  any other error a `calculate` throws: that is a fault, not a long step.
- **Fixed parameters** are removed from `p` entirely, not just given zero
  weight, so the normal matrix stays well-conditioned.
- **Convergence.** A fit converges when the relative change in χ² falls below
  `convergenceTolerance` (default 1e-4). An optional `shiftTolerance`, off by
  default, also stops it once every shift on a step is below that fraction of
  its esd (conventionally 0.01–0.1). Those esds come from the step's own normal
  matrix. A noise-free fit never meets the shift test, because its esds shrink
  with the residual. If no downhill step exists, the fit counts as converged
  when the gradient is near zero, and as stalled otherwise.

## Analytic derivatives

For each free parameter, `jacobianPlan` asks `RefinementProblem.analyticColumns`
for a closed-form column. Any column the problem does not supply falls back to
the central finite difference, so analytic columns are purely additive. An
analytic column is computed inline on the thread driving the generator, so who
takes them is a question about *where that thread runs*. The serial `refine`
driver always may (it runs in a worker in the browser, in-process under the MCP
server); `refineParallel` may only when the caller declares its driver thread can
afford the work (`analyticOnDriver`), since in the browser that thread is the UI
thread — cheap for the fused PDF pass, ruinous for the powder template. An
evaluator that splits every evaluation across its workers (the browser pool and
MCP's, on a single-phase PDF problem, below) computes them itself: the core then yields an
analytic request instead (`refineCore`'s remote mode) and receives the same
columns. All of these remain gated behind `analyticDerivatives`, which the worker
runners and the MCP server now set, except in MCP's `refine_powder`: it holds
the option off, so that a fit gives the same bits on the worker pool, which has
no closed-form powder columns, and on a machine too small for one
([`refinePowderJacobian.test.ts`](../src/mcp/refinePowderJacobian.test.ts)). An
analytic-vs-FD agreement test gates every kind.

The powder builder supplies occupancy and isotropic B columns when the problem
has no restraints
([`analyticJacobian.test.ts`](../src/core/workflow/analyticJacobian.test.ts)).
The real-space PDF model supplies a much larger set through a fused pass
([`pdf/gradients.ts`](../src/core/pdf/gradients.ts)):

- **Fused single pass.** One traversal of the pair list produces G(r) and every
  requested ∂G/∂p column. The value path is bit-identical to `computeGofR`,
  pinned by test, so enabling gradients cannot change a fit. Each pair's
  Gaussian window is evaluated once and the columns are then filled one at a
  time, which keeps every column's sum in the same order. The pass still costs
  several forward evaluations when many columns are free (each occupancy
  column touches every pair, through the normalization), and the parallel
  driver runs it on the UI thread in the browser unless its pool is split.
- **Pairs without objects.** A pair is stored as its lattice translation (per
  run of pairs) and a 1–4-byte atom-pair code, about 1–2 bytes a pair, and r,
  n̂ and the msd are recomputed from the float64 Cartesian positions and ADP
  tensors with `enumeratePairs`' own expressions in its order
  ([`pairEnumerator.ts`](../src/core/pdf/pairEnumerator.ts), `CompactPairs`):
  every value, and so every sum, is bit-identical to the object list it
  replaces (an object per pair took about 100 bytes in a browser isolate). A
  list projected beyond `PAIR_STORE_BUDGET_BYTES` (64 MiB) is generated chunk by
  chunk on every read instead (`streamPairs`): the same arithmetic, memory one
  chunk.
- **The split pool.** For a single-phase PDF problem a pool (the browser's Web
  Workers, MCP's worker threads) does not replicate the problem: worker w of W
  computes block w of the model grid
  (contiguous, balanced by r³) from only the pairs whose ±5σ window can reach
  it (`pairReachBound`: msd ≤ ‖U_i‖_F + ‖U_j‖_F and the width factor bounded
  over the range; pairs under 4 Å are kept by every shard), and the driver
  joins the blocks. Every grid point receives the same terms in the same order
  as in the whole sum, so a split evaluation and its analytic columns are
  bit-identical to the unsplit ones (`pdfSplit.test.ts`, 1–6 shards, with a
  mutation check of the margin). The joined curves' termination goes back to
  the workers: each row of the exact sum is independent of the others
  (`bandLimitWindow` sums the rows of a window and no others, the same
  products in the same order), so each worker sums a run of the data window's
  rows of every curve, and the driver joins the runs and places the window
  and the restraint rows. A termination of under 5·10⁶ kernel products (a
  single short curve) is summed by the driver, where a trip to the workers
  would cost more. Single evaluations and analytic columns go to the pool
  too, so the UI thread holds no pairs and computes only the LM step. The
  driver's side is one module for both runtimes
  ([`workers/pdfSplitPool.ts`](../src/workers/pdfSplitPool.ts)). A split pool
  takes up to 16 workers (the cores less one); a pool of whole replicas stays
  at 6, since each replica of a long-window problem holds a whole pair list.
- **Geometry-aware pairs.** Each `PdfPair` carries the bond unit vector n̂.
  Atoms are expanded with provenance: the site index and the generating
  rotation `R` (`expandStructureAtomsWithProvenance`). A symmetry-mode
  derivative therefore transforms correctly for every orbit image:
  ∂pos/∂v = M·R·axis, and U images transform as R·U_basis·Rᵀ.
- **Analytic kinds:** Qdamp, Qbroad, δ1, δ2, `spdiameter` (> 0), occupancy,
  isotropic B, anisotropic U, and position-shift mode amplitudes. Unlike the
  powder columns, these work with restraints.
- **Finite-difference kinds:** cell, sratio/rcut, tie-referenced parameters,
  and every multi-phase, multi-dataset or mPDF problem.
- **`gradChi2` contract.** `buildPdfProblem` also returns the complete scalar
  gradient ∇χ²(p): analytic columns where available, central differences
  elsewhere. The NUTS sampler consumes it.
- **Measured effect:** LM refinement on the Ni golden runs 2.3× faster with
  analytic columns and lands in the same basin.
- **Gate test:**
  [`pdfAnalyticJacobian.test.ts`](../src/core/workflow/pdfAnalyticJacobian.test.ts)
  compares analytic and FD columns through a Richardson h-vs-h/2 consistency
  filter. The filter removes noise in the FD oracle, not analytic error. The
  ±5σ evaluation window is quantized to the r grid, which puts O(1/h) spikes
  into FD columns at window edges, and `bandLimit` termination spreads them
  across r. So the tight tolerances run with termination off, and grid points
  where the two FD step sizes disagree are excluded.

## Agreement factors

Reported after every iteration (`AgreementFactors`):

```
R    = Σ|y_obs − y_calc| / Σ|y_obs|
R_wp = sqrt( Σ w (y_obs − y_calc)² / Σ w·y_obs² )
R_exp = sqrt( (N − P) / Σ w·y_obs² )
GoF  = R_wp / R_exp            # goodness of fit S (GSAS-II "GOF"); χ² per dof = S²
```

`N` is the number of contributing observations, those with positive weight, and
`P` is the number of free parameters. Masked or excluded points drop out of
every sum and of `N`. `R_wp`, `R_exp` and GoF use the weight values; `R` uses
the weights only to skip masked points. Reference: Toby (2006), *Powder Diffr.*
21, 67.

## Uncertainty estimation

After convergence, the engine computes the parameter covariance from the final
Jacobian, with the same scaled pseudo-inverse. When the last cycle accepted no
step, that Jacobian is the cycle's own: the fit has not moved since it was
evaluated, and evaluating it again would return the same matrix.

```
C = pinv(JᵀJ) * reduced_χ²        # reduced_χ² = χ² / (N − P)
esd(p_j) = sqrt(C_jj)
```

C is the full inverse: a parameter that trades off with another (a split
site's two positions, at −0.99) carries the variance of the pair, as SHELXL's
full-matrix esds do, not its conditional variance 1/(JᵀWJ)_jj. On 1b, a
Monte-Carlo of 40 refinements against data simulated at the fit's weights
scatters as these esds say (scatter/esd 0.74–1.18).

The esds fill `RefinementResult.esd`, and callers copy them onto
`RefinementParameter.esd`. A dead column gets esd 0. A tied row is not refined
and has no entry there: a row tied linearly to one free row carries |factor|
times its esd (`esdsWithTies`), and for a row tied to a sum of free rows the
engine reports √(fᵀC f) over them, from the full covariance, in
`combinationEsd` under the row's id (a fixed reference adds nothing). The
result also carries diagnostics:

- `svdZeroCount`: the number of dropped near-null Hessian directions.
- `singularParameterIds`: parameters that take part strongly in dropped
  directions.
- `highCorrelations`: parameter pairs whose correlation exceeds the reporting
  threshold (default 0.95).
- `conditionNumber` and `maxLambda`: numerical health indicators for the final
  Hessian and the LM search.
- `atBounds`: parameters resting on a bound.
- `maxShiftOverEsd` and `maxShiftParameterId`: the largest |Δp_j|/esd_j of the
  last accepted step, and the parameter it belongs to. This is the
  crystallographic convergence measure: below about 0.1, every parameter has
  settled. Dividing by the esd, not by |p_j|, keeps it meaningful for
  parameters that refine near 0, such as position offsets. It is 0 for an exact
  fit (wR < 1e-6), whose esds are round-off.
- `largeAtomMoves`: the accepted cycles that moved an atom by more than 0.5 Å
  (`ATOM_MOVE_WARNING`), each with the atom that moved farthest, its
  displacement and the cycle. Absent when no cycle did. The displacement is
  Cartesian, between the atom's positions before and after the cycle, with
  lattice translations removed, in the cell after the cycle: the nearest image
  is found exactly in any cell, by a search bounded from an LLL-reduced basis.
  Coordinates, mode amplitudes and riding groups all count. The engine does not
  know what an atom is: each structural problem hands it the reading
  (`RefinementProblem.atomMove`, `core/workflow/atomMove.ts`), and it is a
  warning only. No step, status or number of a fit depends on it. A staged
  refinement's final result lists the moves of every accepted stage, each with
  its stage; a single-crystal fit refined again at its own weights (SHELXL's
  WGHT) lists those of every pass, each with its pass, where more than one ran.
  The line that states it (`core/diagnostics/atomMoveReading.ts`) names the atom,
  "moved D Å", and the cycle ("cycle N", "pass P, cycle N" where several passes
  ran, "cycle N of stage S" in a staged fit); D has two decimals where they read
  above 0.50, three where those read above 0.500, and is "just over 0.5 Å"
  otherwise.

The χ² test alone bounds the last shift/esd only by about
√(`convergenceTolerance`·N). So a long pattern can stop with a parameter still
moving by a sizeable fraction of its esd, or more. `assess_refinement` notes a
last shift/esd above 0.1 and warns above 1.

## Posterior sampling

The covariance above is a linearization. The samplers in `refinement/bayes/`
sample the posterior directly, behind the same `RefinementProblem` seam. What
they support, and their caveats, are in
[LIMITATIONS.md](./LIMITATIONS.md#uncertainty-and-posterior-sampling). Their
validation is in [VALIDATION.md](./VALIDATION.md#bayesian-posterior-sampling).

- **Ensemble sampler** (`sampler.ts`). It uses the affine-invariant stretch move
  (Goodman & Weare 2010, with emcee's conventions). There is no proposal
  covariance to tune, and the move is invariant under the parameter-scaling
  pathologies the LM preconditioner exists to fight.
- **Sans-io design.** Like `refineCore`, the sampler is a generator: it yields
  batches of walker log-posterior evaluations and receives the results. All
  randomness lives inside the generator, so the serial and worker-pool drivers
  produce bit-identical chains. The walker state serializes to a resume token,
  so a bounded run, such as one MCP call, can continue exactly.
- **NUTS** (`nuts.ts`). A No-U-Turn sampler (Hoffman & Gelman 2014, the slice
  variant with dual-averaging step-size adaptation) consumes the PDF `gradChi2`
  contract. It runs leapfrog steps in the unbounded space with a diagonal mass
  matrix seeded from the linearized LM esds, so warmup only tunes the step size.
  Trajectories double until they U-turn, and divergences are counted: a nonzero
  count means the tails cannot be trusted. Chains run in-process, one after
  another; on the Ni golden NUTS reaches R̂ ≈ 1.001 with under a quarter of the
  ensemble's evaluations.
- **Bounds** (`transform.ts`). A two-sided bound maps through a logit and a
  one-sided bound through a log, so every walker moves in an unbounded space.
  The log-Jacobian of the transform is added to the log posterior. The default
  prior is therefore uniform over the original bounded parameter, not the
  transformed one; `sample_posterior` also accepts normal priors.
- **Noise model** (`logPosterior.ts`). Choose it to match the data's
  provenance, because no likelihood is automatically right.

  | model | when | log L |
  | --- | --- | --- |
  | `poisson` | raw independent counts (never rebinned / corrected / subtracted); ensemble sampler only | Σ [yᵢ·ln μᵢ − μᵢ] |
  | `fixed` | processed intensities with honest σ (w = 1/σ²) | −χ²/2 |
  | `studentT` | outliers or a knowingly imperfect model (ν = `nu`, default 5); ensemble only | −((ν+1)/2)·Σ ln(1 + wᵢrᵢ²/ν) |
  | `marginalized` | unknown / unreliable error scale — the default | −(N/2)·ln χ² |

  `marginalized` integrates the unknown error scale out under a Jeffreys prior.
  It is the default because PDF G(r) is fitted with unit weights: its point
  errors are correlated, so an absolute Gaussian likelihood would overstate the
  information content.

  Processed powder data stop being Poisson once corrected or rebinned. Restraint
  rows are Gaussian pseudo-observations, so `poisson` must not run over a
  residual vector that contains them. NUTS uses the scalar χ² gradient, so it
  supports only `marginalized` and `fixed`.

  **Approximation notice:** every model treats residuals as independent from
  point to point. For G(r) that is an approximation: the finite-Qmax Fourier
  transform correlates neighbouring r points, and the marginalized scale absorbs
  only the overall misweighting. The rigorous path, a correlated-residual model
  and then a covariance propagated from the F(Q) reduction, is recorded in
  [PDF_MPDF_ROADMAP.md §8](./PDF_MPDF_ROADMAP.md#8-scientific-caveats--honesty-statement).
- **Diagnostics** (`diagnostics.ts`). The samplers report split-R̂
  (Gelman–Rubin), ESS with Geyer's initial-monotone-sequence truncation,
  quantile credible intervals, the sample correlation matrix, and `esdRatio`:
  the posterior standard deviation over the linearized LM esd, per parameter.
  In the Gaussian limit `esdRatio` → 1. Reporting follows McCluskey et al.
  (2023), *J. Appl. Cryst.* **56**, 12: priors and bounds, chain and step
  counts, autocorrelation-aware ESS and credible intervals are all output fields.
  Fancher et al. (2016), *Sci. Rep.* **6**, 31625 is the crystallographic
  precedent for comparing posterior widths with esds.
- **MCP tool.** `sample_posterior` samples a PDF fit in bounded chunks
  (`nSteps` per call) that continue through the resume token. `sampler: "nuts"`
  selects NUTS for a single-phase fit. Agents run a converged refinement first
  and seed from its values.
- **Posterior view.** The powder and PDF workbenches run the ensemble sampler
  over the worker pool, 400 steps at a time. A Continue button extends the chain
  through the same resume token. The view shows per-parameter marginals,
  credible intervals, `esdRatio`, R̂ and ESS.

Planned sampler work is ordered in [ROADMAP.md](./ROADMAP.md), F1 item 8.

## Sequential (series) refinement

`refinement/sequential.ts` refines an ordered series of datasets, such as a
temperature, pressure or composition series: the GSAS-II "sequential
refinement" workflow. Each dataset gets its own copy of the parameters, seeded
from the previous dataset's refined values. This is the third residual topology,
next to single-dataset fitting and multi-dataset co-refinement.

- The controller is engine-level and domain-blind: a dataset supplies only a
  `RefinementProblem` factory. Rietveld and PDF share it through thin adapters
  in `workflow/sequential.ts` (`powderSequentialDatasets`,
  `pdfSequentialDatasets`).
- A diverged or failed step is not carried into the next seed. The series
  reseeds from the last good step instead.
- The result includes a per-parameter value and esd evolution table: the a(T)
  or moment(T) curves that are the point of a sequential study.
- `seedFromPrevious: false` turns the series into independent refinements. A
  test pins this mode bit-identical to running `refine` on each dataset.

## Refinement history

Each refinement records a `RefinementIteration[]`: the iteration number, χ² and
the agreement factors. The parameter panel shows it as a per-cycle table. History
is part of `RefinementResult`, which the project file saves as
`workspace.refinement.lastResult` ([PROJECT_FORMAT.md](./PROJECT_FORMAT.md)), so
a reopened project shows how the fit got where it is. History holds no parameter
values, so it is not an undo stack; Reset returns parameters to their initial
values.

## What is intentionally not here yet

- **Analytic derivatives for the whole crystallographic model.** Linear kinds
  have exact columns, and powder occupancy and isotropic B and the PDF kinds
  above have analytic ones. Everything else is finite-difference, including
  powder coordinates, cell, profile, zero shift and moments.
- **A general constraint language.** A tie `expression` is one of `= id`,
  `= factor*id + c`, the magnitude tie `= ±hypot(a, b, …)`, or the sum tie
  `= c ± factor*sum(a, b, …)` (a PDF shared site's last occupancy,
  `= 1 - sum(…)`)
  ([`refinement/constraints.ts`](../src/core/refinement/constraints.ts)), plus
  equal-value grouping via `RefinementParameter.group`. Anything else is
  rejected rather than guessed.
- **Global optimization,** such as simulated annealing. LM is local and assumes
  a good starting model ([LIMITATIONS.md](./LIMITATIONS.md)). Seeded multi-start
  restarts ([`refinement/multiStart.ts`](../src/core/refinement/multiStart.ts))
  re-refine from perturbed starts and keep the lowest χ².
- **Alternative local minimizers** behind the same `RefinementProblem` seam,
  planned as F1 item 7 in [ROADMAP.md](./ROADMAP.md). The candidates are
  L-BFGS/L-BFGS-B and other gradient-only quasi-Newton methods for
  large-parameter or expensive-Jacobian fits, plus structure-preserving LM
  upgrades: geodesic acceleration, trust-region step control and iterative
  LSMR/CG inner solves. LM stays primary because it yields the covariance and
  esds for free; a gradient-only driver would need a final Hessian pass for
  uncertainties anyway.
