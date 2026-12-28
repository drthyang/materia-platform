# A notice for atoms almost on a special position

2026-12-27

## What was wrong

A file that writes ⅓, ⅔ as 0.333, 0.667 puts the atom 0.0003 of the cell off its special position, and its symmetry copies a little over 0.001 apart.
MATERIA places an atom on the position only when the copies lie within 0.001 in each coordinate. This one stays where the file has it and is counted too often: at 0.333 0.667 0.334 in P3₁12 it is counted 6 times, where the position has 3. Nothing said so.

## What changed

Loading a structure file now names such atoms, beside the notices already there:

> Fe1 is almost on a special position: as written in the file it is counted 6 times in the cell, on the position it would be 3. If it belongs there, write that position to four decimals in the file (1/3 as 0.3333) and load it again. If the atom is truly split, ignore this.

Several atoms share one line: up to six names with their counts, "and N more", the advice once.

An atom is named when a symmetry copy that the engine counts as a separate atom lies within 0.1 Å. The special position is the average of the near copies, repeated until it settles; a copy once near stays in the average, so the position is one that all of them share. If it does not settle, or a near copy is still counted apart there, no line is given. Nor is one given when the atom is not counted more often than there, or when the count there is not a true one: that count times the number of operations that keep the atom there must be the number of operations. In a large cell it can be untrue for a complete, exact group, because the engine takes points within 0.001 of a cell edge as one, and does so unevenly among several copies: 5 in place of 6 in P622 with a = 73 Å. Both counts are the engine's own (`siteMultiplicity`).

An atom is left out when its stated `_atom_site_site_symmetry_multiplicity` equals the count it has: the file then says that it is split. Any other statement changes nothing, a negative disorder group included.

A structure gets no line at all when one of its operations has a roughly rounded shift, farther than 0.0001 from a whole twenty-fourth: 0.333 and 0.33 for ⅓, but not 0.3333. The engine's counts cannot be trusted there. Within that limit the position is averaged with the exact shifts from the first average on; with 0.3333 itself the average crept along a two-fold axis, and in R32 it ended at a count of 3 where the axis has 9, or gave no line.

It is shown for a CIF, a magnetic CIF and a SHELX file, as the first file, with Replace CIF and Load CIF, and with Add CIF; and for the PDF page's local structure and parent. For a parent the line gives no counts, because the page goes on holding the loaded child, not the parent.

No position, count, occupancy, fit value, saved file or Agent text changes.

## Left out

- Opening a saved project, Back and Forward: a fit can have moved the atom since, and the stored position would give a wrong count.
- The PDF page's mode CIF: its atoms are displaced from the parent's positions on purpose.
- The MCP tools, whose text the Agent reads.

## Evidence

- 1,191 public CIFs that load (9 of 1,200 do not), 16,484 sites. As published, 57 atoms in 39 files are named. No file of the 57 atoms states a multiplicity under the name that MATERIA reads.
- By the multiplicity or order that the files state under any name, the notice is right for 28 atoms and false for 11 (split atoms); for 18 the file states neither.
- The same files rounded to three decimals: 1,833 atoms are counted more often than as published, and 1,831 of them are named. Four more atoms are named that are not counted more often than as published. (Rounding a final 5 the other way gives 1,860 miscounted atoms, 1,858 of them named.)
- The advice: each of the 1,890 atoms named in the rounded files, and each of the 57 named as published, was written at its special position with four decimals and loaded again. All then have the special count. The position was worked out by a separate average, along free coordinates too.
- The counts named equal the expanded cell for all of these, and the model the page holds right after a load, also where Fe1 had a fitted shift before (powder, single crystal, PDF): a load starts the rows again, so no shift survives.
- Structures, saved projects, reopened projects, and CIF and FullProf exports of the 1,200 files are byte-identical to main (dbc25319). For four files with very large cells the saved project was compared with a small structure's rows, because main needs minutes to build theirs.
- A sweep of 26,400 invented atoms, 0.002 to 0.23 Å from 44 points of high or lower symmetry in P6mm, P6/mmm, P-3m1, Pm-3m, Fm-3m and Fd-3m (both origins): 22,324 have a copy within 0.1 Å that is counted apart. All are named, none of the others is, and the second count is always the one at the position found by a separate orthogonal projection onto the points that all copies once near share.
- All 230 space groups with exact operations (each origin or axis setting offered where a number has more than one), 78,300 invented atoms, 4,645 of them named: no atom with a copy counted apart within 0.1 Å is left without a line, and a grey group, which lists each operation twice, gives the same line.
- Large cells: all 230 groups with exact operations, cell edges of 40 to 120 Å, 148,009 invented atoms 0.02 to 0.12 Å off special positions, 18,694 of them named. Every second count is the exact orbit of the position found by the separate projection. 35 atoms with a copy counted apart get no line: for 19 the engine's count on the position is not the exact one, the other 16 have a copy at the engine's limit of 0.001. Without the check of the count, a quarter of this sweep gives 8 wrong counts.
- Ten groups with thirds in their shifts (R groups, P3₁12, P6₁22, P6₂22), written to four, five and six decimals and cut after four, against the same projection: 3,864 atoms with the list as written, also through the magnetic reader, all with the right count. Through the plain CIF reader no count is wrong, but 3,366 of 3,966 atoms get no line (see "Not done").
- No public file has a shift that silences the line; one, COD 1558583, has a shift with five decimals.
- The rule takes about 50 ms for all 1,191 files, a few ms at most for one. A grey Fm-3m file with 384 operations is held to a time limit in a test.
- With the whole rule taken out, the tests that expect a notice fail. The test on the stated multiplicity fails without that part of the rule.

