# The joint two-phase ξ on the PDF page (Q3-2: page and UI)

Q3 of the ξ review, as the user chose it on 2026-12-11 (option B). The core
and MCP part is Q3-1 ([2026-12-12 · joint fit](./2026-12-12-xi-joint-fit.md));
this change puts it on the page. The in-app Agent is Q3-3. It is stacked on
Q3-1 and waits for the user's review with it.

## What changed, and why

**The page model** (`src/app/pdfPage.ts`):
- `localStructure`: a separate local structure (e.g. a subgroup CIF), its
  rows and bindings, and the box and Rw of its last fit.
- `jointXi`: the last joint fit, both forms, with the plan it ran on and every
  row's value when it started (`basis`).
- `withLocalStructure` builds the CIF's rows as the page builds its own and
  makes it the local model (`boxcarPlan.xiLocal = { source: "structure" }`).
- `pdfLocalStructureFit` refines its scale, cell, positions and ADPs over the
  lowest box of the tab's plan. Its occupancies stay as loaded. Its Q_damp,
  Q_broad, δ and spdiameter are held at the fit's values, as the benchmark's
  `--average separate` does. Free positions that end where the CIF put them
  are named: a symmetric start can be a stationary point.
- `twoPhaseXiOf` takes G_loc from the local structure when it is chosen
  (`localStructureParameters`: the fit's scale, instrument and
  correlated-motion rows).
