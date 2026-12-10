# Replace CIF…: another structure on the same data

The user's request of 2026-12-08: "Allow to replace the current cif with
another one."

## The finding

On the powder and PDF pages, the Structure card's button became **Add CIF…**
once a structure was loaded, and appended a phase. The only way to change
the model itself was **Clear**, which also drops the data and the
instrument, and returns to the start page. The single-crystal page already
replaced the model on **Load CIF…** and is left as it was.

## What changed, and why

| Item | Built as |
| --- | --- |
| The button | **Replace CIF…** beside **Add CIF…** on the powder and PDF Structure cards, once the user owns the structure. It reads the same file types (`.cif`, `.mcif`, `.ins`, `.res`). In the compact strip it is in the Structure segment's card. `SummaryCardData.secondaryLoad` (`SummaryCards.tsx`). |
| What it does | `onLoadCif(file, setting, replace = true)` in `App.tsx`, the load a CIF onto data already makes (`withStructure`): the new file's model replaces every phase, its rows start from the file's values, and the data, the instrument and the fit window stay. A magnetic CIF and a SHELX file go the same way. |
| History | A load starts a fresh History; a replace is one more step on it ("Replaced the structure with …"), with unrecorded edits recorded first. Back returns to the previous structure and its refined values. |
| The PDF demo's values | `withLoadedStructure` (`pdfPage.ts`) drops the page's preset values with the structure they were refined on. Matched by id, the GaTa₄Se₈ demo's `cell_a` of 10.37 Å stayed on a hexagonal Mn₃Ga cell (`cell_c` took the file's 4.3757 Å), Rw 113 %. The preset's fit window belongs to the data and stays. |
| Narrow cards | The card's header buttons keep each label on one line and wrap as a group: at 800 px the three buttons of the Structure card broke "Replace CIF…" and "Add CIF…" over two lines each. |

## Evidence

- `src/app/pdfPage.test.ts`, "takes another structure (Replace CIF… on the
  demo) at its own values": fails without the `pdfPage.ts` change (`cell_a`
  10.368 against the file's 5.42215) and passes with it; the fit window kept.
- `src/app/ui/summaryCardsReplace.dom.test.ts`: the second button sits left
  of Add CIF…, reads the card's file types, and hands the file to its own
  handler; a card without it shows none.
- The dev server in the app's browser pane, before the merge of 0.6.0: data
  and a CIF loaded, a second phase added, then Replace CIF… with `mn3ga.cif`.
  One phase, the data kept, and History's Back restored both phases with
  their values. On the PDF demo, Replace CIF… gave a 5.42215 and
  c 4.37566 Å with a fresh scale.
- After the merge, on the compact strip: Replace CIF… in the Structure
  segment's card replaced the model, the Data and Instrument segments
  unchanged, and History read "Loaded Mn3Ga 30K nuclear" then "Replaced the
  structure with Mn3Ga".

## What changes for users

A loaded structure can be swapped for another file's without reloading the
data and the instrument. Every phase goes with it, and the new model's rows
start from the file. Nothing changes for a page with no structure of the
user's (the first load is still **Load CIF…**).

## What it means for the validation

No refinement path changes: the replace is the existing load onto data.
Arm A's pinned results do not move. The Agent has no tool for it.

## Not done

- A replace that keeps the added phases and swaps only the main one.
- The single-crystal page keeps its own **Load CIF…**, which starts a fresh
  History rather than adding a step.

## Checks

At the change's head: `npm run build` and `npm run lint` pass; typecheck
(`tsc -p tsconfig.app.json --noEmit`) passes; `vitest run` on
`summaryCardsReplace.dom.test.ts`, `summaryCardsCompact.dom.test.ts`,
`pdfPage.test.ts` and `mcifMagneticModel.test.ts`: 32 of 32 pass. The full
`npm test` ran before the merge of main (4257 passed, one timeout in
`reflectionLimit.test.ts` that passes alone) and was not rerun after it.
