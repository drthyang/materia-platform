# The per-reflection tools name a satellite (task 034)

Found by the reviewers of #276 and #284. The Copilot's `reflection_equivalents`,
`omit_reflections` and `keep_reflections` took whole indices only (`agent/tools.ts`: each index
`z.number().int()`), so a satellite, whose indices in the nuclear cell are H + k, could not be
named: not looked at against its equivalents, not left out, not kept.

## What changed

- **The schemas** take any finite index: a satellite at its indices in the nuclear cell, as the
  file writes them (1 0 0.3333).
- **The match** (`agent/scTools.ts` `fileIndices`): a typed index within 0.001 of the file's is
  it (0.333 for 0.3333), the tolerance that already tells a satellite from a line
  (`core/diffraction/satellites.ts` `INDEX_TOLERANCE`); `reflection_equivalents` also through a
  Laue equivalent. What is omitted, kept or shown is the file's own indices.
- **A satellite not in the fit** (no magnetic model on the page, where the fitted set leaves the
  satellites out): `omit_reflections` says so: "no measurement 1 0 4.333 in the fit: a
  satellite is in it only once a magnetic model is applied on the page, and its indices are the
  file's own".
- **The descriptions** (model-visible), word for word:
  - `reflection_equivalents`: "Single-crystal page only. Every measurement of one reflection
    (whole indices, or a satellite at its indices in the nuclear cell, as the file writes them
    (h + k: 1 0 0.3333), a typed index within 0.001 of the file's being it) and of its symmetry
    equivalents (the Laue class): …"
  - `omit_reflections`: "Single-crystal page only. Leaves single measurements out of the fit by
    their indices (whole, or a satellite at its indices in the nuclear cell, as the file writes
    them (h + k: 1 0 0.3333), a typed index within 0.001 of the file's being it) and batch, as
    SHELXL's OMIT h k l: …"; its `omit`: "Measurements to leave out, by the file's own indices
    (a satellite's as the file writes them)".
  - `keep_reflections`' `reflections`: "The failed measurements to keep, by the indices
    failedMeasurements gives (a satellite's as the file writes them)".
  - The schemas: each index `{"type": "number"}` (was an integer).

## Evidence

`agent/satelliteTools.test.ts`: the schemas take 0.3333 and refuse Infinity; `fileIndices`
matches 0.333 to 0.3333, not 0.332, and −1 0 −0.333 to 1 0 0.3333 through P −1; `omitPlan`
omits 1 0 4.3333 typed 4.333 and restores it; a satellite not in the fit is refused with the
reason. On `main` 3a29bc76 every one of the three schemas refuses 1 0 0.3333 (the other
tests need the functions this change adds). The model-text snapshots change in these
three tools only. `toolScope.test.ts`'s bound on the PDF scope's share of every tool's
text is 0.36 now (it was 0.35; the share is 0.3502): the PDF scope did not change, the whole
shrank (the three schemas lost their integer bounds).

## What changes for users

The Copilot can look at, leave out or keep a satellite's measurement on the single-crystal page
under a magnetic model. Nothing else changes.
