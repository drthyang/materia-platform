# The powder curve follows a direct coordinate

Task 035, found by Codex in the review of #286 (older than it): the powder problem's
geometry cache, which reuses the reflection intensities while no geometry row moves,
did not key on a direct coordinate (`atomX`, `atomY`, `atomZ`) or a riding group's
torsion (`ridingTorsion`). After one evaluation, a second with only such a row changed
returned the first curve: a wrong curve, and so a wrong fit, wherever those rows are free.

## What changed

The rows that move an atom are now in the three keys that lacked them:
- `core/workflow/powder.ts` (`GEOMETRY_BINDING_KINDS`): `atomX`, `atomY`, `atomZ`, `ridingTorsion`;
- `core/workflow/magneticPowder.ts` (`MAGNETIC_GEOMETRY_KINDS`): the same four;
- `core/workflow/pdf.ts` (`PAIR_GEOMETRY_KINDS`, which the magnetic PDF shares): `ridingTorsion`
  (it had the coordinates).

A problem without such rows has the same key as before, so its fit is unchanged.

## Evidence

`core/workflow/powderCurveCache.test.ts` (CI runs it): after an evaluation, a second with
only one row changed against a fresh problem at the second values. All five fail on `main`
7142aad1 and pass now:

| Case | On `main` |
| --- | --- |
| Powder (Mn₃Ga synthetic), `atomX`, `atomY`, `atomZ` moved by 0.18 | the first curve returned |
| Powder, a methyl's torsion turned 40° (`hydrogenFragment`) | the first curve returned (633196.40 against 633195.86 at the first point) |
| Magnetic powder (Mn₃Ga's model), `atomX` moved by 0.18 | the first curve returned |

Fits without these rows: a dump of five fits (a single-crystal page fit, a staged powder
fit, a PDF fit, the joint two-phase PDF fit, a magnetic single-crystal fit) is byte-identical
to `main`.

## Checks

Whole-project `npx tsc -b --noEmit` 0 and `npm run lint` 0. 168 related test files
(workflow, refinement, workers, the powder and PDF pages, MCP): 1154 passed, 0 failed.
The full suite runs on CI.

## Not checked

- The PDF torsion case has no test of its own: the key now holds the row, as for the
  coordinates it already held.
- Not opened in the app.
