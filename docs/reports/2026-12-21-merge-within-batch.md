# Equivalents merge only within a batch

2026-12-21 · follows #271. The owner's decision: "Keep batches separate."

## What was wrong

A SHELX file in batches has a scale for each. Merging averaged across them before
those scales were known: 100 in batch 1 and 140 in batch 2 became 120. The batch
rows left the fit, and came back at 1, held, when every measurement was fitted
again.

An invented crystal, 30 noisy sets: batch 2 is 1.4 times batch 1 and has the low
angles alone. Mean (scatter over the sets), merged, the scales and B's refined:

| | Truth | Before | Now |
| --- | --- | --- | --- |
| overall scale | 30 | 30.19(14) | 29.99(9) |
| batch 2 scale | 1.4 | no row | 1.400(5) |
| B(Mn) | 0.4 | 0.426(21) | 0.399(16) |
| B(O) | 0.7 | 0.724(22) | 0.697(15) |
| GooF | | 0.99, which looks good | 0.92 |
| reflections fitted | | 237 | 276 |
| batch 2 scale after merging and unmerging | 1.4 | 1, held | 1.400(5), free |
| R_int | | 6.3 % | 1.2 % |

A merged σ is the larger of the propagated one and the pair's spread, so a merged
set's GooF is a little under 1 with one batch too.

## Where equivalents are merged or paired

One rule, in `mergeEquivalents` and `batchKeyOf` (`core/diffraction/merge.ts`).

| Place | Now |
| --- | --- |
| The page's merge, and the fit on it (`mergedDataset`) | within a batch; each reflection keeps its batch |
| R_int, R_σ, redundancy, the unique count: page, Validation tab, report, `get_state`, `reflection_statistics` | within a batch, and said so |
| Each resolution shell's R_int | within a batch |
| Parsons' quotients (the Flack x) and the model's Bijvoet spread | both sides of a pair in one batch |
| The absences and ⟨\|E² − 1\|⟩ | merged and normalized within a batch; a reflection in two counts in each |
| Yeates' H-test for twin laws | pairs of one batch |
| A merged reflection's outlier against the measurements behind it | those of its batch |
| The `.int`, GSAS-II and FullProf exports of a merged set | the merged reflections; the batch numbers are not in those formats, as each already says (#271) |
| The supercell panel | takes the page's set, merged or not, with its batches; its satellites were never merged as equivalents |
| `mergeToMagneticSupercell` (panel, MCP) | puts two files together and averages nothing: unchanged |
| A reflection against its equivalents (`reflection_equivalents`, the outliers' reading) | compares, does not merge; each batch's numbers over its scale (round 1) |

- **A twin law** plays no part in what merges, as before.
- **Reflections with no number beside others with one** (projects saved before #271)
  are a batch of their own.
- **Time of flight** is unchanged. Its runs come from the data reduction on one
  scale, are never merged for the fit, and their R_int compares them.

## What a user will notice

- Merging and unmerging (the Agent's `merge_equivalents`; the page has no button for
  it) keep the batch scales, their values and whether they are free.
- Under the statistics, for a file in batches: "R_int and the redundancy are of
  equivalents measured in the same batch (batches 1 and 2). Measurements in different batches are not compared: their scales can differ."
- **Where every equivalent is in a run of its own**, nothing merges and there is no
  R_int: the page, the Agent and the report say so. That holds too for a file whose
  runs the data reduction has already put on one scale.

## Review round 1

1. **A project saved merged before opened with the old fit**: other reflections, the old
   esds and "converged". It opens without the fit and says why and what to do
   (`src/app/reopenMergedFit.ts`); the values stay, and the file is not rewritten. It is
   recognised for certain: today's merge gives the batches scale rows, the old one
   saved none. Where a batch has no number (saved before #271) there is no row either
   way; the number of reflections fitted then tells, from χ² and the GooF. With distance
   restraints that count is too high, and an old fit can be taken for a new one.
   Back and the History menu take the step as it opens (#277, part of this branch).
2. **⟨|E² − 1|⟩ mixed batches of different scale**: a perfect twin at scales 1 and 3 read
   0.68, now 0.53 as either batch alone. Each batch has shells of its own; one of fewer
   than 50 reflections is left out where another has more. A forbidden reflection is
   compared with the allowed ones of its batch.
3. **Outliers of merged data with a magnetic model** read "no measurement behind it": the
   rows carry their batch now, in the validation verdict too.
4. **A batch the merge leaves without reflections** (absences alone) lost its scale. It
   comes back with it, free or held. The next batch leads meanwhile, on the overall
   scale, so every calculated intensity stays. A project saved while merged does not
   hold the set-aside row.
5. **Smaller**: `reflection_equivalents` divides each batch by its scale before it
   compares; the Agent and the page count the same Bijvoet quotients; reflections
   without a number beside a batch are named, with "load it again"; "unique" is the
   number of different reflections, 323 and not 646; the Validation tab's rows carry
   their batch, so its input is no longer a new list at each render.

## Review round 2

1. **Which stored fit is an old one** is decided from the fit, not from a count. A saved
   batch scale row means a fit of today's merge; the same rows both ways (batches with
   nothing in common) mean either merge's fit is of these reflections; two numbered
   batches without rows mean an old fit. Otherwise (a missing batch number) the stored
   parameters' R, wR and R_exp are worked out again on the page's reflections, merged
   within a batch and across batches (`storedFit.ts`, for #278 too): the fit is kept
   where they are its own, to 1e-3. Under a range, a weighting scheme, a restraint or an
   omission that is exact. **Under the σ filter it is not**: the filter chose against the
   model the fit started from, which a project does not keep, and the two sets are 0.1 to
   0.7 apart. The fit is then not shown, and the notice says that it cannot be told.
2. **Batches all too small** for a mean of their own (30 of 5, 100 of 1) gave "look for
   twinning". They read "too few reflections in any one batch to read".
3. **`reflection_equivalents`** takes a tied batch scale at its tie's value.
4. **A batch of absences alone, merged, saved, opened, unmerged** comes back at 1 and held:
   the scale set aside is not in the project file (`LIMITATIONS.md`).
5. **Time of flight chosen as the probe** of a constant-wavelength file: the page, the Agent
   and the shells now all go by the probe chosen.

## Evidence

- `src/app/mergeWithinBatchReview.test.ts` (17 tests; round 2 added 6, which fail on
  its reviewed head `fa004632`).

- `src/app/mergeWithinBatch.test.ts` (14 tests; 11 fail before the change): the two
  cases of the reviews, the switch, a saved project, Friedel mates, a twin law, the
  scale and B's from 30 noisy merged sets (rms pull 0.7 to 1.35), the supercell
  panel, each statistic, and the words.
- **Files with one batch or none are bit for bit as before**: 120 pages (centric and
  not, merged and not, twinned, fitted), each with its rows, merge, comparison,
  report and the Agent's readings; and 8 of time of flight with three runs.
- In the app: a merged project of two batches opens with batch 2 at 1.4031, free, and
  refines to 1.4032 ± 0.0039; R_int 1.26 %.
- Changed expectations: two tests of `hklBatches.test.ts` that recorded the old merge
  (one now expects the batches kept; the other, of the old warning, is gone), the data
  of one in `scTools.test.ts`, whose three equivalents were each in a batch of its
  own, and the two snapshots of the Agent's text.

## Not done

- Merging across batches once their scales are refined.

## Checks

`npm run lint` and `npm run build` are clean. `npm test`, with #272 and #277 merged in:
527 files passed, 42 skipped; 5150 tests passed, 404 skipped; 0 failed.
