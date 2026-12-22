# The twin test compares every pair (h, R·h) of a law of any order

Task 028, found by the Claude reviewer of #278 (older than it). `merohedralTwinLaws`
(`core/diagnostics/twinLaws.ts`) took a pair (h, R·h) only where R·h sorted after h. For a
law of order 2, R·(R·h) is h again, so each pair is met from both ends and that keeps it
once. For a three-, four- or six-fold law, R·(R·h) is another reflection: the pair is met
from h alone, and half of them were dropped. Both `pairs` and `pairsAcrossBatches`, and
⟨H⟩ and α read from them, followed.

## What changed (as of review round 2)

- **The pairs.** Each pair of measured classes {A, B} with B holding R·a for some member a
  of A, taken once: from its lesser end when it is met from both, else where it is met.
  Where the law maps the Laue class onto itself that is the pair (h, R·h), from the lesser
  end for a two-fold (the same pairs in the same order as `main`, bit-identical) and from h
  for a three-, four- or six-fold; where it does not, the pairs no longer depend on which
  member is stored, and a law and its inverse agree (round 1).
- **α.** Read only where the two-domain model holds: the law applied twice gives an
  equivalent reflection (R² in the Laue class) and it maps the Laue class onto itself
  (R·G·R⁻¹ = G). Elsewhere withheld, with "Twin fraction unavailable for this law under the
  two-domain H-test model." (the owner's decision, 2026-12-22; round 1).
- **The ranking.** Every law listed with its pairs and ⟨H⟩, by ⟨H⟩ (a law with no pair
  last), and the likely twin named, the lowest ⟨H⟩, whether its α is read or withheld; if
  withheld, refining it with set_twin gives the fraction (the owner's decision, 2026-12-22;
  round 2). In `reflection_statistics` (its `laws`, a new `likely`, its reading), the
  executor record and so the Agent's report's "Data reading".
- **The tool's description** (model-visible): "…and where the lattice holds more symmetry
  than the Laue class, each merohedral twin law (`twinLaws`, as set_twin takes it) with
  Yeates' H-test from the intensities alone: its pairs and ⟨H⟩, the laws listed by ⟨H⟩ and
  the lowest named the likely twin, and its twin fraction where the two-domain model
  holds." (was: "…with the twin fraction Yeates' H-test reads for it from the intensities
  alone.")

## Evidence

`core/diagnostics/twinPairs.test.ts` (CI runs it): a brute force of its own (P −1, its
Laue class −1 by hand, each pair {h, R·h} gathered in a set), for every law the lattice
offers, in a tetragonal metric (orders 2 and 4) and a hexagonal one (orders 2, 3 and 6),
merged, in two batches, and unmerged in two batches. All six fail on `main` 7142aad1 (for
example the four-fold: 35 pairs where the brute force has 59; across batches 13 for 19)
and pass now. A law and its inverse pair the same reflections: the same counts, ⟨H⟩ and α
(to the last bits: the same sum in another order).

On data twinned by a known law at α = 0.2 (P −1, a Wilson-like intensity field, σ = 1 % + 0.05,
two batches), each law's numbers on `main` and now:

| Metric, twin | Law (order) | Pairs | α |
| --- | --- | --- | --- |
| tetragonal, none | every two-fold | identical | identical |
| tetragonal, none | k, −h, l (4) / −k, h, l (4) | 209 / 233 → 416 / 416 | 0.090 / 0.095 → 0.095 / 0.095 |
| tetragonal, by −h, −k, l (2) at 0.2 | every two-fold | identical (that law 0.268) | identical |
| tetragonal, by the four-fold at 0.2 | k, −h, l / −k, h, l | 210 / 234 → 418 / 418 | 0.217 / 0.229 → 0.219 / 0.219 |
| hexagonal, none | every two-fold | identical | identical |
| hexagonal, none | the three-folds / six-folds | 156–176 → 314–325 | 0.08–0.12 → 0.100–0.104 |
| hexagonal, by k, h, −l (2) at 0.2 | every two-fold | identical | identical |
| hexagonal, by the three-fold at 0.2 | the three-folds / six-folds | 150–177 → 315–327 | 0.172–0.202 → 0.172–0.184 |

