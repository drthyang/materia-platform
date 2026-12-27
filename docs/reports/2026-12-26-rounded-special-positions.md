# Special positions written with three decimals

2026-12-26

## What was wrong

An atom at 1/3 2/3 written 0.333 0.667 was counted three times. Its symmetry copies lie 0.0010000000000000009 apart and the limit was 0.001. An atom at x, 2x written 0.156 0.311 was counted twice.

## What changed

A site goes to the nearest point of its special position if no coordinate has to move further than its own decimals leave open:

| Decimals of the coordinate | It moves by at most |
|---|---|
| Three | One unit of the third decimal, 0.001 |
| Two (0.25, 0.33) | The same 0.001, so 0.33 0.67 stays where it is |
| Four or more | 0.001, the limit there was before |
| One or none (0, 0.5) | Nothing by this rule: it is taken as exact. The others may follow it, by less than 0.001 |

- So 0.333 0.667 0.0621 goes to 1/3 2/3 0.0621, and in P6 the atom 0.003 0.002 0.1234 stays six atoms: the axis is two or three units away.
- Where this gives no place, and where no coordinate has two or three decimals, the rule from before decides. It can move a whole number too, by 0.001.
- A coordinate with an uncertainty was refined, so its decimals are counted in the text: `0.0010(2)` has four, and an atom split about an inversion centre there stays split. Without an uncertainty zeros at the end do not count, because programs pad with them: `0.333000` has three, in a CIF and in a SHELX file. Where the text is gone, all digits of the number count.
- An atom that has a copy of itself within 0.1 Å after the load is named in a warning.
- A SHELX occupancy is sof over the share of the placed position. A site left as read because of a free variable keeps the share of its position as read. Each atom is judged by itself, also where two residues use one name.

The code that counts atoms keeps its 0.001. A moved atom lands exactly on its special position.

## The order of the site symmetry in a CIF

A CIF can say how many operations leave a site in place: `_atom_site_site_symmetry_order`. The file is believed.

- **Read:** where the file states a lower order than the special position has, the three-decimal rule does not move the atom. The rule from before still does. An order that does not divide the group's order says nothing. The multiplicity items are not used, since programs disagree on what they count.
- **Written:** every CIF, magnetic CIF and mode CIF that MATERIA exports has the column. An atom at 0.333 0.667 that a saved project holds as six sites in P-3m1 says order 2 and opens as six again with its occupancy.
- **Older files from MATERIA** have no such column. They are known by their first line and are placed by the rule from before, as on `main`.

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

The rule above is for structure files. A site in a saved project is placed by the limit of 0.001 only, as before. An atom that only the three-decimal rule would place stays as saved, with everything made for it: occupancy, U, shifts, modes, moments and the saved fit. The project opens with the same numbers as before this change, and the page says:

"1 atom in this project is almost on a special position and stays as saved: Fe1 is counted 6 times in the cell (on the special position: 2). Replacing the structure with its file may place it, but the model then starts again from that file."

The line says nothing about right or wrong, because the project cannot tell. For Fe at 0.333 0.667 0.25 in P-3m1, neutron F² of 002:

| Saved from | Occupancy | As saved, and opened now | If it were moved |
|---|---|---|---|
| SHELX file | 1/3 | 178.96 (right) | 0.84 |
| CIF | 1 | 2577.11 | 178.96 (right) |

Moving it would also have put a saved x-y shift of 0.002 on z, swapped U values, refused a PDF project with symmetry modes, and left six moments on two atoms.

Which rule each path follows:

| Path | Rule |
|---|---|
| CIF, magnetic CIF, mode CIF and SHELX files, on every page and in the tools | Three decimals |
| Project opened; session restored after a reload | As saved, with the line |
| Back and forward in History | As saved. The lines about atoms' places are those of the step shown |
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
- Decimals cannot tell a rounded special position from an atom truly 0.001 beside it. If the file states no order, such an atom is placed and named.

## Evidence

- Before the change 10 of the 18 first tests failed, and in the last round 13 of its new tests.
- All 564 settings, points with exact coordinates in 24ths, counted by integer arithmetic apart from the program: 67,576 special points rounded and cut to three decimals. All are placed, and none moves by more than 0.667 of a unit.
- About 210,000 points on and near special lines, rounded and cut: no coordinate moves by more than one unit. 179 are left counted more often. All but one have a coordinate that ends in one decimal.
- Random points near special positions, all 564 settings, against `main`'s code:
  - A saved project's rule: 1,576,400 points, bit for bit as `main`. It never moves what a file's load has placed.
  - No coordinate with two or three decimals: 309,094 points, bit for bit as `main`.
  - Three decimals (482,644) and mixed (390,562): none is counted more often than on `main`, and none moves further than the table says.
- 1,200 public CIFs, 16,484 sites (9 files refused by the reader). As written, 19 more atoms are placed than on `main`, the farthest by 0.023 Å; none is counted more often. The warning names 38 atoms in 24 files.
- One disordered oxygen, O52 of 4515453, at 0.356(2) 0.679(7) 0.1193(6), stays off the mirror plane: its file states order 1.
- Each of these files exported as CIF and opened: no site changes its count.
- The same sites written with three decimals:

| Written | Counted too often, `main` | now | Merged though `main` keeps them apart as written |
|---|---|---|---|
| Rounded | 1,833 | 3 | 31 |
| Cut | 2,244 | 10 | 33 |
| x and y rounded, z with four | 1,833 | 3 | 30 |
| x and y cut, z with four | 2,216 | 10 | 32 |

- The 3 and the 10 have a coordinate that rounds to one decimal. Of the 31 and of the 33, 19 are the atoms placed as written.

## Checks

Types, lint on the changed files and the neighbour tests pass. The full suite was not run locally; CI runs it. The validation's pinned results were not rerun, and the last round was not run in a browser.
