# The single-crystal page: magnetic moments on the nuclear scale, beside the refined nuclear model

`docs/SINGLE_CRYSTAL.md` §2.5 gives the model: one scale for both parts,
I = k·(|F_N|² + |F_M⊥|²). The page's joint fit did not follow it. **Refine
moments**, **Continue**, **Refine** ended on wrong moments, "converged", with wR
near 0. Found by a read of the code against the documentation, on 2026-12-21.

## What changed, and why

An invented P1 crystal (Mn, O; 183 reflections, no noise), truth 1.5, 2.5,
0.8 µB:

| Nuclear scale | Refine moments | Continue, Refine: before | wR | now | wR |
| --- | --- | --- | --- | --- | --- |
| 1 | 1.50, 2.50, 0.80 | 1.50, 2.50, 0.80 | 0.00 % | 1.50, 2.50, 0.80 | 0.00 % |
| 4 | 1.50, 2.50, 0.80 | 3.00, 5.00, 1.60 | 0.00 % | 1.50, 2.50, 0.80 | 0.00 % |
| 25 | 1.50, 2.50, 0.80 | 7.59, 12.00, 4.03 | 1.51 % | 1.50, 2.50, 0.80 | 0.00 % |
| 100 | 1.50, 2.50, 0.80 | 12.00, 12.00, 9.68 | 17.48 % | 1.50, 2.50, 0.80 | 0.00 % |

Two causes, both in `src/core/workflow/magnetic.ts`:

1. **The magnetic scale was 1 unless a row gave one.** Refine moments passed a
   row tied to the nuclear scale; Continue did not. With no row it is now the
   nuclear scale. A row a caller passes is used as it is: tied, it changes
   nothing (the same bits); free, it is a relative weight and stays free.
2. **The nuclear part was the structure as loaded.** The positions, B's,
   occupancies, extinction, twin fractions and batch scales in the table had no
   effect on the fit, though their rows showed as free; nor had the weighting
   scheme, the distance restraints or the restraint that holds a polar group's
   origin. So Refine moments was wrong too once a position had been refined:
   with one atom 0.02 along a and its B at 1.2, it gave 1.45, 2.15, 0.65 µB.

**The magnetic problem is now the nuclear-only problem with a part added.**
`buildSingleCrystalRefinementProblem` takes the total as a function of its own
nuclear Fc²; `magnetic.ts` adds
k·k_b·Σ_m w_m·|F_M⊥(R_m·h)|², its atoms where, and as large, as the nuclear part
has them. The reflections, weights and restraints are the nuclear-only fit's.
Every route builds this problem: Refine, Prefit, Escape minimum, Refine moments,
the ranking of groups, the extinction test, the worker and the pool, the plot,
the Copilot, the supercell panel.

Beside it:

- Under a weighting scheme the joint fit re-evaluates its weights at its own
  total Fc², as the nuclear-only fit does.
- The supercell panel expands the structure as refined. It took the one loaded:
  the same error. The supercell carries no riding rule or restraint, which name
  the base cell's atoms.

## Review round 1

- **A tied row entered the supercell panel with its own stored value.** The
  page's refined structure applied each row's value without resolving the ties.
  A tied row's value is right after a fit and when the tie is made; it is stale
  after its leader is edited and after a reset, until the next fit. The fit and
  the plot resolve the ties themselves, so they were right.
- It is repaired at the source, the page's refined structure
  (`pageView(m).refinedStructure`), so it also moves what else shows that
  structure in those two states: the 3-D view, the CIF, the report, the Agent's
  `structure_table`, `bond_geometry` and checks, and the values a switch of the
  ADP model, a riding rule or a change of hand starts from. Each showed a value
  the plot beside it did not have. After a fit, and on loading the repository's
  six CIF files, nothing moves.
- The parameter's own row still shows its stored value until the next fit.
- What the supercell panel leaves out is documented, with its size
  (`docs/SINGLE_CRYSTAL.md` §2.5), and the expansion is no longer called exact.

## Evidence

- `src/app/singleCrystalMoments.test.ts` (11 tests): the table above, the plot,
  Escape minimum, refined positions and B's, a reopened project, ties. 7 of the
  first 8 fail before the change; the two on ties fail before review round 1.
- `src/core/workflow/magneticSingleCrystal.test.ts` (18 tests, 15 fail before):
  - the intensities of a moved model, with extinction, batches and a twin, to
    10⁻⁹ of a calculation written in the test, which shares no code with the
    engine;
  - with the moments at zero, the intensities, observations and weights of the
    nuclear-only problem bit for bit: after a position shift, a B, an occupancy,
    both kinds of extinction, a twin law, a weighting scheme, each with batch
    scales;
  - the joint fit started at the truth stays there; started away from it, with
    every atom displaced, the moments, the scale and two B's are within 2.0 esd
    over ten noise seeds, rms 1.01 (60 seeds: worst 3.4, rms 1.02).
- **Nuclear-only and powder magnetic fits: bit for bit as before.** 33 cases
  (corundum with both extinction models, batches and Laue data; riding hydrogens
  and restraints; an inversion twin, a merohedral twin, a disorder; each with
  and without a weighting scheme; a magnetic powder fit), 704 055 numbers.
- In the app: the crystal at scale 4, Refine moments, Continue, Refine: scale 4,
  1.5, 2.5, 0.8 µB.

## What changes for users

- Moments refined with a nuclear model whose scale is not 1 are smaller by √k
  than before, and right.
- Freed positions, B's, occupancies, extinction, twin fractions and batch scales
  refine in the joint fit. In a polar group with every position free, the origin
  is held.
- **A project saved with wrong moments reopens with them.** Its values are not
  changed. The plot of Fo² against Fc² shows them at the right scale, so they no
  longer fit; **Refine** finds the right ones.
- No text the Copilot reads changed. The numbers it reads of a joint fit do.

## What it means for the validation

No golden or pinned number moved: none has a single-crystal magnetic fit at a
scale other than 1.

## Not done

- **Extinction of the magnetic part: the owner's choice.** The nuclear part has
  the nuclear-only fit's y(|F_N|²); the magnetic part has none, as documented.
- R1, wR2 and GooF on the page, and the σ filter, still compare with the nuclear
  part alone: 12.5 % for the exact fit above. A separate change.
- **Set λ or the probe** restarts the scale from the nuclear part alone
  (`optimalScale`).
- At k = 0, Refine moments holds the page's scale. A scale fitted without the
  moments is too large, and the moments come out small until Refine frees both
  (1.19, 1.98, 0.64 µB in the app above, where the scale started at 4.72).
- The supercell panel fits one scale: no extinction, twin, batch scales or
  weighting scheme. With extinction x = 1 and x = 3 in invented data, a true
  3.00 µB came out 3.10 and 3.27 µB.
- `expandStructureToSupercell` does not rotate an anisotropic ADP for a site's
  symmetry images, and two replicas can share a label at an offset of 10 cells or
  more. Older than this change.
- The powder page (`refinedPhasesOf`) and the PDF page (`refinedPhases`) build
  their refined phases from the rows without resolving ties too. Seen in the
  code only: not reproduced, not changed.

## Checks

`npm run lint` and `npm run build` are clean. `npm test`: 514 files passed, 42
skipped; 4924 tests passed, 404 skipped; 0 failed.
