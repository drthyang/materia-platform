# 2026-12-21 · An edited value has no error bar

The owner's decision (2026-12-21): hide the error bar of a value changed by hand, and of
anything tied to it, until the next fit.

## What was wrong

After a fit, a value edited in the panel kept the fit's esd: B edited from 0.388 to 2.8
read 2.80(3), and the CIF wrote `Uiso 0.0355(4)`. Its tied rows did the same, and so did
what is computed from it. No page clears the last fit on an edit (its R factors stay on
screen, worked out again from the curves); the readers took the esd from the fit, or from
the row when the fit had none.

## The rule

A row is **edited since the fit** when its value is not the one the fit ended at (the
fit's own `parameters`), and so is every row that follows it through ties, chains and
combinations (`tieDependence`). Such a row has no esd of that fit, and nothing computed
from it has one. Rows that did not change keep theirs.

- It is read from the values, so it holds however the value changed: the panel, a reset,
  the Agent, values adopted from a boxcar step or a B-at-0 start, or an MCP caller that
  passes edited rows with the old result.
- Set back to exactly the fitted value, the row has its esd again.
- Back and Forward restore a step's values and its fit together: each step's esds.
- A project saved with an edited value is read the same way, since the saved fit keeps
  the fitted values.

`src/core/refinement/constraints.ts`: `editedSinceFit` (untied rows whose value moved,
and every row that follows one: a tie made after the fit gives the leader's value and
esd, as before); `shownEsds`, `esdsWithTies` less the edited rows, for the panels and the
Agent's rows; `esdsForDerived` marks them NaN for what is computed from them (the
structure tables, the report, the CIFs); `fittedEsds` is the fit's own esds less the
edited rows; `patchedRow` and `withoutMovedEsds` drop the row's own esd when its value
moves. `esdsWithTies` and `result.esd` are not changed: tests use the first as the
propagation alone, and several places read the keys of the second as the rows the fit
refined.

## Evidence

- `src/app/esdAfterEdit.test.ts`, 8 tests, all 8 fail on `main` 4d7346e3: the rule on rows
  (a tied row, a chain, a combination, the value set back), a coordinate moved by an
  edited row and an unedited one; the powder page (panel esds, the CIF); the single
  crystal (Agent rows, the report, a moved atom's coordinates, Back and a saved project);
  the PDF page (Agent rows).
- One earlier expectation changed: `powderTiedValues.test.ts`, "the old esd goes with the
  old value": an edit kept the leader's esd on it and its follower; it drops both now.
- Whole project: `tsc -b --noEmit` and `npm run lint` 0; 222 related test files, 2114
  passed, 0 failed. The full suite runs on CI.
- Not checked: the app itself; a bond table's esd value by value (the test checks a moved
  atom's coordinates and that the report changes); the MCP `export_bundle` path by a test.

## Every reader, before and after

| Reader | Powder | Single crystal | PDF |
| --- | --- | --- | --- |
| Parameter panel | the fit's, else the row's own: kept after an edit | same | same |
| | **now** none for the edited row and its followers | same | same |
| Agent `get_state` rows, `structure_table` (coordinates, U, U_eq, cell, volume) | kept | kept | kept |
| | **now** none, and none for what moves with them | same | same |
| Report parameter and atom tables, CIF | kept | kept; bond lengths from the other atoms' esds | kept |
| | **now** none; the atom table's note says "changed since the last fit" | none, bonds of a moved atom none | none |
| FullProf / GSAS-II bundle, MCP `export_bundle` | the fit's raw esd | — | — |
| | **now** none for an edited row | | |
| Phase fractions, microstrain | from the scales' and profile's esds | — | — |
| | **now** none when one was edited | | |
| Flack x, twin fractions (Agent, CIF) | — | kept | — |
| | | **now** none when a fraction was edited | |
| Distortion-mode amplitudes | — | — | kept; **now** none |

Unchanged, and why: the fit's internal readers (alternation, method, posterior seeding,
the zero-ADP advice) read the fit as it was; they are not shown as an error bar of the
page's values.

