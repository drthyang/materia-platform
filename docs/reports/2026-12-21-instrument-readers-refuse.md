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
| `.irf` row `4D-3 -0.002 0.003 …` | no U, V, W, nothing said | the calibration alone: `no line gives U, V and W in plain numbers alone (the nearest is "4D-3 …")` |
| constant-wavelength `.prm` ICONS `1.5D0 1.6 2.0` | λ = 1.6, no zero | refused: `ICONS wavelength (columns 1 to 10) "1.5D0" …` |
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

## Review round 1

Two independent reviews of the first version found these; each has a test that
fails on it.

- **A regression**: in a constant-wavelength `.irf`, a remark below the title
  that starts with numbers (`14 07 2025 my instrument`) was read as U, V, W.
  Round 2 replaced the first repair of it.
- A constant-wavelength `.prm`'s ICONS is read at GSAS's columns, each value, as
  GSAS-II reads it (`GSASIIfiles.SetPowderInstParms`). The zero was the third
  word: with a blank field before it, or two fields that touch, another value.
- A file that gives a zero and no U, V, W, or whose profile is not read, has its
  zero row: the pattern was drawn, and the bundles written, at zero 0. This also
  moves a file read whole that has a zero other than 0 and no U, V, W.
- A numbered bank with neither difC nor a wavelength is listed as not read. It
  was passed over, and another bank could be taken for its data.
- A key with nothing after it, or no separator (`sig-1`, `sig-1,30`), is named.
- U, V, W that stop being finite in the page's unit (`U:1e308`) refuse the
  profile.
- The exports: an unreadable value written `key=value`, `key value` or bare, or
  an unreadable `Bank`, does not reach the GSAS-II bundle's `.instprm`.

## Review round 2

Both reviews held that round 1's repair of the `.irf` row misread files that
`main` reads. The rule, in this order: a number that is not in the file at that
place is never used; a file that `main` reads correctly reads the same; only
then is a value refused and named.

- **`.irf`, constant wavelength: which line is U V W.** The line has no keyword,
  so nothing in the file names it. Round 1 looked for the comment above it, and
  FullProf ignores comments. The line is now the one `main` takes: the first of
  three or more numbers alone. It is not taken, and the page says why, when
  another line may be the row as well:
  - above it, a line that cannot be read, mostly numbers and as long as it
    (`OOPS -0.002 0.003 0 0 0`, then `7 8 9 0 0 0`, gave 70000, 80000, 90000);
  - where it has fewer than FullProf's six values, a second line of numbers, a
    line of six words below it, or its place as the title.
- **ICONS out of its columns.** A number that an edge between two fields cuts,
  two numbers in one field, and a number in columns 31 to 40 beside a blank zero
  refuse the file, for neutrons too. `ICONS  1.909000   0.00  -12.50` was read as
  +0.125°; by words it is −0.125°, by columns, as GSAS-II takes them, +0.125°:
  the record does not say which. Two full fields that touch are two numbers.
- **A block of an `.irf` with several banks and no calibration line** is listed
  as not read, and the banks after it keep their numbers.
- **A header line with nothing under it** (`#Bank 1 of a made-up instrument`) no
  longer hides the bank of the same number.
- **The exports take the reader's own values.** The `.instprm` reader is moved to
  `src/core/diffraction/gsasInstprm.ts`, beside the classic GSAS one, and the
  bundle calls it; its own readings of the text are gone. So the `.pcr` has the
  last `2-theta`, however it is written, and of a file with several banks the
  angle of the session's bank, where it was the first bank's. A profile that is
  refused (`U:1e308`) leaves none of the file's terms in the GSAS-II bundle.

## Evidence

- `src/parsers/instrumentMalformed.test.ts`: expected values worked out from the
  files' text by hand, every input of the reviews among them. For five files (a time-of-flight and a
  constant-wavelength `.instprm` and `.irf`, a constant-wavelength `.prm`) each
  field the page takes is listed with where it goes and what it costs; each is
  replaced by nine texts that are no number, and the whole bank is compared, so
  a value that moved to another place fails. The fields of an NPROF 10 thermal
  line and of a second `.irf` bank are tested by example only.
- `src/agent/instrumentMalformedAgent.test.ts`: the page, `get_state`, the
  report, the bundles, and a project reopened.
- **Well-formed files read bit for bit as before.** Compared in full, key order
  included, with the reader before the change: every instrument file of the
  repository, GSAS-II's nine default parameter sets and its test files, and
  local files of the three formats (89 files, 2 of them refused by both); and
  4500 generated files in every number style the readers take, the `.prm` ones in
  GSAS's columns.
- **40,000 generated constant-wavelength `.irf` files without a column comment of
  their own**, with titles, dates, remarks, comments and keyword lines in every
  position, the true row known, against `main`:

  | Files | `main` right | Now |
  | --- | --- | --- |
  | a row of six values, no line of the last two kinds: 27,860 | 27,860 | all the same |
  | a row of three to five values: 4,897 | 4,897 | 3,331 the same, 1,566 refused |
  | with a line of numbers alone (a date): 4,468 | 1,284 | 1,053 the same, 3,415 refused |
  | with another line of six words, most of them numbers: 2,775 | 2,775 | 670 the same, 2,105 refused |

  Every refusal quotes the two lines. No file gives a value that is not its own.
- **40,000 generated ICONS records in GSAS's columns**, blank second wavelengths
  and touching fields among them: all right (`main`: 30,864). The same words set
  apart by blanks only: 10,752 read, all right; 29,248 refused.
- In the app: a refused file, a constant-wavelength file with an unreadable W,
  and a two-bank file with one bank unread.

## What changes for users

Files with a value that is not a plain number, a difC or a wavelength of 0 or
less, a profile line that stops short, or a numbered bank without a calibration;
and a constant-wavelength file with a zero and no U, V, W, whose zero is now
used. Hand-written ones among them loaded before: a unit after a number; a
constant-wavelength `.prm` whose ICONS record is out of GSAS's columns; an
`.irf` with fewer than six profile values, or with a remark as long as they are
and mostly numbers, beside its row.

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
- A constant-wavelength `.irf` with no profile row and one line of three to five
  numbers alone, a date below the title: it is read as U, V, W, as before.
  Nothing in the file tells it from a row of three values.
- A row that is cut short (`0.01 -0.02`) above another wavelength's whole row:
  the whole one is taken, as before. A remark of two numbers looks the same.
- The classic time-of-flight `.prm` reader still takes a difC of 0 or less.
- X, Y, Z of a constant-wavelength `.irf` are not used, as before, and the card
  does not say so.

## Checks

`npm run lint` and `npm run build` are clean. `npm test`: 514 files passed, 42 skipped; 4957 tests passed, 404 skipped; 0 failed.
