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
  "ATOM moved D Å in CYCLE: more than 0.5 Å in one cycle." With several cycles: "ATOM
  moved D Å in CYCLE, the largest of M cycles that each moved an atom more than 0.5 Å."
  The atom is followed by its phase in brackets where there are several. CYCLE is "cycle
  N"; "pass P, cycle N" in a fit refined again at its own weights where more than one pass
  ran; "cycle N of stage S" in a staged fit. D has two decimals where they read above 0.50,
  three where those read above 0.500; otherwise "ATOM moved just over 0.5 Å in CYCLE: …".
- Behind the page's "?", and `assess_refinement`'s detail: "A cycle normally moves an atom
  by a small fraction of a bond length. A move this large means the step left the
  neighbourhood the fit started in: a start far from the minimum, or a row with no size of
  its own to limit its first step (a mode amplitude at 0). The warning changes no number of
  the fit. Check the refined positions and distances before using them; if they are wrong,
  go back to the values before this refinement and free fewer position rows at a time. The
  move is the distance between the atom's positions before and after the cycle, lattice
  translations removed; in a Prefit or an Escape restart, a cycle is measured from that
  restart's own start."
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

## Review round 1

Codex and Claude: BLOCKER, both confirming the distance, the records, the atoms named,
the fits bit-identical with the reading left out, saved projects and the one line. Each
item reproduced first: the five tests of `atomMoveRound1.test.ts` all fail at `8511640d`.

| Item | Case | Before (8511640d) | Now |
| --- | --- | --- | --- |
| 1 | A single-crystal fit under SHELXL's WGHT (0.01 0), refined again at its own weights; O1 started 1.5 Å off | the last pass's records only: the far move of pass 1 lost (the page's Refine, the Agent, the magnetic single-crystal fit) | every pass's records, each with its pass: "O1 moved 1.07 Å in pass 1, cycle 1: …" (`refineReweighted`); one pass, no pass named, as before |
| 2 | The joint two-phase PDF fit, Fe1's shift started at 0.3 | no `largeAtomMoves`, no word | `largeAtomMoves` on the fit, and the one line among its warnings, which the ξ panel, the worker and `fit_two_phase_correlation_length` give |
| 3 | Cell (1, 10, 5 Å; 90, 90, 5°), O1 displaced (0, 0.3, 0) | 2.0057 Å (the 27 images searched) | 0.2617 Å, as a brute force over 81 × 11 × 11 images finds: every image the metric allows within the best distance is searched (|nᵢ + dᵢ| ≤ R·|a*ᵢ|) |
| 4 | 0.5019 Å | "moved 0.50 Å: more than 0.5 Å" | "moved 0.502 Å": two decimals, or as many more as show the move is over the limit |
| 5 | The account behind "?" | — | ends "…; in a Prefit or an Escape restart, a cycle is measured from that restart's own start." |

The five fits of the bit-identity dump are again byte-identical to `main` with
`largeAtomMoves` left out. One expectation of the branch's own test changed: the account's
new last clause.

## Review round 2, the last

Codex: BLOCKER; Claude: no blocker. No reviewer sees this round: every case is listed
with its result. The three tests "review round 2" in `atomMoveRound1.test.ts` fail at
`b16d90d6`.

| Item | Case | Before (b16d90d6) | Now |
| --- | --- | --- | --- |
| 1 | WGHT 0.01 0, only O1's x shift free with its minimum at −0.03: pass 1 ends stalled, no second pass | "… in pass 1, cycle 1" | no pass named; where more than one pass ran each keeps its pass (round 1's test) |
| 2 | Cells (100, 0.6, 5 Å; γ 1°), (1, 10, 5 Å; γ 0.02°), (1, 50, 5 Å; γ 0.05°), O1 displaced (0, 0.3, 0) | the search box grew as R·|a*|: 620 ms a call in the second cell | an LLL-reduced basis (δ = ¾) first, then the same bounded search in it: under 1 ms a call in all three, equal to a brute force bounded from the cell's own metric |
| 3 | 0.81, 0.5019, 0.5004 and 0.5 + 10⁻¹¹ Å | "0.5004 Å", "0.5000000000 Å" | "moved 0.81 Å", "moved 0.502 Å", "moved just over 0.5 Å", "moved just over 0.5 Å" |
| 4 | The documents | — | this report's word-for-word list and `docs/REFINEMENT_ENGINE.md` give the forms of items 1 and 3 |

The five-fit dump stays byte-identical to `main` with `largeAtomMoves` left out.

## Checks

Whole-project `npx tsc -b --noEmit` 0 and `npm run lint` 0. 343 related test files
(refinement, workflow, diagnostics, export, the Agent, MCP, the pages, ui): 2872 passed,
0 failed (round 2). The full suite runs on CI.

## Not done

- Not opened in the app.
- The fit dump covers five fits, not every builder; the rest rest on the engine's reading
  being wrapped (it cannot change a step) and on the branch's test of it.
