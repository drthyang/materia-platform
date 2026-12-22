# The correlation length checked against the signal's own decay

The user's go-ahead of 2026-12-08 ("Yes, add it"), after a review of the
correlation-length method on their CoFeSn 100 K fit
([2026-12-08 · The correlation length](./2026-12-08-correlation-length.md)).
The review found that the misfit's decay is mostly the signal's own: the
Q_damp envelope exp(−(Q_damp·r)²/2) (Q_damp 0.0389 Å⁻¹ in the fit's PDFgui
project) and the peak broadening damp all of G(r), the misfit with it. A per-box
Rw (misfit relative to signal) was 0.08–0.09 at 2.4–12 Å, 0.057 at 15–22 Å and
0.10–0.13 at 22–50 Å: no decay relative to the signal. The user wants the app
to say so.

## What changed, and why

| Item | Built as |
| --- | --- |
| The signal | Each box also integrates \|G_obs\| over the same points with the same Δr (`DiffBox.signal`, Å⁻¹). The same a·exp(−r_b/ξ) + bk, unweighted with a, bk ≥ 0, is fitted to those: `signal: { xi, esd }` on the estimate, null when that fit fails. |
| The warning | In the estimate's `warnings` when the misfit's ξ is not clearly shorter: (ξ_signal − ξ)/√(σ_ξ² + σ_signal²) < 2, or without esds, ξ ≥ ξ_signal. "The data's own amplitude falls over ξ_signal = … Å (the Q_damp envelope and the peak broadening), and the misfit's ξ is not clearly shorter: it may measure the fading signal, not a local structure. Compare the models box by box (Refine per box), or read each box's misfit relative to its signal." Being a warning, it reaches the view's cautions, the report, the Agent and MCP. |
| The view | The reading adds "signal falls over ξ_signal ± esd Å". |
| CSV | A `signal` column (∫\|G_obs\| dr), and ξ_signal as a comment line. |
| Agent and MCP | Each box's `signal` and the fit's `signal`; the Agent's reading says what they are. The Agent tool's description is unchanged (the PDF page's tools sit at the 35 % budget of `toolScope.test.ts`). |
| The method | `pdf-workflow`'s correlation-length paragraph, the knowledge note §6 and the user guide say to check ξ against the signal's decay. |

### One number corrected on the way

The review quoted ξ_signal = 30.2 ± 2.9 Å (33.7 Å for \|G_calc\|). That is
scipy's `curve_fit` without bounds, which reaches it only with a floor of
bk = −76: a negative integral of \|G\|, which cannot be. With bk ≥ 0, as the
user's script and this module fit, the signal falls over **25.10 ± 2.45 Å**
on the script's 37 boxes (scipy with the script's bounds gives the same; bk
sits at 0), and 25.1 ± 2.3 Å on MATERIA's 38 boxes. The misfit's ξ (26.3 and
27.5 Å) is no shorter, so the review's conclusion stands, more strongly.

## Evidence

- `src/core/workflow/pdfCorrelationLength.test.ts`:
  - A misfit decaying with ξ = 8 Å on a signal whose envelope falls over 60 Å: ξ = 8.0, ξ_signal > 40 Å, no warning.
  - A misfit that is 10 % of |G_calc| at every r on an envelope falling over 15 Å (no local structure): ξ equals ξ_signal (15.00 ± 0.16 Å), and the warning shows.
  - **The published fit** (`MATERIA_XI_JACS_FIT`): ξ_signal = 25.1 Å with bk = 0 on the script's 37 boxes, and the warning on MATERIA's 38 (ξ_signal = 25.1 ± 2.3 Å against ξ = 27.5 ± 4.5 Å).
- `src/agent/correlationLength.test.ts`: MCP's boxes carry `signal`, larger than the misfit's integral.

## What changes for users

The reading of the Correlation length view gains the signal's decay length,
and on a fit like the CoFeSn one a caution that ξ may be the fading signal.
The report carries the caution with the other warnings. MCP and Agent answers
gain `signal` per box and for the fit; nothing is removed.

## What it means for the validation

The Agent's tool list is unchanged (no description moved; the model-text
snapshots did not move). The Agent's `correlation_length` answer gains
`signal`, and, where it applies, the warning. No golden, demo snapshot or
pinned number moved.

## Not done

- A per-box Rw (the misfit relative to the signal) as a track of its own: the
  warning points to it, but the view does not plot it.
- A control: the same analysis on data without the local distortion (a high
  temperature, or a standard) would give the instrumental decay directly.
- No check in the running app, for the reason the error-bar report gives.

## Checks

`npm run lint` is clean and `npm run build` (with `tsc -b`) passes, at the
head that holds both the error bars and the signal check. `npm test`, with
`MATERIA_XI_JACS_FIT` set: 468 files passed, 42 skipped; 4241 tests passed,
402 skipped; 0 failed. The model-text snapshots and the tool budget
(`toolScope.test.ts`) did not move.
