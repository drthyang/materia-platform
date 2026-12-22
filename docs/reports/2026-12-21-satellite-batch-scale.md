# 2026-12-21 · A batch of satellites alone: its scale held

The owner's decision (2026-12-21), after the plain reading that the data cannot tell such a
batch's scale from the size of the moment: "okay, for this exceptional situation, hold it
with warning."

## The physics

A batch whose reflections are all satellites has only magnetic intensity, k·k_b·|F_M|²,
and |F_M|² goes as m². Doubling k_b and dividing every moment by √2 leaves every
calculated intensity of that batch the same, and the nuclear batches do not see the
moment. So k_b and m cannot be refined together: one of them must be given. MATERIA gives
k_b, held at the first nuclear batch's scale, which assumes both batches were normalized
alike (the same monitor, the same counting); a ratio known otherwise, from the monitor
counts for example, is typed as the row's value.

The row that ties the two is the batch's own scale row; when the batch of satellites is
batch 1 (which leads and has no row), it is the first nuclear batch's row, against it.
Both are made held at 1 by the page's spec already (`buildSingleCrystalSpec`): what is new
is what keeps them so and what says so.

## What changes

- `src/app/satelliteBatchScale.ts`: which batches, which row, the warning, and the hold
  when a project opens.
- The parameter panel and the Validation view: the warning, one line, why behind "?".
- The report: the same, among its notes.
- The Agent: `get_state` `data.satelliteBatchScale`; `set_free` on that row always shows
  the user the card, even in auto mode (`Plan.alwaysAsk`).
- A project saved under a model with the row free: opened held, at its saved value, with a
  notice.

Nothing changes without a magnetic model, or for a file without such a batch.

## Evidence

`src/app/satelliteBatchScale.test.ts`: held at 1 in both cases (a later batch; batch 1
leading); the moment of the data, 2 µB, back with the ratio 3 typed, and 2·√(7/21) µB with
it held at 1; the warning when freed; nothing for a file without such a batch; the report
and `get_state`; the Agent's card; a project saved with it free.

## Review round 1

| Item | Before (reproduced) | Now |
| --- | --- | --- |
| 1. A fitted batch holds both | Held and "cannot tell", though that batch fixes the moment: 3.305 µB for 3 | Nothing said or asked; the row is held at 1 from load, as every batch scale row is on `main`; freed, the fit finds the ratio 2.5 and 3 µB |
| 2. Judged on the reflections the fit takes | On the measurement: a batch whose one nuclear reflection was omitted was not flagged | On the fitted set (omissions, range, filter) |
| 3. A deliberate choice | A row freed on purpose re-held on every open and on Back | No hold on open: a project carries no version this change could tell apart (`appVersion` is not bumped per change); a saved free row stays free, and the page says the moment is not determined. History restores what it recorded |
| 4. The words | "at the first nuclear batch's" whatever the ratio; no row or warning for unnumbered nuclear reflections | The ratio given ("at 3 times"); every row of the relation; the first numbered batch and the unnumbered reflections share one scale, said, with no row to type a ratio in. No nuclear batch: nothing (the overall scale and the moment are then one question, not this one) |
| 5. The default | A batch that became satellites alone kept a free scale; a new one started at 1, not at the first nuclear batch's; Refine structure freed it | A batch new to the page starts held at the first nuclear batch's; Refine structure leaves batch scales as they were |

## Review round 2 (the last)

The rule is now the actual scale relations, judged on the reflections the fit takes:
each batch with a scale row is a unit; the batch without one and the reflections without
a batch number share the overall scale. The moment is determined when some unit holds
both satellites and nuclear reflections, or when a unit of satellites and one of nuclear
reflections both have a fixed scale (no row, or a held one). A held row is said, and
freeing it asks the user, only when it alone ties the moment to the nuclear reflections.

| Item | Before (reproduced) | Now |
| --- | --- | --- |
| 1. Claude: batch 2 held at 1, batch 3 freed (true 1.7) | "not determined" and a card for batch 3 | Batch 2's held line only; batch 3 freed without a card; the fit gives 3.000 µB and 1.700 |
| 1. Codex: unnumbered nuclear, satellites in 1 and 2 | "Undetermined", a card on bscale_2 | Nothing: the unnumbered reflections and batch 1 share the overall scale |
| 2. Codex: batch 1 omitted, scales 2.5 and 4 | Ratio 4; the default 1; bscale_2 freed without a card | Ratio 1.6; the default 2.5; the card on bscale_2 |
| 3. Refine structure on a plain two-batch file | bscale_2 left held (main marks it free) | As main, but for the held scale that alone ties the moment |
| 4. Words | "the reflections without a batch number's, the first with nuclear reflections"; "set it with no row" | "held equal to that of …"; no row case gone (that unit holds both) |
| 5. This report | "Nothing held, said or asked" for the mixed case | As it is: held at 1 from load as on `main`, nothing said |

The earlier text that Guided refine never frees batch scales was wrong: on `main` it
marks every row free after the fit; that is kept, but for the tying scale.

