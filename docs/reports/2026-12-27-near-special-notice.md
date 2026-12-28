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

It is shown for a CIF, a magnetic CIF and a SHELX file, as the first file, with Replace CIF and Load CIF, and with Add CIF; and for the PDF page's local structure and parent. For a parent the line gives no counts, because the page goes on holding the loaded child, not the parent.

No position, count, occupancy, fit value, saved file or Agent text changes.

## Left out

- Opening a saved project, Back and Forward: a fit can have moved the atom since, and the stored position would give a wrong count.
- The PDF page's mode CIF: its atoms are displaced from the parent's positions on purpose.
- The MCP tools, whose text the Agent reads.

## Evidence

- 1,191 public CIFs that load (9 of 1,200 do not), 16,484 sites. As published, 57 atoms in 39 files are named, the same atoms as measured before the build. By the multiplicity the files state: right for 28, false (a split atom) for 11, no statement for 18.
- The same files rounded to three decimals: 1,833 atoms are counted more often than as published, 1,831 of them named, and 4 more that are not miscounted. (Rounding a final 5 the other way gives 1,860 and 1,858.)
- The advice: each of the 1,890 atoms named in the rounded files, and each of the 57, was written at its special position with four decimals and loaded again. All then have the special count. The position was worked out by a separate average, along free coordinates too.
- The counts named equal the expanded cell for all of these, and the model the page holds right after a load, also where Fe1 had a fitted shift before (powder, single crystal, PDF): a load starts the rows again, so no shift survives.
- Structures, saved projects, reopened projects, and CIF and FullProf exports of the 1,200 files are byte-identical to main (dbc25319). For four files with very large cells the saved project was compared with a small structure's rows, because main needs minutes to build theirs.
- The rule takes 45 ms for all 1,191 files, 1.3 ms at most for one. A grey Fm-3m file with 384 operations is held to a time limit in a test.
- With the rule taken out, 25 of the 30 new tests fail. The other five are the cases without a notice and the advice on the P3₁12 atom.

## Not done

- An atom that is truly split near a special position is named too; the line says to ignore it.
- With two decimals an atom can lie more than 0.1 Å from its copy and is then not named.
- The atoms are still counted as before until the file is corrected.
