# The magnetic file's k against the panel's

Task 033, found by #276's fresh reviewer; the owner's rule of 2026-12-22: an untyped panel
k takes the magnetic file's; a typed one that differs refuses the fit and the combined
export.

## What changed

- **The page** (`app/intExport.ts` `supercellK`, used by the supercell fit and the combined
  `_ALL_magcell.int`): the panel's k where it is typed, the file's where it is not (as the
  panel already filled an empty one); refused, with the reason, where a typed k is not the
  file's. On `main` the fit and the combined file used the panel's, under a warning.
- **The merge itself** (`core/magnetic/magneticSupercell.ts` `mergeToMagneticSupercell`,
  which the page's fit, its combined file and MCP's `merge_magnetic_supercell` all go
  through): a k that is not the one the magnetic file gives is refused. On `main` the
  file's fundamentals were placed at the other k's nodes, silently.
- The `_mag` file of the pair export already wrote the file's k (#276): unchanged.

## Model-visible text, word for word

- The panel's refusal (the fit and the combined file): "The magnetic file gives k =
  (0, 0, 0.5); the panel has (0, 0, 0.25). The fit and the combined file need one k: type
  the file's in the panel, or clear the panel to take it."
- The panel's line while they differ (it said "… The fit and the combined file use the
  panel's."): "The magnetic file gives k = (…); the panel has (…). The fit and the combined
  file are refused until the two agree."
- The merge's refusal (MCP, and the page's paths behind the panel's check): "The magnetic
  file gives k = (0, 0, 0.5), and the supercell was asked for k = (0, 0, 0.25): its
  reflections are satellites of the file's k. Build the supercell for that k."
- No k typed and none in the file (unchanged words, the constant moved to `intExport.ts`):
  "Type the three components of the propagation vector k, as fractions (1/4) or decimals."

## Evidence

`app/magneticFileK.test.ts` (CI runs it); both tests fail on `main` d6bf1d56 (the page's
choice of k given a stand-in that does as `main`'s page did):

| Claim | On `main` |
| --- | --- |
| Untyped: the file's k; typed and the same: it; typed and another: refused; neither: asked for | the typed other k taken |
| The merge, MCP's `merge_magnetic_supercell` and the page's supercell fit (`magneticSupercellOf`) refuse a k not the file's; the file's k merges as before | accepted, the fundamentals placed at the other k |

## Checks

Whole-project `npx tsc -b --noEmit` 0 and `npm run lint` 0. 116 related test files
(supercell, FullProf `.int`, MCP, magnetic, single crystal): 1026 passed, 0 failed. The full
suite runs on CI.

## Not checked

- Not opened in the app.
- A k equal to the file's up to a reciprocal lattice vector or its opposite is refused as
  another k (the panel's existing comparison, to 10⁻⁶).
