# Held and tied values stay as set

2026-12-28

Four small errors on the rows a user holds or ties. The first is on the crystal page. The other three are in `src/core/refinement/constraints.ts`.

## Before and after

| | Before | After |
| --- | --- | --- |
| 1. Refine structure with held rows | The fit left held occupancies, scales, extinction and moments alone, but afterwards marked them free. The page counted them in its GooF, the report gave too many free parameters, and the next Refine moved them. | They stay held. Positions, ADPs and the rotation of riding CH₃ and OH groups are freed, also held ones. |
| 2. Li = 1 − K, then K = 1 − Na | Li was released at its old value without a word. With Na 0.3: K 0.7, Li 0.4. | Li follows Na: K 0.7, Li 0.3. |
| 3. O3 = O2, then O2 = 1 − O1 | O3 was released at its old value. | O3 = 1 − O1, as O2. |
| 4. Na1 = O2 and O2 = 1 − Na1 in one call | Both accepted, and one was dropped. | Refused with the sentence a separate call gets: "occ_Na1 is itself tied (= occ_O2)…". |

- **Error 1.** The function gave the rows to the fit with the right marks and then marked every row free. That line is gone, with the exception for a satellites batch's scale that it needed. A tied B or U is no longer marked free either: the panel counted it as a free row. One that an earlier version saved as free is marked held again by the next Refine structure.
- **Errors 2 and 3** have one cause and one cure. An equal tie took along the rows that followed its new follower; a complement did not. Both now go through the same lines. A row released in the same call is not taken along: it keeps its value. With an equal tie it took the new leader's value before.
- **Error 4.** Each tie of a call is checked against the rows as the ties before it leave them. This also refuses two equal groups where the first ties the row that leads the second; before, the second group's rows were released without a word.

## What users see

Occupancies and batch scales are held when a file is loaded. After Refine structure they are now still held, until the user frees them. The GooF on the page can be slightly lower than before, and the next Refine no longer moves them.

In an invented crystal of four atoms with two occupancies held at 0.90 and 0.80, and the scale and extinction free, the page's GooF was 7.760 with 20 rows counted. It is 7.735 with the 18 that refined. With the scale and extinction held too it was 8.145, and is 8.093 with 16. In both cases the next Refine moved the two occupancies to 0.60 and 0.40; now they stay.

**Riding CH₃ and OH groups turn in the first click** (the owner's decision, D-MATERIA-0040). Their rotation is held on load. Before, Refine structure left it out of its fit but marked it free, so the next Refine turned the group. Now one click does both, in the order of the two clicks before: first the positions and ADPs with the rotation held, then everything with the rotation free. It is one step in the History. An invented methylthiopyridine, its methyl turned to −140°, after the first click:

| | Before | After |
| --- | --- | --- |
| Rotation | −140° | −163.2(5)° (−162.5° in the model before the turn) |
| R1 | 2.62 % | 1.71 % |
| Rows refined | 34 | 35 |

Before, the second click reached the same end.

The order matters. Fitted at once with the positions, an OH on a mirror turned off it while a heavy atom was still in the wrong place. In an invented crystal (P 1 2/m 1, Mn off by 0.004 in x) it went from 90° to 112.8°, with four H per cell instead of two and R1 1.07 %. In the order above it stays at 90°, with two H and R1 0.

**What remains.** The rotation of an OH on a mirror is fitted though symmetry fixes it. With noise in the data it can end up to about 0.4° off the mirror, and it counts as one refined parameter, as with the second click before. In 120 fits with noise (b axis 10, 6, 5 and 4 Å, noise 3 to 10 %) the H per cell stayed two in all of them, and the drift did not grow with the noise. Such a rotation is still a row, because a project saved by an earlier version can hold one at another angle: without the row, that angle would be lost without a word.

Without such a group, the values, esds and agreement that Refine structure finds do not change. No sentence, default or project-file field changes. A project saved after Refine structure by an earlier version opens with the marks it was saved with.

## Evidence

- Each error has a test that fails on main (6a7e02f2), with values worked out by hand: the GooF from χ² and 15 refined rows (4 atoms × 3 coordinates, 4 B less one tied), and the occupancies from their sums. A released row that kept its value on main has one that failed on this change's first version.
- Refine structure against main's own page code, four cases (all rows free, as loaded, two occupancies held, B and occupancies tied): values, esds and result identical. With all rows free the marks are identical too.
- The methyl example is a test: the rotation within 3 esd of the one before the turn, 35 rows by hand (8 atoms × 3 coordinates and a B, the rotation, the scale and the extinction), the page's GooF from χ², the project reopened, and a next Refine that moves no row by more than its esd.
- The OH on the mirror, and a general OH turned by 25°, are a test: one click ends at exactly the values of the positions first and the rotation after, with R1 below 10⁻⁶ and two and four H per cell. Both fail when all is fitted at once.
- In the whole app, the click on the general OH makes one step in the History. Back returns the rotation to 90°, held; Forward brings 115° again.
- 70,729 accepted random tie changes on five occupancies: where no row followed the complement's second occupancy, the rows are identical to main's. No tie was dropped (3,887 of these changes dropped one on main).
- One present test held the old behaviour: "Refine structure on a plain two-batch nuclear file marks bscale_2 free, as main does" (`satelliteBatchScale.test.ts`). It now says that the scale stays held.

## Not done

- **One row tied twice in one call** (B = A and B = 1 − A, or B = A and B = C): the later tie wins without a word, as before. The present sentences do not fit this case.
- **A row tied and released in one call**: it ends released, at the value of the row it was tied to, as before.
- **The order of equal groups in one call** decides whether they are refused: B = A, then C = B is refused; C = B, then B = A is accepted, and all three are equal.
- **A tie by wildcard with one of its rows released in the same call** puts that row at the leader's value, as before.
- **The Copilot's advice after a tie** can name a leader to free that the same call tied, as before.
- **The Copilot's card** names the rows given, not the rows that go along with them. For equal ties this was so before.
- Tying U of two atoms ties all six terms, as before.
- Projects already saved with held rows marked free are not corrected, but for a tied B or U (above): the file does not say which rows had been held. A tied occupancy saved as free does not refine, but the panel still counts it as free.
