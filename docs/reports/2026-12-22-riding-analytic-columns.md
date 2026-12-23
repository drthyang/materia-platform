# The analytic columns of powder and PDF fits carry the riding hydrogens (task 036)

The owner's decision of 2026-12-22: fix the analytic Jacobian columns (add the riders' terms),
checked against central differences of fresh problems. Found by the reviewers of #287. Riding
hydrogens are set up on the single-crystal page; a structure that carries them reaches a powder or
PDF fit through a project or an MCP caller.

## What a riding hydrogen does

As SHELXL's riding model (`core/crystal/riding.ts`): its U_iso is uFactor·U_eq of its parent (1.2,
or 1.5 for a methyl or hydroxyl), and its position follows the atoms that place it (its parent, and
for a group's geometry the parent's neighbours). A row on the parent therefore moves the hydrogen
too; a row on the hydrogen's own B or position moves nothing (its value is overwritten by its
parent's), unless the hydrogen refines its own position ("free") or shares one refined U_iso.

## What changed

- **Powder** (`core/workflow/powder.ts`, the occupancy and B_iso columns): a parent's B_iso column
  adds its riders' terms, each times uFactor (B_H = uFactor·B for an isotropic parent; apply.ts writes
  B only onto an isotropic site, so an anisotropic parent's B row moves neither). A B_iso row on a
  hydrogen whose U rides goes to finite differences.
- **PDF** (`core/workflow/pdf.ts`, the fused gradient's requests): a parent's B_iso column adds
  uFactor·∂U/∂B on each of its riders' images; a parent's U mode adds uFactor·U_eq(mode) (U_eq is
  linear in U and the same in every image); a position shift of a parent, or of a neighbour that
  places a hydrogen, adds the hydrogen's move ∂x_H/∂x·axis (`ridingDependence`, the single-crystal
  columns' Jacobian) on each of its images. A row on a hydrogen's own U or position goes to finite
  differences.
- `core/crystal/riding.ts` `uRiders`: each parent's hydrogens whose U_iso follows it, as
  `applyRiding` sets them.

## Evidence

`core/workflow/ridingColumns.test.ts`, the 1b fragment's six riding hydrogens (a methyl, a
methylene, the hydride at its offset), every analytic column against central differences of fresh
problems, each point's error the closest of three steps (h/100, h/10, h: the PDF's ±5σ window puts
steps into a central difference that come and go with the step), relative to the column's largest
entry. Four cases: the powder pattern (X-ray, B_iso and occupancy), and the PDF (neutron, B_iso, U
modes and position shifts) with the hydrogens in their groups, with the carbons anisotropic, and with
the hydride refining its own position and the methyl sharing one refined U_iso.

| Case | On `main` 528e085f | Here |
|---|---|---|
| Powder, parents' columns | 3 off, 1.4 % (B_Ga2) to 38.6 % (B_C1) | every column within 5·10⁻⁷ |
| Powder, hydrogens' own B rows | 6 off, 100 % (analytic, the true derivative is zero) | finite differences |
| PDF, hydrogens in their groups: parents' and neighbours' columns | 18 off, 8.3 % (pos_C4_1) to 181 % (pos_C3_2) | every column within 5·10⁻⁷ |
| PDF, carbons anisotropic (U modes) | 22 off, 8.3 % to 181 % | every column within 5·10⁻⁷ |
| PDF, free hydride, shared methyl U | 14 off, 8.3 % to 181 % | every column within 5·10⁻⁷ |
| PDF, hydrogens' own rows | 18 to 24 off, 100 % | finite differences |

Unchanged elsewhere: a structure without riding hydrogens takes the same arithmetic (a weight of 1;
the same position sum), and the 16 scripted Copilot evaluations and the fit dumps (powder, PDF,
two-phase PDF) are byte-identical to `main`. 43 test files that touch analytic columns, riding or the
PDF fit pass.

## Fix round 1 (2026-12-22)

Codex: blocker; Claude: none. Reproduced first: the round's tests (`ridingColumns.test.ts`,
"pull request 300, fix round 1") fail at `572575c7`, all four (B_C1 off by 38.6 % on the X-ray
pattern with anisotropic, shared-U methyl hydrogens; no shared row; the riders' own rows made;
`build_refinement` making B_H1A).

| Item | Now |
|---|---|
| 1 | Who rides is decided from the sites before riding (`applyParameters` keeps it as `ridingU`, by `uRiders` on the pre-riding sites; `applyRiding` makes every hydrogen isotropic, so the applied model cannot tell an anisotropic hydrogen that rides from one whose shared U refines). B_C1's column with the methyl's hydrogens anisotropic and their U shared is within 5·10⁻⁷ on X-ray and neutron constant-wavelength and time-of-flight powder patterns and on the PDF; a U-mode row on such a hydrogen has no analytic column (its true derivative is 0) |
| 2 | Hydrogens sharing one refined U_iso have one row ("H1A…H1C shared B (3 H)", `B_shared_<key>`), bound to each isotropic member, as on the single-crystal page; its column is within 5·10⁻⁷ |
| 3 | The owner's decision: a riding hydrogen has no B, U or position row of its own on the powder and PDF pages, in the Copilot or in MCP (`structureRefinement.ts`); a hydrogen whose position refines ("free") keeps its position rows. A saved powder or PDF project holding such rows opens without them, said once: "N rows on riding hydrogens' own B or position (…) are not kept: a riding hydrogen's values follow its parent, as on the single-crystal page." (`app/reopenRidingRows.ts`) |
| 4 | The path: riding rules live in the single-crystal workspace; on the powder and PDF side they arrive with a structure an MCP caller passes (MCP takes the structure object as given, `riding` included), or a project file's structure written so. Tested through MCP's `build_refinement` and `build_pdf_model` |

