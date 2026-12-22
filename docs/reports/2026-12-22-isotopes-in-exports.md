# Isotopes and charges in the exports

2026-12-22 · CIF, mCIF, mode CIF, GSAS-II and FullProf bundles

## What a user saw

Every writer gave an atom's element and nothing else. MATERIA reads an isotope from a CIF
("2H", "57Fe3+") and fits with it, but its own file, read back, had lost it. One atom at the
origin, neutron |F|² = b² (fm²), written as a CIF and read back:

| Site | b, Sears 1992 (fm) | \|F\|² | Read back before | Now |
| --- | --- | --- | --- | --- |
| ²H | 6.671 | 44.50 | 13.98 | 44.50 |
| ⁷Li | −2.22 | 4.93 | 3.61 | 4.93 |
| ¹¹B | 6.65 | 44.22 | 28.14 | 44.22 |
| ⁶²Ni | −8.7 | 75.69 | 106.09 | 75.69 |
| natural Ni | 10.3 | 106.09 | 106.09 | 106.09 |

The oxidation state went too. It does not change |F|², but it chooses the magnetic ion:
Fe³⁺ came back as an iron without a charge, which gets Fe²⁺'s form factor.

## How each format names them now

| Format | Isotope | Charge | Not held |
| --- | --- | --- | --- |
| CIF, mCIF | `D` for ²H; the others in `_materia_site_species` ("7Li1+"), with the element in the type symbol | `Fe3+` | another program reads the natural element |
| Mode CIF | the same | in `_materia_site_species` | the same |
| GSAS-II bundle | `D`; the others set by `build_gpx.py` in the phase's `General['Isotope']` | `Fe3+` in the CIF; X-ray data: `Fe` | two isotopes of one atom type in a phase |
| FullProf bundle | an additional scattering factor with the fit's length: `LI7 -0.22200 0.00000 0` | no: a `.pcr` of the nuclear structure has no place for it | the imaginary part of an absorbing isotope |
| PDFgui bundle | was right: the fit's lengths; its CIF as above | as above | unchanged |

**Why not "7Li" in the type symbol**, which MATERIA reads. The CIF core dictionary allows any
character "with the additional proviso that digits designate an oxidation state and must be
followed by a + or - character", and has no item for a mass number. GSAS-II's reader looks the
symbol up in its table of elements and takes what it does not find for hydrogen.

**X-ray data.** X-rays see the element, and MATERIA's form factors are of neutral atoms.
GSAS-II has form factors of ions and would take Fe³⁺'s for `Fe3+`, which the fit did not; so
the bundles of X-ray data name neutral atoms. No X-ray number changes.

**Who is told.** The notice bar of the page, for a CIF: "“x.cif” names an isotope: Li1 (7Li).
CIF has no item for it, so it is in MATERIA's own (_materia_site_species): another program
reads the natural element." For a bundle, what the program cannot hold, also in the README
and in `notes` of MCP's `export_bundle`.

## Sources

- CIF: the core dictionary, `_atom_type_symbol`.
- GSAS-II: its package (gsas2main 5851), read, not run: `G2phase_CIF.py`, `GSASIIElem.py`
  (`FixValence`, `GetAtomInfo`, `SetupGeneral`, `GetBLtable`), `atmdata.py`. Its lengths are
  its own: ⁷Li −2.28 fm where Sears gives −2.22, ²H 6.681 for 6.671.
- FullProf: the manual could not be opened from the machine this was written on. The line
  (NAM, DFP, DFPP, ITY; `Nsc` of them; b in DFP; DFPP not used for neutrons; ITY = 0 for a
  length alone) and its place are from excerpts of it that a web search gave, and the unit,
  10⁻¹² cm, from another program's documentation (rietx, "LI7 -0.222 0.0 0").

## Evidence

- `core/export/isotopes.test.ts`, 24 tests, and one in `modeCif.test.ts`: every row of the first
  table, both bundles, the mCIF at k = 0 and (½, 0, 0), and natural elements, whose bundles
  carry no word of isotopes.
- The isotope lines of `build_gpx.py` were run once on a phase shaped as GSAS-II's.

**Not checked: a run of GSAS-II or FullProf.** The first `.pcr` with an isotope should be opened
in FullProf, and the b it prints compared with the README's.

## What changes for users

**Export again** the CIF or bundle of a structure with isotopes or charges, and load the new
CIF where the old one was read back. A project file kept both, and is right.

## Not done

- A CIF that names an atom `D` cannot be fitted to X-ray data: the X-ray table has no D. As
  before. MATERIA's own files are read back as H with isotope 2, which can.
- An oxidation state of 0 is not written, as it is not read ("Fe0+").
