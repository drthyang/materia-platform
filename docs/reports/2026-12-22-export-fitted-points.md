# The data files hold the points MATERIA fits (task 029)

Found by the cloud builder during task 024. The bundles' powder data files, `.xye` for GSAS-II
and the FullProf XYDATA (`core/export/data.ts`), wrote every point of the pattern, the ones the
fit leaves out too: a GSAS mask (a repeated −3 outside the fit range), zeros judged padding
past the end of a scan, and zeros of data that are not raw counts. FullProf and GSAS-II fitted
them. A point without an error was also written with σ = √max(y, 1), not the σ the fit gives it.

## What changed

- Both writers take the selection the fit makes on the whole pattern
  (`core/refinement/pointSelection.ts` `selectPoints`, #280), and write each kept point with
  the σ the fit weighs it by (`fitSigma`: the file's error, else √y, and 1 for y ≤ 0).
- `.xye` for constant wavelength and FullProf's file: the points left out are not written;
  FullProf's header counts the points written.
- A time-of-flight `.xye` is bin edges (GSAS-II puts a point at its bin's centre): points left
  out at either end are dropped, and the closing row is the last kept point's upper edge; a
  point left out between kept ones keeps its row with an esd of 10¹⁰ (`NO_WEIGHT_ESD`, a weight
  of 10⁻²⁰), so the bins after it do not move.
- The bundle's data span for FullProf (Thmin, Thmax, the excluded tails) runs from the first
  to the last point written.

## Evidence

- `core/export/fittedPoints.test.ts`: three tests, all failing on `main` 3a29bc76:
  - constant wavelength with a −3 mask of 30 points at each end: 260 rows written there,
    200 now, each with √y;
  - a value of 0.25 counts without an error: σ 1 there, 0.5 now, as the fit;
  - time of flight with a dead stretch of 40 zeros inside and 60 zeros of padding at the end:
    401 rows there, 341 now (the stretch's 40 at 10¹⁰); read back by MATERIA's GSAS-II-like
    reader, every kept point at its abscissa to 10⁻¹².
- The examples' files against `main`: the NOMAD bank, the synthetic pattern and the demo
  session's, `.xye` and FullProf, byte-identical. The POWGEN example differs in one point: a
  zero at 131 529 µs with an error of 19.39 (data that are not raw counts, so the fit leaves
  it out), its `.xye` row now at no weight, and dropped from FullProf's file ("# Points:
  4612" → 4611).
- `npm run build` 0, `npx tsc -b --noEmit` 0, `npm run lint` 0 errors. The export tests and
  the related ones: see the pull request.

## What changes for users

An exported data file no longer holds a mask or padding for the other program to fit, and
its σ are the fit's. Nothing on the page, in the fit or in the Copilot changes.

## Not done

- A FullProf `.pcr` excluded region for a dead stretch inside the data (the stretch is not in
  FullProf's file, so there is nothing to exclude).
