# Weights from the calculated curve

2026-12-22 · raw counts in powder fits · the owner's option C, after
[zero counts](./2026-12-22-zero-counts.md) (option B)

## What was wrong

The weight of a point is 1/σ², and σ² was its observed count. A count that comes out low by
chance has a small σ and pulls harder than one that comes out high, so the fit reads low, at
any count: a flat background of 2 counts as 1.37, of 100 as 99. The errors did not show it.

## What changed

The variance of a count is its expected value, which is what the calculated curve gives. For
raw counts σ² = y_calc now. Each cycle of a fit takes the weights from the curve it starts
from and holds them through its trial steps. Where it settles,
Σ (y_obs − y_calc)/y_calc · ∂y_calc/∂p = 0: the maximum of the Poisson likelihood.

The Mn₃Ga demo's model, its counts drawn anew (mean of 12 seeds; scale, one background
term, a, c and the B refined; run once, not in the suite):

| Strongest point, background | Background over the true one | GoF | Scale over the true one (its esd) |
| --- | --- | --- | --- |
| 30, 1 count | 0.74 → 0.99 | 0.74 → 0.99 | 1.04 → 1.03 (0.15) |
| 300, 2 counts | 0.69 → 1.01 | 0.93 → 1.00 | 1.00 → 1.00 (0.04) |
| 10,000, 100 counts | 0.990 → 1.000 | 1.01 → 1.01 | 1.00 → 1.00 (0.01) |

## Why not for every point

The plain rule has a trap. A peak the model lacks, an impurity's or a magnetic one, stands on
a calculated curve of background alone. With σ² = y_calc a point of 2000 counts on a
background of 100 weighs 20 times more than before, and drags the background with it. MATERIA
fits incomplete models on purpose and then looks at what is left, so three rules were compared
on peaks of known height on a flat background, 2000 points:

| | Observed counts | y_calc for every point | y_calc within 5σ |
| --- | --- | --- | --- |
| Background of 2, right model | 33 % low | 0.1 % off | 0.0 % off |
| Background of 100, right model | 1.0 % low | 0.0 % off | 0.0 % off |
| Background of 2, two unmodelled peaks | 30 % low | **35 % high** | 5 % high |
| Background of 100, two unmodelled peaks | 2 % high | **35 % high**, GoF 17.6 for 5.3 | 3.5 % high, GoF 5.3 |

So a point more than 5·√max(y_calc, 1) from the curve is taken for something the model lacks,
not for noise, and keeps the σ of its observed value. **This rule and its 5 are MATERIA's
own.** Its price: at a mean of 1 count, one true count in 10,000 lies beyond it.

σ² is at least 0.1. A least variance of 1 gave the same values, but errors 40 % too small for
peaks on a background of 0.3 counts.

## Where it applies

**Raw counts only**, as `pointSelection.ts` already reads them for zeros: whole numbers
without errors, or errors of √y. Elsewhere, in a pattern divided by a spectrum or with its
background taken off, y_calc is not the variance, and nothing changes, to the last bit. No
bundled example is raw counts, so the validation's pinned results do not move.

One function, `curveSigma`, gives the σ for a curve, and every reader has it:

| Reader | |
| --- | --- |
| The fits: one phase, several, nuclear + magnetic; their multi-starts and stages | `weightsAt` of the problem, followed by the engine |
| Posterior samples, MCP's `rank_next_parameters` | the weights of the curve they start from, held |
| The page's wR, R_wp′, GoF, Validation view; the report's verdict; the Copilot's diagnosis; MCP `evaluate_pattern` | the curve on screen |
| Whether a residual peak stands above the noise | unchanged: the observed value's σ |
| The Le Bail step of the Prefit, MCP's `check_cell_symmetry` | unchanged: observed counts |

## A first version, and its cost

It refined in passes, each at the weights of the last one's curve, as the single-crystal fit
does for SHELXL's WGHT. The numbers were the same, but a fit of seven rows took 73
evaluations for 24, and the slowest replay 185 s for 104 s. With the weights taken at each
cycle the same fit takes 24, and the replay 104 s.

## Evidence

`core/refinement/calculatedWeights.test.ts`, 11 tests. Known answers that need none of this
code: a constant fitted to counts is their plain mean; with a free scale the calculated counts sum
to the observed ones; the means the counts were drawn from.

The suite with an independent MnWO₄ generator (`momentSequenceBias.test.ts`) is the check on
real crystal physics. The settled moment is 4.20 µB as before (true 4.2; the joint fits of 8
seeds average 4.1986 on both). Its numbers for **one fit with the magnetic intensity not yet
modelled**, low by design, moved from 4.064 to 4.058 µB, 0.4 esd: four pinned values were changed.

## What changes for users

- **Refine again** a saved project of raw counts. Its wR and GoF are other numbers as soon as
  it is opened; at a few counts per point the background, and the scale and B with it, can move
  by more than their errors.
- At low counts the GoF of a right model is near 1. It read 0.74 at 1 count.
- FullProf and GSAS-II weigh by the observed counts, also in the bundles MATERIA writes: at
  low counts they read lower.

## Not checked

- A real low-count pattern.
- The staged refinement rejects a stage whose wR rises by more than 0.1 %. With weights that
  follow the curve a stage could rise by a little while it improves; none did in the tests.
