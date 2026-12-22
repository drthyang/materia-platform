# The correlation length past the instrument's envelope

The user's request of 2026-12-09: the decay of the misfit should be taken
against the instrument's damping exp(−(Q_damp·r)²/2), not read as a
correlation length; their go-ahead ("Yes, build it") came after a check that
put the envelope inside the fitted model rather than dividing the misfit by
it. The user asked that their CoFeSn analysis not be used as a benchmark, so
the evidence below is analytic cases and a run of the built app.

## What changed, and why

The data carry the instrument's envelope E(r) = exp(−(Q_damp·r)²/2), and the
model applies it (`forwardModel.ts`), so a structural misfit falls with r by E
alone. The plain fit y = a·exp(−r_b/ξ) + bk reads that fall as ξ: a misfit
that is a fixed share of the damped signal at every r, with no local
structure, gives a finite ξ.

| Item | Built as |
| --- | --- |
| The model | With Q_damp above 0, y_b = ⟨E(r)·(a·exp(−r/ξ) + c)⟩_b + bk, ⟨·⟩_b the mean over box b's grid points (E changes across a 5 Å box at high r). a·exp(−r/ξ) is the local departure, c the average model's own misfit (both damped, as the data and the model are), bk the noise floor (not damped). a, c and bk are in the box integral's units, as a and bk are in the plain form. `fitEnvelopedDecay` in `pdfCorrelationLength.ts`. |
| Not a division | Dividing ΔG by E would multiply the noise by 1/E: about 10³ at r = 3.7/Q_damp. With E in the model, the noise stays a flat floor and the error bars keep their meaning. |
| The fit | For a fixed ξ the model is linear in (a, c, bk) ≥ 0, solved exactly by trying every subset of the three columns (non-negative least squares). Fewer columns win ties within 10⁻¹² of Σy², so a column that only trades rounding error keeps its 0. ξ is searched as before (`searchLogXi`, factored out of `fitExpDecay`, which is otherwise unchanged). Esds from the Jacobian of the numbers off their bound, columns scaled to a unit diagonal. Five boxes at least (four fitted numbers). |
| Speed | On a uniform grid each box's ⟨E·e^(−r/ξ)⟩ steps by one factor per point: one `exp` per box per trial ξ rather than one per point. The core test file fell from 4.0 s to 1.8 s with it. |
| Q_damp | The fit's Q_damp row (`qdampRowOf`): the page and the Agent pass it. MCP takes `qdamp`, else the pattern's header value; 0 or none fits the plain decay, as before. When the fit refines Q_damp, a note says it can take up the very decay ξ measures. |
| To compare | The estimate carries `plain` (the plain decay's ξ on the same boxes) and `envelope.alone` (the ξ the envelope by itself reads as on them), and `fitted` (the model per box). |
| The signal check | Fitted with the same envelope, so its warning now points at the peak broadening, which E does not hold. |
| The view | The reading shows c; a caption gives Q_damp, the envelope's own ξ and the plain ξ; the plot's floor is E(r)·c + bk. CSV: the model line, c, the plain ξ, and the model's value per box in `fitted`. |
| Report | `ReportCorrelationLength` gains `qdamp`, `plain` and the fit's `damped` (c), all optional; the line shows c, and the note gives the model and the plain ξ. |
| Agent and MCP | The Agent's answer gains `envelope`, `plain` and `c`, and its reading says what they are; the tool's description names the envelope (shortened to stay inside the PDF page's 35 % budget in `toolScope.test.ts`). MCP's output gains `fitted`, `envelope`, `plain` and `fit.damped`; its input gains `qdamp`. |
| The method | `pdf-workflow`, the knowledge note §6 and the user guide describe the model and say to hold Q_damp at a standard's calibration. |

## Evidence

- `src/core/workflow/pdfCorrelationLength.test.ts`, "the instrument's envelope inside the model" (Q_damp 0.04 Å⁻¹, 2–80 Å, 5 Å boxes every 2.5 Å):
  - |ΔG| = E·(0.3·e^(−r/8) + 0.05) + 0.01: ξ = 8, a, c and bk recovered to 10⁻⁶ (in box-integral units, × 501·0.01), and the model per box equals each integral to 10⁻⁸.
  - |ΔG| = 0.1·E, a fixed share of the damped signal: no ξ ("no faster than the instrument's envelope"), while the plain decay gives one, equal to the envelope's own ξ to 10⁻⁴; with a noise floor added, still no ξ.
  - The same decay with a fixed pseudo-random noise in [0, 0.02): ξ within three esds of 8 Å.
  - The signal check under the envelope: a quick misfit on a slowly falling signal passes; a misfit that is 10 % of |G_calc| gives ξ = ξ_signal and the warning.
  - Five boxes needed; without Q_damp (or with 0) the plain fit, its dof, and `fitted` at the box centres as before; a Q_damp refined against the sample is flagged.
- `src/agent/correlationLength.test.ts`, on the GaTa₄Se₈ demo: the page's Q_damp row (0.0414 Å⁻¹) reaches the view, the report and the Agent; freeing it gives the note; MCP takes `qdamp`, else the pattern's header, and 0 turns it off.
- The built app (Vite from this branch), GaTa₄Se₈ X-ray demo refined, Boxcar → Correlation length over 1.5–28 Å: ξ = 3.13 ± 1.0 Å, a = 0.1717, c = 0.0114, bk = 0.0168 Å⁻¹; the plain decay gives 3.48 ± 0.55 Å, and the envelope alone would read as 44.1 Å. E falls to 0.55 by 26.5 Å, but this misfit dies away within about 10 Å, where E is still above 0.9, so the envelope moves ξ little. It matters most when ξ is not short against 1/Q_damp (24 Å here).

## What changes for users

ξ with a Q_damp is now the decay past the instrument's damping. A misfit that
only follows the envelope gives no ξ, and says so, with the plain ξ beside it.
A ξ quoted before this change includes the instrument's damping: estimate it
again. MCP clients see new output keys (`fitted`, `envelope`, `plain`,
`fit.damped`); none is removed. Without a Q_damp above 0 nothing changes.

## What it means for the validation

Arm A's pinned results do not involve ξ. Arms B and C see one changed line:
the `correlation_length` description in the model-text snapshots.

## Not done

- The peak broadening (Qbroad, δ1, δ2) and a nanoparticle's sphere envelope
  also damp the misfit with r and are not in E; the signal check is what reads
  the broadening.
- The ξ view takes Q_damp from the fit's row; it has no field to try another
  (MCP does, through `qdamp`).
- The env-gated CoFeSn test (`MATERIA_XI_JACS_FIT`) was not run; it calls the
  plain fit, which is unchanged. Its text, the module header and the knowledge
  note still quote CoFeSn numbers, which the user now doubts: left as they are
  for the user to decide.

## Checks

At this change's head: `npm run lint` is clean; `npm run build` (with `tsc -b`)
passes. `npx vitest run`: 469 files passed, 42 skipped; 4275 tests passed,
403 skipped, 1 failed: `src/mcp/host.test.ts` › "fails with messages a model
can act on" timed out at 5 s while the build and a dev server ran beside the
30-minute suite. Run alone, `src/mcp/host.test.ts` passes, 12 of 12 (that test
in 0.7 s). The model-text snapshots moved by the one description line.
