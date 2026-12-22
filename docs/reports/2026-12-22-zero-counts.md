# Zero counts in powder fits

2026-12-22 · the owner's option B: zeros kept with the error of one count; weights
from the calculated curve (option C) are a later task

## What a user saw

A value of 0 that came five times or more was taken for a mask, as GSAS's −3 is, and
left out of the fit, wR, GoF and the point count. Nothing said so. In photon counts 0
is a measurement, and leaving it out keeps the high side of the noise only.

| Invented data, no error column | Before | Now |
| --- | --- | --- |
| 0 1 0 0 2 0 1 0 0 1, one constant fitted | 8/7 = 1.143, N = 4 | 8/19 = 0.421, N = 10, χ² = 63/19 |
| 4000 Poisson counts of mean 1: points used, their plain mean | 2534, 1.564 | 4000, 0.991 |
| the constant fitted to them (true 1) | 1.288 | 0.738 |
| the same at mean 2 (true 2) | 1.727 | 1.372 |
| the same at mean 5 (true 5) | 3.847 | 3.745 |
| Mn₃Ga demo at 30 counts on a background of 1 (three seeds): points used | 319–333 of 500 | 500 |
| its scale over the true one | 0.77–0.86 | 0.83–0.94 |
| its background (true 1) | 1.23–1.32 | 0.71–0.73 |

**Not every number moved towards the truth.** The weights come from the observed
counts, and that bias pulls down (docs/LIMITATIONS.md, "Low counts"). Dropping the
zeros pushed up, and at a mean of 2 counts the two errors partly cancelled: 14 % low
before, 31 % low now. Peak scales came closer. Only weights from the calculated curve
remove the rest.

## What changed

`core/refinement/pointSelection.ts` is the one reading of which points count and what
σ each has. Its rules:

1. No errors in the file: σ = √y for y > 0, 1 at y ≤ 0, however many zeros there are.
2. An error above 0 in the file is used as it is.
3. y = 0 with an error of 0 (or none, where the file gives the others one): σ = 1 only
   where the file is raw counts, the median of σ²/y being 1 within 1 %. Otherwise the
   point stays out: a file divided by a spectrum does not say how big one count is.
4. A negative value repeated five times or more is a mask. It is now found beside many
   zeros too: one rule took both, and only the commoner value was left out.
5. A run of zeros that cannot be counts stays out: run length × the lower of the
   medians of the 20 points on each side above 20. **MATERIA's own rule**, from no
   other program. The product is taken in counts, so it is divided by the zeros' own σ.

Rule 5 also applies to zeros with an error, because several readers here (GSAS-II CSV,
ILL, FullProf INSTRM 6) write σ = 1 for a zero themselves: the padding of such a file
would otherwise be fitted now.

| Reads the selection | Before |
| --- | --- |
| Every powder fit (single, several phases, magnetic), the posterior, the multi-starts: `powderPointWeights` | dropped the zeros |
| The page's wR, R_wp′, GoF, point count, Validation view, short-d note | dropped them |
| The Copilot's residual, diagnosis, assessment and fit-range reading, the report's verdict: `powderResidual.ts`, `fitRangeReading.ts` | dropped them; and σ = 1 for 0 < y < 1 without errors, where the fit has √y |
| MCP `refine_powder`, `refine_magnetic_powder`, `evaluate_pattern` | dropped them; `evaluate_pattern` had σ = 1 for 0 < y < 1 |
| The Le Bail step of the Prefit | no mask at all: it fitted the −3s and the padding |
| MCP's `check_cell_symmetry` | the same |
| The validation's arm A | dropped them |

- The Le Bail step takes the left-out points away before it fits. A weight of 0 alone
  would leave them in the partition of the intensities and in the d range.
- The page says above the plot how many points of the fit window are left out and why,
  with a "?" for the rest.

## Where rule 5 fails

Both on invented data, both in the tests:

- **Padding kept**: five zeros after a background of 3 counts (5 × 3 = 15). A constant
  then reads 2.18 for 3.
- **True zeros dropped**: ten zeros at the start of a scan, then a flank of 5 counts at
  once (10 × 5 = 50).

It dropped none of 135,000 true zeros (means of 0.02 to 5 counts), and caught a single
padding zero in 200 of 200 patterns with a mean of 25 counts beside it.

## Evidence

- `core/refinement/pointSelection.test.ts` (24 tests), `app/zeroCounts.test.ts` (2), one
  in `core/workflow/leBailPrefit.test.ts`. Run against main's code, 22 of the first 25
  fail, each on the wrong value the table names; the ones that hold are those that must
  not change (√y between 0 and 1 and the bits of a pattern without zeros, five
  zeros after 1000 points of 400, the mask).
- `app/zeroCounts.test.ts`: a low-count page gives one wR and one N in the fit, the page,
  the diagnosis, the residual and MCP. On main N was 339 of 500.
- The Le Bail fit of a pattern with a −3 stretch and padding is that of the file without
  them, digit for digit. On main its a came out at 5.0091 for 5.0000 Å.

## What changes for users

- A saved project whose pattern has zero counts shows another wR, GoF and point count
  when it is opened: its stored values are of the fit without the zeros. **Refine it
  again.** The project file does not change.
- A pattern without a zero is fitted as before, bit for bit; one with a −3 mask too,
  except its Prefit and MCP's cell check.
- One to four zeros beside high counts (dead points) used to count with weight 1 and are
  left out now. A zero with an error of 0 in a file that is not raw counts, likewise.

- A noise-free simulated pattern refined without errors: its far tails (below 10⁻³⁰⁷)
  had an infinite weight and the fit's wR came out NaN. They weigh 1 now, and
  its zeros count: 2000 of 2000 points where 1542 did.

## For the validation

The bundled demos have no zero counts; arm A's pinned results do not move.

## Not done

- **Weights from the calculated curve** (option C).
- **The exports write every point**, the left-out ones too, with σ = 1 where the file has
  none (`core/export/data.ts`): FullProf would fit a −3 stretch or padding.
  `core/export` is being changed in another pull request.
- **Starting values** (`estimateBackground`, the scale) read every point, the mask and the
  padding too. They only start the fit.
- **y > 0 with an error of 0** keeps weight 1, as before.
- **A true negative value five times or more**, as a background-subtracted pattern in
  whole numbers can have, is still taken for a mask. The page now names it.
- The GSAS readers are unchanged: they drop a histogram's empty channels, as GSAS-II does.