## Not done

- The names `_atom_site_symmetry_multiplicity` and `_atom_site_site_symmetry_order` are not read, so the notice cannot use what a file states there. A split atom is therefore often named too; the line says to ignore it.
- A negative disorder group (SHELXL's PART −n) does not silence the line, because such an atom can really be counted too often: N1' of COD 4110686 has occupancy 1 and symmetry order 2, the formula needs 4 N in the cell, and 8 are counted.
- After Back the line stays until the next load, as the "Placed" line does, unless the step has a note of its own.
- A SHELX atom tied by a free variable can get two lines together: with x = 0.3335 from the free variable and y = 0.666 in P-3m1, "Fe1 left as read: its coordinates are tied by a free variable." and then this line (6 times, 2 on the position). At 0.333, 0.667 this line stands alone; at 0.3331, 0.6669 only the first does, and the count is 2. In the first two cases the free variable is what must be corrected, and this line does not say so.
- A parent CIF that the PDF page refuses shows no line.
- The line does not name the position to write.
- A file that writes ⅓ as 0.333 or 0.33 in its operations gets no line, also for atoms that are counted too often. So does a list with exact operations about an origin such as 0.1, which is no twenty-fourth, and a list with other shifts, such as 1/5 or 1/16.
- An R group in a plain CIF whose operations write ⅓ with decimals gets no line, even with six decimals: the reader composes the operations, takes the sums as new ones and holds some of them more than once, so the check of the count fails. With a symbol beside the list, or with shifts written 1.3333 and 1.6667, a composed shift can also lie just past the limit of 0.0001. With ⅓ written as 1/3 the line comes. One of the 1,191 public files has decimals in its shifts.
- A magnetic file whose list lacks operations is counted with the list as it stands. The check of the count silences most of these, right counts included, but not all; the line can then give a count on the position that the full group does not have: P3₁12 without −y,x−y,z+⅓ and x,x−y,−z says 4 and 2, the group has 6 and 3.
- The position meant can lie farther from the atom than 0.1 Å, because only the copy must be that near: 0.18 Å in a tested case in P6mm, up to about 0.2 Å near a six-fold axis. A nearer position of lower symmetry is then passed over.
- In a very skewed cell four decimals may not be enough: with the operation −x−30y, y, z (γ = 3.8°) an atom written at its position to four decimals is still counted twice.
- In a very long cell four decimals can put the atom on a second special position too: 0.003 0.00054 0.2 in Pmm2 with b = 96 Å is named with 2 on the position, but 0.0000 0.0005 0.2000 loads with 1.
- In a cell of about 100 Å or more even ⅓, ⅔ written with three decimals lies more than 0.1 Å from its copy and is not named.
- In a SHELX file whose site factor is already the one of the special position, the cell holds the same number of atoms before and after the correction, because the occupancy makes up for the count. The line does not say so.
- With two decimals an atom can lie more than 0.1 Å from its copy and is then not named.
- The atoms are still counted as before until the file is corrected.