Readers (corrected in review round 1): the Copilot's `reflection_statistics` (`twinLaws`)
gives the pairs, ⟨H⟩ and α; the executor record's data check names the strongest law at
α ≥ 0.2 with its pair count, and the Agent's report prints that record as its "Data
reading". The page does not show the twin test.

## Review round 1 (2026-12-22)

Codex: BLOCKER; Claude: no blocker. Each item reproduced first: of the nine tests in
`core/diagnostics/twinRound1.test.ts`, eight fail at `04790d9d` and pass now (Claude's
P 1 2/m 1 case already passed there; it failed on `main`).

| Item | Case | Before (04790d9d) | Now |
| --- | --- | --- | --- |
| 1 | R −3 on rhombohedral axes, a = 5, 90°: (3, −3, 2) I 124, (3, 3, −2) I 154 | law (−l, −h, k): 0 pairs, where its inverse and the brute force have 1 | 1 pair for every law the brute force pairs them by, the law and its inverse alike |
| 1 | P 2, a = b = c = 5: (3, 3, −3) I 151, (3, 3, 3) I 169 | (l, h, k) 0 pairs; (k, l, h) 1 | 1 and 1 |
| 1 | P 1 2/m 1, a = b = 5, c = 7: (0, 1, −3) I 100, (1, 0, 3) I 50, law (k, h, −l) | 1 pair (`main`: 0) | 1, also with another member of each class stored |
| 2 | P −1 twinned by −h, −k, l at α = 0.3 (tetragonal metric) | α 0.355 | the same: a two-fold law of a class it normalises |
| 2 | P −1 twinned at 0.3 by a four-fold (tetragonal), a three-fold (cubic), a six-fold (hexagonal) | α read for every law | the three-, four- and six-fold laws (and every law the class is not normal under): pairs and ⟨H⟩, `alpha`: "Twin fraction unavailable for this law under the two-domain H-test model."; listed after the laws with α |
| 2 | The Copilot's reading | "⟨H⟩ = … = ½ − α over the acentric pairs" for every law | the same for the laws with α, then "For (h, k, l) → (k, −h, l), …, the two-domain model does not hold (the law applied twice does not give an equivalent reflection, or it does not map the Laue class onto itself): a twin by it does not exchange h and R·h, so ⟨H⟩ is not ½ − α, and no fraction is read. Their pairs and ⟨H⟩ are given."; with no law of the model at all: "Yeates' H-test, before any model: over the pairs (h, R·h) both measured above 3σ, ⟨H⟩ = ⟨\|I₁ − I₂\|/(I₁ + I₂)⟩. For every law here, the two-domain model does not hold (…), and no fraction is read. Each law's pairs and ⟨H⟩ are given; a twin by one is told by refining it (set_twin with it)." |
| 2, 3 | The executor record and the Agent's report's "Data reading" | named the four-fold law at α ≥ 0.2 (the tetragonal case) | names only a law with α (the two-fold's "the H-test reads a twin by (h, k, l) → (−h, −k, l) at α ≈ 0.3…"); a withheld law never |
| 3 | This report | "The page and the report do not show the twin test." | corrected above |

The model's condition (`twoDomain` on each law): R² in the Laue class, and R·G·R⁻¹ = G.
Both are checked on the law the test reports (for a class R normalises, R² in the class
does not depend on the coset's member).

**Two-fold laws unchanged.** Every law's pairs, pairs across batches, ⟨H⟩ and α, on
`04790d9d` and now, over 18 groups and metrics (P −1, P 4/m, P 2/m 1 1, P 1 1 2/m, P mmm,
P 1 2/m 1, P 4 and P 1 in a tetragonal metric; P −1, P −3, P 6/m, P −3 m 1, P 3 and
P 1 1 2/m in a hexagonal one; P −1, P m −3, P mmm and P 4/m in a cubic one), three seeds
each, two batches: the 150 laws with α are identical to the last bit; 102 are withheld.

## Review round 2 (2026-12-22)

Codex: BLOCKER; Claude: no blocker. Reproduced first: the four tests of
`core/diagnostics/twinRound2.test.ts` fail at `5f941321` and pass now.

| Item | Case | Before (5f941321) | Now |
| --- | --- | --- | --- |
| 1 | P 1 2/m 1, tetragonal metric, twinned at 0.4 by (k, h, −l), every member measured | the record named the kept (h, −k, −l) (⟨H⟩ 0.280 here) | the laws by ⟨H⟩: (−k, h, l) and (k, h, −l) 0.218 (both withheld, a tie: they pair the same classes), (h, −k, −l) 0.280; the likely twin named is the first, "its α withheld: refine its fraction with set_twin" |
| 1 | P −1, cubic metric, twinned by a three-fold at 0.3 | a two-fold named | a three-fold named, its α withheld |
| 1 | (0, 1, −3) I 100, (1, 0, 3) I 50 | both withheld laws missing from the record | every law in the record: "⟨H⟩ 0.333 over 1 pair, α withheld", "… no pair" |
| 1 | The reading | "A law with α well above the others' twins the crystal" | "…⟨H⟩ = ⟨\|I₁ − I₂\|/(I₁ + I₂)⟩, ½ untwinned and lower the more a law twins the crystal; the laws are listed by it, the lowest first." Then, where some laws keep α, "For … , a twin of fraction α gives ⟨H⟩ = ½ − α over the acentric pairs."; "The likely twin, the law with the lowest ⟨H⟩: (h, k, l) → (…), ⟨H⟩ x over n pairs, α y." or "…; its α is not read (below), so refine its fraction with set_twin."; "A law with ⟨H⟩ well below the others' twins the crystal: set_twin with it, and refine its fraction." |
| 1 | The executor record (the report's "Data reading") | one law, at α ≥ 0.2 | "the H-test's twin laws, lowest ⟨H⟩ first: (h, k, l) → (…) ⟨H⟩ x over n pairs, α y; (…) ⟨H⟩ x over n pairs, α withheld (the two-domain model does not hold); (…) no pair; the likely twin, the lowest ⟨H⟩: (…), α ≈ y" (or ", its α withheld: refine its fraction with set_twin") |
| 2 | A two-fold law that does not map the class onto itself | "a twin by it does not exchange h and R·h" | each reason its own sentence: "For (…), the law applied twice does not give an equivalent reflection, so a twin by it does not exchange h and R·h: ⟨H⟩ is not ½ − α, and no fraction is read." and "For (…), a twin by it exchanges h and R·h, but the law does not map the Laue class onto itself, so the pairs of the merged data do not keep the Laue symmetry under the twin: ⟨H⟩ is not ½ − α, and no fraction is read." ("each" for several); a law with no pair carries no ⟨H⟩, and "Their pairs and ⟨H⟩ are given" is gone |
| 3 | The tool's description; this description's "What changed" | round 0's | as above |

**Numbers unchanged.** Every law's pairs, pairs across batches, ⟨H⟩ and α on `5f941321`
and now, the 18 groups and metrics × 3 seeds of round 1 (252 laws): identical; the order
changed in 20 of the 54 cases (by ⟨H⟩ now, by α before; laws at α 0 or ½ tied).

## After round 2 (2026-12-22): the line for naming a twin

The coordinator's check found that at `78bece09` the reading and the record named "the likely
twin" for every crystal, untwinned ones too (some law always has the lowest ⟨H⟩); before
round 2 a twin was named only at α ≥ 0.2. The owner's decision: name the lowest-⟨H⟩ law only
where its ⟨H⟩ is at most 60 % of the untwinned value (`TWIN_LINE`: 0.30 for acentric pairs,
0.6 × 2/π ≈ 0.382 for centric), withheld laws included; otherwise "no law shows twinning".
Every law is still listed by ⟨H⟩.

- `reflection_statistics`' `likely`: the law, or "no law shows twinning".
- The reading: "No law shows twinning: the lowest ⟨H⟩, x for (h, k, l) → (…), is above 60 % of
  the untwinned value (0.3)." in place of the likely twin.
- The executor record (the Agent's report's "Data reading") takes the verdict from `likely`:
  "…; no law shows twinning".

`core/diagnostics/twinLine.test.ts`: untwinned P 1 (acentric) and P −1 (centric) data name no
law, in the view and the record; twinned at 0.25 by −h, −k, l, that law is named in both
(⟨H⟩ 0.25 and 0.32 below lines 0.30 and 0.382); a twin by the withheld (k, h, −l) at 0.4 in
P 1 2/m 1 is named; ⟨H⟩ 10⁻⁶ below the line, and at it, named, 10⁻⁶ above not. Three of its
four tests fail at `78bece09` (the withheld law's case passed there).

## The last round (2026-12-22): ties, too few pairs, higher-order laws, the line's figures

A fresh review of the last two changes found no blocker; the owner chose one small last round.
Reproduced first: `core/diagnostics/twinFinal.test.ts` fails at `04d3eeff` (see the pull
request for which of its tests).

| Item | Case | Before (04d3eeff) | Now |
| --- | --- | --- | --- |
| 1 | P −1, tetragonal metric, twinned at 0.45 by (−k, h, l) | (k, −h, l) named, by summation-order rounding of an ⟨H⟩ it shares with its inverse | ⟨H⟩ compared within 10⁻⁹ relative; tied laws named together: "(h, k, l) → (k, −h, l) or (h, k, l) → (−k, h, l) (the H-test cannot tell them apart)", in the reading, `likely` (`tiedWith`) and the record |
| 2 | The sc-workflow skill; set_twin's description | "each merohedral law with the fraction Yeates' H-test reads for it … A law whose α stands well above the others'"; "a law reflection_statistics' H-test reads a twin fraction for" | the skill: "…lists each merohedral law with Yeates' H-test from the intensities alone (`twinLaws`): its pairs and ⟨H⟩, lowest first, and its fraction α where the two-domain model holds. It names the likely twin, the lowest ⟨H⟩ over 20 pairs or more at 60 % of the untwinned value or below (laws it cannot tell apart together), or says no law shows twinning. A law whose ⟨H⟩ stands well below the others' (a near-perfect two-fold twin reads α ≈ 0.5, its sibling laws ≈ 0.12) twins the crystal: … A law of order 3, 4 or 6 is not on the two-fold scale: refining the candidate laws decides."; set_twin: "…a law reflection_statistics' H-test names the likely twin (`twinLaws`: the lowest ⟨H⟩; refining it gives its fraction where the test withholds one)…" |
| 3 | reflection_statistics' description | "the lowest named the likely twin" | "…the laws listed by ⟨H⟩, the likely twin named (the lowest ⟨H⟩ over 20 pairs or more, at 60 % of the untwinned value or below; laws the test cannot tell apart named together), and its twin fraction where the two-domain model holds." |
| 4 | Few pairs (the owner's decision) | a law of any count named | a likely twin only from a law with 20 pairs or more (`MIN_TWIN_PAIRS`): the lowest such below the line; a law with fewer is listed with "too few pairs to tell", and the reading says "(…) has fewer than 20 pairs: too few pairs to tell."; with none of 20: "No law shows twinning: no law has the 20 pairs it takes to tell." Sparse untwinned P −1 data (2 % kept, ten seeds): none named |
| 5 | Laws of order 3, 4 or 6 (the owner's decision) | — | wherever one is listed: "(…) are laws of order 3, 4 or 6: their ⟨H⟩ is not on the two-fold scale, so a twin by one can read as weaker, or a two-fold can be named in its place; refining the candidate laws (set_twin) decides." (the record: "…of order 3, 4 or 6: not on the two-fold scale, refining the candidates (set_twin) decides") |
| 6 | ⟨H⟩ 0.30004 against the line 0.3 | "0.3 … is above 60 % of the untwinned value (0.3)" | figures enough that the comparison reads true: "0.30004 … (0.3)"; 0.29996 named at "⟨H⟩ 0.29996" |

## For the owner: laws of order 3, 4 and 6

Decided 2026-12-22: α withheld where the two-domain model does not hold (review round 1,
above). The question as it was put:

Yeates' H-test (Yeates, Methods Enzymol. 276 (1997) 344; the H parameter from Acta Cryst.
A44 (1988) 142) is derived for a two-domain twin by a two-fold law: the intensity at h mixes
with that at R·h, and R·h's with h's, so H_obs = (1 − 2α)·H. For a law of higher order the
twin mixes h with R⁻¹·h, and R·h with h: the pair (h, R·h) is not mixed symmetrically, and
the relation holds only approximately. I found no source that defines the test for such a
law. The coordinator's brief asks for every pair counted; this does that. Should α of a
law of order 3, 4 or 6 be shown as it is now, or marked as approximate (or left out, the
two-fold laws of the lattice tested instead)? Recommendation: keep it and mark it
approximate, since a law and its inverse now agree and the counts are right.

## Checks

Round 1, after merging `main` b9a836b6: see the pull request's description.

## Not checked

- Real twinned data.
