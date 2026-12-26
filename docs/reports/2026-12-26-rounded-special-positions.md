# Special positions written with three decimals

2026-12-26

## What was wrong

An atom at 1/3 2/3 written 0.333 0.667 was counted three times. Its symmetry copies lie 0.0010000000000000009 apart and the limit was 0.001. An atom at x, 2x written 0.156 0.311 was counted twice.

## What changed

- The limit follows the decimals of the site's longest coordinate. With three decimals, each coordinate may be off by one unit of its last digit. With four or more, the limit is 0.001 as before.
- A coordinate with at most one decimal (0, 0.5) is taken as exact.
- The decimals are taken from the number, so `0.3330` counts as three.
- Two decimals (0.33 0.67) get the three-decimal limit and are not moved.
- Where the wider limit gathers copies that share no one position, today's limit still applies.
- An atom that is not moved but has a copy of itself within 0.1 Å is named in a warning.
- A SHELX occupancy is sof over the share of the placed position. A site left as read because of a free variable keeps the share of its position as read.

The code that counts atoms keeps its 0.001. A moved atom lands exactly on its special position.

## The warning

"1 atom is almost on a special position: Mg1, 0.0321 Å from its own symmetry copy, is counted 6 times in the cell (on the special position: 2). Write its coordinates with more decimals, or ignore this if the atom is truly split."

It names at most six atoms and counts the rest. The PDF page's local and parent structure loads have no such line, for moved atoms or for this warning.

## What moves

| Case | Old | New |
|---|---|---|
| Mg metal, 0.333 0.667, neutron F² of 002 | 1040.06 | 115.56 (as exact) |
| Mg metal, 0.333 0.666 (cut) | 462.25 | 115.56 |
| P-3m1 `.ins`, 0.333 0.667, sof 1/6 | 6 atoms at occupancy 1/3 | 2 atoms at occupancy 1 |
| x, 2x written 0.156 0.311 | 12 or 24 atoms | 6 or 12 |

A tool that reads a structure file gives the new numbers for such an atom. No text of a tool changes.

A magnetic CIF can hold a moment that the special position forbids. The moment is kept as written, as it is today for an atom written 0.3333 0.6667. There is no message.

## Saved projects

The rule above is for structure files. A site in a saved project is placed by the limit of 0.001 only, as before. An atom that only the three-decimal rule would place stays as saved, with everything made for it: occupancy, U, shifts, modes, moments and the saved fit. The project opens with the same numbers as before this change, and the page says:

"1 atom in this project is almost on a special position and stays as saved: Fe1 is counted 6 times in the cell (on the special position: 2). Replacing the structure with its file can place it, but the model then starts again from that file."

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
| Back and forward in History | As saved; the line was shown at opening |
| A PDF project with distortion modes in force: its first phase | Not moved at all, as before; the line names its atoms |
| A PDF project's local structure | Not moved at all, as before; the line names its atoms |
| Supercell children of the structure on the page | The structure as it stands: six atoms of a third give the child as many |
| Bundled examples | Not moved; none has such an atom |
| The Agent's and MCP tools | They open no project. A structure handed to them as data is used as given |

A structure file that is loaded, saved and opened gives the same atoms.

"Replace CIF…" on the powder and PDF pages, and "Load CIF…" on the single-crystal page, take a CIF or a SHELX file. In both cases the atom goes to 1/3 2/3 with occupancy 1, and every row starts from the file. The magnetic model, the modes, the other phases and the saved fit go. On the single-crystal page the load starts a new History, so Back does not return to the project. An atom the file does not place (a SHELX coordinate tied by a free variable) stays where it is.

## Evidence

- 10 of the 18 first tests failed before the change. Of the 14 tests of saved projects, the 11 that need no new function pass on `main`; 8 of those failed when opening moved the atom.
- 216,000 random points in 18 space groups: a saved project's rule gives `main`'s position bit for bit, and never moves what a file's load has placed.
- The app was run in a test browser: a project of each page opened, saved and compared, then its CIF and its SHELX file put in its place.
- 300,000 random points with three decimals in 25 space groups: every moved atom is exactly on its position, and no atom placed before is now left out.
- 286,839 random points with four or more decimals: bit for bit as before.
- 1,200 public CIFs, 16,476 sites (9 files refused by the reader). As written, 16 atoms are now placed, the farthest by 0.023 Å. The warning names 41 atoms in 26 files.
- The same sites rounded to three decimals: none is counted too often (1,813 on `main`), and 33 atoms that `main` keeps apart as written are merged. 16 of the 33 are the atoms above. Cut to three decimals: none (833 on `main`), and 35.
- The 31 structure files bundled here and the known phases, 95 sites: none changes, none is named.

## Checks

Types, lint on the changed files and the neighbour tests pass. The full suite was not run locally; CI runs it. The validation's pinned results were not rerun.
