# 2026-12-21 · FullProf `.int`: F, and satellites

## What changed, and why

**1. A file that lists F was read as F².** Line 3 of a `.int` is `wavelength
Itypdata Ipow`. FullProf's manual (July 2001, "CODFILn.hkl, CODFIL.int or
HKLn.hkl"): `Itypdata` 0 is F² and σ(F²); 1 is F and σ(F), which "are transformed
internally" to F². The reader returned the flag and no caller looked at it.

| Line 3 | Meaning (manual) | Before | Now |
| --- | --- | --- | --- |
| `Itypdata` 0 | F², σ(F²) | read | the same, bit for bit |
| `Itypdata` 1 | F, σ(F) | taken for F² | F² = F·F, σ(F²) = 2·max(\|F\|, σ)·σ; the page says so |
| `Itypdata` other | not listed | taken for F² | refused by name |
| `Ipow` 1 | twinned; Gobs < 0 adds to the next positive row | each row a reflection | a file with such a row refused, as HKLF 5 is; else read |
| `Ipow` 2 | powder sums Σ j·Lp·F² | taken for F² | refused by name |
| `Ipow` other | not listed | taken for F² | refused by name |

The manual gives no rule for σ or for a weak or negative F. The rule here: 2|F|σ(F)
goes to 0 with F and would give the weakest reflections the largest weights, so
it is held at 2σ(F)² below |F| = σ(F) (the exact value for a Gaussian F of 0 is
√2·σ²). A negative F is squared like any other, and the page counts them.

The conversion is in the reader, so the page, its magnetic partner file and the
MCP tool have it. The other readers: a `.fcf` loop of F was squared already, but a
reflection with F = 0 came out with σ = 0, no error at all; it has the same rule
now. GSAS-II lists and TOPAZ files hold F² by their format. A SHELX file of F
(HKLF 3) is refused when the instructions are loaded with it; a bare `.hkl` or
`h k l I σ` list does not say.

**2. Satellites lost their index in an export.** The writer rounded h, k, l:
(1, 0, ½) went out as (1, 0, 1). It now writes fundamental + propagation vector
through the format's fourth integer, each component of k in (−½, ½]. k and −k are
two vectors; k = (0, 0, 0) is listed when whole indices are there too, as the
manual asks. H + k gives the index back to 1e-10.

- **Reading**: a file with a k list is loaded at H + k. The list was dropped before,
  and its satellites fitted at H. In the magnetic partner, whose panel fits one k,
  the rows stay fundamentals of the file's first k; a row at −k becomes its Friedel
  opposite at +k, whose magnetic intensity is the same; a second k is refused.
- **The pair**: `_mag` is written at the k the magnetic file gives, else at the panel's,
  and the page says which (round 1).
- **Refused, never rounded**: more than 24 vectors (the reader's limit; indices as
  measured, not from k), a format without the column, a vector number without its
  vector, and the FullProf and GSAS-II bundles, whose model has no k (the GSAS-II
  `.hkl` rounded as well).

## Review round 1

1. **The k of a loaded magnetic file was lost**, and the export wrote the panel's, at
   first (1/4, 0, 1/4). The file's k stays with the reflections (`propagation`, an
   optional field of the project file) and is what the export writes. It fills an empty
   panel; a k typed there stays, and the panel says that the two differ. A new page has
   no k until one is typed. With neither, the export is refused.
2. **Line 3** is read as Fortran's free format reads it: commas, `1.5d0`, `2*0`, blank and
   `!` lines before it. One that gives no wavelength or flags is refused by name; it
   was passed over, and F read as F². Without `Itypdata`, or without the line, the file is
   read as F², as before, and the page says that the file does not say.
3. **The k list** goes by the numbers its lines give, in any order. A list a line short, a
   number twice or a vector that is no three numbers is refused.
4. **σ was lost in f8.2 columns**: 0.034(0.002) was written 0.03 0.00. Without a format of the
   caller's, the columns have the decimals that keep σ to 10 % and F² to a tenth of σ;
   a caller's format that does not is refused. f8.2 is kept where it holds the data.
5. **F above 316** gave F² too wide for f8.2, and no file: as 4.
6. **Twinned data (`Ipow` 1) with several `cod` values** are refused: the manual's example
   uses them for the domains.
