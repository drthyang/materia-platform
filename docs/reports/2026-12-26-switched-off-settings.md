# What was switched off stays off after reopening

2026-12-26

## What was wrong

A crystal file can bring its own weighting scheme, extinction model, twin laws, distance restraints and riding hydrogens.
Switched off on the single-crystal page, saved and opened again, all five came back on, without a message.
Undo, redo and going back to a history step brought them back in the same way.
The page then showed another agreement, and the next fit used settings the user had turned off.

## What changed

A saved project holds each of these when it is on. When one is missing, the page took the file's again. Now a missing one is off.
The project format does not change. Files of v0.5.0 and later hold these entries in the same way, so projects already saved open correctly too.

## What moves

The bundled pyridyl crystal with all five from the file, all switched off, saved and opened, no fit:

| | before saving | reopened, old | reopened, new |
|---|---:|---:|---:|
| wR2 | 0.3377 | 0.4309 | 0.3377 |
| GooF | 8.253 | 1.684 | 8.253 |

A project where nothing was switched off opens as before.

## Evidence

- Seven new tests: one for each setting, one for the agreement, one for undo and history. All seven fail on main and pass here. The first five also check that the other four settings and the parameter rows stay as saved.
- None of the 16 single-crystal project files in the repository lacks a setting that its data or structure brings.

## Not done

A project that was reopened and saved again with the old version holds the settings as on. MATERIA cannot tell this from a choice. Look at the five settings in such a project.
