# The ξ benchmark: an atomistic known answer for both readings

This is Q1 of the user's decision of 2026-12-11 on the ξ literature review:
"build an atomistic known-answer benchmark before changing either ξ reading."
It adds the benchmark, a test and this report. Neither reading changes, and
the Beta pill stays.

## In one paragraph

On G(r) built atom by atom with an exactly known correlation length, both of
MATERIA's readings, run as a client runs them on main, read ξ short:

- The two-phase fit (the default) gives about 0.6, 0.5 and 0.3 of the true
  5, 10 and 20 Å.
- The misfit decay gives 0.8, 0.6 and 0.35 of them.

Noise only widens the spread. The two-phase fit's intervals almost never hold
the truth.

The cause is found. With the true average and local G(r), the two-phase
formula returns ξ to 0.1 %, so on these data the domain picture holds: pairs
across domains do see the average structure. What pulls the reading short is
the average model refined over the whole window without the local term
(two-step). It takes up part of the local structure, and the difference
G_loc − G_avg comes out at a third to a half of its true size.

The misfit decay reads short for the same reason, and long for another: with
a perfect average model it gives 1.6–1.9 × ξ, because |G_loc − G_avg| per
box doubles over the first 10 Å here.

Given the true curves, the two-phase interval is calibrated: 69 % and 95 %
coverage against a nominal 68 % and 95 %, once it is read off the exact
profile. The module's own 1σ interval comes out up to 3× too narrow on clean
data, a defect of how it finds the crossing.

## The benchmark

**The structure.** A B2 (CsCl-type) toy crystal with a = 2.9 Å:

- Ni sits on the corner and Fe in the body centre, both with U = 0.005 Å².
- Each Fe is displaced by δ = 0.12 Å along one of the six cube directions,
  its variant.
- Inside one domain every Fe takes the same variant. Different domains take
  independent ones.
- The domains come from an isotropic Poisson plane tessellation, so two sites
  r apart lie in one domain with probability exactly γ(r) = exp(−r/ξ).

This is the review's atomic-shift distortion. There is no strain, and the
local cell is the average one (ΔV/V = 0).

**What a powder sees.** A powder sample holds very many domains, so it
measures the average over them. The engine computes that average exactly, as
a lattice sum: each Fe–Fe pair at lattice vector R is in one domain with
weight γ(|R|), and otherwise has two independent variants. Ni–Ni and Ni–Fe
pairs are the same in every domain. The result is the G(r) of the domain
process with no finite-box noise.

**The engine.** [`scripts/xi-benchmark/engine.py`](../../scripts/xi-benchmark/engine.py)
uses numpy only. It follows the PDFfit2/diffpy.srreal conventions:

- the Gaussian pair sum, each peak divided by its own r_ij, less 4πrρ₀;
- σ² = (U_i + U_j)(1 + Q_broad²r²);
- the Q_damp envelope;
- the band limit at Qmax, applied by a sine transform to F(Q) and back.

[`verify_srreal.py`](../../scripts/xi-benchmark/verify_srreal.py) checks it
against diffpy.srreal 1.4.0 on the same structures. Values are the rms of the
difference over the rms of srreal's G(r):

| Structure | Pair sums | With the Qmax 25 Å⁻¹ band limit (to 20 Å) |
| --- | --- | --- |
| Local crystal: every Fe the same way (P4mm cell) | 1.5 × 10⁻⁶ | 8.7 × 10⁻⁴ |
| Average: Fe split over its six sites at 1/6 | 1.3 × 10⁻⁶ | 9.9 × 10⁻⁴ |
| Explicit supercell, 24³ cells (27 648 atoms, 873 Poisson-plane domains, ξ = 5 Å), atom by atom in srreal | 1.1 × 10⁻⁶ | — |

- **The band-limit column.** The two band limits approximate an infinite-range
  convolution in different ways. The engine's own result moves by about
  1 × 10⁻⁴ between grid pads of 10 and 45 Å. Both levels are far below the
  noise added here.
