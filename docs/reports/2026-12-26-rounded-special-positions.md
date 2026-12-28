# Special positions written with three decimals

2026-12-26

## What was wrong

An atom at 1/3 2/3 written 0.333 0.667 was counted three times. Its symmetry copies lie 0.0010000000000000009 apart and the limit was 0.001. An atom at x, 2x written 0.156 0.311 was counted twice.

## What changed

A site with a coordinate of two or three decimals goes to a real special position, a point, line or plane that symmetry operations fix:

- The operations that make it up are a whole group. Each brings the site back to itself within what rounding or cutting can part two copies by. They are looked for around the site, around the middle of its near copies, and around each special position in reach.
- The site goes to the point of it that is nearest in Å.
- No coordinate moves further than its own decimals leave open (the table).
- Of the special positions in reach the one with the most operations is taken, and of equals the nearest. A site already on one stays, unless another in reach has more.

| Decimals of the coordinate | It moves by at most |
|---|---|
| Three | One unit of the third decimal, 0.001 |
| Two (0.25, 0.33) | The same 0.001, so 0.33 0.67 stays where it is |
| Four or more | 0.001, the limit there was before |
| One or none (0, 0.5) | Nothing by this rule: it is taken as exact. The others may follow it, by less than 0.001 |
| A fraction (1/3, 1/4), or a multiple of 1/48 written with more than three decimals (0.3333333333, 0.0625) | The same: nothing |

- So 0.333 0.667 0.0621 goes to 1/3 2/3 0.0621, and in P6 the atom 0.003 0.002 0.1234 stays six atoms: the axis is two or three units away.
- 1/3 0.667 0.334 in P3₁12 goes to 1/3 2/3 1/3: x is exact. Two or three decimals are not taken as exact, since 0.25 and 0.125 may be rounded.
- 0.3321 0.667 0.123 in P3 stays, three atoms: 1/3 is 0.0012 away. In P6₃/mmc the same x and y go to the mirror at 0.33255 0.66745, and not to the farther one at 0.33255 0.66627.
- Where no special position is in reach, where the rule from before leaves fewer atoms, and where no coordinate has two or three decimals, the rule from before decides, as on `main`: the average of the copies within 0.001. It can move a whole number too, by 0.001.
- By an axis the program can count a site a wrong number of times (5 instead of 6 at 0.001 0.002 in P6mm, as on `main`). Such a point is not taken as a special position: that atom goes to the mirror at 0.0015 0.0015 and is counted six times.
- A coordinate with an uncertainty was refined, so its decimals are counted in the text: `0.0010(2)` has four, and an atom split about an inversion centre there stays split. Without an uncertainty zeros at the end do not count, because programs pad with them: `0.333000` has three, in a CIF and in a SHELX file. Where the text is gone, all digits of the number count.
- An atom that has a copy of itself within 0.1 Å after the load is named in a warning.
- A SHELX occupancy is sof over the share of the placed position. A site left as read because of a free variable keeps the share of its position as read. Each atom is judged by itself, also where two residues use one name.

The code that counts atoms keeps its 0.001. A moved atom lands exactly on its special position.

## The order of the site symmetry in a CIF

A CIF can say how many operations leave a site in place: `_atom_site_site_symmetry_order`. The file is believed.

- **Read:** where the file states a lower order than the special position has, the three-decimal rule does not move the atom. The rule from before still does. An order that does not divide the group's order says nothing. `+1` is 1. The multiplicity items are not used, since programs disagree on what they count.
- **Written:** every CIF, magnetic CIF and mode CIF that MATERIA exports has the column: the number of spatial operations that fix the position exactly. A grey magnetic group lists each operation with both time signs; it counts once. Beside a special position the number can differ from the group's operations over the site's copies: the atom 0.0002 0.0013 0.123 in P6mm is counted six times and has order 1. The mode CIF gives its multiplicity as the program counts it, so there the two need not multiply to the group's operations. An atom at 0.333 0.667 that a saved project holds as six sites in P-3m1 says order 2 and opens as six again with its occupancy.
- **Older files from MATERIA** have no such column. They are known by the whole of their first line, not by how it begins, and are placed by the rule from before, as on `main`.

## The warning

"1 atom is almost on a special position: Mg1, 0.0321 Å from its own symmetry copy, is counted 6 times in the cell (on the special position: 2). Write its coordinates with more decimals, or ignore this if the atom is truly split."

