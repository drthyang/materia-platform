# Each phase's own errors in the exports

2026-12-22 · CIFs of a fit of more than one phase

## What a user saw

A refined row is bound to what it moves by a name: "a" for the cell, the site's label
for its position, displacement and occupancy. Phases share these names. The CIF writer
takes the esds from the rows it is given, and two callers gave it the rows of every
phase, so the last row of a name was written.

Three invented phases with the same site labels, exported for GSAS-II:

| | Fitted | Main phase's CIF before | Now |
| --- | --- | --- | --- |
| a (Å) | 4.45, esd 0.0001 | 4.450(2), the third phase's | 4.45000(10) |
| x of O1 | 0.251, esd 0.0002 | 0.251(5), all three added in quadrature | 0.2510(2) |
| U of O1 (Å²) | B 0.79, esd 0.04 | 0.0100(15) | 0.0100(5) |
| occupancy of O1 | 0.91, esd 0.003 | 0.910(14) | 0.910(3) |
| U₁₁ of Mn1 (Å²) | 0.012, esd 0.0004 | 0.012(6) | 0.0120(4) |

A main phase that was held got the other phase's errors as well. The second and third
phases were written without any. The values were right in every file.

## Where

| Export | Before | Now |
| --- | --- | --- |
| GSAS-II bundle, page and MCP `export_bundle` | main phase: another phase's esds; the others: none | each its own |
| PDF page: CIF and mCIF, of the header, the 3D card and "For a MOTIF figure" | every phase: the last phase's | each its own |
| Powder page: CIF and mCIF | right | unchanged |
| PDFgui bundle, and its mCIF | right | unchanged |
| Reports, powder and PDF | right | unchanged |
| FullProf bundle | writes no esds | unchanged |
| Single-crystal page | one phase | unchanged |

## A phase that is not passed to MCP

`export_bundle` takes the other phases as `extraPhases`. Without them, their rows moved the
main phase: its CIF and `.pcr` had the cell of the last phase, 5.06 Å in place of 4.45 in
the example, and nothing said so. It is refused now, and the message names the phase. A
fit of one phase whose rows carry another id is exported as before.

## Evidence

`core/export/phaseEsds.test.ts`, 10 tests. Every value and esd is typed in the test, and so
is what a CIF writes of them. On the code before, 8 fail, on the numbers above; the
report's tables and the PDFgui bundle were right already.

Not checked: the CIFs in GSAS-II itself, and a real fit.

## What changes for users

**Export again** a GSAS-II bundle, or a CIF or mCIF from the PDF page, of a fit of more than
one phase. Nothing has to be refined again.