- **The supercell.** Its same-domain fraction follows exp(−r/5 Å): 0.52, 0.30,
  0.17, 0.10 and 0.06 at 3.5, 6.4, 8.9, 11.4 and 14.0 Å, against 0.50, 0.28,
  0.17, 0.10 and 0.06. The ensemble lattice sum differs from this one box's
  G(r) by 0.4 % rms: the box's own sampling.

**The data.** [`make_data.py`](../../scripts/xi-benchmark/make_data.py) writes
the files, deterministically from seeds:

- ξ_true of 5, 10 and 20 Å.
- For each ξ, a noise-free file and 30 noisy draws at each of SNR 30, 10
  and 3.
- Neutron weights, Qmax 25 Å⁻¹, Q_damp 0.03 Å⁻¹ and Q_broad 0.01 Å⁻¹.
- r from 1 to 62 Å in steps of 0.01 Å.

The noise is white in F(Q) and sine-transformed, so it is correlated over
π/Qmax, as measured G(r) noise is. Each file carries its exact σ(G). SNR is
the rms of D = G(γ = 1) − G(γ = 0) over the first 5 Å box, divided by σ(G): the
misfit a perfect average model would leave at low r, in units of the noise.

**The readings, as on main.** [`src/testSupport/xiBenchmark.ts`](../../src/testSupport/xiBenchmark.ts)
runs each file through the MCP tools a client would call:

1. `parse_pdf_data` and `build_pdf_model`.
2. `refine_pdf` over the fit window, 1.5–60 Å: the average model.
3. `estimate_correlation_length` with the fit's Q_damp: the misfit decay,
   with the envelope in its model.
4. `refine_pdf_boxcar`, whose lowest box (1.5–6.5 Å, seeded from the average
   fit) is the local model, as in the view's default.
5. `fit_two_phase_correlation_length` over 1.5–60 Å.

The page model is the local cell, P4mm. The scale, a, c, both B_iso and the
Fe shift along z are refined. Q_damp and Q_broad are held at the instrument's
values. There are two ways to make the average model, and both are possible
on main:

- **Shared rows**: the same rows are free for the average fit and the box.
  This is the boxcar's default: it refines what the page refines.
- **Parent average**: the average fit holds the Fe shift at 0 (its B_iso takes
  up the disorder), and the box frees it.

The runner ([`run.mjs`](../../scripts/xi-benchmark/run.mjs)) took 13 and
10.5 minutes for the 273 files of each workflow. Each row also records a
decomposition against the two limits: the two-phase ξ with each of G_avg and
G_loc either refined or the truth, and the misfit decay on the true average.

## Results

![ξ read against ξ true, both readings, both workflows, four noise levels](./figures/2026-12-11-xi-benchmark/xi-recovery.svg)

*Figure 1. Median ξ read against ξ true, with the 16–84 % range of the 30
draws. Top row: shared rows. Bottom row: parent average. The dashed line is
read = true.*

**Shared rows**: ξ read / ξ true, median (16–84 % of the draws), and how
often each interval holds ξ true

| ξ true | noise | two-phase | 1σ covers | 95 % covers | misfit decay | ξ ± esd covers |
| --- | --- | --- | --- | --- | --- | --- |
| 5 Å | noise-free | 0.60 | n/a | n/a | 0.78 | n/a |
| 5 Å | SNR 30 | 0.61 (0.59–0.61) | 0 % | 0 % | 0.77 (0.71–0.83) | 97 % |
| 5 Å | SNR 10 | 0.61 (0.59–0.63) | 0 % | 0 % | 0.73 (0.60–0.90) | 70 % |
| 5 Å | SNR 3 | 0.61 (0.50–0.71) | 3 % | 40 % | 0.80 (0.28–1.79); 1 draw gave none | 70 % |
| 10 Å | noise-free | 0.48 | n/a | n/a | 0.57 | n/a |
| 10 Å | SNR 30 | 0.48 (0.48–0.49) | 0 % | 0 % | 0.57 (0.55–0.59) | 3 % |
| 10 Å | SNR 10 | 0.48 (0.46–0.51) | 0 % | 0 % | 0.58 (0.54–0.64) | 30 % |
| 10 Å | SNR 3 | 0.46 (0.41–0.50) | 0 % | 0 % | 0.53 (0.35–0.86) | 43 % |
| 20 Å | noise-free | 0.32 | n/a | n/a | 0.36 | n/a |
| 20 Å | SNR 30 | 0.33 (0.32–0.33) | 0 % | 0 % | 0.35 (0.34–0.37) | 0 % |
| 20 Å | SNR 10 | 0.32 (0.30–0.34) | 0 % | 0 % | 0.35 (0.32–0.38) | 0 % |
| 20 Å | SNR 3 | 0.28 (0.25–0.32) | 0 % | 0 % | 0.32 (0.26–0.41) | 20 % |

