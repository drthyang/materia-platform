# The ξ benchmark's strain toy: a coherent twin laminate

This is the user's answer (a) of 2026-12-11 to the ξ benchmark
([2026-12-11](./2026-12-11-xi-benchmark.md)): a strain distortion, as a twin
laminate, scored against its own analytic γ. Like #243, it adds a toy, a test
and this report, and **changes no reading**.

## The toy

**The structure.**
- The B2 crystal of the domain toy: Ni at the corner and Fe at the centre,
  a = 2.9 Å, U = 0.005 Å² for both.
- No off-centring this time. Instead, an orthorhombic strain in two twin
  variants, ε = ±diag(e, −e, 0) with e = 0.005, so the local cell is
  a(1 + e), a(1 − e), a.

**The walls.**
- Twin walls are (110) planes, placed on atomic planes. Layers are a
  stationary two-state Markov chain with a wall at each plane with probability
  h/ℓ (h = a/√2), so the mean layer thickness is ℓ.
- The laminate is coherent: the deformation is piecewise affine and continuous
  across every wall. Each variant's deformation is the exact rotation of
  diag(1 ± e, 1 ∓ e, 1) that makes F₁ − F₂ rank one, to 3 × 10⁻¹⁷.
- A pair's deformed separation is therefore F_eff·v, where F_eff mixes the two
  variants in the share f of the segment's gaps that lie in variant 1.

**What a powder sees.** The ensemble, exactly: for each lattice vector, the
distribution of f comes from the Markov chain by dynamic programming
(`twin.py`, checked against brute force to 3 × 10⁻¹⁷).

**Its crossover.** Two sites r apart lie in one layer with the powder-averaged
probability γ_lam(r) = (1 − e^(−r/ℓ))/(r/ℓ). That is not an exponential: its
1/e length is 2.494 ℓ. With walls on atomic planes, the toy's own same-layer
fraction is a little higher; its 1/e lengths are 16.6, 28.8 and 53.9 Å for
ℓ = 5, 10 and 20 Å.

**One choice that differs from the brief.** The first-order deformation
I + ε + Ω makes the local cell slightly monoclinic: its G(r) differs from
Pmmm's by 1.0 × 10⁻³ relative rms. So the default is the exact rotation, which
leaves the local cell Pmmm to round-off. `--first-order` gives the literal
form. The two laminates' G(r) differ by 0.6–1.2 % of rms(G_loc − G_avg).

## Checked against diffpy.srreal

Values are the rms of the difference over the rms of srreal's G(r), from
`verify_twin_srreal.py`.

| Case | Pair sums | With Qmax 25 Å⁻¹, to 20 Å |
| --- | --- | --- |
| Local crystal (Pmmm, e = 0.005) | 1.1 × 10⁻⁶ | 7.9 × 10⁻⁴ |
| Average (the parent B2) | 1.6 × 10⁻⁶ | 1.2 × 10⁻³ |
| Explicit periodic box, 24³ cells (27 648 atoms), ℓ = 5 Å, e = 0.005, 10 walls | 1.1 × 10⁻⁶ | — |
| Explicit periodic box, 24³ cells, ℓ = 10 Å, e = 0.01, 4 walls | 9.6 × 10⁻⁷ | — |

- **The explicit boxes.** Each is built atom by atom: a site at φ(x), the box
  vectors deformed by the period's F_eff. It is compared with the lattice sum
  from that box's own per-gap statistics. The ensemble differs from the ℓ = 5
  box by 3.6 × 10⁻⁴: the box's own sampling.
- **The band-limit column** is the same approximation difference as in #243.

## The readings, as on main

The data: ℓ = 5, 10 and 20 Å; noise-free and SNR 30, 10 and 3 with 30 draws
each; Q_damp and Q_broad held at 0.03 and 0.01 Å⁻¹; Qmax 25 Å⁻¹. The page
model is the B2 cell in Pmmm, with the scale, a, b, c and both B_iso free.
`run.mjs --toy twin` runs the average fit, the boxcar's lowest box and both
readings (`src/testSupport/xiBenchmarkTwin.ts`).

