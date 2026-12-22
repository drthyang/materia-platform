# The per-reflection tools name a satellite (task 034)

Found by the reviewers of #276 and #284. The Copilot's `reflection_equivalents`,
`omit_reflections` and `keep_reflections` took whole indices only (`agent/tools.ts`: each index
`z.number().int()`), so a satellite, whose indices in the nuclear cell are H + k, could not be
named: not looked at against its equivalents, not left out, not kept.

## What changed

- **The schemas** take any finite index: a satellite at its indices in the nuclear cell, as the
  file writes them (1 0 0.3333).
- **The match** (`agent/scTools.ts` `matchFile`): a typed satellite is the file's own within
  0.001 in each index (0.333 for 0.3333; `INDEX_TOLERANCE`, the tolerance that tells a satellite
  from a line), the nearest, the requested batch first; only the satellite itself, or its Friedel
  mate −H where the file holds no H, which the answer says ("1 0.5 1 is not in the file: its
  Friedel mate -1 -0.5 -1 is taken"). Whole indices as typed. What is omitted, kept or shown is
  the file's own indices.
- **A satellite not in the fit** (no magnetic model on the page): `omit_reflections` says "no
  measurement … in the fit: the satellite is in the data, and in the fit only once a magnetic
  model is applied on the page"; one the file does not hold: "no measurement … in the data: the
  file has no such satellite, nor its Friedel mate (…)".
- **The descriptions** (model-visible), word for word as they now stand:
  - `reflection_equivalents`: "Single-crystal page only. Whole indices: every measurement of the reflection and of its symmetry equivalents (the Laue class): its batch (run, orientation) and wavelength when the file gives them, Fo² with σ, Fc², (Fo² − Fc²)/σ and the extinction factor y, and how far each lies from the equivalents' median (robust to the one that failed). Before leaving a reflection out, this tells a measurement that failed (one far from its equivalents, which agree with Fc²) from a misfit of the model (all of them off the same way). A satellite, at its indices in the nuclear cell as the file writes them (h + k: 1 0 0.3333; typed to fewer decimals, the nearest of the file's within 0.001): its equivalents are itself and its Friedel mate −H alone (typed H that the file does not hold is taken as −H, and the answer says so); each measurement with Fo² and σ, under a magnetic model with Fc², its distance from Fc² and, where both are measured, from the other (with only one other measurement, a disagreement does not say which of the two failed); its nuclear-class relatives in the data listed apart as related, not equivalent, and not compared (the magnetic structure need not keep that symmetry). Without a magnetic model a satellite in the data is said to be out of the fit."
  - `omit_reflections`: "… by their indices (whole, or a satellite at its indices in the nuclear cell, as the file writes them (h + k: 1 0 0.3333): typed to fewer decimals, the nearest of the file's within 0.001, in the batch given first; a satellite is matched only to itself, or to its Friedel mate −H where the file holds no H, which the answer says) and batch, as SHELXL's OMIT h k l: …"; its
    `omit`: "Measurements to leave out, by the file's own indices (a satellite's as the file
    writes them)".
  - `keep_reflections`' `reflections`: "The failed measurements to keep, by the indices
    failedMeasurements gives (a satellite's as the file writes them)".
  - The schemas: each index `{"type": "number"}` (was an integer).

## Evidence

`agent/satelliteTools.test.ts`: the schemas take 0.3333 and refuse Infinity; `fileIndices`
matches 0.333 to 0.3333, not 0.332, and −1 0 −0.333 to 1 0 0.3333 through P −1; `omitPlan`
omits 1 0 4.3333 typed 4.333 and restores it; a satellite not in the fit is refused with the
reason. On `main` 3a29bc76 every one of the three schemas refuses 1 0 0.3333 (the other
tests need the functions this change adds). The model-text snapshots change in these
three tools only. `toolScope.test.ts`'s bound on the PDF scope's share of every tool's
text is 0.36 now (it was 0.35; the share is 0.3502): the PDF scope did not change, the whole
shrank (the three schemas lost their integer bounds).

## Fix round 1 (2026-12-22)

Codex: blocker (item 1); Claude: none. Reproduced first at `a0b0181c`: the project with an omitted
satellite refused on reopening ("workspace.omitted[0].l: expected an integer, got 0.3333"), the
first row in tolerance taken (0.3336 → 0.3333 beside 0.3337), 0.3343 refused against 0.3333, and
the omitted satellite kept after the model went. `agent/satelliteRound1.test.ts` (P 2₁, k = (0,
½, 0), invented):

| Item | Now |
|---|---|
| 1 | A project stores a satellite's indices as finite numbers (`core/project/validate.ts`): saved and reopened with an omitted satellite, merged and unmerged, the omission back on the page |
| 2 | The nearest of the file's rows within 0.001 in each index (inclusive, 10⁻¹² for the binary), the requested batch's rows first; two equally near refused: "1 0 0.3336 is as near to 1 0 0.3333 as to 1 0 0.3339 in the file: name the one meant by the file's own indices" |
| 3 | `reflection_equivalents` on a satellite in the file with no magnetic model: "In the data, and out of the fit until a magnetic model is applied on the page: without one a satellite has no calculated intensity and is not fitted." (the live state now carries the file's satellites, `satellitesInFile`); one the file does not hold: "Neither it nor its Friedel mate −H is in the data (a satellite is matched to nothing else)."; `omit_reflections` under a model, of a satellite not in the file: "no measurement … in the data: the file has no such satellite, nor its Friedel mate (…)" |
| 4 | The descriptions say what the tools give for a satellite (below, word for word) |
| 5 | Whole indices are taken as typed, as on `main`: a typed −1 1 4 is named −1 1 4 |
| 6 | A satellite omitted under a model goes when the model goes (as omissions go when the merge or the data change): no "omitted by hand" for it. `merge.ts`'s `canonicalKey`, which compares exact strings, no longer meets a satellite in these tools (they key a satellite by its Friedel pair, `equivalenceKey`); merging satellites by the nuclear class does not arise (under a model they stay as measured, without one they are not fitted) |
| 7 | The owner's decision: a typed satellite matches only itself and its Friedel mate −H; `assess_refinement` compares a satellite only with its Friedel mate (its other batches' measurements of itself too); `reflection_equivalents` lists the nuclear-class relatives as `relatedNotEquivalent`, not compared. Whole-index reflections as before. On the round's crystal, (1, ½, 1)'s pair and its relatives (−1, ½, −1), (1, −½, 1) are told apart |

`reflection_equivalents`' description at fix round 1, word for word (as it stands now: "What changed" above):

> Single-crystal page only. Whole indices: every measurement of the reflection and of its symmetry equivalents (the Laue class): its batch (run, orientation) and wavelength when the file gives them, Fo² with σ, Fc², (Fo² − Fc²)/σ and the extinction factor y, and how far each lies from the equivalents' median (robust to the one that failed). Before leaving a reflection out, this tells a measurement that failed (one far from its equivalents, which agree with Fc²) from a misfit of the model (all of them off the same way). A satellite, at its indices in the nuclear cell as the file writes them (h + k: 1 0 0.3333; typed to fewer decimals, the nearest of the file's within 0.001): its equivalents are itself and its Friedel mate −H alone; each measurement with Fo² and σ, under a magnetic model with Fc², its distance from Fc² and, where both are measured, from the other; its nuclear-class relatives in the data listed apart as related, not equivalent, and not compared (the magnetic structure need not keep that symmetry). Without a magnetic model a satellite in the data is said to be out of the fit.

