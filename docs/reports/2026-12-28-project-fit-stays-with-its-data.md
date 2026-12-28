# A project's fit stays with its own data

2026-12-28

## What was wrong

Open a crystal project, load a powder or PDF file, then load new reflections. The new reflections showed the old project's fit, with its omissions and weights, and nothing was said. New PDF data after a powder or crystal file got the old PDF fit and range in the same way.

It also happened without another file in between, when the project's data had been loaded before its structure. Such data carry another internal name, so the page opened anew on the next file and took the saved page again.

## What changed

A saved page now goes only to the data it was saved with (`App.tsx`). Any other data open a fresh page.

New reflections still take two things from the project, exactly as before: its probe and a wavelength typed on its page. This is on purpose. Which probe a file should get is a separate change.

## What no longer comes along

A run of the app before and after the change, with invented data: a project with every setting below, a powder file, then new reflections.

| | before | now | without a project, before and now |
|---|---|---|---|
| fit, omissions, weights | the old ones | none | none (no omission was set) |
| refined positions (24 rows) | the old ones | as in the structure | as in the structure |
| anisotropic atoms | kept | isotropic, as in the structure | the same |
| twin law, distance restraint, riding hydrogens | kept | none | none |
| outlier filter, merging, resolution range, extinction model | kept | the defaults | the defaults |
| magnetic model | kept | none | not run |
| probe, typed wavelength | the project's | the project's | the file's or the instrument's (not part of this run) |

Riding rules and restraints that are written in the structure itself are read from it on every fresh page; that was not run here.

The same settings are gone when the project's data were loaded before its structure and new reflections are loaded directly. New PDF data no longer get the old cell and positions either.

**New data loaded directly on the open project** work as before this change, except when the project's data were loaded before its structure (then the table holds):

- New reflections keep the project's model, refined values and every setting in the table, its weights too. They lose the fit and the omissions, the magnetic partner file, and the scale of a batch that the new file does not have. The scale of a batch that it does have stays.
- New PDF data keep the anisotropic atoms, the magnetic model and the boxcar settings. They lose the fit, and the refined cell, positions and scale start again from the structure. The range goes back to the new file's own, except when that is the same as the range the page opened with: then a range set on the page since stays.

**Can Back bring them back?** Not once the new reflections are loaded: they start a new history, before this change too. Changes made after the project was last saved are then gone from the page. What works:

- On the powder page, before loading the reflections, Back returns to the project. Save the project first: a value typed on the page but not saved may not come back (a typed scale did not, before this change too; saved first, it did).
- New reflections loaded there count as loaded directly on the open project (above): they keep the model and settings if the project's data were loaded after its structure. If they were loaded before it, the table holds.
- Otherwise, open the project file again.

So a user who relied on the old behaviour to carry a refined model to a new file through another page now starts from the structure.

## Evidence

`src/app/ui/newDataAfterProject.dom.test.ts` works the app itself and reads the project it saves.

- 45 tests pass. With the two conditions in `App.tsx` taken out, 35 of them fail; the other 10 hold what must not change.
- One of them holds the table above: a crystal project with every setting in it changed, a powder file, then new reflections. The project the app then saves has none of these settings, and still has the probe and the typed wavelength. It uses a smaller invented crystal than the run behind the table, so 15 position rows move there, not 24.
- 24 of them are the probe and the wavelength: 4 kinds of project (X-rays or neutrons, wavelength from the file or typed), 3 new files (bare hkl, X-ray CIF, neutron CIF), with and without a neutron instrument. The expected values are the ones measured before the change.
- New data under the same file name as the project's also open a fresh page, and the typed wavelength also goes along over a PDF file and when the project's data were loaded before its structure.
- The project's own data keep their page. The saved workspace is identical before and after the change on opening, Save, Back, Forward and loading another structure, for a crystal and a PDF project, and on adding a magnetic partner file to the crystal one.

## Not done

- **The page could say the wrong probe.** A neutron CIF on a page set to X-rays was announced as neutron data and calculated as X-rays. The next change made the page say so in a line of its own, and also say when new data start from the structure (`2026-12-28-say-the-page-probe.md`).
- **A file's own probe is not used** when a project was open before (piece 6). Until then, check the probe after loading new reflections.
- Of a PDF project after another page, only the fit, the range, the cell and the positions were looked at. When its range stays on direct loading was run on the page's model, not in the app.
- **A fit still running when another file is loaded lands on the new data**, on the crystal and the powder page. This was found in review and was so before the change; it gets its own fix.
- **The supercell panel keeps its old wR after another magnetic file is loaded.** One reviewer saw this, also without the change; it was not repeated.

The project file format does not change.