7. **The σ of a weak F is MATERIA's own rule**, and the page, the report, `get_state` and the MCP
   note say so. The dataset keeps that its file listed F (`squaredFrom`, optional in the
   project file), so a project saved from now on knows it. A `.fcf` loop of F has the
   same words.

## Review round 2 (the last)

Each case of both reviewers and the coordinator, run again at this head with their own
scripts (the coordinator's recreated from the copy read before it was removed):

| Item | Case | Before (34ff7be6) | Now |
| --- | --- | --- | --- |
| 1 | `  1.5000  1  0` with `(3i4,…)`; `   1.5460   1   0` with `(3i5,…)` | Read as the reflections (1, 5000, 1) and (1, 5460, 1), λ lost, F kept as F | λ 1.5 and 1.546, F squared, every row as given; also for i3–i6, with and without an nv column, 0–6 blanks before line 3 |
| 2 | `1.5,,1,0`; `1 0,,0.5,0`; `0x1`, `0b1`; `1.5 2*` | Read, the values shifted | Refused by name: "a field is left empty", "is not a number as Fortran reads one" |
| 3 | MCP: H = (1, 0, 1), k = (0, 0, ½) | (1, 0, 1) with a k number | (1, 0, 1.5), as on the page and in a project; the dataset keeps the file's list |
| 3 | `merge_magnetic_supercell` with a magnetic file of two k | Both at k1's nodes, said nothing | Refused: "(1.5, 0, 1) is not a satellite of k = (0, 0, 0.5) …" |
| 4 | Parse, merge, write over MCP | Refused: the merged rows kept their k number | Written; the supercell's indices are whole and carry none |
| 4 | Parse, then write with the vectors parse returned | Worked | Works: the rows at H + k are written about the given vectors |
| 5 | The page's own data of k = (0.75, 0, 0), (0, 0, 1), (0, 0, −½), and a list in the order 2, 1 | (−0.25, 0, 0) with H moved; (0, 0, 1) as a whole reflection; (0, 0, ½) with l − 1; renumbered | Each list written as the file gave it, by the page's export, the bundle and `write_single_crystal_data` |
| 5 | A magnetic partner at k = (0, 0, ½) by `write_single_crystal_data` and the bundle writer | A plain `1 0 0` | A satellite of k = (0, 0, ½) |
| 6 | An old project's magnetic rows of two k | Written at the panel's k | Refused on export ("load the file again"); named when the project opens |
| 7 | 5.00(0.0455); 0.2349(0.0911) | `5.00 0.05`; `0.23 0.09` | `5.00000 0.04550`; `0.23490 0.09110` |
| 7 | 4000 random sets | σ off by up to 10 % | 3689 written: σ and F² within half a unit of σ's fourth figure, every index exact; 311 refused, a σ below ~1e-9 that 12 decimals cannot hold |
| 7 | 3.2e21 | Written as `3.2e+21` in a fixed column | Refused: "too large to write in fixed columns" |
| 8 | A k list longer than its count | Loaded, "2 dropped" | Refused: "this looks like one more: give the count of the whole list" |
| 8 | NaN | "too small to write" | "not a number, which a file cannot hold" |
| 8 | A row without σ | No rule stated | F² to four significant figures of its own (exactly, for 0); stated in the code, `SINGLE_CRYSTAL.md` and the tool's description |

Of the reviewer's 90 load cases, each through the page's nuclear and magnetic roles and
MCP (270), 195 read as before; the 75 that changed are the cases above, and MCP's
satellites now at H + k.

**Changed expectations** (four): three refusals now name the field ("F", "1/2",
"not-a-count"), not only the line; and a whole-index file whose F² has more digits than
f8.2 holds (100.256 with σ 2.5) is written to three decimals, where it was 100.26. A file
whose σ are all 10 or more keeps f8.2.

**Still open**:
- A slash that ends a Fortran read (`1.5 1 0/`) is refused, as it was.
- `cod` as the batch number, the calculated nuclear intensity at a satellite (#278), and
  the Agent tools that take whole indices only: tasks of their own.
- **For the owner**: `kVectors` is a third optional field of the project file (with
  `propagation` and `squaredFrom`).

## Fix round 3 (a fresh review)

Three points, each reproduced on the head before this round (5024ecc9, with `main` 5710cf04)
by the tests `review round 3` in `fullprofIntRound2.test.ts`, which CI runs.

| Item | Before | Now |
| --- | --- | --- |
| 1. MCP: a magnetic file with k list (0, 0, 0) and (½, 0, 0), rows (1, 1, 0) at k = 0 (I = 100) and (1, 0, 0) at ½ | `merge_magnetic_supercell` at k = (½, 0, 0) took (1, 1, 0) for a fundamental and put I = 100 at the satellite node (3, 1, 0), silently | Refused: "(1, 1, 0) has whole indices beside satellites at their real indices, such as (1.5, 0, 0): it is a reflection at k = 0 or of another vector of the file's list, not a satellite of k = (0.5, 0, 0) …". Fundamentals alone merge as before |
| 2. A project saved by `main` from a nuclear `.int` whose one vector is k = 0 (rows numbered 1, no list kept) | Every writer refused it: "is a satellite of propagation vector number 1" (page, data, MCP) or "the data have satellite reflections" (FullProf and GSAS-II bundles) | Written by all five, as `main` wrote it: the rows as read, without the number. A row numbered with no list kept was read and fitted at H on `main`; a k = 0 row is that. A dataset that keeps its list counts a row at k = 0 as no satellite |
| 3. `write_single_crystal_data` with `kVectors: [[0.5, 0, 0]]` on fundamentals without `kIndex` | Refused: "not H + k for any vector of the list its file gave" | Written as `main` did, each at nv = 1; with several vectors given the writer asks which is each row's; rows at real indices about the caller's list are refused with "the list given (kVectors)" |

## Evidence

- Round 1: 7 more tests in `src/app/fullprofIntFiles.test.ts`, with the review's inputs;
  200 random files over nine decades keep σ to 10 % and F² to a tenth of σ. In the app
  the panel takes the file's k and says when another is typed.

- Both cases run on `main` and here: F = 10(0.5) read as 10(0.5), now 100(10);
  (1, 0, ½) read back as (1, 0, 1), now itself.
- 400 random sets of reflections, with `main`'s code and this: files written with
  whole indices or one k, bundles, MCP files, and `Itypdata` 0 files read in either
  role are identical, but for the row's number in the k list, which the page no
  longer keeps, and for the files that lost digits (3 of 800 here).
- `src/app/fullprofIntFiles.test.ts` (17 tests). The fit of x and B to F and to F²
  of the same invented data agrees within 0.05 esd; F taken for F² is off by more
  than 20 esd in B.
- In the app: the note on loading F, satellites loaded and exported again, the pair,
  and a powder file refused with the data before it kept.

## What changes for users

Files of F and files with satellites give other fits: load them again. A magnetic
partner file is exported with a k block. A FullProf or GSAS-II bundle of data with
satellites is refused.

## Saved projects

**A project saved before from a file of F cannot be recognised for certain.** It keeps the
reflections, not the file. Reflections with a `code` came from a `.int`; whether
that listed F or F² is not saved, and F looks like the F² of a crystal with half the
B. A project with satellites of several vectors of a k list as its own data is
recognised: its rows have several vector numbers and no vectors. Rows with one number
and no vectors are written as read, at H, as `main` wrote them (a file's k = 0 rows). Recommendation: no notice for F, a guess would
trouble every `.int` project; the changelog and `LIMITATIONS.md` say to load such
files again. A notice for the second would be certain, if wanted.

## Not done

- The `cod` column is the number of the scale factor (manual): MATERIA's batch. It is
  kept and written back, but gives no batch scale, and batches are still not written.
- The k variant has not been run through FullProf.
- A project saved before keeps the k its panel had, (1/4, 0, 1/4) if nobody typed one, and
  the page cannot tell which; the page names the k it writes.
- A magnetic file with rows at k and −k is exported about k alone, the −k rows as their
  Friedel opposites.

## Checks

`npm run lint` and `npm run build` are clean. `npm test`, with #272 merged in: 525 files
passed, 42 skipped; 5127 tests passed, 404 skipped; 0 failed. One older test changed: it no
longer passes the writer the `itypdata` option, which is gone (the writer writes F²).
