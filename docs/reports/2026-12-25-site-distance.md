# Two atoms more than one cell apart are two sites

2026-12-25

## What was wrong

Two atoms were taken as one shared site when their coordinates differ by more than 1 along an axis and agree along the others, for example x = 0 and x = 1.25. The second atom then had no B, position or occupancy of its own, and nothing said so. Coordinates outside 0 to 1 are legal in a CIF.

The cause: The periodic distance was `min(d, 1 - d)`, which is negative for d > 1.

## What changed

One shared function, `fractionalDistance`, wraps the difference into the cell first. It is used in the six places a difference above 1 can reach: single-crystal and powder/PDF site grouping, moment grouping, the k-search panel, the star labels of distortion modes, and `almostEqualFractional`. Tolerances and comparisons are unchanged.

## What moves

(C at 0, O at 1.25, B(O) = 4, a = 6 Å, neutrons, F² of 300; the hand value is the truth in the test):

| | old | new | by hand |
|---|---|---|---|
| B(C) = 0 | 77.84 | 64.59 | 64.59 |
| B(C) = 1 | 68.70 | 59.40 | 59.40 |

On the powder and PDF pages the second atom also got occupancy 0 (the site's total minus the first atom), so it was missing from the calculation. It now keeps its own.

## Projects saved with the error

Opening a project or returning to a history step checks the saved rows. If a pair was grouped by mistake, one note names the whole group. It lists up to six atoms and counts the rest. The last atom can be affected even if it shares the first atom's position. Its occupancy depends on all the others.

A moment row can tie several sites to the same magnitude. In `Fe1+1 M 1 (Mx) =|M| Co1`, `Fe1+1` can mean Fe1 and one more atom or a single atom named Fe1+1. Co1 shares only the magnitude. Equal magnitudes alone give no warning. When the labels of the file's atoms do not settle which is meant, the row gives no note. This needs labels such as Fe, Fe+1 and Fe+1+1 in one structure.

The warning changes no parameter values. On the powder page the rows and fit stay as saved. The note reads “C1 and O1 were treated as one site by mistake when this project was saved. Load the structure again and refit.”

The single-crystal and PDF pages rebuild the rows. If a fit was saved, they clear it and add “Its last fit was cleared.” This also applies when the only saved fit is a PDF boxcar run. They remove error bars even when the file has no fit result. The PDF page also removes spin parameter errors and the last boxcar run. It keeps the scan plan.

One limit remains. If the user saves the project again without loading the structure again, the single-crystal and PDF pages give no note the next time, because the saved rows are now separate. The values from the old fit are still there, for example an occupancy of 0. The powder page keeps giving the note.

## Evidence

- 300,000 random pairs agree with a brute-force nearest image; for differences up to 1 the result is bit-identical to the old one.
- Of the 8 CIF and mCIF files in the repository, 6 can be read here; none has two coordinates more than 1 apart. The other two are refused before this code (no space group in the file).
- Opening tests read serialized projects. They check shared moments, occupancy groups and fit errors. A PDF symmetry mode or a shared quadrature amplitude alone gives no warning.
- Powder, PDF and single-crystal projects really saved by main give the note. Projects with a pair 0.25 apart, or with a real shared site written one cell away, give none and keep their fit.
- The three example projects open and save byte for byte as before.
- The full test suite was not run locally; CI runs it. The validation's pinned results were not rerun.

## Not done

- The note does not repair the project. On the powder and PDF pages the second atom keeps occupancy 0 until the structure is loaded again.
