# CIF wavelengths, beta and missing tensor values

2026-12-26

## Reflection files

The page and `parse_single_crystal_data` now read the full CIF wavelength.
For example, `7.1073e-1` gives 0.71073 Å. The reader rejects `1,54`, nonpositive values and conflicting wavelengths. Equal values can repeat.

The measurement block takes priority. What it does not name, the wavelength or the probe, comes from the blocks without measurements that do not contradict it. If those name both X-rays and neutrons, or one block does, no probe is chosen and a remark says what was assumed. A radiation type that names no probe, such as "spallation source" or "Cu (111) monochromator", counts as none.
A probe item goes before the type, except that a type of neutrons or electrons counts beside a probe item of X-rays.
A reflection loop or a text field containing embedded HKL counts as a measurement.
A placeholder such as `_shelx_hkl_file ?` does not count. The reader ignores listings inside text fields.

With a wavelength, the type or probe selects the scattering factors.
Gamma and free-electron lasers use X-ray scattering. The reader refuses electron radiation.
Without a type or probe, embedded HKL assumes X-rays. A loop assumes neutrons unless the structure supplies a CELL wavelength. Then it assumes X-rays.
Both routes keep the CIF wavelength.

Without a wavelength, a loop uses X-rays at the CELL wavelength if available.
Otherwise it uses neutrons at 1.54 Å. Embedded HKL without a wavelength uses neutrons at 1.54 Å.
When only the probe or only the wavelength is known, the page and the MCP tool’s `note` explain what was used.

`src/parsers/detectFormat.ts` is unchanged from `61643cd3`.
The detector classifies the test profile as powder even with a reflection list present.

## Structure files

The reader treats `beta` and `betaani` like an omitted displacement type.
It prefers complete nonzero tensors in U, B, beta order, then partial nonzero tensors in the same order. A row of zeros does not replace U_iso or B_iso, unless the atom's type says that it is anisotropic.
It divides beta and its uncertainty by 2π² a*ᵢ a*ⱼ to obtain U and its uncertainty.

Columns of the same tensor kind in separate loops stop the read, also when the loops repeat each other.
A missing diagonal in the selected tensor also stops the read.
Missing cross terms become zero. The notes group them by atom.
The beta conversion list and the cross-term list each show up to six atoms and count the rest.

Saved projects keep their values. Reload affected files to apply the corrections.

## Checks

- On `0f578400`, all 12 new tests failed. After two reviews, 5 and 6 more tests failed first. They pass now.
- 1,577 tests pass and 178 are skipped, in the parser, tool and Copilot folders and the tests of the loader and the crystal page. TypeScript and ESLint pass.
- Every CIF, mCIF and reflection file in the repository gives the same structure, dataset and notes as on `61643cd3`, digit by digit.
- The two updated agent snapshots cover `set_radiation`.
