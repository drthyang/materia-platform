# The plots' y axis: data on an offset, and a y zoom of its own

The user's report of 2026-12-09, with a NOMAD time-of-flight file from the
facility's autoreduction: "Some users' data has larger amplitude and offset
and the interface can't show the data clearly. I want to improve the zoom
mechanics."

## The finding

After the bin widths are divided out, every bank of that file lies between
about 100.0 and 101.2: a diffraction signal of about 1 on an offset of 100.
The powder plot's intensity axis always ran from 0 to the tallest point, so
the whole pattern was the top 1 % of the frame, a flat line at any x zoom.
Zooming could not help: the wheel and the pinch zoom x only, **y auto**
changed nothing, and a Shift + drag box cannot be drawn inside 1 % of the
plot's height.

## What changed, and why

| Item | Built as |
| --- | --- |
| The automatic y range | `autoYRange` (`visualization/plotView.ts`), called by the powder plot for the data in view (obs ± σ). The axis keeps 0 while the data then fill at least half its height (lowest point under half the highest). Otherwise it runs from the lowest point to the highest, with 6 % of that range added at each end. A signed axis (G(r)) does the same for data far from zero on either side of it. |
| Small data | An intensity axis no longer has a floor of 1 on its top: data with a maximum of 0.02 get an axis of 0 to 0.0212, where they were the bottom 2 % of a 0 to 1.06 axis. |
| The difference band's floor | 2 % of the automatic y range in view, where it was 2 % of the tallest point. On an axis from zero the two are equal. On an offset of 100 the old floor was 2, twice the peaks, so a model with no peaks at all drew a flat difference. It no longer follows a y zoom. |
| y tick labels | `formatY`: thousands as `12.5k` only while a tenth of a thousand tells adjacent ticks apart, else the number in full (`50020`, where three ticks read `50k`); up to six decimals, where three made `100.0001` and `100.0002` both `100.000`. The S(Q) panel's labels likewise. |
| A y zoom on the y axis | `usePlotInteraction`: with the pointer left of the frame, beside the main band, the gesture that zooms x in the data area (Ctrl / ⌘ + wheel, a pinch, or a plain wheel where the page does not scroll) zooms y about the value under the pointer; a drag moves y, the value pressed staying under the pointer; a double-click returns y to automatic and keeps the x zoom. The pointer becomes an up-down arrow there. |
| A y zoom from the data area | Alt / ⌥ + wheel zooms y about the value under the pointer. Alt is a zoom key of its own, so it never scrolls the page. |
| Keyboard | Shift + ↑ / ↓ zoom y by 1.5 about the baseline: zero where the axis shows it, else the end of the axis nearest zero (the floor of data on an offset). Plain ↑ / ↓ are left to the page's scroll. |
| Limits | `yLimits`: a y zoom or pan stays within four spans of the whole data's automatic range beyond either end, and above a millionth of it. Wide enough to bring a calculated curve far off the data into view. |
| A fixed range cuts the curves | With y fixed by the user (any of the above, a tall box zoom, or the y button) the series are clipped at the ends of the range. They used to be held at the frame's edge, so a peak zoomed past the top read as a plateau. With y automatic nothing changes: a calculated curve beyond the observed range still runs along the edge. The S(Q) curve is clipped to its frame as well. |
| Which plots | The powder pattern, G(r) and the magnetic page's pattern (`WorkbenchPlot`), and S(Q) (`ReciprocalPanel`). A plot that gives the hook no y range keeps the x-only behaviour everywhere. |
| Coalescing | Wheel events within one animation frame each count: the pending y range is read back before the next step, as the x window's is. |
| Words | The gesture tooltip, the y button's title, the plot's accessible description (`touchInput.ts`, `PlotControls.tsx`) and the User Guide's "Zoom, pan and the cursor readout". |

## Evidence

- `src/visualization/plotView.test.ts`, closed-form cases: the axis from zero
  with 6 % headroom for min 40, max 1000 and for min 499 (just under half);
  the switch at min = max / 2 exactly; [100, 101.2] → [99.928, 101.272], the
  data then 1 / 1.12 of the axis; the same ratio rule at 10⁷; flat data; data
  under 1; the signed axis about zero and on an offset of either sign; a y
  zoom keeping its anchor's fraction, in and back out; the limits ([100, 102]
  → [92, 110], narrowest 2 × 10⁻⁶); the pan stopping at them; the keyboard
  anchor.