- `pdfJointXi` asks the worker for both forms, each from the two-step fit's
  length (its interval's lower end when it has no upper one) and a, as
  `fit_two_phase_correlation_length` does. `withJointXi` keeps the result.
- **U1: it never writes to the rows, the fit window or the last fit.**
  `jointXiOf` says whether the result still describes the page: the same
  local model, the same range, and every row of the average and the local
  structure at the value it started from.
- `boxcarPlan.xiJointRows`: the hold/free choice. Absent means hold, the
  default of `jointTwoPhaseFit`, which waits on S2.

**After #252's review rounds** (merged at d05060b5):
- Each form now runs from two starts, as the MCP tool does
  (the core's `jointFromTwoStarts`, since #252 at 9ef18c0b): the two-step length and twice it. The
  lower Rw is kept, with the tool's warning when the two end apart.
- With a box of the scan as the local model, "free" frees only the scan's free
  rows (`run.freeIds`), never the shared ones, as the tool's `local.free`
  does. Before, it took the average's flags.
- The page shows `determined: false` as "ξ = … Å, not determined", with no
  interval. The joint warnings are listed under the row rather than counted
  in a tooltip. The report reads "(not determined)".
- The project file accepts `determined` (absent in older results).

**The worker.** A new request `refinePdfTwoPhase` (`protocol.ts`,
`compute.worker.ts`, `runTwoPhase.ts`, `computeClient.refinePdfTwoPhase`)
runs the forms one after the other in one worker. Cancel stops it. It is not
on the evaluator pool yet.

**The project file.** These fields are optional and validated in
`validate.ts`, with no schema bump. **That is wrong as it stands** (Codex
review, item 2): `xiLocal: { source: "structure" }` changes an existing
field's shape, and main's validator refuses such a file. The owner chooses
the remedy; see "Not done".
- `workspace.localStructure`;
- `boxcar.joint`;
- `boxcar.plan.xiLocal`, which now also takes `{ source: "structure" }`;
- `boxcar.plan.xiJointRows`.

An esd or interval end with no value is saved as `null`.

**The UI** (`src/app/ui/BoxcarPanel.tsx`, Correlation length view):
- The **Local model** picker lists the scan's boxes, the loaded local
  structure, and **Local structure…**, which opens a CIF. Loading it is one
  History step.
- With the structure chosen, a line reads "fitted 1.50–6.50 Å · Rw 10.5 %"
  (or "as loaded"), beside **Fit local structure**.
- **Refine jointly**, with Cancel while it runs. Beside it is the **local rows:
  hold | free** control. A disabled button's tooltip says why it cannot run,
  e.g. no crossover in the two-step reading.
- **U2:** the two-step reading shows at once. The joint one runs only on
  **Refine jointly**.
- The joint ξ and d sit under the two-step ones, tagged **two-step** and
  **joint**. Each has its ±esd interval, with ±1.96 esd in the tooltip, plus a,
  Rw and "local rows held/free".
- The joint row fades and says "from an earlier fit" once the rows, the local
  model or the range move.
- The Beta note "ξ assumes a crossover form; not a twin size" is behind the
  view's "?", and in the Beta tooltip.

**The report and the CSV.**
- The two-phase entry gains `localStructure` (the name) and `joint`. The
  joint row appears only while it describes the page.
- The HTML and Markdown reports read "Two-step: …" and then "Joint: ξ = 9.42 Å
  (9.23–9.62; 95 % 9.04–9.80) … · local rows held". The note names the local
  structure and says how the joint fit was made.
- The two-phase CSV's header carries the same.

**Docs.** The user guide's Correlation length section, the changelog and
PROJECT_FORMAT.md.

## Evidence

**Tests.** `src/app/pdfJointXi.test.ts` (9) and
`src/app/ui/twoPhaseXiView.dom.test.ts` (2 new, 4 updated):
- A local structure whose structural rows are the box's values reads the same
  ξ as the box, to 1e-9, and ξ = 6 Å on data built with ξ = 6.
- Fit local structure's request covers the lowest box only. The instrument
  rows are held at the fit's values. The scale, cell, positions and ADPs are
  free; the occupancies are held.
- Refine jointly asks for both forms from the two-step starts, holds by
  default, and sends free when the plan says so. The rows and the last fit
  are untouched.
- The result is marked as earlier after a row, the local model, the range or a
  local-structure row moves.
- The project file passes `validateProjectFile` and reopens the local
  structure, the joint result and the plan's choices.
- The report and both renderings carry the joint row and the local
  structure's name, and drop the row once it no longer describes the page.
- DOM: the picker lists the boxes, the structure and "Local structure…". It
  shows the fitted line and the buttons, and the hold/free control goes to
  the plan. The joint row shows beside the two-step one and fades with
  "from an earlier fit".

**The built app**, in Chrome on the public GaTa₄Se₈ PDF demo (Playwright;
script and screenshots in
`~/.local/share/materia-review/2026-12-12/xi-joint-ui/`, 1440×900 and
390×844):
- The local structure is a synthetic CIF: the demo's own structure with the
  Ta x moved by 0.004, made for the check. No unpublished data was used.
- **Refine**, Boxcar → Correlation length, range 1.5–12 Å.
- **Local structure…** loaded the CIF as one History step.
- **Fit local structure**: Rw 10.5 % over 1.5–6.5 Å, against the average's
  13.0 % there.
- **Refine jointly**: ξ 1.21 Å and d 5.87 Å, against two-step's 1.21 and
  5.90 Å.
  - The demo's average frees only its scale and a, so the joint fit has little
    to move, and it took about a second.
  - These numbers check the plumbing, not the method: the synthetic local
    structure explains 36 % of the misfit in its box, and the view says so.
- Editing a on the parameter panel faded the joint row with "from an earlier
  fit".
- The first run found one fault, now fixed: Fit local structure freed only the
  CIF spec's defaults (scale and cell) and reached only Rw 49.6 %.

## What changes for users

- A new way to give the two-phase fit its local model, and a new reading
  beside the old one.
- Nothing changes until a CIF is loaded or **Refine jointly** is clicked.
- Saved projects gain optional fields.
- The Agent's tools and text are unchanged (Q3-3). With the local structure
  chosen, the Agent's two-phase tool reads ξ from it, and its `local` box is
  `null`.

## What it means for the validation

Arm A's pinned results do not move: no default reading changed.

## Review (Codex, at 573868bf): BLOCKER, nine findings

Items 1 and 3–9 are fixed, one commit each, each with a test that failed
first:
1. Stale result: the joint fit now records every row's value of the average
   and of the local model, the free sets and the local window. A new scan, a
   free flag or hold/free makes it earlier.
3. Two starts: each start is isolated, and a finite Rw beats a non-finite one.
4. `xiLocal: null` reads as absent.
5. Each joint result's form must match its slot.
6. A local CIF left as loaded is reported as loaded.
7. The CSV says "not determined", gives no NaN interval, and carries the
   warnings.
8. The Markdown report escapes the name and the stored warnings.
9. The report gives no interval for an undetermined length.

Item 2 is for the owner (below). In the browser on the GaTa₄Se₈ demo:
- Item 6: the report reads "as loaded, its rows not refined against these
  data", and "refined over" only after Fit local structure.
- Item 7: the CSV's joint lines carry the warnings, with no NaN or null.
- Item 1: hold → free faded the row, and the report dropped it.

The evidence is in `~/.local/share/materia-review/2026-12-12/xi-joint-ui/review-fixes/`.

## Not done

- **For the owner: the project file (review item 2).** A file saved with a
  local CIF chosen writes `boxcar.plan.xiLocal = {source: "structure"}`.
  main's validator (30899b68) refuses it with "workspace.boxcar.plan.xiLocal.direction:
  expected one of "up", "down", got nothing". After a box is picked again, the
  file opens. The options:
  - **(a)** Keep `xiLocal` in its old shape, and put the structure choice in a
    new optional field that old readers ignore (e.g. `xiLocalSource`). It is
    cheap, with no migration. An old build opening the file falls back to the
    box, silently.
  - **(b)** Bump the schema version, with a migration. Old builds refuse
    every new file, with a clear version message; the migration code and its
    tests have to be kept.
  - **(c)** Accept that older builds refuse such files. Nothing to build, but
    the refusal names a field rather than a version.

  Nothing is built for it until the owner chooses.

- **S1** (the interval: ±esd against a profile likelihood) and **S2** (hold
  or free by default): the page shows ±esd and defaults to hold, as the core
  does. Both wait on the user.
- **The γ-form question for twins** waits too. Only the short Beta note is
  added.
- **The evaluator pool for the joint fit.** It runs in one worker; on a large
  cell with many free rows it takes minutes.
- **The local structure's rows cannot be edited on the page.**
  - Which rows Fit local structure frees is fixed: cell, positions and ADPs.
  - A position stuck at a symmetric start can only be named, not nudged.
- **The in-app Agent (Q3-3).**

## Second review and the user's decisions (2026-12-12)

Merged with #252 at a8d04ef3 (analytic Jacobian, `localRows` free by default,
the result's `forms`). The second reviewer's seven findings at 5f996ba2, each
fixed with a test that failed first:

1. **False fade after reopen (ADP model switched away and back).** The
   fingerprint hashed each row's bounds, and the spec builds a tensor row's
   bounds around the fit structure's own U: the switch seeds that from the
   refined ADPs, a reopen from the loaded structure (U_Ta1_1: −0.02…0.02 live,
   −0.0197…0.0203 reopened). So the earlier statement "a reopened page has the
   same bounds" was wrong. The fingerprint now reads a row still on its spec's
   bounds at the bounds the unseeded spec gives (what a reopened page holds),
   a row with other bounds at its own, and no bounds for a fixed or tied row.
   Nothing saved changes.
2. **The joint result goes stale whenever the last fit is cleared** (a Reset
   of rows already at their start): it is current only while the two-step
   reading is not blocked.
3. **The box window is left out of the basis for a local structure as
   loaded:** the joint request reads none.
4. **The report labels the joint warnings** "ξ:" / "d:" (one function for the
   page and the report).
5. **Markdown folds line breaks** in stored warnings and names.
6. **Layout at 1440 × 900:** the joint warnings list keeps to two lines and
   scrolls; a long local name is cut with an ellipsis, the full name in the
   tooltip.
7. **PROJECT_FORMAT.md** documents `basis.averageModel` and `localModel`.

The user's decisions:

- **(a) Project file.** `boxcar.plan.xiLocal` keeps its old shape (a box).
  The choice of the local structure is the new optional `xiLocalSource`
  ("box" · "structure"). A file this branch writes passes main's validator;
  an earlier build ignores the field and reads the box. This replaces the
  `{ source: "structure" }` shape described above, which the validator now
  refuses as main does.
- **(b) Free is the default** for the joint fit's local rows on the page;
  hold stays an option.
- **(c) The caution** "ξ assumes a crossover form; it is not a domain or twin
  size." shows with ξ on the page and in the report, with Δχ² between the
  forms (sphere − exp) for the two-step fits and the joint ones, counted as
  the MCP tool's `forms`. No laminate form.
- **(d) No "check interval" button;** a later follow-up.

## Checks

At the branch head: `tsc -b`, eslint on the changed files, and the full
vitest suite (see the pull request).
