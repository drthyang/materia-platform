# The data files hold the points MATERIA fits (task 029)

Found by the cloud builder during task 024. The bundles' powder data files, `.xye` for GSAS-II
and the FullProf XYDATA (`core/export/data.ts`), wrote every point of the pattern with σ =
√max(y, 1) for a point without an error, and the bundles' data span (FullProf's Thmin and
Thmax, GSAS-II's fit limits and background nodes) ran over every point.

What each program did with that, read from its code or manual (review round 1 corrected this
report's first version, which said GSAS-II fitted the mask, the padding and the zeros of
non-count data: it did not):

- **FullProf** weighs every point at 1/σ², y ≤ 0 too: it fitted a GSAS mask (a repeated −3),
  zeros judged padding, and zeros of data that are not raw counts, which MATERIA leaves out.
- **GSAS-II**'s `.xye` reader (`G2pwd_xye.py`) gives every point with y ≤ 0 the value 0 and
  the weight 0, whatever its esd: masks, padding and non-count zeros were not fitted, but
  neither were the zeros of raw counts and the negative values of background-subtracted data
  that MATERIA fits (a Poisson pattern of mean 1, 400 points: MATERIA 400, GSAS-II 267).

## What changed

- **The rows.** Both files hold the rows from the first point the fit keeps to the last
  (`core/refinement/pointSelection.ts` `selectPoints`, #280); points left out at either end are
  not written. A point left out between kept ones keeps its row with an esd of 10¹⁰
  (`NO_WEIGHT_ESD`, a weight of 10⁻²⁰), so the rows stay on the pattern's grid (a TOF `.xye` is
  bin edges) and every limit or excluded region falls between written points. Each kept point
  carries the σ the fit weighs it by (`fitSigma`: the file's error, else √y, 1 for y ≤ 0).
- **GSAS-II's fit limits** (`bundle.ts` `powderSpan`, `gsasLimits`): GSAS-II takes the points
  x[searchsorted(x, low) : searchsorted(x, high) + 1] (`GSASIIstrMath.py`), so a high limit that
  is not a written abscissa took in the next point past it (review round 1, item 1: window
  [10, 16] around a removed 14…18 took 19). Each limit is now set halfway between the window's
  first (last) written point and the written point before it; with no point before the first,
  half a step below it. They are written for every powder pattern, a window or none (fix round 2:
  without limits GSAS-II's time-of-flight default starts at d = 0.4 Å), at full precision (the
  shortest text that reads back as the same double).
- **GSAS-II's excluded regions** (fix round 2): each stretch the fit leaves out between kept
  points is set as an excluded region (`hist.Excluded`, GSAS-II's `Limits[2:]`), its edges
  halfway between points, so GSAS-II neither fits nor counts those rows: its point count is
  MATERIA's.
- **GSAS-II's background nodes**: GSAS-II places its 'lin interpolate' nodes from the first to
  the last point its limits take (`GSASIIpwd.py`); the bundle's coefficients are sampled over
  the same span (item 2: window [14, 25], B(x) = x gave B(19) = 14; it is 19).
- **GSAS-II's weights** (item 3, the coordinator's decision): `build_gpx.py` sets GSAS-II's y
  and weights back to the file's after the histogram is read (`hist.data['data'][1]`: y and
  1/esd² for every row; a TOF file's last row only closes the last bin), so GSAS-II fits the
  points MATERIA fits, zeros and negatives included. A bare `.xye` whose kept points hold a
  value at or below 0 says so in its first line: "# MATERIA fits every point here at 1/esd^2,
  those at y <= 0 too; GSAS-II's .xye reader gives them weight 0 (and y 0). The bundle's
  build_gpx.py sets GSAS-II's y and weights back to this file's."
- **FullProf's `.pcr`**: Thmin and Thmax the written span; its excluded regions the fit
  window's tails and each stretch left out between kept points, every edge that faces data
  halfway between the last point left out and the first kept (fix round 2; the tails ended on
  the window's first and last fitted points) (item 6: the rows are written,
  so whether FullProf's Ins = 10 takes a gap in a constant-wavelength scan does not arise).
  FullProf's "# Points:" counts the rows written.

## Evidence

- `core/export/fittedPoints.test.ts` (three tests, all failing on `main` 3a29bc76): a −3 mask of
  30 at each end not written; a value of 0.25 without an error at σ 0.5; TOF padding dropped, a
  dead stretch inside at no weight, every kept point read back at its abscissa to 10⁻¹².
- `core/export/exportSpans.test.ts` (review round 1), through a port of GSAS-II's own code
  (`G2pwd_xye.py`'s reader, `GSASIIstrMath.py`'s index rule, `GSASIIpwd.py`'s 'lin interpolate'
  nodes; read on GitHub, 2026-12-22) and `build_gpx.py`'s lines as written:
  - item 1, window [10, 16] around the masked 14…18: GSAS-II weighs 10–13, as MATERIA;
  - item 2, window [14, 25], B(x) = x: B(19) = 19, B(20.5) = 20.5, B(25) = 25;
  - item 3: a Poisson pattern of mean 1 and a background-subtracted one (σ 2.5): GSAS-II's y
    and weights after `build_gpx.py` equal MATERIA's, point by point (10⁻¹²); in time of flight
    the centres' weights too, the left-out rows at 10⁻²⁰;
  - item 5: the `.pcr`'s Thmin 10 and Thmax 30 over a pattern written from 10 to 30, its
    excluded regions [9, 12], [26, 31] (the window's tails) and [13.5, 18.5] (the mask).
  Items 1, 2, 3 (the first) and 5 fail at `61709f50` (with `powderSpan` exported and the note's
  text as stand-ins): GSAS-II took 10–13 and 19; B(19) read 14; no first line; no excluded
  stretch. The time-of-flight weights test checks the port of `build_gpx.py`'s lines and passes
  there too.
- The examples' files against `main` 3a29bc76: the NOMAD bank, the synthetic pattern and the demo
  session's, `.xye` and FullProf, byte-identical. The POWGEN example differs in one row: a zero
  at 131 529 µs with an error of 19.39 (data that are not raw counts, so the fit leaves it out),
  now written at an esd of 10¹⁰ in both files.

- `core/export/exportSpans.test.ts` (fix round 2; all five fail at `a4f9e280`, then the head):
  - item 1: a TOF pattern of 51 points at 1000–6000 µs and no window: limits written, GSAS-II
    takes all 51 (its own default, d ≥ 0.4 Å, would start at 4000 µs for difC 10000); a
    constant-wavelength pattern without a window: every point;
  - item 2: points 2·10⁻⁹ apart, the window from the third to the ninth: the limits within
    10⁻⁹ of a point, written in full, take exactly those seven (10 figures took three more);
    Codex's x = 10.1234567891 + 0.1 i from its first point: all 11;
  - item 3: the 14…18 mask, a window or none, and a TOF dead stretch: build_gpx.py excludes
    [13.5, 18.5], and the points GSAS-II fits and counts (its limits, less the excluded
    regions, as `GSASIIstrIO.py` masks them inclusively) are MATERIA's;
  - item 4: the `.pcr`'s regions [9, 11.5], [26.5, 31], [13.5, 18.5] and build_gpx.py's limits
    and regions: every edge that faces data lies halfway between two written points.
- The examples' bundles now carry limits (every powder pattern) and, where the fit leaves out a
  stretch between kept points, an excluded region (the POWGEN example's zero at 131 529 µs:
  `hist.Excluded([[131529.0815425, 131634.261455]])`; the NOMAD bank 4 and synthetic examples
  get limits alone): by design, so their `build_gpx.py` is not byte-identical to `main`'s; the
  examples' data files are byte-identical to round 1's.

## After round 2 (2026-12-22)

Codex: blocker; Claude: none. Reproduced first: the round's tests (`exportSpans.test.ts`, "pull
request 294, after round 2", and round 1's item 5) fail at `825bf883`, four of them.

| Item | Before (825bf883) | Now |
|---|---|---|
| 1 | the `.pcr`'s region edges, Thmin and Thmax at 4 decimals: on a 4·10⁻⁵, 2·10⁻⁶ or 2·10⁻⁹ grid an edge lands on or past a point | written in full (the shortest text that reads back as the same double); FullProf's rule on the serialized `.pcr` and `.dat` takes exactly the window's seven points on each grid |
| 2 | "each halfway between a fitted point and the one beyond it" (README, build_gpx.py, CHANGELOG) | the docstring's: the low limit halfway between the first fitted point and the written point before it (half a step below it where there is none), the high limit halfway between the last fitted point and the written point before it, which GSAS-II's rule takes in |
| 3 | a window with no fitted point (13.01–13.04 on a 0.05° grid) fell back to the whole span | refused: "no point the fit keeps lies in the fit window 13.01–13.04: there is nothing to fit, so the bundle is not written (set the window over the data, or reset it)" |
| 4 | the `.pcr`'s regions unordered, a gap inside a tail written again (POWGEN's [131529, 131634] inside [113629.9, 136524.9]) | in order, a gap inside a tail dropped (`pcrRegions`) |

## Re-check of the small round (2026-12-22)

Codex: blocker; Claude: none. Reproduced first at `e5b4d6ac`: an all-masked pattern (x 10…14, y
−3) wrote both bundles with no data row; the refusal printed the clamped window without its
bundle. Now: a pattern that holds no point the fit keeps is refused as a window that holds none
is ("FullProf bundle: no point the fit keeps lies in the pattern (every point is left out: a
mask, padding, or values that are no counts): there is nothing to fit, so the bundle is not
written"); the refusal prints the window as given, with its bundle ("GSAS-II bundle: no point the
fit keeps lies in the fit window 50–60: …"); overlapping or adjacent `.pcr` regions are merged (a
window's edge inside a gap: [9, 11.175] and [10.975, 11.475] are [9, 11.475]); the limits' words
in the README, build_gpx.py and CHANGELOG are the docstring's (halfway between the window's first
or last written point and the written point before it, half a step below the first where there
is none, on the last point when the window holds one); `writtenAbscissae`'s docstring is above it.

## What changes for users

- **FullProf** no longer fits a mask, padding or the zeros MATERIA leaves out, and weighs a
  point below one count without an error at √y.
- **GSAS-II**: the data span and fit limits are the written points' (a mask or padding at an
  end is no longer in the file), the limits are set for every powder pattern and no longer take
  in a point past a removed stretch, a stretch left out between kept points is an excluded
  region (so GSAS-II's point count, GOF and wRmin are over MATERIA's points),
  the background nodes sit where the coefficients were sampled, a point below one count
  without an error is at √y, and, through `build_gpx.py`, the zeros and negative values MATERIA
  fits are fitted. A `.xye` opened in GSAS-II by hand weighs y ≤ 0 at 0, as before (its first
  line says so).

Nothing on the page, in the fit or in the Copilot changes.

## Not done

- GSAS-II itself was not run: no GSAS-II install is on this machine. Its behaviour is from its
  code, ported in the tests.