Unchanged without riding hydrogens: the 16 scripted evals and the fit dumps are byte-identical to
`main`. 120 test files that touch riding, reopening, the row builder or the analytic columns: 1162
passed, 0 failed.

## Fix round 2 (2026-12-22)

Codex: blocker; Claude: none; the columns confirmed, the rest in reopening old projects.
Reproduced first: the round's tests ("pull request 300, fix round 2") fail at `b50f3510`, all
five. `app/reopenRidingRows.ts`:

| Item | Now |
|---|---|
| 1 | (Superseded by the re-checks below: the value is kept.) A tie on a row that goes followed what the hydrogen now takes |
| 2 | The coordinator's decision: an old shared-U group's separate rows become the group's one row, at their value where they agree (2.75 stays 2.75, where the PDF page gave the structure's 6.47) and else at their mean, said, with the saved fit and its esds cleared |
| 3 | The PDF page's Irreps make no mode of riding hydrogens alone and no binding on them; reopened, nothing is said |
| 4 | The note says what was removed: "N rows on riding hydrogens' own B, U or position (…) are not kept …"; a row bound to a parent and a rider: "<row> no longer moves the riding hydrogen H1A, which follows its parent." |
| 5 | The CHANGELOG and this report say what users see: no rider rows on the powder and PDF pages, the shared-B row, the reopen note |
| 6 | An anisotropic member of a shared group rides on its parent, and the row's label says so: "H1B…H1C shared B (2 H; H1A, anisotropic, rides on C1)" |

## Re-checks of round 2 (2026-12-22)

Both reviewers: blocker; all in the reopen path. Reproduced first: the four tests ("fix round 2"
1 and 2, 5; "re-checks of round 2" 3 and 4) fail at `08897359`.

- **The value is kept** (the coordinator's decision): a row tied to a dropped rider row is held at
  its saved evaluated value, its tie removed, and said: "B_C2 B was tied to H3A's B; held at
  3.94784 (H3A now follows C3)." The calculated pattern and the fit stay as saved. The tie is
  rewritten (to the parent's B × uFactor, or the shared row) only where that gives the same
  value, never to the row itself ("= B_H3A" on B_C3 is held, not "= 1.2*B_C3"), and in plain
  decimals ("= 1.2*B_C3+0.0000001").
- **Per phase**: two phases' shared rows are `p0_B_shared_1` and `p1_B_shared_1` (as every
  per-phase row), each at its own value (2.75 and 4.25).
- **Irreps**: `reopenOwnModeBasis` leaves the riding hydrogens' modes out of its comparison, as
  the page's spec does: a project this version saves reopens unchanged (no note, its ties and free
  rows kept); one saved by `main` gets the one note of the rows not kept.

## Last touch (2026-12-22)

Codex: blocker; Claude: no blocker (the cycle as a P2). Reproduced first: the round's nine tests
("pull request 300, last touch") fail at `e9a96d91`.

Every rewritten tie is checked with the pages' own parser and tie resolver over the whole set of
ties: it parses, every name it reads exists, no tie follows itself through others, and it gives
the row's saved value to 10⁻¹² relative. One that fails is held at its saved value, the note naming
its old tie: "B_C2 B's tie "= B_H3A" would not hold once the riding hydrogens' rows go; held at
2.4, its saved value." Numbers are written as plain decimals (the factor 1e21 as
"1200000000000000000000"), a constant after a name always with a decimal point ("B_C3-1.0", which
the parser otherwise reads as one name). Tested on powder and PDF, through the reopen step, on a
project as `main` wrote it: the two cycles (Codex's and Claude's), the rounded constant, the
exponent; in each the ties resolve, every name exists, the calculated curve is unchanged (to 10⁻⁹
of its largest value), the note is true, and a second reopen says nothing. Claude's P3s: a held
merged-row tie names the row it followed, and equal merged rows keep their esd. `main` merged.

## Hold, never rewrite (2026-12-22, the owner's decision D-42)

After four rounds that each found a new way for a rewritten tie to fail, the rewrite goes (the
owner: "A · Hold, never rewrite"). Superseded: the rewrite of round 2 and the last touch's check
of rewritten ties.