**Parent average**: the same layout

| ξ true | noise | two-phase | 1σ covers | 95 % covers | misfit decay | ξ ± esd covers |
| --- | --- | --- | --- | --- | --- | --- |
| 5 Å | noise-free | 0.67 | n/a | n/a | 1.41 | n/a |
| 5 Å | SNR 30 | 0.68 (0.66–0.68) | 0 % | 0 % | 1.40 (1.33–1.45) | 27 % |
| 5 Å | SNR 10 | 0.68 (0.65–0.71) | 0 % | 0 % | 1.24 (1.05–1.39) | 70 % |
| 5 Å | SNR 3 | 0.68 (0.58–0.83) | 23 % | 73 % | 1.09 (0.56–1.58); 1 draw gave none | 80 % |
| 10 Å | noise-free | 0.59 | n/a | n/a | 0.79 | n/a |
| 10 Å | SNR 30 | 0.58 (0.57–0.60) | 0 % | 0 % | 0.80 (0.78–0.81) | 53 % |
| 10 Å | SNR 10 | 0.58 (0.54–0.61) | 0 % | 0 % | 0.78 (0.72–0.83) | 43 % |
| 10 Å | SNR 3 | 0.53 (0.47–0.63) | 0 % | 0 % | 0.73 (0.53–0.96) | 57 % |
| 20 Å | noise-free | 0.64 | n/a | n/a | 0.60 | n/a |
| 20 Å | SNR 30 | 0.64 (0.62–0.65) | 0 % | 0 % | 0.59 (0.58–0.61) | 0 % |
| 20 Å | SNR 10 | 0.61 (0.58–0.66) | 0 % | 0 % | 0.59 (0.56–0.64) | 0 % |
| 20 Å | SNR 3 | 0.45 (0.37–0.61) | 0 % | 3 % | 0.48 (0.40–0.64) | 17 % |

**Both readings read short, and noise is not the reason.** The noise-free
files read as far off as SNR 30 and SNR 10. The misfit decay's ξ ± esd covers
the truth only where its esd is wide; that is not a sign of calibration.

### Where the two-phase bias comes from

![The two-phase ξ with each model refined or the truth](./figures/2026-12-11-xi-benchmark/xi-decomposition.svg)

*Figure 2. Noise-free files, shared rows: the two-phase ξ with G_avg and
G_loc each either refined (as the app makes them) or the truth.*

| ξ true | both true | true G_avg, refined G_loc | refined G_avg, true G_loc | both refined (main) |
| --- | --- | --- | --- | --- |
| 5 Å | 5.006 | 5.34 | 3.08 | 3.02 |
| 10 Å | 10.002 | 9.79 | 4.83 | 4.84 |
| 20 Å | 20.002 | 19.74 | 6.36 | 6.50 |

- **The formula holds on atomistic data.** With both true curves it returns ξ
  to 0.1 %. Pairs across domains see the average structure, which the review
  listed as untested.
- **The local model is close to the truth.** Refined on the lowest box, it
  gives ξ within 7 %.
- **The refined average model is what pulls ξ short.** It is fitted over
  1.5–60 Å with no local term, so part of the local structure goes into it:
  - The Fe shift comes out at 0.024–0.032 of c, against 0.041 locally.
  - B(Ni) comes out at 0.63–0.71 Å², against 0.39.
  - D = G_loc − G_avg over the first box has an rms of 0.16–0.21 Å⁻², against
    0.47 for the true one.

  The fit makes up for the small D with a large local fraction, a = 2.2–3.9
  where the truth gives 1, and a crossover that ends early.
