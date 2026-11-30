# The Gaussian microstrain on time of flight uses difC, as GSAS-II

The owner's decision of 2026-11-30: "we should use difC, and the peak profile
should follow GSAS-II". It was first taken on 2026-11-28 and kept in
`docs/EQUATIONS.md` under Deferred. This is that change, and nothing else.

## What changed, and why

A sample's microstrain is a spread of d. To add it to a time-of-flight peak it
has to be turned into microseconds.

- **Before.** The two Gaussian strain terms used the full derivative of the
  calibration, |dT/dd| = |difC + 2·difA·d − difB/d²|
  (`core/diffraction/anisoStrain.ts`: `isotropicStrainSigmaTof`,
  `stephensStrainSigmaTof`). The Lorentzian strain and the size already used
  difC alone (`core/workflow/powder.ts` `tofWidthsAt`).
- **GSAS-II.** `GetSampleSigGam` (`GSASIIstrMath.py`, the TOF branch, v5.11.0)
  uses difC for every sample term:

  ```python
  Sgam = 1.e-4*parmDict[hfx+'difC']*refl[4+im]**2/parmDict[phfx+'Size;i']
  Mgam = 1.e-6*parmDict[hfx+'difC']*refl[4+im]*parmDict[phfx+'Mustrain;i']
  gam = Sgam*parmDict[phfx+'Size;mx']+Mgam*parmDict[phfx+'Mustrain;mx']
  sig = (Sgam*(1.-parmDict[phfx+'Size;mx']))**2+(Mgam*(1.-parmDict[phfx+'Mustrain;mx']))**2
  sig /= ateln2
  ```

  The Gaussian share of the Mustrain has the variance
  (10⁻⁶·difC·d·M·(1 − mx))²/(8 ln 2). No difA, no difB.
- **Now.** Both functions return |difC| times the width in d (the absolute
  value, as before: a width is not negative). Their `cal`
  argument is `{ difC }`; the calibration's difA and difB are not taken.

| Term | Before | Now |
| --- | --- | --- |
| Isotropic Gaussian strain (row `tofSampleGauss` beside an instrument file; row `mustrainIso` of the page's own TOF profile) | σ_T = \|difC + 2·difA·d − difB/d²\|·ε·d | σ_T = \|difC\|·ε·d |
| Anisotropic (Stephens) strain | σ_T = \|difC + 2·difA·d − difB/d²\|·½·d³·√σ²(M) | σ_T = \|difC\|·½·d³·√σ²(M) |

Only the factor from d to µs changes. The Stephens term is still MATERIA's
Gaussian term with S_HKL in Å⁻⁴; GSAS-II's own generalized term is a FWHM,
Lorentzian by default, in another unit. That difference is not touched here.

Comments and documents that stated the old factor now state the new one:
`core/refinement/types.ts`, `core/workflow/apply.ts`,
`core/workflow/structureRefinement.ts`, `core/export/gsas2.ts`,
`core/export/bundle.ts`, `docs/EQUATIONS.md` (§9, §10, §16, Deferred,
References not re-checked), `docs/MICROSTRUCTURE.md` (§3, §5.1, §5.3).

Two consequences that are now exact, and were approximate when difA or difB
was not 0:

- The Gaussian strain's variance is (difC·ε)²·d², the same function of d as the
  instrument's σ₁²·d². The page already never has the two free together.
- The GSAS-II export of the Lorentzian and Gaussian strain rows as one Mustrain
  with a mixing coefficient (`gsas2SampleTerms`), and the fold of `mustrainIso`
  into Sig-1, reproduce the fit's widths for any calibration.

## Evidence

**GSAS-II's own reflection table** (`core/workflow/tofKnownTruth.test.ts`;
silicon on a synthetic three-bank `.instprm`, patterns calculated by GSAS-II).
The case with a Gaussian share (bank 3, difA = 16, Mustrain 2600 with mixing
0.6, size 0.25 µm):

| | Before | Now |
| --- | --- | --- |
| Worst relative difference of position, α, β, σ², γ over the reflections | 4.2 × 10⁻⁴ (σ²) | below 10⁻⁹ |
| Noise-free pattern refitted: wR, largest difference over the top | 0.0110 %, 0.0104 % | 0.0108 %, 0.0045 % |

The test's tolerance for that case was 2 × 10⁻³, with a comment naming this
difference. It is now 10⁻⁹, as for the pure Lorentzian case. On the code
before the change it fails with `expected 0.00042330786967703947 to be less
than 1e-9`.

