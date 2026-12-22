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

And, in round 1, the magnetic PDF's form-factor envelope follows the occupancies, and a
site's orbit is reused only for the exact position it was worked out at.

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

Whole-project `npx tsc -b --noEmit` 0 and `npm run lint` 0. Related test files (workflow,
refinement, diffraction, workers, the powder and PDF pages, MCP): see the pull request for the
round's count, 0 failed.
The full suite runs on CI.

## Review round 1

Codex: BLOCKER, on two older caches of the same kind; Claude: no blocker. Each item
reproduced first: the three tests of `curveCachesRound1.test.ts` all fail on `main` 7142aad1.

| Item | Case | On `main` | Now |
| --- | --- | --- | --- |
| 1 | Magnetic PDF, invented P 1 Mn²⁺/Fe²⁺ (4.7, 5.2, 5.7 Å; β 104°), Mn's occupancy 1 → 0.25 | the form-factor envelope kept from the first evaluation: G(r) off (1.3247 against 1.3606 at the first point) | the envelope worked out again when an occupancy moves (`mpdf.ts`): the curve a fresh problem gives |
| 2 | P −1, Mn at x = 0.00049 then 0.00051 | the orbit keyed on coordinates rounded to 10⁻⁴: one image reused where a fresh orbit has two, and the powder curve with it | the orbit kept with its exact position, reused for that position only (`distinctSiteOps`): the orbit and the powder curve a fresh problem gives |
| 3 | A PDF fit of a methyl's torsion, from 25°, on G(r) made at 40° | stays at 25° | 40° |
| 4 | The words | — | the changelog and this report say only what these tests show |

Ordinary fits: the five-fit dump is byte-identical to `main`. Speed, the median of three
runs after a first: a staged powder fit of the Mn₃Ga synthetic pattern, 36 ms here against
35 ms on `main`; twenty single-crystal fits of the synthetic example, 2 ms on both (too short
to tell). The riding hydrogens' analytic columns of the powder and PDF problems are a task
of their own (036).

## Not checked

- Not opened in the app.
- Speed on a large structure.
