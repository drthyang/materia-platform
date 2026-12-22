# The orbit cache: bounded, and its reuse bound from the operations (task 037)

Tier T1: no reported number should change.

## What changed, and why

`distinctSiteOps` (`src/core/diffraction/structureFactor.ts`) keeps, per operation list,
the operations that give a site's distinct images, by a coarse position key (10⁻⁴), with
the margin by which its comparisons were decided. Both points were found by the Codex
reviewer of #287's round 1.

- **Unbounded.** It kept one entry per coarse position and never dropped one: 10,000
  positions, 10,000 entries. It now keeps at most `ORBIT_CACHE_LIMIT` = 4096 per operation
  list, dropping the oldest first. A dropped orbit is worked out again, to the same
  operations.
- **The reuse bound.** An orbit was reused when 6 × the move was within its margin, taking
  a crystallographic row sum of 2 at most (hexagonal axes): |(Rᵢ − Rⱼ)·Δ| ≤
  (‖Rᵢ‖∞ + ‖Rⱼ‖∞)·Δ. In a skewed setting a row sums to more. The bound is now taken from
  the list's own rotations: 2 × the largest absolute row sum, so 4 for a standard setting
  (where 6 was used) and 18 for the two-fold below.

## Evidence

- `src/core/diffraction/orbitCache.test.ts`. Two of its tests fail on `main` b9a836b6, with
  a stand-in that only exposes the cache size:
  - A two-fold in a skewed basis, R = (1 8 0 / 0 −1 0 / 0 0 −1) with R² = 1; Mn at
    y = 0.000140, then 0.000124 (one coarse key). Fresh, the second position has one image
    (8y = 0.000992 ≤ 10⁻³). `main` reused the first's two, because the move, 1.6·10⁻⁵, was
    within 0.00012 / 6.
  - 10,000 positions in P −1: `main` holds 10,000 orbits, now 4096. The first position's
    orbit, dropped, comes back as a fresh list gives it.
  - The third test checks that a hexagonal setting's orbits are as fresh ones.
- Bit-identity, on this branch against `main` b9a836b6, at full precision:
  - the five refinements of the fit dump: byte-identical;
  - the 16 scripted Copilot evaluations of the powder and magnetic pages: byte-identical.
- `npm run build` 0, `npx tsc -b --noEmit` 0, `npm run lint` 0. 81 test files that reach the
  cache (the diffraction core, the structure factor's users, the single-crystal kernel, the
  irreps realisation, the PDFfit2 export, 287's cache tests): 692 passed, 0 failed.

## What changes for users

Nothing shown: a long refinement's memory for orbits stops growing, and a structure in a
skewed setting gets its orbit worked out where it should.

## What it means for the validation

No pinned result moves (the dumps above).

## Not done

Nothing left of task 037.
