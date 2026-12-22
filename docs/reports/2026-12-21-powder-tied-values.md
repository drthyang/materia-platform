# A tied parameter's value on the powder page

2026-12-21 · follows #267

## What a user saw

Tie O's B to Mn's and edit Mn's from 0.5 to 2.5. The calculated curve and the
parameter table showed 2.5 for both. The structure still had O at 0.5, in the
3-D view, the CIF and the Agent's tables, until the next fit.

A tied row keeps a number of its own. The fit, the curve and the table work the
tie out each time; whatever read the row took its number, which an edit of the
leader left behind. Only a shared site's last occupancy was brought along.

## What changed

The rows themselves now follow their ties (`withCurrentTies`,
`src/core/refinement/constraints.ts`), wherever a value changes by hand: an
edit, a reset, a new tie, a release, a B held by the B-at-0 rule, moments taken
over from the magnetic step, a project opened. The page's structures
(`refinedPhasesOf`) also work the ties out, as the fit does.

| After | Rows left behind before | Now |
| --- | --- | --- |
| a new tie | what followed the row it ties: Co's 1 − Fe, when Fe is tied to another | none |
| an edit of the leader | B, U, a tie between phases, H/L of the axial asymmetry, a component of k, a moment | none |
| a reset of every row | a user's tie, whose row went to its own start | none |
| a reset of the leader alone (the Agent) | every kind, a shared site's occupancy too | none |
| a release | the row came back at its old number | it keeps the value it had by its tie |
| a B held by the B-at-0 rule | rows tied to it | none |
| the magnetic step's Continue | tied moments | none |
| opening a project saved with a row left behind | shown at its old number | none |
| a fit, undo | none; undo returns the step as it was | the same |

Cell edges, a special position's coordinates, and the position and B of a shared
site are not tied rows: one row drives them all. No size or strain row is tied.

## Who showed what, between the edit and the next fit

Mn's B 2.5, O's tied to it, 0.5 before the edit.

| Reader | Before | Now |
| --- | --- | --- |
| Calculated curve, difference, wR | 2.5 | 2.5 |
| Parameter table (a tied row is read-only) | 2.5 | 2.5 |
| GSAS-II and FullProf bundles | 2.5 | 2.5 |
| The next fit's start | 2.5 | 2.5 |
| 3-D view, magnetic step's structure | 0.5 | 2.5 |
| CIF, mCIF, the MOTIF export | 0.5 | 2.5 |
| Report: the atom table and the structure checks | 0.5 | 2.5 |
| Agent: `structure_table`, `get_state`'s rows, the checks | 0.5 | 2.5 |
| Plot data: the reflection lists' intensities | 0.5 | 2.5 |
| Saved project: the row | 0.5 | 2.5 |

Distances and angles do not depend on B or U; a tied occupancy enters the bond
valences. The MCP server works the ties out itself and does not change.

**The PDF page** had one case, a shared site's occupancy reset alone: 0.6 beside
0.3. The same function covers it.

## Review round 1

Both reviewers confirmed the edit and the reset, and found what was left:

- **A new tie** left behind the rows that followed the one it ties.
- **A tie to a tied row depended on the rows' order**: a = 2b + 1, b = c, c = 3
  gave a = 3 where b stood below a, in the curve and the fit too. `resolveTies`
  now works each tie out after the ones it reads. One that comes back to itself is
  said ("Tie for "a" follows itself: a → b → a"); it was followed once, in silence.
- **One tie that could not be worked out** kept every other from being brought
  along. Each now stands for itself; the refinement still reports the bad one.
- **An old esd stayed beside a new value.** It goes with the value: |f| times the
  leader's, or none. An edit leaves the leader's esd on its row, as before, and a
  reset drops it; the tied row does the same.
- **A project saved with a row left behind** opens with it at what its tie gives:
  the owner's decision of 2026-12-21, on the powder and PDF pages. The structure
  shown and the curve do not move then, and the file is not rewritten until it is
  saved. Before, switching to anisotropic ADPs, loading another data or instrument
  file, or removing the leader's phase brought the old value back.

**Round 2.** Where two loops share rows (a = b + c, b = a, c = b) the rows left
still depended on their order. Now every row in a loop, or that reads one, keeps
its number, checked against every path of 600 random sets.

**Fits are bit for bit as before**: `resolveTies` on 20,000 sets of every kind of
tie with none read before it is worked out, and 24 fits (shared sites, tied B's
and U's, complements, two phases) in every iteration, value and esd.

## Evidence

- `src/app/powderTiedValues.test.ts` (26 tests): each
  kind of tied row, each way of leaving one behind, and the curve, structure,
  CIF, both bundles and the Agent's table equal to those of the same model with
  both values typed. Every expected value is written by hand.
- Against `main`, 60 invented crystals, one phase and two, shared sites, B and U:
  pages without a user's tie, loaded, edited, reset, saved and reopened, are the
  same bytes (240 comparisons); so are pages just tied (96). After a fit from the
  edited leader, values, esds, agreement, rows and structure are the same (12).
- In the app: a project as `main` saves it, with O's row left at 0.5 beside 1.7;
  Mn's B typed to 2.5 writes U 0.03166 for both in the CIF.
- `src/core/refinement/tieChains.test.ts` (8 tests): chains in every order of the
  rows, ties that come back to themselves, and one that cannot be worked out.
- Two tests of the axial asymmetry held that a project opens with exactly the rows
  it was saved with, a tied one left behind among them. They now expect that row
  at its tie's value. The fixture of `bankKeep.test.ts` moved every row but the
  tied ones by hand; they follow now, and its assertions stand.
- No golden, pin, identity or eval number moved: those are of fits.

## Not done

- **The single-crystal page** works the ties out for its structure (#267), but
  its rows still stay behind, so releasing a tie after an edit brings the old
  number back. Its files are in an open pull request (#269).
- A row whose tie cannot be worked out stays as it is, and the refinement
  reports it, as before.
- **The fit along a chain of ties** (C = B, B = A), as on `main`: its derivatives
  and esds count only the rows tied directly to the leader. The values are right
  for the parameters it holds, but it can stop beside the minimum with too small
  an esd: 0.435(30) for a B, where the same model with direct ties gives
  0.461(36). Fixed since: [Ties that follow other ties, in the fit](./2026-12-21-chained-ties-fit.md).

## Checks

`npm run lint` and `npm run build` are clean. `npm test`, with #269 merged
in: 521 files passed, 42 skipped; 5060 tests passed, 404 skipped; 0 failed.
