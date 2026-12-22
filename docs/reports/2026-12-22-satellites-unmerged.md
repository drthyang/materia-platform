# Satellites unmerged under a magnetic model

Task 023. The owner, 2026-12-21: "yes, leave satellites unmerged with a magnetic
model". With a magnetic model on the page, "Merge equivalents" merges the nuclear
reflections and leaves the satellites as measured, and the page says so.

## What changed, and why

On `main`, merging grouped satellites by the nuclear Laue class and left out those its
absences forbid. Neither is the magnetic structure's symmetry:

- **Unequal satellites averaged.** Invented P 2₁ (b unique), Mn on a general position,
  k = (0, ½, 0), moment (3, 1, 0.5) µB: (1, ½, 1) and (−1, ½, −1) are nuclear-equivalent
  but not magnetically. Merged on `main`, the moment fitted to data without noise is
  2.978 instead of 3.000.
- **Satellites dropped as absences.** P 2₁'s 0k0 rule (k odd) removed (0, 1.5, 0), a
  satellite the model gives intensity.

Now `mergedDataset(…, { satellitesApart })` merges the nuclear reflections alone and
keeps every satellite row as it was loaded (each measurement, repeats of the very same
index included: nothing about satellites is averaged). The merge records the number kept
(`merged.satellites`).

## Every place that merges or reads the merged set

