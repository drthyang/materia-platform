# Special positions written with three decimals

2026-12-26

## What was wrong

An atom at 1/3 2/3 written 0.333 0.667 was counted three times. Its symmetry copies lie 0.0010000000000000009 apart and the limit was 0.001. An atom at x, 2x written 0.156 0.311 was counted twice.

## What changed

- Each coordinate counts by its own decimals. One with three may be off by one unit of its last digit. One with four or more keeps the limit of 0.001 and never moves further than that. So 0.333 0.667 0.0621 goes to 1/3 2/3 0.0621.
- How near a symmetry copy must be follows from the coordinates that enter it.
- A coordinate with at most one decimal (0, 0.5) is taken as exact.
- A coordinate with an uncertainty was refined, so its decimals are counted in the text: `0.0010(2)` has four, and an atom split about an inversion centre there stays split. Without an uncertainty they are counted in the number, because programs pad with zeros: `0.333000` has three, in a CIF and in a SHELX file.
- Two decimals (0.33 0.67) get the three-decimal limit and are not moved.
- Where the wider limit gathers copies that share no one position, today's limit still applies.
- An atom that is not moved but has a copy of itself within 0.1 Å is named in a warning.
- A SHELX occupancy is sof over the share of the placed position. A site left as read because of a free variable keeps the share of its position as read. Each atom is judged by itself, also where two residues use one name.

The code that counts atoms keeps its 0.001. A moved atom lands exactly on its special position.

## The warning

"1 atom is almost on a special position: Mg1, 0.0321 Å from its own symmetry copy, is counted 6 times in the cell (on the special position: 2). Write its coordinates with more decimals, or ignore this if the atom is truly split."

It names at most six atoms and counts the rest. The PDF page's local and parent structure loads show both lines too, for moved atoms and for this warning. An atom of a local structure has "(local structure)" after its name.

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
| Back and forward in History | As saved; the line was shown at opening |
| A PDF project with distortion modes in force: its first phase | Not moved at all, as before; the line names its atoms |
| A PDF project's local structure | Not moved at all, as before; the line and the warning name its atoms |
| Supercell children of the structure on the page | The structure as it stands: six atoms of a third give the child as many |
| Bundled examples | Not moved; none has such an atom |
| The Agent's and MCP tools | They open no project. A structure handed to them as data is used as given |

A structure file that is loaded, saved and opened gives the same atoms.

"Replace CIF…" on the powder and PDF pages, and "Load CIF…" on the single-crystal page, take a CIF or a SHELX file. In both cases the atom goes to 1/3 2/3 with occupancy 1, and every row starts from the file. The magnetic model, the modes, the other phases and the saved fit go. On the single-crystal page the load starts a new History, so Back does not return to the project. An atom the file does not place (a SHELX coordinate tied by a free variable, or a value such as 0.3330(2)) stays where it is.

## Evidence

- 10 of the 18 first tests failed before the change. Of the 14 tests of saved projects, the 11 that need no new function pass on `main`; 8 of those failed when opening moved the atom.
- 600,000 random points in 25 space groups: a saved project's rule gives `main`'s position bit for bit, and never moves what a file's load has placed.
- The app was run in a test browser: a project of each page opened, saved and compared, then its CIF and its SHELX file put in its place.
- 300,000 random points with three decimals in 25 space groups: every moved atom is exactly on its position, and no atom placed before is now left out.
- 286,839 random points with four or more decimals somewhere. In 90,088 no coordinate has two or three: bit for bit as before. Of the 196,751 mixed ones 2,589 are now placed; none is counted more often, and no coordinate with four or more decimals moves by more than 0.001.
- 1,200 public CIFs, 16,476 sites (9 files refused by the reader). As written, 20 atoms are now placed, the farthest by 0.023 Å. The warning names 37 atoms in 24 files.
- The same sites written with three decimals:

| Written | Counted too often, `main` | now | Merged though `main` keeps them apart as written |
|---|---|---|---|
| Rounded | 1,833 | 0 | 33 |
| Cut | 2,244 | 0 | 35 |
| x and y rounded, z with four | 1,833 | 0 | 32 |
| x and y cut, z with four | 2,216 | 0 | 34 |

- Of the 33 and of the 35, 20 are the atoms above. In each set seven have a file that puts them on the general position.
- One of the 20 is such an atom as written: O52 of 4515453, a disordered oxygen at 0.356(2) 0.679(7) 0.1193(6) with occupancy 1/6. It is put on the mirror plane 0.017 Å away: one atom in the cell instead of two. Its decimals alone do not tell it from a rounded mirror position. The load names the atom.
- Counting an uncertainty's zeros changes none of the 16,476 sites.
- The 31 structure files bundled here and the known phases, 95 sites: none changes, none is named.

## Checks

Types, lint on the changed files and the neighbour tests pass. The full suite was not run locally; CI runs it. The validation's pinned results were not rerun.
