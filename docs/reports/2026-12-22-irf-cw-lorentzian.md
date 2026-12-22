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
- A Z other than 0 is read onto the bank's extras (`lorentzZ`, centidegrees), and the page's
  existing line says "Not used: Lorentzian Z." (the page has no constant Lorentzian term). A Z
  of 0 is not recorded.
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

## What changes for users (T2)

A fresh load of a constant-wavelength `.irf` starts from the file's Lorentzian X and Y (often 0:
a Gaussian line), where it started from X = 1, Y = 0, and a non-zero Z is named as not used.
The repository holds no constant-wavelength `.irf` (its `.irf` files are time of flight:
`examples/mcp/powgen_600k.irf` and `scripts/tof-profile/fixtures/`), so no bundled example or
eval moves; every user's CW `.irf` load does. Projects keep their saved values.
