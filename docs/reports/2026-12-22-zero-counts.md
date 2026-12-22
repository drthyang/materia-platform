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
σ each has, made on the whole pattern before any fit range. Its rules:

1. **σ**: the file's error above 0; without one √y for y > 0, 1 at y ≤ 0. An error that is
   not positive weighs 1.
2. **Zeros are fitted in raw counts only**: a file whose errors are √y (the median of σ²/y
   is 1 within 1 %, or nine in ten errors are √y rounded to the file's decimals), or a file
   of whole numbers without errors. Elsewhere the size of one count is not known for a
   zero, whatever error stands beside it, and zeros are left out, as before.
3. **Repeated negative values** are masks: the commonest, five times or more, and any other
   five times in a row. One rule took zeros and negative values together, and only the
   commonest value was left out.
4. **Zeros judged padding** stay out: run length × the lower of the medians of the 20
   points on each side above 20 counts. **MATERIA's own rule**, from no other program.
5. **Padding with stray counts in it** too, where it starts with three zeros straight after
   20 points of 10 counts or more, and at most a tenth of it is not zeros.

A value above 0 but below 10⁻⁹ of the largest, without an error, weighs 1; it is never left out.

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

## Where the rules for padding fail

All on invented data. The tests show each case; the shares caught were measured once:

- **Padding kept**: five zeros after a background of 3 counts (5 × 3 = 15). A constant
  then reads 2.18 for 3. Padding with stray counts in it was caught in 100 % of 200
  patterns beside 40 counts, 93 % beside 20, 26 % beside 15 and none beside 12.
- **True zeros dropped at an end**: ten zeros at the start of a scan, then a flank of
  5 counts at once (10 × 5 = 50).
- **True zeros dropped in a valley** between two broad peaks on a background of 0.02:
  19 of 390 per pattern.

They dropped none of 135,000 true zeros in flat patterns (means of 0.02 to 5 counts) and
none of 50,000 on a background of 0.05 around one peak, and caught a single padding zero
in 200 of 200 patterns with a mean of 25 counts beside it.

## Review, round 1

Each case was reproduced on the first version before it was changed.

| Case | First version | Now |
| --- | --- | --- |
| 100 × Poisson(0.5), σ = 100√n, the zeros written with σ = 1 | constant 0.007 for 50 | the zeros are left out: 113, as on main |
| One zero with σ = 1 between points of 100 ± 100 | "padding" | "data that are not raw counts" |
| Values near 0.5 without errors, 2 × 30 zeros at the ends | 0.485, the zeros fitted | 0.500, 1000 points |
| 20 × 1, 5 × 0, 75 × 100, fitted from 21 to 24.95 | the fit 80 points, the Le Bail of the cropped pattern 75 | 80 in both |
| 1000 × 400, ten zeros, a 1, ten zeros | N 1021, 42.6 | N 1001, 286: the stray count of 1 keeps weight 1 |
| Six −3 and five −4 | the −4s fitted | both are masks |
| Fifty points (0, 0) | the Prefit returned a "refined" cell at wR 0 | "no data to fit" |
| y = 100, 1, 2 with σ = 0, 1, √2 against 10 | fit's χ² 8213, the diagnosis's 194 | 8213 in both |
| Two points of 10⁻³⁰⁸ or 10⁻³⁰⁵ beside 50 of 100 | weights of 10³⁰⁵ and more, wR not finite | weight 1, wR a number |
| Raw counts with σ rounded to one decimal | zeros left out as "not √y" | fitted |

The significance of a residual keeps its own σ (`significanceSigma`): √max(y, 1) for a point
whose error is not positive.

## Evidence

- `core/refinement/pointSelection.test.ts` (31 tests), `app/zeroCounts.test.ts` (2), three
  in `core/workflow/leBailPrefit.test.ts`, one each in `core/diagnostics/powderResidual.test.ts`
  and `mcp/cellSymmetry.test.ts`. Of the first version's first 25, 22 failed on main's code,
  each on the wrong value the first table names.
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
- One to four zeros used to count with weight 1 wherever they stood. They are left out now
  beside high counts (dead points) and in data that are not raw counts.
- **Data that are not raw counts keep their old bias**: with the zeros out, low counts
  divided by a spectrum read high (113 for 50 above), as on main.
- **A background-subtracted pattern in whole numbers** loses its commonest negative value and
  its zeros; main took out only the commoner of the two. On 4000 values of a true mean of
  0 (Poisson counts of mean 5, less 5) that leaves 2583 points of mean 0.35. Were every
  repeated negative value a mask it would be 2.31, so a second value counts as one only
  where it stands five times in a row.
- A noise-free simulated pattern without errors: its exact zeros are left out, as on main,
  and the far tails of its peaks weigh 1. Refined on main, the tails' infinite weights gave
  a wR of NaN.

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
- **An override** to keep zeros the rule judges padding: a question for the owner.
- The GSAS readers are unchanged: they drop a histogram's empty channels, as GSAS-II does.
