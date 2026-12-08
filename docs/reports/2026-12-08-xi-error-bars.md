# Error bars on the correlation length's boxes

The user's request of 2026-12-08: "I want to have Error bar" on the
Correlation length view, which plots each box's integrated |G_obs − G_calc|
against its centre and fits a·exp(−r_b/ξ) + bk to them
([2026-12-08 · The correlation length](./2026-12-08-correlation-length.md)).
The user's choice among three sources: **the data's σ, with the fit left
unweighted** — not a weighted fit, and not the scatter about the fit.

## What changed, and why

| Item | Built as |
| --- | --- |
| The bar | `diffBoxes` (`core/workflow/pdfCorrelationLength.ts`): σ_box = Δr·√(Σσ_i²)·√(N/N_ind), with N the box's points and N_ind = min(N, width·Qmax/π) its independent points (the Nyquist count: G(r) points are correlated over about π/Qmax). It treats the box as N_ind independent blocks over which ΔG keeps its sign, so \|ΔG\| moves with the noise one for one. |
| Where σ comes from | `PdfPoint.sigma`: the file's dG column, or σ propagated from S(Q). `withDataSigma` pairs it with the curve only when the curve is on the data's own grid (same points, same r). |
| No σ | A dataset with any point of the range lacking σ gets no bars on any box (bars on some boxes only would read as a pattern in r). The caption says why. |
| σ but no Qmax | The decision left open in the plan: bars that count every point as independent, and a caption that says they understate the noise. The data's own σ stays visible rather than disappearing for one missing header value. |
| The fit | Unchanged and unweighted, as the user's paper did: σ changes the bars, never ξ, a, bk or their esds. |
| The view | Bars drawn as the scan's track draws its esds (a stem and two caps), the y range taking them in; each point's tooltip gives ± esd; a caption under the reading says what the bars are (with the independent points per box and Qmax) or why there are none, and that they carry the data's noise only, not the model's misfit. |
| CSV | An `esd` column, and the caption as a comment line. |
| The Agent | `correlation_length` returns each box's `esd` and the caption (`errorBars`). Its description is unchanged: the PDF page's tools sit at the 35 % text budget of `toolScope.test.ts`. |
| MCP | `estimate_correlation_length` takes an optional `pattern` (from parse_pdf_data) for σ and Qmax, and returns `esd` per box and `errorBars`. |

## Evidence

- `src/core/workflow/pdfCorrelationLength.test.ts`:
  - The formula on a constant σ: 501 points per 5 Å box at Qmax 25 Å⁻¹ (39.79 independent points), without Qmax (independent), and on a grid coarser than π/Qmax (N_ind = N).
  - Monte Carlo, 2000 draws of seeded Gaussian noise on G_obs over one 5 Å box: the spread of the box integral matches the bar within 5 %, for independent points and for points correlated in blocks of ten (the bar then √10 larger).
  - No σ, or one point without σ: no bars, and the caption says so.
  - σ leaves the fit exactly as it was.
- `src/agent/correlationLength.test.ts`, on the GaTa₄Se₈ demo over 1.5–28 Å: the demo's G(r) has no dG column, so no bars and the caption says so. Given σ = 0.002 Å⁻² on every point, the bars follow the formula at the file's Qmax 27 Å⁻¹ (43 independent points per box), ξ is unchanged, the Agent's answer carries them, and MCP carries them with `pattern` and not without.

## What changes for users

On data that carry σ, the Correlation length view draws a bar on each box and
says what it is. On data without σ (the bundled demo, and the owner's PDFgui
fit export, which has no dG column) it draws none and says so. ξ does not
change. An MCP client may pass `pattern` to `estimate_correlation_length`; the
output gains `errorBars`, and `esd` on each box when there are bars.

## What it means for the validation

Nothing the model reads on the PDF page changed in the Agent's tool list (the
description is as it was; the model-text snapshots did not move). The Agent's
answer from `correlation_length` gains `esd` per box and `errorBars`. No
golden, demo snapshot or pinned number moved.

## Not done

- No check in the running app: starting the worktree's dev server needs a
  temporary entry in the main checkout's `.claude/launch.json`, and that edit
  was refused (the main checkout belongs to another session). The view's
  logic is covered by the tests above; the bars and caption were not seen on
  screen.
- The bar is the data's noise only. The model's misfit, which is what decays,
  has no σ of its own, so the bars say which boxes the noise could move, not
  how far to trust ξ.
- The block picture assumes ΔG keeps its sign over a correlation length; where
  it changes sign within one, the noise moves |ΔG| less and the bar is an
  overestimate.
- Another session has uncommitted changes in the main checkout to
  `src/app/PdfWorkbench.tsx` and `src/app/pdfPage.ts`, which this change also
  touches: whichever lands second may need a merge.

## Checks

`npm run lint` is clean and `npm run build` (with `tsc -b`) passes, at the
head that holds both the error bars and the signal check. `npm test`, with
`MATERIA_XI_JACS_FIT` set: 468 files passed, 42 skipped; 4241 tests passed,
402 skipped; 0 failed. The model-text snapshots and the tool budget
(`toolScope.test.ts`) did not move.
