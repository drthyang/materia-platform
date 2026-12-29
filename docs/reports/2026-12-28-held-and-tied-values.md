# Held and tied values stay as set

2026-12-28

Four small errors on the rows a user holds or ties. The first is on the crystal page. The other three are in `src/core/refinement/constraints.ts`.

**Not cured yet: the rotations of riding CH₃ and OH groups, and batch scales.** After Refine structure these are still marked free without having been fitted, as before, so the page and the CIF count them (see “What stays”).

## Before and after

| | Before | After |
| --- | --- | --- |
| 1. Refine structure with held rows | The fit left held occupancies, scales, extinction and moments alone, but afterwards marked them free. The page counted them in its GooF, the report gave too many free parameters, and the next Refine moved them. | Occupancies, scale, extinction and moments stay held. Rotations and batch scales: as before. |
| 2. Li = 1 − K, then K = 1 − Na | Li was released at its old value without a word. With Na 0.3: K 0.7, Li 0.4. | Li follows Na: K 0.7, Li 0.3. |
| 3. O3 = O2, then O2 = 1 − O1 | O3 was released at its old value. | O3 = 1 − O1, as O2. |
| 4. Na1 = O2 and O2 = 1 − Na1 in one call | Both accepted, and one was dropped. | Refused with the sentence a separate call gets: "occ_Na1 is itself tied (= occ_O2)…". |

- **Error 1.** The function gave the rows to the fit with the right marks and then marked every row free. Now it does so only for rotations and batch scales, and not for a tied one or a satellites batch's own scale. A tied B or U is no longer marked free either: the panel counted it as a free row. One that an earlier version saved as free is marked held again by the next Refine structure.
- **Errors 2 and 3** have one cause and one cure. An equal tie took along the rows that followed its new follower; a complement did not. Both now go through the same lines. A row released in the same call is not taken along: it keeps its value. With an equal tie it took the new leader's value before.
- **Error 4.** Each tie of a call is checked against the rows as the ties before it leave them. This also refuses two equal groups where the first ties the row that leads the second; before, the second group's rows were released without a word.

## What users see

Occupancies are held when a file is loaded. After Refine structure they are now still held, until the user frees them. The GooF on the page can be slightly lower than before, and the next Refine no longer moves them.

In an invented crystal of four atoms with two occupancies held at 0.90 and 0.80, and the scale and extinction free, the page's GooF was 7.760 with 20 rows counted. It is 7.735 with the 18 that refined. With the scale and extinction held too it was 8.145, and is 8.093 with 16. In both cases the next Refine moved the two occupancies to 0.60 and 0.40; now they stay.

The values, esds and agreement that Refine structure finds do not change. No sentence, default or project-file field changes. A project saved after Refine structure by an earlier version opens with the marks it was saved with.

## What stays

Refine structure still marks two kinds of rows free that it did not fit, also where the user held them: the rotation of a riding CH₃ or OH group, and a batch's scale. The page's GooF and the number of parameters in the CIF count them, and the next Refine fits them. What Refine structure should do with these two is a change of its own.

| Invented crystal, after one Refine structure | Rows fitted | Rows counted | GooF by the rows fitted | GooF on the page | The next Refine |
| --- | --- | --- | --- | --- | --- |
| A riding methyl | 34 | 35 | 1.2177 | 1.2183 | turns it from −162.53° to −163.18° |
| Two batches | 6 | 7 | 2.5511 | 2.5543 | moves the second scale from 1 to 0.900 |

## Evidence

- Each error has a test that fails on main (6a7e02f2), with values worked out by hand: the GooF from χ² and 15 refined rows (4 atoms × 3 coordinates, 4 B less one tied), and the occupancies from their sums. A released row that kept its value on main has one that failed on this change's first version.
- Refine structure against main's own page code, four cases, at the first version of this change (all rows free, as loaded, two occupancies held, B and occupancies tied): values, esds and result identical. With all rows free the marks are identical too.
- Two clicks (Refine structure, then Refine) against main (7176bfe8) in 16 cases with rotations, a mirror, neutrons, noise and two batches, none with a held occupancy or a tie: the whole output is identical, byte for byte.
- 70,729 accepted random tie changes on five occupancies, at the first version of the cure: where no row followed the complement's second occupancy, the rows are identical to main's. No tie was dropped (3,887 of these changes dropped one on main).

## Not done

- **Rotations and batch scales**, as above.
- **One row tied twice in one call** (B = A and B = 1 − A, or B = A and B = C): the later tie wins without a word, as before. The present sentences do not fit this case.
- **A row tied and released in one call**: it ends released, at the value of the row it was tied to, as before.
- **The order of equal groups in one call** decides whether they are refused: B = A, then C = B is refused; C = B, then B = A is accepted, and all three are equal.
- **A tie by wildcard with one of its rows released in the same call** puts that row at the leader's value, as before.
- **The Copilot's advice after a tie** can name a leader to free that the same call tied, as before.
- **The Copilot's card** names the rows given, not the rows that go along with them. For equal ties this was so before.
- Tying U of two atoms ties all six terms, as before.
- **Ties written by hand in a project file** with a factor or a constant that the page cannot make (Li = 1 − 2 K) can be read wrongly, or released, when K then follows another row. The page, the Copilot and MCP only make "equal" and "one minus".
- Projects already saved with held rows marked free are not corrected, but for a tied B or U (above): the file does not say which rows had been held. A tied occupancy saved as free does not refine, but the panel still counts it as free.
