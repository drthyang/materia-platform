# 2026-12-21 · Satellites in a nuclear fit

## What was wrong

The owner's decision: leave satellites out of the nuclear-only fit, and say how many.

The single-crystal kernel kept h, k, l as integers, so a satellite's index was cut:
(1, 0, 1.5) had the intensity of (1, 0, 1), but for the smaller form factor and
displacement factor of its own angle. Without a magnetic model the page fitted every
reflection of the file, so satellites went into the scale and the structure. An
invented crystal of 310 reflections and 62 satellites:

| | Truth | Before | Now |
| --- | --- | --- | --- |
| scale | 20 | 16.98(87) | 20.01(6) |
| B(Mn) | 0.5 | 1.30(30) | 0.493(18) |
| B(O) | 0.8 | 0.28(22) | 0.791(14) |
| wR2 | | 37 % | 2.3 % |

## What changed

- **The kernel** (`scKernel.ts`) gives F = 0 and ∂F = 0 at a satellite. The same function
  runs in the main thread and the workers; the GPU kernels take the powder page's
  generated, whole indices only.
- **The page** without a magnetic model fits, merges, filters and counts the other
  reflections. A line under the statistics says how many are left out and why, and
  so do the report, `get_state`, `assess_refinement` and the CIF's
  `_refine_special_details`; the CIF's reflection count is of those fitted.
- **What still has them**: a fit with a magnetic model; the magnetic step's Refine
  moments and ranking before any model is applied, which says so; the supercell panel;
  the `.int` exports.
- **A batch of satellites alone** has no scale row without a magnetic model and is not
  the reference: the next batch leads. Its scale is set aside and comes back with the
  model, every batch's absolute scale k·k_b kept across the switch (as when a merge
  leaves a batch of absences out, #275).
- **The last fit goes** when a model comes or goes on a file with satellites: it is of
  other reflections.
- **A file of satellites alone** says that there is nothing nuclear to fit.

**The tolerance is 0.001.** A cell transformed with rounded coefficients gives 0.9999 or
1.0001; such an index is read as the whole number, everywhere on the page. The kernel cut
0.9999 to 0. An incommensurate satellite that close to a line, a k of 0.001 or less, is
taken for the line. The magnetic fit used 0.000001 and has the same tolerance now, so a
nearly whole index has its nuclear intensity there too.

The tolerance is on the index, not relative to it: a satellite is k from the line at any
order. A rounded transformation's error grows with the index instead. With 0.3333 for
1/3, the index 33 gives 10.9989, 0.0011 from 11, which is read as a satellite and left
out of a fit without a model. Such a file shows a count of satellites under the
statistics where it should have none; that count is the sign to look for
(`LIMITATIONS.md`).

## Other places that round or cut an index

