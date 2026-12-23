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

| Format | Isotope | Charge | Not held, and said |
| --- | --- | --- | --- |
| CIF, mCIF of neutron data | `D` for ²H; the others in `_materia_site_species` ("7Li1+"), with the element in the type symbol and the length in `_atom_type_scat_length_neutron` | `Fe3+` | another program reads the natural element, unless it takes the length |
| CIF of X-ray data | in `_materia_site_species`; ²H is `H` | the same; `Fe` in the type symbol | another program reads the neutral element |
| Mode CIF | as in a CIF | in `_materia_site_species` | the same |
| GSAS-II bundle | `D`; the others set by `build_gpx.py` in the phase's `General['Isotope']` | as in a CIF | two isotopes of one atom type in a phase; an isotope GSAS-II has no length for (²⁰⁸Pb); its own length where it differs |
| FullProf bundle | an additional scattering factor with the fit's length: `LI7 -0.22200 0.00000 0` | no | the charges; the imaginary part of an absorbing isotope |
| PDFgui bundle | the fit's lengths in the PDFfit2 script; its CIFs as above | its CIFs as above | the `.stru` and PDFgui's project name the element alone |

A charge that is not a whole number is written in none of them, and that is said too.

**Why not "7Li" in the type symbol**, which MATERIA reads. The CIF core dictionary allows any
character "with the additional proviso that digits designate an oxidation state and must be
followed by a + or - character", and has no item for a mass number. GSAS-II's reader looks the
symbol up in its table of elements and takes what it does not find for hydrogen.

**X-ray data: neutral atoms** (the owner's decision D-36). X-rays see the element, and
MATERIA's form factors are of neutral atoms. GSAS-II has form factors of ions and takes Fe³⁺'s
for `Fe3+`, which the fit did not: 20.61 for 21.21 electrons at sinθ/λ = 1/6 (the review's
numbers). No X-ray intensity of MATERIA changes.

**The file changed by hand.** The type symbol always decides the element and the charge.
MATERIA's loop adds the isotope, only where it names the same element. Where it says another
element or charge it is ignored for those, and the load says so in one line: "Fe1: MATERIA's own
item says 57Fe2+, the type symbol Fe3+; read by the type symbol." (the notice bar; `notes` of
MCP's `parse_structure`). "?" and "." say nothing.

One charge is the loop's to say: beside X-ray data and in a mode CIF the symbol is neutral
**by our own writing** (D-36), and no other place in the file has the charge. Such a file says so
in one line, `_materia_species_symbols_neutral yes` (the owner's decision D-90, 2026-12-23), and
only there is the loop's charge believed, beside a bare symbol: a written charge decides, `Fe0+`
too (D-136). No neutron CIF and no mCIF
has the line: ⁵⁷Fe with its item changed to `57Fe3+` stays without a charge, and the load says so.
A file of X-ray data without the line reads as neutral too.

**Who is told.** The notice bar of the page, for a CIF: "“x.cif” names an isotope: Li1 (7Li).
CIF has no item for it, so it is in MATERIA's own (_materia_site_species): another program
reads the natural element, unless it takes the length in _atom_type_scat_length_neutron." For a bundle, what the program cannot hold, also in the README
and in `notes` of MCP's `export_bundle`.

## Sources

- CIF: the core dictionary, `_atom_type_symbol`.
- GSAS-II: its package (gsas2main 5851), read, not run: `G2phase_CIF.py`, `GSASIIElem.py`
  (`FixValence`, `GetAtomInfo`, `SetupGeneral`, `GetBLtable`), `atmdata.py`. Its lengths are
  its own: ⁷Li −2.28 fm where Sears gives −2.22, ⁶Li 2.27 for 2.0, ²H 6.681 for 6.671. **They
  cannot be set from outside**: `GetBLtable`, which the fit calls, reads `atmdata.AtmBlens`, not
  the project's `General['Isotopes']` (the same on GitHub's main, 2026-12-22). Ten isotopes
  (¹¹³Cd, ¹⁴⁹Sm, ¹⁵¹Eu, ¹⁵⁵Gd, ¹⁵⁷Gd, ¹⁶⁷Er, ¹⁶⁸Yb, ¹⁷⁶Lu, ²³⁹Pu, ²⁴⁰Pu) have `SL` 0 there beside a
  resonance formula, `BW-LS`; by `BlenResCW` ¹⁵¹Eu is 5.99 + 1.95i fm at 1.5 Å (Sears 6.13,
  2.53), not 0. A length written into `SL` would be added to it.
  **The owner's decision D-66 (2026-12-23): accept GSAS-II's own lengths, and note the differences.**
- FullProf: the manual could not be opened from the machine this was written on. The line
  (NAM, DFP, DFPP, ITY; `Nsc` of them; b in DFP; DFPP not used for neutrons; ITY = 0 for a
  length alone) and its place are from excerpts of it that a web search gave, and the unit,
  10⁻¹² cm, from another program's documentation (rietx, "LI7 -0.222 0.0 0"). Its pull
  request 568 reports runs of FullProf 8.20: that line works; `LI7` without the line is the
  natural element, silently; a name of five characters stops it. So a shortened name starts
  with Q, X, Z or J, which begin no one-letter symbol: ¹⁶⁰Gd is `Q160`, not `G160`, ¹¹³Cd is
  not `C113`, and the README says which is which. The manual's own rule for these names could
  not be read from here.

## Evidence

- `core/export/isotopes.test.ts`, 66 tests, and one in `modeCif.test.ts`: every row of the first
  table, both bundles, the mCIF at k = 0 and (½, 0, 0), and natural elements, whose bundles
  carry no word of isotopes.
- The isotope lines of `build_gpx.py` were run once on a phase shaped as GSAS-II's: they set ⁷Li,
  ¹⁵¹Eu and ⁶²Ni, printed the first two lengths, and warned on ²⁰⁸Pb and on ¹⁰B with ¹¹B.

**Not checked: a run of GSAS-II or FullProf.** The first `.pcr` with an isotope should be opened
in FullProf, and the b it prints compared with the README's.

## What changes for users

**Export again** the CIF or bundle of a structure with isotopes or charges, and load the new
CIF where the old one was read back. A project file kept both, and is right.

## Not done

- A CIF that names an atom `D` cannot be fitted to X-ray data: the X-ray table has no D. As
  before. MATERIA's own files are read back as H with isotope 2, which can.
- An oxidation state of 0 is not written, as it is not read ("Fe0+").
