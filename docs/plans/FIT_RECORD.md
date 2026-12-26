# What a fit was made with, and when its result is out of date

Status: design, third version with the last points of both
reviewers, before any code. Two additions to the project
file, made together so that the format changes once; two pull requests.

## The problem

Most changes on a page already delete the fit's result: new data, structure,
radiation, instrument, corrections. Some do not, and then old agreement and
esds stand beside a page they do not describe:

| The result stays after a change of | Powder | PDF | Single crystal |
|---|---|---|---|
| a value, free or held | yes | yes | yes |
| the fit range | yes | yes | – |
| ties made or released by the user ¹ | yes | – | yes |
| omitted reflections, resolution limits, outlier filter | – | – | yes |
| a magnetic model exchanged for another | – | – | yes |
| a row freed or held | yes | yes | yes |

¹ Ordinary equalities. A B held at zero and the shared-site switches clear it.

Only an edited *free* row is noticed (`parametersChangedSince`). Some numbers
are even worked out again over the new points and shown as the fit's.

**What clears the result today goes on clearing it.** This design is for what
does not. So the Copilot's texts that say "clears the last fit" stay true.
One addition: a magnetic model exchanged for another one clears it too, since
the rows of both can have the same names.

Whenever a result is cleared or a fit is not applied, the page says why.
Nothing disappears without a sentence.

## 1. The record

One optional entry in the result, `lastResult.fittedWith`:

| Entry | Holds |
|---|---|
| `v` | 1. Any other number reads as "not known", never as an error |
| `range` | the user's window as asked, in the pattern's own unit; absent = whole pattern |
| `omitted` | single crystal: the reflections the user left out, by position in the fitted list |
| `limits` | single crystal: resolution limits; the filter's cutoffs, only when it was on |
| `leftOut` | single crystal: what the filter left out, by position in the fitted list, and how many |
| `rows` | ids of all rows, and the tie of each tied row |
| `free` | ids of the rows the winning solve refined |
| `reported` | the numbers as shown when the fit ended, see below |

The *fitted list* is the list before omissions, after equivalents are merged
if the user merges them. Merging on or off clears the result, so a position
never points into another list.

**`reported`** is worked out once, when the fit lands, at the final values,
over the points or reflections the solve used, with the page's own weights:

- all pages: GoF, restrained GoF, observations, restraints, free rows;
- powder: Rwp, Rp, Rexp, both background-corrected values, and whether the
  data are net or total counts; PDF: Rw;
- single crystal: R1, wR2, GooF; reflections in all, unique, and above 2σ;
  R_int, redundancy, d_min; Flack x, and Parsons' estimate with its pairs.

A number that is not in `reported` is not shown as the fit's. It is left out
or named "now".

- `range`, omissions, limits and rows are taken **when the fit starts**,
  before the worker gets a reduced list. `free` and `reported` come from the
  solve that won: a guided fit can end with other rows free than it began.
- Every row's value, held and tied too, is already in `lastResult.parameters`.
- No fingerprint of data, radiation, instrument, structure or settings: a
  change of those clears the result, and a fingerprint can say "changed" when
  nothing was. The first test of section 7 guards this instead.

## 2. A change while the fit runs

