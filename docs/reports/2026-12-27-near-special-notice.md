# A notice for atoms almost on a special position

2026-12-27

## What was wrong

A file that writes ⅓, ⅔ as 0.333, 0.667 puts the atom 0.0003 of the cell off its special position, and its symmetry copies a little over 0.001 apart.
MATERIA places an atom on the position only when the copies lie within 0.001 in each coordinate. This one stays where the file has it and is counted too often: at 0.333 0.667 0.334 in P3₁12 it is counted 6 times, where the position has 3. Nothing said so.

## What changed

Loading a structure file now names such atoms, beside the notices already there:

> Fe1 is almost on a special position: as written in the file it is counted 6 times in the cell, on the position it would be 3. If it belongs there, write that position to four decimals in the file (1/3 as 0.3333) and load it again. If the atom is truly split, ignore this.

Several atoms share one line: up to six names with their counts, "and N more", the advice once.

An atom is named when a symmetry copy that the engine counts as a separate atom lies within 0.1 Å, and the special position (the repeated average of the near copies) is counted less often. Both counts are the engine's own (`siteMultiplicity`).

An atom whose file says that it is split is left out: the stated `_atom_site_site_symmetry_multiplicity` equals the count it has, or the disorder group is negative (SHELXL's PART −n, in a CIF or a SHELX file). Any other statement changes nothing.

It is shown for a CIF, a magnetic CIF and a SHELX file, as the first file, with Replace CIF and Load CIF, and with Add CIF; and for the PDF page's local structure and parent. For a parent the line gives no counts, because the page goes on holding the loaded child, not the parent.

No position, count, occupancy, fit value, saved file or Agent text changes.

## Left out

- Opening a saved project, Back and Forward: a fit can have moved the atom since, and the stored position would give a wrong count.
- The PDF page's mode CIF: its atoms are displaced from the parent's positions on purpose.
- The MCP tools, whose text the Agent reads.

## Evidence

- 1,191 public CIFs that load (9 of 1,200 do not), 16,484 sites. As published, 57 atoms in 39 files lie almost on a special position and are counted more often than there; 34 of them, in 29 files, are named. The other 23 have a negative disorder group. No file of the 57 states a multiplicity under the name that MATERIA reads.
- By the multiplicity or order that the files state under any name: of 28 atoms where the notice is right, 16 are named and 12 are not; of 11 where it is false (a split atom), 2 are named and 9 are not; of 18 without a statement, 16 are named and 2 are not.
- The same files rounded to three decimals: 1,833 atoms are counted more often than as published, and 1,828 of them are named (1,831 without the rule on split atoms). No other atom is named. (Rounding a final 5 the other way gives 1,860 miscounted atoms.)
- The advice: each of the 1,890 atoms that the rounded files give when their marks for split atoms are ignored, and each of the 57, was written at its special position with four decimals and loaded again. All then have the special count. The position was worked out by a separate average, along free coordinates too.
- The counts named equal the expanded cell for all of these, and the model the page holds right after a load, also where Fe1 had a fitted shift before (powder, single crystal, PDF): a load starts the rows again, so no shift survives.
- Structures, saved projects, reopened projects, and CIF and FullProf exports of the 1,200 files are byte-identical to main (dbc25319). For four files with very large cells the saved project was compared with a small structure's rows, because main needs minutes to build theirs.
- The rule takes 45 ms for all 1,191 files, 1.3 ms at most for one. A grey Fm-3m file with 384 operations is held to a time limit in a test.
- With the whole rule taken out, the tests that expect a notice fail. The two tests on atoms marked as split fail without that part of the rule.

## Not done

- A split atom that the file does not mark is named too; the line says to ignore it. The older name `_atom_site_symmetry_multiplicity` and `_atom_site_site_symmetry_order` are not read.
- An atom with a negative disorder group can still be counted too often, and nothing says so. SHELXL-97 files can give its occupancy for the special position: N1' of COD 4110686 has occupancy 1 and symmetry order 2, the formula needs 4 N in the cell, and 8 are counted.
- After Back the line stays until the next load, as the "Placed" line does, unless the step has a note of its own.
- A SHELX atom tied by a free variable gets the same line. There the free variable is what must be corrected, and the line does not say so.
- A parent CIF that the PDF page refuses shows no line.
- The line does not name the position to write.
- With two decimals an atom can lie more than 0.1 Å from its copy and is then not named.
- The atoms are still counted as before until the file is corrected.
