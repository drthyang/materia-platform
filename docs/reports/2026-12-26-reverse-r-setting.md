# Reverse R setting in a hexagonal CIF

2026-12-26

## What was wrong

An R group in a hexagonal cell can be written in two settings, obverse and reverse.
A CIF that listed the reverse operations also got the obverse centring points, so R 3 had 27 operations instead of 9 and each atom was counted three times.
Allowed reflections such as 011 came out as zero.

## What changed

- The written operations decide. If together they give the translation (⅓, ⅔, ⅓), the cell is reverse and no obverse points are added. A Hall symbol, a suffix or a chosen setting does not overrule this. With only the primitive rotations, the reader still adds the obverse points.
- Two shifts that differ from a whole number only by the computer's rounding (1/3 + 2/3) now count as the same operation. Before, a list given by a few generators could get double rows.
- A list with a repeated operation loses the copy, and a missing operation is filled in.
- The hint about a lost centring names the reflections that the reverse cell forbids (h − k + l not a multiple of 3).
- A symmetry list that writes shifts as rounded decimals, such as 0.333, now gives a note: MATERIA can then count wrong, how many operations it reads, and to check that number or write fractions. Exact decimals (0.5, 0.25, 0.125) give no note.

## What users see differently

Fe at the origin, a = b = 5 Å, c = 12 Å, U_iso = 0.01 Å², neutron F² (b = 9.45 fm), reverse R 3:

| | Operations | 101 | 011 | 110 | 003 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Before | 27 | 0 | 0 | 6790.7 | 7057.2 |
| Now | 9 | 0 | 784.8 | 754.5 | 784.1 |
| By hand | 9 | 0 | 784.8 | 754.5 | 784.1 |

By hand: the three lattice points add up only when h − k + l is a multiple of three, then F² = (3 × 9.45)² exp(−4π² × 0.01/d²).

R −3 c in the reverse setting had 126 operations (written in fractions) and now has 36.

A saved project keeps the operations it was saved with. Load the CIF again to correct it.

## Not solved here

A list with rounded decimal shifts can still be counted wrong. The number can differ from before: reverse R 3 with 0.3333 gave 72 operations and now gives 18, where 9 is right. The common (obverse) setting is as before: R 3 written in full with 0.6667 and 0.3333 gives 30 operations, not 9. The note says to check it; a new way to compare shifts is planned.
A FullProf `.pcr` export and the page still write only R 3, without the setting. FullProf then builds the obverse operations, which are wrong for this cell.
The SHELX reader has its own rule for decimals and gives no such note.

## Evidence

- In 36,000 invented lists with a shifted origin and three or four decimals (15 groups, two series), main counted 24,610 right and this version 24,940. None that main counted right is wrong now.
- In 1,750 invented obverse lists of two to six operations with two decimals (0.67), and 1,750 with three, main counted 210 right in each and this version the same ones.
- The seven R groups in the reverse setting, written in full as fractions: main 0 right, now 7. Written as decimals: 0 in both.
- The eight CIF and mCIF files in the repository read the same as on main, digit by digit.
- 23 of the new tests fail on main.
- 2,223 tests pass and 84 are skipped in the parser, crystal, magnetic, export and tool folders.
