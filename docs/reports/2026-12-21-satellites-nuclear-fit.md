# 2026-12-21 · Satellites in a nuclear fit

## What was wrong

The owner's decision: leave satellites out of the nuclear-only fit, and say how many.

The single-crystal kernel kept h, k, l as integers, so a satellite's index was cut:
(1, 0, 1.5) had the intensity of (1, 0, 1), but for the smaller form factor and
displacement factor of its own angle. Without a magnetic model the page fitted every
reflection of the file, so satellites went into the scale and the structure. An
invented crystal of 310 reflections and 62 satellites:

| | Truth | Before | Now |
| --- | --- | --- | --- |
| scale | 20 | 16.98(87) | 20.01(6) |
| B(Mn) | 0.5 | 1.30(30) | 0.493(18) |
| B(O) | 0.8 | 0.28(22) | 0.791(14) |
| wR2 | | 37 % | 2.3 % |

## What changed

- **The kernel** (`scKernel.ts`) gives F = 0 and ∂F = 0 at a satellite. The same function
  runs in the main thread and the workers; the GPU kernels take the powder page's
  generated, whole indices only.
- **The page** without a magnetic model fits, merges, filters and counts the other
  reflections. A line under the statistics says how many are left out and why, and
  so do the report, `get_state`, `assess_refinement` and the CIF's
  `_refine_special_details`; the CIF's reflection count is of those fitted.
- **What still has them**: a fit with a magnetic model; the magnetic step's Refine
  moments and ranking before any model is applied, which says so; the supercell panel;
  the `.int` exports; the parameter rows, so that a batch of satellites alone keeps
  its scale row when a model comes and goes.
- **The last fit goes** when a model comes or goes on a file with satellites: it is of
  other reflections.
- **A file of satellites alone** says that there is nothing nuclear to fit.

**The tolerance is 0.001.** A cell transformed with rounded coefficients gives 0.9999 or
1.0001; such an index is read as the whole number, everywhere on the page. The kernel cut
0.9999 to 0. An incommensurate satellite that close to a line, a k of 0.001 or less, is
taken for the line. The magnetic fit used 0.000001 and has the same tolerance now, so a
nearly whole index has its nuclear intensity there too.

## Other places that round or cut an index

| Place | A satellite there |
| --- | --- |
| Merging, equivalents, Friedel mates, Bijvoet quotients | grouped by its exact indices: right |
| Systematic absences (`isReflectionAbsent`) | **asked for the group's absences**: merging under a magnetic model drops (0, 1.5, 0) in P 2₁. Not changed here (see below) |
| ε in ⟨\|E² − 1\|⟩ (`reflectionStatistics.ts`) | rounded: with a model its satellites get a neighbour's ε, and count in the statistic |
| Twin laws (`domainIndices`) | transformed exactly |
| The `.int` export | rounded: (1, 0, 0.5) as (1, 0, 1). [#276](https://github.com/drthyang/materia-platform/pull/276) |
| SHELX HKLF 4 in the GSAS-II bundle | rounded. #276 refuses such a bundle |
| Omitting a reflection by hand (`h k l`) | whole indices only: a satellite cannot be omitted alone |
| Supercell panel | n·h, whole in the supercell: right |
| `singleCrystalIntensity` (an older helper) | evaluated between the lattice points; 0 now |

## Saved projects

A project saved without a magnetic model, with satellites and a fit, opens without the
fit and says why. The values stay as saved. It is recognised for certain: a fit made now
carries its note (`methodNote`, saved with the result), an old one has none. Back needs
[#277](https://github.com/drthyang/materia-platform/pull/277), which compares the page with a step as it opens.

## Evidence

- `src/app/satellitesNuclearFit.test.ts` (14 tests, 13 fail before). The page opened,
  fitted, searched, filtered, merged and switched to X-rays gives the same to the last
  digit with the satellites in the file and without them.
- **Bit-identical to `main`**: 75 pages of whole indices (batches, time of flight, twins,
  merged, fitted), each with its rows, statistics, report, saved project, `.int`, `.hkl`
  and the Agent's readings; 60 pages with satellites under a magnetic model, half of them
  fitted, k = ½, ¼ and 0.217.
- In the app: the project of the table, written by `main`'s code, opens with the notice;
  reset and refined, it gives 20.013, 0.493 and 0.791, wR2 2.27 %.
- Changed expectations: two tests of `magneticStatistics.test.ts` whose page has
  satellites and no model, and the import of `isSatelliteIndex` in
  `fourierPowder.test.ts`.

## Not done

- The absences of satellites under a magnetic model, and the two statistics above: fits
  with a model were not to change.

## Checks

`npm run lint` and `npm run build` are clean. `npm test`: 525 files passed, 42
skipped; 5125 tests passed, 404 skipped; 0 failed.
