# The supercell panel fits the page's whole nuclear model

2026-12-21 · follows #267

## What a user saw

**Refine magnetic supercell** fits a modulated moment to a nuclear and a
satellite file. It refined with one scale. The extinction, twin fractions, batch
scales and weighting scheme on the page were left out, so the moment took them
up, and nothing said so. An invented trigonal crystal, 3 µB, no noise:

| In the data, and on the page | Before | wR | Now |
| --- | --- | --- | --- |
| a scale alone | 3.001 µB | 8.1 % | 3.000 µB |
| extinction (SHELXL x = 1) | 3.329 | 16.4 % | 3.000 |
| extinction x = 3 | 3.811 | 24.5 % | 3.000 |
| extinction x = 30 | 6.202 | 34.8 % | 3.000 |
| a twin fraction of 0.35 | 2.964 | 27.8 % | 3.000 |
| the satellites in a batch of scale 1.4 | 3.325 | 16.5 % | 3.000 |
| all three (x = 30) | 6.831 | 43.8 % | 3.000 |

"Before" is the old panel's own steps on this crystal, whose displacements are
anisotropic: hence 8.1 % with a scale alone (the next item).

Two more errors were in the supercell itself:

- **Anisotropic displacements were copied to every symmetry image**, not turned
  with it, so the supercell scattered as another crystal. P2, 5 Å,
  U = (0.02, 0.03, 0.04, 0.012, 0.008, 0.004), doubled c: |F(110)|² was 59.398,
  and is 61.740.
- **Two atoms could share a label.** The three cell offsets ran together, so
  (0, 1, 10) and (0, 11, 0) were both `…_0110`. k = (0, 1/12, 5/12) has 144 atoms
  and had 142 labels; the two that share one shared a moment.

## How each term carries over

The supercell is another description of the same crystal. With D = diag(nᵢ),
N = n₁n₂n₃ and h′ = D·h, |F′|² = N²·|F|² for both parts, and k′ = k/N².

| Term | In the supercell | Why |
| --- | --- | --- |
| SHELXL extinction x | x/N² | y depends on x·\|F\|²; d, λ and 2θ do not change |
| Becker–Coppens Eg, Es | the same | y depends on x·\|F\|²/V², and V′² = N²·V² |
| Twin law R | D·R·D⁻¹ | it acts on indices |
| Twin fractions, batch scales | the same | shares of the crystal, and of the measurement |
| WGHT a, b | a, b·N² | b multiplies the scale; P is on the data's scale |
| σ | the same | the measurement's own |

A twin law can take a satellite to a point where the other domain has no
reflection: with k = (¼, 0, 0), (h + ¼, k, l) goes to (k, h + ¼, −l). The formula
gives a number there that means nothing, so such a domain adds nothing
(`scatters`). Every law the page accepts is a matrix of integers in the base
cell, so this changes no fit but the supercell's.

The panel's problem is the joint fit's (`magneticSupercellFit`,
`refineMagneticSingleCrystal`), not a second calculation. These terms are held:
the nuclear reflections decided them on the page. The scale and the moments
refine. Under a weighting scheme the best start is refined again with the
weights of its own Fc², as the page's Refine does.

A lattice point's indices are kept as the integers they are: D·R·D⁻¹·h gives
14.999999999999998 for 15, and the structure-factor plan would cut it to 14.

## Review round 1

- **A twin's index was cut, not rounded** (both reviewers). k = (1/3, 1/11, 0),
  the twin (k, h, −l) at 0.35, one Mn: (0 5 0) had 9.0434 where 13.9129 is right.
  `domainIndices` now gives whole indices. What counts as whole is within 10⁻⁶;
  it was 0.01, and a law whose row takes two other axes, of 11 and 12 cells, puts
  a point 1/132 from a node. `twinIndices.test.ts` holds three laws over all pairs
  of multiplicities up to 12 to integer arithmetic, and two to intensities worked
  out by hand.
- The table's "Before" had the anisotropic displacements already turned.
- **One k-domain is assumed**, now said beside the panel's result. Three equal
  k-domains read 3·√⅓ = 1.73 µB for 3. A twin on the page is not such a case, also
  where it turns k away: the fit gives each satellite its own domain's share, and
  the moment is 3.000.

## Decided here

- **Batches.** A satellite in batch 2 takes the nuclear file's batch 2: the two
  files are one measurement. A batch the nuclear file does not have is on the
  first batch's scale.
- **Labels** keep one digit per offset up to ten cells along an axis, as they
  were (`Fe1_1_203`), and take two beyond (`Fe1_1_000110`). Nothing parses a
  label: the bindings name it whole, and no project saves one.

## Evidence

- `magneticSupercellFit.test.ts` (20 tests): the intensities of a trigonal
  (γ = 120°) and a monoclinic (β = 107°) crystal, worked out in the base cell by
  `testSupport/modulatedCrystal.ts` with no code of the engine, each term on and
  all together, to 10⁻⁹ of the strongest. For all five extinction models the
  supercell's nuclear intensities are the base cell's fit's, and so are the
  weights. Each of the seven rules above, broken on purpose, fails tests.
- `supercellMoments.test.ts` (10 tests): the table above, through the page. With
  noise, every term on and a weighting scheme, the moment is off by its esd: rms
  pull 1.09 over 100 seeds, 1.01 without the scheme.
- **Isotropic fits with none of these terms are bit for bit as before**: 40
  invented crystals in four groups and five k, 320 numbers (scale, moments,
  esds, wR, GooF).
- In the app: the crystal above with x = 3, Refine, then Refine magnetic
  supercell: scale 40 and x = 3 as made, 3.00 µB, wR 0.0 %.

## Not done

- **The magnetic part has no extinction**, as documented: the owner's choice.
- The panel uses every reflection of the nuclear file. The page's omitted
  measurements, resolution range and σ filter do not apply to it, as before.
- `merge_magnetic_supercell` (MCP) gives reflections alone; a caller carries the
  other terms over.
- The populations of the k-domains (the star of k) are not modelled.
- A starting amplitude of 0 stays at 0.

## Checks

`npm run lint` and `npm run build` are clean. `npm test`, with #268 merged
in: 519 files passed, 42 skipped; 5026 tests passed, 404 skipped; 0 failed.
