# The points left out, said by the Copilot and MCP

2026-12-22 · the owner's decision of 2026-12-22, after [zero counts](./2026-12-22-zero-counts.md)

## What was missing

A powder fit leaves some points out: a repeated negative value (GSAS's −3), zeros judged
padding, and zeros in data that are not raw counts. The page says so above the plot. The
Copilot and an MCP client saw only the number of points fitted, and could quote a wR
without knowing that it is of part of the data.

## What changed

`pointsLeftOut` has the number, the reasons with the number for each, and what they mean, from
the function that writes the page's line and its "?" (`leftOutNote`):

```json
{ "count": 9,
  "why": "7 at the repeated value −3 (a mask), 2 zeros in data that are not raw counts",
  "meaning": "A repeated negative value is taken for a mark of points without data: …" }
```

| Where | Window |
| --- | --- |
| The Copilot's `get_state`, under `data`, beside `observations` | the page's fit window, as far as the reflection list reaches |
| Its answers that give a wR: `refine` (the Prefit too), `assess_refinement`, `diagnose_fit`, `rank_next_parameters`, `check_cell_symmetry`; in the magnetic step `magnetic_state`, `rank_magnetic_groups`, `choose_magnetic_group`, `refine_moments`, `continue_magnetic_refinement`. `count` and `why` alone: what the reasons mean is in `get_state` | the same |
| MCP `refine_powder`, `refine_magnetic_powder`, `refine_moments`, `check_cell_symmetry`, `rank_next_parameters` | the call's `fitRange` |
| MCP `evaluate_pattern` | the whole pattern, as its wR |
| The report, HTML and both Markdown: "111 fitted, 9 left out of the fit and wR: 7 at the repeated value −3 (a mask), …" | the same |

**The report's number of points was wrong.** "wR = … over N points", its "Points" and its "Fit
window" row counted every point of the window, also those left out and, on the app's page, those
past the end of the reflection list. They are the points fitted now, the number the page and the
Copilot give.

MCP's `assess_refinement` takes the result and no pattern, so it cannot count them; the
refinement before it has said so.

It is absent where nothing is left out, and past the page's reflection limit, where nothing
is fitted. Points outside the window are not counted: the user left those out. Nothing
about the fit changes.

**One window for both counts.** Where the reflection list ends inside the fit window (the X-ray
form-factor table's end, a time-of-flight profile's), the points past it are not fitted, and
"fitted" did not count them, while "left out" did count a mask or a zero among them. The page, the
report and the Copilot now count both up to the list's end, so that the two add up; the points
past it have their own line. MCP counts both over the call's `fitRange`, as before: its
`observationCount` does not stop at the list's end.

A change that only repeats the wR on the page (`set_background`, `set_fit_range` and the like) does not carry the field.

## Evidence

`mcp/pointsLeftOut.test.ts`, 12 tests: seven −3 and two zeros are written into the demo's pattern,
and each answer names the nine, a window with three of them the three, and a pattern without
any nothing. The count and `observationCount` add up to the points.

## For the validation

The description of the Copilot's `get_state` has one sentence more, so its pinned model text
changed. **The Mn₃Ga POWGEN demo** has one such point, a zero at 131,582 µs. The demo opens on the
window 9,349–113,673 µs, which ends before it: the Copilot says nothing until the window is
widened past it. MCP's `evaluate_pattern` reads the whole pattern and does say it.
