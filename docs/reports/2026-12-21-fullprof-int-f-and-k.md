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
- **The pair**: `_mag` is written at the magnetic panel's k, and the page says which.
- **Refused, never rounded**: more than 24 vectors (the reader's limit; indices as
  measured, not from k), a format without the column, a vector number without its
  vector, and the FullProf and GSAS-II bundles, whose model has no k (the GSAS-II
  `.hkl` rounded as well).

## Evidence

- Both cases run on `main` and here: F = 10(0.5) read as 10(0.5), now 100(10);
  (1, 0, ½) read back as (1, 0, 1), now itself.
- 400 random sets of reflections, with `main`'s code and this: files written with
  whole indices or one k, bundles, MCP files, and `Itypdata` 0 files read in either
  role are identical, but for the row's number in the k list, which the page no
  longer keeps.
- `src/app/fullprofIntFiles.test.ts` (10 tests). The fit of x and B to F and to F²
  of the same invented data agrees within 0.05 esd; F taken for F² is off by more
  than 20 esd in B.
- In the app: the note on loading F, satellites loaded and exported again, the pair,
  and a powder file refused with the data before it kept.

## What changes for users

Files of F and files with satellites give other fits: load them again. A magnetic
partner file is exported with a k block. A FullProf or GSAS-II bundle of data with
satellites is refused.

## Saved projects

**A project from a file of F cannot be recognised for certain.** It keeps the
reflections, not the file. Reflections with a `code` came from a `.int`; whether
that listed F or F² is not saved, and F looks like the F² of a crystal with half the
B. A project with satellites of a k list as its own data is recognised: its rows
have a vector number and no vectors. Recommendation: no notice for F, a guess would
trouble every `.int` project; the changelog and `LIMITATIONS.md` say to load such
files again. A notice for the second would be certain, if wanted.

## Not done

- The `cod` column is the number of the scale factor (manual): MATERIA's batch. It is
  kept and written back, but gives no batch scale, and batches are still not written.
- The k variant has not been run through FullProf.
- The panel's k starts at (1/4, 0, 1/4), and `_mag` is written with it if nobody
  typed another; the page names the k it wrote.

## Checks

`npm run lint` and `npm run build` are clean. `npm test`: 524 files passed, 42
skipped; 5098 tests passed, 404 skipped; 0 failed. One test changed: it no longer
passes the writer the `itypdata` option, which is gone (the writer writes F²).
