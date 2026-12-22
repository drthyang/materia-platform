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
| The Copilot's `get_state`, under `data`, beside `observations` | the page's fit window |
| MCP `refine_powder`, `refine_magnetic_powder`, `refine_moments` | the call's `fitRange` |
| MCP `evaluate_pattern` | the whole pattern, as its wR |

It is absent where nothing is left out, and past the page's reflection limit, where nothing
is fitted. Points outside the window are not counted: the user left those out. Nothing
about the fit changes.

## Evidence

`mcp/pointsLeftOut.test.ts`, 5 tests: seven −3 and two zeros are written into the demo's pattern,
and each answer names the nine, a window with three of them the three, and a pattern without
any nothing. The count and `observationCount` add up to the points.

## For the validation

No tool description of the Copilot changes, so the pinned model text stands. Of the bundled
demos one gains the field: Mn₃Ga on POWGEN, "1 zero in data that are not raw counts". A run
on that demo reads about 75 words more in `get_state`.
