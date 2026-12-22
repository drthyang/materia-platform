# Moments in Cartesian components

Task 008. A `MagneticMoment` carries its `frame`: along the crystal axes (â, b̂, ĉ) or in
Cartesian components. On a hexagonal, monoclinic or triclinic cell the two differ, and
several readers took the numbers as along the axes whatever the frame. The app builds
no Cartesian model; one reaches it in a project written by hand or by an MCP client
(the project reader accepts `"cartesian"`, MCP takes a client's model as it is).

## What changed, and why

One function converts, `momentAlongAxes` in `core/magnetic/moment.ts` (with
`momentCartesian`, already there, for |m| and the sign). Every reader goes through it.
A crystal-axis moment's own numbers pass unchanged; a converted component that is only
rounding (below 1e-12 of the moment's length) is 0, so the mCIF writes `0.0000`, not
`-0.0000`.

| Reader | Before (main) | Now |
| --- | --- | --- |
| 3D views, powder page and magnetic page (`momentEntriesFrom`) | called without the cell: Cartesian numbers drawn as along the axes | the cell required; converted |
| Report moment table and |m| (`momentRows`; the HTML and markdown reports) | raw numbers as a, b, c; |m| converted as if along the axes | converted |
| Frozen markdown report's table | same | converted |
| |m| range (`momentRange`, the report's summary) | converted as if along the axes | `momentCartesian` |
| Canonical sign (`globalMomentSign`) | same | `momentCartesian` |
| mCIF moment loop and sine rows | converted; `-0.0000` from rounding | `momentAlongAxes`; `0.0000` |
| `interpret_structure` (MCP and app): |m|max, net moment | the norm of the raw numbers, wrong on any oblique cell, along the axes too | Cartesian vectors |
| Agent's moment list (`momentViews.components`, said to be along the axes) | raw numbers | converted |
| MCP's summary of a model ref | raw numbers, no frame | "(Cartesian)" after a Cartesian moment |
| A file's model given the group's mode rows (`fileMomentRows`, the magnetic step's `openOn`) | amplitudes fitted to the raw numbers | the model taken along the axes first (`modelAlongAxes`) |
| Mode rows applied to a Cartesian moment (`applyMagneticMoments`) | crystal-axis sums written under the Cartesian label: wrong intensities | the moment rebuilt along the axes and labelled so; refused if a part no row drives would keep Cartesian numbers |

Already right, unchanged: the structure factor and satellite intensities (both frames,
`cartesianFrame.test.ts`), the spin field and the magnetic PDF, the report's projection
figure, the moments fit's |m| ranking, the Agent's |m|, `magneticCompare`. Readers that
only copy, zero, compare with zero or count moments are frame-free.

The earlier claim that the fit is unaffected holds for momentX/Y/Z rows, which write in
the moment's own frame, and not for mode rows on a Cartesian model: there main's
intensities were wrong (R1 31.35 % for 33.31 % on the saved project below).

From the uncommitted patch of 2026-12-21: the same four readers (the views' two
callers, the report's table, the range, the sign) and its test's shape. Changed: one
function for the conversion, the cell required by `momentEntriesFrom`, the frozen report,
the mCIF's rounding, `interpret_structure`, the Agent, MCP, the mode rows, and a
monoclinic cell beside the hexagonal one.

## Model-visible text, word for word

- MCP model summary: `Mn: [1.786, -0.8, 1.261] (Cartesian)` (the suffix is new).
- `interpret_structure` and the app's interpretation: unchanged words, with |m|max and
  the net moment now in µB (Mn₃Ga: "|m|max ≈ 3.96 µB" → "|m|max ≈ 2.83 µB", evidence
  `maxMomentMuB` 3.959 → 2.829, `netMomentMuB` 1.797 → 2.103).
- Refusal (new): "The moment of KEY is in Cartesian components, and the magnetic modes
  along the crystal axes drive only part of it: take the model along the crystal axes
  first (modelAlongAxes)."

## Evidence

The known answer, by hand from the cell (a along x, b in the xy plane): in a hexagonal
cell b̂ = (−½, √3/2, 0), so 2 µB along b is (−1, √3, 0); in a monoclinic cell (β = 100°)
ĉ = (cos β, 0, sin β), so 1.5 µB along c is (1.5 cos β, 0, 1.5 sin β); across two axes,
(1, 1, 0) in the hexagonal cell is 1 µB long, not √2.

| Claim | Test (CI runs both files) | On main |
| --- | --- | --- |
| The known answer, both cells | `cartesianFrameReaders.test.ts` "the known answer" | passes (the conversions existed) |
| Views' entries the same; a crystal model's own numbers | "the structure views' arrows" | passes for the function; its two callers passed no cell, which the type now forbids |
| Report table and |m|, both layouts | "the report's moment table" | fails: −1 for 0 |
| |m| range and sign | "the |m| range and the canonical sign" | fails: 2.39 µB for 2.00, 1.54 for 1.50 |
| mCIF | "the mCIF" | fails: `-0.0000` |
| `interpret_structure` | "interpret_structure" | fails |
| Agent's list | "the Agent's moment view" | fails |
| MCP summary | "MCP's summary" | fails |
| Mode rows on a file's Cartesian model | "a file's model in Cartesian components" | fails |
| Projects saved by main (`fixtures/cartesianFrame`, with main's reports) | `cartesianFrameProject.test.ts` | the Cartesian one's report differs |

On main 14 of the 18 reader tests fail (run with `momentRange` and `magneticMarkdown`
exported, the only change to main's code for the run).

**Crystal-axis models, byte for byte.** Every changed reader was dumped on main and
here for built models in orthorhombic (k = 0 and a two-arm k), hexagonal (k = 0 and
two-arm), monoclinic and triclinic cells, and the bundled Mn₃Ga model: identical,
but for `interpret_structure` on oblique cells, which main had wrong for them too.

## Checks

Whole-project `npx tsc -b --noEmit` and `npm run lint` clean; the related test files
pass (numbers in the pull request). The full suite runs on CI.

## Review round 1

Codex: BLOCKER; Claude: no blocker. Each item reproduced first: the six tests in
`cartesianFrameRound1.test.ts` all fail at `461d8cfe` (the new functions given stand-ins
that do as the old code did).

| Item | Case | Before (461d8cfe) | Now |
| --- | --- | --- | --- |
| 1 | Powder page: β loaded 104°, refined to 90°, a Cartesian (0, 0, 2), no mode rows | the arrow (0.4987, 0, 2.0612): converted with the loaded cell, drawn in the refined one | (0, 0, 2): every conversion takes the cell of the structure at the same values (`liveMagneticOf`, `powderMomentEntries`, and each caller of `applyMagneticMoments`) |
| 2 | A Cartesian moment with a sine part, cosine-only mode rows, at k = 0, (½, 0, 0), (0, 0, ¼); a saved project of that kind | refused, naming an internal function; the project's report could not be made | converted along the axes, exactly, with the cell (`applyMagneticMoments`' new `cell`); refused only where no cell is given, in plain words; the report is made |
| 3 | A helix: cosine 0, sine (0, 2, 0) at k = (0, 0, ¼), hexagonal | |m| 0 and "0 of 1 sublattice ordered" | 2 µB in the report's table and range, `interpret_structure`, the Copilot, the moments fit's ranking; "1 of 1"; the largest |m| over the modulation, as the expanded cell gives it (`momentMagnitude`); at a self-conjugate k the sine part is ignored |
| 4 | Two hexagonal sites (1, 1, 0) and (1.2e-6, 0, 0): coverage | 1 of 2 along the axes, 2 of 2 in Cartesian components | 2 of 2 in either frame: judged by |m| |
| 5 | Opening a project with a Cartesian moment its mode rows drive | no word, though its intensities change | one line (below), the page only |
| 6 | The comment of `momentEntriesFrom` | "without a cell its components are taken as they are" | corrected |

New strings, word for word:
- On opening: "This project's magnetic moments are given in Cartesian components; they are
  now read along the crystal axes, as its magnetic modes are, which changes its
  calculated intensities: refine again."
- Refusal where no cell is given: "The moment of KEY is in Cartesian components, and the
  magnetic modes, along the crystal axes, drive only part of it: give the moments along
  the crystal axes."

What moves for crystal-axis models (the dump of every reader against `main`): nothing,
but for `interpret_structure` on oblique cells (as before) and |m| of a moment with a sine
part at a non-self-conjugate k, now over the modulation (an orthorhombic two-arm model:
2.22 → 2.26 µB; a hexagonal one 1.84 → 1.93 µB).

Checks: whole-project `npx tsc -b --noEmit` 0, `npm run lint` 0; 319 related test files,
0 failed. Full suite on CI.

## Review round 2, the last

Codex: BLOCKER; Claude: no blocker. No reviewer sees this round: every case is listed
with its result. The five tests of `cartesianFrameRound2.test.ts` all fail at `6894e5df`.

| Item | Case | Before (6894e5df) | Now |
| --- | --- | --- | --- |
| 1 | C 2 (5, 6, 7; β 104°), k = (½, 0, 0), cosine 0, sine (0, 2, 0) | k taken for self-conjugate: 0 µB in the report, the Copilot, `interpret_structure`; no |m| range; coverage 0 of 4 | 2 µB on each (the expanded cell's largest is 2), coverage 4 of 4: −k ≡ k is judged in the reciprocal lattice of the centred lattice (`propagation.ts`'s `isSelfConjugate` with the group's centrings), where 2k = (1, 0, 0) is not a vector; in P 2 the same k is self-conjugate and the sine part is ignored |
| 2 | A moment row moved after the model was stored | the report gave the stored model | the report gives the moments the fit calculates: the model with its rows at their values, along the axes of the cell |
| 3 | Opening a project whose intensities change (a Cartesian moment its mode rows drive), with a saved fit and esds | the old fit and its esds kept | the fit not shown, the esds gone, the values as saved; the notice says so |
| 4 | That project saved by this version and opened again | the notice again, on every open and history step | the model is taken along the axes on opening, so a save stores it so: no notice; history steps are opened through the same function |
| 5 | |m| over the modulation (the owner's question pending) | unlabelled; the comment "as the expanded cell gives it" | the number kept and labelled "the largest over the modulation" wherever it is one: an asterisk and a note under each report table ("* |m| the largest over the modulation, over every phase."), the |m| range ("2.00 µB (the largest over the modulation)"), `interpret_structure`, the Copilot (`muBIs`), the moments ranking's label; the comments corrected |

New strings, word for word:
- The notice on opening (replaces round 1's): "This project's magnetic moments are given
  in Cartesian components; they are now read along the crystal axes, as its magnetic
  modes are, which changes its calculated intensities: the fit saved in it is not shown,
  and the values are as saved. Refine again."
- "the largest over the modulation" (above), and under a report table "* |m| the largest
  over the modulation, over every phase."

Checks: whole-project `npx tsc -b --noEmit` 0, `npm run lint` 0; 320 related test files,
0 failed (round 1's two expected strings updated to the new wording). Full suite on CI.

## Not done

- `momentCartesian` is the cosine part; |m| of a helix (a sine part) is still that of
  its cosine part, here as on main.
- A Cartesian model's mode rows that drive only part of a moment are refused, not
  converted: that needs the cell where the rows are applied.
- Not opened in the app.
