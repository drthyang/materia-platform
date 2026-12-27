# The one-site warning stays until the structure is loaded again

2026-12-26

## What users see

Older versions could tie two atoms on different positions as one site ([report](./2026-12-25-site-distance.md)). Opening such a project gives a warning. On the PDF and single-crystal pages it was gone after the next save, unless the atoms shared a spin or moment. Now it returns at each opening until the structure is loaded again. The powder page keeps the wrong ties, so it says the same each time; on the other pages later openings say "C1 and O1 were treated as one site by mistake in an earlier save of this project. Load the structure again and refit." Going back or forward in the history gives the warning only at a step whose own rows have wrong ties; the reminder of an earlier save goes at a step without that mark.

- **A new fit is kept**, but for one case on the PDF page (last section). Atoms that also shared a moment (single crystal) or a spin (PDF) stayed tied after opening. The next fit was then cleared at every opening. Each atom now gets its own moment rows, at the saved values, so no calculated number changes, and Reset gives what it gave before. If their shared moment was also tied to the size of a third atom's, only the first atom keeps that tie.
- **Two atoms that a special position joins are no mistake.** In P -1, C1 at x = -0.0004 and O1 at 1.0008 are one site once C1 is placed at 0. They give no warning, and the fit stays; the powder page leaves their rows as saved at that opening. The local structure of the PDF page is not moved to special positions, so it is judged where it stands.
- **Two atoms that share one moment or spin and lie within 0.2 Å stay joined** (the owner's decision, 2026-12-26: two whole atoms cannot sit so close). No warning, and the fit stays. The limit was 0.001 of a cell edge. Example, a = 6 Å: Fe1 and Ni1 were on one place when their moment was joined, and a later fit left them 0.007 Å apart. Before, every opening gave the warning, and the PDF and single-crystal pages cleared the fit each time; the moment rows stayed shared ("Fe1+1"). Now they stay shared without the warning, and the fit stays. At 0.21 Å the warning comes and those two pages clear the fit, as before; new is that they also give each atom its own moment rows, so the next fit stays. The powder page still warns there and keeps rows and fit, as before. Shared B, U, occupancy totals and positions keep the limit of 0.001.
- **Two atoms that only the special position parts are no mistake either.** In P -1, Fe1 at 0.0004 and Ni1 at 1.0013 were one site, and are two once Fe1 is placed at 0. Their moment stays shared, as they are within 0.2 Å. In a cell so long that they are further apart (a = 200 Å: 0.26 Å), the single-crystal and PDF pages give each its own moment rows at the first opening, at the saved values and without a warning. Before, the moment stayed shared at either cell length, and on these two pages the next opening gave the warning and cleared a new fit.
- **A shared moment is judged at the refined positions too.** The PDF and powder pages build moments on the refined structure, so atoms that are together there or as loaded are rightly tied and stay so. A wrong tie that only the refined shifts made is now found.
- **Separate pairs are named separately**, for example "C1 and O1, and Fe1 and Ni1". Those found now and those of an earlier save each have their own sentence.
- **A tied powder row shows the value the curve uses.** It could show the older value it was saved with.

## How it works

The structure carries one optional entry, `takenAsOneSite`: the atoms, and what was tied. It is written when wrong ties are found and only keeps the warning. The warning needs at least two atoms of a group in the structure. A damaged entry, or one that names no known kind of tie, is ignored. The entry is in no export and not in what the Copilot reads.

**The 0.2 Å.** The distance is the shortest over whole lattice translations, in the refined cell, 0.2 included. In a group of three or more, each atom in turn joins the first part whose atoms are all that close to it, or starts a new one. If one part comes out, nothing is said. Otherwise the parts get rows of their own (not on the powder page), the warning names the whole group, and the fit is cleared, as before (the powder page keeps it, also as before). Example: Fe1 at 0, Ni1 at 0.5 Å and Co1 at 0.1 Å become "Fe1+1" and "Ni1". The positions are those the page shows on opening, fitted shifts included, so the opening asks the page itself:

- The powder page keeps the saved rows, so these are the saved shifts.
- The PDF and single-crystal pages build the atoms' rows anew. A shift that two atoms shared by mistake then stays with the first atom alone, so the saved shifts would give another distance: Fe1 at 0.1 and Ni1 at 1.14 with a shared shift of 0.01 (a = 6 Å) are 0.24 Å apart in the file and 0.18 Å on the page.
- A PDF page with modes starts from the mode set's own structure. An inverted single-crystal model takes its shifts on the inverted structure, here and where a tie is judged at the refined positions.
- A magnetic model sits on the first phase only; the shifts and the cell are that phase's.
- In a damaged file (a cell without a volume, a page that cannot be built) no atoms count as close: a wrong tie gives the warning as before, and the same files open as before.

**B and moment are judged apart.** A B, U, occupancy or position tie found wrong is separated and named, and the fit is cleared for it, as before (on the powder page it is named only, and the fit stays); the moment stays shared if the atoms are within 0.2 Å. The next fit stays. The reverse, a moment separated while the atoms rightly share B, does not happen: atoms on one place as loaded keep both.

Wrong ties are always looked for in the file, with or without the entry. A project that an older version saved in between is repaired again. Each history step is checked on its own.

## What was checked

- Each fix has a test that failed on the old code.
- Intensities and PDF curves are bit-identical before and after the moment rows are separated: one shared site, equal sizes, and a k vector with cosine and sine rows.
- The distance agrees with a brute-force search over neighbouring cells for 3000 random pairs in oblique cells, also where rounding each coordinate misses the nearest image.
- 2400 invented projects, a quarter of them damaged, were opened, saved and opened again here and without this change: the same open, and the powder occupancies and their ties are the same.
- The 23 project files in the repository and the 3 example projects open and save byte for byte as before.

## What is not solved

- The values stay as saved. Only loading the structure again and refitting corrects them.
- A separated atom keeps the moment directions of the first atom's site until the structure is loaded again. With a mirror x,y,-z, Fe1 at (0, 0, 0.3) and Ni1 at (1.25, 0, 1.5), Ni1 keeps rows for Mx, My and Mz, though its own site allows Mz only.
- **A wrong join of two atoms within 0.2 Å is not reported.** They keep one moment, and a fit refines that one moment for both. This matters for a split site, one atom spread over two close places, whose parts should have moments of their own. Loading the structure again and building the moments anew gives them their own rows when they are more than 0.001 of a cell edge apart.
- Atoms that were together when their moment was tied and have since refined more than 0.2 Å apart can look like a wrong tie. They get the warning, and are separated on the PDF and single-crystal pages. The file does not say where they stood when they were tied.
- Of two atoms within 0.2 Å of a third but not of each other, the first in the list stays with it, the other is separated.
- Two atoms related by a centring translation, such as (0, 0, 0) and (½, ½, ½) in an I cell, do not count as close: only whole cells do, as when the moments are built.
- On the powder page, atoms that only the special position parts keep their shared rows (a shared moment gives a warning only over 0.2 Å), so the next opening warns about them. The fit stays.
- **The powder page can change an occupancy on opening and keep the old fit.** Placing atoms on a special position can change which of them share a site, and the page then makes the occupancy tie anew. In P -1 with a = 6 Å, Fe1 at x = 0.0011, Ni1 at 0.0004 and Co1 at 0.0013, each 1/3: Ni1 goes to 0, and Co1 from 0.333 to 0.667, without a word. As before this change. Atoms that an older version tied by mistake and a special position joins keep their occupancies at the first opening; the second can change them in the same way: Fe1 at -0.0004 with 0.5 and Ni1 at 1.0008 with 0.18, sharing a moment, open unchanged, and after a save Ni1 opens at 0.5.
- The warning "… by mistake when this project was saved" stays on the page after Back to a step without wrong ties, until it is dismissed or another notice takes its place, as before this change. Only the reminder of an earlier save goes.
- **On the PDF page with symmetry modes, a new fit can still be cleared at every opening**, as before this change: the page ties the atoms from the mode set's own structure. With Fe1 and Ni1 at 0.1 and 1.1 there and at 0.1 and 1.15 in the loaded structure, their B and occupancy are tied again each time.
- The local structure of the PDF page has no entry. Its wrong ties stay in the file, so its warning returns anyway.
