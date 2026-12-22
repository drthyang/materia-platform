# The powder page holds a commensurate k (task 041)

The owner's decision of 2026-12-22: "a commensurate k is held, never refined", applied to the
powder page (the single-crystal fit and the magnetic PDF hold k already). k refinement returns
with the incommensurate stage.

## What changed

- **Which k** (`core/magnetic/refinableK.ts` `commensurateKText`): each component the fraction
  p/q (q ≤ 12) it is written as, read by `kFraction` (#289's rule: 0.25 is ¼, 0.3333 is ⅓, 0.3 is
  3/10). An incommensurate k (0.2317, 0.165) is not.
- **Not offered** (`offeredKParameters`): the page's Continue with "Refine k" and MCP's
  `build_magnetic_model` with `refineK` get no k rows for a commensurate k, and the reason:
  "k = (0, 0, 0.25) is commensurate (each component a fraction with denominator ≤ 12): it is
  held, never refined; k is refined only for an incommensurate k". The machinery's own reasons
  (a self-conjugate k, one the little group fixes) come first. On the page the "Refine k" box is
  not shown; "k held fixed" stands in its place with the reason as its tooltip; Continue with k
  asked (the Copilot's `continue_magnetic_refinement` with `refineK`) is refused with it.
- **Refused in the fit** (`core/workflow/magneticPowder.ts` `buildMagneticPowderProblem`): a k
  row the fit would move (free, or tied through any chain to a free row: `movingPropagationRow`)
  while k is commensurate is refused by name, as the single-crystal fit and the magnetic PDF do:
  "prop_k3 (…) is free, but k = (…) is commensurate (…): it is held, never refined; …. Hold it."
  or "… is tied to lead, which is free, but …. Hold lead or remove the tie." (a saved project's or
  an MCP caller's rows).
- **Model-visible text**, word for word: MCP `build_magnetic_model`'s `refineK`: "Also refine
  the propagation vector (symmetry-allowed components, powder only), for an incommensurate k: a
  commensurate k (each component a fraction with denominator ≤ 12) is held, never refined, and
  kRefinement.notes says so"; the Copilot's `continue_magnetic_refinement`: "…(and the allowed k
  components too with `refineK`, when canRefineK: an incommensurate k; a commensurate k is held,
  never refined, and the page says why)…".

## Evidence

- `core/magnetic/kHeld.test.ts`: which k are commensurate; no rows offered for (0, 0, ¼), with
  the reason, rows for (0, 0, 0.2317), the self-conjugate reason kept for (0, 0, ½); MCP's
  `kRefinement` empty with the reason; the fit refuses a free k row and a row tied to a free one,
  each by name. `app/magneticStep.test.ts`: on the Agent's page, Continue with k at (0, 0, ¼) is
  refused with the reason and goes on with k held; at (0, 0, 0.2317) the k rows are handed over
  free.
- The refinable-k machinery and its tests are unchanged (they use k values such as 0.3, which
  read as 3/10: the hold is at the callers).
- The 16 scripted Copilot evaluations: byte-identical to `main`.

## What changes for users

A magnetic powder refinement with a commensurate k no longer moves k; "Refine k" is not offered
for it and the page says why. An incommensurate k refines as before.