**Two new tests** (`core/diffraction/anisoStrain.test.ts`). The second: the
width is the same for difC and −difC and is 0 at difC = 0. The first: with
NOMAD's bank 4
and bank 2 calibrations and one with a difB, both functions give the same
number with and without difA and difB, the isotropic one equals |difC|·ε·d,
its square equals GSAS-II's expression for an all-Gaussian Mustrain to 12
digits, and it is not the full derivative. On the code before the change it
fails with `expected 2.8960295503796316 to be 2.901937107122591`.

**Size of the change**, NOMAD 2023A file, at the long-d end of each bank's
stored window (difB = 0 in every bank):

| Bank | difC | difA | longest d (Å) | dT/dd against difC, (2·difA·d)/difC | the term's variance, now against before |
| --- | --- | --- | --- | --- | --- |
| 1 | 1439.6 | −1.006 | 11.49 | −1.6 % | +3.3 % |
| 2 | 2851.1 | 3.633 | 6.12 | +1.6 % | −3.1 % |
| 3 | 5612.4 | 1.684 | 3.29 | +0.2 % | −0.4 % |
| 4 | 9068.6 | −23.076 | 1.77 | −0.9 % | +1.8 % |
| 5 | 9912.1 | −5.111 | 1.54 | −0.2 % | +0.3 % |

Where dT/dd was below difC (banks 1, 4, 5) the term is now wider, and a
refined strain comes out smaller: on bank 4 it falls from 685 to 681 (below).

**Fits where the term acts** (published NOMAD GaTa₄Se₈ 300 K, the bundled
file; measured with the same two-line change before this branch was made):

| Fit | Before | Now |
| --- | --- | --- |
| Bank 4, 3000–17067.65 µs, a Gaussian strain refined in place of the Lorentzian one (with scale, background, a, size) | wR 2.4603 %, strain 684.9(63.8) | wR 2.4605 %, strain 681.1(63.6) |
| Banks 1, 2, 3, 5 at their stored windows, a Gaussian strain of 500 held (scale, background, a free): wR | 2.0750, 1.6655, 2.8132, 3.7259 % | 2.0750, 1.6654, 2.8132, 3.7270 % |

**Where nothing may move, nothing moves.** Two dumps of everything the page
and the Agent compute, each taken on main `f613bcf` and on this branch
(tooling of #219, temporary, in
`~/.local/share/materia-review/2026-11-30/tof-difc/`):

| Dump | main f613bcf | this branch |
| --- | --- | --- |
| Powder identity (27 pages, the NOMAD example through the page's fit, a PDF control; every number as its 64-bit pattern) | `bbf3abdc…e8d723` | `bbf3abdc…e8d723`, identical byte for byte |
| Eval (every scripted eval run, clock times removed; 172 passed, 4 skipped on both) | `78630530…032671` | `78630530…032671`, identical byte for byte |

That is the expected result, not a test of the change: no page in either dump
has a Gaussian time-of-flight strain on a calibration with difA or difB. The
NOMAD example's Gaussian strain is 0, and the POWGEN example's calibration is
difC alone (its Mustrain is 617 × 10⁻⁶). The change itself is tested by the
two tests above.

## What changes for users

- A fit with a Gaussian strain on a time-of-flight bank whose calibration has
  a difA or difB: the strain's width changes by the sizes in the table above,
  and a refined strain moves to compensate (bank 4: 685 → 681).
- The two bundled time-of-flight examples: nothing, to the last bit.
- No text the Agent or an MCP client reads changes. No row is renamed and no
  unit changes: the Gaussian strain row is still 10⁶ × the standard deviation
  of Δd/d.
- A saved project opens without a migration, with the values it was saved
  with. One with a Gaussian strain on a calibration with a difA or difB draws
  its calculated pattern within the sizes above, so its wR on opening differs
  slightly from the wR stored with its last refinement until it is refined
  again. Every other project opens exactly as before.

## What it means for the validation

Arm A's pinned results do not move (the eval dump is identical). Arms B and C
measure the same thing as before.

## Not done

- `core/workflow/powder.ts` is not edited (the powder-pattern module work,
  #219, is changing it). Two of its comments still write the Gaussian strain
  as |dT/dd|·ε·d: above `tofWidthsAt` and in `buildTofPeaks`. They are listed
  in `docs/EQUATIONS.md`, Deferred.
- The Gaussian strain row in GSAS-II's own unit (a FWHM: 2.3548 × the row),
  the Stephens term in GSAS-II's definition, and GSAS-II's absence of bounds
  on the sample rows: separate decisions, not taken here.

## Checks

At the branch's head: `npm run build` passes, `npm run lint` is clean, and
`npm test` gives 454 files passed and 42 skipped, 4106 tests passed and 401
skipped (main `f613bcf`: 4104 passed; the two more are the new tests). The 42
skipped files need local data that is not in the repository; they were not
run here, on main or on the branch.
