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

No fitted number, project format or other Agent text changes.

## What counts as a change

Nothing but the run buttons (and, on the pages that have them, the ADP notice and the site totals) is locked during a fit. Loading, the settings, the rows, Back and Forward all work.

| Page | A running fit is dropped after a change of | It is kept after |
|---|---|---|
| Crystal | structure, reflection file, hand, wavelength, probe, extinction model, weights, twin laws, merge, ADP model, riding hydrogens, restraints, magnetic model | omitted reflections, resolution, filter, a row's value, free state or tie, a partner file (the refinement does not take it) |
| Powder | structure, pattern, phases, the rows' build (instrument, background terms, ties, corrections), background function, weights, magnetic model; also while the page is left for a crystal or PDF one | fit window, a row's value or free state |
| PDF | as before: structure, phases, G(r), modes, ADP model, spin model, site totals | fit window, a row's value or free state |
| Supercell panel | structure, reflection file, partner file | everything else |

The rule: what clears a finished fit drops a running one, and what leaves a finished fit on the page leaves a running one too.

The page stays busy until the old run ends, because the solver is shared; the next fit can start then.

## Every way a result comes back late

"Run" means that the answer was held back in the whole app, the page changed, and the answer released.

| Path | Fault before | Now | Seen by |
|---|---|---|---|
| Refine, three pages | crystal, powder: yes; PDF: silent drop, stray step | cured | run |
| Prefit / Escape min, three pages | as Refine | cured | run (Prefit; Escape min is the same function) |
| Started by the Agent | the same functions | cured | run |
| Refine structure (guided) | the same function as Refine | cured | reading |
| Curve and wR during a run, powder and PDF | drawn on new data of the same length (powder), of any length (PDF) | cured | run |
| Powder posterior | yes | cured | run |
| Supercell panel | yes, with another partner file | cured | run |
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

`src/app/ui/fitStaysWithItsRun.dom.test.ts`, 38 cases on invented data. On main's code (68b439e4) 31 of them fail; the other seven are what main does right.

## Not done

- The moment fits and the ranking (bold above). Their key names the data by the pattern's id and its number of points. The crystal page has no pattern, so there it holds no data at all.
- A row fixed, freed or typed over during a crystal Refine goes back to its state at the start when the fit lands, as before.
- A finished Prefit's note, and a finished supercell result, stay on the crystal page after a later file is loaded, as before.
- On the crystal and PDF pages the busy mark is gone after another project is opened, while the old run still computes.

## Checks

Type check and lint pass. The tests of the three pages, the reflection files, the run bar and the posterior panel pass. The full suite is CI's. No browser was used.
