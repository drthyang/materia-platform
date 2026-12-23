# A constant-wavelength `.irf`'s Lorentzian is read (task 045)

The owner's decision of 2026-12-22 (#214's question 15), and what #194's can lines need for an
`.irf` (task 022 C, review of the owner's new modelling, item 3).

## What changed

A constant-wavelength FullProf `.irf` gives its profile on one line, `U V W X Y Z`, with no
keyword. The reader took U, V and W; X, Y and Z were skipped, so a page loaded with such a file
started from a Lorentzian X = 1 of its own (`app/powderSpec.ts`: "Only fall back to X=1 when the
file gives no Lorentzian at all").

Now (`parsers/instrument.ts` `parseFullProfIrf`, `irfXyz`):

- FullProf's X, the strain term (H_L = X·tanθ + Y/cosθ, degrees), is the page's y (GSAS-II's
  Y, Γ_L = X/cosθ + Y·tanθ, centidegrees); FullProf's Y, the size term, is the page's x. Each
  × 100, degrees to centidegrees.
- A Z other than 0 is read onto the bank's extras (`lorentzZ`, centidegrees) and named as not
  used, in the file's own letter, value and unit: the card's line "Not used: FullProf's Z =
  0.02°." (the report's instrument row too) and, on the card's detail, in MCP and the Copilot, "FullProf's Z = 0.02°, a
  constant Lorentzian width, is read and not used: the page's Lorentzian has no constant term."
  A Z of 0 is not recorded.
- The six values are one profile: one that cannot be read costs all six, as one of U, V, W did.
- A row of three values gives no Lorentzian, as before.

## Evidence

- `parsers/irfLorentzian.test.ts`: the reading (x = 3.4, y = 1.2, lorentzZ 0.5 from
  `0.012 0.034 0.005`; the note); the page's Lorentzian width against FullProf's own,
  X·tanθ + Y/cosθ, at 20°, 60°, 100° and 140° to 10⁻¹²; a fresh load's starting X and Y the
  file's (3.4 and 1.2, where it was 1 and 0). Two of its three fail on `main` 3a29bc76.
- `parsers/instrumentMalformed.test.ts`: the CW `.irf` of the field-by-field test now gives
  distinct X, Y, Z, each replaced by nine unreadable texts (it costs the whole profile, as U
  does); its files whose row ends `0 0 0` now read x = 0, y = 0.
- Every test that reads an `.irf`: 12 files, 221 passed.

## Review round 1 (2026-12-22)

Codex and Claude: no blocker. Reproduced first: the round's tests in `parsers/irfLorentzian.test.ts`
fail at `6306634f` (see the pull request).

| Item | Case | Before (6306634f) | Now |
| --- | --- | --- | --- |
| 1 | A profile row ending in a comment, "0.25 -0.30 0.20 0.012 0.034 0 ! U V W X Y Z" (FullProf's manual writes it so) | "Profile not read" | the comment is not read, as FullProf ignores it; the row is read |
| 2 | A row of four values, "0.21 -0.43 0.37 0.081" | y = 8.1 and no x: the page mixed its placeholder X = 1 with the file's strain term | no Lorentzian, as a row of three (the coordinator's decision) |
| 3 | The words | "Z = 2 is read and left out", no unit; "the Lorentzian X and Y of the file" for a file whose letters swap | in the file's own letter, value and unit: "Not used: FullProf's Z = 0.02°." and "FullProf's Z = 0.02°, a constant Lorentzian width, is read and not used: the page's Lorentzian has no constant term." (an `.instprm`'s: "Z = 2 (centidegrees)"); where X and Y are shown, "GSAS-II's convention: FullProf's Y as X, its X as Y, × 100"; a project saved before this change shows no X, Y it never read |
| 4 | Z left out, everywhere | the Instrument card alone said so | the report's instrument row carries the card's short line, "Not used: FullProf's Z = 0.02°."; MCP's `parse_instrument` (`notUsed`) and the Copilot's `get_state` (`instrumentNotes.notUsed`) the full sentence, "FullProf's Z = 0.02°, a constant Lorentzian width, is read and not used: the page's Lorentzian has no constant term." |
| 5 | Res | — | the Instrument card's line for a CW `.irf`: "Read as FullProf's Res = 1: the file's widths are the instrument's." (its detail's words are fix round 2's, below) |
| 6 | What moves | — | below |

## Fix round 2 (2026-12-22)

Codex: blocker; Claude: none. Reproduced first: the round's tests (`parsers/irfLorentzian.test.ts`,
"pull request 295, fix round 2"; `parsers/instrumentMalformed.test.ts`, the title and the second
row) fail at `7eb5f91e`, seven of them, and pass here.

| Item | Case | Before (7eb5f91e) | Now |
| --- | --- | --- | --- |
| 1 | A title of numbers: "2026 12 22 10 30 00 # calibration run", "1 2 3 4 5 6 ! title of numbers", "2024 05 17 # date title" | stripped of its comment, read as the row (U = 20260000), or the profile lost | the first line is always the title, never a row: the real row is read; a title alone gives no profile and no word |
| 2 | The Gaussian convention | "U, V, W as FWHM² … in GSAS-II's convention" | "The page holds U, V and W as the Gaussian FWHM² in centidegrees²: FullProf's are FWHM² in degrees², so × 10⁴ (GSAS-II's U, V and W are of the variance σ², 8 ln 2 times smaller)." and, where the page holds them, "It holds the Lorentzian X and Y in centidegrees as GSAS-II has them: FullProf's Y (size, × 1/cosθ) as X and its X (strain, × tanθ) as Y, × 100." |
| 3 | A project saved before this PR (no X, Y on its instrument), a row of four values | "Read as FullProf's Res = 1: the file's widths are the instrument's." and the X and Y words | "Read as FullProf's Res = 1: the file's U, V and W are the instrument's.", the Gaussian sentence alone, no X or Y in the report's row |
| 4 | Figures | the microstructure rows' "the instrument's X = 3.4000000000000004"; Z to 6 figures | X, Y and Z to 10 figures everywhere (`figures`, bankChoice.ts): "the instrument's X = 3.4, Y = 1.2 subtracted" |
| 5 | A FullProf Y below 0 or above 1° (X outside 0–100 centidegrees), an X below −0.5° or above 1° | X seeded at −1, outside its row's bounds | it starts at the nearest bound and the card says so: "FullProf's Y = −0.01° is outside the page's range; X starts at 0." (MCP's and the Copilot's `notUsed` carry the same line); the bounds are one constant, `LORENTZIAN_X_RANGE` / `LORENTZIAN_Y_RANGE` |
| 6 | The manual's two-row X-ray file | the λ₂ row dropped without a word | "The second wavelength's profile row is not used." on the card, MCP and the Copilot (refusing or using it stays task 047) |
| 7 | These words | the report's "Not used: Lorentzian Z." | as the code says them, above |

## After round 2 (2026-12-22)

Claude's re-check of `bdf3c5e3`: a "!" comment line above a numeric title still made the title
the row ("! U V W from a made-up standard" over "2026 12 22 10 30 00 # calibration run" gave
U = 20260000 and called the real row the second wavelength's). The coordinator's rule, now the
reader's: "!" lines before the title are comments; the title is the first line that is not one;
no line above the first JOBT or WAVE is read as a row. The second wavelength's line is said only
for a real second wavelength (given, not 0, not the first: "WAVE 2.4 2.4 0.0" is one). The Z
line, the clamp lines and the report's X and Y write "−" for "-" ("Y −50"); U, V and W keep the
three decimals every instrument file's row has. The round's four tests fail at `bdf3c5e3`.

## Re-check of the small round (2026-12-22)

Claude: no blocker. The coordinator's two words: a line of numbers alone above JOBT/WAVE, which
the reader takes for the title (or header under it) and `main` read as the row, is now said on
the card, in the report's instrument row and in MCP's `notRead`: "Not read: a line of numbers
above JOBT/WAVE (line N) is taken for the title."; and the second wavelength's line only where the
page models Kα₂ (a second wavelength with a ratio above 0). `main` 528e085f merged.

## Codex on the final head (2026-12-22)

The report keeps the title notice ("Not read: a line of numbers above JOBT/WAVE (line N) is taken
for the title.") on every path: beside a profile that could not be read, and alone where the page
holds no profile from the file. The second wavelength's line follows the page's own Kα₂ test,
`kAlpha2Of` (X-ray, λ₂ above 0 and apart from λ₁, a ratio above 0): "WAVE 1.5 -1.6 0.4" and
"WAVE 1.5 1.5000001 0.4" say nothing. The Z line is quoted as each place carries it (row 4 above).

## What changes for users (T2)

A fresh load of a constant-wavelength `.irf` starts from the file's Lorentzian X and Y (often 0:
a Gaussian line), where it started from X = 1, Y = 0, and a non-zero Z is named as not used.
The crystallite size and microstrain readouts subtract the file's X and Y as the instrument's,
where they subtracted the page's placeholder X = 1, Y = 0: at λ 2.4 Å, a refined X of 5 over a
file whose size term is 0 reads a size of 248 nm, where it read 309 nm (Scherrer K 0.9).
The repository holds no constant-wavelength `.irf` (its `.irf` files are time of flight:
`examples/mcp/powgen_600k.irf` and `scripts/tof-profile/fixtures/`), so no bundled example or
eval moves; every user's CW `.irf` load does. Projects keep their saved values.
