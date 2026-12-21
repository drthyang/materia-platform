# A SHELX `.hkl` file with batches 1 and 2 has its batch scale

2026-12-21

## What a user saw

An HKLF 4 file can hold several runs, each with a batch number and a scale of
its own. In a file of batches 1 and 2 the page had no row for the second one's
scale: the reader dropped the number of batch 1, so batch 2 was the only one
there, and was taken for the reference. Two runs on different scales were fitted
with one, and nothing said so.

An invented crystal, noise of 2 %; batch 2 is 1.4 times batch 1 and has the low
angles alone, as a fast second run does:

| | Overall scale (30) | Batch 2 (1.4) | B(Mn) (0.5) | B(O) (0.8) | GooF |
| --- | --- | --- | --- | --- | --- |
| before | 35.1(4) | no row | 1.15(7) | 1.42(6) | 4.84 |
| now, the row held at 1, as it loads | 35.1(4) | 1 | 1.15(7) | 1.42(6) | 4.84 |
| now, the row freed | 30.00(8) | 1.402(4) | 0.494(16) | 0.794(13) | 0.96 |

**The row loads held, as every batch's does: free it to refine it.** Loading the
file again gives the row; nothing else changes until then.

## SHELXL's rule

Its help on HKLF and BASF (the SHELXL-93 text, as distributed with WinGX:
https://www.chem.gla.ac.uk/~louis/software/wingx/hlp/sxl224.htm and sxl228.htm):
"If BN is greater than one, Fc^2 is multiplied by the (BN-1)'th coefficient
specified by means of BASF instructions. If BN is zero or absent, it is reset to
one." Batch 1 has the overall scale alone.

| Batches in the file | Rows |
| --- | --- |
| 1 and 2 | batch 2, against 1. **There was none** |
| 1, 2 and 3 | 2 and 3, against 1. There was 3 alone, against 1 and 2 together |
| 2 and 3, no 1 | batch 3, against 2, as before. SHELXL calls this an error, because its matrix is singular; one row fewer is the same model without that |
| blank or 0, mixed with 1 | they are batch 1 |
| one batch, whatever its number | none, as before |
| a negative number | refused, as before, now with both meanings: a twin component in HKLF 5, or in HKLF 4 a reflection set aside for R_free |

## From the file to the row

- **`.hkl`** (HKLF 4, fixed columns or free), the `.hkl` inside a SHELXL CIF, and
  the MCP reader: one parser, now with every reflection's number.
- **TOPAZ `.hkl`**: always had every run's number. `.fcf`: has no batches.
- **FullProf `.int`**: its `cod` column is read and not used, as before. Its
  meaning is not documented where it could be checked.
- **Omitting** "h k l 1" now finds a measurement of batch 1; it found none.
- **The Agent**'s list of batches and its K per batch include batch 1. It said
  "one scale for all" also when a batch had its own; see below.
- **Exports**: the GSAS-II and FullProf bundles write the reflections without a
  batch, and their README names the batch scale as not carried. It is now named
  for these files too. The page's own `.int` export and the MCP writer said
  nothing; they say it now.
- **The supercell panel** (#269) takes the scale of batch 2 from such a file.

## Review round 1

- **An HKLF 5 satellite file** was read as batches where the structure's `.ins`
  says HKLF 5. It is refused, as the main file is.
- **`   0   0   0` alone** did not end the data: the reader skipped it and read on.
  SHELXL's help: "The data are terminated by a record with h, k and l all zero".
- **A refused data file says why on the page.** The reason, HKLF 5's included, was
  written to the browser's console only. This holds for every data file, powder
  and PDF too; the next one loaded clears it.
- **Merging a file with batches** says what is lost, on the Agent's card, in its
  result and in the notice bar. What merging does is not changed: see below.
- **The Agent's text** follows the batch scales: "one scale for all" while every one
  is held at 1, else each scale with refined, free, held or tied.

The SHELXL user guide describes flagging reflections for R_free (XPREP sets the
flags, a second L.S. or CGLS parameter of −1 uses them). That the flag is a
negative batch number comes from the review; no source to cite was found, so the
message says "can".

**Round 2.** A refused file now leaves the page as it was. A powder file with too few
points, dropped on single-crystal or PDF data, threw those data away first; the
readers of the other formats refused in time, but every refused file ended the
demo. The page changes once nothing can refuse the file any more. A magnetic file
that loads clears an earlier refusal, which stayed.

Two files loaded at once are still put on the page in the order they finish
reading, not the order they were chosen in.

## Not decided here

1. **Merging the equivalents** (off by default) averages the batches before their
   scale is known, and the rows go. On the crystal above: B(Mn) 0.557(23) for
   0.5, with GooF 0.89, which looks good. Recommendation: merge equivalents
   within a batch only, so that the rows stay. SHELXL merges before refinement by
   default (MERG 2); its help does not say what it does with batches.
2. **A project saved from such a file** opens as it was saved: no row, and no
   value changed. Loading the `.hkl` again gives the row. Recommendation: count a
   reflection without a number as batch 1 where others have one, which would show
   the row, held at 1, in those projects too.
3. **BASF values in a SHELX `.ins` without TWIN** are batch scales. They are not
   taken as starting values, as before.

A free-format row whose sixth number is not whole (`1 0 0 100.0 2.0 0.031`) has
that number taken for its batch, as before.

HKLF 5 data with no overlaps, so with no negative number, cannot be told from
batches by the file. It is refused when the structure's `.ins` says HKLF 5.

## Evidence

- `src/app/hklBatches.test.ts` (19 tests): file text to
  row for each line of the table; Fc² with batch scales against a sum written in
  the test; the scale recovered from noisy files, rms pull within 0.75 to 1.3
  over 30 seeds.
- `src/app/ui/reflectionFiles.dom.test.ts` (9 tests): the whole app, its load
  buttons used with an HKLF 5 satellite file, a negative number, and an export.
- Files without batches are read as before: the repository's 7 reflection and
  CIF files, and 1,500 generated ones in every spelling of "no batch", 218 of
  them all in batch 4.
- In the app: a file of two runs shows "batch 2 scale", held at 1; freed,
  Refine gives 1.4.

## Checks

`npm run lint` and `npm run build` are clean. `npm test`, with #270 merged
in: 523 files passed, 42 skipped; 5088 tests passed, 404 skipped; 0 failed.