- `src/app/ui/plotYGestures.dom.test.ts`, the hook in a DOM on a 400 × 300 px
  frame whose user units are its pixels (automatic y 100 to 102): 11 cases.
  One wheel notch on the y axis is e^−0.3 about the value under the pointer;
  two events in one frame both count; the same wheel in the data area zooms x
  and not y, with Alt y and not x; a 60 px drag shifts y by 0.5 with the span
  held; a drag in the data area still pans x; the two double-clicks;
  Shift + ↑ / ↓ about the floor and plain ↑ not prevented; the limit; the
  pointer report; a finger does not drag y; a plot without a y range keeps x.
- `src/app/ui/plotLayout.test.ts`: the tick labels as before on an axis from
  zero, and distinct on an offset.
- The user's file in headless Chrome against the dev server (bank 1, 3324
  points, no structure loaded), 19 of 19 checks: the axis on load is 100.217
  to 100.706 with ticks 100.3 to 100.7 (it was 0 to 100); Ctrl + wheel on the
  y axis × 4 gives a span ratio of 0.301194 (e^−1.2) with the anchor's
  fraction held to 2 × 10⁻¹³ and x untouched; a 60 px drag shifts y by
  0.034957 against 0.034957 expected; the double-clicks, Alt + wheel
  (0.548812 = e^−0.6) and the keys as above; no page error.
- The bundled demos in headless Chrome, 6 of 6: the Mn₃Ga pattern still opens
  on an axis from 0 (0 to 1204.5); zoomed twelve notches at three places it
  reads 0 to 210.5, 43.2 to 62.8 (the background alone in view) and 0 to
  78.2; G(r) still spans zero, and its y-axis wheel and double-click work.
  A synthetic S(Q), 5 of 5: wheel, anchor, drag and double-click on the y
  axis.

## What changes for users

Data on an offset larger than their own spread open with the pattern filling
the frame. A pattern on a low background looks as before at full range; a
zoom onto a region where only a high background is in view now fills the
frame with it, noise included, where it was a band near the top. As the view
is panned across regions of different background the axis can change between
"from zero" and "follows the data" at the half-height switch.

The y axis takes a wheel, a pinch, a drag and a double-click; Alt + wheel and
Shift + ↑ / ↓ zoom y. A fixed y range cuts the curves at its ends.

Display only: no value, weight, R factor or refinement result changes.

## What it means for the validation

Nothing the Agent or an MCP client reads changed: no tool, description,
output or number. No golden or model-text snapshot moved.

## Not done

- No y buttons were added beside − and +. A touch screen has no wheel, Alt or
  Shift, so it gets the new automatic range and the y button, but no manual y
  zoom.
- The half-height switch is one threshold with no hysteresis; whether a pan
  should keep the axis it started with is the user's to say.
- The wR on the page is very low for such data because Σw·y_obs² is the
  offset's. The user noticed it during this change. It is untouched here; the
  background-subtracted Rwp′ is already in the Validation view, and showing
  it beside the headline wR is a change of its own.
- `scripts/plot-interactions-check.mjs` was run and did not complete: V2a,
  V12x, V12 and V3f failed and the phone block timed out on page load. V12's
  cause was measured with this change reversed: loading the script's
  100 000-point pattern took 51 s there with long tasks of 7.5, 15.4 and
  28.5 s, against 21.5 s with 6.9, 14.5 and 27.3 s with the change, so it is
  not this change's. V2a looks for a hint text the app no longer shows, V12x
  reports 99 999 of the 100 000 points loaded, and V3f compares the readout
  with the file's row at the same index. Those three were not re-run on the
  old code, so that they predate this change is a reading of the checks, not
  a measurement. No y checks were added to the script.
- Not looked at in the app's own browser pane, only in headless Chrome. The
  wheel checks ran in Chrome on macOS; Safari's gesture events on the y axis
  still zoom x.
- The User Guide's Zoom entry still quotes an older wording of the plain-wheel
  hint ("Use Ctrl + scroll to zoom"); it was already out of date and is left.

## Checks

At the change's head: `npm run lint` is clean and `npm run build` (with
`tsc -b`) passes. `npm test` was run on the same source files before
`plotYGestures.dom.test.ts` was added and before the documents were written:
470 files passed, 42 skipped; 4285 tests passed, 403 skipped; 0 failed. The
new file was then run on its own: 11 of 11.