It names at most six atoms and counts the rest. An atom has one line: one that moved and is still near a copy of itself is only in the warning. The PDF page's local and parent structure loads show the lines too. An atom of a local structure has "(local structure)" after its name.

## What moves

| Case | Old | New |
|---|---|---|
| Mg metal, 0.333 0.667, neutron F² of 002 | 1040.06 | 115.56 (as exact) |
| Mg metal, 0.333 0.666 (cut) | 462.25 | 115.56 |
| P-3m1 `.ins`, 0.333 0.667, sof 1/6 | 6 atoms at occupancy 1/3 | 2 atoms at occupancy 1 |
| x, 2x written 0.156 0.311 | 12 or 24 atoms | 6 or 12 |
| P4 `.ins`, 0.0001 0.0006 0.1845, sof 0.25 fixed (10.25) | Occupancy 0.5 | 1: the site is counted once |

A tool that reads a structure file gives the new numbers for such an atom. No text of a tool changes.

A magnetic CIF can hold a moment that the special position forbids. The moment is kept as written, as it is today for an atom written 0.3333 0.6667. There is no message.

## Saved projects

The rule above is for structure files. A site in a saved project is placed by the limit of 0.001 only, as before. An atom that only the three-decimal rule would place is not moved there. Everything made for it stays: occupancy, U, shifts, modes, moments and the saved fit. The project opens with the same numbers as before this change, and the page says:

"1 atom in this project is almost on a special position and is not moved onto it: Fe1 is counted 6 times in the cell (on the special position: 2). Replacing the structure with its file may place it, but the model then starts again from that file."

A coordinate of it may still move by the rule from before: z of 0.333 0.667 0.2496 in P6₃/mmc opens at 1/4. The line names an atom only if a structure file's load would count it less often. It gives that count and the one the atom has as opened. A PDF's local structure opens as saved, so 0 0.0009 0.501 in P4/mmm is counted four times there. It says nothing about right or wrong, because the project cannot tell. For Fe at 0.333 0.667 0.25 in P-3m1, neutron F² of 002:

| Saved from | Occupancy | As saved, and opened now | If it were moved |
|---|---|---|---|
| SHELX file | 1/3 | 178.96 (right) | 0.84 |
| CIF | 1 | 2577.11 | 178.96 (right) |

Moving it would also have put a saved x-y shift of 0.002 on z, swapped U values, refused a PDF project with symmetry modes, and left six moments on two atoms.

Which rule each path follows:

| Path | Rule |
|---|---|
| CIF, magnetic CIF, mode CIF and SHELX files, on every page and in the tools | Three decimals |
| Project opened; session restored after a reload | The rule from before, with the line |
| Back and forward in History | The rule from before. The lines about atoms left near a special position are those of the step shown, beside the step's own note; the opening's line about placed atoms stays |
| A PDF project with distortion modes in force: its first phase | Not moved at all, as before; the line names its atoms |
| A PDF project's local structure | Not moved at all, as before; the line and the warning name its atoms |
| Supercell children of the structure on the page | The structure as it stands: six atoms of a third give the child as many |
| Bundled examples | Not moved; none has such an atom |
| The Agent's and MCP tools | They open no project. A structure handed to them as data is used as given |

A structure file that is loaded, saved and opened gives the same atoms.

"Replace CIF…" on the powder and PDF pages, and "Load CIF…" on the single-crystal page, take a CIF or a SHELX file. In both cases the atom goes to 1/3 2/3 with occupancy 1, and every row starts from the file. The magnetic model, the modes, the other phases and the saved fit go. On the single-crystal page the load starts a new History, so Back does not return to the project. An atom the file does not place (a SHELX coordinate tied by a free variable, a value such as 0.3330(2), or a lower order stated in the CIF) stays where it is.

## Known limits

