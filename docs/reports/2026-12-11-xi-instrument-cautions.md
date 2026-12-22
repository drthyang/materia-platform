# The correlation length: cautions on Q_damp and Q_broad refined on the sample

This is Q6 of the user's decision of 2026-12-11 on the ξ literature review:
"a caution when Q_damp or Q_broad is refined on the sample, in both readings."

## What changed, and why

The review found the cautions incomplete (§5 and Q6):

- Only the misfit decay warned when the fit refines Q_damp.
- The two-phase fit, the default, warned on neither Q_damp nor Q_broad.

The literature fixes both terms on a standard (Koch et al. on Ni; the PDFgui
guide). The Rigaku note warns that Q_damp also takes up crystallite size, and
Q_broad microstrain. A local strain distortion is the kind of signal ξ is meant
to read. In the two-phase fit, G_avg and G_loc share the average fit's Q_broad,
so a Q_broad that took up the strain shrinks G_loc − G_avg.

| Reading | Q_damp free | Q_broad free |
| --- | --- | --- |
| Misfit decay | caution, as before (same words) | **new** caution |
| Two-phase fit | **new** caution | **new** caution |

`freeInstrumentCautions` (core/workflow/pdfCorrelationLength.ts) words them
once for each reading. `qbroadRowOf` reads the fit's Q_broad row, as
`qdampRowOf` reads Q_damp's. As before, a Q_damp of 0 is no envelope and gets
no caution. A free Q_broad gets one at any value, since it is being refined.

## What changes for users

ξ does not change. The cautions are notes beside the reading. They reach:

- the Correlation length view's notes;
- the report, through the two-phase section's warnings and the misfit
  section's notes;
- the Agent's `correlation_length`, in `warnings`;
- MCP's `fit_two_phase_correlation_length`, in `warnings`.

MCP's `estimate_correlation_length` takes no parameter rows, only a Q_damp
number, so it has nothing to flag. It is unchanged.

The new strings, each shown only when the term is free:

1. Misfit decay, Q_broad: "Q_broad is free in this fit, refined against this
   sample: it can take up a microstrain, and with it part of the local
   distortion whose misfit ξ reads. Hold it at a standard's calibration
   (Ni, Si) and refine again before reading ξ."
2. Two-phase fit, Q_damp: "Q_damp is free in this fit, refined against this
   sample: it can take up a crystallite size, or part of the fading the
   crossover reads. Hold it at a standard's calibration (Ni, Si) and refine
   again before reading ξ."
3. Two-phase fit, Q_broad: "Q_broad is free in this fit, refined against this
   sample: it can take up a microstrain, and with it part of a local strain
   distortion, which then drops out of G_loc − G_avg. Hold it at a standard's
   calibration (Ni, Si) and refine again before reading ξ."

The misfit decay's Q_damp caution is byte for byte the same.

## Evidence

- **pdfCorrelationLength.test.ts**
  - The misfit decay flags a free Q_broad and stays quiet on a held one.
  - Both free give Q_damp's line, then Q_broad's.
  - Each reading's wording, the misfit's Q_damp line unchanged, and Q_damp 0.
- **correlationLength.test.ts**: the misfit decay's Q_broad caution on the page
  and in the Agent's answer.
- **twoPhaseXi.test.ts**
  - The two-phase view gives one caution per free term, in the view and the
    report, and ξ is the same.
  - The Agent passes the Q_damp caution on.
  - MCP gives the page's cautions when `parameters` frees the terms.

## What it means for the validation

- **Arm A.** No pinned result moved.
- **Arms B and C.**
  - No tool description, skill or system text changed, so the model-text
    snapshots (`src/agent/__snapshots__/model-text.arm-*.md`) did not move.
  - The cautions are tool output, seen by the Agent only when a fit frees
    Q_damp or Q_broad. The three strings are listed above.
  - The ξ benchmark (2026-12-11) holds both terms at the truth, so none of
    its numbers moves.

## Not done

- The other text fixes of the review: the lengths' definitions, the misfit
  tooltip's "Q_damp envelope included", and the DAB citation. They come in
  their own pull request, last.
- The knowledge note (§6) still says only that Q_damp must be held. Its
  wording is unchanged here: it holds, and changing it would be model-visible
  text.

## Checks

`npm run build`, `npm run lint` and `npm test` pass at the change's head.
