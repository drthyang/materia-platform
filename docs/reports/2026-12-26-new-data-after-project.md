# New data do not take over an opened project's fit

2026-12-26

## What was wrong

Open a single-crystal project, load a PDF or a powder pattern, then load new reflections.
The new reflections came with the old project's fit, omitted reflections, weights and probe, without a message.
The PDF page did the same with the fit and the range.
The app kept the opened project's page and gave it to whichever data opened that page next.

On an open single-crystal page, new reflections could also be calculated with the wrong radiation. A loaded instrument file, or what the page had before, went before the probe and wavelength the CIF names. After a change of radiation the old scale stayed, and the outlier filter could then leave no reflection at all.

## What changed

A saved page goes only to the data it was saved with. After a detour, new data open the page as they do without a project.
Data loaded before their structure open a fresh page with the next file, now without the old fit.

The single-crystal page follows these rules when a file or your own switch changes probe or wavelength (λ):

- **R1, probe.** A CIF that names a probe sets it, for that file. FullProf .int, TOPAZ and GSAS files are neutron data, unless you or an instrument set the page to X-rays. A file that says nothing gets the page's own probe: the last one set by hand, else the instrument's, else that of the file the page was opened on.
- **R2, wavelength.** First the λ of a file that also names its probe, then the one typed for that probe, then a λ the file gives without a probe. A page opened on an X-ray CIF keeps that CIF's λ for a bare file. A typed λ is kept for each probe apart, and no file replaces it.
- **R3, scale.** A free scale is worked out afresh: the best value of all reflections in use, then the outlier filter, then the best value of those left. If the filter leaves less than half, it also tries the middle ratio of observed to calculated as the first value, and takes it if more reflections stay. A held scale stays. The same radiation leaves both alone.
- **R4, refined values** stay: positions, displacement values, occupancies, extinction, twin fractions. The last fit's result and esds are cleared.
- **R5, hydrogens.** Whether hydrogens are isotropic is saved with the project, so a model gives the same intensities after opening.
- **R6, magnetic model.** X-rays leave it out: its intensity, its satellites and its rows. It is kept with its values, ties, omissions and batch scales, and is back on neutrons. The page says: "The magnetic model is not used with X-rays: it is kept as it is, left out of the calculation, and used again when the page is on neutrons."
- **R7, elements.** D counts as H for X-rays and stays D in the model. Where another element or isotope has no value for the new radiation, the change is refused before anything on the page changes: "MATERIA has no neutron scattering length for Pu, so neutrons cannot be used for this structure. Nothing on the page was changed".
- **R8, project file.** One optional entry, `pageRadiation`, keeps the page's own probe and λ, the typed ones and the hydrogen choice ([PROJECT_FORMAT.md](../PROJECT_FORMAT.md)). It is written only where the rest of the project does not tell them. A project without it opens as before, and a project without a change of radiation is saved as before.

## What users see differently

Corundum with invented intensities, 181 reflections, outlier filter at 2σ. "Kept" is what the filter leaves.

| Case | Before | Now |
| --- | --- | --- |
| Free scale 5, to X-rays and back by hand | 0 kept, scale 0.0058 | 174 kept, scale 5.008 |
| Scale held at 7, to X-rays and back by hand | 0 kept, scale 0.0082 | 174 kept, scale 7 |
| Free scale 5 on neutrons, λ typed 0.8 → 1.1 Å | 174 kept, scale 5.005 | 174 kept, scale 5.008 |
| Neutron page at scale 5, then an X-ray CIF | neutrons, 0 kept, scale 5.000 | X-rays, 174 kept, scale 0.0501, R1 0.7 % |
| Page opened on an X-ray CIF at 0.56 Å, then a bare .hkl | X-rays at 1.54 Å | X-rays at 0.56 Å |
| Neutron page at a typed 1.1 Å, an X-ray CIF without λ, 0.5 Å typed, then a bare .hkl | 0.5 Å | neutrons at 1.1 Å |

Make fits again that were made on data loaded after a detour: look at the omissions, the weights, the probe and the range.

A project saved on X-rays with a magnetic model holds a fit that included the model. If its R factors are not those of its parameters without the model, it opens without that fit, with a notice.

## Not solved here

- Where the model itself is still far from precise data, the filter keeps few reflections at any scale. Fit once with the filter off, or raise its limit.
- Neutron intensities switched to X-rays by hand fit at no scale. In 4 of 1200 invented files the filter then leaves none, where the page before kept 7 to 12 at R1 above 80 %.
- An instrument loaded after the page was opened sets the page's own probe at the next file, unless you set it by hand.
- An X-ray instrument beside an X-ray file is not saved in the project. Opened without that instrument, the page reads a FullProf .int as neutron data.
- A page opened on X-ray data beside a SHELX .ins, saved and opened without the .ins, still gives a bare file the .ins wavelength (before: 1.54 Å).
- As before: with a scale row for the leading batch, the other batch scales can get a wrong ratio when a magnetic model is applied or removed, or when equivalents are merged.
- What is left on the page around a change of radiation is in [LIMITATIONS.md](../LIMITATIONS.md), under Single crystal.
- What was loaded before a project is opened can still reach data loaded after it: the wavelength of a SHELX .ins and the probe of an instrument file, for data that name no radiation.
- `NEUT` in a SHELX .ins is not read: a plain .hkl beside it is taken as X-ray data.
- A magnetic partner file is calculated with the page's radiation, also when its CIF names another wavelength.
- The powder page keeps a magnetic model and the can lines when new powder data are loaded.

## Evidence

- The whole app is run in tests: open a project, go over another page, load new data, save, and compare with a page that never saw a project. Three pages, with and without a detour.
- Each rule has tests in `src/app/singleCrystalRadiation.test.ts`, `src/app/singleCrystalMagneticXray.test.ts` and `src/app/ui/newDataAfterProject.dom.test.ts`. Those for a changed behaviour were seen failing first.
- 1200 invented files, a quarter of them without wrong measurements, each through five changes of radiation. Where the radiation suits the data, the filter never left none if it had left some before this change; without the middle ratio it did in 20 cases.
- 12,000 random steps on the page without a change of radiation: saved project, R factors and calculated F² are the same as before, digit by digit.
- 20,000 random steps with changes of radiation: opening a saved page gives the same F²; X-rays give what the page without a magnetic model gives; a held scale and the omissions are the same after going there and back.
