# Two atoms more than one cell apart are two sites

2026-12-25

## What was wrong

Two atoms could be taken as one shared site when their coordinates differed by more than 1 along an axis and agreed along the others, for example x = 0 and x = 1.25. The second atom then shared the first atom's B and position shifts without warning. Coordinates outside 0 to 1 are legal in a CIF.

The cause: The periodic distance was `min(d, 1 - d)`, which is negative for d > 1.

## What changed

One shared function, `fractionalDistance`, wraps the difference into the cell first. It is used in the six places a difference above 1 can reach: single-crystal and powder/PDF site grouping, moment grouping, the k-search panel, the star labels of distortion modes, and `almostEqualFractional`. Tolerances and comparisons are unchanged.

## What moves

(C at 0, O at 1.25, B(O) = 4, a = 6 Å, neutrons, F² of 300; the hand value is the truth in the test):

| | old | new | by hand |
|---|---|---|---|
| B(C) = 0 | 77.84 | 64.59 | 64.59 |
| B(C) = 1 | 68.70 | 59.40 | 59.40 |

On the powder and PDF pages O1 also got occupancy 0 (the site's total minus C1's occupancy), so it was missing from the calculation. Loading the structure now gives O1 its own occupancy.

## Projects saved with the error

Opening a project or returning to a history step checks the saved rows. Two atoms that are one site after the snap to special positions are no mistake (until 2026-12-26 the check used the coordinates as saved). A shared moment is judged at the refined positions too, and atoms within 0.2 Å keep it ([report](./2026-12-26-one-site-warning.md)). The PDF local structure is not snapped and is judged as saved. One note names up to six affected atoms per model and counts the rest. The last atom in an occupancy sum can be affected even if it shares the first atom's position. Its occupancy depends on all the others.

A moment row can tie several sites to the same magnitude. In `Fe1+1 M 1 (Mx) =|M| Co1`, `Fe1+1` can mean Fe1 and one more atom or a single atom named Fe1+1. Co1 shares only the magnitude. Equal magnitudes alone give no warning. If both Fe+1 and Fe+2 could give the size of the Fe group, the row gives no note.

On the powder page the ties, free or held settings and fit stay as saved, and so do the values, except that a tied row shows the value its tie gives. The note reads “C1 and O1 were treated as one site by mistake when this project was saved. Load the structure again and refit.”

The single-crystal and PDF pages rebuild the main structure's rows. If its grouping was wrong, they clear its saved fit. They remove error bars even when the file has no fit result. The PDF page also removes spin parameter errors and the last boxcar run. It keeps the scan plan.

An occupancy that followed the wrong sum can change when the rows are rebuilt. With Fe1 and Co1 at x = 0 and Ni2 and Mn2 at x = 1.5, Mn2 went from −0.7 to 0.3 on the PDF page. On the powder page it stayed at −0.7. The single-crystal page had no automatic occupancy sum. Mn2 stayed at 0.3 there.

The PDF page keeps the local structure's rows, fit window and Rw. If only the local structure was affected, the main fit stays. The note says which structure to load again, or asks for both.

## Limits

The note cannot recover the original values. Since 2026-12-26 it returns at each opening until the structure is loaded again ([report](./2026-12-26-one-site-warning.md)). Before that, it was gone once the rebuilt rows were saved. On the single-crystal and PDF pages saving after opening was enough.

On the powder page, changing the number of background terms rebuilds the rows. In the C1 and O1 example, changing the count from two to three left O1 at occupancy 0. It still does, but the note now stays. Load the affected structure again and refit.

In an affected powder project saved before 2026-10-25, a real shared site has no occupancy tie either, and it stays without one, because every row opens as saved. Its occupancies can then refine to a sum other than 1. Load the structure again before refitting.

## Evidence

- 300,000 random pairs agree with a brute-force nearest image; for differences up to 1 the result is bit-identical to the old one.
- Of the 8 CIF and mCIF files in the repository, 6 can be read here; none has two coordinates more than 1 apart. The other two are refused before this code (no space group in the file).
- Opening tests read serialized projects. They check shared moments, occupancy groups and fit errors. A PDF symmetry mode or a shared quadrature amplitude alone gives no warning.
- Powder, PDF and single-crystal projects really saved by main give the note. Projects with a pair 0.25 apart, or with a real shared site written one cell away, give none and keep their fit.
- The three example projects open and save byte for byte as before.
- The full test suite was not run locally; CI runs it. The validation's pinned results were not rerun.
