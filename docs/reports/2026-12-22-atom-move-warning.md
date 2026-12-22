# A warning when one refinement cycle moves an atom far (THY-128)

The owner chose a warning that changes no result (option 4, 2026-12-12) and confirmed
the limit, 0.5 Å (2026-12-22). The work was done on `feat/atom-move-warning`
(2026-12-13); this report is of that work with today's `main` merged in, its evidence
redone at the new head.

## What changed, and why

After each accepted cycle the engine asks the problem how far the cycle moved its atoms
(`RefinementProblem.atomMove`, optional; every structural builder takes it from
`core/workflow/atomMove.ts`). The distance is Cartesian, in the cell after the cycle,
between the positions before and after, lattice translations removed (the nearest image,
on oblique axes too); coordinates, symmetry and distortion modes and riding groups
count. A cycle over `ATOM_MOVE_WARNING` = 0.5 Å is recorded with the atom, the distance
and the cycle (`diagnostics.largeAtomMoves`; a staged fit keeps every stage's, and
several phases are named). The reading is wrapped so that it can never stop or alter a
step: no step, status or number of a fit changes.

The page's result, the Agent's refine output, `assess_refinement` and the reports say it
in one line, worded once in `core/diagnostics/atomMoveReading.ts`.

## Merging today's main

`main` was about 270 commits ahead. Two files were resolved by hand:
- `core/workflow/singleCrystalRefinement.ts`, the problem's return line: `main`'s line
  (no analytic columns for a total, nuclear + magnetic, fit) with the branch's
  `...withAtomMove([{ structure, bindings }], parameters)` added.
- `CHANGELOG.md`: both sides kept, the branch's entry first under "Added".

Since the branch, `main` added the joint two-phase PDF fit (`pdfTwoPhaseJoint.ts`), whose
problem is built of two PDF problems and carried no reading: it now carries both, the
average's and the local structure's, by phase.

## Every fit path

| Path | Reading |
| --- | --- |
| Powder, one phase and several; staged | `powder.ts`, `multiPhase.ts`; the staged fit keeps every stage's |
| Le Bail | no row places an atom: no reading |
| Single crystal, and nuclear + magnetic | `singleCrystalRefinement.ts` (the magnetic problem is built through it); the page's parallel fit builds the same problem (`buildProblemForSpec`) |
| PDF: one phase, several, several datasets | `pdf.ts` |
| PDF joint two-phase ξ fit (new on `main`) | `pdfTwoPhaseJoint.ts`, this merge |
| Magnetic powder, magnetic PDF | `magneticPowder.ts`, `mpdf.ts` |
| Posterior (`sample_posterior`) | an ensemble MCMC, no refinement cycles: no reading |
| The Agent | the refine output's `atomMoveWarning`; `assess_refinement`'s finding |
| MCP | the refine tools' results carry `diagnostics.largeAtomMoves`; `assess_refinement`'s finding |

The single-crystal page's fit as it is now: satellites left out without a model (#278)
and a batch scale held (#283) are part of the problem the reading reads.

## Model-visible text, word for word

- One line (the page, the reports' caveat "Atom move", `assess_refinement`'s summary):
  "ATOM moved D Å in cycle N: more than 0.5 Å in one cycle." With several cycles: "ATOM
  moved D Å in cycle N, the largest of M cycles that each moved an atom more than 0.5 Å."
  The atom is followed by its phase in brackets where there are several, and the cycle by
  "of stage S" in a staged fit.
- Behind the page's "?", and `assess_refinement`'s detail: "A cycle normally moves an atom
  by a small fraction of a bond length. A move this large means the step left the
  neighbourhood the fit started in: a start far from the minimum, or a row with no size of
  its own to limit its first step (a mode amplitude at 0). The warning changes no number of
  the fit. Check the refined positions and distances before using them; if they are wrong,
  go back to the values before this refinement and free fewer position rows at a time. The
  move is the distance between the atom's positions before and after the cycle, lattice
  translations removed."
- The Agent's refine output, after the one line: "A step this large usually left the
  neighbourhood the fit started in: check the refined positions and distances before going
  on. The warning changes no number of the fit."

## Evidence at the new head

| Claim | Test (CI runs every one) | Without the change |
| --- | --- | --- |
| The known answer, by hand: monoclinic (β = 110°), O1 from x 0.92, z 0.40 to x 0.07 (across the cell edge), z 0.49: Δr = (a·Δx + c·cos β·Δz, 0, c·sin β·Δz), 0.797616 Å; a whole cell translation added changes nothing | `atomMoveAtHead.test.ts` "the known answer" | `main` has no reading |
| The single-crystal page's fit (satellites left out, batch 2 held): a start 1.5 Å off moves O1 0.895 and 0.559 Å in cycles 1 and 2; exactly those cycles are recorded, as an independent reading of every cycle gives them; the report states it | "the single-crystal page's fit" | `main` has no reading |
| The joint two-phase PDF fit carries the reading, by phase | "main's joint two-phase PDF fit" | fails at `500921d2` (the merge, before this wiring) |
| A project saved before (#275's fixture): opens, its fit stays, no warning | "a project an earlier version saved" | — |
| The branch's own: the distance, lattice translations, the cell after the cycle; recorded with the cycle; no number changed; staged; phases; modes; the words; the assessment; the report checks; the page's line; the Agent's output | `atomMove.test.ts`, `atomMoveReading.test.ts`, `atomMoveWarning.test.ts`, `resultAtomMove.dom.test.ts` (21 tests) | — |
| Every fit bit-identical to `main` | a dump of five fits run on `main` 7142aad1 and here, compared byte for byte with `largeAtomMoves` left out: the single-crystal page fit above, a staged powder fit (Mn₃Ga synthetic), a PDF fit, the joint two-phase PDF fit, a magnetic single-crystal fit (Mn₃Ga) | identical |

## Checks

Whole-project `npx tsc -b --noEmit` 0 and `npm run lint` 0. 342 related test files
(refinement, workflow, diagnostics, export, the Agent, MCP, the pages, ui): 2864 passed,
0 failed. The full suite runs on CI.

## Not done

- Not opened in the app.
- The fit dump covers five fits, not every builder; the rest rest on the engine's reading
  being wrapped (it cannot change a step) and on the branch's test of it.
