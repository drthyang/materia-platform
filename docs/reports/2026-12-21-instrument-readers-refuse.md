# Instrument files: a value that cannot be read is refused and named, in every reader

THY-133. The time-of-flight `.prm` reader refuses a value that is not a plain,
finite number (PR #254). The other readers did not: they cut it short, took it
as infinity, or dropped it and moved the values after it up. The owner's
decision in PR #254, that a Fortran D exponent (`1D+0`) is refused, now holds in
every reader, with the same code (`prmTokenFault`, `prmValue` in
`src/core/diffraction/gsasPrm.ts`).

## What changed, and why

| Example | Before | Now |
| --- | --- | --- |
| `.instprm` `difC:2D+4` | difC = 2 | refused: `difC "2D+4" has a Fortran D exponent, which is not read (write 2E+4)` |
| `.instprm` `sig-1:1e309` | σ₁² = ∞ | the calibration alone: `sig-1 "1e309" is not a finite number` |
| `.instprm` `difC:0`, `difC:-5000`; `.irf` `D2TOF -20000 1 5` | read | refused: `… is not above 0` |
| `.instprm` `Zero:abc` | no zero, nothing said | refused: `Zero "abc" is not a number` |
| `.instprm` `Lam:1.54D0` | λ = 1.54 | refused |
| `.irf` `D2TOF 20000 1D+0 5` | difA = 5 | refused: `D2TOF Dtt2 "1D+0" …` |
| `.irf` `SIGMA 9.5 x 4.75` | σ dropped, the profile made of the other lines | the calibration alone: `SIGMA Sig-1 "x" is not a number` |
| `.irf` `WAVE 1D0 1.6 0.5` | λ = 1.6 | refused |
| `.irf` row `4D-3 -0.002 0.003 …` | no U, V, W, nothing said | the calibration alone: `U "4D-3" …` |
| constant-wavelength `.prm` ICONS `1.5D0 1.6 2.0` | λ = 1.6, no zero | refused: `ICONS wavelength "1.5D0" …` |
| constant-wavelength `.prm` PRCF11 `2D0 -3.0 5.0 0.1` | U, V, W from −3, 5, 0.1 | the calibration alone: `PRCF11 GU "2D0" …` |

**What a value that cannot be read costs** is what it costs in PR #254:

- **The calibration** (difC, difA, difB, Zero): the bank is not read. The
  file's other banks are, and data on that bank hold Refine. A file with no
  readable bank is refused.
- **A profile term**: no profile is assembled from the others. The bank is its
  calibration alone, on the page's own profile.
- **Any other value taken** (`2-theta`, `fltPath`, TWOTH, …): left out and named.

PR #254 gives no answer for two kinds, decided here and open to the owner: the
wavelengths, their ratio and the polarization of a constant-wavelength file
count as calibration, since the calculation uses them; a wavelength of 0 or
less is refused as difC is.

**`leadingNumber` is gone.** It read the number a value starts with, for
hand-written files with other text after it. No file needs it: GSAS-II writes
each value as `key:value`, and reads one with Python's `float(val)` on the whole
text, which leaves `5000 us` as text. So `difC:5000 us` is refused now, and was
5000. On a FullProf line, what follows a `!` or `#` is a comment.

Beside the readers:

- The Instrument card, `get_state` and the report say what was not read, for
  every format. They did for a `.prm` only.
- A refused instrument file is said in the app's notice bar. The reason went to
  the browser's console only, so the click seemed to do nothing.
- The note on data whose own bank was not read said the file "has one bank".
- The GSAS-II bundle does not copy an `.instprm` that was not read whole: it
  writes the instrument the fit used, the original beside it. The `.pcr` took 9
  from `2-theta:9D+1`.

## Evidence

- `src/parsers/instrumentMalformed.test.ts` (33 tests, values worked out from
  the files' text): 30 fail before the change; the three others are of
  well-formed files. One replaces each number of four files by eight unreadable
  texts: every result is refused, or names the text and holds no number the
  whole file does not give.
- `src/agent/instrumentMalformedAgent.test.ts`: the page, `get_state`, the
  report, the bundles, and a project reopened.
- **Well-formed files read bit for bit as before.** Compared in full, key order
  included, with the reader before the change: every instrument file of the
  repository, GSAS-II's nine default parameter sets and its test files, and
  local files of the three formats (89 files, 2 of them refused by both); and
  4500 generated files in every number style the readers take.
- In the app: a refused file, a constant-wavelength file with an unreadable W,
  and a two-bank file with one bank unread.

## What changes for users

Only files with a value that is not a plain number, or difC or a wavelength of 0
or less, or a profile line that stops short. Hand-written ones among them
loaded before: a unit after a number; an X-ray `.prm` whose ICONS record is not
in GSAS's columns, which lost its Kα₂ and polarization without a word.

`parse_instrument`'s description says that the rule and `notRead` are of every
format.

## What it means for the validation

No golden, snapshot of numbers or pinned value moved, and no existing test
expectation changed.

## Not done

- **Projects saved before.** PR #254 holds a reopened project whose
  time-of-flight `.prm` is refused today; one with an `.instprm`, an `.irf` or a
  constant-wavelength `.prm` is not checked. It reopens with the values it was
  saved with, a misread difC of 2 among them, and Refine runs. Where the file
  has other readable banks the card names the unread one; else nothing is said.
  The owner's choice; the tests record today's behaviour.
- The classic time-of-flight `.prm` reader still takes a difC of 0 or less.
- A bank with neither difC nor a wavelength is passed over, as before.
- X, Y, Z of a constant-wavelength `.irf` are not used, as before, and the card
  does not say so.

## Checks

`npm run lint` and `npm run build` are clean. `npm test`: 514 files passed, 42 skipped; 4937 tests passed, 404 skipped; 0 failed.
