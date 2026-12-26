# CIF wavelengths, beta and missing tensor values

2026-12-26

## What was wrong

A reflection CIF could give a wavelength of `7.1073e-1` and MATERIA would use 7.1073 Å. It read `1,54` as 1 Å.
The structure reader skipped beta tensors. It could drop a partial tensor or put zero on a missing diagonal.

## What changed

- The reader takes the wavelength, radiation type and probe from CIF items or loops in the measurement's block. It skips tags inside text fields. It reads quotes, fractions, exponents and uncertainties as for the cell.
- A wavelength must be positive. Several different wavelengths stop the read and the error lists them. Repeats are fine. A missing item, `?` or `.` names no wavelength.
- For each anisotropic or untyped atom, the reader tries complete nonzero rows in order of U, B, beta. Then it tries partial rows in that order. Six missing values count as no row. The rules for isotropic atoms and all-zero rows stay the same.
- The reader divides beta and its uncertainty by 2π² a*ᵢ a*ⱼ to get U and its uncertainty. The reciprocal lengths are in Å⁻¹.
- In the chosen row a missing 11, 22 or 33 stops the read. A missing 12, 13 or 23 becomes zero. This also holds when a whole column is absent.

## What moves

One Fe at the origin in a triclinic cell, measured with neutrons. For (1 2 −1) the beta exponent is −0.088. The test uses (9.45 exp(−0.088))² directly.

| | old | new | by hand |
|---|---:|---:|---:|
| F²(3 0 0) | 89.30 | 52.04 | 52.04 |
| F²(1 2 −1) | 89.30 | 74.89 | 74.89 |
| F²(−2 1 3) | 89.30 | 55.26 | 55.26 |
| F²(1 1 1) | 89.30 | 78.89 | 78.89 |

A reflection loop (`.fcf`, or a `.cif` with one) that names its wavelength used to load as neutron at 1.54 Å, or as X-ray at the structure file's CELL wavelength. It now loads with its own radiation and wavelength. A fit of such a file therefore changes: the scattering factors are those of X-rays when the file says X-rays. A CIF that names a wavelength and neither type nor probe is taken as X-ray, as embedded data were before.

## What users see besides

The page notice and the MCP error name the item and, for a tensor, the atom. Notes name the atoms converted from beta and each value set to zero.
The page and `parse_single_crystal_data` read both reflection loops and embedded HKL data. The tool reports `shelx-cif` for the latter.

## Evidence

- On `61643cd3`, 35 tests failed in the seven changed test files. With the fix, 368 passed in 13 files. Ten needed local data and were skipped.
- All eight bundled CIF and mCIF files gave identical results through the ordinary and magnetic readers, with default settings and with P 1 requested. The same space-group errors remain.
- Type checking and lint on the changed source files passed. The full suite and pinned validation were not run.

## Not done

A file that lists Cu Kα1 and Kα2 as two wavelengths is refused, since MATERIA takes one wavelength for a crystal. Keep one of them, or the weighted mean, in the file.

Saved projects keep their old values. Load the files again to correct them.
