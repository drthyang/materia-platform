# The one-site warning stays until the structure is loaded again

2026-12-26

## What users see

Older versions could tie two atoms on different positions as one site ([report](./2026-12-25-site-distance.md)). Opening such a project gives a warning. That warning was gone after the next save. Now it returns at each opening until the structure is loaded again. Later openings say "C1 and O1 were treated as one site by mistake in an earlier save of this project. Load the structure again and refit." Going back or forward in the history gives the warning only at a step whose own rows have wrong ties.

- **A new fit is kept.** Atoms that also shared a moment (single crystal) or a spin (PDF) stayed tied after opening. The next fit was then cleared at every opening. Each atom now gets its own moment rows, at the saved values, so no calculated number changes, and Reset gives what it gave before. If their shared moment was also tied to the size of a third atom's, only the first atom keeps that tie.
- **Two atoms that a special position joins are no mistake.** In P -1, C1 at x = -0.0004 and O1 at 1.0008 are one site once C1 is placed at 0. They give no warning, and the fit stays. The local structure of the PDF page is not moved to special positions, so it is judged where it stands.
- **Two atoms that share one moment or spin and lie within 0.2 Å stay joined** (the owner's decision, 2026-12-26: two whole atoms cannot sit so close). No warning, and the fit stays. The limit was 0.001 of a cell edge. Example, a = 6 Å: Fe1 and Ni1 were on one place when their moment was joined, and a later fit left them 0.007 Å apart. Opening gave the warning, and the PDF and single-crystal pages separated them and cleared the fit. Now they stay "Fe1+1". At 0.21 Å all is as before. Shared B, U, occupancy totals and positions keep the limit of 0.001.
- **Two atoms that only the special position parts are no mistake either.** In P -1, Fe1 at 0.0004 and Ni1 at 1.0013 were one site, and are two once Fe1 is placed at 0. Their moment stays shared, as they are within 0.2 Å. In a cell so long that they are further apart (a = 200 Å: 0.26 Å), the single-crystal and PDF pages give each its own moment rows at the first opening, at the saved values and without a warning. Before, the next opening cleared a new fit.
- **A shared moment is judged at the refined positions too.** The PDF and powder pages build moments on the refined structure, so atoms that are together there or as loaded are rightly tied and stay so. A wrong tie that only the refined shifts made is now found.
- **Separate pairs are named separately**, for example "C1 and O1, and Fe1 and Ni1". Those found now and those of an earlier save each have their own sentence.
- **A tied powder row shows the value the curve uses.** It could show the older value it was saved with.

## How it works

The structure carries one optional entry, `takenAsOneSite`: the atoms, and what was tied. It is written when wrong ties are found and only keeps the warning. The warning needs at least two atoms of a group in the structure. A damaged entry, or one that names no known kind of tie, is ignored. The entry is in no export and not in what the Copilot reads.

**The 0.2 Å.** The distance is the shortest over whole lattice translations, in the refined cell, 0.2 included. Three or more atoms stay joined only when each two of them are that close; otherwise the whole group is treated as before. The positions are those the page shows on opening, fitted shifts included, so the opening asks the page itself:

- The powder page keeps the saved rows, so these are the saved shifts.
- The PDF and single-crystal pages build the atoms' rows anew. A shift that two atoms shared by mistake then stays with the first atom alone, so the saved shifts would give another distance: Fe1 at 0.1 and Ni1 at 1.14 with a shared shift of 0.01 (a = 6 Å) are 0.24 Å apart in the file and 0.18 Å on the page.
- A PDF page with modes starts from the mode set's own structure. An inverted single-crystal model takes its shifts on the inverted structure.
- A magnetic model sits on the first phase only; the shifts and the cell are that phase's.

**B and moment are judged apart.** A B, U, occupancy or position tie found wrong is separated and named as before (on the powder page named only), and the fit is cleared for it; the moment stays shared if the atoms are within 0.2 Å. The next fit stays. The reverse, a moment separated while the atoms rightly share B, does not happen: atoms on one place as loaded keep both.

Wrong ties are always looked for in the file, with or without the entry. A project that an older version saved in between is repaired again. Each history step is checked on its own.

## What was checked

- Each fix has a test that failed on the old code.
- Intensities and PDF curves are bit-identical before and after the moment rows are separated: one shared site, equal sizes, and a k vector with cosine and sine rows.
- The distance agrees with a brute-force search over neighbouring cells for 3000 random pairs in oblique cells, also where rounding each coordinate misses the nearest image.
- The 23 project files in the repository and the 3 example projects open and save byte for byte as before.

## What is not solved

- The values stay as saved. Only loading the structure again and refitting corrects them.
- A separated atom keeps the moment directions of the first atom's site until the structure is loaded again. With a mirror x,y,-z, Fe1 at (0, 0, 0.3) and Ni1 at (1.25, 0, 1.5), Ni1 keeps rows for Mx, My and Mz, though its own site allows Mz only.
- **A wrong join of two atoms within 0.2 Å is not reported.** They keep one moment, and a fit refines that one moment for both. This matters for a split site, one atom spread over two close places, whose parts should have moments of their own. Loading the structure again and building the moments anew gives them their own rows when they are more than 0.001 of a cell edge apart.
- Atoms that were together when their moment was tied and have since refined more than 0.2 Å apart can look like a wrong tie. They are separated, with the warning. The file does not say where they stood when they were tied.
- Two atoms within 0.2 Å of a third but not of each other are separated from it as well.
- Two atoms related by a centring translation, such as (0, 0, 0) and (½, ½, ½) in an I cell, do not count as close: only whole cells do, as when the moments are built.
- On the powder page, atoms that only the special position parts by more than 0.2 Å keep their shared rows, so the next opening warns about them. The fit stays.
- The local structure of the PDF page has no entry. Its wrong ties stay in the file, so its warning returns anyway.
