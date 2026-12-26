# A G(r) file is read in rising r

2026-12-26

## What was wrong

A G(r) file whose rows run from high r to low r was read in that order. The page, the report and the MCP tools take the first point as the lowest r and the last as the highest, so the page opened on a window of one point and nothing was said. The model's Qmax termination was also left out, because it needs a rising grid. Without `rstep` in the header, the r step came out negative.

## What changed

- `src/parsers/pdfData.ts` puts the points in rising r. Each row keeps its own G and sigma. Rows with equal r all stay, in the file's order.
- `src/parsers/fgrData.ts` does the same for a PDFgui fit export (`.fgr`).
- S(Q) and F(Q) rows were already sorted before the transform. But S(Q) is told from F(Q) by the high-Q end of the table, and that was looked for in the last rows of the file. It is now the last quarter in rising Q.

## What moves

GaTa4Se8 demo data (PDFgetX3, X-ray) cut at 6 Å:

| | rising file | falling file, old | falling file, new |
|---|---|---|---|
| window the page opens on | 0.8889 to 6 Å | 0 to 0 Å | 0.8889 to 6 Å |
| points in it | 512 | 1 | 512 |
| fit on 1.5 to 6 Å set by hand: a | 10.357 Å | 19.299 Å | 10.357 Å |
| same: Rw | 0.243 | 0.983 | 0.243 |

A falling S(Q) file named `.fq` (as StoG writes it) was transformed as F(Q). A falling S(Q) `.dat` was not recognised and went to the powder reader. Both now give the result of the rising file.

A file already in rising order gives the same result as before.

## Evidence

- `src/app/pdfRowOrder.test.ts`: 7 of 17 tests failed before the change, all pass after. The falling file's fit equals the rising file's bit for bit.
- The seven `.gr` files in the repository and the demo's own data parse to the same bytes as before (SHA-256 of the whole pattern).

## Not done

- **A project saved with falling points** opens with its points as saved; nothing checks their order. Its window comes out empty (min 30 Å, max 0 Å in a run on the demo data). Load the data file again to correct it.
- **A G(r) passed straight to an MCP tool** as points, not read from a file, keeps the caller's order.
- **Constant-wavelength powder data** do not have this error: a falling 2θ file (Mn3Ga example) gives the same fit, a = 5.41987 Å and Rw = 0.12503 both ways, equal to about 10 digits.
- **Time-of-flight powder data** in falling order are read wrongly in another way. Each value is taken as the lower edge of its bin, so each point gets the counts of the row beside it. Correcting that needs a choice of how such a file states its bins.