- **The parent average is better at 20 Å but no fix.** It gives 0.67, 0.59 and
  0.64 × ξ: its B(Fe), 0.83–0.88 Å², takes up the disorder, but the misfit it
  leaves still enters D.

**The app's caution fires, but says the wrong thing.** The caution "a = …,
above 1 … ξ is read from the shape of the crossover, not from a" fired on
all 273 shared-rows runs and on 216 of the parent ones. On this benchmark the
shape is pulled short with a. The caution's advice is not borne out.

### Where the misfit decay's bias comes from

![∫|D| per box against r, with the Q_damp envelope](./figures/2026-12-11-xi-benchmark/xi-misfit-d-growth.svg)

*Figure 3. ∫|G(γ = 1) − G(γ = 0)| per 5 Å box, relative to the first box, and
the Q_damp envelope. The misfit decay reads γ(r)·|D(r)|, and only the envelope
is in its model.*

With the true average model, the misfit decay reads 8.9, 16.4 and 38.1 Å for
5, 10 and 20 Å. That is long by 1.6–1.9×. The cause:

- The first box holds only five Fe–Fe shells, so ∫|D| there is half its value
  at 9–12 Å.
- The decay fitted across the boxes therefore starts low and falls slowly.
- This is the review's documented limitation: the misfit carries the
  distortion's own r-dependence and the peak overlap, as well as γ.

On main this long bias meets the short one of the refined average, and the
two partly cancel, to 0.36–0.78 × ξ (shared rows) or 0.6–1.4 × ξ (parent
average). Which way the result falls depends on the structure and on the
model's free rows, not on ξ.

### The interval

The two-phase intervals almost never hold the truth on main, because the bias
is many times the interval. To see the interval's own calibration, the same
fit was given both true curves on every noisy draw:

| ξ true | noise | ξ read / ξ true | module 1σ | exact 1σ | module 95 % | exact 95 % |
| --- | --- | --- | --- | --- | --- | --- |
| 5 Å | SNR 30 | 1.007 (0.982–1.024) | 57 % | 63 % | 93 % | 97 % |
| 5 Å | SNR 10 | 1.013 (0.966–1.049) | 73 % | 73 % | 97 % | 97 % |
| 5 Å | SNR 3 | 0.997 (0.868–1.139) | 73 % | 73 % | 100 % | 100 % |
| 10 Å | SNR 30 | 0.999 (0.986–1.008) | 57 % | 60 % | 90 % | 93 % |
| 10 Å | SNR 10 | 1.000 (0.958–1.034) | 60 % | 63 % | 90 % | 90 % |
| 10 Å | SNR 3 | 0.975 (0.884–1.074) | 73 % | 73 % | 100 % | 100 % |
| 20 Å | SNR 30 | 1.001 (0.996–1.009) | 33 % | 67 % | 93 % | 93 % |
| 20 Å | SNR 10 | 0.998 (0.982–1.024) | 77 % | 80 % | 93 % | 93 % |
| 20 Å | SNR 3 | 0.995 (0.907–1.033) | 70 % | 70 % | 93 % | 93 % |
| all | pooled | | 64 % | 69 % | 94 % | 95 % |

"Exact" is the same Δχ² interval, with the same N_ind = span·Qmax/π scaling,
found by bisection on the profile
([`exactInterval`](../../src/testSupport/xiBenchmark.ts)) rather than read off
the module's grid.

- **With a correct model, the Nyquist-count interval is calibrated** for
  noise of this kind: 69 % and 95 %.
- **The module's 1σ interval is too narrow on clean data.** It finds the
  crossing by linear interpolation between nodes of a 480-node log grid,
  2.3 % apart in ξ. When the true half-width is below that spacing, the
  interpolation undercuts it. The median ratio of the module's width to the
  exact width is:
  - 0.36 at ξ = 20 Å, SNR 30, where the exact half-width is 0.8 % of ξ;
  - 0.50 at 10 Å, SNR 30;
  - 0.87–0.98 at SNR 10;
  - 1.00 at SNR 3.

  The 95 % interval is hurt less. This change does not fix it (see Not done).