![ξ read against ℓ, with the crossover's 1/e lengths](./figures/2026-12-12-xi-twin-laminate/xi-twin.svg)

*ξ read against ℓ at SNR 10 (16–84 % of 30 draws), beside the 1/e lengths of
γ_lam (dashed) and of the toy's same-layer fraction (dotted).*

Medians (16–84 % of the draws). "Local a/b − 1" is the box's refined split; the true local split is 0.0101.

| ℓ | r_e(γ_lam) | r_e(discrete) | noise | two-phase ξ | misfit ξ | two-phase, true curves | two-phase a | local a/b − 1 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 5 Å | 12.5 Å | 16.6 Å | noise-free | 8.42 | 15.53 | 51.61 | 1.18 | 0.0063 |
| 5 Å | 12.5 Å | 16.6 Å | SNR 30 | 8.42 (8.41–8.45) | 15.62 (15.11–15.98) | 51.59 (51.47–51.71) | 1.19 (1.15–1.21) | 0.0063 (0.0062–0.0064) |
| 5 Å | 12.5 Å | 16.6 Å | SNR 10 | 8.43 (8.37–8.50) | 15.04 (14.21–16.40) | 51.64 (51.42–51.90) | 1.21 (1.16–1.25) | 0.0063 (0.0061–0.0065) |
| 5 Å | 12.5 Å | 16.6 Å | SNR 3 | 8.54 (8.29–8.93) | 14.68 (7.70–19.18) | 51.59 (50.76–53.36) | 1.14 (1.03–1.44) | 0.0066 (0.0059–0.0072) |
| 10 Å | 24.9 Å | 28.8 Å | noise-free | 9.13 | 9.85 | 67.77 | 1.64 | 0.0074 |
| 10 Å | 24.9 Å | 28.8 Å | SNR 30 | 9.13 (9.10–9.14) | 9.85 (9.52–10.09) | 67.74 (67.67–67.89) | 1.64 (1.62–1.65) | 0.0073 (0.0072–0.0074) |
| 10 Å | 24.9 Å | 28.8 Å | SNR 10 | 9.10 (9.05–9.15) | 9.37 (8.86–10.06) | 67.81 (67.51–68.02) | 1.62 (1.58–1.67) | 0.0074 (0.0073–0.0075) |
| 10 Å | 24.9 Å | 28.8 Å | SNR 3 | 9.22 (9.02–9.76) | 8.75 (6.74–10.68) | 67.53 (66.87–68.44) | 1.63 (1.54–1.78) | 0.0075 (0.0071–0.0082) |
| 20 Å | 49.9 Å | 53.9 Å | noise-free | 9.36 | — | 97.57 | 1.85 | 0.0079 |
| 20 Å | 49.9 Å | 53.9 Å | SNR 30 | 9.36 (9.34–9.38) | — | 97.58 (97.44–97.69) | 1.85 (1.85–1.87) | 0.0079 (0.0078–0.0080) |
| 20 Å | 49.9 Å | 53.9 Å | SNR 10 | 9.38 (9.31–9.45) | — | 97.58 (97.21–97.94) | 1.85 (1.81–1.90) | 0.0078 (0.0077–0.0081) |
| 20 Å | 49.9 Å | 53.9 Å | SNR 3 | 9.64 (9.31–10.40) | 2.63 (2.49–2.82) | 97.28 (96.23–98.48) | 1.84 (1.74–1.94) | 0.0084 (0.0073–0.0092) |

1. **The two-phase reading barely follows ℓ.** It reads 8.4, 9.1 and 9.4 Å as
   the crossover's 1/e length grows from 12.5 to 25 to 50 Å: 0.67, 0.37 and
   0.19 of it.
2. **The same mechanism as the domain toy is at work.**
   - The average fit takes up part of the strain: it refines a/b − 1 = 0.0030,
     0.0047 and 0.0064, where the average has a = b.
   - The local box finds only 0.63–0.79 of the true split, 1.005/0.995 − 1 =
     0.010.
3. **The exp form misreads the laminate even with perfect models.** On the
   true curves the two-phase fit reads 52, 68 and 98 Å, two to four times the
   1/e length. Two causes:
   - γ_lam is not an exponential: its 1/r tail is long.
   - Pairs across coherent walls do not see the average structure: they see a
     partial strain. The decomposition G_avg + γ·(G_loc − G_avg) misses the
     true G(r) by 0.04–0.33 of rms(G_loc − G_avg), depending on r, e and ℓ.
     For the domain toy it was exact.
4. **The misfit decay** reads 15.5 and 9.9 Å for ℓ = 5 and 10. At ℓ = 20 it
   gives no ξ: its misfit falls no faster than the instrument's envelope.
5. **The signal is small.** At e = 0.005, rms(G_loc − G_avg) over the first box
   is 0.056 Å⁻², against 0.47 for the domain toy. Noise moves the readings
   little; the models move them a lot.

## What it means

- **For strain distortions, neither reading measures the twin size on main.**
  The two-phase picture also holds only approximately for coherent twins.
- **ξ from a strained, twinned sample is not comparable** with either a
  domain size or γ_lam's length.
- **The joint fit (Q3, in review) is not yet measured on this toy.** It
  should be, before the strain case is described to users.
- **A laminate γ form in the two-phase fit** would match this toy's crossover,
  but it would not fix the across-wall pairs. That is a physics choice for the
  user, not proposed here.
- **No volume variant.** Variant (ii), layers alternating in c, was not built:
  it waits for the user's choice on Q4's test model.

## After the termination fix (THY-130, 2026-12-13)

The readings above were made before THY-130 was fixed. An independent review
of this benchmark found that MATERIA's Qmax termination left out part of the
exact band limit: the image term K(r + r′) was subtracted only below 1.5 Å.
The fix subtracts it on every row. Re-measured on the noise-free ℓ = 10 Å
fixture, the one the test runs:

| Reading (ℓ = 10 Å, noise-free) | Before the fix | After |
| --- | --- | --- |
| Two-phase ξ (Δχ² = 1) | 9.13 Å (8.71–9.57) | 9.14 Å (8.72–9.58) |
| Two-phase a | 1.64 | 1.52 |
| Misfit ξ | 9.85 Å | 11.49 Å |
| Two-phase ξ, true curves | 67.77 Å | 67.77 Å |
| Two-phase ξ, true average + refined local | 54.9 Å | 57.3 Å |
| Average fit's a/b − 1 | 0.0047 | 0.0047 |
| Local a/b − 1 (true 0.0101) | 0.0074 | 0.0085 |

- **The short two-phase reading is not caused by that defect.** It moves by
  0.01 Å, against a crossover 1/e length of 24.9 Å. The impact measurement
  of 2026-12-12, on the same change, gave 8.42 → 8.28 Å at ℓ = 5 and
  9.36 → 9.55 Å at ℓ = 20. Points 1 and 3 above stand as written.
- **What the defect did change** is a (1.64 → 1.52), the misfit's ξ
  (9.85 → 11.49 Å) and the local box, which now finds 0.84 of the true split
  (0.73 before). In point 2, "0.63–0.79 of the true split" is the old
  engine's range.
- **Not re-run here:** the table's ℓ = 5 and 20 Å rows and every noise row.
  They are the old engine's.
- **Still approximate:** the local model is refined on a box evaluated as its
  own window. The model grid stops 1.5 Å past a window and starts 1.5 Å below
  it, and the fix does not change that; on a 5 Å box it leaves an error of
  the same size as before. The fixture files carry their own, smaller
  band-limit error (a 12 Å pad). Both are separate, later steps.

## The test

- `xiBenchmark.test.ts` runs the twin pipeline on the committed noise-free
  ℓ = 10 Å fixture in a child process. It pins the readings: two-phase
  9.13 Å, misfit 11.49 Å, the true-curve exp form 67.8 Å and a = 1.52
  (misfit 9.85 Å and a = 1.64 before THY-130).
- The fixture is three files, about 485 KB, regenerated byte for byte by
  `python scripts/xi-benchmark/make_twin_data.py src/core/workflow/fixtures/xi-benchmark-twin --fixture`.

## Not done

- The joint fit on the twin laminate.
- Variant (ii), with Q4's test model.
- A laminate γ form.

## Checks

`npm run build`, `npm run lint` and `npm test` pass at the change's head.
