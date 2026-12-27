# CIF wavelengths, beta and missing tensor values

2026-12-26

## Reflection files

The page and `parse_single_crystal_data` now read the full CIF wavelength.
For example, `7.1073e-1` gives 0.71073 Å. The reader rejects `1,54`, nonpositive values and conflicting wavelengths. Equal values can repeat.

The measurement block takes priority. What it does not name, the wavelength or the probe, comes from the blocks without measurements that do not contradict it. If those name both X-rays and neutrons, or one block does, no probe is chosen and a remark says what was assumed. A radiation type that names no probe, such as "spallation source" or "Cu (111) monochromator", counts as none.
A probe item takes priority over the type. A neutron or electron type overrides a single X-ray probe. If one item names neutrons and the other names electrons, the reader reports both and assumes neutrons.
A reflection loop or a text field containing embedded HKL counts as a measurement.
A placeholder such as `_shelx_hkl_file ?` does not count. The reader ignores listings inside text fields.

With a wavelength, the type or probe selects the scattering factors.
Gamma and free-electron lasers use X-ray scattering. The reader refuses electron radiation.
Without a type or probe, embedded HKL assumes X-rays. A loop assumes neutrons unless the structure supplies a CELL wavelength. Then it assumes X-rays.
Both routes keep the CIF wavelength.

A CIF that names X-rays but no wavelength opens as X-rays (until this change: neutrons at 1.54 Å). A loop takes the CELL wavelength if the structure file gave one. Else the wavelength is assumed: that of the tube the CIF names (Cr, Fe, Co, Cu, Ga, Mo, Ag or In Kα), or 0.71073 Å. A line says which. One Fe on a sixfold axis with U = 0.03 Å², a = 5 Å, and a file that says "Mo Kα": F²(100) was 83.8 and is 517.1; F²(300) was 50.6 and is 139.7.
A CIF that names neutrons but no wavelength opens as neutrons at 1.54 Å, also beside a structure file with a CELL wavelength.
With neither, a loop uses X-rays at the CELL wavelength if available, else neutrons at 1.54 Å. Embedded HKL uses neutrons at 1.54 Å.
Where a CIF names electrons beside one other probe, that one is assumed.
When only the probe or only the wavelength is known, the page and the MCP tool’s `note` explain what was used.

`src/parsers/detectFormat.ts` is unchanged from `61643cd3`.
The detector classifies the test profile as powder even with a reflection list present.

## Structure files

The reader treats `beta` and `betaani` like an omitted displacement type.
It prefers complete nonzero tensors in U, B, beta order, then partial nonzero tensors in the same order. Only `Uani` keeps an all-zero U row in place of U_iso or B_iso.
It divides beta and its uncertainty by 2π² a*ᵢ a*ⱼ to obtain U and its uncertainty.

Columns of the same tensor kind in separate loops stop the read, also when the loops repeat each other.
A missing diagonal in the selected tensor also stops the read.
A missing cross term is read as the site's symmetry asks, where the symmetry fixes it from the values the file gives: on a threefold or sixfold axis along c, U12 is half of U22. Where the symmetry leaves it open, it becomes zero. The notes group both by atom, in the file's own unit: "Fe1 U_12 is missing: read as 0.015, as the site's symmetry asks."
For Fe on a sixfold axis with U11 = U22 = U33 = 0.03 Å² (neutrons, a = 5 Å), F²(3 0 0) and F²(3 −3 0) are both 50.58. With U12 = 0 they would be 50.58 and 28.65.
The beta conversion list and the cross-term list each show up to six atoms and count the rest.

Saved projects keep their values. Reload affected files to apply the corrections.

## Checks

- Each corrected behaviour has a test that was seen failing first; 22 of them came with the last round (X-rays without a wavelength, missing cross terms).
- The rule for missing cross terms was checked against tensors averaged over the site symmetry: 11 groups, 21,672 cases, no difference.
- The tests of the parser, crystal, tool and Copilot folders, the loader and the crystal page pass. TypeScript and ESLint pass.
- Every CIF, mCIF and reflection file in the repository gives the same structure, dataset and notes as on `61643cd3`, digit by digit.
- The two updated agent snapshots cover `set_radiation`.
