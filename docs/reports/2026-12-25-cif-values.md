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
- Six missing cells (`?` or `.`) count as no tensor. With no tensor the atom keeps its U_iso or B_iso. An atom typed isotropic stays isotropic.
- B is converted to U by dividing by 8π². When both tensors are complete, U is preferred unless U is all zero and B is nonzero.
- Without a type, only a complete, nonzero tensor is used. A site typed `Uani` or `Bani` keeps a lone zero tensor.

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

- 58 of the 128 tests in the three test files fail on main. Here 118 pass and 10 are skipped, because they need data files that are not in the repository.
- All 8 CIF and mCIF files match `9a559af8` exactly through both readers. For two magnetic files the ordinary reader still asks for a space group. The results also match with P 1 selected.
- Type checking and lint on the changed source files pass. The full suite was not run locally.
- Validation: its pinned results were not rerun for this change.

## Not done

- An anisotropic row with only some of its six cells missing is read as on main: under type `Uani` a missing cell becomes 0, otherwise the row is not used. Beta tensors are still not read. The owner decides on both separately.
- A project saved from such a CIF keeps the old values. It does not hold the CIF, so MATERIA cannot detect this. The changelog says to load the CIF again.
- Whole-number fields (space-group number, disorder group, multiplicity, ids in mode CIFs) are still read up to the first odd character. That is not part of this change.