- On reopen, a row whose saved tie names a row that goes (a riding hydrogen's own B, U or
  position row, or a shared group's member row merged into the group's one row) is held at the
  value its tie gave it, its tie removed. The note names the row, its old tie, the row it named
  and the value: "B_C2 B was tied "= B_H3A" to H3A's B (H3A now follows C3); held at 2.4, its
  saved value." No tie expression is written anywhere.
- A row tied to a held row keeps its tie: the row it follows keeps its value bit for bit.
- The saved ties are worked out as the page works them out (`tiedValues`; `tieFaults`, new in
  `constraints.ts`, names the rows `resolveTies` would refuse). A tie it cannot work out (stale,
  a loop, unparsable) is left as saved, for the page to treat as it does on `main`, and the
  project opens; at `d4c30955` `reopenRidingRows.ts:43` threw and such a project did not open.

Tests (`ridingColumns.test.ts`, "the owner's D-42"), through `reopenedWorkspace` (the project-open
path), on powder and PDF, on projects as `main` writes them. All 25 fail at `d4c30955`:

| Case | Held |
|---|---|
| Codex P1: N1, N2, C2 "= B_H3A"; C3 "= B_C2-0.4" | N1, N2, C2 |
| Codex P2: B_H3A 2.4000000000001, C2 "= B_H3A", N1 "= 10000000000000*B_C2-24000000000000.0" | C2 (N1 keeps its tie; its B stays 1, not 0) |
| Claude P3: the parent's row itself tied (C3 "= B_N1"), C2 "= B_H3A" | C2 |
| C2 "= B_H3A", C3 "= B_C2-0.4" | C2 |
| C3 "= B_C2", C2 "= 0.8333333333333334*B_H3A" | C2 |
| C2 "= B_H3A-1.0000000000001" | C2 |
| C2 "= 1000000000000000000000*B_H3A+2" | C2 |
| a position row: C2's "= pos_H3A_0" | pos_C2_0 |

In each: every row kept has its saved evaluated value bit for bit; every tie kept is the saved one
and names a row that is there; exactly the rows listed are held, untied, fixed, at that value; the
note gives each one's old tie and value; the calculated curve is bit-identical; a second reopen
says nothing. A stale tie (N1 "= B_GONE"), a loop (N1↔N2), an unparsable tie ("= B_N2*B_N2") and a
loop through a dropped row (C2 "= B_H3A", H3A "= B_C2"): the project opens, the tie is left as
saved, the rider rows go, and a second reopen says nothing. A row tied to a merged member row
(C2 "= B_H1B+0.5") is held at 3.25, the note naming H1B and the group; equal merged rows keep their esd.

## The end result (2026-12-23, the owner's decision D-56)

Codex's check of 88786a87 found two ways a reopen still moved a value without a word; both were
reproduced (projects written by main's own page code, opened at c1383ef0, d4c30955 and 88786a87):

- **A hydrogen alone in a shared-U group.** In a project whose only riding hydrogen, H1A, is free and
  alone in group 1 (saved B_H1A 2.75, a converged fit), the one-member merge said nothing, so the
  early return handed back the saved rows and the page built B_shared_1 at the CIF's B,
  8π²·0.082 = 6.474460487114619: every point of the curve moved and the fit was kept. A row that takes
  a group's id now counts as a change.
- **A loop through a rider.** B_N1 "= B_H3A" and B_H3A "= B_N1" (2, 2.4), B_N2 "= 2*B_N1" (5),
  B_C2 "= B_N2+0.5" (7): the loop leaves all four as saved. With H3A's row gone, N1's tie names a row
  that is not there, and the ties that read N1 work out from its stored 2: N2 4, C2 4.5.

One rule now closes the reopen: every kept row's value is worked out again from the rows that are left,
as the pages work out ties (`tiedValues`), and a row whose tie no longer gives its saved value (beyond
1e-12 relative) is held at that value, untied and fixed, said with its old tie and what it would give.
This repeats until no row moves. N2 and C2 are held at 5 and 7; N1's tie, which the page cannot work
out, is left as saved. The fit is cleared only where a shared group's mean moved a value, as before.
`workOutTies` is unchanged: a tie that reads a row with a bad tie still reads its stored value
elsewhere, which goes to the audit with Codex's two findings on main (powderSession.ts:179-180).

Claude's two wordings: a shared group's member that had its own tie is said ("H1A B's own tie,
"= B_C3", went with it."), and in a project of several phases the row that went is named with its
phase ("beta: H3A's B (H3A now follows C3)").

Tests (`ridingColumns.test.ts`, "the owner's D-56"), through the pages' own restore (the PDF page's
`pdfPage` with `restore`; the powder session and its next rebuild, `keptRows`), on projects written
by the pages' own code: both of Codex's cases on powder and on PDF, with every kept value bit-identical,
the curve bit-identical where it can be calculated, the note true and a second reopen silent; and the
two wordings. All six fail at 88786a87; the earlier D-42 cases pass unchanged.

## What changes for users

A powder or PDF fit of a structure with riding hydrogens now has the right Jacobian for the parents'
B, U and position rows, so it converges as the finite-difference fit would, with the right esds. No
number changes for a structure without riding hydrogens.
