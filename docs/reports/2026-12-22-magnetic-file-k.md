# The magnetic file's k against the panel's

Task 033, found by #276's fresh reviewer; the owner's rule of 2026-12-22: an untyped panel
k takes the magnetic file's; a typed one that differs refuses the fit and the combined
export.

## What changed

- **The page** (`app/intExport.ts` `supercellK`, used by the supercell fit and the combined
  `_ALL_magcell.int`): the panel's k where it is typed, the file's where it is not (as the
  panel already filled an empty one); refused, with the reason, where a typed k is not the
  file's. On `main` the fit and the combined file used the panel's, under a warning.
- **The merge itself** (`core/magnetic/magneticSupercell.ts` `mergeToMagneticSupercell`,
  which the page's fit, its combined file and MCP's `merge_magnetic_supercell` all go
  through): a k that is not the one the magnetic file gives is refused. On `main` the
  file's fundamentals were placed at the other k's nodes, silently.
- The `_mag` file of the pair export already wrote the file's k (#276): unchanged.

## Model-visible text, word for word

- The panel's refusal (the fit and the combined file): "The magnetic file gives k =
  (0, 0, 0.5); the panel has (0, 0, 0.25). The fit and the combined file need one k: type
  the file's in the panel, or clear the panel to take it."
- The panel's line while they differ (it said "… The fit and the combined file use the
  panel's."): "The magnetic file gives k = (…); the panel has (…). The fit and the combined
  file are refused until the two agree."
- The merge's refusal (MCP, and the page's paths behind the panel's check): "The magnetic
  file gives k = (0, 0, 0.5), and the supercell was asked for k = (0, 0, 0.25): its
  reflections are satellites of the file's k. Build the supercell for that k."
- No k typed and none in the file (unchanged words, the constant moved to `intExport.ts`):
  "Type the three components of the propagation vector k, as fractions (1/4) or decimals."

## Evidence

