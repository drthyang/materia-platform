# User guide

This guide shows you how to run a refinement in MATERIA Workbench, one task at
a time. It names each control as the app labels it; some labels appear in
capitals on screen. The science docs are linked where you need them. What the
app does not do is in [LIMITATIONS.md](./LIMITATIONS.md). For a guided
5–10 minute tour, follow [DEMO_SCRIPT.md](./DEMO_SCRIPT.md).

**Contents**

1. [Before you start](#1-before-you-start)
2. [Open the app and try a demo](#2-open-the-app-and-try-a-demo) · [On a phone](#on-a-phone)
3. [Files you can load](#3-files-you-can-load)
4. [Powder (Rietveld) refinement](#4-powder-rietveld-refinement)
5. [Magnetic structures](#5-magnetic-structures)
6. [Single-crystal refinement](#6-single-crystal-refinement)
7. [PDF and magnetic PDF](#7-pdf-and-magnetic-pdf) · [Subgroups](#symmetry-modes-and-subgroups) · [The 3D Model's modes](#the-3d-models-modes) · [Boxcar scan](#boxcar-scan)
8. [Judge a fit](#8-judge-a-fit) · [Posterior](#posterior-sampling)
9. [Save and export](#9-save-and-export)
10. [The Copilot](#10-the-copilot)
11. [Where to go next](#11-where-to-go-next)

## 1. Before you start

- **Nothing to install.** The workbench is a static web page. It runs in a
  modern browser on any operating system.
- **Your data stay on your machine.** The browser reads your files locally and
  uploads nothing.
- **Public beta.** Read the [scope statement](./LIMITATIONS.md#scope-statement)
  and [cross-check](#cross-check-before-you-publish) what you publish.

## 2. Open the app and try a demo

Open [drthyang.github.io/materia-platform](https://drthyang.github.io/materia-platform/).
The start page shows the **Structure**, **Data** and **Instrument** cards above
**Start with a demo**.

1. Click a demo card.
2. The demo opens on a converged refinement. Change anything you like.
3. To leave, click **Close** in the header. It returns to this start page. If
   you changed anything since the demo opened, it asks first (see the table
   below).

- **Rietveld · Mn₃Ga neutron TOF**: a two-phase fit of POWGEN time-of-flight
  data, Mn₃Ga with a MnO impurity. At 600 K the sample is paramagnetic. It
  opens at wR 3.88 % (GoF 2.96) on a three-point log-interpolate background,
  with the scale, background and cell of both phases free.
- **Rietveld · NOMAD TOF, bank 4** (GaTa₄Se₈ neutron TOF): a one-phase fit
  of NOMAD bank 4 at 300 K with the bundled 2023A instrument file, over
  3000–17067.65 µs. It opens at wR 2.48 % (GoF 6.38) with the scale,
  background and cell free. The sample's Lorentzian microstrain sits at 0, on
  its bound: the instrument file does not describe the bank's long time of
  flight ([LIMITATIONS](./LIMITATIONS.md)). The Data card's bank chooser
  reads the file's other banks, each with its own fit window.
- **PDF · GaTa₄Se₈ X-ray G(r)**: a real-space fit of synchrotron
  total-scattering data at 299 K, with the cubic average structure.
- A third, magnetic demo (local data) appears only in a local development build that
  has the git-ignored data folder. Its data are unpublished. It opens on the
  magnetic page with its moments refined against the nuclear model, which is
  held: only the moment rows are free.

| Header control | What it does |
| --- | --- |
| **Powder** · **Crystal**, **Rietveld** · **PDF** | Indicators: the sample form and the technique of the loaded data |
| **Nuclear** · **Magnetic** | Switch between the refinement page and the magnetic page |
| **Save** · **Open** · **Close** | Save the session as a project file, open a saved one, or close the project and return to the start page. **Close** asks first when there are changes since the last **Save** or **Open** (or since a demo was loaded), and always for a project built from your own files that you have not saved: **Save** downloads the file and closes, **Discard** closes without saving, **Cancel** keeps working. A refinement that is still running is cancelled |
| **Export ▾** | The report and the files for the active technique |
| Memory pill (under **GPU**, e.g. `184 MB`) | The memory the app holds, and a bar for its share of the device's memory (orange past half, red past three quarters). In desktop Chrome it counts the page and the workers the fits run in, measured at the browser's next garbage collection, so it can be up to about 20 s old and may miss a short fit. Elsewhere in Chromium it counts the page alone and says **page**. Safari and Firefox report no memory, so the pill does not appear there. It is hidden where the header takes two rows (1100 px and narrower) and on touch screens. On the live site the full measurement starts from the second visit, once the page's service worker is installed |

The data you load pick the page. A reflection list opens the single-crystal
page, a G(r) file the PDF page, and any other pattern the powder page.

### On a phone

The app works on a phone, upright or sideways. Up to 640 px wide (or on a
phone held sideways):

- **Prefit ↻** (or **Escape min ↻** once a fit exists), **Refine** and
  **Cancel** sit in a bar fixed to the bottom of the screen on the Rietveld,
  PDF and single-crystal pages, so a long parameter list never scrolls them
  away. While a fit runs the bar reads "Refining…" and **Cancel** takes
  **Refine**'s place. The bar hides while the Copilot is open or you type in a
  field.
- The cards stack in one column. **History** is the clock icon in the header,
  and back and forward are in its list.
- The **Copilot** bar sits under the action bar; tap it to open the Copilot as
  a sheet over the lower part of the screen. Its context meter stays folded
  until the window is 70 % full.
- On the Subgroups view, a row's detail opens as a full-screen sheet with
  **‹ Back** and **Activate** on screen. Chip rows (k-points, sites) scroll
  sideways.

Tablets and desktops keep the buttons in the parameter card.

## 3. Files you can load

| Kind | Formats | Load with |
| --- | --- | --- |
| Structure | CIF, or mCIF for a magnetic structure | **Load CIF…** on the **Structure** card |
| Powder pattern | Columns x, y and optional σ (`.xye`, `.xy`, `.dat`, `.txt`, `.csv`), decimal commas where semicolons or tabs separate the columns, or every number has one ([what is refused](./LIMITATIONS.md#input-and-output)); GSAS histograms (`.gsa`, `.gss`, `.fxye`); ILL D1B/D20 numor files; FullProf `INSTRM=6` files | **Load data…** on the **Data** card |
| Powder, view only | A GSAS-II CSV export, drawn with GSAS-II's own fit | **Load data…** |
| Instrument | GSAS-II `.instprm`, GSAS `.prm`, FullProf `.irf` | **Load instrument…** on the **Instrument** card |
| Single-crystal reflections | SHELX `.hkl` (h k l F² σ); FullProf `.int`; a GSAS-II reflection list, filtered to the loaded cell | **Load data…** |
| Magnetic satellites | A second `.int` or `.hkl`, indexed as the fundamental hkl of hkl ± k | **Load magnetic .int…** |
| Pair distribution function | `.gr`; `.sq` and `.fq`, transformed to G(r) on load; PDFgui `.fgr` fit files | **Load data…** |
| Project | `.materia.json` | **Open** in the header |

**Check `.hkl` reflections after loading.** The page reads them as
whitespace-separated columns, so in a SHELX HKLF 4 file an intensity of
10000.00 or more runs into the l index. FullProf `.int` files load correctly
([known issues](./LIMITATIONS.md#single-crystal)).

For a powder pattern, the app reads the x unit from the format, the column
header, the loaded instrument or, last, the data range. The **Data** card shows
the unit and range it read, and beside **unit** says which of those decided it —
**from the file header**, **from the instrument file**, **from the file name**,
**guessed from the value range** or **set by you**. A guess is shown in the
warning colour, because nothing in the file stated the unit. Pick another unit
from that menu to read the same file as that abscissa: the unit sets the
radiation, the peak shape and the whole parameter set, so the file is re-read and
parameter edits are lost. A G(r) file is read as neutron or X-ray from its
header, and as X-ray when it says neither.

### Load in this order

1. **Load CIF…** first. On the powder page it replaces the pattern with a
   synthetic one, so data loaded earlier are lost.
2. **Load instrument…**, for powder data. The x unit then comes from the
   instrument rather than the data range.
3. **Load data…**.
4. **Add CIF…** for each extra phase. Loading a pattern removes extra phases.

After you load your own CIF, **Clear** on the **Structure** card empties the
workbench and returns to the start page.

## 4. Powder (Rietveld) refinement

A refinement follows seven steps. This section covers steps 1–4, and
[Magnetic structures](#5-magnetic-structures) covers steps 5–7.

| Step | Task | Where |
| --- | --- | --- |
| 1 | Load the structure | **Structure** card |
| 2 | Load the instrument and the data | **Instrument** and **Data** cards |
| 3 | Refine the atomic structure, one parameter group at a time | Parameter panel |
| 4 | Judge the fit and check the structure | **Validation** and **3D Model** views |
| 5 | Find the allowed magnetic space groups | **Magnetic** page, steps 1–4 |
| 6 | Refine the moments with the structure | **Magnetic** page step 5, then **Refine** |
| 7 | Compare the candidate groups against the data | **Rank … candidates against the data** |

### Refine the atomic structure

Check the **Instrument** card first: it shows the beamline when known, and the
wavelength or difC. A file with several banks (a GSAS-II `.instprm` saved
with "Save all profile", a classic GSAS `.prm` with several `INS bb` banks, a
FullProf `.irf` with `END` between banks, a GSAS histogram with several `BANK`
records) is read one bank at a time: pick the
bank on the **Data** and **Instrument** cards. The instrument opens on the
data's bank, and the card says when the two do not belong together and offers
the right one. A line "Not used: …" names what the file has that the fit
leaves out; its "?" gives the details. A classic GSAS `.prm` record that is
incomplete, or holds a value that is not a plain number (`1D+0`, with
Fortran's D exponent, is one: write `1E+0`), is never completed with zeros.
When it is a bank's ICONS record, the card says "Bank N not read: …", the bank
is not offered, and the file's other banks are read; when it is the bank's
profile set, the card says "Bank N profile not read: …" and the bank is its
calibration alone, with the page's own profile. When the bank that was not
read is the bank of the data, no other bank is taken for it, however close its
difC: every fit is off until you load a corrected file or start from another
bank's parameters, as below. A `.prm` is read as GSAS-II's scripting reader
reads it, deliberately so in three places: a line with a `#` anywhere in it is
skipped; a file that does not end with a newline loses the last character of
its last line (end the file with a newline); and GSAS profile function 2
under the older `PRCF` header gives the three terms GSAS-II takes, with
GSAS-II's warning on the card that they are not valid profile coefficients:
ask for a GSAS-II `.instprm`.

A project keeps the instrument values as they were read and the file's text.
When a project made with an earlier version holds values from a `.prm` record
that is now refused, reopening it changes nothing on the page, and the card
says "Refine is off: <file> is not read as this project saved it." with the
reason behind "?". Every fit is off and the GSAS-II and FullProf bundles are
not written until you load the instrument file again (**Load instrument…**),
corrected where it is refused: the page then takes what the file gives. Time-of-flight data need a TOF instrument file with difC;
without one, the pattern is view-only. On load, only the scale, the background
and the cell are free, so the first **Refine** is safe.

**Calibrate the instrument from a standard (Copilot).** Load the data of a
NIST SRM 640e silicon standard (time of flight, every bank in one GSAS
histogram) with your instrument file as the starting point, and ask the
Copilot to calibrate the instrument. It asks for the temperature the data were
measured at (and, away from 22.5 °C, the silicon cell at that temperature),
calibrates each bank in GSAS-II's convention (the certified cell held, size
1 µm and Lorentzian microstrain 1000 held), reports each term with its esd and
any bank it could not calibrate cleanly, and offers the calibrated `.instprm`
to save. The page itself does not change. LaB₆, constant-wavelength data and
the thermal-expansion correction are not available yet.

**Default instrument parameters (NOMAD).** For NOMAD data loaded without an
instrument file, the **Instrument** card offers **Use default NOMAD parameters
(2023A)**. The data are recognised by the line `# Instrument: NOMAD` in the
file's own header; the file's name is not enough. The click loads the
facility's GSAS-II calibration file for run cycle 2023A, shipped with the app
(`examples/instruments/nomad/`, with a README on its origin), exactly as if
you had loaded it: pick the bank on the cards as for any multi-bank file.
Nothing is loaded without the click. While the default is in use, the card
shows "Default NOMAD parameters (2023A calibration): load the instrument file
for your own run cycle.", and the report and an exported bundle's README say
the same. The calibration changes between run cycles, and a wrong one shifts
peak positions and changes peak widths: use the default for a first look, and
load the instrument file from your own run cycle before you report a result.
Loading it removes the line. The default has five banks; for a data bank it
does not cover (the lowest-angle bank, the sixth in a NOMAD GSAS file) the
card says so and offers nothing.

**The instrument follows the data's bank.** With an instrument file of several
banks loaded (yours or the default), choosing another bank on the **Data** card,
or loading new data, also switches the instrument to the file's bank for it, by bank number checked
against the DIFC the data file states. The instrument rows take the new bank's
values from the file, replacing what a fit had refined for the old bank. The
Instrument card and the changed rows are marked "Instrument switched to bank N
with the data bank" until your next action, and the History step reads
"Instrument bank N, following data bank N" (for new data, the load's own step
names the instrument bank); **Back** undoes the data bank and the instrument
bank together. When the file has no bank for the data's bank, nothing is
switched and every fit is off (**Refine**, **Prefit**, the magnetic step's
**Rank** and **Refine moments**, the posterior's **Sample**): another bank's
calibration places the peaks at the wrong positions. Load that bank's
instrument file (the card's **Load instrument for bank N…**), choose a data bank
the file covers, or start from another bank's parameters: the card's list opens
on the bank whose difC is closest to the data's DIFC, with the difference in
percent, and **Use bank M's parameters as a starting point** puts that bank on
the page. Refining is then allowed, and the Instrument card, the Validation
view, the report and an exported bundle's README say that the parameters are
another bank's: refine DIFC and Zero, and check the peak positions.

1. Click **Refine**. The curve updates as the fit runs, and **Cancel** stops it.
2. Free the next parameter group and click **Refine** again. Use this order:
   **Instrument / profile**, **ADPs (thermal)**, **Positions**, **Occupancy**,
   **Microstructure**, **Corrections**.
3. [Judge the fit](#8-judge-a-fit) before you free more. Free occupancies only
   for a reason: they correlate with the scale and the ADPs.

In the parameter panel, click a row to switch it between **● free** and
**○ fixed**. Type a value and press Enter to set it. Tick **all** to free a
whole group. A **= tied** row follows another parameter, and a **calib** row
holds the instrument calibration. **Reset** restores every starting value and
keeps every row and its free or fixed choice (on every page).

Open a group for its model controls:

- **Background**: the **function** (such as **Chebyshev**) and its **terms**.
  New data start on Chebyshev with 4 terms; POWGEN time-of-flight data (an
  instrument file that names POWGEN or PG3, or a data file named `PG3_…`
  with an instrument file that names no instrument; the Instrument card then
  reads "POWGEN (guessed from the file name)") start on
  **Log interpolate** with
  3 points. Either is a starting choice: change it here, and a saved project
  keeps the one it was saved with.
- **ADPs (thermal)**: **anisotropic (U tensor)**, once an isotropic fit
  converges.
- **Microstructure**: set **model** to **isotropic**, **uniaxial** (2θ data
  only) or **generalized** ([MICROSTRUCTURE.md](./MICROSTRUCTURE.md)).
- **Instrument / profile ▸ corrections ▸ asymmetry** (axial divergence, 2θ
  data): on from the load when the instrument file gives S/L and H/L
  (GSAS-II's SH/L), at the file's values, its rows held (H/L follows S/L
  unless the file gives them different values). Untick it to switch
  it off. A file without them leaves it off, and a saved project keeps the
  setting it was saved with. With it on, the report says in one line how many
  peaks lie outside the range the asymmetric peak is accurate in
  ([LIMITATIONS.md](./LIMITATIONS.md)).
- **Shared site**, under the plot when atoms share a site: **tie position**,
  **tie ADP** and **hold composition**. The site's occupancies always sum to
  its total: the last one follows the others ("= tied"). Set a total below 1
  (vacancies) in the **Occupancy** group; a last occupancy outside [0, 1] is
  flagged under the parameters, never clamped. The PDF page does the same.

### When a B refines to 0

A B_iso that ends on its lower bound (0) has no meaningful esd, and usually
absorbs an error elsewhere: check the background, absorption and the
correlations first ([Judge a fit](#8-judge-a-fit)). The powder page then shows
a ⚠ **B at its lower bound** notice over the parameter list. It names the atom
("B(W1) is at its 0 bound") and lists the options, ranked, each in one short
line with its own **Apply** ("Tie to B(Co1) = 0.6(2) Å² (same 6-O coordination,
different cation)", "Hold at 1.453 Å² (starting value)"). The **?** beside
each line holds the rule's full sentence: the source, the species, the
reasoning.

- **Preferred: a tie to a site of the same element** that refined sensibly
  (O2 → O1). The common B still refines.
- **Alternatives: a tie to another cation with the same coordination** (as many
  of the same ligands). A ⚠ beside the line carries the caution, such as
  "a different cation (W⁶⁺ vs Co²⁺): check it is physically sensible".
- **Alternative: the starting structure's B** for that site (a CIF's U_iso is
  read as B = 8π²U), held fixed. It is used as it stands: the app has no
  temperature model for B.
- **No value**, when there is none of these. The app has no documented table
  of typical B values, so it proposes none, and never an arbitrary floor.

With two or more B's on their bound, **Apply all** in the notice's head
applies each one's first option: the one marked preferred, otherwise option 1.
Its tooltip lists the option it takes for each B. It is one History step, so
one **Back** (⌘Z) undoes all of it. A single **Apply** changes the model, which
drops the fit, so the other B's options go until you refine again: to take the
first option for every B from one fit, use **Apply all**.

Nothing changes until you choose. The Agent's `apply_adp_proposal` picks an
option of this list: asking first, its card shows every option with its pick
preselected, and you may pick another or decline. In auto mode its pick
applies without a card, and the notice, the History and the report say it was
the Agent's choice in auto mode, with the options not taken.
Applied, the notice says so in one line ("B(W1) hit 0 → tied to B(Co1) =
0.6(2) Å² (same 6-O coordination, different cation); not measured on its
own", the tied value as the last fit gives it; or "B(O1) hit 0 → held at
0.800 Å² (starting value); not measured"), with the options not taken behind
its **?**. The row is an ordinary **= tied** or fixed row, saved like any
other, and listed under **Limitations** in the report. **Release** (or ⌘Z) frees it
again. If a conclusion rests on that B, sample its posterior first
(**Posterior** view).

### When the fit is stuck

The engine is local and needs a reasonable start
([REFINEMENT_ENGINE.md](./REFINEMENT_ENGINE.md)). The button on the left of
**Refine** keeps the best of several starts. It reads **Prefit ↻** before a
refinement result exists: a Le Bail cell pre-fit, then broad restarts. On 2θ
data, a Le Bail fit that does not settle is fitted again from the low angles
up, where a wrong cell misplaces the lines least. Once a fit
exists it reads **Escape min ↻**: a few restarts around the fit, for when
**Refine** has stalled.

### Go back to an earlier step

**History ▾** in the header lists the steps of the session: each refinement,
each load, each magnetic-model change and each reset. Changes made since the
last step (freed parameters, edited values, settings) become an **Edit** step
when the next refinement starts. The newest step is at the top, with its wR,
and a sparkline shows wR along the path. The parameters keep the whole right
column.

- Click a step to go back to it. The list stays open, so you can click through
  steps and compare them on the plot. Click outside it or press Esc to close
  it. Nothing is lost: if you then refine, the new steps form a branch, and
  **other branches**, below the steps, lists the old ones.
- The circular arrows beside **History ▾** step back and forward. So do ⌘Z /
  Ctrl+Z and ⇧⌘Z / Ctrl+Shift+Z, except inside a text field. The current step
  shows to the left of the arrows, as the list words it, where the header has
  room, on up to two lines. On a phone the arrows move into the History
  list, and up to 1280 px wide the menu shows as a clock icon.
- ✎ names a step, such as "before ADPs".
- The history is saved with the project. Between saves it is kept in the
  browser. After a reload, the start page offers to restore the last session.
- **Other branches** lists where each old branch ends; from there, back and
  forward walk along it.

The single-crystal and PDF pages have the same menu. There, adopting a boxcar
box, applying distortion modes or a subgroup, and handing over a spin model or
magnetic model are steps too. Loading a new dataset starts a new history.

### Fit window, axis and phases

- Drag the blue handles on the plot to set the fit window. **Reset range**
  returns to the whole pattern, and **optimize view** zooms onto the window.
- On time-of-flight data the fit window also sets where the reflections
  stop: every reflection down to one peak support (20 peak widths) below the
  window's short-d edge is calculated, none below. A Lorentzian tail reaches
  further than that; it is drawn only for the reflections in the list. The
  line under the plot toolbar says where they stop and why ("Reflections down
  to d … Å, one peak support below the fit window's edge"). Where one peak
  support would reach below half the edge's d, the list stops at half, and
  the line says so ("…, half the fit window's edge (… Å): a full peak support
  would reach further"). A narrower window at short d fits faster and changes
  nothing above it.
- The list stops earlier where the model is not valid: below a d where the
  instrument file's peak terms give no peak (σ², α or β not positive), and,
  for X-rays, below d = 0.25 Å (the form-factor table's range). The points
  there are left out of the fit, wR and GoF, and the line, in amber, says how
  many and why.
- When the window reaches well below the last resolved lines (a fresh page
  fits the whole pattern), the same line names the d where they stop and
  suggests trimming the window there. The Copilot's `check_fit_range`
  proposes the same cut. Below that d the lines merge; they are calculated,
  so the fit is complete, only slower.
- Click a Bragg tick to spotlight its (hkl). The unit buttons (**2θ**,
  **d**, **Q**, **TOF**) change the axis only.
- To add a phase, load the data, then click **Add CIF…**. Each phase gets its
  own scale, cell, atoms and tick row; the profile and background are shared.
  Click **×** on a phase badge to remove it.

### Can lines (neutron data)

Is an extra peak, one the refinement does not capture, a line of the
vanadium or aluminium can (or an aluminium cryostat shield)?

- Tick **Can lines** beside the unit buttons. Two tick rows join the phase
  ticks: **V can** and **Al can**. A tick's solid part is the line's
  strength per volume of metal, so vanadium's lines are drawn a few percent
  as strong as aluminium's. The faint mark above it only shows where the
  line is. Each extra peak that lines up with a can line is labelled on the
  difference curve ("Al 220").
- **Validation** has a **Can lines** card that answers in one line, for
  example "1 extra peak lines up with a can line: 1.432 Å (Al 220)". The
  extra peaks that match no can line follow on the next line. **view →**
  opens the pattern at a peak.
  - The extra peaks are those that "What limits the fit" lists as "Lines no
    phase explains". The rule is behind the card's **?**.
  - A peak lines up with a can line when it is within one FWHM of the can
    line's own width: your instrument file's resolution at that line, or,
    with no file (or one that gives no profile), your profile there.
- Under that line, each can has its **d ×** scale (default 1): its lines sit
  at the room-temperature cell's d times it.
  - Beside a scale that is not 1, you see the shift it makes at the can's
    strongest line, in FWHM.
  - When the data file states the sample temperature (for example
    `Temperature: 10 K` in its header), a button offers the cooled value
    from the tabulated thermal expansion of Al and V.
  - A file that states no temperature (or 0 K, a reduction's placeholder)
    gets no button: type the scale yourself. A part away from the sample
    position shifts its lines too.
- One collapsed line counts the sample reflections the can lines sit under:
  their intensities may include the can. **show** lists them.
- The toggle and the scales are saved with the project. They are not History
  steps, like the axis unit. A project saved earlier opens with the toggle
  off and the scales at 1.
- Nothing is fitted or excluded for you, and the Copilot does not see it.
  The toggle is absent on X-ray data.

### Zoom, pan and the cursor readout

The pattern, the G(r) plot, the magnetic page's pattern and the S(Q) view all
work the same way. The line under each plot names the main gestures for your
device (⌘ on a Mac, Ctrl elsewhere, a pinch on a touch screen); hover, focus
or tap it for the rest. The 3D models carry the same kind of line beside
their View a / b / c chip: scroll or pinch to zoom, drag to rotate, and
right-drag, Shift + drag or two fingers to pan. The 3D models need WebGL: in a
browser without it their cards show "3D view unavailable" (the "?" says how
to check), and everything else works as usual.

- **Cursor.** Hover the plot. A vertical line marks the data point under the
  pointer. The readout gives x in the axis unit (2θ °, TOF µs, d Å, Q Å⁻¹ or
  r Å) to the precision of the data step, then obs (± σ when the file has
  one), calc, diff, the background and any partial curves at that point.
  Calc and diff are shown inside the fit window only, as they are drawn. On a
  diffraction pattern it also lists the reflections within about 4 pixels of
  the cursor, with phase, (hkl) and d. The readout only reads the data.
- **Zoom.** Ctrl + scroll (⌘ + scroll on a Mac) or a trackpad pinch zooms x
  about the cursor. Where the page around the plot scrolls, a plain scroll
  scrolls the page, and the plot shows "Use Ctrl + scroll to zoom". Where the
  plot fills a view that does not scroll, a plain scroll zooms. **+** and
  **−** under the plot zoom about the centre.
- **y.** y follows the data in view. An intensity axis starts at 0 as long as
  the data then fill at least half its height. Data on an offset larger than
  their own spread (a signal between 100.0 and 101.2, say) would be a flat
  line at the top of such an axis, so the axis follows the data instead, from
  just under the lowest point to just over the highest.
- **y zoom.** Put the pointer on the y axis, left of the frame (it turns into
  an up-down arrow). Ctrl + scroll (⌘ + scroll on a Mac), a pinch, or a plain
  scroll where the page does not scroll, zooms y about the value under the
  pointer. A drag there moves y up and down. Alt + scroll (⌥ + scroll on a
  Mac) zooms y from anywhere on the plot. **Shift + drag** a box to zoom to
  it: a flat box (under 20 px tall) zooms x only, a taller box also sets y to
  the box. Each of these fixes y, and the button under the plot then reads
  **y fixed**: the curves are cut at the ends of the range instead of
  following the data. Click **y fixed**, or double-click the y axis, to let y
  follow the data again; the x zoom stays. **y auto** fixes the range shown.
  A y zoom stops at four times the data's range beyond either end.
- **Pan.** Drag the plot, or scroll sideways on a trackpad (Shift + scroll
  with a mouse). Panning stops at the ends of the data.
- **Reset.** **Reset**, a double-click in the plot, or the **0** key shows
  the whole range with y automatic.
- **Keyboard.** Tab to the plot (it shows a blue focus ring). **+** and **−**
  zoom, **←** and **→** pan a tenth of the view, **Shift + ←/→** step the
  cursor one data point, **Shift + ↑/↓** zoom y about the baseline (zero, or
  the bottom of the axis for data on an offset), **0** resets and **Esc**
  hides the cursor. Plain **↑** and **↓** still scroll the page. A screen
  reader announces the readout.
- **Touch.** One finger scrolls the page up and down and pans the plot
  sideways. Two fingers pinch-zoom x. A tap shows the readout there. y
  follows the data; **y auto** fixes it.
- The zoom is kept through refinements and recalculations. It resets when
  you load other data or change the x unit. It is not saved in the project.

## 5. Magnetic structures

The magnetic page lists the magnetic space groups a propagation vector k allows,
and refines the symmetry-allowed moments
([MAGNETIC_SYMMETRY.md](./MAGNETIC_SYMMETRY.md)). The steps below are for
powder; [Single crystal and PDF](#single-crystal-and-pdf) lists what differs.

Refine the nuclear structure first, so the residual isolates the magnetic
intensity. Then click **Magnetic analysis →** or the **Magnetic** chip. On a
desktop the steps scroll beside the pattern and the 3D model, which stay in
view.

### Steps 1 and 2: magnetic ions and k

In **Magnetic ions**, click a site to include or exclude it. In
**Propagation vector k**:

1. Read **Detected residual peaks**. Each peak is numbered #n in the table and
   on the pattern. A long table shows its six strongest peaks and every peak
   in the search; **Show all … peaks** lists the rest. **near** gives the
   nuclear reflection a peak sits on, with its phase when there are several.
   Click a column header to sort by it (**#**, **d**, **I/σ**, **Δd→k**,
   **near**, **use**); a second click reverses it. The table opens in # order,
   which is d from large to small, and **default order** returns to it.
   Sorting only reorders: a long table shows the same peaks in any order.
   Click a row to mark that peak on the pattern, in the plot's own unit: the
   view keeps its zoom, and moves only to bring a peak that is out of view in.
   Click the row again to clear the mark.
2. Choose the peaks for the search with **I/σ ≥**,
   **include peaks at nuclear positions** and each peak's **use** box. To add a
   missed peak, click **+ Add peak from plot**, then the pattern.
3. Click **Search k from … peaks**, then a result row to use its k. A ✓ under
   **Δd→k (mÅ)** marks a peak that the current k explains.
4. Or type k, as fractions such as 1/2 or as decimals, and click **Set k**. The
   search proposes commensurate k only.

A k = 0 order adds intensity on top of the nuclear peaks. Every residual peak
then sits on a nuclear reflection, and a k ≠ 0 search has nothing to use. A
note says so. Keep k = (0 0 0) and go on to **Magnetic space group**;
**Use k = 0** sets it if needed. To search anyway, click
**Include them in the k-search**.

### Steps 3 and 4: framework and group

In **Symmetry framework**, pick **Magnetic space groups**, or
**Representation analysis** to tick irreps and get their isotropy subgroup.

Representation analysis works at any commensurate k. The line under
**Magnetic space group** gives Γ_mag first, such as "Γmag = 1 irrep 1 ⊕
2 irrep 2 ⊕ 3 irrep 3 at A" for Mn₃Ga at k = (0, 0, ½), the A point of
P6₃/mmc. Below it, each irrep is listed with its dimension and its modes on
your first ion. The irreps are named generically, by the k-point and "irrep
n of m", as on the Subgroups page
([ADR 0004](./adr/0004-generic-irrep-labels-in-the-app.md)). Tick one irrep,
or several to mix them. A multidimensional irrep also takes an
order-parameter direction from the menu beside it, such as (a,0), (a,a) or the
generic (a,b). The box below names the magnetic group of that order
parameter, with its setting (at k ≠ 0, its magnetic cell), and the candidate
of the group list in the same class; step 5 models that candidate. Its **?**
lists the other irreps the group allows too. At a two-arm k (such as
(⅓,⅓,0)) the irreps and their modes are listed, and no group is named.

In **Magnetic space group**, the candidates are grouped by index. Work top-down:
only the sections of the **maximal** groups that carry a moment on your sites
start open (marked "— maximal"), because the ordered phase is usually a maximal
subgroup. Maximal is containment, not index: no candidate above the group gives
your sites a moment, and such a group can sit at index 4, 6, 8 or 12. Each row
shows the group's type (I to IV; at k ≠ 0 it is IV, the k turning some lattice
translations into anti-translations), the BNS/OG symbol of the group in its
magnetic cell with its setting against the parent cell, and a **… moment dof**
badge: the moment parameters its fit refines on your sites, every split orbit
counted and co-located ions sharing one moment. A greyed **moment forbidden**
row allows no moment on your sites. At a two-arm k (such as (⅓,⅓,0)) the rows
are decorations of the little group for the Fourier moment model, marked
**two-arm k** and "not a magnetic space group label". Click a row to preview
it. When a
candidate's symbol needed a change of setting, the 3D view's **Cell** control
can also show its standard cell (at k ≠ 0, the magnetic cell).

#### Rank the candidates against the data

1. Click **Rank … candidates against the data**. It refines the moments of each
   moment-allowing candidate in the open sections, with the nuclear model
   fixed. **all …** ranks the collapsed sections too.
2. The rows sort by fit, with wR, the change from the **nuclear only** fit and
   the moment sizes. Click a ranked row to preview its refined moments.

The ranking fits each candidate once, to compare them. **Refine moments**
(Step 5) also re-refines the scale and the background, so for the same group
its wR can read lower and its moment a few per cent higher than the ranking's.
The **nuclear only** value stays the nuclear-only fit's after Refine moments.

Ties are expected, because a powder pattern often cannot tell symmetry-distinct
models apart. Candidates within the noise of the best fit by Hamilton's test are
marked ≈. Among them the ★ goes top-down: to a group none of the others
contains, then the lowest index, then the fewest moment parameters.

Two groups can give exactly the same powder pattern. When the rule above
cannot split them, a note says they are **indistinguishable by powder** and
names both, each with the ions its moments sit on. The ★ goes to the one with
a moment on more of the chosen ions. Only other data (a single crystal, the
physics of the ions) can choose between them.

If no candidate beats the nuclear-only fit, a note says so. The pattern may be
paramagnetic, the moments may be too small, or k may be wrong. Check the
residual before you trust any moments.

#### The candidate on the pattern

The **Powder pattern** card draws the nuclear fit plus the selected candidate's
magnetic intensity, which also appears alone as the **magnetic** curve. Tick
rows mark each phase's reflections (**nuclear** for a single phase), where k
allows satellites (**G ± k**), where the group keeps them (**allowed**) and the
unexplained peaks (**residual**). A plausible k puts a
**G ± k** tick under every residual peak. A plausible group keeps those peaks in
the **allowed** row.

### Step 5: Moments — refine & continue

1. Edit the amplitudes (µ_B), or click **Refine moments** to fit them. The
   nuclear structure is held; the scale and the background are re-refined with
   the magnetic model. The fit runs in rounds: the moments, then the scale and
   the background, each with the other held, until no moment moves by 0.1 of
   its esd. It ends on a moments step, and a moment never refines together
   with a nuclear row.
   - The line under the button gives the result: `wR = 5.0% · settled in 4
     rounds`. Click it (or its **?**) for the details and each amplitude's esd,
     which includes the scale's and the background's uncertainty.
   - The page's scale and background rows take the re-refined values, as one
     History step. A model already shown or continued on the refinement page
     follows the fitted moments.
   - An amplitude the fit leaves at exactly 0 (it has no gradient there: the
     intensity is quadratic in it) is kicked to 0.1 µ_B and refitted. It is
     kept only if Hamilton's test at 5 % says the data require it; with several
     such amplitudes, each is tested on its own, the least needed dropped first.
     A kept amplitude's significance is given from Δχ² (its value/esd reads
     about twice that), and its sign is a domain choice. One not required is
     held at 0, with no esd, and the **?** gives the largest value the data
     allow (the 95 % profile limit): "held at 0" does not mean "zero". The line
     says which fit it reports (`kicked fit` or `zero-start fit, held at 0`).
     Under model errors the fit does not include (ADPs, peak width, background
     shape, form factor), a component that is truly zero was kept in about 5 %
     to 8 % of synthetic tests (docs/reports/2026-11-26-zero-start-moments.md).
   - Where the powder cannot fix a direction (a helix's cosine and sine on one
     axis), the **?** says "direction not determined" and gives no esd for
     those amplitudes.
   - **Cancel** stops the fit and leaves everything as it was.
   - `not settled after 10 rounds` means a moment was still moving: a
     component the data do not determine. Tie or hold it.
2. Tie moments if the physics calls for it. **Same moment on shared site**
   gives co-located ions one moment. **Equal |M|** gives sublattices one size,
   **per element** or across **all sites**; **flip …** makes one antiparallel.
3. Click **Continue in refinement page →**. The moments join the **Magnetic**
   group on the refinement page.
4. Click **Refine** to fit the nuclear and magnetic models together, with one
   shared scale. With every nuclear row fixed, **Refine** fits the moments
   alone, and their esds include the scale's and the background's uncertainty.
   **Prefit ↻** and **Escape min ↻** then also search the moments.
   Prefit kicks every moment on the scale of the largest one, so a sublattice
   an earlier fit switched off can turn back on.

**Show on refinement pattern** puts the candidate on the refinement page with
its moments held at the amplitudes shown here. It joins the calculated pattern,
so **Refine** fits the nuclear parameters against nuclear plus magnetic and the
wR it reports is the wR you see plotted. It adds no parameter rows, so the
moments themselves do not move: use **Continue in refinement page →** to refine
them. **Prefit ↻** and **Escape min ↻** have no moment subspace to search in that
state, so they go straight to the joint solve. When +k and −k are distinct, each
mode has a cosine and a sine amplitude
([LIMITATIONS.md](./LIMITATIONS.md#magnetic-structures)).

### When the session already holds a model

The powder magnetic page opens on a model that is already applied. That model
comes from an mCIF load, a reopened project, **Show on refinement pattern** or
**Continue in refinement page →**. The page sets k, ticks the ions, opens and
selects the matching candidate, and recovers the amplitudes. If no candidate
matches, no group is selected.

Once moments are in the model, the **Magnetic** chip stays lit on the
refinement page, with a tint and a dot. It marks the fit as nuclear plus
magnetic. On the PDF page the chip is disabled for X-ray data or several phases.

### Single crystal and PDF

The single-crystal and PDF magnetic pages run the same steps, except:

- There is no pattern card and no peak search. Type k.
- **Refine moments** and ranking fit F² (wR2) or G(r) (Rw), without a
  nuclear-only comparison.
- The page does not open on a model the session already holds.
- The single-crystal page has no **Show on refinement pattern**.

The candidates carry their type (I to IV; at k ≠ 0 a type-IV group in its
magnetic cell) and BNS/OG labels, as on the powder page. Only one arm of k is
modelled: the star of k and multi-k structures are not
([LIMITATIONS.md](./LIMITATIONS.md#magnetic-structures)), so
[cross-check](#cross-check-before-you-publish) before you publish.

## 6. Single-crystal refinement

The method is in [SINGLE_CRYSTAL.md](./SINGLE_CRYSTAL.md).

1. Click **Load CIF…**, then **Load data…** with the reflection file.
2. On the **Data · single crystal** card, set **source** (**X-ray** or
   **Neutron**) and, for neutrons, **mode** (**CW** or **TOF**). The file
   cannot say, and the choice changes every F_calc.
3. Read R_int, R_sigma and redundancy under
   **Refinement quality — single crystal (F²)**.
4. Click **Refine**. Only the scale and the extinction start free, and the cell
   is fixed input.
5. Click **Refine structure**. It frees every symmetry-allowed position and ADP,
   then refines. Occupancies stay fixed.
6. Use **Prefit ↻** and **Escape min ↻** as on the powder page, without a Le Bail
   stage.

To reject outliers, tick **Reject reflections with |Δ|/σ >** and set a
threshold. The test follows the current model, and the card counts exclusions.

### Magnetic supercell refinement

For a commensurate k, the **Magnetic single-k · supercell refinement** card
merges the nuclear and magnetic files into the magnetic supercell. It then
refines the modulated moments with one shared scale.

1. Click **Load magnetic .int…** and pick the satellite file. A `…_mag.…` file
   loaded with **Load data…** pairs the same way.
2. Enter k, for example 1/4, 0, 1/4.
3. Tick each magnetic ion. Set its direction **m ∥** along a, b and c, and its
   phase **φ/π**.
4. Set **amp₀**, **restarts** and **seed**, then click
   **Refine magnetic supercell ↻**.
5. Read the supercell size, wR, amplitude per site and any
   **Data-limited directions**.

The refined value is the modulation amplitude; a site's moment is
amp·cos(2πk·L + φ). **Download combined .int** writes the merged file for
FullProf. The card leaves the structure and the parameter panel in the parent
cell. For the magnetic space-group route, click the **Magnetic** chip instead.

## 7. PDF and magnetic PDF

Models and caveats are in [PDF_MPDF_ROADMAP.md](./PDF_MPDF_ROADMAP.md). The
workbench fits reduced data; it does not reduce raw intensities.

1. Click **Load CIF…**, then **Load data…** with a `.gr`, `.sq`, `.fq` or `.fgr`
   file. Check the probe on the **Data · PDF G(r)** card and Qmax on the
   **Instrument** card.
2. Set the fit window with the blue handles. The default window skips the
   lowest r and stops at 30 Å at most. **Reset range** restores it.
3. Click **Refine**. Only **PDF scale** and the cell start free.
4. Free more groups as needed: **ADPs (thermal)**, **Correlated motion**,
   **Positions**, **Particle shape**.

- Keep **Instrument** (Qdamp, Qbroad) fixed at values calibrated on a standard.
- In **Correlated motion**, refine δ1/δ2 or sratio/rcut, never both.
- A CIF without ADPs loads every site with B_iso = 0, which ruins a PDF fit.
  The page warns you; set B_iso before you refine.
- **partials** overlays the element-pair partial PDFs. With extra phases from
  **Add CIF…**, **phases** overlays each phase instead.

### Symmetry modes and subgroups

The **Subgroups** view is where you choose the symmetry; the **3D Model** view
shows the modes being refined.

- To keep the structure's symmetry, switch **Constrained atomic** to
  **Irreps (modes)** under **Parameterization**. The mode amplitudes come from
  the structure's own space group and start at 0.
- To lower it, open the **Subgroups** view ("Lower the symmetry"). It opens on
  the **Tree** of maximal subgroups; **List** shows every subgroup at once,
  and **Find** looks one up by name or number. Pick a subgroup, then
  **Activate** in its detail. The child's distortion modes load into
  **Positions**. Details are behind each **?**.
  - **Supercell** (top left) sets the largest cell a child may have: 2×2×2
    by default, a preset (1×1×2, √2×√2×1, …), or **custom P…** (type P and
    its centring, then **Apply**). The list holds every subgroup whose cell
    fits it, in some orientation; the line beside it says how many the list
    shows of how many there are.
  - **The list opens short**, on the top index levels: whole levels from the
    top until at least 20 rows show, none added past 40 (SrTiO₃ in 2×2×2:
    26 rows, index 2 to 8). **Show more** under it adds the next levels
    ("Show more: index 12 (+78)"), **show all N** every row the filters
    keep, **show fewer** goes back. A chip or a filter opens it short again.
  - **Find** (beside Filters) lists every subgroup whose name has what you
    type, at any level: a symbol ("Pnma", "I4/mcm"; "P-42_1m" or "P-421m"
    for P-42₁m) or an ITA number ("62"). When the only matches lie outside
    the filters, it says how many, with **show them**.
  - **The list** runs from high to low symmetry (by index). Each row is one
    line: the name in the standard setting (ADR 0003), the cell, the domain
    states, and a tag for the irreps that lower the parent to it:
    `Pnma #62 · 2×2×2 · 24 dom · M·3/7+R·7 ×4`.
    - The **cell** is **same cell** for a child that keeps the conventional
      cell (the t-subgroups, and for a centred parent the decentring
      k-subgroups and the general ones, such as F-43m's P-43m at X, refined
      in the parent's cell), else the multiple of the parent's cell along its
      axes that repeats the child: **1×1×2**, **2×2×1**, **2×2×2**. A child
      whose own cell is turned (R-3c on hexagonal axes, I4/mcm √2×√2×2) reads
      as the box that holds whole copies of it, **2×2×2**.
    - The **tag** writes an irrep as its k-point and number: **R·8** is R irrep
      8 ("R irrep 8 of 10" in the detail), **M·3+R·8** two irreps coupled
      (dashed), **Δ(0,0,½)·2** an irrep on a line of symmetry. Irreps are
      named generically
      ([ADR 0004](./adr/0004-generic-irrep-labels-in-the-app.md)), not with
      the Bilbao server's or ISODISTORT's labels. The k-point names are
      theirs (CDML's). **M·3/7** means M irrep 3 or M irrep 7 reach the
      subgroup alike: the same k-point, dimension, direction and copies on
      the atoms, the same isotropy subgroups by type and order, and alone
      the same one in this subgroup's domain. Which of the two drives a real
      distortion is physics, not symmetry.
    - **×4**: four classes of conjugate subgroups share that name, cell and
      domains, reached by different irreps. They are one row; the detail
      lists them as variants. The row's tag, its detail and **Activate**
      take the first: reached by one irrep before coupled ones, atoms moved
      before strain only, then a rigid-unit distortion, one whose irreps can
      move the atoms without stretching the structure's shortest bonds (those
      within 10% of the shortest; an atom no bond holds counts as stretched).
      In SrTiO₃ that is the octahedral tilt: R irrep 8 for a⁰a⁰c⁻ I4/mcm (not
      the Jahn–Teller-like R irrep 6, which moves O along its Ti–O bonds), the
      M and R tilts for a⁻b⁺a⁻ Pnma (not the pairs that move Ti or Sr). Where
      every variant can move rigidly (GaTa₄Se₈) the lattice's order stands.
      Where the lead set has a tied member ("M irrep 3 or 7"), Activate kicks
      the one with the least stretch: M irrep 3, the in-phase tilt (not M
      irrep 7).
    - **Bilbao's labels for SrTiO₃'s tilts.** With Sr at the origin, as in the
      app's SrTiO₃, M irrep 3 (the in-phase tilt) is Bilbao's and
      ISODISTORT's M2+, and R irrep 8 (the antiphase tilt) is their R5−.
      With Ti at the origin, the same tilts are M3+ and R4+. This is a
      correspondence by characters, from the ISOTROPY oracle's CI log, not a
      table the app ships. Other numbers do not map one to one in general
      ([ADR 0004](./adr/0004-generic-irrep-labels-in-the-app.md)).
    - **strain only**: the child moves no atom of this structure (its irreps
      carry no displacement); only the cell can change, so there is nothing
      to Activate. These rows are hidden by default.
    - By default the list keeps the subgroups one irrep reaches, or two
      coupled, and the maximal ones, and hides the strain-only ones (a
      merged row counts only its variants that move atoms). **Filters**
      (folded) changes that: **Reached by** one irrep · up to two · all;
      **Cell** any · same cell · supercell; **Index ≤ N**; **Strain only**
      hide · show; **reset**. Every filter off and **show all** lists every
      class.
    - The **k-point chips** filter the list: a chip keeps the subgroups its
      irreps reach; two chips also keep their coupled pairs (R and M give
      SrTiO₃'s a⁻b⁺a⁻ Pnma). **any k** clears them. The chips are Γ, for a
      centred parent its decentring points (X for F, H for I), then the
      supercell's other stars (X, M and R of a primitive cubic parent; L and
      W of an F one). A point of symmetry has its name; a point on a line of
      symmetry has the line's name and its coordinates, such as **Δ (0, 0,
      1/2)** and **Σ (0, 1/2, 1/2)** of GaTa₄Se₈'s F-43m. The names are
      those of the Bilbao server's KVEC (CDML's), for cubic, tetragonal-P,
      orthorhombic-P and hexagonal lattices and the rhombohedral T, L and F
      points. Elsewhere (monoclinic, triclinic, centred orthorhombic,
      body-centred tetragonal, and some lines) a star shows its coordinates.
    - The same-cell rows show at once. The larger cells are worked out in
      the background (seconds; a minute for an F-centred cubic parent in
      2×2×2): "listing 2×2×2 subgroups… 60 %" with **stop**, the supercell
      held. The result is kept until the structure or the bound changes.
    - **List | Tree**: the view opens on the **Tree**, which starts from the
      parent and opens one maximal step at a time (▸ to open). Each row is
      one line, as in the list, with how many subgroups lie below it. A
      subgroup under two parents says "also under …"; the ones the filters
      leave out are dimmed. **List** gives the merged list described above.
  - **The detail** of the row you pick (on a phone, a full-screen sheet with
    **‹ Back**):
    - The result in one line ("Pnma in a 2×2×2 cell, from 2 irreps together:
      M irrep 3 or 7 and R irrep 8."); its **?** gives the kind of subgroup,
      the index split, orientations, the child basis (P_H, p_H) and every
      other set of irreps.
    - The parent's cell (shaded) and the child's box sketched, with its own
      cell dashed when it fits the drawing ("its own cell ×6, not drawn"
      when not); the cell, domains and index.
    - **How you get here**: the irreps switched on one per step, each step
      named by the subgroup it reaches ("Pm-3m → Imma (R irrep 8) → Pnma (+
      M irrep 3 or 7)"); three, then **N more ways**. The chains of maximal
      subgroups, strain-only ones included, are in the **Tree**.
    - The primary irrep, or the coupled irreps, each with its
      order-parameter direction and, coupled, the subgroup it gives alone;
      **or N other pairs** and the **secondary irreps** (allowed in the
      child, induced by coupling) folded.
    - The **variants** of a merged row, each with its own **Activate**.
    - The **modes** the child refines: each irrep's copies on the atoms times
      the dimension the child fixes, the parent's free coordinates included,
      rigid shifts left out. Activate loads exactly these.
  - **Activate** on a same-cell row lowers the symmetry in the parent's
    cell: the Wyckoff orbits split, the child's modes are listed by parent
    irrep and site, and the order parameter (the row's primary irrep, or the
    fewest displacive irreps that reach the child) is freed from a small
    starting amplitude. At the parent's geometry a symmetry-breaking mode
    started at 0 would never move.
  - **Activate** on a larger row realises the child in its own cell, its
    Wyckoff orbits split, and fits it there: the page's structure becomes
    the child (for example P-42₁m of GaTa₄Se₈ in (a, a, 2c), from the demo's refined cell 10.37 × 10.37
    × 20.74 Å), with its own cell and ADP rows. Its displacements refine as
    its modes by parent irrep, each named by the irrep and the parent site it
    moves ("R irrep 8 of 10 · O"). The row's irreps are kicked from a small
    starting amplitude (failing that, the fewest irreps that lower the
    parent to the child), and the other modes start fixed at 0 until you
    free them.
- After Activate the banner says what is in force and where the child
  lives ("▼ lowered to P n m a #62 · in its own cell, 2×2×2", or "in the
  parent's cell"), with **3D Model →** and **✕ clear**. The list and the
  detail stay; Activate waits until you **✕ clear**, which returns to the
  parent: its cell, ADP and position rows come back as loaded, with the
  scale and the instrument rows kept. **Constrained atomic** sets a choice
  aside, and **Irreps (modes)** brings it back at its starting values.
#### The 3D Model's modes

- The **3D Model** view lists the modes with their amplitudes, esds and
  free/fixed state, and names the parent or subgroup they lower to. Modes by
  parent irrep (a supercell child, a decomposition, a mode CIF, a same-cell
  choice) fold under their irrep: one row each, with the irrep, its
  order-parameter direction, its total |A|, A_s and A_p (added in quadrature,
  as ISODISTORT reports one per irrep) and how many of its modes are free.
  **▸** opens an irrep's rows, one per parent site, with their signed
  amplitudes; **Expand all** / **Collapse all** do every irrep. (The k-point
  is in the row's tooltip and on the k-point chip.)
  - Click an irrep row to draw its whole displacement field as green arrows,
    every atom at once: its modes summed at their current amplitudes. Click
    an atom row to draw that mode alone (its eigenvector). **All in 3D**
    draws every listed mode together, and **Arrows off** clears them. The
    longest arrow is drawn about a bond long; the line beside the buttons
    gives the largest real shift in Å.
  - A bar chart over the table gives each irrep's share of the distortion,
    A²/ΣA², dominant first. The modes are orthonormal, so the shares add up
    to 100 %, and A_s and A_p (A over a fixed number of cells) give the same
    shares. Signs drop out; the table keeps them. With one irrep open, its
    split by site shows under its bar. It follows every refine and the chips.
    Click a bar to draw that irrep.
- On a wide desktop window the table sits beside the 3D view. **Mode CIF ↓**
  saves the child and these modes, at their current amplitudes, as an
  ISODISTORT mode CIF: ISODISTORT's tags, A_s values and normfactors, with
  MATERIA's generic irrep names. It reads back here exactly, and
  ISODISTORT-aware programs such as GSAS-II read its modes.
- Chips above the mode table pick out the rows to work on:
  - **k-point chips**: **all k**, then one chip per k-point the modes in
    force sit at, named as on the Subgroups page (Γ, X, M, R…, Δ (0, 0,
    1/2) on a line, or the coordinates). A supercell child of SrTiO₃ in Pnma shows X, M and R;
    R-3c shows R only. **×2** is how many parent cells one arm's wave
    repeats over.
  - **site chips**: **all sites**, then one chip per parent site the modes
    move. A chip shows the element, plus the Wyckoff site ("O (4e)") when
    the parent has the element on more than one site. Picking a site
    highlights its atoms in the 3D model and fades the rest. Same-cell
    choices and the structure's own modes have no parent site, so their
    chips are by element; a mode sits under each element it moves.
  - The two filters combine: R and O list the R modes on O. A chip that
    would list no row is greyed out. Click a chip again to go back to all.
    On a phone the chips scroll sideways.
  - The line beside the chips gives the chosen rows' total A_s and A_p,
    added in quadrature as each irrep's total is, and how many rows are
    free. Its **?** has the split by site, or by k-point.
  - **Free all** / **Fix all** free or fix exactly the rows listed, as their
    toggles in the Positions group do. For example, pick R and O, then
    **Free all**, to refine only the R tilts on O.
  - With a site chosen, an irrep row shows the chosen site's part (the
    whole irrep's total is in its tooltip), and the chart charts that site's
    part. A row click draws its arrows on the chosen site's atoms. If a chip
    hides the row or irrep whose arrows are drawn, the arrows go away.
- With no choice in force, **Import ▾** on the same **Distortion modes** row
  loads one from a file:
  - **Mode CIF (ISODISTORT)…** reads an ISODISTORT mode CIF: ISODISTORT's
    own, or one saved with **Mode CIF ↓**. With the file's parent loaded,
    the file's child is fitted in its own cell, its modes and amplitudes as
    the file gives them, and **✕ clear** returns to the parent. With the
    file's child loaded, the modes go on it. Only displacive modes are read.
  - **Parent CIF (decompose this structure)…** decomposes a structure that
    is already the distorted child against a high-symmetry parent, in the
    parent's cell or a supercell (a Pnma CIF against its cubic parent, say).
    MATERIA finds the child basis and origin, pairs each atom with its
    undistorted position, and splits the displacements into the parent's
    irreps, site by site. The amplitudes are seeded at the observed values,
    so the curve does not move, and the message gives the basis it found. If
    the two cannot be paired that way (a missing site, a setting outside the
    search), the older same-lattice pairing is used and the message says so.
- Three amplitudes are shown
  ([ADR 0003](./adr/0003-isodistort-as-the-single-convention-system.md)):
  - **A** is the refined parameter: the displacement norm over the
    conventional child cell.
  - **A_s** is ISODISTORT's: over the primitive child cell, A/√f for a child
    with f lattice points per cell.
  - **A_p** = A_s·√(V_p/V_s) is normalized to the parent's primitive cell.

  For a primitive child of a primitive parent all three are equal. The
  report shows them as well.

These tools need a single phase.

The Copilot does the same on request ("lower it to P-42₁m in a 1×1×2 cell";
see [The Copilot](#10-the-copilot)). It
reads the list with `list_subgroups` and runs Activate with `lower_symmetry`,
so the child, its modes and the History step are the ones a click gives. When
several classes share the name and cell, it lists them and waits for your
pick. In Ask mode its card names the row before anything changes. The view
then opens on the banner, and **✕ clear** (or its `clear_subgroup`) returns
to the parent. On the powder page a lower group is still loaded as its CIF.

A same-type subgroup in a larger cell holds the smaller child as a special
case and fits as well with more parameters: of the children that reach the
noise, keep the one of highest symmetry. For Rietveld, export the child's CIF
and load it on the powder page; its superlattice reflections are then that
cell's own. Occupancy and strain modes, and the limits of the decomposition
and the mode CIF, are in
[LIMITATIONS.md](./LIMITATIONS.md#real-space-pdf-and-magnetic-pdf). The
engine is described in
[ADR 0001](./adr/0001-compute-irreps-by-chain-induction.md) and
[ADR 0002](./adr/0002-bound-the-search-by-a-supercell.md).

### Boxcar scan

A boxcar scan refines the model inside a fixed-width r-window slid across G(r).
A parameter that drifts with the box centre shows a local structure that
differs from the average one.

1. Refine the whole window.
2. In the **Boxcar** view, set the three groups:
   - **Range**: the lower and upper r bounds the boxes slide across. They
     start at the fit window and are the tab's own once you edit them or run
     a scan; **Use fit range** copies the fit window again.
   - **Boxes**: **width** and **step** in Å, **low → high r**,
     **high → low r** or **both**, and optionally **random restarts**.
   - **Starting point**: the scan starts from the current fit, its values and
     free rows. Open **… refined** to choose other rows or start values for
     the scan; **Reset to current fit** drops those edits.
3. Click **Run boxcar scan**. **Cancel** keeps the boxes already fitted. After
   a run the plan folds into one line in the toolbar; click it to edit the
   next scan's plan.
4. Click a parameter chip to plot it against the box centre, above an Rw strip.
   Point at a box to read it; click it (or step with ← →) to pick it.
5. **Adopt**, under the plot, loads the picked box's values into the panel.
   **box table** lists every box, and **Export CSV** saves the scan.

The scan itself changes neither the fit window nor the parameters, whatever
the tab's range and starting point. With
**both**, **The two directions agree** means the drift is in the data.

#### Correlation length

The Boxcar view's **Correlation length** toggle reads how far a local
distortion reaches. It has two readings; neither changes the page's rows.

**Two-phase fit** (the default). Inside a locally ordered region the atoms
follow the local model; a pair whose atoms sit in different regions sees the
average one. So G(r) is fitted as c·[G_avg + a·γ(r)·(G_loc − G_avg)], γ(r)
the chance that two atoms r apart share a region. This crossover model is
MATERIA's own construction; the closest published precedent we found fits a
spherical-domain form factor to refined bond lengths (Qiu et al., PRL 94,
177203 (2005)).

1. Refine the average model over the whole window (for example 2–100 Å).
2. Run **Refine per box** with a box wide enough to hold the local structure
   (5–10 Å), with the local model's parameters free — for a symmetry-lowering
   distortion, its subgroup's modes. Each box's refined values are a local
   model.
3. Click **Correlation length**; **Two-phase fit** is selected. Under **Local
   model**, pick the box whose values are the local model: the lowest-r box
   unless you pick another. Its positions or modes, cell, ADPs and
   occupancies are used; the scale, Q_damp, Q_broad and correlated motion stay
   the fit's, so G_loc and G_avg carry the same damping and broadening. Hold
   Q_damp and Q_broad at a standard's calibration (Ni, Si): a caution says
   when the fit refines either. Refined against the sample, Q_damp can take up
   a crystallite size or part of the fading the crossover reads, and Q_broad a
   microstrain, and with it part of a local strain distortion, which then
   drops out of G_loc − G_avg.
4. The reading gives **ξ**, the 1/e length of γ = exp(−r/ξ) (region
   boundaries at random), and **d**, the diameter of spherical regions. One γ
   gives different numbers in the two forms (a sphere of d = 8ξ/3 has the same
   ∫γ dr), and neither is the threshold length many papers quote, the r where
   a refined distortion first reaches zero within its error: compare like with
   like. Each comes with the interval where
   χ² rises by 1, the local fraction a, Rw against the average model's, and
   how much of the average model's misfit the local model explains inside its
   box. When that share is low, ξ describes only that part of the misfit:
   refine a better local model first. The caption says what the interval
   carries; it is narrower than the real uncertainty, and the local box and
   the form usually move ξ more — try another box and quote both forms.
5. The plot projects the residual on G_loc − G_avg in each box of the
   **Boxes** plan (γ_b with its error bar) under both fitted curves a·γ(r):
   where the model holds, the points follow the curves. **Export CSV** saves
   them with the fits.

**A separate local structure.** In place of a box of the scan, the local
model can be a structure of its own, such as a subgroup CIF of the average.

1. Under **Local model**, choose **Local structure…** and pick the CIF. It
   becomes the local model; loading it is one History step. Choosing a box
   again goes back to the scan's boxes, and the structure stays in the list.
2. Click **Fit local structure**. Its scale, cell, positions and ADPs are
   refined over the lowest box of the plan (the range's start, one box
   width); its occupancies stay as loaded. Its Q_damp, Q_broad, δ and
   spdiameter are held at the fit's values.
   A free position that ends where the CIF put it is named in the status
   line: a symmetric start can be a stationary point.
3. ξ and d are read as above, with the local structure's G(r) as G_loc.

**Refine jointly.** The reading above, the **two-step** one, holds the fit on
screen as the average model. That fit was made without the local term, so it
takes up part of the local structure and reads ξ short. **Refine jointly**
refines the fit's free rows together with ξ (or d) and a, starting from the
two-step values:

- Both forms run, one after the other, each from two starts (the two-step
  length and twice it); the lower Rw is kept, and a warning says when the two
  end apart. It takes about a minute on a small cell; **Cancel** stops it.
- With a box of the scan as the local model, **free** refines only the rows
  that box refined.
- **local rows**: **free**, the default, refines the local model's structural
  rows too; **hold** keeps them at their values.
- The joint ξ and d show under the two-step ones, each with its ±esd
  interval (the curvature's, × √(N/N_ind)); the tooltip gives ±1.96 esd for
  95 %.
- The page's rows, fit window and last fit are not changed. The joint values
  are kept with the result, in the report and in the saved project.
- When the data do not determine ξ (or d) where the fit ended, it reads
  "not determined", with no interval, and the warning under it says why. The
  joint fit's warnings are listed under its row, each with the form that gave
  it (ξ: or d:); past two lines the list scrolls.
- Once a row, the local model or the range changes, the joint row fades and
  says it is from an earlier fit: **Refine jointly** again. The report carries
  the joint row only while it describes the page.

ξ assumes a crossover form; it is not a domain or twin size. The view says so
under the numbers, and the report under its ξ lines. Beside it, **Δχ² sphere −
exp** compares the two forms on the same data, for the two-step fits and for
the joint ones: positive means exp(−r/ξ) fits better, negative the spherical
regions. A small Δχ² means the data do not tell the forms apart.

**Misfit decay**: the decay of the average model's misfit, as the CoFeSn
study measured it. It fits the Q_damp envelope, but its misfit also fades
with the peak broadening, which the envelope does not hold, so prefer the
two-phase fit; this reading stays for comparison.

1. Refine the average model over the whole window (for example 2–100 Å).
2. In the **Boxcar** view, click **Correlation length**. Set the **Range**
   inside the fit window, and the box **width** and **step**. The range and
   width are shared with the scan. The step is this view's own: 2.5 Å, half
   the default 5 Å box, until you change it; the scan keeps its own.
3. Each box's |G_obs − G_calc| is integrated (∫|ΔG| dr, Å⁻¹), and a decay is
   fitted to the integrals. The instrument damps all of G(r) by
   E(r) = exp(−(Q_damp·r)²/2), the misfit with it, so the fit's Q_damp goes
   inside the model: y = ⟨E(r)·(a·exp(−r/ξ) + c)⟩ + bk, ⟨·⟩ the mean over each
   box. ξ is then the misfit's 1/e decay length past the instrument's
   damping (not the two-phase fit's ξ, nor a threshold length), c the
   average model's own misfit (damped too), and bk the noise floor, which is
   not. The view shows ξ ± esd, a, c and bk, the boxes with the fitted curve
   and the floor E(r)·c + bk, and any caution: a misfit that has not levelled
   off inside the range, ξ shorter than two steps, and overlapping boxes,
   whose shared points make the esd an understatement. **Export CSV** saves
   the boxes, the model's value for each, and the fit.
4. The caption under the reading gives Q_damp and two numbers to compare: the
   ξ of the plain decay a·exp(−r_b/ξ) + bk on the same boxes, which includes
   the instrument's damping, and the ξ the envelope alone would read as on
   them. A plain ξ near the envelope's is the instrument, not a local
   structure. When the misfit falls no faster than the envelope, there is no
   ξ to read, and the view says so. Q_damp must be the instrument's,
   calibrated on a standard (Ni, Si) and held in the fit. A caution says when
   the fit refines it: refined against the sample, it can take up the very
   decay ξ measures. Another says when the fit refines Q_broad, which can
   take up a microstrain, and with it part of the local distortion whose
   misfit ξ reads. With Q_damp at 0 the view fits the plain decay.
5. When the G(r) carries σ (a dG column, or σ propagated from S(Q)), each box
   has an error bar: the data's σ summed over the box and enlarged for points
   correlated over π/Qmax. A caption under the reading says what the bars
   are, or why there are none. They show the data's noise only, not the
   model's misfit, and ξ is fitted without them, as before.
6. The reading also gives how fast the data's own amplitude falls: the same
   decay, under the same envelope, fitted to each box's ∫|G_obs| dr ("signal
   falls over …"). Past the instrument's envelope, the whole G(r) still
   shrinks with r through the peak broadening, which the envelope does not
   hold. When the misfit's ξ is not clearly shorter than the signal's, a
   caution says ξ may measure the fading signal rather than a local
   structure: compare the models box by box (**Refine per box**); the
   two-phase fit puts that fading in the model.

ξ follows the fit on screen. Once you open the view, the report carries ξ.

### Magnetic PDF

1. Refine the nuclear PDF; a magnetic PDF needs neutron data and one phase.
   Click **Magnetic PDF →** or the **Magnetic** chip.
2. Follow [Magnetic structures](#5-magnetic-structures), typing k by hand. Use
   a commensurate k: an incommensurate one is accepted but gives a wrong
   magnetic G(r) ([known issues](./LIMITATIONS.md#real-space-pdf-and-magnetic-pdf)).
3. Click **Continue in refinement page →**, then **Refine**. The nuclear and
   magnetic G(r) refine together, and the plot overlays both parts.

In the **mPDF** group, **mPDF ordered scale** is degenerate with the moment
size: free one, never both. **SRO length ξ (Å)** models short-range order, and
0 means long-range order.

## 8. Judge a fit

Never judge a fit by its R value alone. The definitions are in
[REFINEMENT_ENGINE.md](./REFINEMENT_ENGINE.md).

| Page | Readout | How to read it |
| --- | --- | --- |
| Powder | wR, Rwp′ and GoF | GoF = wR / R_exp: the last refinement's while it describes the values on screen, else that of the curves on screen. Near 1 matches the uncertainties; below 1 is also a warning. Rwp′ is wR with the background subtracted from the observed intensity it is divided by (see below). |
| Single crystal | R1, wR2, GooF | SHELX-style agreement factors on F² |
| PDF | Rw | A relative measure: a PDF Rw runs higher than a Bragg wR for an equally good fit |

- **wR on a high background.** wR divides the misfit by all the measured
  intensity, Σw·y_obs². Where the background or a constant offset is far above
  the peaks (peaks of 1 on a level of 100, say), that sum is nearly all
  background and wR is small whatever the peaks do: a calculated pattern with
  no peaks at all can read wR below 1 %. **Rwp′**, beside wR in the powder
  plot's header, divides the same misfit by the intensity above the
  background, Σw(y_obs − y_bkg)², so it does not move with the background
  level, and neither does the GoF. Before a refinement the background is the
  estimate made from the data when they were loaded (the figure's tooltip
  says so); while a refinement runs the figure shows "…". When wR is under a
  tenth of Rwp′, a line under the header says that wR is low because of the
  background and that Rwp′ and GoF are the figures to read; its **?** gives
  the share of Σw·y_obs² that stands above the background and the wR a
  pattern with no peaks would have. The fit, wR itself and the refined values
  are unchanged by any of this. The report gives Rwp′ beside wR in its
  indices and its Result paragraph and, when the line shows, says the same in
  the Result paragraph and under **Quality and caveats**. The Copilot reads
  the same figure and the same line.
- **Validation** is a view of the powder plot card and of the single-crystal
  quality card. On single crystal it opens with a **Verdict**: what needs a
  look or a fix comes first, one line each; passing checks follow as green
  chips (hover for the detail). The checks are the goodness of fit (below 1 is
  a warning too), convergence (max shift/esd below 0.1), physical values, the
  correlations and undetermined directions of the last refinement, and the
  tests below.
- On **powder** it reads the fit against your acceptance bar, top down.
  Each item is one short line that leads with what to do; the **?** beside
  it (or a hover) holds the longer account: why, the numbers behind it, and
  your method's reasons.
  - One line on where the fit stands, and the state of the fit it judges:
    converged; a demo's converged snapshot, which has no esds until you
    refine; values edited since the last refinement; or not refined yet,
    with what to do. **Refine** follows the line when refining is the next
    step.
  - **Acceptance bar**, three checks, each green, amber or red. The
    **goodness of fit** in the assessment's bands (excellent up to 1.5, good
    up to 2.5; below 0.8 the esds are optimistic). **Physical sanity**:
    negative B values, occupancies outside [0, 1], values on a bound,
    distances and U values; a negative B or a structural value on its bound
    is a blocker, a held occupancy within 1 % outside its range a note (an
    input to correct). Each is one line that ends on what to do ("W1 B refined
    negative (-0.0123) → hold it positive, find the cause"); a B on 0 lists
    its options in the notice's words, and the **?** holds the finding as
    the assessment states it. The **cross-check** in GSAS-II and FullProf (the
    bundles), with why the esds may not hold: serially correlated residuals,
    a value on its bound, or a correlated pair, which the **Posterior**
    judges.
  - **What limits the fit**: the causes the Agent's `diagnose_fit` reads,
    largest share of χ² first (three shown; **show all**), each with what
    the residual shows and what to do in your method's order, in a few words
    each. **Open …** opens that parameter group in the panel; nothing is
    freed for you. **Show on pattern** opens the Refinement view there. A
    line below says where half of χ² sits in d.
  - **Evidence**, collapsed: the normalized residual (y_obs − y_calc)/σ with
    the **cumulative χ²** below it (click it to open that spot in the
    Refinement view); χ² per point in d-shells; the **Worst peaks**, the
    reflections carrying the most χ², with whether the residual under each
    is a shape or an intensity error (four shown, **all** lists eight,
    **view →** opens one); and every agreement number: Rp, Rwp, Rexp, GoF,
    Rwp′/Rexp′ with the background subtracted (they judge the peaks rather
    than the background), the **Durbin–Watson** d against Q_D (below it,
    neighbouring points miss together: a profile misfit, and esds that are
    too small), and R_Bragg and R_F per phase. The **?** beside each title
    explains how to read it.
- On **single crystal**: R1 (I > 2σ and all), wR2, GooF, reflections per
  parameter and completeness beside R_int and R_σ; **Fo² vs Fc²** (log axes by
  default; switch to linear or |F|), coloured by |Δ|/σ; K = ⟨Fo²⟩/⟨Fc²⟩ and
  GooF in equal-count bins of intensity and of resolution (SHELXL's analysis
  of variance); and, in one panel switched by its title, the resolution shells
  or the largest outliers with sinθ/λ and Fc/Fc(max). Strong
  reflections with Fo² < Fc² and K below 1 in the strongest bin are flagged as
  extinction. In this view the **Reject reflections with |Δ|/σ >** filter sits
  in the Outliers panel; when it omits reflections, the verdict says so first,
  because a σ cut removes exactly the reflections a systematic error (such as
  extinction) pushes furthest.
- **Result**, in the panel footer, gives the status and cycles on one line,
  with ⚠ when there is a note. Click it to open the notes and χ² and wR per
  cycle. A note is **SVD dropped** (undetermined combinations, whose esds mean
  nothing), **High correlation:** (consider fixing one) or **At bound:**.
- **Largest outliers · (Fo²−Fc²)/σ**, in the single-crystal Refinement view,
  lists the worst reflections beside Fo² vs Fc² and the 3D model.
- **Bond lengths**, in any 3D model, labels the bonds. **View** with a, b or c
  looks down that axis.
- **Bonds** picks sticks, ball-and-stick or thin lines, in gray or by atom.
  **Hide bonds** leaves only the atoms, the cell and the arrows. Both are kept
  for the browser session.

### Posterior sampling

The **Posterior** view (powder and PDF pages) samples the free parameters
around a converged fit. It is a prototype
([LIMITATIONS.md](./LIMITATIONS.md#uncertainty-and-posterior-sampling)).

1. Refine, then click **Sample posterior**. While it runs, **Stop** takes its
   place, as **Cancel** does for **Refine**.
2. If the banner reads **Not converged — continue the chain**, click
   **Continue ↻**. An **esd ratio** near 1 supports the least-squares esds.
3. **Stop** ends the run within a second and keeps the steps taken, labelled
   "Stopped early · N of M samples". A stopped run is never called converged
   and never goes into the report. **Continue ↻** picks it up from its last
   whole step; **Sample posterior** starts afresh.

Refinement and sampling share the compute workers, so they never run at the
same time: while the sampler runs, **Refine** and **Prefit** / **Escape min**
are disabled ("Sampling the posterior; stop it first").

### Cross-check before you publish

| Result | Reproduce it in |
| --- | --- |
| Powder | GSAS-II or FullProf; **Export ▾** writes a bundle for each |
| Single crystal | SHELXL, JANA2020 or FullProf |
| PDF | PDFgui or diffpy-CMI (PDFfit2); **Export ▾** writes a bundle with a PDFfit2 script. diffpy.mpdf for a magnetic PDF |
| Magnetic candidates | Bilbao (MAXMAGN, k-SUBGROUPSMAG), ISODISTORT or SARAh |

## 9. Save and export

**Save** in the header downloads the session as a `.materia.json` file (it
appears once something is loaded). **Open** in the header, or **… or open a saved project
(.materia.json)** on the start page, reopens it on the page you saved from.

A project keeps the phases, data, parameters, model settings, last result,
applied magnetic model and the step history. It does not keep the magnetic page's search state,
posterior samples, the single-crystal supercell result or view choices. See
[PROJECT_FORMAT.md](./PROJECT_FORMAT.md).

| **Export ▾** entry | Powder | Single crystal | PDF | Contents |
| --- | --- | --- | --- | --- |
| **Report** | yes | yes | yes | One self-contained HTML page |
| **CIF** | yes | yes | yes | The refined structure with esds and agreement factors |
| **mCIF** | with moments | — | — | The magnetic structure in its magnetic space group |
| **CSV** | yes | — | yes | The observed, calculated and difference curves |
| **Plot data (.json)** | yes | — | — | The fit for a plotting program: the curves with background and σ, the fit range, the agreement factors, and each phase's reflections with h k l, d, position and intensity ([PLOT_DATA_FORMAT.md](./PLOT_DATA_FORMAT.md)) |
| **For a MOTIF figure…** | yes | yes | yes | One standard file for a figure in MOTIF: the mode CIF with a subgroup child active, else the mCIF with moments on, else the CIF (first phase; the **?** says which and what is left out) |
| **.int** | — | yes | — | The reflections in FullProf format, as a `_nuc` and `_mag` pair when both are loaded |
| **GSAS-II bundle (.zip)** | yes | — | — | CIF, `.instprm`, data, a script that builds the GSAS-II project, and a README |
| **FullProf bundle (.zip)** | yes | — | — | `.pcr`, data and a README |
| **PDFgui / diffpy-CMI bundle (.zip)** | — | — | yes | `.stru` and CIF per phase, the data, a PDFfit2 script, a PDFgui project builder, the constraints and a README |

The GSAS-II and FullProf bundles hold your original data and instrument files,
unchanged. They carry the primary phase only, at its refined values. In the
`.pcr`, scale, background and the constant-wavelength peak shape are starting
values: free them in FullProf before comparing.

The PDFgui / diffpy-CMI bundle carries every phase at its refined values, as the
whole unit cell (`.stru`, the PDFfit format) and as the CIF in its space group.
It holds the G(r) in two columns and three runnable pieces:

- **`fit_pdffit2.py`** (needs `diffpy.pdffit2`) sets every quantity to MATERIA's
  value: the scattering type, Qmax, Qdamp, Qbroad, the fit window, each phase's
  scale, δ1, δ2, sratio, rcut and particle diameter, and the scattering lengths.
  It constrains exactly the parameters you refined, every atom of the cell tied
  through its symmetry operation. It then compares PDFfit2's G(r) at your values
  with MATERIA's, refines, and prints Rw and every parameter beside yours.
- **`make_pdfgui_project.py`** (needs `diffpy.pdfgui`) has PDFgui write the
  project `.ddp`; open it and run the fit.
- **`constraints.txt`** lists every formula for entering by hand.

The README gives the conventions (B = 8π²U, an isotropic U as its six U^ij,
pscale and dscale, the esds) and where the two programs differ:

- PDFfit2 divides its summed Gaussians by r, where MATERIA gives each pair's
  Gaussian 1/r_ij. A refined cell therefore comes out slightly larger in PDFfit2,
  by 75 ppm on the GaTa₄Se₈ demo.
- The Qmax termination algorithms differ, by a ripple of about 0.1 % of G(r).

A magnetic PDF's spin model ships as an mCIF for diffpy.mpdf; PDFfit2 fits the
nuclear part only.

### CIF or mCIF

- **CIF**: the nuclear structure in its space group, with esds.
- **mCIF** for k = 0: the parent cell in the magnetic subgroup.
- **mCIF** for a commensurate k ≠ 0: the magnetic supercell in its own magnetic
  space group, not a P1 atom list. Its atoms carry no esds.
- An mCIF of an identified group names it: `_space_group_magn.name_BNS` and
  `number_BNS`, with a comment giving the transformation when its operations
  are in another setting than the standard one.
- **mCIF** for an incommensurate k: the parent cell with the Fourier amplitudes.
- The single-crystal page has no mCIF export. On the PDF page, **CIF** writes
  an mCIF for a phase with a spin model.
- The powder **CIF** holds the primary phase only. For another phase, show it
  in the **3D Model** view and click that view's **CIF** button.

### The report

**Report** writes one HTML page that reads like a paper's results section:

- **Result**: a short paragraph. It says what was refined against which data,
  the outcome with its key numbers (Rwp, Rwp′ and GoF; R1, wR2 and GooF; Rw), the
  verdict against the acceptance bar and the main limitation. It is composed
  from the app's own checks (on a powder, the Validation tab's verdict and its
  causes of misfit), never by a model. A report the Copilot writes puts its
  account here instead, labelled as its words.
- **Structure**: per phase, the space group, the phase fraction, and the cell
  as its independent parameters (a = b = 5.41964(5) Å, c = …, V = …; no angle
  the symmetry fixes). The atom table gives Wyckoff positions, esds where a
  value was refined, and fractions where the site symmetry fixes a
  coordinate. The distances follow as small tables.
- **Magnetic structure**, when there is one (see below).
- **Fit**: the figure, the agreement indices in one line, and the other
  refined values.
- **Quality and caveats**: one line each for the acceptance checks, the
  causes of misfit, the correlations worth reading (not a background's
  coefficients among themselves), and the limitations. A report the Copilot
  writes adds its open issues and its Bayesian check. A line marked * was
  shortened: its full account is in the appendix's **Caveats in full**.
- **Appendix**, collapsed until you open it: the data and model, the
  refinement's statistics, the caveats in full, every parameter (fixed or
  refined), the conventions and the software. A Copilot report adds the analysis step by
  step: the History's steps, the method's checklist, every check with its
  numbers, and the notes. Printing opens every part.

The page prints to A4 and Letter and follows the system's dark mode on
screen. The Markdown file the Copilot's viewer saves has the same parts in the
same order.

The magnetic section gives k and the magnetic space group, named as on the
magnetic page. It adds a projected figure, the moments with esds and a
sublattice table. On a powder it says what the pattern cannot fix: the moment
direction among the symmetry-equivalent ones. A cubic crystal gives only |m|.
A uniaxial crystal gives only the angle to the unique axis. It states where
the model came from:

- **Refined jointly**: refined with the atomic structure in this session.
- **Included in the model**: applied, but loaded or set on the magnetic page.
- **Candidate under exploration**: nothing is applied, so it shows the
  candidate selected on the magnetic page, until you continue with it. The
  powder, single-crystal and PDF reports all carry it.

## 10. The Copilot

The **MATERIA Copilot** runs a language model beside the analysis. It reads
the page, judges the fit with the app's own diagnostics, and changes things
through the page's own controls, so each change is the one a click would make.
It works on the powder page and its magnetic step, the single-crystal page and
the PDF page. How it is built, and every tool it has:
[AGENT_TOOLS.md](./AGENT_TOOLS.md).

### Connect a model

Step by step, with checks and fixes for each connection:
[COPILOT_SETUP.md](./COPILOT_SETUP.md).

1. Open it from the **Copilot** rail at the page's side (on a phone, the
   **Copilot** bar at the bottom).
2. In its settings (⚙), pick a provider: **Anthropic** (with **API key** or
   **Local proxy**), **Ollama**, **LM Studio** or **OpenAI API** (any server
   that speaks OpenAI's API). **? How to connect a model** says what each
   needs. Pick the model from the **Model** menu at the top of the panel.
   - **API key** works on the published site. The key goes only from this
     browser to the provider and is kept for the tab, unless you tick
     **Remember on this device**. It is never written to a project or report.
   - **Local proxy** works with `npm run dev` or `npm run preview`: the server
     adds `ANTHROPIC_API_KEY` from its environment or `.env.local`, so the key
     never reaches the browser.
   - **Ollama** and **LM Studio** run a model on your machine, with no key.
3. Type a request in **Ask anything, or ask it to run the analysis…** and press
   Enter. **Stop** (■) ends the turn and cancels a running fit.

Without a key or a model the message box says what to add, and stays
disabled.

### Ask first or Auto

- **Ask first** (the default): a tool that only reads runs at once. A tool that
  changes the analysis shows a card naming the change ("Refine 8 free
  parameters · no correlation above 0.5"), marked **Needs approval**. Click
  **Approve** to run it or **Decline** to refuse it; the Copilot is told you
  declined.
- **Auto** runs changes without a card, and goes back to **Ask first** when
  you reload. Some changes always ask, even in Auto: lifting one of your
  method's firm rules (`allow_exception`) and setting an instrument constant.
- Every change is a step in **History**, tagged as the Copilot's: ⌘Z or a
  click in History undoes it.
- Where your method leaves a decision to you (which k, which magnetic group,
  which next step), the options show as buttons under the Copilot's reply. A
  click sends that option as your message; a change it leads to still asks
  first.

### Your method, and what it will not do

The **Method** line at the top lists the page's stages, ticked as they are
done, with the next one named. Before it changes anything the Copilot reads
the page's method (a skill, such as `my-rietveld-workflow` or
`pdf-workflow`). Some rules are enforced by the app whatever the model says,
and the Copilot gets a refusal that names the reason:

- no refinement with two free parameters correlated at |ρ| ≥ 0.95, or a
  combination the data cannot determine;
- no occupancy freed with only the scale to determine it; the instrument's
  terms never with the thermal parameters or (on powder) the positions; the
  microstrain on its own. You can lift one of these for a stated reason,
  through a card that always asks;
- the space group is questioned last, on a converged fit;
- in the magnetic step the moments are fitted with the nuclear structure
  held (the scale and the background re-refined between moments steps), and
  the report waits for the final instrument pass and, after it, a refinement
  of the moments alone;
- nothing runs while a refinement or the posterior sampler is running.

### Lower the symmetry

On the PDF page, ask for a subgroup by name and cell ("Lower the symmetry to
P-42₁m in a 1×1×2 cell"). The Copilot reads the Subgroups list
(`list_subgroups`) and, after your approval, activates the row
(`lower_symmetry`): the child, its modes and the History step are the ones
**Activate** gives, and the card names the row before anything changes
("Lower F-43m #216 to P-42₁m #113 · 1×1×2 · 24 domains …"). If several rows
match the name, it lists them and changes nothing until you pick. "Back to the
parent" runs **✕ clear** (`clear_subgroup`). On the powder page it says these
tools work on the PDF page.

### The context meter

The meter under the message box, **Context 19%**, shows how full the model's
window is: the last prompt, its reply and the room kept for the next reply.
Claude's use is counted from the API's reported usage, a local model's by the
app's own estimate.

- Neutral below 70 %, amber from 70 %, red above 90 %. From amber the box
  offers **Start fresh** (a new conversation; the page and its History stay)
  and **Summarize and continue** (the model writes a summary and works from it
  in place of the earlier messages, which stay on screen for you).
- **?** beside the meter gives the tokens in use and the window, the reply
  reserve, who counted, and for Anthropic's models the session's cost at list
  price.
- Nothing is cut silently: the chat says when older tool results go to a local
  model as digests, when the API leaves older results out, and when a reply
  stops because the window filled.
- **New conversation** clears the chat at any time.

### Its report

Asked for a report, the Copilot writes only the summary; the rest is the
page's own report (see [The report](#the-report)). Each decimal number in its
summary is checked against the numbers the report computed. One that matches
none is underlined (HTML) or marked † (Markdown) and sent back, so the Copilot
corrects it. The report opens in a viewer with **Save HTML**, **Markdown**,
**Print / PDF** and **CIF**, and again from the drawer.

## 11. Where to go next

| Document | Read it to learn |
| --- | --- |
| [LIMITATIONS.md](./LIMITATIONS.md) | What is supported, what is approximate, and what is missing |
| [REFINEMENT_ENGINE.md](./REFINEMENT_ENGINE.md) | The least-squares engine, esds and posterior sampling |
| [MAGNETIC_SYMMETRY.md](./MAGNETIC_SYMMETRY.md) | Magnetic space groups and representation analysis |
| [SINGLE_CRYSTAL.md](./SINGLE_CRYSTAL.md) | F² refinement and the magnetic supercell merge |
| [MICROSTRUCTURE.md](./MICROSTRUCTURE.md) | Crystallite size and microstrain |
| [PDF_MPDF_ROADMAP.md](./PDF_MPDF_ROADMAP.md) | The PDF and magnetic PDF models and their caveats |
| [VALIDATION.md](./VALIDATION.md) | What is tested, and against which programs |
| [COMPARISON.md](./COMPARISON.md) | How the workbench compares with GSAS-II, Jana2020 and FullProf |
| [AGENT_TOOLS.md](./AGENT_TOOLS.md) | How the Copilot and other AI agents drive the same engine |
| [AGENT_EVALS.md](./AGENT_EVALS.md) | The Copilot's eval scenarios and their results |
| [DEMO_SCRIPT.md](./DEMO_SCRIPT.md) | A 5–10 minute guided tour of the demos |
