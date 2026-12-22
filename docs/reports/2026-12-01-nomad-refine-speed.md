# NOMAD refinement: 11.6 s to 1.1 s, and the GPU's derivatives

The owner reported that performance on NOMAD data is really bad. Reproduced in
the app first, then measured: Refine on the bundled example, which opens
converged, took 11.6 s and blocked the page for 8.1 s. The POWGEN demo, with
more points, takes 0.2 s.

## What changed, and why

Every NOMAD peak has a Lorentzian width (the instrument file's), so each of the
1207 families is drawn over 92 % of the pattern: 3.2 million point evaluations,
about 0.32 s, whenever the cell moves. Four changes, one commit each, and a
repair of the fourth:

1. **A time-of-flight fit takes its derivatives from the f64 CPU pool**
   (`workers/gpuScope.ts`). With the GPU chip on (the default) they came from
   the WebGPU kernel's single-precision |F|², in one worker. The finite
   difference uses a step of max(1e-6, 1e-5·|p|), which for B_iso moves |F|²
   by little more than the kernel's round-off.
2. **No trial for a step that can only gain round-off**
   (`core/refinement/engine.ts`, `stepPredictsRoundOff`). The solver tried up to
   15 steps a cycle, each a whole pattern, where the predicted gain was 3e-14 of
   χ² and re-evaluating χ² moves it by 1e-13.
3. **A TOF peak's constants are formed once per peak**
   (`core/diffraction/profile.ts`), not at every point. Same operations in the
   same order.
4. **Measurements of the same points share their unit profiles**
   (`core/workflow/powder.ts` `abscissaOf`). The kept profiles were keyed by an
   abscissa array that every measurement made anew, so the page computed them
   all again at every edit. Only the latest points' profiles are kept.

## Evidence

**In the browser** (dev server, GPU chip on). The measurements before were made
earlier the same day, not beside the branch:

| | Before | Now |
| --- | --- | --- |
| Refine where the example opens | 11.6 s | 1.1 s |
| The page blocked during it | 8.1 s (longest 2.8 s) | 0.13 s |
| Opening the example, the page blocked | 6.3 s | 3.2 s |
| 16 free rows, from two starts off the minimum | 10.6–15.2 s | 4.6–5.9 s |
| largest value error in them | 0.43, 0.95 esd | 0.11, 0.24 esd |
| largest esd error in them | 14, 24 % | 0.3, 0.7 % |

The last three rows compare with the fully converged f64 fit, over nine of the
16 rows (scale, cell, the B_iso and the positions). Most of their gain is from
leaving the GPU path: the f64 pool took 6.2–7.8 s before this change.

**The GPU's columns** against the f64 ones at the same h, NOMAD bank 4: B_Se2
22 % off, B_Ga1 14 %, the positions 1–2 %. The error falls as 1/h (22, 1.8,
0.12 % at h, 10h, 100h for B_Se2) and the f64 column does not move.

**Values.** Seven fits (six NOMAD, with 9, 16 and 18 free rows, from the
minimum and off it, and the POWGEN demo), main against the branch: the values
of a fit change by at most 1.2e-5 esd. Five of the seven are identical, values
and esds. The profile change is bit for bit the old code on 160 000 random
points and on the NOMAD patterns of 1207 and 3123 families; the shared curves
are bit for bit those of points that share nothing.

**Each change of behaviour has a test that fails without it**: the GPU rule (2
of its 3 tests), each guard of the round-off rule and the withdrawn version of
it, the sharing, its key and its memory bound. The peak's constants change no
value, so their test (each point against the formula written out) holds before
and after; the comparison with the old code above is the evidence.

**A first version of the round-off rule was wrong.** It stopped at any step
predicted to gain less than the round-off, and broke 13 tests: a supercell
child's modes did not leave the kick, k was not recovered from a nearby start.
A step that a shift limit has cut can have a negative prediction where a
smaller step still descends. The rule now needs the step to be the damped
solution itself, no cap due on the next trial, and a gain that is not negative;
those fits are in the tests.

**Memory.** Keeping every list of points' profiles held 40–80 MB for each
pattern the step History keeps (five: 239 MB, against 2 MB before). Only the
latest is kept: 41 MB on the example. In the app, six bank switches end with
one cache alive after a full collection (85 MB). A test of this change that
recorded 5.6 million calls used 3 GB at its peak; it now counts them, 0.4 GB.

## What changes for users

- Time-of-flight refinements run on the CPU whatever the GPU chip says; the
  chip's text and the docs say so. Their esds are the f64 ones.
- Running a fit again at its minimum reports one cycle, not two, where the
  second only tried round-off.
- The GPU documentation no longer says the kernel's error is far below an esd.

## What it means for the validation

Not re-measured: the eval arms run headless, without WebGPU. Only change 2
can move a headless result, by the amounts above.

## Not done

- **Constant-wavelength fits still take the GPU path while the chip is on, with
  the same noise.** On synthetic data the esds were up to 54 % off and a value
  1.14 esd (X-ray GaTa₄Se₈). That default is the owner's decision
  (docs/VALIDATION.md, "GPU acceleration precision").
- Switching banks in the app blocks the page for 1.2 to 6.2 s (bank 2). Not
  timed on main, so not known to have changed.
- The convergence tolerance (1e-4 of χ²) stops up to 0.26 esd short of the
  minimum when a fit starts off it, as before.
- The trial steps of a fit off its minimum still run on the page's thread: about
  1 s in all, up to 0.3 s at a time.
- Raising the profile cache's size, and drawing only inside the fit window, gave
  identical values in the fits compared. Neither is in this change.

## Checks

At the branch's head: `tsc -b --noEmit` and `vite build` pass (into a folder of
its own, since `dist/` holds the MCP server's build), and `vitest run` gives 460
files passed and 42 skipped, 4157 tests passed and 402 skipped (main `700c55f`,
the same day: 458 and 42, 4145 and 402). `eslint .` is clean. The suite, the
build and the browser runs are of the fifth commit; the sixth adds this report
and its line in the index, and nothing else.