`app/magneticFileK.test.ts` (CI runs it); both tests fail on `main` d6bf1d56 (the page's
choice of k given a stand-in that does as `main`'s page did):

| Claim | On `main` |
| --- | --- |
| Untyped: the file's k; typed and the same: it; typed and another: refused; neither: asked for | the typed other k taken |
| The merge, MCP's `merge_magnetic_supercell` and the page's supercell fit (`magneticSupercellOf`) refuse a k not the file's; the file's k merges as before | accepted, the fundamentals placed at the other k |

## Review round 1

Codex: BLOCKER; Claude: no blocker. Each item reproduced first: the five tests "review
round 1" in `magneticFileK.test.ts` fail at `a05cf9bd`.

| Item | Case | Before (a05cf9bd) | Now |
| --- | --- | --- | --- |
| 1 | `npm run build`, as CI runs it | TS2352 and TS4104 in the test file | builds (run before this push) |
| 2 | A file's k (0, 0, 0.3333) or 0.33333 against a typed 1/3 | refused, on the page and by MCP | the same k: compared as the supercell reads them, each component the same commensurate fraction (`sameK`, `exactK` in `propagation.ts`, 10⁻⁴ and a denominator up to 12), and ⅓ used exactly |
| 3 | A panel ["1", "", "1/4"], ["0", "0", "banana"] or ["0", "0", "x"] beside a file's k | the file's k taken, silently | asked again: "Type the three components of the propagation vector k, as fractions (1/4) or decimals. Or clear the panel to take the magnetic file's, k = (0, 0, 0.5)." The file's k only for a panel wholly blank |
| 4 | A file whose k list is (0, 0, ½), asked for ¼; a file of k = (0, 0, 1) | ¼ accepted; (0, 0, 1) merged as fundamentals, (1, 0, 2) for (1, 0, 1) | the merge reads the file's k list: "The magnetic file's k list is (0, 0, 0.5), and the supercell was asked for k = (0, 0, 0.25): its reflections are satellites of those. Build the supercell for one of them."; an integer k refused: "k = (0, 0, 1) is a reciprocal lattice vector: its satellites fall on the nuclear reflections, and there is no magnetic supercell to build for it." |
| 5 | The merge's refusal at ⅓ | "(0, 0, 0.3333333333333333)" | the panel's formatting: "(0, 0, 0.3333333333)" |
| 6 | Back on a reopened step with a blank k, or no panel saved, and a file's k | the page's own fill counted as an edit (history modelled the panel as (¼, 0, ¼) or blank) | history models the panel as the page opens it, the file's k filled into a blank k (`kTextOnFile`): the step, not an edit. And a second file's k replaces the panel's own untouched fill; a typed k stays |

## Review round 2

Codex: BLOCKER; Claude: BLOCKER. Each item reproduced first at `29340972`: the five tests
"review round 2" in `magneticFileK.test.ts` fail there (the reading rule through a stand-in
that reads as the old head did), and pass now.

**One rule reads a written k** (`kFraction`, `readK` in `propagation.ts`), for the panel, the
file, the merge and a satellite's indices: an exact fraction is itself; a decimal is the
fraction p/q (q ≤ 12) that rounds to it at the decimals it is written with, a fraction equal
to the decimal first (0.3 is 3/10); anything else is refused with the reason. A number is
read as JavaScript writes it (its shortest form, the text a file's value was parsed from),
with 10⁻¹² for arithmetic. Checked on every p/q with q ≤ 12 (numerators −q to 2q) written
at 1 to 8 decimals, leaving out texts that are exactly another such fraction: 1,824 texts,
each read back as itself, none refused, none ambiguous.

| Item | Case | Before (29340972) | Now |
| --- | --- | --- | --- |
| 1 | A file's k (0, 0, 0.1667), blank panel | taken as 0.1667; the fit then threw "magneticSupercell: k component 0.1667 is not commensurate with a denominator ≤ 12" | 1/6, and the fit runs; a typed 1/6 is the same k |
| 1 | 0.333, 0.3333, 0.33333, 0.1666667 | 0.333 and 0.1666667 matched no fraction | ⅓, ⅓, ⅓, 1/6 |
| 1 | A typed 0.50001, 50001/100000, 1/10001 | taken as ½, ½ and 0 | refused: "k = (0, 0, 0.50001): 0.50001 is no fraction p/q with q ≤ 12 at the 5 decimals it is written with, and the magnetic supercell is built for a commensurate k." (for a fraction: "… is no fraction p/q with q ≤ 12, and …"); MCP's merge likewise |
| 1 | The satellite (1, 0, 0.3333), k = ⅓ | "(1, 0, 0.3333) is not a satellite of k = …" | merged, at (1, 0, 1) of the 1×1×3 cell |
| 2 | The moments for a written 0.3333 | cos(2π·0.3333) = −0.49982 in the next cell (the fit was given the k as written) | −0.5: the fit reads k first, and the supercell repeats only with the exact fraction. In the CHANGELOG with these numbers, the k-list check and the whole-number refusal |
| 3 | Saved with the file's k filled in, reopened, a second file loaded | the fill counted as typed: the second file was refused | on opening, a panel that is the file's k (as read: "1/2" for a file's 0.5 too) counts as taken from it, and the second file's k replaces it; nothing new in the project file |
| 3 | Filled 0.5, typed 0.25, typed 0.5, then a file of 0.25 | the typed 0.5 was overwritten (its text equalled the fill) | any edit makes the panel typed: the 0.5 stays, and the panel says they differ |
| 4 | A whole-number k | "k = (0, 0, 1) is a reciprocal lattice vector: …" everywhere | where the cell is known (the page's fit and combined file, the supercell fit): k·t whole for every centring translation t, "k = (0, 0, 1) is a reciprocal lattice vector of this cell: its satellites fall on the nuclear reflections, and there is no magnetic supercell to build for it."; otherwise (I, (0, 0, 1); C, (1, 0, 0)) "k = (0, 0, 1) on this centred cell describes an order the supercell fit does not model yet: refused."; MCP's merge, which has no cell: "k = (0, 0, 1) is a whole-number k: refused." |
| 5 | The satellites' refusals | k as "(0, 0, 0.3333333333333333)" | the panel's formatting: "(1, 0, 0.25) is not a satellite of k = (0, 0, 0.3333333333), and …" |

Item 3 on the page: the fill now runs in an effect keyed on the file's k, not inside a
state updater (StrictMode calls an updater twice), and the k inputs' edits clear the fill.
Not opened in the app.

## Checks

Whole-project `npx tsc -b --noEmit` 0, `npm run build` 0 and `npm run lint` 0. 121 related test
files (supercell, FullProf `.int`, MCP, magnetic, single crystal, history, and every test of
the k reading): 1105 passed, 0 failed (round 2). The full
suite runs on CI.

## Not checked

- Not opened in the app.
- A k equal to the file's up to a reciprocal lattice vector or its opposite is refused as
  another k: kept so by both reviewers and the coordinator (the same supercell, but not the
  same placement without re-indexing).
