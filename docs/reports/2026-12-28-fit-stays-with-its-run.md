# A fit stays with the data and model it was run on

2026-12-28

## What was wrong

Press Refine on the crystal or powder page and load another file before the fit ends. The old file's result then landed on the new one: values, R, fit and a "Refine" step, saved with the project, without a message. The same happened with another CIF, with a changed setting (weights, extinction model, background function, a second phase), and on the powder page with another project, Back and Forward.

The PDF page already dropped such a result, but said so only in the console. While the old fit ran, its curve and Rw were drawn on the new G(r). After another project was opened, or Back pressed, the crystal and PDF pages could record the old run's "Refine" step there.

## What changed

- A result lands only while the page still holds what the run was given, and is still open (`src/app/lateFit.ts`). This holds for Refine, Refine structure, Prefit and Escape min on the three pages, the powder posterior and the crystal page's supercell panel.
- Otherwise the page says: "A fit that was still running was not kept: the data or the model changed before it ended." It is added to a notice already shown, not put in its place.
- The Agent reads the PDF page's reason: "the parameter set changed while it ran, so its result was dropped".
- The running fit's curve and wR are drawn only on its own data (powder and PDF).
- A crystal Prefit that fails or is cancelled after a change leaves no note on the new page.
- PDF: "Adopt" on a box of the boxcar scan clears the last fit. A fit still running then wrote over the adopted values; it is now dropped.
- The sentence goes with the next good data file also where it was added to another notice (a refused CIF), which stays.

No fitted number, project format or other Agent text changes.

## What counts as a change

Locked during a fit: the run buttons, Reset, the site totals, the powder page's ADP notice and step to the magnetic analysis, and the PDF page's anisotropic box and step to the magnetic PDF. Loading, the settings, the rows, Back and Forward all work.

| Page | A running fit is dropped after a change of | It is kept after |
|---|---|---|
| Crystal | structure, reflection file, hand, wavelength, probe, extinction model, weights, twin laws, merge, ADP model, riding hydrogens, restraints, magnetic model | omitted reflections, resolution, filter, a row's value, free state or tie, a partner file (the refinement does not take it) |
| Powder | structure, pattern, phases, the rows' build (instrument, background terms, ties, corrections), background function, weights, magnetic model; also while the page is left for a crystal or PDF one | fit window, a row's value or free state |
| PDF | as before: structure, phases, G(r), modes, ADP model, spin model, site totals; also a box's values adopted | fit window, a row's value or free state |
| Supercell panel | structure, reflection file, partner file | everything else |

The rule: what clears a finished fit drops a running one, and what leaves a finished fit on the page leaves a running one too. One exception: a full reset by the Agent during a fit (the button is locked) clears a finished fit, but the running one still lands (run, three pages).

The notice goes when the next data file is loaded. A later successful Refine does not clear it; it stays until then or until it is dismissed.

A file and the fit's answer can arrive in the same moment, before the page has drawn the file:

- Powder: the old fit landed on the new pattern. It no longer does; the rows are those of the file loaded alone, also with 100,000 points.
- Crystal and PDF: the load that follows clears the fit, so the page is as if the fit had ended just before the load: no result, the rows' values carried over as after any fit. On the crystal page a Prefit's note stays too, as after any finished Prefit.
- On all three pages that one History step is then labelled "Refine" in place of the load, no notice is shown, and the Agent is told that the fit finished. The project holds no old result.

The page stays busy until the old run ends, because the solver is shared; the next fit can start then.

## Every way a result comes back late

"Run" means that the answer was held back in the whole app, the page changed, and the answer released.

| Path | Fault before | Now | Seen by |
|---|---|---|---|
| Refine, three pages | crystal, powder: yes; PDF: silent drop, stray step | cured | run |
| Prefit / Escape min, three pages | as Refine | cured | run (Prefit; Escape min is the same function) |
| Started by the Agent, the page | the same functions | cured | run |
| **Started by the Agent, its own record and answer** | **yes**, see "Not done" | **not cured** | run |
| Refine structure (guided) | the same function as Refine | cured | reading |
| Curve and wR during a run, powder and PDF | drawn on new data of the same length (powder), of any length (PDF) | cured | run |
| Powder posterior | yes | cured | run |
| Supercell panel, a result or an error | yes, with another partner file | cured | run |
| **Refine moments, powder symmetry panel** | **yes**: after another file of the same length, and after another project; it moves the scale and background rows and records a step | **not cured** | run |
| **Refine moments, crystal symmetry panel** | **yes**: wR2 of the old file on the new one | **not cured** | run |
| Ranking of the candidates, both panels | the same kind of key, so expected | not cured | reading |
| PDF posterior, new file | dropped, but only the Agent is told | as before | run |
| PDF boxcar scan, new file | dropped, but only in the console | as before | run |
| PDF posterior and boxcar, another project | not on the new project; the Agent still receives the old run's answer | as before | run |
| PDF local structure fit | the values are guarded; a "Fit local structure" step is asked for all the same | as before | reading |
| PDF joint fit | guarded, console only | as before | reading |
| Other sequential or batch fits | the app has none beside the boxcar | – | search |
| MCP tools | no page: each call returns its answer to its caller | – | reading |

## Evidence

`src/app/ui/fitStaysWithItsRun.dom.test.ts`, 59 cases on invented data. On main's code (68b439e4) 31 of the first 38 fail; the other seven are what main does right. Seven came with the first check of the pull request: six failed before their cure, and each cure taken out alone makes its own cases fail (same moment 2, late error 1, notice 3).

The last 14 came with the first review. Two failed before their cure (the adopted box, the joined sentence). The others, and the drawn curve now read from the plot itself, hold parts that were there: each part was taken out alone, and its case failed. Two entries have no case of their own, because no step on the page changes them alone: the powder page's magnetic model (its rows' build changes with it) and the supercell panel's reflection file (a new one also takes the partner file away).

## Not done

- The Agent's own record of a run. The Agent starts Refine or Prefit, the user opens another project that holds a converged fit at 12.34 %, and the answer comes. The page drops it and says so. The Agent's answer holds that reason, yet also `refined: true`, converged, 12.34 %. The first project's start agreement and finished stage are written into the second project's Agent record and saved with it. Seen on the three pages, for both runs; with a second project that has no fit, nothing is written and the answer is right.
- Named by the review, not looked at here: the supercell panel under another probe, and a posterior continued after the background terms changed.
- The Agent's reason says "parameter set" also where the data changed.
- The supercell panel's own inputs (k, ions, directions) are not part of what its run is checked against.
- A dropped run is not cancelled: it computes to its end.
- The moment fits and the ranking (bold above). Their key names the data by the pattern's id and its number of points. The crystal page has no pattern, so there it holds no data at all.
- A row fixed, freed or typed over during a crystal Refine goes back to its state at the start when the fit lands, as before.
- A finished Prefit's note, and a finished supercell result, stay on the crystal page after a later file is loaded, as before.
- On the crystal and PDF pages the busy mark is gone after another project is opened, while the old run still computes.

## Checks

Type check and lint pass. The tests of the three pages, the reflection files, the run bar and the posterior panel pass. The full suite is CI's. No browser was used.
