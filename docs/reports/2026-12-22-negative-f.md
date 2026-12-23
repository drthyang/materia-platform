# A negative F is a negative intensity

2026-12-22 · single-crystal files that list F · the owner's decision T2 of 2026-12-22

## What was wrong

A weak reflection can be measured below its background: its intensity is negative, and a
least-squares fit needs it so. A reduction that lists F has no root of it and writes −√|I|.
MATERIA squared every F of such a list, so −3 with σ 1 was read as +9: a positive intensity
where the crystal gave none. This replaces that rule of the report of 2026-12-21
([FullProf `.int` files](./2026-12-21-fullprof-int-f-and-k.md)).

## What it does now

Both readers of F, FullProf's `.int` with `Itypdata` 1 and a CIF loop of `_refln_F_meas`,
have one rule (`core/diffraction/squaredF.ts`):

| In the file | Before | Now |
| --- | --- | --- |
| F = 10, σ 0.5 | 100, σ 10 | the same |
| F = −3, σ 1 | 9, σ 6 | −9, σ 6 |
| F = −0.2, σ 0.5 | 0.04, σ 0.5 | −0.04, σ 0.5 |
| F = −10, σ 0.5 (−10σ(F²)) | 100, σ 10 | the file is refused |
| F = −3, no σ | 9 | the file is refused |

**Phase signs.** In a centrosymmetric crystal the phase of F is 0 or π, and a list of
calculated F, or of measured |F| with calculated phases, prints it as a sign. Half of the F
are negative then, the strong ones among them. A measured intensity is not below −5σ, so one
F below that (F < −10σ(F)) shows what the signs are. The message names the reflection and
says what to load.

**The share of negative F** (the owner's decision D-37). Where every σ(F) is 10 % of |F| or
more, no F is below −5σ(F²), and 155 phase signs in 300 F were read as −F². So a list with more
than 40 % of its F negative is refused, with the share and the reason; above 30 % it is read, and
the page, the report, the Agent and MCP say to check it. A list of only a few F meets the limit
easily, one negative in two is 50 %, and so does a list of reflections that are all absent, where
noise alone makes half negative: load the F² there.

**A negative F without a σ** is refused too: nothing shows whether it is weak. This goes a
step beyond the decision, which speaks of σ(F²) alone; a list of calculated F has no σ.

**σ(F²) of a weak F** is 2σ(F)² below |F| = σ(F), as before. That is MATERIA's rule; the
reduction may have formed its σ(F) by another. The page, the report, the Agent and MCP now
say that it "is rebuilt from σ(F) and may be off".

**Saved projects** hold the intensities, not the file. One saved before has its negative F as
positive intensities; its report says so and asks for the file again. New ones carry a mark
(`squaredFrom.signed`).

## Found in review (round 1)

- **A CIF loop was read by lines.** `parseFcf` stopped at a comment or an empty line and took one
  row from a line, for F and F² alike, and said nothing. Of `1 0 0 10 1`, `# comment`,
  `2 0 0 -30 1` it loaded the first reflection, and the second's phase sign was never seen. It
  reads the values now, as CIF has them. A loop whose values fill no whole rows is refused: cut
  into rows they would shift.
- **`_refln_F_meas_su`**, the dictionary's newer name of σ(F), was read as no σ. It and
  `_refln_F_squared_meas_su` are read, and the spelling with a full stop (`_refln.F_meas`).
- **The SHELX `.hkl` of a GSAS-II bundle.** The format gives an intensity eight characters.
  −22500.03 has nine, so "-22500.03 4500.30" was read back as −22500 and 34500.3. The power of ten
  that fits large data to the format counts the minus sign now: −9999.99 is the lowest value
  written, 99999.99 the highest. An index of more than four characters stops the file.
- **F = −10.000001σ(F)** was refused as "5σ(F²) below zero", which is the limit itself. It says
  "more than 5σ(F²)".

## Found in review (round 2)

- **A reflection loop was still read by lines in one case**: where every line had the same number
  of values, more than the loop has tags, each line was a row and its extra values were dropped.
  Six reflections of five values, wrapped six to a line, came in as five wrong ones, without a
  word. That reading is for MAGNDATA's operation loops, and stays there. A reflection loop is one
  stream of values, cut by the number of its tags; it is refused only when the count does not divide.
  The price: a file that lacks one column everywhere, and whose count happens to divide, is cut
  into wrong rows. Such a file is refused where an index comes out that is not a whole number
  (round 3, the owner's decision D-91): four values a row under five tags, F = 10.5, 11.5, …
  gives (0, 0, 11.5). Within 0.001 of a whole number counts as whole, as on the page (0.9999 of a
  rounded cell transformation). A CIF loop of satellites at fractional indices is refused with it,
  and the message says how they load: as a plain h k l list or a FullProf `.int` (round 4, D-113).
  **Known limit:** where the shift happens to land on whole numbers (F = 10,
  11, 9, 8, 7 in the same file) wrong reflections still load, since one stream of values cannot
  tell that file from a wrapped one.
- **A σ of an HKLF 4 file that two decimals make 0.00** stops the file: 10⁹ with σ = 1 is
  written after a factor of 10⁻⁵, and the σ was then 0.00.

## Evidence

`app/negativeF.test.ts`, 36 tests. Each item of the review has one that failed before its fix.

- **Known answer.** An invented P−1 crystal (Fe, 2 O, C), 1657 reflections with Gaussian
  noise, written once as F² and once as F with the σ(F) that the rule turns back into the
  same σ(F²). The two files are read as the same data and give the same scale, B and wR2 to
  five decimals.
- **A list of phase signs** (half of the F negative) is refused by all readers.
- **A list without a negative F** gives the numbers of the old rule to the last bit.

What the old reading did to the fit, the mean of 20 noise seeds (B is 0.80 Å² in truth, one B
and the scale refined; run once, not in the suite):

| Negative F | B before → now (Å²) | esd of B | Scale | wR2 |
| --- | --- | --- | --- | --- |
| 16 % | 0.796 → 0.801 | 0.016 | −0.02 % | +1.2 points |
| 20 % | 0.790 → 0.802 | 0.025 | −0.05 % | +2.1 points |
| 22 % | 0.780 → 0.802 | 0.033 | −0.12 % | +3.0 points |

wR2 rises because it was too good: it is that of the F² file now. The team's research note
expected, for 20 % negative, B +0.02–0.04 Å² (about 1 esd), the scale +0.3–0.5 % and wR2
+1.6–2.4 points. wR2 agrees. B moves the same way by about half an esd, and the scale does not
move as expected. The size depends on the crystal and on where the weak reflections lie; the
note's own data were not at hand to compare.

## What changes for users

**Load the file again** if it lists F and some are negative, then refine. A file without a
negative F is read as before.

## Not checked

- A real file of F with negative values.
- How a given reduction program writes a negative intensity as F: a program that writes 0 or
  |F| for it has lost it already.