| Place | A satellite there |
| --- | --- |
| Merging, equivalents, Friedel mates, Bijvoet quotients | grouped by its exact indices under the nuclear group. Without a model the satellites are left out before the merge. **Under a magnetic model this is not right**: the model can make a satellite and its nuclear equivalents unequal, and the merge averages them. Not changed here: the owner's task, after this one |
| Systematic absences (`isReflectionAbsent`) | **asked for the group's absences**: merging under a magnetic model drops (0, 1.5, 0) in P 2₁. Not changed here (see below) |
| ε in ⟨\|E² − 1\|⟩ (`reflectionStatistics.ts`) | rounded: with a model its satellites get a neighbour's ε, and count in the statistic |
| Twin laws (`domainIndices`) | transformed exactly |
| The `.int` export | rounded: (1, 0, 0.5) as (1, 0, 1). [#276](https://github.com/drthyang/materia-platform/pull/276) |
| SHELX HKLF 4 in the GSAS-II bundle | rounded. #276 refuses such a bundle |
| Omitting a reflection by hand (`h k l`) | whole indices only: a satellite cannot be omitted alone |
| Supercell panel | n·h, whole in the supercell: right |
| `singleCrystalIntensity` (an older helper, since removed) | evaluated between the lattice points; 0 now |

## Saved projects

A version before this one fitted a file's indices that are not whole numbers cut toward
zero. Whether a stored fit of a project saved without a magnetic model is of the
reflections the page fits now is told by its own R factors (`storedFit.ts`, as for a
project merged across batches, #275): its parameters are put on the page's reflections,
and R, wR and R_exp are worked out again.

- **Within 0.1 % of the stored ones** (a relative difference of 0.001: a stored R of
  5.000 % is matched by 4.995–5.005 %), **and no more observations** than the page
  fits, read from its R_exp: the fit stays, whatever the file holds. A project
  whose satellites were all outside its resolution range is one.
- **Otherwise** it is not shown. The notice says that its R factors are not those of its
  parameters on the reflections the page fits, which is what was found. It counts the
  reflections within the fit's omissions and range that the page reads otherwise than
  cut (satellites, left out; indices within 0.001 of whole numbers, read as those
  numbers), and gives the first as the earlier version cut it. It does not say which
  version made the fit, which cannot be told. With none such, it says only the first
  sentence.
- A fit made now carries its note (`methodNote`) and is not judged again; whole indices
  are read as before, and their fit is not judged at all.

The earlier version's own reading cannot be worked out again to test the other side:
its kernel cut the indices of the phase but took the form factor and the displacement
factor at the reflection's own angle. With the σ filter on, a fit can be cleared though
it was right (`LIMITATIONS.md`). Back needs
[#277](https://github.com/drthyang/materia-platform/pull/277), which compares the page
with a step as it opens.

## Review round 1

| Item | Before (reproduced) | Now | Test |
| --- | --- | --- | --- |
| 1. A stored fit judged by the file's satellites | A fit whose satellites were all outside its range cleared; the notice counted 128 satellites in the file where the fit had 62; a fit of indices within 0.001 of whole numbers, which `main` cut (2.9997 to 2, scale 5.1 for 20), kept | Judged by its own R and wR worked out again on the page's reflections; the notice counts the reflections in the fit's range that the page reads otherwise | `satellitesNuclearFitReview.test.ts`, projects written by `main` bfa4b29f in `fixtures/satellitesFit` |
| 2. A batch of satellites alone | As batch 1 it was the reference; as a later one its free scale, with no data, counted among the parameters | No row and not the reference without a model; the fit is that of the file without it, to the last digit; its scale comes back with the model | same file |
| 3. The Agent's "Refine moments fits them" | Said of satellites the resolution range leaves out | Counts those Refine moments fits | same file |
| 4. The tolerance at large indices | Not stated | Stated here, in `LIMITATIONS.md` and in `satellites.ts` | same file |
| 5. This report | "Recognised for certain"; merging "right" | As built; merging under a model is not right | — |

## Review round 2 (the last)

Every case of both reviewers, with what it gives now (`satellitesRound2.test.ts`, 16
tests, 13 fail at `efcb7118`; the projects of the old version were written by `main`
bfa4b29f into `fixtures/satellitesFit`):

| Item | Case | Before | Now |
| --- | --- | --- | --- |
| 1 | Satellites-only batch 1, nuclear batch 2; scale 7, batch 2 at 3, moment 2 µB; model off, then Refine moments | 1.15470 µB = 2·√(7/21): the satellites at scale 21 | 2 µB to 1e-6, after: model off; off then merged; merged then off; off, merged, unmerged; off, on, off |
| 1 | The supercell panel, after the model went | 1.15470 µB | 2 µB |
| 2 | Saved without the model, opened, the model applied | (21, 1) for (7, 3) | (7, 3): the batch's scale is a held row, bound to nothing, which a project keeps. No new field |
| 2 | A batch of absences alone, merged, saved, opened, unmerged (#275's limitation) | Its scale lost | (30, 1.28, 1.92) as before the merge |
| 3 | 50 satellites at F² = 0 that `main` cut onto absences of P 2₁: R and wR bit-identical, GooF 0.255 | Kept | Not shown: its R_exp shows 50 observations the page does not fit |
| 3 | A fit made now whose R_exp says one more observation, R and wR the same | Kept | Not shown; with none more, kept |
| 3 | 60 reflections and one satellite fitted by `main` | Not shown | Not shown. **Not reproduced as reported**: in my project, R moves by more than 0.1 % when the satellite leaves, so R and wR already tell it; the reported case (0.00055) is covered by the observation check above |
| 4 | Batch 1 of 12 satellites, batch 2 their equivalents and 60 nuclear; merged, fitted now, saved, reopened | Deleted, "Free batch 2 scale" for a row that does not exist | Kept |
| 4 | Three batches merged by `main` with 8 satellites | The counts of the whole merges (the reviewer's "(212, now 446)" where that version fitted 217); the satellites not said | "(123, now …)", 123 being what `main` fitted; then "Of the reflections in its range, 8 are satellites …" |
| 5 | P −1, 8 satellites in 4 Friedel pairs, merged | "fits 4 of them; … leave out the other 4" | "fits them, merged into 4." |
| 6 | `LIMITATIONS.md` | "within 0.001" | "to 0.1 % of their value (a relative difference of 0.001: a stored R of 5.000 % is matched by 4.995–5.005 %)" |

**How a stored fit is judged now** (`storedFit.ts`): R and wR to 0.1 % of their stored
values, and no more observations than the page fits. The count is read from its R_exp,
√((N − P)/Σw·y²), on the page's Σw·y²: a tie made or released after the fit only drops an
esd, so P now is at most the fit's, and an excess of N − P is observations the fit had.
R_exp is not compared as such.

**Still open**: whether a satellites-only batch's scale should be held by default, since
it trades against the moment size (asked of the owner); a project-file flag naming the
version that fitted (asked).

## The re-check of #275, carried here

#275 is merged; these change its code, which this pull request changes too.

| Point | Before (reproduced) | Now |
| --- | --- | --- |
| A fit made now, tied and released after it, dropped on reopening | R and wR the same, R_exp 0.3 % off: P is counted from the esds left | Stored fits are compared on R and wR (`storedFitDistance`): kept |
| A time-of-flight file with batches, read with the monochromatic probe, merged and saved by `main` | Kept (wR2 1.69 % saved, 12.11 % on the page, "converged"): the rule asked the file's radiation | The rule asks what the merge does, which keeps batches apart whatever the probe: not shown |
| The notice's counts | "(133, now 161)", the whole merges, with a resolution limit | "(85, now 113)", the reflections fitted |
| The twin test, pairs each side in another batch | "no acentric pair (h, R·h) measured above 3σ" | "no acentric pair (h, R·h) measured above 3σ in one batch: N pairs have their two sides in different batches, whose scales can differ, so the test does not compare them" |

What remains is in `LIMITATIONS.md`: with the σ filter on, a Refine that moved the cut; a
row tied, or a reflection omitted, after the fit. Each drops a fit that was right, with
a notice that says only what was found. `mergedFitRecheck.test.ts` shows both.

## Evidence

- `src/app/satellitesNuclearFit.test.ts` (14 tests, 13 fail before). The page opened,
  fitted, searched, filtered, merged and switched to X-rays gives the same to the last
  digit with the satellites in the file and without them.
- **Bit-identical to `main`**: 75 pages of whole indices (batches, time of flight, twins,
  merged, fitted), each with its rows, statistics, report, saved project, `.int`, `.hkl`
  and the Agent's readings; 60 pages with satellites under a magnetic model, half of them
  fitted, k = ½, ¼ and 0.217.
- In the app: the project of the table, written by `main`'s code, opens with the notice;
  reset and refined, it gives 20.013, 0.493 and 0.791, wR2 2.27 %.
- Changed expectations: two tests of `magneticStatistics.test.ts` whose page has
  satellites and no model, and the import of `isSatelliteIndex` in
  `fourierPowder.test.ts`.

## Not done

- The absences of satellites under a magnetic model, and the two statistics above: fits
  with a model were not to change.

## Checks

`npm run lint` and `npm run build` are clean. `npm test`: 525 files passed, 42
skipped; 5125 tests passed, 404 skipped; 0 failed.
