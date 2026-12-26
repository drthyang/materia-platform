# A falling G(r) file is read in rising r

2026-12-26

## What was wrong

A G(r) file whose rows run from high r to low r was read in that order. The page, the report and the MCP tools take the first point as the lowest r and the last as the highest, so the page opened on a window of one point and nothing was said. The model's Qmax termination was also left out, because it needs a rising grid. Without `rstep` in the header, the r step came out negative.

## What changed

- When a file is recognised as G(r) and r, in the column the file names, strictly falls from the first row to the last, the rows are reversed. Each row keeps its own G and sigma. Every other file is read exactly as before. The order is judged over the rows that give a point, so a row left out as unreadable does not count.
- One helper (`strictlyFalls` in `src/parsers/numberTable.ts`) serves the `.gr` reader (`pdfData.ts`) and the reader of PDFgui fit exports (`fgrData.ts`).
- Which file is taken for a PDF file, and for G(r), S(Q) or F(Q), is decided exactly as before, on the rows in the file's own order. Files taken for S(Q) or F(Q) are read exactly as before, short ones that are not transformed included.

## What moves

GaTa4Se8 demo data (PDFgetX3, X-ray) cut at 6 Å:

| | rising file | falling file, old | falling file, new |
|---|---|---|---|
| window the page opens on | 0.8889 to 6 Å | 0 to 0 Å | 0.8889 to 6 Å |
| points in it | 512 | 1 | 512 |
| fit on 1.5 to 6 Å set by hand: a | 10.357 Å | 19.299 Å | 10.357 Å |
| same: Rw | 0.243 | 0.983 | 0.243 |

A file in rising order, or in any order that is not strictly falling, gives the same result as before.

## Evidence

- `src/app/pdfRowOrder.test.ts`: 25 tests pass; 6 of them fail with the parsers as they were. The falling file's fit equals the rising file's bit for bit.
- Three earlier versions of this change did more, and did harm. One sorted every file: two scans one after the other got an r step of 0, and one stray last row changed the step. The next also turned the rows over before telling what a file holds: an F(Q) file became S(Q), and powder and reflection files named `SQ` became PDF files. The last also turned over S(Q) and F(Q) tables of fewer than 8 rows. Each case is now a test with the values from before the change.
- 3000 generated files, falling ones included, were read by the reader before and by the version before the last correction: detection agreed in all 24000 comparisons and the kind in all 18000 readings.
- Every row of the seven `.gr` files in the repository and of the demo's own data gives its point, in the file's order.

## Not done

- **Files in any other order** (shuffled, two scans in one file, or a falling file with one r given twice) are still read as they stand, and nothing is said. What to do with them is a choice, and not part of this change.
- **A falling G(r) file that is taken for S(Q)** is still misread, as before: it is transformed as if r were Q. Two that do this: a Mantid `G.dat` with `#L G(r) r dG(r)`, G from 9 to 1 and r from 1.7 to 0.9 Å; and an `a.dat` with `version = diffpy.pdfgetx-2.2.1`, no column label and 60 rows whose low-r end averages 1.
- **A falling S(Q) or F(Q) file** can still be taken for the other, or for a powder file, as before: the high-Q end is looked for in the last rows of the file.
- **A project saved with falling points** opens with its points as saved; nothing checks their order. Its window comes out empty (min 30 Å, max 0 Å in a run on the demo data). Load the data file again to correct it.
- **A G(r) passed straight to an MCP tool** as points, not read from a file, keeps the caller's order.
- **Constant-wavelength powder data** in falling 2θ order are read as the same points, but the starting background, scale and zero depend on the row order (`src/app/powderSpec.ts`), so a fit can end elsewhere. One Mn3Ga file gives the same fit both ways, a = 5.41987 Å and Rw = 0.12503, equal to about 10 digits; another, `mn3ga_30k_sim.xye` with `mn3ga.cif` and `mn3ga_30k.instprm` and the MCP tools' default parameters, gives a = 5.4282 Å and Rw = 0.524 rising, but 5.4421 Å and 0.503 falling. The main branch does this too, and it is not changed here.
- **Time-of-flight powder data** in falling order are read wrongly in another way. Each value is taken as the lower edge of its bin, so each point gets the counts of the row beside it. Correcting that needs a choice of how such a file states its bins.
