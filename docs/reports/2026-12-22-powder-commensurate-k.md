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

## Fix round 1 (2026-12-22)

Codex: blocker (item 1); Claude: none. Reproduced first at `4dfef552` (the round's tests in
`core/magnetic/kHeld.test.ts`, "pull request 299, fix round 1"): a free row of kind cellLength or
momentMode bound as propagationK to k₃ was not refused; "= 0*lead+0.25" on k₃ with lead free was
refused; the refusal printed 0.3333333333.

| Item | Now |
|---|---|
| 1 | `movingPropagationRow(parameters, bindings)`: a row moves k when it is bound to k (any binding of kind propagationK), whatever its own kind, free or tied to a free row; the powder fit, the single-crystal fit and the magnetic PDF all pass their bindings |
| 2 | A tie with factor 0 ("= 0*lead+0.25") depends on no row and moves no k: the fit builds with lead free |
| 3 | The refusal prints k's fractions as read: "k = (0, 0, 1/3) is commensurate …" (−1/4 with a minus sign). MCP's `build_magnetic_model` and `docs/AGENT_TOOLS.md`, word for word: "… a self-conjugate k (0 or ½-type), a special mode basis or a commensurate k (each component a fraction with denominator ≤ 12, as kFraction reads it) holds k fixed: a commensurate k is held, never refined — read `kRefinement.notes`."; `knowledge/magnetic_structure_symmetry_knowledge.md`: "refining k: for powder … an incommensurate two-arm k only … a commensurate k (each component p/q, q ≤ 12) is held, never refined (the owner's rule, 2026-12-22) …" |
| 4 | The owner's decision. A project whose k row (0.2503) is off its model's commensurate k (¼) keeps its saved calculation on opening: a bound k row overrides the model's k, held or not (`core/workflow/magnetic.ts`), so the fit, the satellites and the report use the row. The Propagation vector group shows "Saved k₃ = 0.2503; the model's k₃ = ¼." with a button "Restore and hold ¼" that sets the row to ¼ and holds it (`savedKOffModel`). Refining it is refused until then: the model's k decides, and the refusal adds "Saved k₃ = 0.2503; the model's k₃ = ¼. Restore and hold ¼ first." |
| 5 | The owner's decision: a mixed k ((¼, 0, 0.2317)) refines per symmetry as on `main`; holding its rational components is decided at the incommensurate stage with its known-truth test (`docs/LIMITATIONS.md` says so) |

Not checked in a browser: the button's line and click (the function behind them, `savedKOffModel`
and the restore it returns, is tested).

## What changes for users

A magnetic powder refinement with a commensurate k no longer moves k; "Refine k" is not offered
for it and the page says why. An incommensurate k refines as before.
