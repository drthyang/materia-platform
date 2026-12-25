# CIF values read in full, or refused

2026-12-25

## What was wrong

Three ways the CIF reader changed a structure and said nothing:
1. A value was read only up to its first odd character: `1/3` became 1, `5,431` became 5, `1.5D-2` became 1.5.
2. Anisotropic U was dropped when the atom had no `adp_type`.
3. Anisotropic B was not read at all.

## What changed

The owner chose "read what is clear, refuse the rest" (2026-12-25).

- A fraction (`1/3`, `-1/3`) or a Fortran exponent (`1.5D-2`) is read in full, and the page says so: "Read Fe1 1/3 as 0.33333."
- Anything else that is not a CIF number is refused by name: `_cell_length_a "5,431" is not a CIF number`. This covers `1.234,5`, `0.25x`, `1/0`, `2/3(1)`, `Infinity`, `0x10` and `1e400`.
- Values with brackets read as before, including `0.25(?)` and `5.431(0.002)`.
- U without a type is used. B is converted, U = B/8π², also under type `Uani` when the atom has no U row. U is preferred where both are given.
- A row of zeros without a type is taken as a placeholder, and the atom keeps its U_iso. An atom typed isotropic stays isotropic.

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

- On the PDF page, a local structure, parent or mode CIF that is refused now says so in the notice bar. Before, only the console had it.
- The MCP tool `parse_structure` returns the reading note in `notes`.

## Evidence

- 42 of the 111 tests in the three test files fail on main. Here 101 pass and 10 are skipped, because they need data files that are not in the repository.
- All 8 CIF and mCIF files in the repository give the same result as on main, through both readers.
- Type check passes. Lint gives no error on the changed folders. The full test suite was not run locally; CI runs it.
- Validation: its pinned results were not rerun for this change.

## Not done

- A project saved from such a CIF keeps the old values. It does not hold the CIF, so MATERIA cannot detect this. The changelog says to load the CIF again.
- Whole-number fields (space-group number, disorder group, multiplicity, ids in mode CIFs) are still read up to the first odd character. That is not part of this change.
