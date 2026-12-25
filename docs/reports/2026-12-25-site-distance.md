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

(the owner chose "say so on opening", 2026-12-25)

When such a project is opened, or the user goes back to such a step in its history, one note names the atoms. No parameter value is changed.
- Powder: "C1 and O1 were treated as one site by mistake when this project was saved. Load the structure again and refit." The saved fit stays, because the rows open as they were fitted.
- Single crystal and PDF: the note also says "Its last fit was cleared." These pages build separate rows on opening, so the saved fit no longer belongs to the model on the page. The fit result and the parameter errors are taken off, as the program already does in similar cases.

## Evidence

- Round 1: 10 of the 52 tests in the four test files fail on main and pass here.
- 300,000 random pairs agree with a brute-force nearest image; for differences up to 1 the result is bit-identical to the old one.
- Of the 8 CIF and mCIF files in the repository, 6 can be read here; none has two coordinates more than 1 apart. The other two are refused before this code (no space group in the file).
- The note: with the three source files of the opening path put back, 10 of 62 tests fail; here all pass, and 171 with the other opening and project tests.
- Powder, PDF and single-crystal projects really saved by main give the note. Projects with a pair 0.25 apart, or with a real shared site written one cell away, give none and keep their fit.
- The three example projects open and save byte for byte as before.
- The full test suite was not run locally; CI runs it. The validation's pinned results were not rerun.

## Not done

- The note does not repair the project. On the powder and PDF pages the second atom keeps occupancy 0 until the structure is loaded again.