`omit_reflections` at fix round 1: "(whole, or a satellite at its indices in the nuclear cell, as the file writes
them (h + k: 1 0 0.3333): typed to fewer decimals, the nearest of the file's within 0.001, in the
batch given first; a satellite is matched only to itself or its Friedel mate −H)".

One earlier test changed with item 7: `app/satellitesUnmerged.test.ts` ("5: reflection_equivalents
on a satellite under the model") now expects the pair and the new reading.

## Fix round 2 (2026-12-22)

Both reviewers: blocker (item 1). Reproduced first at `4befe075`: H and −H both in the file
refused every request ("1 0.5 1 is as near to 1 0.5 1 as to -1 -0.5 -1"); loading another
structure kept the satellites' omissions; merged, a failed satellite was not compared; the old
words. `agent/satelliteRound1.test.ts`, "pull request 298, fix round 2":

| Item | Now |
|---|---|
| 1 | H itself where the file holds it; −H only where it holds no H, and the answer says so (read, omit, restore, keep); a tie only between rows near the same image |
| 2 | Loading another structure lets the satellites' omissions go with the model, as removing the model does |
| 3 | A satellite kept as measured under a merged fit is compared with its Friedel mate as unmerged: H at Fo²/Fc² 0.001 in batch 1, −H on Fc² in batches 2 and 3 is a failed measurement both ways |
| 4 | "the model can make a satellite's nuclear-class relatives unequal" (`satellites.ts`); the comparison names "its other measurement(s)" and "its Friedel mate" apart; the coordinator's decisions: a satellite with one other measurement is not called failed ("they disagree, and one other measurement cannot settle which of the two failed"), and typed H with only −H takes −H and says so, both in the description |

## Re-checks of round 2 (2026-12-22)

H or −H is decided on the whole file, and only then looked for in the list a tool searches (the
omitted, the failed, a batch), which refuses with the true reason: restoring H where only −H is
omitted, "1 0.5 1 is not omitted — omitted: -1 -0.5 -1"; keeping H where only −H failed, "1 0.5 1
is not on the failed list …"; omitting H in a batch that holds only −H while H is in another,
"no measurement 1 0.5 1 in batch 2 in the data (it was measured in batch 1)" (the coordinator's
decision). The three fail at `accdb18a`. The quotes above are `tools.ts`'s own; `main` merged.

## Checks of the last touch (2026-12-22)

Which image (H or −H) is in the file is decided by presence on the whole file, then the nearest
row within the requested batch: a named batch resolves a near-tie (0.3333 in batch 1, 0.3339 in
batch 2: 0.3336 typed for batch 1 takes batch 1's row; with no batch named the tie is refused,
naming both). A refusal after the Friedel mate was taken says so, as a success does: "no
measurement -1 -0.5 -1 in batch 2 in the data (it was measured in batch 1) (1 0.5 1 is not in the
file: its Friedel mate -1 -0.5 -1 is taken)". Both fail at `65c6d4ae`. `main` merged.

## What changes for users

The Copilot can look at, leave out or keep a satellite's measurement on the single-crystal page
under a magnetic model. Nothing else changes.
