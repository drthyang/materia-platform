# The single-crystal page's tied rows follow at once

2026-12-21 · follows #270, the same change on the powder and PDF pages

## What a user saw

Tie O's B to Mn's, then set Mn's to 2.5. The fit, the plot and the structure took
2.5 for both, but O's row kept 0.5, and that number came back later:

| An invented crystal, B(O) tied to B(Mn) | Before | Now |
| --- | --- | --- |
| Mn's B edited to 2.5: O's row, and in a saved project | 0.5 | 2.5 |
| then the tie released: O's B in the structure | **0.5** | 2.5 |
| and wR2, which a release should not move | 13.3 % → 6.9 % | 13.3 % → 13.3 % |
| a project saved so, opened: O's row | 0.5 | 2.5 |
| tied after a fit: O's esd in the panel and in the Agent's rows | 0.053, its own from before the tie | 0.068, Mn's |
| that tie released: O's esd | 0.053, beside Mn's value | none until it is refined |

On this page ties are made and released by the Agent (`tie_parameters`); the
panel edits values.

## What changed

- `withCurrentTies` (`core/refinement/constraints.ts`, from #270) is applied
  wherever a value changes: an edit, a reset, a tie made or released, a project or
  a History step opened, the scale restarted for another wavelength or probe, the
  extinction started again, rows rebuilt (ADP model, hydrogens, twin laws, merge,
  hand, another data file), a magnetic model applied, a multi-start's result.
- **Opening a project** brings a row left behind to its tie's value: the owner's
  decision of 2026-12-21. The structure and the plot do not move, and the file is
  not rewritten until it is saved.
- **Esds**: this page keeps the last fit when a tie is made, so the fit still held
  the esd the row had while it refined on its own. Rows tied, and rows released,
  lose it; the parameter panel, `get_state` and `structure_table` now take a tied
  row's esd from its leader, as the CIF and the report do. A reset drops the row's
  esd with its value.
- A row whose tie cannot be worked out keeps its number, as on the powder page.

## Review round 1

- **Back stood still on a project an earlier version saved**, because opening a step
  corrects its rows. Fixed for the three pages at once
  ([report](./2026-12-21-back-old-projects.md)), and part of this branch.
- **A released row kept the esd its tie had given it**, when the esd was stored on the
  row (a project's, or a demo's): 0.08 in the panel, none in the table and the CIF.
  It goes with the release, on the powder page too (`withEqualTies`).
- **The Agent's reset of a tied row alone** said it would reset it, cleared the fit, and
  changed no value. It says that the row is tied and to what, and changes nothing;
  so does a reset of rows that are at their starting values already. With the
  leader among them, the card says which rows follow.
- **Reset also removes an esd stored on a row with no tie**: the value is the starting
  one again, and the esd was the fitted value's.

## Evidence

- `src/app/singleCrystalTiedValues.test.ts` (15 tests; of the first 13, 12 fail before the change,
  and one, a tie to a row that others follow, already held).
- **Bit for bit as before**, 30 invented crystals (isotropic, anisotropic,
  twinned): with no tie, the page loaded, edited, reset, reopened, inverted,
  merged, at another wavelength, fitted; with ties, the page tied, fitted and
  reopened; and 60 whole fits with ties in every iteration, 30 of them from an
  edited leader.
- In the app: a project as the version before saves it, O's row left at 0.5 beside
  1.7, opens with 1.7 in both rows. Mn's set to 2.5 gives 2.5 in both and in the
  saved file; refined, both read 0.65065 ± 0.053.
- No existing test expectation, golden or pin changed.

## Not done

- The fit along a chain of ties (`docs/LIMITATIONS.md`): the owner's choice.
- **A value edited by hand still keeps the esd of the last fit**, and so do the rows tied
  to it, as on every page. The owner decided on 2026-12-21 that it is hidden until
  the next fit; that is a change of its own, for all pages, and follows this one.

## Checks

`npm run lint` and `npm run build` are clean. `npm test`, with #272 and #277 merged in:
526 files passed, 42 skipped; 5135 tests passed, 404 skipped; 0 failed.