Every page gets a **landing key**, as the PDF page has for its settings: a
counter raised by everything that clears a result, by new data, by undo and
history steps, and by another project or page taking its place. A fit keeps
the key it started with. The counter belongs to the app: it only goes up, also
when there is no result to clear, and is neither saved nor restored, so a
page that takes another's place cannot meet an old key again. The same check
stands on every path that writes `lastResult` (plain, guided, prefit, "escape
minimum", "refine structure", moments, supercell, the Copilot's), and all of
them write the same record.

- The key differs, or a value, tie or bound row was edited meanwhile: the fit
  is **not** applied, the page stays as it is and says "The fit was not used:
  Fe1 B was changed while it ran. Refine again."
- Only a row was freed or held: the fit lands. Its values go onto the page's
  rows; the user's switch stays; `free` says what was refined.
- Only the range, omissions, limits or filter changed: the fit lands and is
  out of date at once, with that reason.

## 3. Comparing

`fitStatus(result, page)` gives `current`, `out of date` with its reasons, or
`not known`. It replaces `parametersChangedSince`. All places read this one
object; none works it out again.

1. **Values.** Independent rows: exactly equal (a project file keeps every
   digit). A tied row: equal within 1e-9 of the size of the
   terms in its tie. Only opening an old file can make it differ, and the
   reason then says so.
2. **Rows and ties**, against `rows`: a row added, gone, or tied in another
   way: "the model changed". If opening the file did it, the reason says so:
   "MATERIA brought Al1 occupancy up to date on opening".
3. **Range**: by the points the two windows select, compared point by point,
   since a file need not be in order. A window typed in another unit, or cut
   at the end of the data, over the same points is the same range. A limit
   is rounded to 12 digits where the unit is changed, so 40 comes back as 40;
   how points are selected does not change. On time-of-flight data the
   calculated curve also depends on the lower limit itself: two lower limits
   are two ranges, unless both lie at or before the first point. The list of
   reflections stays as it is.
4. **Reflections**: the ones the user's omissions and the resolution limits
   leave out, as sets, not the limits themselves. The filter: on or off, and
   its cutoffs when on (0 = none). Its new choice is no change: it depends on
   the model.

An empty object, null and an absent entry are the same. It compares contents:
undo, or putting the range back, makes the result current again.

**Not out of date:** freeing or holding a row alone. Its GoF and counts come
from `reported`, so they no longer move with the switch, as they do today.
Bounds, names, colours, notes: nothing.

**No record (old project):** a changed value is still found from
`lastResult.parameters`. Otherwise "not known". A row missing from an old
result is "not known", not "changed". The page says it once, in grey.

**With a valid record** the checks on opening that guess from the agreement
whether an old satellite or merged-data fit still holds
(`reopenSatelliteFit.ts`, `reopenMergedSatellites.ts`, `reopenMergedFit.ts`) are not used. They
delete a good result once a reflection is omitted.

## 4. What each place shows

The old numbers stay visible with the mark.

| Place | Rule |
|---|---|
| Page: verdict, header, result strip, tables, history | "Out of date: the fit range changed. Refine again." No verdict word such as "Excellent" |
| Agreement | the fit's own numbers from `reported`, named "last fit". Numbers for the page as it is are named "now". Never one of each in a pair |
| Report (HTML, Markdown) | the reason in its first lines, then every sentence about the fit uses `reported`: "GoF 1.20 over 401 points from 20 to 60°" |
| CIF and bundle | see below |
| Plot JSON, CSV, viewer | the status and reason as a field or comment line; no esd on a changed row |
| Copilot | `get_state`, `assess_refinement`, stage summaries, tables, diagnoses, and the numbers it may quote (`{{GoF}}`) come from `reported`, with the reason |

**CIF.** Only the range, omissions, limits or filter changed: the file
describes the last fit, whole: its values, esds, agreement, points and range,
all from the record, and the reason in `_refine_special_details`. A value or
the model changed: the file describes the page: no esds, no agreement, and
the reason. The result itself keeps its esds, so putting the value or the tie
back brings all of it back.

**Other results.** The posterior, boxcar scan, mode table, k search and joint
PDF fit have their own rules for when they are dropped or current. Those stay.
Where they quote the last fit they use `fitStatus`, and a posterior made from
a fit that is out of date says so.

Reasons in this order: "a value changed (Fe1 B)", "the model changed", "the
fit range changed", "the reflections used changed". More than one: the first,
then "and 2 more", all in the details.

## 5. What the model reads

In `get_state`, `lastRefinement` gets at most one of `outOfDate` ("the fit
range changed (was 20 to 60, is 20 to 120 deg). These numbers describe the
earlier fit; refine again before quoting them.") and `madeWith` ("not known:
the project was saved before MATERIA recorded what a fit was made with.").
For a current fit the answer stays byte-identical, with one exception: a
single-crystal fit with the outlier filter on. Its numbers are today worked
out again with a new choice of the filter; they become the fit's own. Tool
descriptions do not change.

## 6. The mark "taken as one site"

Older versions could take two atoms on different positions for one site and
tie them. On opening, MATERIA separates them and warns. The warning must stay
after saving, until the structure is loaded again.

- One optional entry on the structure: `takenAsOneSite`, a list of
  `{ labels, kinds }`: the atoms, and what was tied (position, B, anisotropic
  U, occupancy, moment, PDF spin).
- **Found from the saved ties**, after the positions are snapped: two atoms
  that are one site after the snap are no mistake, nor are atoms within 0.2 Å
  that share a moment or spin (owner, 2026-12-26). History entries are
  unpacked first and judged one by one. (Today it looks before the snap; the
  test in `reopenSharedSites.test.ts` that expects this is turned round.)
- **Whenever wrong ties are found, they are handled as on the first opening:**
  separated, and the fit cleared where rows are rebuilt. The mark only decides
  whether the warning stays. So a file that an older version saved in between
  is repaired again.
- Ties kept on the page are repaired too: today the bindings of moments and of
  PDF spins stay shared after opening, and would be found each time.
- Shown while at least two atoms of a group are there.
- Powder rows kept as saved: their tied values are brought up to date. The
  fit then says so by section 3, point 2.

## 7. Tests, written first

- **Every action of the three pages, from one list**: after a fit, do it, and
  the result is cleared, or `fitStatus` gives a reason, or the action is on a
  short list of harmless ones with the reason written beside it. An action
  that is not in the list fails the test.
- **Nothing changed → current**: every bundled example after a fit, save and
  open, undo and redo, a page switch, another axis unit.
- During the fit, on every landing path: a value, a free switch, a tie, the
  range, new data, undo, another project.
- Changed and put back → current. Particle diameter 0 → 1e-10 Å → out of date.
- The filter turned on, its cutoff changed, and turned off → current.
- Data not in order; time-of-flight windows between two points.
- An omission of one reflection beside a satellite that rounds to it; merged
  equivalents. After save and open, `omitted` and `leftOut` name the same
  reflections as before.
- For every place in section 4: a current, an out-of-date and an old fit.
- Files of v0.5.0 and v0.6.0; a damaged and a future record; prompt and
  dump tests byte-identical for a current fit, but for section 5's exception.

`schemaVersion` stays 2: both entries are optional. v0.5.0, v0.6.0 and main at
d4c26919 open a file with such entries without an error (checked). An older
version that fits again writes no record: "not known".

## Left out, on purpose

- Fingerprints (section 1). Optimizer bounds and iteration limits.
- New data that take over a saved page's fit: pull request 316, which comes
  first.
- Restraints, weights, twin laws, riding hydrogens and extinction that came
  inside the loaded structure or data and were switched off: they come back on
  opening, undo and redo, and the record would say "current". No reader puts
  them there today. The first one that does needs pull request 315 before it.
