# Weights from the calculated curve

2026-12-22 · raw counts in powder fits · the owner's option C, after
[zero counts](./2026-12-22-zero-counts.md) (option B)

**It is a switch, off by default.** The owner's rule of 2026-12-21: weights from the
calculated curve are an option the user switches on. With it off every fit is as before.

## What was wrong

The weight of a point is 1/σ², and σ² was its observed count. A count that comes out low by
chance has a small σ and pulls harder than one that comes out high, so the fit reads low, at
any count: a flat background of 2 counts as 1.37, of 100 as 99. The errors did not show it.

## What changed

The variance of a count is its expected value, which is what the calculated curve gives. With
the switch on, raw counts have σ² = max(y_calc, 1). Each cycle of a fit takes the weights from the curve it starts
from and holds them through its trial steps. Where it settles on a curve above 1 count,
Σ (y_obs − y_calc)/y_calc · ∂y_calc/∂p = 0, the condition of the Poisson best fit. Two rules
keep it from being exactly that everywhere: a point more than 5 × √max(y_calc, 1) from the
curve keeps the σ of its observed count, and below about 1 count per point the weights are
floored at 1. There the fit is close to, not exactly at, the Poisson best fit.

The Mn₃Ga demo's model, its counts drawn anew (mean of 12 seeds; scale, one background
term, a, c and the B refined; run once, not in the suite):

| Strongest point, background | Background over the true one (off → on) | GoF | Scale over the true one (its esd) |
| --- | --- | --- | --- |
| 30, 1 count | 0.73 → 0.99 | 0.74 → 0.98 | 1.04 → 1.03 (0.15) |
| 300, 2 counts | 0.69 → 1.01 | 0.93 → 1.00 | 1.00 → 1.00 (0.04) |
| 10,000, 100 counts | 0.990 → 1.000 | 1.01 → 1.01 | 1.00 → 1.00 (0.01) |

## Why not for every point

The plain rule has a trap. A peak the model lacks, an impurity's or a magnetic one, stands on
a calculated curve of background alone. With σ² = y_calc a point of 2000 counts on a
background of 100 weighs 20 times more than before, and drags the background with it. MATERIA
fits incomplete models on purpose and then looks at what is left, so three rules were compared
on peaks of known height on a flat background, 2000 points:

| | Observed counts | max(y_calc, 1) for every point | The same within the 5σ rule |
| --- | --- | --- | --- |
| Background of 2, right model | 32 % low | 0.4 % off | 0.4 % off |
| Background of 100, right model | 1.0 % low | 0.0 % off | 0.0 % off |
| Background of 2, two unmodelled peaks | 30 % low | **35 % high** | 5 % high |
| Background of 100, two unmodelled peaks | 2 % high | **35 % high**, GoF 17.6 for 5.3 | 3.5 % high, GoF 5.3 |

So a point more than 5 × √max(y_calc, 1) from the curve is taken for something the model lacks,
not for noise, and keeps the σ of its observed count. **This rule and its 5 are a method choice
of MATERIA's own; the owner kept it on 2026-12-22 (D-41).** Its price: at a mean of 1 count, one true count in 10,000 lies beyond it.

**The floor, σ² = max(y_calc, 1), is of the same decision.** The first version had 0.1. The floor
costs nothing in the values: a background of 0.3 counts and peaks of 5 on it come out within 1 % (40 seeds).
It costs in the errors there: the esd of a peak's height is 0.64 of its scatter, and the GoF of
the right model 0.63. At 2 counts and more it does not act.

## Which of two fits is better

Two fits with the switch on have the weights of two curves, so the better one can have the
higher wR. Counts of 0, 0, 0, 4, 2, 2, 2, 2: freeing a step at the fifth point lowers −ln L from
7.134 to 6.455, and wR rises from 66 to 71 %. The staged fit read wR, called that worse and
threw the step away; it would have done so with a stage in 8 of 36 staged fits of the Mn₃Ga model, at the lowest counts.

With the switch on, every such choice now compares what the fit minimises: the function of the
curve whose slope at each point is −2 (y_obs − y_calc)/σ². It is the Poisson deviance above
1 count and within the 5σ rule, and goes on without a jump past either.

