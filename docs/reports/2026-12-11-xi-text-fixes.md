# The correlation length's text: what each length is, the misfit tooltip, the a > 1 caution, the attribution

These are the text-only fixes of the ξ literature review (2026-12-11, "Text-only
fixes"), plus the a > 1 caution, which the ξ benchmark
([2026-12-11](./2026-12-11-xi-benchmark.md)) showed to be wrong. No number
changes. Nothing here depends on how Q3 (the joint fit) is built.

## What changed, and why

1. **Each length is defined where it is shown.** The literature reads at least
   four different lengths from a PDF (thresholds, 1/e decays, diameters,
   refined model lengths), and they are not interchangeable: Frandsen et al.
   give 6–11 Å and ~2 nm for the same data. Neither reading said which length
   it gives.
   - The two-phase ξ is now defined as γ's 1/e length.
   - The two-phase d is the spherical regions' diameter. A sphere of d = 8ξ/3
     has the same ∫γ dr as exp(−r/ξ).
   - The misfit decay's ξ is the misfit's 1/e decay length.

   Each definition also says the length is not a threshold read off a refined
   parameter.
2. **The misfit toggle's tooltip** said "the Q_damp envelope included", which
   reads as the opposite of what the model has done since 0.6.0: the envelope
   is inside it.
3. **The a > 1 caution.** It said ξ is read from the shape of the crossover,
   not from a. On the benchmark, a came out at 2.2–3.9 with the crossover's
   shape pulled short as well: ξ at 0.3–0.6 of the truth, because the average
   model had taken up part of the local structure. The caution now says what
   the benchmark showed and points to the view's Beta note. It holds whichever
   way Q3 is built: it describes what was observed, and does not depend on
   the fit being two-step.
4. **The attribution.** The code header and the knowledge note credited
   exp(−r/ξ) to "the mPDF form". mPDF puts exp(−r/ξ) on moment magnitudes, a
   different quantity, so that credit is gone.
   - The form stays "region boundaries placed at random", with no source
     cited. Debye, Anderson & Brumberger (1957) was considered, but only its
     abstract could be read, so the user chose to leave it out.
   - The complementary crossover model is now said to be MATERIA's own
     construction, with the closest published precedent the review found:
     "MATERIA's own construction; the closest published precedent we found
     fits a spherical-domain form factor to refined bond lengths (Qiu et al.,
     PRL 94, 177203 (2005))". This is the user's wording choice (2026-12-11).

## Every changed string, old → new

**The view (BoxcarPanel), hover text.**

| Where | Old | New |
| --- | --- | --- |
| Misfit decay toggle | "Integrate \|G_obs − G_calc\| of the fit on screen in each box and fit a·exp(−r_b/ξ) + bk — the decay of the whole misfit, the Q_damp envelope included" | "Integrate \|G_obs − G_calc\| of the fit on screen in each box and fit its decay: ⟨E(r)·(a·exp(−r/ξ) + c)⟩ + bk, the fit's Q_damp envelope E(r) inside the model (a·exp(−r_b/ξ) + bk without Q_damp). ξ is the misfit's 1/e decay length" |
| Misfit ξ readout | (none) | "ξ: the 1/e decay length of the average model's misfit across the boxes. Not a refined region size, and not the same length as the two-phase fit's ξ or a threshold read off a refined parameter (where a distortion fades to zero within its esd)." |
| Two-phase ξ readout | "exp(−r/ξ): region boundaries placed at random. The interval is where χ² rises by 1." | "ξ: the 1/e length of γ(r) = exp(−r/ξ), the chance that two atoms r apart share a locally ordered region (boundaries placed at random). The interval is where χ² rises by 1. Not the same length as the misfit decay's ξ or a threshold read off a refined parameter." |
| Two-phase d readout | "The overlap of spherical regions of diameter d" | "d: the diameter of spherical regions, γ(r) = 1 − 3r/2d + r³/2d³ for r < d. One γ gives different numbers in the two forms: a sphere of d = 8ξ/3 has the same ∫γ dr as exp(−r/ξ)." |

**The caution** (pdfTwoPhaseXi.ts). It reaches the view, the report, the
Agent's `warnings` and MCP's `warnings`.

- Old: "a = …, above 1: the local model, refined over …–… Å, averages a
  distortion that fades inside that window, so the shortest pairs hold more
  of it than the model. ξ is read from the shape of the crossover, not from a."
- New: "a = …, above 1: the local model, refined over …–… Å, holds less of the
  local structure than the shortest pairs show. On G(r) of known ξ, an a above
  1 came with a ξ read short where the average model had taken up part of the
  local structure: check ξ against an independent analysis before relying on
  it (the view's Beta note)."

**The report** (report.ts). The changed sentence only.

- Misfit decay's note.
  - Old: "…; ξ is that length."
  - New: "…; ξ is the misfit's 1/e decay length, not a refined region size,
    and not the same length as a threshold read off a refined parameter."
- Two-phase note.
  - Old: "… is exp(−r/ξ) or the overlap of spherical regions of diameter d."
  - New: "… is exp(−r/ξ) or the overlap of spherical regions of diameter d: ξ
    is γ's 1/e length and d the regions' diameter (a sphere of d = 8ξ/3 has
    the same ∫γ dr), and neither is a threshold read off a refined parameter.
    The crossover model is MATERIA's own construction; the closest published
    precedent we found fits a spherical-domain form factor to refined bond
    lengths (Qiu et al., PRL 94, 177203 (2005))."

**The Agent's `correlation_length` output, `reading`** (pdfTools.ts). The
changed sentence only.

- Misfit decay.
  - Old: "ξ is the decay length of the average model's misfit, not a refined
    parameter of a model of the distortion — say so when you quote it, with
    the box plan and Q_damp."
  - New: "ξ is the 1/e decay length of the average model's misfit, not a
    refined parameter of a model of the distortion, and not comparable with a
    threshold length (where a refined distortion fades to zero within its
    esd) — say so when you quote it, with the box plan and Q_damp."
- Two-phase. Before "Quote ξ with its interval, the form and the local box;
  …" this sentence is added: "ξ is γ's 1/e length and d the regions' diameter
  (a sphere of d = 8ξ/3 has the same ∫γ dr); neither is a threshold length
  read off a refined parameter, and the crossover model is MATERIA's own
  construction; the closest published precedent we found fits a
  spherical-domain form factor to refined bond lengths (Qiu et al., PRL 94,
  177203 (2005))."

**MCP descriptions** (registry.ts; `docs/AGENT_TOOLS.md` regenerated).

- `estimate_correlation_length`.
  - Old: "…: ξ is that length."
  - New: "…: ξ is that length, the misfit's 1/e decay length — not a refined
    region size, and not comparable with a threshold read off a refined
    parameter or with fit_two_phase_correlation_length's ξ."
- `fit_two_phase_correlation_length`. After "… or the overlap of spherical
  regions of diameter d (`sphere`)" this is added: ": ξ is γ's 1/e length and
  d the regions' diameter (a sphere of d = 8ξ/3 has the same ∫γ dr), neither a
  threshold read off a refined parameter, and the crossover model is
  MATERIA's own construction; the closest published precedent we found fits
  a spherical-domain form factor to refined bond lengths (Qiu et al., PRL 94,
  177203 (2005))."

**Docs.**
- The user guide's Correlation length: the two-phase introduction, step 4 and
  the misfit decay's step 3.
- The knowledge note's two-phase paragraph: "the mPDF form" gone, the
  definitions, and the attribution.
- The code header of `pdfTwoPhaseXi.ts`: the same.

## What it means for the validation

- **Arm A.** No number moved.
- **Arms B and C.** The in-app Agent's model-text snapshots
  (`src/agent/__snapshots__/model-text.arm-*.md`) did not move. No tool
  description, skill or system text of the in-app Agent changed. The Agent
  sees the new text only as tool output: `reading` and `warnings`. MCP
  clients see the two descriptions.
- **Tests.**
  - New: the caution's wording (`pdfTwoPhaseXi.test.ts`); the hover text and
    the misfit toggle (`twoPhaseXiView.dom.test.ts`); both report notes
    (`twoPhaseXi.test.ts`, `correlationLength.test.ts`).
  - `registry.test.ts` checks the regenerated `AGENT_TOOLS.md`.

## Not done

- **The `pdf-workflow` skill.** It still says to quote ξ "with its interval,
  the form, the local box". The definitions reach the Agent through
  `reading`. Changing the skill would move the model-text snapshots, so it is
  left for a change that needs that anyway.
- **The interval caption's calibration sentence** is #245's (the interval fix,
  with the user).
- **Anything that depends on Q3's answer.**

## Checks

`npm run build`, `npm run lint` and `npm test` pass at the change's head.
