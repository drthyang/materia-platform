# 2026-12-21 · Back through an old project

## What changed, and why

Since the powder page shows a tied row at its tie's value (2026-12-21), opening a
project saved before brings such rows into line. The page then differs from the
step it was opened from. Back asks "has anything changed since this step?", found a
change, recorded it as a step and returned to the step it was on, every time.
Refine and Save recorded the same step.

`isCurrentStep` ([openedStep.ts](../../src/app/openedStep.ts)) compares the page with
the step **as it opens**: read as a project is, put on its page, and written as the
page writes it with nothing changed. If they are equal, there is nothing of the user's to
record. Back, the History menu, Refine and Save ask it; the three pages share it. It
is worked out from the step alone, so it does not depend on when the user clicks.

## Evidence

- `src/app/ui/backOldProjects.dom.test.ts` (9 tests), in the mounted app, for powder,
  single crystal and PDF: a project of four steps with tied rows at old numbers goes
  back in three presses and gains no step; a change made after opening is kept.
  Without the change, Back returned to step 4 in each of eight presses.
- A reviewer's three projects, one powder and two single crystal (one of them with a
  fit before the tie): three presses, and four steps before and after.

## What changes for users

Only this. No value, fit or file changes. A step that Back added before stays in the
history of a project saved with it.

## Checks

`npm run lint` and `npm run build` are clean. `npm test`: 524 files passed, 42
skipped; 5097 tests passed, 404 skipped; 0 failed.