## What changes for users

Nothing. No reading, text or default changes. The benchmark is a test, a
fixture, scripts and this report.

## What it means for the validation

- **Arm A.** No pinned result moved.
- **Arms B and C.** No model-visible text changed, so no snapshot moved.
- **The new test, `src/core/workflow/xiBenchmark.test.ts`** (about 18 s), runs
  the pipeline on the committed noise-free ξ = 10 Å file and pins:
  - with both true curves, ξ to 0.5 %;
  - with the true average and refined local curves, 9.79 Å;
  - main's readings: 4.84 Å (two-phase, shared rows) and 5.67 Å (misfit);
  - the parent average's readings: 5.85 and 7.94 Å;
  - the misfit decay on the true average: 16.39 Å.

  A change to either reading moves these numbers, and its pull request states
  them beside 10 Å.
- **The fixture is regenerated byte for byte** by
  `python scripts/xi-benchmark/make_data.py src/core/workflow/fixtures/xi-benchmark --fixture`.

## What it says about Q2–Q6

For the hub and the user. Nothing here is built.

- **Q3 (joint refinement).** This is the change the benchmark points to. The
  two-step average is the main bias of the default reading, by a factor of 2–3.
  Q3's pull request should show whether refining the average model with a and
  ξ recovers ξ on this benchmark.
- **Q2 (⟨ΔG²⟩ for the misfit decay).** It targets the noise floor. Here the
  misfit decay's error is no smaller on noise-free data than at SNR 30. Two
  model effects set it: the average's absorption and D's growth with r. A
  squared box measure changes neither, so the benchmark gives no sign that Q2
  helps. That should be measured before anything is built.
- **Q4 (G_loc at the average's density).** Not measurable on this toy: the
  local cell is the average's, and the refined cells differ by
  ΔV/V = −0.02 to −0.06 %. It needs a variant with a local volume change, or a
  measurement on the demo.
- **Q5 (effective count or block bootstrap).** With a correct model, the
  Nyquist count already gives 69 % and 95 % coverage. The low coverage on main
  comes from the bias and from the grid defect above, not from the count. A
  recalibration would not fix either. Re-measure after Q3.
- **Q6 (the cautions).** Independent of this benchmark, which holds Q_damp and
  Q_broad at the truth.

## Not done

- **The interval's grid defect.** Finding the Δχ² crossing on the exact
  profile, as `exactInterval` does, would fix it. That changes the intervals
  users see, so it is for the user to approve. It is reported, not fixed.
- **A strain distortion.** The review's second distortion type, a local split
  that grows with r, is not built. Strain domains of random orientation cannot
  join coherently, so no atomistic construction has an exactly known
  exponential γ:
  - A twin laminate is coherent, but its powder-averaged γ is
    (1 − e^(−r/ℓ))/(r/ℓ).
  - Incoherent strained grains leave gaps at the walls that grow with the
    domain size.

  Which of these to build is a physics choice for the user.
- **Spherical domains and the sphere form.** Not built, for the same reason:
  no space-filling construction has γ equal to the sphere's characteristic
  function. The sphere fit's d is recorded but not scored.
- **A literature parameter-track fit**, such as the exponential plus constant
  of Frandsen et al. Not run. On this toy the Fe shift is seen at all r
  through Ni–Fe pairs, so a box-refined shift does not fade with γ.
- **Breadth.**
  - One structure, one displacement (0.12 Å), neutron weights.
  - Q_damp and Q_broad held at the truth.
  - Noise white in F(Q).
  - The page model's free rows as listed: other choices, such as anisotropic
    U, would change how much the average model absorbs.
- **Nothing is read from measured data**, and the user's CoFeSn analysis is
  not used.

## Checks

At the change's head:

- `npm run typecheck`, `npm run lint` and `npm test` pass.
- `xiBenchmark.test.ts` passes.
- `verify_srreal.py` reproduces the table above.
- The scripts need diffpy.srreal and diffpy.structure (conda-forge) only for
  the check. `make_data.py` and `report.py` need numpy and matplotlib.