- A mode CIF whose undistorted coordinates are written 0.333 0.667 (`_iso_coordinate_formula`) still starts from an atom counted three times, as on `main`, and the atom is not named. The structure in the same file is placed.
- A very skewed cell can hide a close copy from the warning: in P-1 with a = 4, b = (104, 4, 0), c = 6 Å, an atom at 0.312 −0.012 0 is 0.096 Å from its copy and is not named.
- A value that rounds to one decimal is taken as exact, also when written 0.200: 0.19953 written so can leave its atom counted more often.
- A file that states order 1 for an atom on a mirror leaves that atom where it is when the coordinates have three decimals and miss the mirror, as on `main`. In the public CIFs below, 15 atoms in 6 files state order 1 by a special position (14 by a mirror, one by a threefold axis), mostly H or disordered C.
- By a threefold or sixfold axis the rule from before can move a site to a point only the identity fixes, and count 17 atoms for 18, as on `main` (R-3, 0.666 0.332 0.833). It does so where no special position is in reach.
- Two copies exactly 0.001 apart, where that is the limit, are near or not by the last bit of the number, as on `main`.
- Decimals cannot tell a rounded special position from an atom truly 0.001 beside it. If the file states no order, such an atom is placed and named.

## Evidence

- The place, checked by a program that shares no code with the reader: whole-number arithmetic, groups closed by multiplication, the nearest point as the centre of the site's copies. 910,800 random points up to three units from special points, lines and planes of all 564 settings, with three decimals or three and four mixed. The new rule moved 229,262 of them. For each of these:
  - the operations that fix the end point exactly, times its count, are the group's operations;
  - no special position with more operations was in reach, and none with as many was nearer;
  - no coordinate moved beyond its limit, and the count is not higher than on `main`.
- For 3 of the 910,800 the check cannot say: two copies stand 0.001 apart to the last bit.
- A special position the program would count wrongly is left out of the comparison, as it is by the rule. 26,844 points had one near.
- At 53 of the points the rule from before moves the site to a point only the identity fixes (56 on `main`).
- A small version of this check runs with the tests: about 2,350 points.
- In the same check 167,893 points without a coordinate of two or three decimals are bit for bit as on `main`. So is a saved project's rule, at 303,600 points; it moves nothing that a file's load has placed (101,738).
- 47,844 special points with coordinates in 24ths, all settings, rounded and cut to three decimals: each is counted as its operations say, and no coordinate moves by more than 0.667 of a unit.
- 1,200 public CIFs, 16,484 sites (9 files refused by the reader). As written, 19 more atoms are placed than on `main`, the farthest by 0.023 Å; none is counted more often. The warning names 38 atoms in 24 files.
- One disordered oxygen, O52 of 4515453, at 0.356(2) 0.679(7) 0.1193(6), stays off the mirror plane: its file states order 1.
- Each of these files exported as CIF and opened: no site changes its count.
- The same sites written with three decimals, against `main`'s count as written:

| Written | Counted too often, `main` | now | Merged though `main` keeps them apart as written |
|---|---|---|---|
| Rounded | 1,838 | 4 | 29 |
| Cut | 2,262 | 10 | 31 |
| x and y rounded, z as written | 1,838 | 4 | 29 |
| x and y cut, z as written | 2,233 | 10 | 31 |

- The 4 and the 10 have a coordinate that rounds to one decimal. Of the 29 and of the 31, 19 are the atoms placed as written.
- After the last changes (exact coordinates, the order, the count in the line), against the version before them:
  - The public CIFs as written, rounded and cut: no site at another place or with another count, none counted more often than on `main`. One order written differs: C1 of 1558583, 0.2153 0.882 0.0833 in R-3c, has 1, not 2, since 0.0833 is not 1/12.
  - 168,900 random points of all settings with more than one operation: 260 of the 25,333 with an exact coordinate go elsewhere, none of the others. 18 of the 260 stay where they were moved before, because holding the exact number leaves no place in reach. None is counted more often than on `main`.
  - The check above, with exact coordinates among the points: 45,921 points, no fault. The run of 910,800 points was not repeated.
  - 200 sites in Fm-3m, 150 of them on or by special positions: 0.28 s, 0.26 s before the changes, 0.006 s on `main`. In general positions 0.014 s and 0.013 s.
  - Grey Fm-3m, Fd-3m and P-43m, which did not finish, are read as the same group without the doubled operations.
- A CIF of 200 sites in Fm-3m opens in 0.02 s with sites in general positions and 0.09 s with all of them on or by special ones; in the round before 0.04 s and 0.02 s, on `main` 0.01 s.

## Checks

Types, lint on the changed files and the neighbour tests pass. Each new rule was taken out once and a test failed. The full suite was not run locally; CI runs it. The validation's pinned results were not rerun, and the last round was not run in a browser.
