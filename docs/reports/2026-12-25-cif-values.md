# CIF values read in full, or refused

2026-12-25

## What was wrong

Three ways the CIF reader changed a structure and said nothing:
1. A value was read only up to its first odd character: `1/3` became 1, `5,431` became 5, `1.5D-2` became 1.5.
2. Anisotropic U was dropped when the atom had no `adp_type`.
3. Anisotropic B was not read at all.

## What changed

The owner chose "read what is clear, refuse the rest" (2026-12-25).

- Fractions (`1/3`, `-1/3`) and Fortran exponents (`1.5D-2`) are read in full. The note lists only values used in the structure. Unused values are still checked.
- Anything else that is not a CIF number is refused by name: `_cell_length_a "5,431" is not a CIF number`. This covers `1.234,5`, `0.25x`, `1/0`, `2/3(1)`, `Infinity`, `0x10` and `1e400`.
- Values with brackets read as before, including `0.25(?)` and `5.431(0.002)`.
- An atom typed isotropic stays isotropic. Six missing cells (`?` or `.`) count as no row.
- For `Uani`, `Bani` or no type, the reader takes the first complete tensor with at least one nonzero value. It tries U before B and divides B by 8π² to get U.
- If neither qualifies, only `Uani` can still use its U row. It keeps an all-zero U row and fills missing cells with zero. If no row is used, the atom keeps its U_iso or B_iso.

## What moves

(neutrons; the hand value is the truth in the tests)

| | old | new | by hand |
|---|---|---|---|
| Mg at (1/3, 2/3, 1/4), F²(100) | 115.56 | 28.89 | 28.89 |
| Fe, U = 0.05, 0.02, 0.01 Å² without a type, a = 5 Å, F²(300) | 89.30 | 43.88 | 43.88 |
| same, F²(030) | 89.30 | 67.21 | 67.21 |
| same, F²(003) | 89.30 | 77.47 | 77.47 |

A file with a value like `5,431` used to load with a wrong number and is now refused.

## What users see besides

- On the PDF page, a local structure, parent or mode CIF that cannot be read now says so in the notice bar. Before, only the console had it. A parent or mode CIF that is read but does not fit the loaded structure still speaks only in the console. A good load clears the notice bar.
- The MCP tool `parse_structure` returns the reading note in `notes`.

## Evidence

- On main, 58 of the original 128 tests failed. Here 125 tests pass in `cif.test.ts`, `modeCif.test.ts` and `tools.test.ts`. Ten are skipped because they need data files outside the repository.
- All 8 CIF and mCIF files match `9a559af8` exactly through both readers. For two magnetic files the ordinary reader still asks for a space group. The results also match with P 1 selected.
- Type checking and lint on the changed source files pass. The full suite was not run locally.
- Validation: its pinned results were not rerun for this change.

## Not done

- A partial U row is used only for `Uani` when there is no complete, nonzero B row. Partial and all-zero B rows are never used. See [the next day's change to partial rows and beta tensors](./2026-12-26-cif-wavelength-beta.md).
- ISODISTORT mode amplitudes and formulas use their own number reader (`num` in `src/parsers/modeCif.ts`). It reads `1/2/3` as 0.5.
- A project saved from such a CIF keeps the old values. It does not hold the CIF, so MATERIA cannot detect this. The changelog says to load the CIF again.
- Whole-number fields (space-group number, disorder group, multiplicity, ids in mode CIFs) are still read up to the first odd character. That is not part of this change.