| Choice | Switch on, before → now |
| --- | --- |
| A stage kept or reverted; a re-fixed parameter kept free | wR → the misfit |
| Best of restarts: Prefit, Escape, the magnetic search | χ² → the misfit |
| Magnetic ranking: best start, groups within the noise, the zero-start test, the upper limit of a moment | wR and χ² → the misfit |

The page's notes that compare a group's wR with the nuclear-only fit's are not shown with the
switch on. With it off, wR and χ² decide as before.

## The switch

| Surface | |
| --- | --- |
| Powder page | the box "weights from the calculated curve", over the parameters, with a "?" (the 5σ rule, raw counts only). Greyed on data that are not raw counts. The last result goes when it changes; the History records it |
| Copilot | `set_weights`, which always asks the user; `get_state` names it while it is on |
| MCP | `calculatedWeights: true` in `build_refinement`, which puts it in `profile`; it and every tool given that profile refuse it, with the reason, on data that are not raw counts |
| Project file | `profile.calculatedWeights`; absent is off, so an old project opens as it was |
| Report | a row "Weights" and a note, while it is on |

It is one field of the powder profile, which every fit and every reader of wR already gets.
It stays when the model, a setting, the instrument or the bank changes, and goes with new
data. Off, three patterns (the demo with noise, as low counts, and with its magnetic model)
gave the same as main in every digit: the page's fit, MCP's fit of one and of two phases, wR,
GoF, R_wp′, the ranking and, for the two that could be sampled, the posterior.

## Where it applies

**Raw counts only**: whole numbers without errors, or errors of √y at every point.
√y is judged to half a unit in the last decimal of the σ values, and whole σ must be √y exactly.
The precision is read from the σ values themselves, as the most decimals any σ in the column
shows. A σ column whose values all end in 0 at the last printed place is therefore judged one
decimal coarser. A tiny file (counts 1, 1, 4, 4, 2 with σ 1.00, 1.00, 2.00, 2.00, 1.40) can then
pass as raw counts, and a column printed 100.00… is read as whole numbers and refused. Real
files of hundreds of points show their full precision. Keeping the printed decimals is left for
the MATERIA audit. That is accepted as a limit (the
owner's decision D-92, 2026-12-23).

`pointSelection.ts` reads a pattern as counts for its zeros by the median
of σ²/y, which one odd σ passes: five points of 100 counts with σ 10, 10, 10, 10 and 100 were
taken, and the last would have weighed 100 times more than its file says. Elsewhere, in a pattern divided by a spectrum or with its
background taken off, y_calc is not the variance, and the
switch is refused. No bundled example is raw counts.

One function, `curveSigma`, gives the σ for a curve, and every reader has it. With the switch on:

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

`core/refinement/calculatedWeights.test.ts` (12 tests) for the weights,
`core/refinement/calculatedWeightsGuards.test.ts` (35) for the choice between two fits and what raw counts are,
`app/calculatedWeightsSwitch.test.ts` (14) for the switch on each surface. Known answers that need none of this
code: a constant fitted to counts is their plain mean; with a free scale the calculated counts sum
to the observed ones; the means the counts were drawn from.

The suite with an independent MnWO₄ generator (`momentSequenceBias.test.ts`) was run once with
the weights always on. The settled moment was 4.20 µB as before (true 4.2; the joint fits of 8
seeds average 4.1986 on both). Its numbers for **one fit with the magnetic intensity not yet
modelled**, low by design, moved from 4.064 to 4.058 µB, 0.4 esd. With the switch off they are
main's, and no pinned value of the suite is changed.

## What changes for users

- Nothing, until the switch is on. Then refine again: at a few counts per point the
  background, and the scale and B with it, can move by more than their errors.
- With it on, the GoF of a right model at 1 count and more is near 1; it reads 0.74 at 1 count
  with it off. A wR with it on and one with it off cannot be compared.
- FullProf and GSAS-II weigh by the observed counts, also in the bundles MATERIA writes. The
  bundle's README says that MATERIA did not, and its CIF names the weights of its wR and GoF.

## Not checked

- A real low-count pattern.
- Hamilton's test on the deviance in place of χ². The two are distributed alike but for counts of a few or fewer.
- The MnWO₄ suite again since the floor became 1; its background is far above 1 count.
