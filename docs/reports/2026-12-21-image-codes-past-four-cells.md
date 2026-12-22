# Image codes with a translation past four cells: `1+(6,0,0)`

2026-12-21 · THY-136 · follows THY-129 (#257, #258)

## What a user sees

A bond, a hydrogen bond or a ring contact names the copy of the atom it
reaches: a symmetry operation, then a lattice translation. With a translation of
four cells or fewer along each axis that is a CIF's code: `2_565` is operation 2, moved
one cell along b. It is unchanged.

A CIF's code cannot hold a longer translation. (The atom itself may be a close
neighbour: only the listed positions are cells apart.) The geometry tools wrote
`1_11_5_5`, each translation plus 5. That looks like a CIF code, no CIF program
reads it, and the 11 is a move of 6. They now write `1+(6,0,0)`: operation 1,
moved by (6, 0, 0) cells.

| Image | Before | Now |
|---|---|---|
| operation 2, (0, 1, 0) | `2_565` | `2_565` |
| operation 1, (−4, 4, 0) | `1_195` | `1_195` |
| operation 1, (6, 0, 0) | `1_11_5_5` | `1+(6,0,0)` |
| operation 2, (0, 0, −7) | `2_5_5_-2` | `2+(0,0,-7)` |
| operation 1, (−5, 4, 0) | `1_095` | `1+(-5,4,0)` |

The last row is the one code of the old digit form that changes. The standard's
digits run from 1 to 9 (the mmCIF dictionary's type `symop` is
`…(_[1-9][1-9][1-9])?`), so −5, a digit 0, is outside it.

## Settled from the code

- **`parseImageCode` no longer reads `1_11_5_5`.** It is called in three places
  (`inverseImage`, `hydrogenBonds`, `centroidImage`), each on a code computed in
  the same run. No tool takes a code as an argument, no project field holds one,
  and a saved report or a conversation holds it as text that nothing parses. The
  old form reached no release. It is refused like any other text that is no code.
- **A digit 0 is still read** (`1_055`): it has one meaning. It is not written.
- **Negative translations** carry their own sign, `2+(0,0,-7)`. No plus sign, no
  spaces, no `-0`: one way to write each image.
- **The safe-integer guard is kept**, with the same limits (the translation, and
  the translation plus 5 that a reader places an image with).
- **No CIF writer emits a code.** No file under `src` or `scripts` writes a
  `_geom_` or `_site_symmetry_` item; the names occur only in comments.
- **No tool description, skill or document showed the old form**, apart from the
  changelog's entry for THY-129, which is not released yet and is corrected.

## The report's note

The note under a report's bond table explains `[k_abc]` by "(a − 5, b − 5,
c − 5)". Read that way, `[1+(6,0,0)]` would be a move of 1. Where a report shows
a far image, and only there, the notes now end with:

> [k+(a,b,c)] marks an image moved by more than four cells along an axis: operation k, then the lattice translation (a, b, c), with no 5 added.

The HTML and the Markdown a user saves have it. `reportMarkdownFrozen.ts`, the
text the evals and the number audit read, is frozen and does not.

A code is written the same in every report. The Markdown's tables set a minus
sign (−, U+2212) before a number, and did so inside `1+(-6,-7,0)`, which
`parseImageCode` then refuses. `minus()` now leaves a code as it is; numbers are
set as before.

## Evidence

- 9 of the tests fail before the change and pass after it. The report's runs a
  positive and two negative codes through the bond table, the ring line and the
  hydrogen-bond line of all three reports.
- In range, 192 operations × 9³ translations: 139,968 codes, written and read as
  on `main`.
- The outputs of the bond, covalent-bond, hydrogen-bond, ring-contact,
  metal-angle and coordination functions and of `bond_geometry`, for 806
  structures (6 of the repository's CIF files; 800 generated, 5 groups, atoms
  listed up to 7 cells away): 411 without a far image are byte for byte those of
  `main`. In the other 395 (46,798 far codes, 6,033 of them the old digit 0),
  only the codes differ, and each names the same image.
- Every translation from −12 to +12 along each axis round-trips, for 4 operations.

## Left as it is

The number audit of an Agent's account reads every whole number in the engine's
text. It read `1_11_5_5` as 1; it reads `1+(6,0,0)` as 1, 6, 0, 0. An account's
"6.0" beside such a code is therefore no longer marked as unverified. Whole
numbers elsewhere in the report already do the same.

## Checks

`npm run lint` and `npm run build` are clean. `npm test`: 512 files passed, 42 skipped;
4899 tests passed, 404 skipped; 0 failed.
