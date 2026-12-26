# Reverse R centring in a hexagonal CIF

The written operations set the R centring. The reader combines the
generators first. If they give the translation (⅓, ⅔, ⅓), the cell is
reverse. A Hall symbol, a suffix or a chosen setting cannot override
that translation. With only the primitive rotations, the reader adds
the obverse points.

## Decimal translations

A rounded third can hide an allowed reflection. Six times 0.3333 is
1.9998. The absence test rejected 006 because it expected a whole number.

The reader checks the whole list of operations. In a magnetic CIF it
checks the operation and centring loops together. The SHELX reader still
reads its SYMM lines one by one, with its own rule for rounded fractions.

Every shift must fit the grid of twelfths. A decimal third, sixth or
twelfth must have at least three decimal places and be the exact value
rounded or cut at that many places. So 0.167 and 0.1666 are sixths, and
0.1676 and 0.084 are not. Quarters, halves and whole numbers must
be exact. Fractions stay as written.

If every shift fits, the reader restores the rounded values. If even one
shift falls outside the grid, such as 0.2508, it keeps every number as
written. This preserves cancellations such as 2 × 0.084 − 0.168 = 0.
For a complete list without duplicates, the CIF exporter keeps the
written operations. Reading them again gives the same translations.

The test cell has a = b = 5 Å, c = 12 Å and γ = 120°. Fe is at
(0.13, 0.27, 0.19). The table counts powder families from d = 1 to 12 Å
for full operation lists.

| Space group | Written third | Before (main) | Now |
| --- | --- | ---: | ---: |
| R 3 obverse | 1/3 | 59 | 59 |
| R 3 obverse | 0.3333 | 3 | 59 |
| R 3 obverse | 0.333 | 0 | 59 |
| R 3 reverse | 1/3 | 21 | 59 |
| R 3 reverse | 0.3333 | 0 | 59 |
| R 3 reverse | 0.333 | 0 | 59 |
| P 31 | 0.3333 | 171 | 174 |

Obverse R 3 requires −h + k + l to be a multiple of three. Reverse R 3
requires h − k + l to be a multiple of three. Full lists and two
generators give the same 59 families for each setting. The tests cover
exact thirds and decimals with three to six places. All 20 cases kept
the operation order and reflection families after CIF export and import.

With four decimal places, P 31 and P 62 gave only l = 3 along 00l.
Both now give l = 3, 6, 9 and 12. P 61 gave none. It now gives l = 6
and 12.

## Operation counts

Adding thirds can give a number just below one. The reader now treats
a translation within 0.001 of a whole number as zero when comparing
operations. This also holds for 0.999 itself, whichever way a sum reached
it. A shift of 31/32 stays distinct from zero. The SHELX reader compares
operations in the same way.

| Input | Before | Now |
| --- | ---: | ---: |
| R 3 obverse, full list with 0.3333 | 30 | 9 |
| R 3 obverse, two generators with exact thirds | 18 | 9 |
| R −3 c obverse, shifts written as `1/2+1/3` and `1/2+2/3` | 42 | 36 |

If an R 3 list repeats the identity and omits one operation, the reader
restores all nine distinct operations in either setting.

All 564 complete lists in the space group table kept their order.
With one operation per rotation, only two results changed. R 3 c went
from 21 to 18 operations and R −3 c from 42 to 36. Of the 511 nonempty
obverse R 3 subsets, 44 lost extra rows. The other 467 kept their order.

## Reverse intensities

Adding obverse points to a reverse list gave 27 operations for R 3 and
252 for R −3 c. The reader now keeps 9 and 36 respectively.

For Fe at the origin in the same cell, Uiso = 0.01 Å². These neutron F²
values use a scattering length of 9.45 fm.

| Reverse R 3 with Hall R 3 | Operations | 101 | 011 | 110 | 003 |
| --- | ---: | ---: | ---: | ---: | ---: |
| With extra obverse points | 27 | 0 | 0 | 6790.7 | 7057.2 |
| Reverse only | 9 | 0 | 784.8 | 754.5 | 784.1 |

A general R −3 m site has 36 images. Its intensities agree with the
obverse structure after reversing a and b and changing (h, k, l) to
(−h, −k, l).

## Saved projects and limits

Saved projects retain their stored operations, also those with decimal
thirds. Reload the original CIF to correct them. A list with both sets of
lattice points cannot tell us which setting the file used.

A file with both rounded thirds and a shifted origin is ambiguous.
The reader keeps the numbers as written, as on main. Some allowed
reflections can still appear absent. The same holds for a list with
decimal thirds beside shifts such as 1/8 or 1/16.

A shifted origin can give a shift that is exactly a rounded twelfth, such
as 0.583. If all the other shifts also fit the grid, the reader takes it
as 7/12.

A shifted origin can still give the wrong operation count in rare cases,
because the reader compares operations on a grid of twelfths. P 3 2 1
with origin (0.6176, 0.4926, 0) gives 7 operations instead of 6.

The FullProf `.pcr` and page labels still say only R 3. The lost-centring
message quotes the obverse rule. An explicit R supercell bound assumes
obverse and child decomposition rejects reverse. A C symbol with a
written I translation still gives four lattice points.

## Checks

The shifted lists for obverse and reverse R 3, P 31, P 61, P 63/m and
R −3 c kept the operation counts and allowed reflections of the unshifted
lists written with fractions. The 18 cases used origins with three,
four and five decimal places.

A wider check used 20 space groups and 13,590 lists with random shifted
origins, written with three to five decimal places. Main counted the
operations correctly in 12,776 lists. The reader now does so in 13,556.
No list that main counted correctly is now wrong. The SHELX reader went
from 12,749 to 13,549, also with none lost.

The crystal, magnetic and parser tests gave 1,700 passes and 79 skips.
With the reader from main, 56 of the tests fail.
TypeScript and ESLint passed.
