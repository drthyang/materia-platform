# Each data bank has its own scale and background

The user's request of 2026-12-01: "When refining NOMAD Rietveld data,
background and scale for each bank should be separate." This changes the
scale and background part of the 11-27 rule that a data-bank switch keeps every
refinement value (`app/bankKeep.ts`).

## What changed, and why

| Item | Built as |
| --- | --- |
| Per-bank storage | `rawData.bankScaleBackground` on the data file, keyed by bank number like `bankWindows`. An entry holds the background type, the number of terms, the phases' structure ids and the bank's Scale and Background rows (value, starting value, free/fixed state, ties). It is stored when you switch away from a bank, and saved in the project. |
| Which rows | The rows in the "Scale" and "Background" groups (`app/ui/parameterGroups.ts`): `scale` (with its `p{i}_` prefix on a page with several phases) and `background`. The powder magnetic scale is a ratio to the nuclear scale (`magneticPowder.ts`: `magScale = scale × magFactor`), so it stays kept and follows each bank's own scale. |
| Returning to a bank | Its stored rows, type and terms come back bit for bit. The entry is used only on the same phases it was stored on (the same structure ids, in order). After a new structure, or a phase added or taken out, the bank starts as on a first visit, so a scale is never left at an estimate beside a restored background. |
| First visit to a bank | The hub's decision on the user's behalf (option B, 2026-12-01): the bank starts as loading it onto an empty page would. The background is the instrument's default type and count (`firstVisitBackground`: POWGEN's own, else Chebyshev with 4 terms), with nothing taken from the bank you left. The scale is estimated on the bank's counts. Before this, a first visit took the bank you left's term count. |
| Everything else | Kept as before: structure, cell, positions, ADPs, occupancies, microstructure, corrections, added phases, magnetic rows, and free/fixed/tie choices. The instrument follows the bank and the fit windows work as before. Loading a different file, or the same bank again, is unchanged. |
| History step | One step per switch, as before. Its label is "Data bank 4 → 3, bank 3's own scale and background" (", background and fit window" when the file stores a window for the bank). The label is model-visible through get_state's history list; the user approved it on 2026-12-02. |
| Data card note | "Bank 4's own scale and background restored; the rest kept from bank 3." on a return, or "Bank 3's scale and background start fresh; the rest kept from bank 4." on a first visit. |
| Project format | An optional field; no schema version change. `core/project/validate.ts` checks it. A project without it opens unchanged. |

## Evidence

- `src/app/bankKeep.test.ts`:
  - 4→3→4 and 3→4→3 restore the bank's own rows bit for bit (values, starting values, fixed state, ties, type, terms).
  - A first visit equals the bank loaded onto an empty page, including after bank 4 was set to 9 cosine terms (bank 3 gets Chebyshev 4).
  - An added phase's scale on a first visit is checked.
  - A CIF replaced between visits, and an added phase taken out, give a first-visit start.
  - The kept rows are compared bit for bit.
  - Undo brings back the previous bank.
  - Save and open round-trip the map; an old project opens unchanged; malformed maps are refused.
- `src/examples/gata4se8Nomad.test.ts`: on the public NOMAD example, bank 3 gets its own fresh scale and 4 background terms, and 4→5→4 restores every non-instrument row of bank 4.
- Browser check (production build, NOMAD demo, 4→3→4 in the Data card's chooser):
  - Bank 3 started fresh: scale 0.00003, Chebyshev 4.
  - Back on bank 4, the demo's values came back: scale 0.00004, Chebyshev 7 from c0 0.48456, wR 2.48 %.

## What changes for users

On a multi-bank file, each bank keeps its own scale and background. A bank seen for the first time starts with a fresh scale and the default background, not the previous bank's. The Agent sees the new History label. No tool, MCP or skill text changed: no Agent or MCP tool switches a page's bank, and get_state reads the live rows.

## What it means for the validation

No demo snapshot, golden or eval number moved. The NOMAD demo opens on bank 4 unchanged.

## Not done

These are small and pre-existing, found in review and left as they are:

- A restored row's esd is not brought back (`keptRow` copies value, starting value, fixed state and tie); kept rows already lose esd on a switch.
- A user tie that crosses the per-bank/kept boundary (e.g. a kept row tied to the scale) is not re-evaluated until the next calculation or refinement.
- The bank on the page keeps its older stored entry until you leave it, when it is overwritten. It is saved in the project as unused data.

## Checks

`npm run typecheck` and `npm run lint` are clean, and `npm run build` is OK. `npm test`: 460 files passed, 42 skipped; 4165 tests passed, 402 skipped; 0 failed.
