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
the example, and nothing said so. It is refused now, and the message names the phase.

The rule: a row each phase has its own of (cell, atoms, scale, preferred orientation,
anisotropic size and strain) may be bound to the structure's id, the data's, or that of a phase
passed. Any other id is refused. One exception, a single phase renamed since its fit: nothing
is bound to the structure's own id, no other phase is passed, and there is exactly one other id.
A main phase with no row at all beside one phase not passed looks the same, and passes; the
app always names its other phases.

## Found in review (round 1)

| | Before | Now |
| --- | --- | --- |
| A main phase with a scale and a held cell, two others not passed | main a = 6.63(3), the third phase's | refused |
| Second a tied, "= 2·main a", main a 4.45(1) | 8.90000 | 8.90(2) |
| An occupancy that is 1 − 0.800(3) | 0.2000 | 0.200(3) |
| Supercell mCIF, k = (0, 0, ½), a 4.45(1), c 5.200(4) | 4.45000, 10.40000 | 4.450(10), 10.400(8) |
| The same, an atom the 4-fold places, U₁₁ 0.0100(4), U₂₂ 0.0200(10) | 0.01000, 0.02000 | 0.0200(10), 0.0100(4) |

The tied rows were missing in the GSAS-II bundle alone, on the page and over MCP; every
other export had them. The bundle takes them from the same function now (`withEsds`).

The last row is a wrong **value**, found while giving the supercell its esds: where the
magnetic group splits a site's orbit, an atom placed by a rotation had the U tensor of the
listed atom, not turned. The mCIF at k = 0 turned it already.

## Found in review (round 2)

The first guard judged the cell and atoms, and the scale and the like, by two rules, and three cases came through.

| | Before | Now |
| --- | --- | --- |
| Structure renamed; a scale of "old-main", a cell of "missing" (8.8) | main a = 8.80000 | refused: two ids |
| A cell of an unknown id, beside a phase passed that has no row | exported | refused |
| Main with its cell rows and no scale; one scale row of "second" (7.5), not passed | main's scale 7.5 in the `.pcr`; so with preferred orientation, and the other five kinds were let through | refused |

Stricter: a scale bound to an id the data had before they were read again is refused beside the
main phase's own rows. It cannot be told from another phase's. The app binds its rows anew whenever
data are loaded.

## Evidence

`core/export/phaseEsds.test.ts`, 42 tests. Every value and esd is typed in the test, and so
is what a CIF writes of them. The supercell's are worked out by hand: a length n times the
parent's has n times its esd, a coordinate along it an nth, and the 4-fold (−y, x, z)
exchanges x with y and U₁₁ with U₂₂. The report's tables and the PDFgui bundle were right
already.

Not checked: the CIFs in GSAS-II itself, and a real fit.

## What changes for users

**Export again** a GSAS-II bundle of a fit of more than one phase or with tied rows, a CIF or
mCIF from the PDF page of more than one phase, and an mCIF of a magnetic supercell with
anisotropic U. Nothing has to be refined again.
