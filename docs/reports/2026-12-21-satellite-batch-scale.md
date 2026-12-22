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
| 1. A fitted batch holds both | Held and "cannot tell", though that batch fixes the moment: 3.305 µB for 3 | Nothing held, said or asked; freed, the fit finds the ratio 2.5 and 3 µB |
| 2. Judged on the reflections the fit takes | On the measurement: a batch whose one nuclear reflection was omitted was not flagged | On the fitted set (omissions, range, filter) |
| 3. A deliberate choice | A row freed on purpose re-held on every open and on Back | No hold on open: a project carries no version this change could tell apart (`appVersion` is not bumped per change); a saved free row stays free, and the page says the moment is not determined. History restores what it recorded |
| 4. The words | "at the first nuclear batch's" whatever the ratio; no row or warning for unnumbered nuclear reflections | The ratio given ("at 3 times"); every row of the relation; the first numbered batch and the unnumbered reflections share one scale, said, with no row to type a ratio in. No nuclear batch: nothing (the overall scale and the moment are then one question, not this one) |
| 5. The default | A batch that became satellites alone kept a free scale; a new one started at 1, not at the first nuclear batch's; Refine structure freed it | A batch new to the page starts held at the first nuclear batch's; Refine structure leaves batch scales as they were |

