# The twin test compares every pair (h, R·h) of a law of any order

Task 028, found by the Claude reviewer of #278 (older than it). `merohedralTwinLaws`
(`core/diagnostics/twinLaws.ts`) took a pair (h, R·h) only where R·h sorted after h. For a
law of order 2, R·(R·h) is h again, so each pair is met from both ends and that keeps it
once. For a three-, four- or six-fold law, R·(R·h) is another reflection: the pair is met
from h alone, and half of them were dropped. Both `pairs` and `pairsAcrossBatches`, and
⟨H⟩ and α read from them, followed.

## What changed

Each pair (h, R·h) is taken once: from its lesser end when R·(R·h) is h (an order-2 law,
the same pairs in the same order as before, so its numbers are bit-identical), and from h
otherwise. The batches' part of the keys is compared as before.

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

The only reader is the Copilot's `reflection_statistics` (`twinLaws`): its pairs, ⟨H⟩ and α
are these. The page and the report do not show the twin test.

## For the owner: laws of order 3, 4 and 6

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

Whole-project `npx tsc -b --noEmit` 0 and `npm run lint` 0. The diagnostics and Agent test
files: 120 files, 999 passed, 0 failed. The full suite runs on CI.

## Not checked

- Real twinned data.
- The approximation for laws of order above 2 (the owner's question).
