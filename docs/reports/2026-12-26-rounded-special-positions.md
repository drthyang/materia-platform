# Special positions written with three decimals

2026-12-26

## What was wrong

An atom at 1/3 2/3 written 0.333 0.667 was counted three times. Its symmetry copies lie 0.0010000000000000009 apart and the limit was 0.001. An atom at x, 2x written 0.156 0.311 was counted twice.

## What changed

- The limit follows the decimals of the site's longest coordinate. With three decimals, each coordinate may be off by one unit of its last digit. With four or more, the limit is 0.001 as before.
- A coordinate with at most one decimal (0, 0.5) is taken as exact.
- The decimals are taken from the number, so `0.3330` counts as three. A CIF and a project saved from it are treated alike.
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

The supercell children of a parent at 0.333 0.667 had three atoms at each place (12 for 4 in a doubled cell). They now have one.

A magnetic CIF can hold a moment that the special position forbids. The moment is kept as written, as it is today for an atom written 0.3333 0.6667. There is no message.

## Open: two questions on saved projects

This branch applies the rule at opening. Both cases below need a decision before it is merged.

**A project saved from a SHELX file.** It holds occupancy 1/3, counted three times, which is the right total. Moving the atom leaves a third of it. For Fe at 0.333 0.667 0.25 in P-3m1, F² of 002 goes from 178.96 (right) to 0.84. The same project saved from a CIF holds occupancy 1 and goes from 2577.11 to 178.96 (right). The file does not say which of the two it is.

**A project with fit parameters the special position does not allow.** Example: a shift x-y of 0.002 and z of 0.003.

- Powder: every row stays as saved. The atom opens beside the special position, still counted six times, and is named in the warning.
- Single crystal and PDF: the rows are rebuilt and take saved values by their number. The x-y shift of 0.002 becomes a z shift of 0.002, and U 0.005 0.005 0.008 becomes 0.008 0.008 0.005. There is no message.
- PDF symmetry modes: the project is refused. It opens on `main`.
- Moments: they stay as saved. A model that gave the six copies one moment each keeps six on two atoms. Its magnetic F² of 101 is 202.7, for 21.7 with one moment on each atom (195.6 on `main`).

## Evidence

- 10 of the 18 first tests failed before the change.
- 300,000 random points with three decimals in 25 space groups: every moved atom is exactly on its position, and no atom placed before is now left out.
- 286,839 random points with four or more decimals: bit for bit as before.
- 1,200 public CIFs, 16,476 sites (9 files refused by the reader). As written, 16 atoms are now placed, the farthest by 0.023 Å. The warning names 41 atoms in 26 files.
- The same sites rounded to three decimals: none is counted too often (1,813 on `main`), and 33 atoms that `main` keeps apart as written are merged. 16 of the 33 are the atoms above. Cut to three decimals: none (833 on `main`), and 35.
- The 31 structure files bundled here and the known phases, 95 sites: none changes, none is named.

## Checks

Types, lint on the changed files and the neighbour tests pass. The full suite was not run locally; CI runs it. The validation's pinned results were not rerun.