## Not changed here (for the owner)

1. **The CIF for an edited value** writes it without an su. Recommended: as now, and a
   line in `_refine_special_details`: "Values without an su were changed after the last
   refinement."
2. **"Converged" after an edit.** The page's report says "edited" already (its outcome
   sentence); the Agent's report checks and `get_state` `lastRefinement` still give the
   last fit's status. Recommended: add "edited since" there too.

## Review round 1

| Item | Before (reproduced) | Now | Test |
| --- | --- | --- | --- |
| 1. Twin row of the report | With two laws, a fraction edited left "first domain 0.80(2)"-like esds; the inversion-only case printed none in my setup (not reproduced as reported) | No Flack x or first-domain esd when a fraction was edited; a NaN esd is not known | `esdAfterEditRound1.test.ts` |
| 2. Cell volume | A NaN su was skipped, V kept the others' part | No su on V when any cell parameter behind it has none | same |
| 3. Phase fractions | Only edited scales counted | Any edited scale, cell parameter or occupancy: no fraction esd | same |
| 4. Edited x | y and z lost their esds too (0·NaN) | Only the components an edited row reaches; NaN, not 0, so a table can tell edited from held | same; `esdAfterEdit.test.ts` updated |
| 5. MCP `export_bundle`, powder bundle | Edited rows stripped, so a coordinate of two rows kept the other's esd | Edited rows carry NaN, as the CIF has them: one reading | not reproduced by a test (a coordinate of one row writes alike before and after) |
| 6. Selective reset | Cleared the whole fit | An edit of those rows: the fit stays, they and their followers lose their esds; a full reset clears it | same; `pdfJointXi.test.ts` test 2 rewritten |
| 7. Magnetic step | A typed moment kept its Refine-moments esd | It, and the rows tied to it, lose it until the next fit; wR stays | `magneticStep.test.ts` |
| 8. Powder microstrain readout | Read the raw esds | `fittedEsds`, as the report | not tested (a panel readout) |
| 9. Atom table note | From any NaN row (the scale alone said "changed") | From the values the table shows | `esdAfterEditRound1.test.ts` |

Of the new tests, 8 fail at `33cf09c9`.

## Review round 2 (the last)

| Item | Before (reproduced) | Now | Test |
| --- | --- | --- | --- |
| 1. A moment typed back to its fitted value | The esd stayed gone | The fit's esds are kept; the step shows none for an amplitude not at the value the fit ended at (and its tied rows): typed back exactly, it is back | `magneticStep.test.ts` |
| 2. A held row that was edited | U_eq kept `0.014(2)` (the reviewer's `0.012(5)`); the CIF and the MCP bundle skipped a held row before reading its NaN | Held or free, an edited row is edited | `esdAfterEditRound1.test.ts` |
| 3. A tie made after a fit on the powder page | Cleared the fit and every esd (`PowderWorkbench.tsx`, read; the test calls the new function) | As on the single-crystal page: the fit stays, the follower takes its leader's value and esd, the others keep theirs (`withPageParameterTies`, with the single-crystal page's `withoutTiedEsds` moved to the core and shared) | same |
| 4. `reset_parameters`'s description | "… and clear the result …" | Below, word for word | model-text snapshots updated |
| 5. The Copilot's test page | Cleared the fit on any powder reset | As the app: a reset of some rows keeps it | `esdAfterEditRound1.test.ts` |

`reset_parameters`, new description (the owner approves it at the merge): "Put parameters back to their starting values (as loaded): `parameters` (ids or globs) for only those — e.g. a profile term that refined to an unphysical value — or all when omitted (the Reset control). Some: the fit stays, and they and the rows tied to them have no esd until the next fit. All: the fit is cleared. Recorded as a step, so it can be undone. It sets no value of your choosing." It is kept short: the local model's PDF tool set has a size budget (`toolScope.test.ts`), which a longer one went over.

Not here: the multi-phase GSAS-II bundle (task 027, with the cloud builder).

