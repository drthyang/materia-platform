# Reverse R centring in a hexagonal CIF

The written operations fix the setting. For an R group in a hexagonal
cell, the reader first closes the operations in the file. Two generators
can produce the reverse translation (⅓, ⅔, ⅓) even when neither lists it
directly. If the group contains that translation, the reader keeps the
reverse lattice. A Hall symbol, a suffix or a chosen setting cannot
override it. With only the primitive rotations, the reader still adds
the obverse points.

## Reverse files

Ten of the 12 tests in this group fail on 9a559af8, and all 12 pass now.
R 3 gave 27 operations, whether the file has the plain symbol, Hall `R 3`,
`R 3 :H`, `R 3 :R`, `R 3 r`, decimals such as `x+0.3333,y+0.6667,z+0.3333`
or a chosen setting of `R 3:R`. Each now gives the nine operations in file
order. R −3 c with Hall `-R 3 2"c` gave 252 operations. It now keeps all 36
in order.

For Fe at the origin of R 3, a = b = 5 Å, c = 12 Å and Uiso = 0.01 Å²,
the three lattice phases cancel unless h − k + l is a multiple of three.
The neutron F² values below use a scattering length of 9.45 fm.

| R 3 with Hall R 3 | Operations | 101 | 011 | 110 | 003 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Before | 27 | 0 | 0 | 6790.7 | 7057.2 |
| After | 9 | 0 | 784.8 | 754.5 | 784.1 |

Two generators also give nine operations. A general R −3 m site has 36
images. Its intensities agree with the obverse structure after reversing
a and b and changing (h, k, l) to (−h, −k, l).

## Comparison with 9a559af8

All eight repository CIF and mCIF files gave the same operations in the
same order. So did all 564 tabulated settings, both with full lists and
with one operation per rotation. All 511 nonempty subsets of obverse R 3
matched, including the 44 that already produced extra rows. Each comparison
ran with and without a Hall symbol. The subset check also covered `R 3 :H`,
`R 3 :R` and `R 3 r`.

## Six extra rows in obverse R −3 c

Both versions read 36 operations when the z shifts are written as `5/6`
and `1/6`. Writing the same shifts as `1/2+1/3` and `1/2+2/3` gives 42,
with or without Hall. Rounding puts some sums just below one. The reader
counts six operations twice. The load message shows 42. This behaviour
is unchanged.

The run used the same cell and Fe site as above. To isolate the effect of
the six rows, the comparison removed only those rows from a copy of the
parsed model. All 32 powder families from d = 1 to 6 Å and all their neutron
F² values matched exactly. The neutron PDF used a scale of one, zero damping
and broadening, and a 0.01 Å step from 0.5 to 12 Å. All 1,151 points matched
exactly.

| Quantity | 36 rows | 42 rows |
| --- | ---: | ---: |
| Fe multiplicity at (0, 0, 0) | 6 | 6 |
| Multiplicity at (0.13, 0.27, 0.19) | 36 | 36 |
| Neutron F² (1 0 4), fm² | 3012.809638 | 3012.809638 |
| Powder multiplicities (1 0 4), (2 −1 3), (0 0 6) | 6, 12, 2 | 6, 12, 2 |
| Number density, atoms/Å³ | 0.02309401 | 0.02309401 |
| Mass density from 55.845 g/mol, g/cm³ | 2.141572 | 2.141572 |
| G(3.50 Å), Å⁻² | 3.786830 | 3.786830 |

The number of rows fixing the origin rises from 6 to 12. The site symmetry
still has order 6. The atom and reflection counts use distinct positions
and indices.

The CIF, the GSAS-II bundle's CIF and the magnetic CIF each wrote 42 rows
instead of 36. One extra row was `x,y,z+1.000`. Both CIFs read back as 42.
The magnetic CIF with k = 0 read back as 36. The FullProf `.pcr` files were
byte-for-byte identical, including the Fe occupancy of 0.16667. The PDFfit2
`.stru` files were identical and listed six atoms.

## Imports and saved projects

New imports on the single-crystal, powder and PDF pages and through the
client use the reverse reflection condition. The output fields stay the
same. Validation arm A keeps its recorded values. Arms B and C use the
corrected intensities for reverse input.

Old single-crystal, powder and PDF projects retain all 27 saved operations.
A translation such as (0, 0, ⅓) fits neither conventional R lattice.
It cannot tell us which setting the file originally used.

## Left open

For reverse R 3, CIF, magnetic CIF and the bundle's CIF keep the nine
operations on rereading. The `.pcr` gives only R 3, which defaults to obverse.
Page labels also say only R 3. The lost-centring message quotes the obverse
rule. An explicit R supercell bound assumes obverse and child decomposition
rejects reverse. A C symbol with a written I translation still gives four
lattice points.

## Checks

The 13 targeted test files gave 237 passes. Ten tests needed unavailable
local data. Type checking and lint on the two TypeScript files passed.
The full suite and the validation runs were not repeated.