| Place | Now |
| --- | --- |
| The fitted set (`fittedSet`, the page) | satellites as measured under a model |
| The set with satellites (`measuredDataset`: exports, Refine moments, the supercell panel) | satellites as measured, with a model or without |
| R_int, R_σ, unique, redundancy (`merge`, the page's strip) | of the nuclear reflections only, merged under a model |
| The Validation view | reads the same `merge` and fitted set |
| The CIF | writes no merge figure (no `_diffrn_reflns_*` item); its values are the fit's |
| The report | a "Satellites" line with both counts |
| The Agent: `merge_equivalents`, `get_state`, `reflection_statistics`, its per-reflection reading | the same rule and the same sentence; R_int by shell and the data reading of the nuclear measurements; a satellite row "kept as measured" |
| MCP | has no merge of its own; `merge_magnetic_supercell` takes the rows it is given |
| A saved project merged under a model | `reopenMergedSatellites.ts`: the stored fit is shown only if its R factors are those of its parameters on the reflections fitted now (the shared check of #275 and #278) |

Without a model the fitted set is bit-identical (satellites take no part, #278); with
merging off nothing changes. Without a model and merged, the set with satellites (the
exports, Refine moments, the supercell panel) does change, by the owner's decision that
satellites are never averaged by the nuclear class: on this file's data main gave them 87
merged satellites of the 180 measured, and now all 180 as measured; on the reviewers'
file the `.int` export goes from 2 rows to 4.

## Model-visible text, word for word

- Page, report ("Satellites"), `get_state` (`satellitesMerged`): "Merged under the magnetic
  model: the N nuclear measurements are merged into M reflections, and the S satellites
  are kept as measured, since the nuclear Laue class and absences are not theirs: the
  model can make one equivalent of a satellite unequal to another."
- `merge_equivalents`, appended to its result: "; the S satellites are kept as measured,
  since a magnetic model is applied and the nuclear Laue class and absences are not theirs".
- `get_state`'s merge text, appended: "; the S satellites kept as measured under the
  magnetic model".
- Per-reflection reading of a satellite: "a satellite, kept as measured under the magnetic
  model".
- On opening a project: "The fit saved in this project is not shown: its R factors are not
  those of its parameters on the reflections this page fits. Merged under the magnetic
  model, the S satellites are kept as measured now; a version before 2026-12-22 merged them
  by the nuclear Laue class and left out those its absences forbid. The parameter values
  are as saved: refine again. The file is not changed until you save it."

## Evidence

The known answer: data made from the model itself (F² exactly as the model gives them,
σ = 1 % + 0.01), so the moment must come back as (3, 1, 0.5) µB. `satellitesUnmerged.test.ts`
(CI runs it):

| Claim | Test | On `main` |
| --- | --- | --- |
| No satellite averaged or left out; (0, 1.5, 0) kept; the nuclear reflections merged | "the satellites stay as measured" | fails: 87 satellite rows of 180 |
| The known moment from merged data as from unmerged | "the known moment …" | fails: 2.978 for 3.000 |
| Page, report and Agent say so with both counts | "the page, the report and the Copilot say so" | fails |
| R_int, counts and the Agent's reading of the nuclear reflections only | "R_int, the counts …" | fails |
| Without a model, the satellites the exports and moment fits take as measured | "without a model, the satellites …" | fails |
| Without a model or merging off: the fitted set as before | "without a model, or merging off" | passes (the identity guard) |
| A saved fit judged by its R factors | "a project saved merged …" | fails |
| Two projects saved by `main` 045d8d33 with the model on (`fixtures/satellitesUnmerged`, written by this file's crystal and data): merged, its fit (wR 0.84 %, the satellites averaged) not shown, the values as saved; unmerged, its fit (wR 0.00 %) shown | "projects saved by main …" | — (files written by `main`) |

One earlier expectation changed: `satellitesRound2.test.ts` item 5 expected Refine moments,
merged, to fit "merged into 4"; it now fits the 8 satellites as measured.

## k = 0: measured, not built

A k = 0 model puts the magnetic intensity on the nuclear peaks, which merge by the nuclear
Laue class. Invented crystals, data from the model, noise of σ = 3 % + 1 where given:

| Crystal | Model | Merged by the nuclear class |
| --- | --- | --- |
| P 2₁, P 2₁2₁2₁, P −1 | the moment the nuclear group's operations carry (one per orbit) | the same moment as unmerged (3.2016 µB, without noise and with) |
| P 2₁ | magnetic group P 1 (each Mn its own moment) | 3.202, 2.518 → 3.045, 2.654 µB without noise |
| P 2₁2₁2₁ | P 1 | 3.202, 2.518, 2.449, 0.866 → 3.077, 2.974, 1.490, 1.025 µB |
| P 1 2/m 1 | P 1 | 3.202, 2.518, 2.449, 0.866 → 3.654, 2.081, 2.122, 0.710 µB |

So merging by the nuclear class is exact while the magnetic group keeps every nuclear
operation, and biased (by up to 1 µB here) when the model is of lower symmetry. For the
owner: merge such data by the magnetic Laue class, or not at all.

## Checks

Whole-project `npx tsc -b --noEmit` 0 and `npm run lint` 0. 228 related test files
(the Agent, satellites, merging, single crystal, reports, magnetic, workflow, diffraction,
ui, and #281's and #283's): 1800 passed, 0 failed. The full suite runs on CI.

## Review round 1

Codex: BLOCKER; Claude: no blocker. Each item reproduced first: the four tests
"review round 1" in `satellitesUnmerged.test.ts` all fail at `feb3c1d5`.

| Item | Before (feb3c1d5) | Now |
| --- | --- | --- |
| 1. Satellites in batch 1, nuclear reflections in batch 2 at 3 times its scale, held | the merge dropped batch 2's labels: the moment 1.732 for 3 (√3 off) | the nuclear reflections of one batch keep its label; merged gives (3, 1, 0.5), as unmerged |
| 2. A fit stored on fewer observations, with the same R and wR (zero-intensity satellites main left out as absences) | kept, without a note | not shown, with the note: the shared check counts the observations both ways (`storedFitDistance`'s `fewerToo`, used here only) |
| 3. The Copilot's R_int and counts | `merge_equivalents` gave the R_int of the set before the merge, satellites in; `reflection_statistics` gave "measured" with the satellites beside nuclear unique and redundancy, its shells' n adding to both | with a model on, R_int, R_σ, redundancy and the counts are the nuclear reflections', before merging and after, the satellites counted beside ("satellites": N); `merge_equivalents`: "N nuclear measurements merged into M reflections …; the S satellites are kept as measured …" |
| 4. The R_int by shell (the Validation view, its checks, the Copilot) | a shell of satellites alone showed an R_int (28.26 % in the reviewer's case) | of the nuclear reflections alone (`rIntNuclearOnly`) |
| 5. Without a model, merged: the export and Refine moments | (as above) | accepted by the coordinator as the owner's decision; stated above, with the counts |

## Review round 2, the last

Codex: BLOCKER; Claude: no blocker. No reviewer sees this round: every case is listed
with its result. The five tests "review round 2" in `satellitesUnmerged.test.ts` all
fail at `0488ce38`.

| Item | Case | Before (0488ce38) | Now |
| --- | --- | --- | --- |
| 1 | Satellites in batch 1, nuclear batch 2 held at 4; model off, merge, model on | `bscale_2` 1 and a stale `bscale_1` 0.25: the moment refits at half | `bscale_2` 4, held; the moment (2.7, 1.1, 0.6) refits |
| 1 | The same in the orders merge → off → on; off → merge → on → unmerge; merge → off → unmerge → on; off → merge → unmerge → on → merge | (the same loss) | `bscale_2` 4, held, in each |
| 2 | One zero-intensity satellite at 0k0 that main left out as an absence; same R and wR | the stored fit kept (the tolerance admitted one observation) | not shown: with σ weights the count is told exactly (half an observation); a weighting scheme keeps the tolerance |
| 3 | A nuclear pair measured 100(2) and 120(2), merged | the page's shell R_int read the merged rows (17.1 % where the measurement gives 15.0 %) | each shell's R_int is that of the nuclear measurements as loaded in its d range, checked against an independent merge |
| 4 | Model on, merging off: get_state, reflection_statistics, the report | the scope and the satellites missing from get_state and the report | all three: "of the nuclear reflections only: the S satellites are not averaged by the nuclear Laue class" |
| 5 | `reflection_equivalents`' reading on a satellite under the model (the tool's schema takes whole indices, a task of its own) | median and scatter of satellites the model makes unequal (52.6 σ), "equivalents agree to their σ" | each against its own Fc², and the reading below |

Item 1's cause: merging reflections all of one batch gives them no number (#275's rule
for a file of one batch, kept), so the page's batch rows lost track of batch 2 when the
model was off. The page's batch bookkeeping now takes a merged set's lone batch from the
measurement it came from (`batchesNamed`); the fit is not given it.

New strings, word for word:
- Scope (get_state `merging.scope`, reflection_statistics `reflections.scope`, the
  report's Merging row and R int hint): "of the nuclear reflections only: the S satellites
  are not averaged by the nuclear Laue class".
- `reflection_equivalents` on a satellite under a model: "A satellite under the magnetic
  model: these are related by the nuclear Laue class, which the magnetic structure need not
  keep, so they are not equivalents and are not compared with each other; each is compared
  with its own Fc²."

Checks: whole-project `npx tsc -b --noEmit` 0, `npm run lint` 0; 228 related test files,
1809 passed, 0 failed (#275's `mergeWithinBatch.test.ts` among them). Full suite on CI.

## Not done

- k = 0 is unchanged: a model that adds to the nuclear peaks still merges them by the
  nuclear Laue class.
- Not opened in the app.
