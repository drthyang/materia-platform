# Changelog

Notable changes to MATERIA, newest first. Releases are tagged `vX.Y.Z` on `main`.
While the major version is 0, a minor release adds a feature or changes how the
tool is used (file formats, saved projects, CLI flags, API, URLs), and a patch
release fixes bugs.

## [Unreleased]

### Added

- **A notice for atoms almost on a special position.** An atom written as 0.333, 0.667 for ⅓, ⅔ is not placed on the
  special position and is counted more often in the cell than there (6 atoms instead of 3 in P3₁12). Loading a CIF, a
  magnetic CIF or a SHELX file now names such atoms with both counts, and says how to correct the file. For a parent
  structure on the PDF page it names them without counts. No position, count or fit changes. A saved project gives no
  such notice. An atom whose stated site multiplicity is the count it has is not named; other split atoms, also in a
  negative disorder group, can be.
- **Can lines** (neutron powder, constant wavelength and time of flight):
  is an extra peak the fit does not capture a vanadium or aluminium can line?
  - A toggle beside the phase ticks draws the V and Al can lines at their
    relative strength, and labels the matching extra peaks on the difference
    curve.
  - The Validation view's card says in one line which of its extra peaks
    (those of "What limits the fit") line up with a can line.
  - Each can has a d-scale, with a one-click cooled value when the data file
    states the sample temperature. The sample reflections the can lines sit
    under are behind one collapsed line.
  - The toggle and the scales are saved with the project (an optional
    `canLines` field; older projects open with the defaults).
  - Each can line is as sharp as the instrument file's resolution, without the
    sample's broadening; with no file, the page's profile, an upper bound. The
    card says which. Each metal's thermal motion is its own at the stated
    temperature, else 293 K: a Debye model fitted to Peng, Ren, Dudarev &
    Whelan (1996), Al Θ = 406.9 K (U = 0.0100 Å² at 293 K), V Θ = 344.3 K
    (U = 0.0073 Å²).
  - A range with more than 1000 lines of one can is said so, with the count,
    and the fit window narrows it.
  - Nothing is fitted or excluded; nothing reaches the Copilot
    ([report](docs/reports/2026-11-26-can-lines.md)).
- **A warning when a refinement cycle moves an atom far.** After each accepted cycle the largest displacement of any atom is read (Cartesian, lattice translations removed, in the cell after the cycle; positions, mode amplitudes and riding groups all count). A cycle over 0.5 Å puts one line on the page's Result, in the Agent's refine output, in assess_refinement and in the reports: the atom, its displacement, the cycle. No step, status or number of a fit changes (THY-128).
- **Classic GSAS `.prm` time-of-flight files read as GSAS-II reads them.**
  Every bank, chosen as an `.instprm`'s; the profile of functions 1, 3, 4 and 5
  held and evaluated with GSAS-II's function; the bank's 2θ and flight path;
  the coefficients GSAS-II does not take, function 2 (Ikeda–Carpenter) under
  a `PRCF1` header among them, named as read and not used. The file is read
  as GSAS-II's scripting reader (`load_iprms`, v5.11.0) reads it, on purpose
  also where that is unusual: a line with a `#` anywhere in it is skipped
  whole; a file with no final newline loses the last character of its last
  line (a Zero of 2.917 there is read as 2.91, as GSAS-II reads it: end the
  file with a newline); and function 2 under the older `PRCF` header gives
  the three terms GSAS-II takes (alpha and sig-1 from alp-1, beta-1 as
  1/switch), with GSAS-II's own warning that they are not valid profile
  coefficients on the Instrument card, in `get_state`, the report and
  `parse_instrument`. A record that is incomplete or holds a
  value that is not a plain number (a Fortran D exponent such as `1D+0` among
  them) is named with its bank and never completed with zeros: a bank whose
  ICONS record gives no difC, difA and Zero is not read ("Bank 2 not read: …"
  on the Instrument card; the file's other banks are), and a profile set that
  stops short of a term leaves the bank its calibration alone, with the page's
  own profile ("Bank 1 profile not read: …"). `parse_instrument` and
  `get_state` say the same. Data on a bank the file has and could not read
  hold every fit until you load a corrected file or start from another bank's
  parameters; no bank is taken for it by its difC. A project whose saved
  instrument values came from a record that is now refused reopens unchanged,
  says so ("Refine is off: <file> is not read as this project saved it."), and
  holds every fit and the GSAS-II and FullProf bundles until the instrument
  file is loaded again.

- **The Copilot and MCP say how many points a powder fit leaves out, and why**, in
  the page's words: a repeated negative value taken for a mask, zeros judged
  padding, zeros in data that are not raw counts. `pointsLeftOut` is beside every reading and
  refinement of the Copilot that reports a wR (the state, a refinement, the Prefit, the checks, the magnetic step) and in
  MCP's `refine_powder`, `evaluate_pattern`, `refine_magnetic_powder`, `refine_moments`,
  `check_cell_symmetry` and `rank_next_parameters`, where there are any.
  - The report says it too, and its number of points is that of the points fitted; it
    counted those left out, and those past the reflection list's end, as if they were fitted.
  - MCP's `observationCount` counted points past the reflection list's end as fitted, and
    `evaluate_pattern` had them in its wR and GoF (short-wavelength X-rays, time of flight past the
    reach of the profile). Both are of the points the fit uses now.

- **Validation arm E: the method's placeholder.** A research setting, off in
  the app, that runs the Agent exactly as arm B with the user's written method
  replaced by a neutral placeholder (`methodText: "placeholder"` on the chat and
  executor; arm `"E"` in the validation's runner, `armModel` in `run.ts`).
  `read_skill` on a method answers with the placeholder, and the stages go by
  number in `get_state`, the symmetry review's gate, a refinement's order note
  and the report; the read step, the stages, the tools, the guardrails, the
  approvals and the run policy stay B's. Tests hold B and E to the same answers
  on the same saved state and find no method text in a scripted E session.
  Arm B's model-visible text is unchanged; `model-text.arm-e.md` holds what E
  reads in its place (docs/VALIDATION.md, "Arm E").

- **The shared prompts' neutral form, for the matched comparison.** A second
  research setting, off in the app (`neutralPrompts`; for arms B and E alike,
  `MATERIA_VALIDATION_PROMPTS=neutral` in the runner), that takes the advice
  the written method also gives out of the prompts both arms read: seven
  system-prompt lines, four skill-index entries and eighteen tool descriptions,
  each replaced by a neutral form (`neutralPrompts.ts`,
  `model-text.neutral.md`). The checks, the mode lines and the shipped app
  are unchanged; a run under it is recorded and filed as such.

- **The two-phase correlation length refined jointly (PDF, MCP).**
  `fit_two_phase_correlation_length` takes a separate local structure
  (`localStructure`, e.g. a subgroup CIF refined over the local box) in
  place of one box's values, and with `joint: true` it refines the average
  model's free rows together with ξ and a: G = G_avg(p) + a·γ(r)·(G_loc −
  G_avg(p)). Today's two-step reading is unchanged and comes first; the joint
  fit starts from it. On G(r) of known ξ = 10 Å, two-step reads 6.17 Å and the
  joint fit 10.00 Å with a split-site average beside a P4mm local structure
  whose rows refine too (`localRows: "free"`, the default), 9.42 Å with them
  held (`"hold"`); with one set of rows for both, held, 4.84 → 7.21 Å
  (`docs/reports/2026-12-12-xi-joint-fit.md`). The result's `forms` gives Δχ²
  between the two forms fitted (sphere − exp) under the caution that ξ
  assumes a crossover form and is not a domain or twin size. The in-app
  Agent follows.

- **The joint ξ fit and a separate local structure on the PDF page.** In the
  Boxcar view's **Correlation length**, **Local model** offers **Local
  structure…** beside the scan's boxes: load a CIF (one History step), then
  **Fit local structure** refines its scale, cell, positions and ADPs over the
  lowest box, with the fit's instrument rows held. **Refine jointly** runs the
  joint fit for both forms in the worker, with a visible **free / hold**
  choice for the local rows (default free). The joint ξ and d show beside the
  two-step values with their ±esd interval, and fade once the page moves on.
  The joint fit never changes the page's rows. Where ξ shows, the view and the
  report say that it assumes a crossover form and is not a domain or twin
  size, with Δχ² between the two forms (sphere − exp). The report adds the
  joint row and names the local structure; projects save the local structure,
  the choice of it (`xiLocalSource`) and the joint result as optional fields,
  so earlier builds still open the file and only lose the local choice.

- **Apply all on the ⚠ B at its lower bound notice.** With two or more B's
  on their bound, one button in the notice's head applies each one's first
  option: the one marked preferred, otherwise option 1 (on GaTa₄Se₈, B(Ga1)
  held at its starting 0.667 Å² and B(Se2) tied to B(Se1)). Each row ends as
  its own **Apply** leaves it, and the whole batch is one History step, so one
  **Back** undoes all of it. The tooltip lists the option it takes for each
  B. With one B to apply, the button is not shown. A single **Apply** still
  drops the fit, and the other B's options with it, until the next Refine;
  Apply all takes them all from one fit (`docs/USER_GUIDE.md`, "When a B
  refines to 0").

- **The correlation length by a two-phase crossover fit (PDF).** The
  Correlation length view, the Agent's `correlation_length` and the report now
  read ξ, by default, from G(r) fitted as c·[G_avg + a·γ(r)·(G_loc − G_avg)]:
  G_avg the fit on screen, G_loc the structural values one box of the last
  Refine-per-box scan refined (the lowest-r box unless you pick another; the
  scale, Q_damp, Q_broad and correlated motion stay the fit's), and γ(r) the
  chance that two atoms r apart share a locally ordered region, exp(−r/ξ) or
  the overlap of spherical regions of diameter d. Both models carry the same
  instrument damping and broadening, so the fading of G(r) is in the model,
  not in ξ — the misfit's decay counted it in. The view gives ξ and d with
  their Δχ² intervals, the local fraction a, how much of the average model's
  misfit the local model explains in its own box (the gate), and a plot of
  the residual projected on G_loc − G_avg box by box; **Export CSV** saves it.
  The misfit's decay stays one click away (**Misfit decay**), as `kind:
  "misfit"` for the Agent. MCP gains `fit_two_phase_correlation_length`. On
  the CoFeSn 100 K x-ray G(r), with the local Cmmm model refit on the same
  data, it gives ξ ≈ 10 Å (95 %: 8.1–12.4) and d ≈ 39 Å, against 26.3 Å from
  the misfit's decay; on synthetic G(r) it recovers a known ξ where the
  misfit's decay gives 47 Å for 25 Å.

- **Rwp′ beside wR on the powder page.** wR divides the misfit by all the
  measured intensity, so a background or offset far above the peaks makes it
  small whatever the fit: a pattern of peaks of 1 on a level of 100, loaded
  and not yet refined, read wR 0.08 % at GoF 4.3. The plot card's header (and
  the magnetic page's pattern card) now shows the background-subtracted
  **Rwp′** = √[Σw(y_o − y_c)² / Σw(y_o − y_b)²] between wR and GoF, over wR's
  points and weights and against the background on screen; that pattern reads
  Rwp′ 80 %. When wR is under a tenth of Rwp′ (Σw(y_o − y_b)² below 1 % of
  Σw·y_o²), a line under the header and in the Validation view's Agreement
  section says wR is low because of the background and to read Rwp′ and GoF,
  with the wR a pattern with no peaks would have. The shipped demos stand at
  4 % and 9 % and show no line (Mn₃Ga POWGEN: wR 3.88 %, Rwp′ 18.5 %). wR, the
  weights, what the refinement minimises and the GoF are unchanged. The primed
  forms are written once, in `powderAgreement`
  (`core/diagnostics/powderValidation.ts`), which the header and the
  Validation view both read; an analytic case (a peak on a constant
  background, the calculated peak short by a known fraction) checks them
  (`docs/EQUATIONS.md` §14).
  The report and the Copilot read the same figures. The report gives Rwp′ in
  its indices, its statistics and its Result paragraph ("Rwp = 0.07 % (Rwp′ =
  71.21 % with the background subtracted, …)"); when the background carries
  wR's denominator, the Result paragraph says why Rwp is low and what a
  pattern with no peaks would give, and a caveat repeats it. The Copilot's
  `get_state` adds `rwpBackgroundSubtracted` (and `{{RwpBkg}}` for replies);
  on such a pattern `get_state` and `assess_refinement` add
  `wRBelowBackground`, and the Agent's report checks a line "wR and the
  background".

- **Replace CIF… swaps the loaded structure for another file's.** Once a
  structure is loaded, the Structure card of the powder and PDF pages has
  **Replace CIF…** beside **Add CIF…**. Before, the only way to change the model
  was **Clear**, which also dropped the data and the instrument. The new file's
  model replaces every phase and its rows start from the file's values. The
  data, the instrument and the fit window stay. The swap is one History step,
  so Back returns to the previous structure and its refined values. On the PDF
  demo the new model also starts from its own values, not the demo's converged
  ones. Matched by id, those would put the GaTa₄Se₈ `cell_a` of 10.37 Å on a
  hexagonal cell.

- **The y axis of every plot zooms and pans on its own.** With the pointer on
  the y axis (left of the frame, where it becomes an up-down arrow), Ctrl / ⌘ +
  scroll or a pinch zooms y about the value under the pointer, a drag moves
  y, and a double-click returns it to automatic without touching the x zoom.
  Alt / ⌥ + scroll zooms y from anywhere on the plot, and Shift + ↑ / ↓ zoom
  it from the keyboard, about the baseline. Each fixes y, as the **y fixed**
  button shows; a fixed range now cuts the curves at its ends, where they used
  to run flat along the frame's edge. On the powder pattern, G(r), the
  magnetic page's pattern and S(Q) (`docs/USER_GUIDE.md`, "Zoom, pan and the
  cursor readout").

- **Export ▾ → Plot data (.json) on the powder page: the fit for a plotting
  program, in one file.** It holds the observed, calculated, background and
  difference curves with σ and each point's d-spacing, the fit range (in the
  data's unit and in d) with a flag on every point the fit counts, wR, R_exp
  and the goodness of fit, and for each phase its space group, refined cell
  and reflections: h k l, d, the position on the data's axis, and the
  calculated and observed intensities, to pick which lines to label. The
  magnetic reflections are a row of their own. Positions are in the data's
  own unit, whatever the plot's axis is switched to. The format is
  `materia-plot-data` version 1, written down in
  [docs/PLOT_DATA_FORMAT.md](docs/PLOT_DATA_FORMAT.md). MATERIA draws no
  publication figure itself: the file is for a separate plotter. The CSV
  export is unchanged.

- **A benchmark of the PDF model on long fit windows.**
  `node scripts/pdf-large-r-bench.mjs` times, on one thread, the GaTa₄Se₈
  demo's model with Q_broad = 0.015 Å⁻¹ on fit windows to 25, 50, 75 and
  100 Å: the pair list, one G(r), one termination, one analytic pass (11
  columns), and refinements of the scale and the cell length. `--pool` adds
  MCP's `refine_pdf` on the worker threads. The demo's data stop at 30 Å, so
  the observations are the model's own curve with a fixed ripple added. Every
  result is hashed, so two builds that print the same hashes computed the same
  numbers bit for bit, and `--src <dir>` bundles it against another
  checkout's code, so one harness times every commit. It measures the plan in
  `docs/plans/PDF_LARGE_R_PERFORMANCE.md`; the numbers are in
  `docs/reports/2026-12-09-pdf-large-r-performance.md`.

### Changed

- Removed the unused single-crystal intensity helper. The coherent neutron cross sections now live in test support and still check the scattering lengths.
- **The MCP tool `refine_powder` no longer offers `staged`.** The option was
  accepted and did nothing but turn the worker pool off: a call with
  `staged: true` ran the same single fit as one without it, and did not say
  so. A caller that still sends it gets that fit, with no error, now on the
  pool where there is one. To refine in stages, choose what is `free` in each
  call. `refine_pdf`, `refine_mpdf` and `refine_magnetic_powder` keep their
  `staged`.

- **The MCP tool `refine_powder` gives the same numbers, bit for bit, with and
  without its worker pool.** Without one (fewer than 3 processor cores) a
  single-phase fit with B or an occupancy free took those derivatives from
  their formula, and with one by finite differences. Both now use finite
  differences. With the pool, results do not change, except for a call that
  still sends `staged: true` (above): it now runs on the pool, so its last
  digits can move. Without the pool the last digits move, far below an esd for
  a fit that converged and is well posed; a fit stopped on its cycle limit, or
  a degenerate one, can move more. Such a fit also takes longer there: up to
  about 30 % with the cell and the background free too, and 1.5 to 3.5 times
  as long with only B and occupancies free.

- **A newly loaded instrument file with S/L and H/L now refines with the
  axial asymmetry on (THY-88).** When the instrument file gives S/L and H/L
  (GSAS-II's SH/L, or a GSAS type-3 or type-4 profile), the powder page
  starts with the **asymmetry** box ticked and the peaks drawn with the
  file's values, their rows held. Before, the asymmetry stayed off until you
  ticked it, so the same files now give slightly different calculated
  patterns and fit results. On the Mn₃Ga 30 K example (SH/L 0.002, peaks
  about 0.3° wide) the starting wR goes from 19.691 to 19.693 %, the final wR
  stays 4.35 % (GoF 1.011), and the moments move by 0.004 µB at most, under
  a tenth of their esd.
  - The file's value is used as it is, with no floor: SH/L 0.002 is S/L =
    H/L = 0.001. A file without S/L and H/L, or with SH/L 0, leaves it off.
  - Untick the box, or have the Agent call `set_corrections`, to switch it
    off. New data, a new structure or another instrument file start again
    from what the instrument file gives.
  - A saved project opens exactly as it was saved, with the asymmetry on or
    off as it was.
  - Where the file gives S/L and H/L different values (a GSAS type-3 or
    type-4 `.prm`), each is its own row at its file value, and H/L no longer
    follows S/L: before, H/L was drawn at the file's S/L. Equal values (every
    GSAS-II `.instprm`) keep H/L following S/L, as before. A project saved
    with H/L following S/L keeps that tie.
  - The MCP server follows the same rule. `build_refinement`,
    `check_fit_range` and `simulate_pattern` switch the asymmetry on when the
    instrument passed in gives S/L and H/L, and take a new optional
    `asymmetry` (true or false) to set it explicitly. An MCP run with such an
    instrument therefore gives slightly different numbers than before: on
    Example 3, `build_refinement` returns 33 parameters instead of 31, the
    nuclear fit's wR goes from 12.423 to 12.424 %, and the final wR stays
    4.61 %. `check_cell_symmetry` is unchanged: its Le Bail fit refines its
    own asymmetry (`docs/USER_GUIDE.md`, `docs/LIMITATIONS.md`,
    `docs/AGENT_TOOLS.md`).

- **The GSAS-II bundle's `.instprm` carries the fit's own SH/L (THY-88).**
  It was written as S/L + H/L raised to at least 0.002, and as 0.002 when the
  fit had no asymmetry at all. It is now S/L + H/L as fitted, and 0 with the
  asymmetry off, also in a user's `.instprm` that the bundle patches. GSAS-II
  itself calculates the pattern with max(SH/L, 0.002) (v5.11.0,
  `GSASIIstrMath.py`: `shl = max(parmDict[hfx+'SH/L'],0.002)`), so below
  0.002 its peaks carry more asymmetry than MATERIA's; the bundle's README
  says so when that applies, and says when S/L and H/L differ, since GSAS-II
  has their sum only. A user's file sent verbatim is unchanged.

- **The asymmetric peak at S/L = 0 or H/L = 0 keeps its tail (THY-88).**
  With one of the two at exactly 0 and the other above 0, the peak was drawn
  symmetric, although any small value gives a full low-angle tail: a jump of
  42 % of the peak height at 2θ = 10°, H/L = 0.02, peak width 0.05°. It is
  now the limit that small values approach, with no jump, so a fit that
  reaches 0 on one row moves smoothly. Both at 0 is still a symmetric peak.
  The cell check's Le Bail fit, which refines one S/L = H/L, is unchanged
  (`docs/EQUATIONS.md`).

- **The fit report and the Agent say how many peaks lie outside the
  asymmetry's accurate range (THY-88).** With the asymmetry on, a peak is
  accurate to 10⁻⁴ of its height only at 2θ < 90°, with a tail up to 256 peak
  widths long, S/L and H/L ≤ 0.2 and tan 2θ ≥ S/L + H/L; above 90° no tail
  is drawn. When peaks inside the fit window fall outside that, the report's
  limitations and the Agent's `refine` and `diagnose_fit` carry one line,
  "N peaks lie outside the accurate asymmetry domain". No peak is marked, and
  there is no line when there are none. The Agent's `refine` and
  `diagnose_fit` descriptions say what the `asymmetryDomain` key is
  (`docs/LIMITATIONS.md`, `docs/AGENT_TOOLS.md`).

- **The asymmetry advice says "free S/L" when the correction is already on
  (THY-88).** A one-sided misfit at low angle was always answered with
  "switch on the asymmetry", also on a page where it was on already, as it
  now is from the load when the instrument file gives S/L and H/L. With the
  asymmetry rows on the page, the Validation view's cause card, the report
  and the Agent's `diagnose_fit` now say to free S/L and refine it with the
  profile, and the card's button opens the group that holds S/L. With the
  asymmetry off, the advice is to switch it on, as before.

- **A Le Bail fit whose returned stage stalled or stopped at its cap is now said.** The cell check's reading, its line in the report and the Prefit's message say so when the stage whose values are returned did not converge ("stalled", "stopped at the cap"); a stalled fit adds "Refine again from this cell". A discarded stage, or a ladder window that only seeded the final fit, is listed in the check's stages but does not mark the returned cell as unconverged. The verdict and every number are unchanged. The Agent's cell check is stopped after 60 s, with no result, instead of holding the page (THY-131).

- **The Qmax termination takes its image term at every r (PDF, mPDF).** A
  calculated G(r) is cut at the data's Qmax, as the data were. The exact cut
  of an odd G(r) is G_t(r) = ∫₀^∞ G(r′)·[K(r − r′) − K(r + r′)] dr′ with
  K(x) = sin(Qmax·x)/(π·x). The second term, the image of G(r) at negative r,
  was subtracted only below 6·2π/Qmax (1.5 Å at Qmax 25 Å⁻¹). It is now
  subtracted at every r (THY-130).
  - **Every terminated G(r) moves a little, so fits and their Rw do too.**
    The change is largest where strong Bragg peaks sit near Qmax: small
    cells, stiff atoms, low temperature. On a synthetic B2 crystal with
    reflections at 24.89 and 25.08 Å⁻¹ and Qmax 25 Å⁻¹, the model's rms
    error against the exact cut over 1.5–60 Å falls from 1.4 × 10⁻² to
    9.7 × 10⁻⁴ Å⁻² (G itself: 5.0).
  - **The bundled GaTa₄Se₈ demo** opens at Rw 8.14 % (8.12 % before); its
    snapshot is regenerated, every value within 0.16 esd of the old one.
    Worked example 4 (`docs/AGENT_EXAMPLES.md`) ends at 8.36 % (8.33 %),
    with δ1 = 1.769 (1.778).
  - **A saved PDF project** reopens with an Rw a few hundredths of a point
    from its stored result, until Refine is pressed. A fit of a sample with
    strong reflections near Qmax can move more: refine it again before
    quoting it.
  - **The ξ benchmark's twin toy:** the two-phase ξ stays (9.13 → 9.14 Å at
    ℓ = 10 Å), so its short reading does not come from this. The local
    fraction a (1.64 → 1.52) and the misfit decay's ξ (9.85 → 11.49 Å) move.
  - **Slower:** the termination costs twice the sums. A PDF Refine took 3–27 %
    longer where measured.
  - **Not changed:** the model is still computed to 6·2π/Qmax past the fit
    window and from as far below it, so a short window or a single
    Refine-per-box box keeps a smaller error of the same kind; and data on a
    grid that is not on multiples of its step still get no image term.

- **Each stage of the Le Bail cell fit may take 50 iterations, not 12.** The
  fit behind the cell check (`check_cell_symmetry`, the Agent's cell gate) and
  the **Prefit** button often stopped at 12 with χ² still falling. The
  engine's own rule (χ² changing by under 1e-4 relative, or no step lowering
  it) now ends each stage; the slowest stage on the examples and tests needs
  34. Where a stage hit the old cap, the cell check's numbers move: on Mn₃Ga
  read at a wrong wavelength (λ 1.556 Å), the Le Bail Rwp goes from 212.62 %
  to 198.61 %, the cell from a = 5.44221, c = 4.39867 Å to a = 5.44234,
  c = 4.40077 Å, and the unindexed peaks from 24 to 23. The verdict is the
  same (d × 1.0113, λ 1.5386 Å, ask the user to confirm). A stage that never
  settles costs more time: up to about 8 s on a 2919-point pattern (THY-127
  item 1, #255).

- **What each correlation length is, said where it is shown (PDF).** The
  Correlation length view's hover text, the report, the Agent's
  `correlation_length` and MCP's two ξ tools now define each length:
  - the two-phase fit's ξ is the 1/e length of γ(r) = exp(−r/ξ), and d the
    diameter of spherical regions (a sphere of d = 8ξ/3 has the same ∫γ dr);
  - the misfit decay's ξ is the misfit's 1/e decay length.
  None of them is the threshold length many papers quote (where a refined
  distortion reaches zero within its error). The two-phase model is now said
  to be MATERIA's own construction, with the closest published precedent
  found (Qiu et al., PRL 94, 177203 (2005)). Its exponential form is no longer
  credited to mPDF, whose exp(−r/ξ) acts on moments.
  - The Misfit decay toggle's tooltip no longer says "the Q_damp envelope
    included": the envelope has been inside its model since 0.6.0.
  - The caution on a local fraction a above 1 no longer says ξ is read from
    the crossover's shape. On G(r) of known ξ, an a above 1 came with a ξ read
    short, so it asks for a check against an independent analysis.
  ξ does not change (`docs/reports/2026-12-11-xi-text-fixes.md`).

- **The correlation length cautions on Q_broad, and on Q_damp in the two-phase
  fit (PDF).** Either reading now says when the fit refines Q_broad against
  the sample: it can take up a microstrain, and with it part of the local
  distortion ξ reads. The two-phase fit also says so for Q_damp, which can take
  up a crystallite size or part of the fading the crossover reads; the misfit
  decay already did. The cautions reach the view, the report, the Agent's
  `correlation_length` and MCP's `fit_two_phase_correlation_length`. ξ itself
  does not change (`docs/USER_GUIDE.md`, "Correlation length").

- **The Correlation length view is marked Beta (PDF).** Its method is under
  review against the literature, so the Boxcar tab's "Correlation length"
  button carries a Beta pill, and its tooltip asks for ξ to be checked
  against an independent analysis before it is relied on. Nothing else
  changes: the view, the report section and the Agent and MCP tools work as
  before.

- **The intensity axis follows data that sit on an offset.** The powder
  plot's y axis always started at 0, so a pattern whose offset is much larger
  than its peaks (a signal between 100.0 and 101.2 on a background of 100) was
  a flat line at the top of the frame, at any x zoom. The axis now keeps 0
  only while the data in view fill at least half its height (lowest point
  under half the highest); otherwise it runs from just under the lowest point
  to just over the highest, with 6 % of that range at each end. A pattern on
  a low background looks as before at full range, and a zoom onto a weak peak
  on a high background now fills the frame. The difference band's floor is 2 %
  of that range instead of 2 % of the tallest point, so a misfit as large as
  the peaks is not flattened by the offset. The y tick labels stay distinct
  on such a range (`50020`, not `50k` three times; `100.45`), and an
  intensity axis scales to data smaller than 1. A signed axis (G(r)) does the
  same for data far from zero on either side. Display only: no value, weight
  or R factor changes.

- **MCP's `refine_pdf` splits a single-phase fit across its worker threads, as
  the app does, and a split pool may take up to 16 workers.** MCP's pool held a
  whole copy of the problem per worker, so only the finite-difference points
  of a Jacobian ran on workers: the start, every trial step and the analytic
  columns ran on the main thread. A single-phase PDF problem is now split by
  model-grid block there too, each worker holding only the pairs its block
  sees, with every evaluation, the analytic pass and the termination on all
  the workers; the staged sequence (`staged: true`) runs on the same pool
  where it ran on one thread. `refine_pdf_boxcar` and `sample_posterior` on a
  single-phase PDF take the same pool. In the app and in MCP a pool that
  splits this way uses up to 16 workers (the cores less one) where 6 was the
  limit; multi-phase, magnetic and powder fits keep whole copies and stay at
  6. Every result is bit-identical to the serial fit's.

- **A PDF fit's termination is summed by the pool's workers, not on the
  page's thread.** In the split pool (a single-phase PDF fit in the app) the
  workers computed the model curve and the page's thread then convolved every
  curve and every analytic column with the termination kernel: 0.1 s a curve
  on a 100 Å window of the GaTa₄Se₈ model, 1.2 s for a Jacobian of 11 analytic
  columns, with the page frozen meanwhile. Each row of that sum is independent
  of the others, so the workers now share the rows of every curve and the
  page's thread only joins them. The sum is the same products in the same
  order (`bandLimitWindow`), so every result is bit-identical. It also skips
  the rows of the two margins, which the fit never reads (2–10 % of the rows).
  A termination too small to be worth the trip (a single curve on a short
  window) stays on the driver. The sampled kernel is kept between calls.

- **A fit that ends without a step no longer evaluates its Jacobian twice,
  and a fitted PDF is drawn without another model evaluation.** When the last
  cycle accepts no step (a fit run again at its minimum, or one that stalls),
  the fit still stands where that cycle's Jacobian was evaluated; the
  covariance now comes from it. Evaluating it again returned the same matrix,
  at the cost of every column's evaluations. The esds, correlations and every
  other number are bit-identical. The engine also keeps the calculated curve
  a refinement ended on, beside its result and never in it (`yCalcOfResult`):
  a result is saved in project files, which hold no curve. The PDF page draws
  a single-phase fit from that curve while it stands exactly where the fit
  ended (same structure, data, window and every row's value), and MCP's
  `refine_pdf` reports it as its residual; before, each evaluated the whole
  model once more after the fit, the page on its own thread. On the GaTa₄Se₈
  model to 75 Å that evaluation is 5 s. A page edited since the fit, a
  multi-phase or magnetic page, a multi-start's result and a reopened project
  compute the curve as before.

- **The PDF scale's column of the Jacobian costs no pair sum.** G(r) is the
  scale times a curve the scale does not enter, and every cycle evaluated the
  whole pair sum again at scale + h only to multiply it. The PDF problem now
  keeps that curve from the last point it evaluated; a point that differs by
  `pdfScale` alone is the kept curve times the new scale, the same product on
  the same numbers, so every result is bit-identical. A multi-phase problem
  keeps one curve per phase, so a step that moves one phase no longer sums
  the others. The engine evaluates the linear parameters' points first in each
  Jacobian, so this holds wherever `pdfScale` stands in the parameter list
  (an MCP caller's own order). With the scale and the cell free, a cycle on
  the GaTa₄Se₈ model is 3 evaluations where it was 4
  (`docs/reports/2026-12-09-pdf-large-r-performance.md`).

### Fixed

- Switching the first powder phase to anisotropic displacement used to reset other phases’ B values. Each phase now keeps its refined values.
- Entering the same texture axis again used to reset the ratio to 1. Only a different axis resets it now.
- Both uniaxial microstrain values used to start free. They now stay fixed until you free them.
- Asking in chat for a PDF fit range that touched only the first or last data point could leave a project that would not reopen. That request is now refused.
- Opening a project used to replace unsaved changes without asking. You can now save, discard or cancel before opening it.
- Load CIF used to drop cell error bars. It now keeps them for the volume and bond lengths.
- An atom's U could take its error bar from an unused B. U now keeps only its own error bar.
- After powder data or a magnetic reflection file was loaded, Back could skip the last typed value. It now brings it back.
- CIF origin buttons could reappear beside another message, even in another project. They now disappear with their own message.
- Reloading reflections could hold a freed batch scale when all its satellites were omitted. The scale now stays free.
- A CIF with `_SHELX_HKL_FILE` in capitals could open as powder data. It now opens as crystal reflections.
- Powder and PDF kept showing the old posterior after a value changed. It now clears with the fit.
- Clearing a parameter value or typing only spaces now leaves the value unchanged on Enter or blur.
- A small parameter value such as 0.000004 is shown as 4e-6; before, its box showed 0.
- Single-crystal Refine keeps rows freed or held while the fit runs.
- The crystal wavelength box returns to the wavelength in use when an entry falls outside the accepted range or is blank.
- Closing a project now prompts to save a renamed History step, including when its name was cleared.
- If adding a phase, opening a project or returning to a history step fails, the page now shows the reason and keeps unsaved edits.
- Changing a fitted value, tie, magnetic model, fit range or reflection selection now
  clears the old fit and its error bars. Back restores the fit with its settings.
  Opening a project also clears a fit if its saved values disagree with the rows.
- FullProf `.pcr` exports separate adjacent numbers even when a column fills up. Scales and atom Occ use five decimal places, or four significant digits for nonzero magnitudes below 0.01.
- CIF occupancies without an uncertainty use four decimal places, or four significant digits for nonzero magnitudes below 0.1.
- CIF exports write the powder weighted-profile R as a fraction under `_pd_proc_ls_prof_wR_factor`.
- CIF and mCIF exports preserve trailing apostrophes in phase names and replace each line break with a space. Site labels that start with a letter or digit and contain no whitespace or quotes stay bare across atom, species, anisotropic U and moment rows. Other labels are quoted. Reserved words such as `data_1` remain a limit.
- The crystal report describes methyl and hydroxyl rotation about the parent's bond. The report and riding preview no longer call held parameters refined.
- The GSAS-II bundle now writes edited X-ray polarization and Kα₂/Kα₁ intensity ratios
  back to their entries in the instrument file. It writes values that shared a line on
  separate lines and recognizes keys written with different capitals. For time of flight it uses the
  selected bank even when two banks share a difC, patches every file with bank headings, and keeps the instrument's X, Y and Z
  when generating a file without a fitted profile
  (`docs/reports/2026-12-28-gsas2-instrument.md`).
- On the crystal page, "Refine structure" frees only positions and ADPs. It fits rotations of
  riding CH₃ and OH groups and batch scales only when the user frees them. Previously the page
  and CIF counted held rows as free, and the next Refine moved them. A complement
  (K = 1 − Na) now takes along the rows that followed its second occupancy, as an equal tie does; before,
  they were released at their old value without a word. An equal tie and a complement in one call that
  contradict each other are refused. The report gives the esd of a hydrogen group whose U follows
  another's (`docs/reports/2026-12-28-held-and-tied-values.md`).
- The page now says when new data start from the structure. New reflections after a crystal project,
  or new PDF data after a PDF project, can open a page that does not take the project's refined values
  and settings; nothing was said. The notice bar now says: "The new data start from the structure.
  Earlier refined values and settings are only in a project file saved before." New reflections still
  take the project's probe and typed wavelength: check both on the page. PDF data after a crystal
  project, or reflections after a PDF project, give no line. It goes with ✕, Back, another project or
  the next data file. No number, setting or saved project changes
  (`docs/reports/2026-12-28-new-data-start-fresh.md`).
- What a SHELX `.ins` says no longer outlives its structure. After an `.ins`, a saved project of another
  crystal and then a bare `.hkl`, the reflections got the CELL wavelength of the `.ins` without a word.
  The same happened after Back to another structure. Its HKLF code and its notes for the Copilot and the
  report stayed too. They are now used only while the structure on the page is that file's; otherwise a
  file is read as if no `.ins` had been loaded. A structure file refused as too large no longer changes
  which `.ins` is in force. Check the wavelength of reflections loaded this way before
  (`docs/reports/2026-12-28-old-ins.md`).
- A fit that is still running no longer lands on data or a model that the page took meanwhile. On the
  crystal and powder pages the old file's values, R and fit went onto the new file and were saved with
  it. The page now says that the fit was not kept. The same holds for the powder posterior and the
  supercell panel, and a running fit's curve is no longer drawn on new data. On the PDF page a box's
  values adopted during a fit are no longer overwritten by it. Not cured yet: "Refine moments" in the
  symmetry panel, and the Agent's own answer and record when another project is opened during its
  refinement (`docs/reports/2026-12-28-fit-stays-with-its-run.md`).
- New reflections or PDF data loaded after a project no longer show the project's fit. It happened when
  another kind of data was opened in between, or when the project's data had been loaded before its
  structure. The old omissions, weights and fit range came along too. In these two cases the new data
  now start from the structure, so the project's other settings and its refined values stay behind as
  well. New reflections still take the project's probe and typed wavelength: check the probe on the
  page. New data loaded directly on the open project work as before. Reflections keep its model, refined
  values, settings and weights. They lose the fit, the omissions, the magnetic partner file and the
  scale of a batch that the new file does not have. PDF data keep settings such as
  the anisotropic atoms and the magnetic model, but not the fit, the refined values or, as a rule, the
  fit range
  (`docs/reports/2026-12-28-project-fit-stays-with-its-data.md`).
- On constant-wavelength data, a nuclear reflection just outside the measured range is now drawn when
  part of its peak lies inside the range. It was left out, so the first and last points of a pattern
  could be calculated too low. No line past 2θ = 170° is added, so data that end near or past 170° gain
  little or nothing. For data that begin below 0° or end above 180°, nuclear reflections inside the data
  are no longer missing from the curve, the tick marks and the tables; magnetic satellites still are
  (`docs/reports/2026-12-26-peaks-at-the-edge.md`).
- A reflection file that names another probe than the page calculates with is no longer announced as if the page
  used it. A neutron CIF on a page set to X-rays, or an X-ray CIF beside a neutron instrument, now gives one line:
  what the file names, what the page is set to, and that you can switch it if the file is right. There
  the notice of a file without a wavelength says an assumed one only if the page uses it. No number changes
  (`docs/reports/2026-12-28-say-the-page-probe.md`).
- Reflection CIFs now use the full wavelength and report probe assumptions. One that names X-rays
  but no wavelength opens as X-rays, at the named tube's Kα or 0.71073 Å, not as neutrons at 1.54 Å.
  The structure reader converts beta to U and reads missing cross terms (U12, U13, U23) as the
  site's symmetry asks, or as zero where it leaves them open. A note says so.
  It rejects missing diagonals in selected tensors and tensor columns split across loops.
  Reload affected files to correct saved values.
- A file recognised as G(r) whose rows run from high r down to low is read as the same file in rising
  order. A falling G(r) file that is taken for S(Q) is still misread.
- A CIF that lists the operations of an R group in the reverse setting no longer gets the obverse centring as well
  (27 operations instead of 9 for R 3). Projects saved from such a CIF keep the old operations. Load the CIF again.
- A symmetry list with rounded decimal shifts, such as 0.333, gives a note with the number of operations read.
- The CIF reader could cut numbers short and miss anisotropic U without a type or anisotropic B.
  Projects saved from such a CIF keep the old values. Load the CIF again to correct them.
- Two atoms whose coordinates in a CIF differ by more than 1 along an axis are no longer taken as one
  shared site (they had one B, one position and one occupancy total between them). A project saved
  with this error names the affected atoms when it opens.
- The warning about atoms that an older version took as one site returns each time the project is
  opened, until the structure is loaded again. It names separate pairs separately. A fit made after
  it is kept, also when the atoms shared a moment (not yet on a PDF page whose symmetry modes come from
  a structure where the atoms are together). Atoms that a special position joins no longer give
  the warning, nor do atoms that share a moment where the refined shifts bring them together. Atoms that share a
  moment or spin and lie within 0.2 Å stay joined, without a warning, and the fit stays;
  in a larger group, those that close stay joined and the others are separated.
  As before, opening a powder project can change an occupancy and keep the old fit, when a special
  position changes which atoms share a site: at the first opening, or at the second for atoms that
  an older version had tied by mistake.
- **Riding hydrogens on the powder and PDF pages** (a structure that carries them, from an MCP
  caller or a project): a riding hydrogen has no B, U or position row of its own there, as on
  the single-crystal page; hydrogens that share one refined U_iso have one "shared B" row; the
  analytic Jacobian columns of the parents' B, U and position rows carry the hydrogens (on `main`
  off by 1 to 181 %). A saved project with the old rows opens without them, says what it changed,
  and merges a shared group's separate rows into its one row; a row whose tie named a row that
  goes is held at its saved value, said with its old tie (no tie is rewritten), and a saved tie
  the page cannot work out no longer stops such a project opening. No kept row changes value on
  reopen without a word: a tie that would give another value once those rows are gone is held the
  same way
  ([report](docs/reports/2026-12-22-riding-analytic-columns.md)).
- **A commensurate k is held on the powder page, never refined** (the owner's rule): its k rows
  are not offered ("Refine k" gives way to "k held fixed", with the reason; MCP's `refineK` says
  why), and a fit refuses a k row it would move (a row of any kind bound to k), by name. A
  project saved with a k row off its model's fraction keeps its calculation and offers "Restore
  and hold". An incommensurate k, and for now a mixed one, still refines
  ([report](docs/reports/2026-12-22-powder-commensurate-k.md)).
- **The Copilot can name a satellite** in `reflection_equivalents`, `omit_reflections` and
  `keep_reflections` on the single-crystal page: they took whole indices only. A satellite typed
  to fewer decimals is the nearest of the file's within 0.001, in the batch given first; it
  matches only itself and its Friedel mate (the owner's rule: under a magnetic model its
  nuclear-class relatives are not equivalents, and the tools list them apart). A project with an
  omitted satellite saves and reopens ([report](docs/reports/2026-12-22-satellite-reflection-tools.md)).
- **The exported data files hold the points MATERIA fits.** The bundles' `.xye` (GSAS-II) and
  FullProf data files wrote every point at σ = √max(y, 1) where it had no error, and their data
  span ran over all of them. FullProf fitted a GSAS mask (a repeated −3), padding zeros and the
  zeros of data that are not raw counts; GSAS-II, whose `.xye` reader gives every y ≤ 0 weight
  0, fitted none of them, nor the zeros of raw counts and the negative values MATERIA fits. The
  files now hold the rows from the first kept point to the last, a point left out between kept
  ones at no weight, each with the fit's σ. `build_gpx.py` sets GSAS-II's values and weights to
  the file's, its fit limits for every powder pattern (a window or none; at full precision,
  each halfway between the window's first or last written point and the written point before
  it: half a step below the first where there is none, on the last point when the window holds
  one), each stretch left out between kept
  points as an excluded region, and its background nodes over the points so taken: GSAS-II
  then fits and counts the points MATERIA fits. FullProf's `.pcr` excludes the window's tails
  and each stretch left out (in order, none inside a tail), every edge halfway between two
  points and written in full, overlapping ones merged; a window or a pattern that holds no
  fitted point is refused
  ([report](docs/reports/2026-12-22-export-fitted-points.md)).
- **A constant-wavelength FullProf `.irf`'s Lorentzian is read.** The reader took U, V and W
  of the file's `U V W X Y Z` line and skipped the rest, so the page started from a Lorentzian
  X = 1 of its own. FullProf's X (strain, × tanθ) and Y (size, × 1/cosθ) are now the page's Y
  and X, × 100 (degrees to centidegrees); a Z other than 0 is named "Not used" (on the
  Instrument card, in the report, MCP and the Copilot), and the card says the file is read as
  FullProf's Res = 1. The size and microstrain readouts now subtract the file's X and Y, not
  the placeholder X = 1: at λ 2.4 Å a refined X of 5 over a file's 0 reads 248 nm where it
  read 309 nm ([report](docs/reports/2026-12-22-irf-cw-lorentzian.md)).

- **The twin test compares every pair of a three-, four- or six-fold law.** It took a
  pair (h, R·h) only where R·h sorted after h, which drops half the pairs of a law whose
  square is not the identity (35 of 59 for a four-fold in one test); its counts, ⟨H⟩ and α
  followed, and a law and its inverse disagreed. Where the law does not map the Laue class
  onto itself (monoclinic or rhombohedral data in a tetragonal or cubic metric), a
  reflection is paired over every member of its class, so the pairs no longer depend on
  which equivalent the file stores. The twin fraction α is given only where the two-domain
  H-test model holds (the law applied twice gives an equivalent reflection, and it maps
  the Laue class onto itself: every two-fold law of such a class, and some of higher
  order); elsewhere `reflection_statistics` gives the pairs and ⟨H⟩ with "Twin fraction
  unavailable for this law under the two-domain H-test model.", and the data record and
  the Agent's report name no twin by it. Two-fold laws of a class they map onto itself
  are as before, to the last bit.
- **The magnetic file's k against the panel's.** A k typed in the magnetic panel that is
  not the one the magnetic file gives now refuses the supercell fit and the combined
  `_ALL_magcell.int`, saying both; they used the panel's, under a warning. An untyped
  panel takes the file's. The merge itself, MCP's `merge_magnetic_supercell` too, refuses
  a k that is not the file's: the file's reflections were placed at the other k's nodes.
  It also reads the file's k list, and refuses a k not on it. A k written as a decimal is
  read as the fraction (denominator up to 12) that rounds to it at the decimals it is written
  with, wherever the supercell meets it (the panel, the file, the merge, a satellite's
  indices): 0.1667 is 1/6, 0.333 and 0.3333 are ⅓; 0.50001, 50001/100000 and 1/10001 are
  refused with the reason (they were taken as ½, ½ and 0; a file's 0.1667 was taken and the
  fit then failed). The moments are modulated by that exact fraction, which moves numbers: a
  written 0.3333 gives cos(2π/3) = −0.5 in the next cell, where −0.49982 was used. A
  whole-number k is refused: in a primitive cell it is a reciprocal lattice vector; in a
  centred one (I, k = (0, 0, 1)) it is an order the supercell fit does not model yet, and
  says so.
- **Zero counts are fitted.** In a powder pattern a value of 0 that occurred five
  times or more was taken for a mask and left out of the fit, wR, GoF and the
  point count, unsaid: of Poisson counts of mean 1, more than a third of the
  points. In raw counts a zero now counts with the error of one count, or with
  the error the file gives it.
  - Left out, and now said above the plot with the number and the reason:
    a repeated negative value (GSAS's −3); zeros judged padding, far too many for
    the counts beside them; zeros in data that are not raw counts, where the
    size of one count is not known.
  - The Le Bail step of the Prefit and MCP's cell check leave out the same
    points; they fitted them all. With no point left the Prefit says "no data to
    fit"; it returned a cell as if it had fitted one.
  - MCP's `evaluate_pattern` and the Copilot's diagnosis use the fit's weights,
    also for intensities below 1 without errors and for points with an error of 0.
  - A pattern without zeros is fitted as before, to the last bit. **Refine again**
    a saved project whose pattern has zero counts: its wR, GoF and values are of
    the fit without them.
  - Fits of a few counts per point still read low (docs/LIMITATIONS.md, "Low
    counts").

- **A switch for low counts: weights from the calculated curve, off by default.** A
  point's weight comes from its observed count, so one that was low by chance pulls harder
  than one that was high: a background of 2 counts reads about 32 % low, one of 100 counts
  1 % low. With the switch on, the weights follow the curve as it is refined, and the bias
  is gone at 1 count per point and more.
  - On the powder page it is the box over the parameters; the Copilot sets it with
    `set_weights`, on your card; MCP's `build_refinement` takes `calculatedWeights: true`.
    A project keeps it.
  - It is for raw counts only: whole numbers without errors, or errors of √y at every
    point. On other data the box is greyed and the tools refuse it, with the reason.
  - A point more than 5 × √max(y_calc, 1) from the curve keeps the σ of its observed
    count, so that a peak the model lacks does not pull the background up with it. This rule is MATERIA's own.
  - Below about 1 count per point the weights are floored at 1, so the fit is close to, not
    exactly at, the Poisson best fit.
  - The README and the CIF of a bundle for FullProf or GSAS-II say that the fit had these
    weights; the files carry the observed errors.
  - wR and GoF are made with the same weights as the fit, so they cannot be compared with
    those of a fit with the switch off.
  - With the switch off every fit is as before, to the last bit: nothing to refine again.

- **The fitted curve follows a direct coordinate, a riding torsion, a magnetic site's occupancy and orbit, and a site's symmetry images.** With an `atomX`, `atomY` or
  `atomZ` row, or a riding group's torsion, free, the powder and magnetic powder problems
  reused the curve of the last evaluation when only that row had moved; the PDF and
  magnetic PDF did so for a torsion (a PDF fit of a methyl's torsion stayed where it
  started). The magnetic PDF kept its form-factor envelope when an occupancy moved, and a
  site's symmetry images were reused for a position within 10⁻⁴ of one on the other side
  of the coincidence tolerance; the magnetic PDF's envelope also missed a magnetic site's
  orbit changing size. Each is worked out again now; the fits checked without such rows are
  byte-identical to before. A propagation vector the magnetic PDF or the single-crystal fit
  holds is refused when a tie would move it.
- **Under a magnetic model, merging equivalents leaves the satellites as measured.**
  They were merged by the nuclear Laue class, which averaged satellites the model makes
  unequal (in an invented P 2₁ crystal, k = (0, ½, 0), the moment fell from 3.000 to
  2.978 µB on data without noise), and left out as nuclear absences satellites the
  model allows, such as (0, 1.5, 0). The nuclear reflections merge as before; the page,
  the report and the Agent say so with both counts, and R_int, R_σ and the counts are
  those of the nuclear reflections. Refine moments, the supercell panel and the exports
  take the satellites as measured too, with a model or without. A project saved merged
  under a model by an earlier version shows its fit only if its R factors are those of
  the reflections fitted now. Without a model, and with merging off, the fit is as before.
- **A moment given in Cartesian components is shown, reported and fitted as the
  same vector as along the crystal axes.** On a hexagonal or monoclinic cell, a model
  whose moments are in Cartesian components (a project written by hand or by an MCP
  client; the app builds none) had its numbers read as along a, b, c: in the 3D views
  of the powder and magnetic pages, the report's moment table and |m| (2.08 µB for
  2.33 in an invented monoclinic crystal), the |m| range, the canonical sign, the
  Agent's moment list and the mCIF's rounding; the magnetic group's mode rows were
  written into it under the Cartesian label, so its intensities were wrong too.
  `interpret_structure` took the norm of the numbers for |m| on any oblique cell,
  along the axes too: the bundled Mn₃Ga example read 3.96 µB, which is now 2.83, as
  the report and GSAS-II give it. A model along the axes is otherwise unchanged,
  byte for byte.
- **A FullProf `.int` file that lists F is read as F²**, not taken for F². With
  `Itypdata` = 1 on line 3 the file holds F and σ(F): F² is its square and
  σ(F²) = 2|F|σ(F), at least 2σ(F)² (MATERIA's own rule for a weak F), and the page,
  the report and the Agent say so. Before, F was fitted as an
  intensity, which halves the B factors. Load such a file again: a project saved
  from one does not know. A file of powder intensities (`Ipow` = 2), an
  overlapped reflection of twinned data (`Ipow` = 1) and an unknown code are
  refused by name; they were read as F². Line 3 is told from a reflection by its
  numbers, whatever blanks lead it ("  1.5000  1  0" was read as the reflection
  (1, 5000, 1)); a field left empty (`1.5,,1,0`) and what Fortran does not read
  as a number (`0x1`) are refused by name, and so is a k list longer than its count.
- **A negative F in a list of F is read as a negative intensity, −F²** (a FullProf
  `.int` with `Itypdata` = 1, a CIF loop of F). It was squared like the others, which
  turned every reflection below background into a positive one: B came out low, and wR2
  too good, by about 2 points with 20 % of the F negative.
  - A list whose minus signs are phases is refused, with the reflection: one with a
    negative F below −5σ(F²), which no measured intensity has, or with a negative F
    that has no σ; and one with more than 40 % of its F negative. Above 30 % the page
    and MCP warn.
  - A CIF reflection loop is read by its values, wherever its lines end. It stopped,
    without a word, at a comment or an empty line, and read the first of two rows on a
    line; that held for F² too. A loop whose values fill no whole rows, or give
    an index further than 0.001 from a whole number, is refused: satellites load as a plain
    h k l list or a FullProf `.int`. σ may
    be named `_refln_F_meas_su` or `_refln_F_squared_meas_su`: it was read as none.
  - The SHELX `.hkl` of a GSAS-II bundle holds large negative intensities: one below
    −9999.99 ran into the next column, and GSAS-II read a wrong σ. A σ so small that it would be
    written 0.00 stops the file.
  - The page, the report and MCP say that the σ(F²) of a weak F is rebuilt from σ(F)
    and may be off.
  - **Load the file again** if it lists F and has negative ones, then refine; a saved
    project keeps them as they were, and its report says so. A file without a negative F
    is read as before.
- **Satellites keep their indices in an exported `.int`.** (1, 0, ½) was written as
  (1, 0, 1). It is written as fundamental + propagation vector, with every k, −k and
  k = 0 in the file's list, and read back as itself; a file with a k list is loaded
  at H + k, no longer at H. The `_mag` file of a pair has the k of the magnetic
  file, which a project keeps, or else the panel's; the panel no longer starts at
  (1/4, 0, 1/4), and says when its k is not the file's.
  An index that cannot be written without rounding is refused, in the FullProf and
  GSAS-II bundles too. A file's k list is written back as it was, in its order, by
  every writer: (0.75, 0, 0) was written as (−0.25, 0, 0), and (0, 0, 1) not as a
  satellite. A magnetic file's satellites are written at their k by the MCP and
  bundle writers too, which wrote them as nuclear reflections. Over MCP a `.int`'s
  satellites come back at H + k, as on the page; `merge_magnetic_supercell`
  refuses satellites of another k, which it put at the first k's nodes, and rows at
  whole indices beside satellites at their real indices (a row at k = 0 was put at a
  satellite's node); its result can be written. A project saved from a file whose one
  vector is k = 0 is written as before. A project saved with rows of several k read at one is
  named when it opens, and is not exported at the panel's k.
- **An exported `.int` keeps every σ.** Columns of two decimals wrote σ 0.002 as 0.00,
  and 0.0455 as 0.05; F² of 100000 and more did not fit. The columns are sized so
  that F² and σ read back as given to four significant figures of σ (of F² itself in
  a row without σ), and what does not fit is refused by name: a file whose σ are all
  10 or more keeps SHELX's f8.2 columns.
- **A batch of satellites alone, under a magnetic model, has its scale held against a
  nuclear batch's, with a warning, when that held scale alone ties the moment to the
  nuclear reflections.** The data cannot tell such a scale from the size of the moment:
  doubling the one and dividing every moment by √2 gives the same fit. A batch new to
  the page starts held equal to the nuclear reflections' scale, which assumes both were
  normalized alike; the parameter panel, the Validation view, the report and the Agent
  say so and give the ratio, with why behind "?", and the user may type another ratio or
  free it. When nothing ties them, the warning says the moment is not determined. The
  Agent frees a row only on the user's card, even in auto mode, when freeing it would
  leave the moment undetermined. When the satellites share a scale with nuclear
  reflections (one batch of both, the overall scale, or another held batch), the data
  fix the moment and the rest: nothing more is held or said.
- **Each phase of a fit is exported with its own errors.** In a GSAS-II bundle
  the main phase's CIF had the errors of the last phase whose rows have the same
  names (its cell, and every site label they share): a = 4.45 with an error of
  0.0001 was written 4.45(3). The other phases' CIFs had none. The CIF and mCIF of
  the PDF page had the same error; the powder page's CIF button, the PDFgui bundle
  and the reports were right. The values were right everywhere.
  - Over MCP, `export_bundle` stops when the fit has rows of a phase that was not
    passed: they moved the main phase, whose cell or scale was then the other phase's.
  - A row tied to another had no error in the GSAS-II bundle's CIFs (a cell of twice the
    main phase's, a site's second occupancy, a shared B). It has the error its tie gives it.
  - The mCIF of a magnetic supercell had no errors on the cell, the atoms and the ADPs.
    It has them, scaled along an enlarged axis. Where the magnetic symmetry splits a site,
    the anisotropic U of an atom that a rotation places was written unrotated there; it is
    turned with the atom, as the page draws it.
  - **Export again** a GSAS-II bundle of a fit of more than one phase or with tied rows, a
    CIF from the PDF page of more than one phase, or an mCIF of a magnetic supercell with
    anisotropic U.
- **A value changed after a fit has no error bar until the next fit.** B edited from
  0.388 to 2.8 read 2.80(3), and the CIF wrote `Uiso 0.0355(4)`. On the powder,
  single-crystal and PDF pages, a value edited or reset by hand or by the Agent loses
  its esd, and so does every row tied to it, through chains and combinations, and
  what is computed from it (coordinates, U_eq, bond lengths, the cell volume, phase
  fractions, the Flack x): in the panel, the Agent's tables, the report, the CIF and
  the bundles. Rows that did not change keep theirs; set back to exactly its fitted
  value, a row has its esd again, and Back gives each step's. A project saved with an
  edited value is read the same way: its stored fit keeps the fitted values.
- **Exports keep isotopes and oxidation states.** Every CIF, mCIF, mode CIF and
  `.pcr` wrote the element alone. A deuterated structure read back was hydrogen:
  its neutron |F|² of 44.5 fm² for one ²H came back as 14.0. Fe³⁺ came back
  without its charge, which gives it the magnetic form factor of Fe²⁺.
  - A CIF beside neutron data names ²H `D` and an ion `Fe3+`. CIF cannot name other
    isotopes: it gives their scattering length, and MATERIA reads them back from its
    own item. Where that item and the type symbol disagree, the type symbol is read, and the
    load says so.
  - A CIF beside X-ray data names neutral atoms, `Fe` and `H`, as the fit has them:
    `Fe3+` would make GSAS-II take the ion's form factor. MATERIA reads the charge and
    the isotope back.
  - The GSAS-II bundle's script sets the isotopes of each phase; the FullProf
    bundle gives their scattering lengths as the fit used them. GSAS-II's own lengths
    can differ from the fit's; the script prints where they do.
  - What a file cannot hold of an isotope or a charge is said on the page, in the
    bundles' READMEs and over MCP (`notes`).
  - X-ray intensities do not change.
  - **Export again** the CIF or bundle of a structure with isotopes or charges,
    and load the new file where the old one was read back.
- **A merged single-crystal project reopens by what its fit was of.** A fit made now
  stays after a row was tied and released: its R and wR are compared with those it
  stored, not the number of parameters counted. A project merged by an earlier version
  from a time-of-flight file with batches no longer keeps the fit that merged them
  together. The notice counts the reflections fitted, after the resolution range, not
  the whole merge. The twin test says when its pairs were measured each side in another
  batch, rather than that none was measured.
- **Satellites are left out of a single-crystal fit without a magnetic model.** A
  reflection such as (1, 0, 1.5) was fitted as (1, 0, 1), its index cut, and spoiled
  the scale and the B factors. A nuclear structure has no intensity there, so such
  reflections now take no part in the fit, the scale, the filter, the merge or any
  statistic. The page, the report, the CIF and the Agent say how many and why. With a
  magnetic model they are fitted as before, and the magnetic step's Refine moments
  has them from the start.
  - An index within 0.001 of a whole number is that number. The tolerance is on the
    index: 33 × 0.3333 = 10.9989 is read as a satellite, and the page's count shows it.
  - A batch of satellites alone has no scale row in the fit without a magnetic model,
    and is not the reference. Its scale is held on its row, bound to nothing: Refine
    moments and the supercell panel give its satellites that scale, a saved project
    keeps it, and it comes back with the model. So does a batch of absences alone,
    which a merge leaves without reflections: its scale was lost when the project was
    saved.
  - A project saved from such a file without a magnetic model opens without its fit
    unless the fit's own R factors, worked out again, are those of the reflections
    fitted now, and says so; a fit of those reflections, such as one whose satellites
    were all outside its resolution range, stays. The values are kept: reset them, then refine again. The
    file is not changed until you save it.
- **A tie to a row that is itself tied is refined right.** With B = A and C = B,
  a PDF or single-crystal fit left C out of the derivative with respect to A,
  and could stop beside the minimum and say it had converged: B 0.435(30) for
  0.461(36). The error bars of such rows were too small or missing, on the
  powder page too, where "hold composition" was also dropped, unsaid, when only
  such rows moved it.
  - With ties to untied rows two things change: a PDF fit with a restraint on a
    tied row, whose derivative was 0, and the error bars of coordinates and bond
    lengths of atoms whose positions are tied. Every other fit is unchanged.
- **Single-crystal page: a tied parameter shows the value of its tie at once.**
  After the leader was edited the tied row kept its earlier number until the
  next fit, and releasing the tie put that number into the structure. A tied
  row's error bar in the panel is now its leader's, not its own from before the
  tie. A project saved with a tied value left behind opens with the right one;
  the file is not changed until you save it.
  - A released row has no error bar, on the powder page too; it kept the leader's
    when that was stored on the row.
  - Reset also removes error bars stored on rows with no tie.
  - The Agent's reset of a tied row alone changes nothing and says why; it cleared
    the fit, and the value stayed its leader's.
- **Back works again through a project an earlier version saved.** Opening a step
  brings its tied rows to their ties' values, and Back took that for an edit: it
  returned to the same step and added one nobody made, each time. The page is
  now compared with the step as it opens, on all three pages. The saved file is
  not rewritten, and a change made after opening is still kept as a step.

- **Single crystal with a magnetic model: R1, wR2, GooF and the σ filter read
  the nuclear and magnetic intensity together.** They read the nuclear part
  alone, beside a plot and a fit of the total: a true model with noise of σ
  showed GooF 63 for 1.02, in the CIF, the report and the Agent's state too.
  Satellites count as the other reflections do. The σ filter, when on, threw
  out the most magnetic reflections, and moved a 3 µB moment to 2.79 ± 0.19;
  Refine moments no longer leaves them out either. With no magnetic model
  the numbers do not change.
  - A filter that leaves out more than half of the reflections, or all of them,
    says so.
  - The CIF of a page with a magnetic model says that its statistics include it.

- **A SHELX `.hkl` file with batches 1 and 2 has its batch scale.** The reader
  dropped the number of batch 1, so batch 2 was taken for the reference and the
  page had no row for its scale: two runs on different scales were fitted with
  one, and the B's took up the difference. Load the file again, then free
  **batch 2 scale**: it loads held at 1, as every batch's does. With batches 1, 2
  and 3 the second had no row. Projects saved from such a file open as they were.
  - A record `0 0 0` with nothing after it ends the data; it was skipped and
    what followed was read. An HKLF 5 satellite file is refused where the
    structure's `.ins` says HKLF 5, as the main file is.
  - Equivalents merge within a batch only, each reflection keeps its batch, and
    the batch scales stay in the fit with their values. Merged across batches,
    100 and 140 became 120 before the scale of one against the other was known.
    R_int and the redundancy compare measurements of one batch, and the page says
    so; "unique" counts different reflections, with the count by batch beside it.
  - **A project saved merged before this opens without its fit**, and says why: its R
    factors and error bars are of other reflections. The values are kept; free the
    batch scales and refine again. The file is not changed until you save it.
  - ⟨|E² − 1|⟩ is worked out batch by batch. Batches on different scales hid a twin.
  - Writing a FullProf `.int` says that the batches are lost.
- **A data file that is not loaded says why in the notice bar, and leaves the
  page as it was.** The reason was in the browser's console only, and a powder
  file that could not be read threw away the single-crystal or PDF data on the
  page.

- **Powder page: a tied parameter shows the value of its tie at once.** After
  the leader of a tie was edited or reset, the 3-D view, the CIF, the report and
  the Agent's tables kept the tied one's earlier value until the next fit: O's B
  tied to Mn's read 0.5 beside 2.5. The calculated curve, the fit and the
  GSAS-II and FullProf bundles had the right one. A released tie keeps the value
  it had. A tie to a row that is tied itself is worked out whatever order the
  rows stand in; it could read the earlier value, in the fit too. A project
  saved with a tied value left behind opens with the right one, on the powder
  and PDF pages; the file is not changed until you save it.

- **Instrument files: a value that cannot be read is refused and named
  (THY-133).** In a GSAS-II `.instprm`, a FullProf `.irf` and a
  constant-wavelength GSAS `.prm`, `difC:2D+4` was read as 2, `sig-1:1e309` as
  infinity, and `D2TOF 20000 1D+0 5` gave difA = 5. A value the page takes must
  now be a plain, finite number, as in a time-of-flight `.prm`; a Fortran D
  exponent is refused, and so are a difC and a wavelength of 0 or less.
  - A calibration value (difC, difA, difB, Zero, the wavelengths and their
    ratio, the polarization): that bank is not read, the file's others are,
    and a file with no readable bank is not loaded. A profile term: the page
    keeps the calibration and uses its own profile. Any other value: left out.
    The Instrument card, `get_state`, the report and `parse_instrument` name
    the value and the reason.
  - An instrument file that is not loaded now says why in the notice bar.
    The reason was in the browser's console only.
  - A constant-wavelength `.prm`'s ICONS is read at GSAS's columns, each value.
    The zero was the third word, so a blank second wavelength put the
    polarization in its place. A record out of those columns is refused.
  - In a constant-wavelength `.irf`, U, V, W are not taken, and the page says
    why, when either of two lines may give them.
  - A constant-wavelength file with a zero and no U, V, W now has its zero row.
    The zero was dropped, and the pattern drawn at 0.
  - A numbered bank with neither difC nor a wavelength, and an `.irf` bank with
    no calibration line, is named as not read; the others keep their numbers.
  - The FullProf bundle has the 2θ of the bank in use, the last one given. It
    was the first in the file, whichever bank was in use.
  - A file as GSAS-II, GSAS or FullProf writes it reads as before. In a
    hand-written one, text after a number (`difC:5000 us`) is refused now; on an
    `.irf` line, what follows a `!` is a comment.
  - A project saved from such a file reopens as it was saved. Load the
    corrected instrument file again to replace the values.

- **The supercell panel's moments with extinction, a twin, batch scales or
  anisotropic displacements.** The panel refined with one scale and left out
  the page's extinction, twin fractions, batch scales and weighting scheme, so
  the moments took them up: an invented 3 µB came out 3.33 with extinction
  x = 1 and 6.83 with all of them. It now fits the page's nuclear model as
  refined, held, carried over to the magnetic supercell.
  - An anisotropic displacement is turned with each symmetry image. It was
    copied, so the supercell's intensities were not the crystal's.
  - Each atom of a supercell with more than ten cells along an axis has its own
    label. Two could share one, and with it one moment.
  - A panel fit with isotropic atoms and none of these terms is unchanged.
  - The panel's moments are not saved with a project: press **Refine magnetic
    supercell** again where one of these terms was in use.

- **Single crystal: wrong magnetic moments after Continue and Refine.** The
  joint nuclear and magnetic fit took a magnetic scale of 1 whatever the nuclear
  scale was, so at a nuclear scale of 4 the moments came out exactly doubled,
  "converged" at wR 0. It is now on the nuclear scale, as documented. Refined
  positions, B's, occupancies, extinction, twin fractions, batch scales, the
  weighting scheme and the restraints now reach that fit, and **Refine
  moments**; before, both used the nuclear structure as loaded.
  - The supercell panel starts from the refined structure, not the loaded one.
  - A tied row whose leader was edited, or that was reset, has the value of its
    tie in the 3-D view, the CIF, the report and the Agent's tables before the next
    fit, as in the plot. They showed its earlier value.
  - A project saved with wrong moments reopens with them, and its plot shows
    that they do not fit: press **Refine**. Check moments reported from a
    single-crystal joint fit made before this change.

- **Axial asymmetry within 10⁻⁴ of the peak height (THY-88).** The
  Finger–Cox–Jephcoat tail's 16 fixed sub-peaks were off by about 1 % of the
  peak height on broad peaks and by tens of percent on sharp low-angle ones.
  It is now integrated in panels one peak width wide, accurate to 10⁻⁴ of the
  peak height for tails up to 256 peak widths long, S/L and H/L ≤ 0.2 and
  tan 2θ ≥ S/L + H/L (`docs/EQUATIONS.md`). The cell check's Le Bail fit
  keeps its own rule, unchanged. When the asymmetry is on, and what the
  report says about peaks outside that range: under Changed, above.

- **A GSAS-II or FullProf bundle's instrument file, control file, script and
  data are not written with NaN or Infinity in them.** A value that was not a
  finite number went into the `.instprm` or the `.pcr` as the text "NaN" or
  "Infinity", and into `build_gpx.py` as 0.0 (a background point, a
  preferred-orientation ratio). The export now stops and names the value. The
  numbers are checked where they are written, so a phase or a project called
  "NaN" exports as before. The phase CIFs and the sample-size line are not
  checked; no normal fit gives them a non-finite value. MCP's `export_bundle` and the page's
  Export menu also refuse, alike, instrument values that the `.prm` beside
  them does not give as it is read now.

- **A time-of-flight peak width too large to evaluate is no width.** An
  instrument file whose profile terms overflow somewhere in the data's d-range
  (σ² = Infinity), or stay finite and leave the peak function without a finite
  value, made the whole calculated pattern NaN: the width check tested σ², α
  and β for being positive only. Such a stretch is now treated as one with a
  width ≤ 0: its reflections are left out, the Instrument card and `get_state`
  name the width ("σ² out of range"), and a refinement step into it is
  rejected. No drawn peak changes.

- **The validation's live runner no longer drops a case id without a word.**
  `MATERIA_VALIDATION_ONLY` named an id that is not a case, is outside the
  chosen splits, or whose data are not on this machine, and the run skipped
  it: `_ONLY=no-such-case` ran nothing, wrote no summary and exited 0. Now
  "is configured" fails, naming each such id (and a `_SPLIT` that is not
  dev, test or all), and nothing runs until the selection is right, so a
  mistyped id among several spends no budget on the rest. The selection is
  `selectCases` in `src/agent/validation/run.ts`, unit-tested without a run.

- **A bank's stored scale and background no longer return on a new
  structure.** After Load CIF or Replace CIF on multi-bank data, a bank left
  under the old model now starts as on a first visit, as #227 specified.

- **The two-phase correlation length's interval on clean data (PDF).** The
  Δχ² = 1 and 3.84 crossings were read off the length search's log grid, whose
  nodes sit 2.3 % apart, by straight-line interpolation. When the interval was
  narrower than about one step, as on low-noise data, the 1σ interval came out
  up to 3× too narrow (0.36× on the ξ benchmark at ξ = 20 Å, SNR 30). The
  grid now only brackets each crossing, and the crossing is found on the
  profile itself. ξ and d do not change. The interval's caption, MCP's
  `fit_two_phase_correlation_length` description and the knowledge note now
  say that the interval treats the residual, misfit included, as noise and
  does not carry the models' bias, and what the ξ benchmark measured: with
  both models right the interval held
  the truth as often as it should, but an average model refined without the
  local term pulled ξ well outside it
  (`docs/reports/2026-12-11-xi-interval-crossing.md`).

- **An image moved by more than four cells has a code its readers can use, and
  nobody can mistake for a CIF's (THY-129, THY-136).** A CIF's code "k_lmn"
  holds a translation of −4 … +4 cells as one digit 1–9 each. An atom listed cells away from its neighbour
  overflowed it ("1_1155"):
  - a metal's centroid angles and the hydrogen bonds threw;
  - covalentBonds took such a bond for one within the asymmetric unit, and
    found rings that are not there (five in a benzene listed three cells up
    in P-1).

  Beyond −4 … +4, the code is now the operation and the translation as they
  are, with no 5 added: "1+(6,0,0)". A report that shows one says so under its
  tables. Every reader takes both forms, and refuses anything else rather than
  read it as the atom as listed. Codes within −4 … +4 are unchanged; five cells
  back, once "1_055", is "1+(-5,0,0)". No CIF MATERIA writes holds these codes.

- **The geometry tools find every neighbour in a short or skewed cell.** Bond
  lengths, coordination shells and bond-valence sums searched ±1 cell around
  positions wrapped into the cell. That is enough only while the cutoff spans
  less than a cell along every axis. A 3.5 Å shell in a cell 3 Å across, such
  as the layered hexagonal a = 3 Å cell or a short monoclinic or triclinic
  axis, lost neighbours: about one general site in ten got a wrong count and a
  low sum. Metal–ring centroid contacts searched ±1 cell about the cell, so a
  metal listed cells away from its ring lost the contact. The nearest pair a
  restraint names, the riding hydrogens' neighbours and the bond-stretch
  ranking's bonds searched ±1 cell about the nearest image, which misses in a
  non-reduced cell. Each search now tiles as far as the exact bound
  |a*|·cutoff needs, never less than ±1. Every structure where ±1 was already
  enough is searched exactly as before.

- **The PDF pair search finds every pair in a cell that is long along one
  axis (THY-126).** The search tiled ⌈|a*|·(rMax + body diagonal)⌉ cells
  along each axis. That falls short when a structure's atoms spread over more
  than about two cells along an axis whose |a*|·body diagonal is close to 1,
  as in a layered hexagonal compound long along c: one with a = 3 Å and
  c = 20 Å lost up to 2 % of its pairs within rMax, in G(r) and the magnetic
  f(r). The search now also tiles ⌊|a*|·rMax + spread⌋ cells where that is
  more, which every pair within rMax needs. Every structure the old count
  already covered, the GaTa₄Se₈ and Mn₃Ga demos among them, is computed
  exactly as before.

- **MCP's evaluator pool never starts inside a worker thread.** Each of the
  pool's workers re-runs the script that started it. A script that skipped
  `maybeRunAsEvaluator()` made every worker start a pool of its own, until
  memory ran out. Called from a worker thread, the pool now refuses, and the
  fit runs serially instead (THY-125).

- **A PDF refine no longer returns distortion-mode amplitudes of thousands of
  Å (THY-70).** An atom listed many cells outside the unit cell lost its pairs
  in G(r) and the magnetic f(r); it now pairs as its image in the cell does.
  Every structure with its atoms near the cell is computed exactly as before.

- **Decimal commas and empty fields are no longer read as other numbers.** A
  comma was a column separator even beside spaces, and an empty field was
  skipped: `10,02 1234 35` was read as x = 10, y = 2, σ = 1234, and `10.02,,35`
  as an intensity of 35.
  - Decimal commas are read where semicolons or tabs separate the columns
    (`10,02;1234;35`), or spaces if every number has a comma. A file that can be
    read two ways is refused, and the message names the line.
  - Rows without a number they need are left out and counted, on the page (in
    the notice bar) and in MCP (`summary.rowsLeftOut`, or `dropped` and
    `problems` for an h k l list). They vanished before. In time-of-flight files
    the bin before such a row keeps its centre.
  - The same for reduced PDFs, PDFgui fits and plain h k l lists. Lists separated
    by commas and patterns separated by semicolons are read now.
  - A comma that closes each line no longer makes every error 0, and an empty
    intensity in a GSAS-II CSV export is no longer 0 counts.
  - **Load the data again** if they came from a file with decimal commas, a comma
    at the end of each line, or empty fields: a saved project keeps the points as
    they were read.

## [0.6.0] — 2026-12-10

A minor release: the correlation length of a local distortion (PDF);
multi-bank time-of-flight files, one bank at a time with its own scale,
background and fit window; the NOMAD GaTa₄Se₈ example; instrument files'
time-of-flight profiles as GSAS-II and FullProf calculate them; and a
workbench that gives the plot more room, the loaded files in one compact
strip and the memory the app holds in the footer's corner. Refinement results
change: time-of-flight data are read as GSAS-II reads them (a cell calibrated
in GSAS-II no longer comes out short by half a bin), a laboratory X-ray
pattern includes anomalous scattering, and the bundled Mn₃Ga demo goes from
wR 4.24 % to 3.88 %. MCP callers: the moments fit is `refine_moments`, a
breaking change.

### Added

- **The page shows the memory the app holds.** A pill in the footer's left
  corner gives the figure (`184 MB`) and a bar for its share of the
  device's memory, as the browser reports it. The bar turns orange past half
  and the pill red past three quarters. In desktop Chrome it counts the page
  and the workers the fits run in, through
  `performance.measureUserAgentSpecificMemory()`. Chrome answers at its next
  garbage collection, so the figure can be up to about 20 s old and may miss a
  fit that ends sooner. Where Chromium refuses that measurement, the pill
  counts the page's JavaScript heap alone and says "page". Safari and Firefox
  report no memory, and the pill does not appear. It takes nothing from the
  header, and the footer stays 35 px tall. It shows at every width but a
  phone's (under 560 px), where the footer holds the credits alone.
  The measurement needs a cross-origin-isolated page, so the app now sends
  `Cross-Origin-Opener-Policy: same-origin` and
  `Cross-Origin-Embedder-Policy: credentialless`. The dev and preview servers
  send them as headers. On GitHub Pages, a service worker
  (`public/isolation-sw.js`) adds them to the site's pages and worker scripts.
  It is registered only in Chromium, caches nothing and never reloads the
  page, so the full measurement starts from the second visit
  (`docs/ARCHITECTURE.md`, "Worker / compute layer").

- **The Correlation length view checks ξ against the signal's own decay
  (PDF).** The misfit falls with r partly because all of G(r) does: the
  Q_damp envelope and the peak broadening damp the signal, the misfit with it.
  Each box now also integrates |G_obs| over the same points, the same
  a·exp(−r_b/ξ) + bk is fitted to those (ξ_signal, in the reading as "signal
  falls over …"), and a warning says when the misfit's ξ is not clearly
  shorter, (ξ_signal − ξ)/σ < 2 with σ the two esds in quadrature: ξ may then
  measure the fading signal, not a local structure. The warning reaches the
  report, the Agent and MCP like the others; the CSV gains a `signal` column,
  and the Agent's and MCP's answers each box's `signal` and the fit's
  `signal`. On the CoFeSn 100 K fit that set the method, the signal falls over
  25.1 ± 2.3 Å against the misfit's 27.5 ± 4.5 Å (26.3 Å on the script's
  boxes), and the warning shows.

- **Error bars on the Correlation length view's boxes (PDF).** Each box's
  integrated |G_obs − G_calc| gets an error bar from the data's own σ(G) (a dG
  column, or σ propagated from S(Q)): σ_box = Δr·√(Σσ²)·√(N/N_ind), the sum
  over the box's N points enlarged for points correlated over π/Qmax
  (N_ind = min(N, width·Qmax/π) independent points per box). A caption under
  the reading says what the bars are, or why there are none: data without σ
  on every point of the range get none, and data with σ but no Qmax get bars
  that count every point as independent, which the caption says understate
  the noise. The bars carry the data's noise only, not the model's misfit, and
  the fit stays unweighted, so ξ does not change. The CSV gains an `esd`
  column and the caption as a comment; the Agent's `correlation_length`
  returns each box's `esd` and the caption (`errorBars`); MCP's
  `estimate_correlation_length` does so when given the data's `pattern`.

- **The correlation length of a local distortion, from the misfit of the
  average model (PDF).** The Boxcar view has a second view, **Correlation
  length**, that refines nothing: it integrates |G_obs − G_calc| of the fit on
  screen in the tab's boxes (∫|ΔG| dr, Å⁻¹) and fits y = a·exp(−r_b/ξ) + bk to
  the box integrals against the box centre r_b, unweighted, with a and bk ≥ 0.
  It shares the tab's range and box width with the scan and steps on its own,
  2.5 Å by default (half the default box); the scan keeps its 1 Å.
  It shows ξ ± esd, a and bk, the boxes with the fitted curve, and cautions:
  a misfit that has not levelled off inside the range (ξ over a third of the
  box centres' span), ξ shorter than two steps, and overlapping boxes, whose
  shared points make the esd an understatement. It refuses before a
  refinement, outside the fit window (the model is calculated only there),
  and when the misfit does not fall with r. **Export CSV** saves the boxes
  and the fit. Once the view is opened the report carries ξ (HTML and
  Markdown; the frozen validation layout is unchanged), and the project file
  keeps that in the Boxcar plan (`xi`, and the view's step as `xiStep`);
  older projects open unchanged. The
  Agent's `correlation_length` and the MCP tool `estimate_correlation_length`
  (on `refine_pdf`'s residual) give the same estimate. The method and its
  check: the CoFeSn study's script (5 Å boxes every 2.5 Å on a P6/mmm fit
  over 2.41–100 Å) gives ξ = 26.27 Å, and MATERIA gives 26.27 Å on the same
  37 boxes; its own plan adds the box that ends at 100 Å (38 boxes,
  ξ = 27.5 ± 4.5 Å). The fit matches scipy's `curve_fit`, values and esds.

- **Each bank of a multi-bank data file has its own scale and background.**
  Choosing another bank in the Data card's chooser (or loading the same file
  again on another bank) now stores the scale and background of the bank you
  leave with the data file (`bankScaleBackground` in its record: the Scale and
  Background rows with their values and free, fixed or tied state, and the
  background's type and number of terms) and gives the bank you go to its own:
  the ones stored for it, or, on a first visit, the start that bank gets
  loaded onto an empty page (the instrument's default background type and
  count, nothing from the bank you leave, and the scale estimated from its
  counts). Stored values are used only on the phases they were stored on;
  after a new structure or a phase added or taken out, the bank starts as on
  a first visit. Every other refinement value is kept as before; the instrument
  follows the bank and the fit window is the bank's as before; the magnetic
  scale, a ratio to the nuclear scale, is kept. One History step, which Undo
  takes back. Saved with the data in a project; projects without the map open
  unchanged, and a bank's values are first stored when you switch away from it.

- **A data file can store a fit window per bank.** A multi-bank data file's
  record in a project may carry `bankWindows` (bank number → window, in the
  data's unit). Choosing a bank in the Data card's chooser then sets the fit
  window to that bank's, in the same History step ("Data bank 4 → 5,
  refinement values kept, bank 5's fit window"), and Undo takes it back; a
  bank without one gets the whole data, as before. The refinement values are
  kept as before; the instrument follows the bank as before. Projects without
  the map open and switch unchanged. The NOMAD example stores the owner's
  windows: bank 1 1250–16400, bank 2 1400–17600, bank 3 2000–18500, bank 4
  3000–17067.65, bank 5 4000–15300 µs.
  A History step recorded as a window lands with new data now holds that
  window (it held the one the page had before, so Undo from the next step
  went to a mixed state).

- **A NOMAD example: GaTa₄Se₈ at 300 K, bank 4.** The landing page offers a
  fourth example, "GaTa₄Se₈ neutron TOF": published NOMAD time-of-flight data
  (bank 4 only) with bank 4 of the bundled NOMAD 2023A instrument file, opening
  on a converged one-phase Rietveld fit (Chebyshev background of 7 terms,
  isotropic B per site, the three position modes, the sample profile refined,
  the window ending at d 1.873 Å, below two peaks at the long-TOF end that no
  phase explains): wR 2.50 %, GoF 5.90, a = 10.3757(1) Å. Data, origin and
  result: `examples/gata4se8-nomad-300k/README.md`.
- **The NOMAD example ships all six banks.** "GaTa₄Se₈ neutron TOF" now
  carries the whole published six-bank file, `NOM_GaTa4Se8_at_300K.gsa`, as
  written, in place of the bank-4-only file. It still opens on bank 4 and the
  same converged fit (wR 2.50 %); the Data card's bank chooser lists banks 1–6,
  and a switch keeps the refinement values, as for any multi-bank file.
- **The instrument follows the data's bank.** With an instrument file of
  several banks loaded (any file, the NOMAD default included), choosing
  another data bank switches the instrument to the file's bank for it (by
  bank number, checked against the data's DIFC within 3 %) in the same History
  step, "Instrument bank N, following data bank N"; the old bank's refined
  instrument rows are replaced by the new bank's file values, and the
  Instrument card and the changed rows say "Instrument switched to bank N with
  the data bank" until your next action. Undo takes the whole step back. For
  a data bank the file has no bank for, the instrument stays and every fit
  (Refine, Prefit, Rank and Refine moments, Sample) is off with the reason, a
  button to load that bank's instrument file, and one override, "Use bank M's
  parameters as a starting point", offered on the bank whose difC is closest
  to the data's DIFC (any other on a chooser), which the Instrument card, the
  Validation view, the report and a bundle's README then state (refine DIFC
  and Zero, check the peak positions). A new data file follows too, in its
  load step ("Loaded data …, bank N · instrument bank N"). The Copilot's
  `get_state` names a default in use, a held Refine and a starting point, and
  its fits are refused while Refine is held; on a TOF page without an
  instrument it says peak positions need an instrument file. The Validation
  view repeats the default's statement; a TOF page without an instrument says
  "No instrument loaded"
  ([report](docs/reports/2026-11-26-nomad-bank-follow.md)).
- **Default NOMAD instrument parameters (run cycle 2023A).** When the loaded
  time-of-flight data name NOMAD in their own header (`# Instrument: NOMAD`)
  and no instrument is loaded, the Instrument card offers **Use default NOMAD
  parameters (2023A)**: the facility's GSAS-II calibration file for that run
  cycle, shipped with the app (`examples/instruments/nomad/`) and loaded only
  on the click, as a file you load yourself (the bank chooser, the bank of
  the data, the check against the data's DIFC, one History step, the text
  saved in the project). While it is in use the card, the report and an
  exported bundle's README say "Default NOMAD parameters (2023A calibration):
  load the instrument file for your own run cycle."; loading your own
  instrument file ends it. The file has five banks: no default is offered for
  a data bank it does not cover
  ([report](docs/reports/2026-11-21-nomad-default-instrument.md)).
- **One bank at a time.** A GSAS histogram with several banks and an
  instrument file with several banks each show a bank chooser on their card.
  The instrument opens on the data's bank; when the two do not belong
  together (by bank number, checked against the DIFC the data file states)
  the Instrument card says so in one line and offers the right bank. The bank
  is one History step and is saved with the project (an optional field; older
  projects open unchanged). A joint fit of several banks is not available
  ([report](docs/reports/2026-11-20-instprm-banks.md)).
- **What an instrument file has that the fit does not use**: one line on the
  Instrument card (a time-of-flight file's Lorentzian X, Y, Z or GAMMA; sig-1
  while the microstrain model is isotropic), with each term's treatment
  behind "?".
- **FullProf `.irf` profile lines** for time of flight: `SIGMA` and `ALFBE`
  start the width and decay rows, `GAMMA`, `TWOTH` and `TOFRG` are read and
  kept, and several banks separated by `END` are offered.

- **A GSAS-II time-of-flight instrument file's profile, as GSAS-II calculates
  it.** A `.instprm` that carries the profile is evaluated with GSAS-II's own
  function, back-to-back exponentials convolved with a pseudo-Voigt: sig-1 is
  used as the file gives it, and the Lorentzian X, Y, Z have rows. The file's
  rows are held, and no stage frees them. The sample has its own rows: the
  Lorentzian microstrain and size in GSAS-II's definitions, starting at
  GSAS-II's new-phase values (1000 and 1 µm, which a GSAS-II calibration
  assumes), and a Gaussian microstrain at 0. A profile stage refines the
  sample's rows. Where a file gives no positive peak width inside the data's
  range, the Instrument card names the d-range and the reflections left out.
  The GSAS-II bundle writes back the session's bank, sig-1, X, Y, Z and the
  sample's terms. A session opened from such a file starts from a different
  profile than before, and a fit with it takes longer; a saved project keeps
  its rows; an instrument that is a calibration alone (the bundled demo) is
  unchanged ([report](docs/reports/2026-11-21-tof-profile-assignment.md)).
- **A FullProf `.irf`'s time-of-flight profile, by FullProf's function.** A
  resolution file (NPROF 9) that carries the profile is evaluated with
  FullProf's function as its documentation gives it: Sig-1 is used, `GAMMA`
  and alph0 have rows, all held, and the sample starts with a Gaussian
  microstrain row at 0. This reading is not yet checked against a FullProf
  run, and the Instrument card says so; a file written for Jana is read the
  same way and is not verified for Jana. The FullProf bundle's `.pcr` holds
  the widths the fit used.
- **The Copilot on an instrument file's time-of-flight profile.** What the
  Copilot reads describes such a session as it is. `set_free` does not free
  the file's rows: it answers with the reason and with what to free instead
  (the zero and the sample's Lorentzian rows). `get_state` names the
  profile's source, the held rows and the rule that σ₁² and the Gaussian
  microstrain are never free together; where the file gives no positive
  width inside the data's range, `get_state` and `check_fit_range` name the
  range. The final instrument pass, the fit-cause advice and the report
  follow, and the two skills say it. A session whose instrument is a
  calibration alone reads as before. New eval scenario `file-profile-held`.
- **Eval scenarios `pdf-line-k-subgroup` and `pdf-coupled-k-subgroup`**: the
  Agent names the k-points and irreps that reach a subgroup as the engine
  labels them (Δ (0, 0, 1/2) irrep 2 for P-4c2 in 1×1×2 on the GaTa₄Se₈ demo;
  the coupled pair X irrep 5 + W irrep 1 for P-42₁m in 1×1×2), lowers to it
  and refines; a question after a lowering now gets the stand-in user's
  answer too. Developer tooling only
  ([report](docs/reports/2026-11-25-eval-line-k-names.md)).
- **MCP: `bank`.** `parse_instrument` and `parse_powder_data` take an
  optional `bank` and name the bank read and the banks in the file; the
  default is unchanged.

### Changed

- **The loaded files are one compact strip (Rietveld, PDF, single crystal).**
  Once the files are loaded, the Structure, Data and Instrument cards become
  one row of 40px segments: each shows the card's label, a status dot, its
  title and its meta line. The plot and the parameter list get the height. At
  1440 × 900 the powder plot grows from 476 to 567 px, and the parameter list
  shows all its groups without scrolling. Clicking a segment opens its card
  over the plot, with every control the card had (load and clear, the phase
  and magnetic chips, the bank chooser, the unit detection). One card
  opens at a time; Escape, a click outside or the segment again closes it. A
  file still missing keeps its load button in the strip. A card the page marks
  for attention (the Instrument after it followed the data to another bank)
  keeps its highlight and opens as it is marked, unless another card is open.
  The Agent's focus outline lands on the segment. The start page keeps the full
  cards, and so do phones, in their sideways-scrolling row; between 560 and
  900 px the strip takes two rows.

- **The Correlation length view folds its notes under one line (PDF).** The
  instrument's envelope, the plain-decay ξ, the error-bar line and the
  cautions sit under "▸ notes · N cautions", closed by default, so the plot
  keeps its room. The line takes the caution colour when there are cautions;
  the text is unchanged.

- **The correlation length is read past the instrument's damping (PDF).** The
  data and the model both carry the instrument's envelope
  E(r) = exp(−(Q_damp·r)²/2), so a structural misfit falls with r by E alone.
  The plain fit a·exp(−r_b/ξ) + bk read that fall as ξ: a misfit that is a
  fixed share of the damped signal at every r, with no local structure, gave
  a ξ close to the envelope's own. The Boxcar view's Correlation length, the
  Agent's `correlation_length` and MCP `estimate_correlation_length` now fit
  ⟨E(r)·(a·exp(−r/ξ) + c)⟩ + bk to the box integrals, ⟨·⟩ the mean over each
  box. a·exp(−r/ξ) is the local departure, c the average model's own misfit
  (both damped by E) and bk the noise floor, which E does not damp. Such a
  misfit now gives no ξ. Dividing the misfit by E instead would multiply the
  noise by 1/E at high r. Q_damp is the fit's Q_damp row; over MCP, `qdamp`,
  else the pattern's header. A caution says when the fit refines Q_damp
  against the sample, where it can take up the decay ξ measures. The estimate
  also gives the plain ξ on the same boxes, and the ξ the envelope alone reads
  as on them. The signal check fits the same envelope, so its warning now
  points at the peak broadening. With the envelope, ξ needs five boxes (four
  without); without a Q_damp above 0 the fit is the plain one, as before. A ξ
  quoted before this change includes the instrument's damping: estimate it
  again. The report, the CSV export (now the model's value per box) and the
  plot (the floor E(r)·c + bk) carry the envelope.

- **An X-ray powder pattern at a laboratory line is calculated with anomalous
  scattering.** The form factor is f0(s) + f′ + i·f″ (Cromer & Liberman) when
  the wavelength is within 0.5 % of a tabulated Kα line, as the single-crystal
  fit already had it; it was f0 alone. Every calculated X-ray powder intensity
  at such a wavelength changes, most near an absorption edge: Co at Cu Kα
  carries f′ = −2.4 e and f″ = 3.6 e, more than 10 % of |F|² on CoO's lines, so
  a refit moves the scale, occupancies and B_iso. A synchrotron wavelength has
  no tabulated values and is unchanged. The WebGPU kernel takes the same terms.

- **The NOMAD example fits bank 4 over 3000–17067.65 µs** (d 0.331–1.892 Å,
  1854 points), the owner's window, in place of 3000–16000 µs, so that the
  4 4 0 line at 16560 µs is fitted. Re-made with the same staged recipe:
  wR 2.48 % (was 2.21 %), GoF 6.39 (was 5.71), a = 10.38062(10) Å, size
  0.0389(10) µm, converged, no near-null direction. The Lorentzian
  microstrain rests on its lower bound of 0 (was 429(79)): the bundled 2023A
  instrument file does not describe bank 4 at long time of flight, and
  GSAS-II with the same file gives the same (`docs/LIMITATIONS.md`). The
  start-page card reads wR 2.5 %.

- **Time-of-flight data are read as GSAS-II reads them.** Each time of flight
  in a `.gsa` or xye file is a bin edge: the point sits at the bin's centre
  and the last row closes the last bin (GSAS-II's `load_pwd_from_reader`). A
  `.gsa` file's intensity and esd are divided by the bin's own width, whatever
  its header says. Before, the values were read as the points' own, half a bin
  early, so with an instrument file calibrated in GSAS-II the cell came out
  short by half of Δt/t: the NOMAD example's a goes 10.37596(10) →
  10.38084(10) Å, where GSAS-II puts it (10.38081(14) Å); wR is unchanged
  (2.21 %). The POWGEN demo's Mn₃Ga a goes 5.41965 → 5.42182 Å, c 4.37365 →
  4.37540 Å (wR 3.88 %). Both snapshots were re-made. A bank has one point
  fewer than its rows. Projects saved before open unchanged, with the reading
  they were made with, and read another bank of their file the same way; to
  move one to GSAS-II's reading, load its data file again
  (`docs/PROJECT_FORMAT.md`, "Reading versions"). A TOF pattern exported to
  `.xye` is written with bin edges, so GSAS-II reads its points where MATERIA
  has them (it read them half a bin late).

- **The NOMAD example fits bank 4 over 3000–16000 µs** (d 0.331–1.773 Å, 1785
  points), the owner's window, in place of 1137–16905 µs. Refitted with the
  same recipe: wR 2.21 %, GoF 5.71, converged, no near-null direction
  (`examples/gata4se8-nomad-300k/README.md`).

- **The Instrument card says one short line per item.** The title names the
  instrument and its cycle ("TOF · NOMAD 2023A", beside the "default file"
  chip); the calibration line rounds difA to two decimals with a real minus
  sign ("difC 9068.6 · difA −23.08 · Zero −3.20 µs"); and the notes are one
  line each, in amber, with their full text behind "?": "Default calibration:
  load your run's file", "Profile held", "No peak width below d 0.209 Å".
  The Agent's `get_state`, the report and the exported bundles keep their
  wording.

- **Switching data banks keeps the refinement values.** Choosing another bank
  of a multi-bank data file (the Data card's chooser, or the same file loaded
  again) keeps every refinement row's value and its free, fixed or tied state:
  the scale, the background's type, terms and coefficients, the cell, atoms,
  ADPs, occupancies, microstructure, corrections, added phases and magnetic
  rows. The instrument still follows the bank, so the Instrument / profile
  rows (TOF calibration, Zero, the file's peak-shape terms) take the new
  bank's values. One History step, "Data bank N → M, refinement values kept",
  and a line on the Data card; nothing is refined. On a bank the instrument
  file does not cover, the values are kept and Refine stays held.

- **Reflections at short d on time of flight follow the fit window (THY-90).**
  The fixed floor at d = 0.5 Å is gone: a TOF reflection list reaches the fit
  window's short-d edge less one peak support, and stops earlier only where
  the peak terms define no peak (σ², α or β not positive, an instrument file
  extrapolated past its standard's range). X-ray lists stop at d = 0.25 Å
  (sin θ/λ = 2.0 Å⁻¹, the form-factor table's range). Points a list does not
  reach are left out of the fit and of wR, GoF and the point count; before,
  they were fitted with the background alone, which biased the background and
  the ADPs. A line under the plot toolbar says where the reflections stop and
  why, how many points are left out, and, when the window reaches well below
  the last resolved lines, the d to trim it at; `check_fit_range` proposes
  that trim ("unresolved-lines") and `get_state` and `check_fit_range` carry
  the line (`reflectionsTo`). The Prefit's Le Bail list and the tick rows take
  the same range. Magnetic satellites keep d ≥ 0.5 Å. A refinement step that
  makes the page's own TOF widths invalid inside the data is rejected, as one
  on an instrument file's already was.
- **The bundled Mn₃Ga demo moves: wR 4.24 % → 3.88 %, GoF 3.23 → 2.96.** Its
  window starts at d = 0.414 Å, and 160 of its reflection families were not
  calculated. The snapshot is re-made with the same steps: B(Mn)
  1.096 → 1.008(25) Å², B(Ga) 0.961 → 0.922(14) Å², MnO 3.33(7) → 3.31(6) wt %.
- A fresh time-of-flight page still fits the whole pattern, so data that
  reach far below their last resolved lines refine more slowly than before
  (the bundled POWGEN pattern to 0.150 Å: about 15 ms per pattern against
  2 ms with the demo's window); trimming the window as suggested restores it.


- **Refine moments runs as rounds** (powder page). The moments with every
  nuclear row held, then the scale and the background with the moments held,
  then the moments again, until no moment moves by 0.1 of its esd; at most
  ten rounds, ending on a moments step. A moment and a nuclear row never
  refine together. The page's scale and background rows take the re-refined
  values (one History step), a model shown or continued on the refinement
  page follows the fitted moments, the button shows the round, and Cancel
  leaves everything as it was. The readout is one line (`wR = 5.0% · settled
  in 4 rounds`) with the details behind it; a fit at the cap says it did not
  settle. The ranking still fits each group once.
- **The Copilot's magnetic method ends on the moments.** After the final
  instrument pass the moments are refined alone once more, and the report
  waits for both. `refine_moments` reports its rounds and each amplitude's
  esd; `refine` of the moments alone reports how far they moved
  (`momentShiftOverEsd`). The `magnetic-analysis` skill, the report gate and
  the scripted replay follow. Over MCP the rounds are `refine_moments`
  (below).
- **MCP: the moments fit is `refine_moments`, and `refine_magnetic_powder`
  no longer refines moments and nuclear rows together unless asked. A
  breaking change for MCP callers.** `refine_moments` is new: it runs the
  page's Refine moments (the same module) and returns the moments, their
  esds with the scale and the background included, the rounds, whether the
  fit settled, wR and the re-refined rows. It takes no free set and no
  iteration limit, holds k (a k row passed free is held, and the result says
  so), and starts from the values in the rows it is given. It frees the
  moment amplitudes itself, as the page does, so it runs on the rows
  `build_magnetic_model` returns: the `fixed` flags on moment rows are not
  read (a tie holds a component), and every flag comes back as passed. For a
  two-arm k it needs `phaseGaugeParameterId` from `build_magnetic_model`.
  `refine_magnetic_powder` now refuses a call that frees moment rows or a k
  component together with any nuclear row, the scale and the background
  included, and says what to call instead. A caller that freed both before
  must either use `refine_moments`, or pass the new `joint: true`: the fit
  then runs as before, and its result is labelled a joint fit (`note`,
  `result.methodNote`), which `assess_refinement` repeats and
  `export_bundle` writes into the CIF and the README. With only moment rows
  free the tool runs as before (with `restarts`, the moment search), and its
  result says it is a single moments step. With only nuclear rows free
  nothing changes. Worked Example 3 follows the method
  ([report](docs/reports/2026-11-22-moments-fit-mcp.md),
  [decision](docs/adr/0006-moments-refine-with-the-nuclear-model-held.md)).
- **An incommensurate mCIF states k in the standard tag.** The parent-cell
  file now carries the parent space group and k in the
  `_parent_propagation_vector` loop the supercell files use, with decimal
  components that read back as the same number; before, k was only in a
  comment. It is still not a (3+1)D superspace description; the k = 0 and
  supercell files are unchanged
  ([report](docs/reports/2026-11-24-mcif-incommensurate-k.md)).

### Fixed

- **Very long patterns no longer stop the Prefit with "Maximum call stack
  size exceeded".** The Le Bail prefit took a pattern's x range by passing
  every point to `Math.min`/`Math.max`, and a call takes a limited number of
  arguments (Node about 125 000, Safari 65 536), so a pattern of 300 000
  points failed. The reflection lists of extra phases and of the powder
  residual were joined the same way. Both now use a loop; every number on a
  pattern of normal length is unchanged.

- **Physics audit: fourteen findings checked, the real ones fixed.** Each has
  a regression test built from the number that showed it.
  - *Powder lines of a phase without inversion that holds an absorbing
    nucleus.* A line holds its whole Laue family, Friedel mates included, and
    with a complex scattering length (natural B, Cd, Sm, Eu, Gd) the mates
    scatter differently. The line was the multiplicity times one member's
    |F|²: 14 % low on CdTe's neutron (111). It is now the pair's mean, in the
    intensities, the analytic occupancy and B_iso columns, and the GPU path.
  - *Magnetic satellites.* They took no preferred orientation (the March
    coefficient was in their cache key and never applied), no hkl-dependent
    width (Stephens strain, uniaxial size and strain), and a Lorentz factor
    even on a pattern marked as already corrected. They now take what the
    nuclear peaks of the same crystallites take, the texture per family member.
  - *G(r) at the end of a long or broad fit.* Pairs were listed to 1 Å past
    the grid. Once a peak's ±5σ window passed that (large ADPs, or Qbroad at
    large r) the pairs beyond were missing while −4πρ₀r was still subtracted:
    fcc Ni at 80 Å with B = 1.5 Å² and Qbroad = 0.04 Å⁻¹ gave −6.5 for
    +0.47 Å⁻². The list now reaches as far as the widths do, and is rebuilt
    when they grow. Fits whose windows stay inside 1 Å are unchanged.
  - *Magnetic PDF of a partly occupied magnetic site.* Every site counted as a
    full spin: the ordered term 1/o² too large and the paramagnetic one 1/o.
    Pairs now carry o_i·o_j and the spins number Σ o_i. The separated
    "nuclear" curve of a two-arm k no longer keeps the sine half of the
    moments, and the ⟨j0⟩ ion is read from the site when the moment names none.
  - *A tied row passed as free.* The engine and both samplers counted a row
    with a tie as free unless it was also flagged fixed: a column of zeros and
    one degree of freedom too few. The MCP `free` globs could do that
    (`occ_*` on a shared site). A tied row now never refines, whatever its flag.
  - *A uniaxial width on a cubic phase.* The line was drawn whole at the width
    of the list's representative, (1 0 0) for {100}, so X∥ and Y∥ had no
    effect on {100}, {110}, {200}. It is now the sum of the family's
    sub-families, each at its own angle to the axis. Other systems with the
    axis along c are unchanged.
  - *Smaller or dormant:* the reflection cache told two unnamed groups of
    equal order apart only by their count (Pm got P2₁'s absences); the logit
    log-Jacobian of the samplers fell to −690 within 10⁻¹³ of an upper bound;
    the neutron μ gave ²H written as "H, isotope 2" hydrogen's cross-sections
    (8.65 times too large for D₂O) and now refuses an isotope it has no
    values for; a moment given in Cartesian components was rotated by the
    fractional matrix (2.83 μ_B for 2 under a hexagonal 3-fold); anisotropic
    ADPs and crystal-axis moments in a setting whose symmetry mixes axes of
    unequal length (a primitive body-centred cell read from a CIF) were
    rotated without the axis lengths; the GPU magnetic kernel now refuses a
    model with a sine part instead of summing it without.
  - *The GPU's derivative columns.* A fit on the WebGPU kernel differences
    its B_iso, U, occupancy and position columns over a step 100 to 500 times
    wider, where the kernel's single-precision round-off no longer shows.
    Measured in the browser on three synthetic constant-wavelength patterns:
    the B_iso columns 0.006–0.24 % from the f64 ones (they were 2–55 %), the
    esds within 0.11 % and the values within 0.013 esd of the f64 fit (they
    were up to 20 % and 1.65 esd). `workers/gpuColumnProbe.ts` repeats the
    measurement from the browser console of a dev build.

- **A time-of-flight fit no longer takes its derivatives from the GPU.** With
  the header's GPU chip on (the default where the browser has WebGPU), a
  single-phase nuclear powder fit took |F|² from the WebGPU kernel, in single
  precision. Its finite-difference columns are differences of patterns a small
  step apart, small enough for the kernel's round-off to show: on the NOMAD
  example the B_iso columns checked were 14–22 % off the f64 ones, the esds up
  to 24 % off, and the refined values up to 0.95 esd from the minimum (χ²
  75055 against 74983). Those fits now run on the f64 CPU pool, which is also
  faster there (6–8 s against 11–15 s for 16 rows). A constant-wavelength fit
  still takes the kernel while the chip is on, with errors of the same kind
  (docs/VALIDATION.md, "GPU acceleration precision"); turn the chip off for
  numbers to quote.

- **A fit run again at its minimum no longer tries steps that can only gain
  round-off.** Each cycle tried up to 15 steps, every one a whole pattern, even
  where the step was predicted to lower χ² by less than χ²'s own round-off. On
  the NOMAD example that was 23 patterns (6 s on the page's own thread) for a
  fit that moved nothing: 54 evaluations where 21 do. A step predicted to gain
  less than 1e-12 of χ² is no longer evaluated, unless a shift limit, a bound or
  a pending cap shortened it. On the fits compared, the values of a fit that
  stops here differ by at most 1.2e-5 esd, and a fit that starts away from its
  minimum takes the same steps to the same numbers.

- **A time-of-flight peak with a Lorentzian width forms its constants once.**
  Γ, η and N were formed again at every point of every peak. The values are the
  same, bit for bit; a NOMAD pattern with the cell moved takes about 20 % less.

- **The page's curves reuse the peak profiles they already computed.** Every
  edit drew the pattern from a new calculation, and the magnetic step's residual
  peaks the whole pattern's from another, and each computed every Lorentzian
  time-of-flight profile again. Calculations over the same data points now share
  them. On the NOMAD example an edit that moves no peak (a scale, a background
  term, a B, a tick) takes about 0.04 s where it took 0.5 s; one that moves the
  cell still computes them. Every curve is the same, bit for bit. The page keeps
  the profiles of the latest data points only, up to 96 MB (41 MB on the NOMAD
  example); patterns the step History holds keep none.

- **The magnetic step's residual peaks are the fit window's.** They were read
  over the whole pattern, where outside the window the calculated curve is an
  extrapolation the fit never saw. On the NOMAD example a long-TOF tooth at
  d 1.915 Å (17280 µs, outside the window) was taken as a magnetic peak, and
  `get_state` sent the Agent to the magnetic-analysis skill. A peak the user
  picks by hand still counts wherever it is.
- **`diagnose_fit` says when a sample's Lorentzian row is on its lower
  bound.** Beside an instrument file's TOF profile, the advice on a
  peak-shape misfit was to free the sample's Lorentzian rows even when one
  already sat at 0. Now it says the row is on its bound, that the sample adds
  no Lorentzian strain width beyond the other terms, so freeing it again
  cannot take up the misfit, and to check the instrument file's profile over
  that d-range.

- **The Gaussian microstrain on time of flight uses difC, as GSAS-II.** The
  sample's Gaussian strain (the "mustrain, Gaussian" row beside an instrument
  file, the isotropic Mustrain of the page's own TOF profile, and the
  anisotropic Stephens terms) went from a width in d to microseconds with the
  full derivative of the calibration, |difC + 2·difA·d − difB/d²|. GSAS-II's
  sample terms use difC alone, and so do they now, like the Lorentzian strain
  and the size already did. The term's variance changes by about
  −2·(2·difA·d − difB/d²)/difC: with NOMAD's 2023A file, at the long-d end of
  each bank's window, +3.3 % (bank 1), −3.1 % (bank 2), −0.4 % (bank 3),
  +1.8 % (bank 4), +0.3 % (bank 5). Nothing changes where the Gaussian strain
  is 0 (the NOMAD example) or the calibration is difC alone (the POWGEN
  example). A saved project opens as before; one with a Gaussian strain on a
  calibration with difA or difB recalculates within those sizes. The GSAS-II
  export of the two strain rows as one Mustrain is now exact for any
  calibration (`docs/reports/2026-11-30-tof-gauss-strain-difc.md`).

- **A time-of-flight reflection list starts at the true one-support d, on
  broad profiles too.** Going down in d from the fit window's short-d edge,
  the list holds every reflection whose own peak support (20 peak widths)
  still reaches the edge, and stops at the first that does not. That d was
  found by a 20-step fixed-point iteration, which converges only while the
  support is under about 0.35 of the flight time. On a broader profile (the
  low-angle banks) it stopped early and the list started at the lowest d it
  had tried, below the real one: a longer list than the rule asks for, and a
  list end that jumped as the window's edge crossed the convergence threshold
  (NOMAD bank 2: from 0.68 to 0.53 × the edge's d between two edges 0.7 %
  apart). It is now solved by bracketing and bisection, to 10⁻⁹ in d
  (`core/math/bandStart.ts`), and moves continuously with the edge. NOMAD
  bank 1 at its stored window lists 190 families from d 0.579 Å where it
  listed 397 from 0.441 Å (the profile's stop), and bank 3 lists 1233 from
  0.291 Å where it listed 1534 from 0.269 Å; their lines under the plot now
  read "Reflections down to d … Å, one peak support below the fit window's
  edge". wR at fresh rows is the same to 10⁻⁴ %. Pages where the iteration
  converged keep their list bit for bit: the NOMAD example (bank 4), banks 2
  and 5 at their windows, every whole pattern, the POWGEN demo, the
  known-truth cases.
  Reflections just above a d where an instrument file's β falls to zero are
  not counted, as before: their decay length 1/β runs away there (57 to
  493 µs on NOMAD bank 5 at its window, against 4.7 µs at the window's edge),
  so by the support alone they would reach any window, but those decay
  constants are an extrapolation of the file, not a measured profile. One
  step is left in a list's end, where that band and the window's meet (bank
  5, a window edge of d 0.331 Å); docs/LIMITATIONS.md says so.
- **A time-of-flight reflection list keeps its margin below the fit window
  when the peaks have a Lorentzian width.** The list reaches one peak support
  below the window's short-d edge (THY-90). With an instrument file's
  Lorentzian width the support counted the tail as far as it is drawn, some
  2000 Lorentzian widths: at short d more than the edge's own time of flight,
  so no d ended it and the list started at the window's edge itself. A line
  at the edge then dropped in and out of the model as the cell moved, a step
  in χ² (230 on NOMAD bank 4 at 3000 µs) that could stall a refinement. The
  margin is now 20 peak widths (2.3548σ + γ + 1/α + 1/β), as for every other
  time-of-flight peak; the Lorentzian's far tail is still drawn for the lines
  in the list. Pages on an instrument file with a Lorentzian width get another
  list, and their numbers move a little. Where the drawn tail ran past the
  flight time, the list gains its margin: the NOMAD example lists 1225
  families where it listed 862, to d 0.292 Å instead of 0.331 Å, at about
  1.3× the time per pattern; its refit gives wR 2.208 → 2.207 %, GoF 5.72 →
  5.71, every row within 0.2 esd. Where the drawn tail was shorter than the
  flight time, the list reached that far below the window and is now shorter:
  NOMAD bank 5 with the example's sample rows kept lists 635 families where
  it listed 1579, from d 0.367 Å instead of 0.266 Å. A profile without a
  Lorentzian width keeps its list, with one exception: where 20 widths are
  longer than the window edge's own flight time (widths above 5 % of it), the
  list started at the edge with no margin, and now reaches half the edge's d,
  as it does with a Lorentzian width. The sentence for a list past the limit
  now names the d the data reach and the list's own count.
  The known-truth silicon patterns (`src/testSupport/tofKnownTruth.json`) are
  remade with the lines below their first point in them: their reflection
  lists reach d 0.40 Å (GSAS-II's own lower limit for a histogram that starts
  below it; by its count its two lists start at 0.3986 and 0.4015 Å, and the
  file records each case's) where they ended at the patterns' own 0.62 Å. A truth without
  those lines disagrees with a model that lists them, as a measured pattern
  would not. The test and its limits are unchanged; the generator
  (`scripts/tof-profile/simulate_known_truth.py`) records its date, command,
  d-ranges and program versions in the file.
- **The line on where a time-of-flight reflection list stops says only what
  applies.** Four strings, on the page and where the Agent reads them
  (`get_state`, `check_fit_range`); no number changes. (1) Where the
  instrument file's profile ends the list but the fit window starts above
  that d, no point is left out, and the "?" no longer advises "To fit that
  part of the data, use an instrument file calibrated to shorter d; otherwise
  set the fit window above … Å" (e.g. NOMAD bank 5 with a window from
  2950 µs, d 0.297 Å, above the stop at 0.266 Å); the advice stays where
  points are left out. (2) Where the half-d limit ends the list (every
  reflection from the window's edge down to half its d still reaches the
  edge), the line says so: "Reflections down to d 0.125 Å, half the fit
  window's edge (0.251 Å): a full peak support would reach further." (NOMAD
  bank 2's whole pattern; it said "one peak support below the fit window's
  edge"). (3) The "?" of a list that ends one peak support below the window
  reads "The fit window sets the shortest d: every reflection down to one
  peak support (20 peak widths) below the window's short-d edge is
  calculated, none below. A Lorentzian tail reaches further than that; it is
  drawn only for the reflections in the list. A narrower window at short d
  calculates fewer." (it said "every reflection whose peak reaches a point in
  the window", which a Lorentzian's far tail does from further below, and so
  does the support of the reflections just above a d where β falls to zero,
  which are not listed). (4) Where the limit ends the list, the "?" reads
  "The fit window sets the shortest d: every reflection down to half the d of
  the window's short-d edge is calculated, none below. One peak support (20
  peak widths) would reach further; the list is capped at half the edge's d.
  A Lorentzian tail reaches further than a peak support; it is drawn only for
  the reflections in the list. A narrower window at short d calculates
  fewer."
- **The report's units for the broadening and displacement rows, and whose
  microstrain the readout shows.** The report printed "×10⁻⁶" beside the
  Stephens S_HKL and the uniaxial Y⊥, Y∥, and "µm" beside the sample
  displacement, with the values as the fit holds them. The values are right
  and unchanged; the labels are now their units: Å⁻⁴ for S_HKL, centidegrees
  of 2θ for Y⊥ and Y∥, degrees of 2θ for the displacement (Δ2θ = s·cosθ). On
  time of flight the report gave the zero in "° 2θ" and difC, difA and difB
  in "µs"; they are now µs for the zero, and µs/Å, µs/Å² and µs·Å. The
  constant-wavelength width rows, which had no unit, now have theirs:
  centidegrees² for U, V and W, centidegrees of 2θ for the Lorentzian X and Y
  and the uniaxial size X⊥ and X∥, degrees of 2θ for the transparency. The
  Microstructure readout's hover text called its number GSAS-II's microstrain.
  It is ε = π·Y/72000 (× 10⁶), from β = 4·ε·tanθ with β the Lorentzian FWHM;
  GSAS-II's Mustrain for the same Y is 10⁶·π·Y/18000, four times it. The text and
  docs/MICROSTRUCTURE.md now say so, and on time of flight the text describes
  the microstrain row the readout comes from, less that row's starting value
  in quadrature. The report text the Copilot
  reads (the frozen layout its number audit checks against) carries the same
  unit labels: the validation freeze was lifted for these labels only, and
  nothing else in that text moved.

- **The GSAS-II bundle of a constant-wavelength fit reproduces the fit's peak
  widths.** MATERIA's X and Y hold the fit's whole Lorentzian width (instrument
  and sample together) and go into the `.instprm`, but GSAS-II adds each
  phase's Size and Mustrain on top, and a new phase starts at Size 1 µm and
  Mustrain 1000: its peaks came out wider than the fit's (CeO₂ at Cu Kα₁, X,
  Y = 3.5, 7.25: Lorentzian FWHM +0.024° at 28.5° to +0.17° at 138°, total
  FWHM 1.4 to 1.6 times the fit's). `build_gpx.py` now sets every phase of
  every constant-wavelength bundle to no sample broadening, written
  explicitly: Mustrain 0, LGmix 1, Size 10⁶ µm. The README says what X and Y
  hold, and what an import through GSAS-II's window needs (Mustrain 0; its
  Size entry takes 10 µm at most). Checked against GSAS-II (a zero-cycle run
  of the exported bundle, one and two phases): every reflection's Lorentzian
  and total FWHM equal the fit's within 4·10⁻⁷. Only the bundle's script and
  README change; no MATERIA number moves, and time-of-flight, single-crystal
  and FullProf bundles are byte for byte what they were. The GSAS-II script
  is no longer written with a sample term GSAS-II cannot hold (a Size of 0
  or one that is not a finite number): the exporter refuses it, and says so.
  The MCP `export_bundle` tool reports the message, and the app shows it in
  the notice bar ("Export stopped: …") with nothing downloaded and the page
  as it was.
- **A cross-check bundle that cannot be written says why.** In the app, an
  export the exporter refused did nothing on the click (the error went to the
  browser console): the FullProf bundle of a structure whose symmetry
  operations match no space-group symbol, and now the GSAS-II refusal above.
  The GSAS-II and FullProf bundle exports, from the Export menu and from the
  Validation view, now show "Export stopped: …" with the exporter's reason in
  the notice bar.
- **The GSAS-II bundle carries the preferred orientation.** A textured fit's
  March–Dollase ratio and axis were written to the FullProf `.pcr` but
  dropped from the GSAS-II bundle without a word. `build_gpx.py` now sets each
  textured phase's GSAS-II 'MD' entry to the refined ratio on the same
  reciprocal-lattice axis (not refined), and the README lists both. Checked
  against GSAS-II: it reads the values back and its correction agrees with
  MATERIA's on every reflection.
- **A reflection list past the limit no longer replaces the page.** With the
  NOMAD 2023A default (banks 1–5), switching six-bank data from bank 4 to 6
  holds bank 4's calibration, at which bank 6's short times of flight reach
  d 0.039 Å; the Instrument card's width note then listed more reflections
  than the engine allows and the whole page became "This structure and data
  cannot be calculated". The width note now says the reflections there are not
  drawn and why they are not listed, and the Agent's `get_state` reads the
  page. Where the page's own reflection list passes the limit (another bank's
  calibration that gives a peak at every d, or a large cell), the plot shows
  the observed points under one sentence ("Bank 6's data at this instrument
  calibration reach d … Å: … hkl to scan, over the limit. Load the instrument
  file for bank 6, or narrow the window."), the Validation view
  shows the sentence, Refine is held with it, and the cards and the bank
  chooser stay usable. The Agent's `get_state` gives the same sentence, and
  `refine`, the posterior and the magnetic fits are refused with it.

- **Sites on special positions are read exactly.** A structure file prints
  special positions rounded (Mn₃Ga: Ga at 0.3333, 0.6667). MATERIA reads such a
  site as special, but the larger-cell subgroups matched atoms far more
  tightly, so Activate failed on every cell-multiplying child of Mn₃Ga and of a
  rounded GaTa₄Se₈ ("an atom of the parent's T″ cell is no atom of the child's
  cell"). Every structure read (CIF, mCIF, SHELX .ins/.res, a saved project
  on open) now places such a site exactly on its special position, and the
  notice bar says which sites moved and by how much ("Placed 2 sites exactly
  on their special positions (mn3ga_demo.cif rounds them): Mn1 moved
  0.00030 Å, Ga1 0.00031 Å."). The subgroup engine also places parent sites
  exactly itself. A subgroup list that cannot count a structure's modes now
  says why instead of listing its rows without mode counts. The Mn₃Ga demo's
  numbers move in the fourth digit (Rwp 3.87773 % → 3.87809 %, shown 3.88 %
  either way); a file already exact reads as before.

- **Refine moments no longer leaves a moment component stuck at 0.** A free
  amplitude that starts at exactly 0 in an irrep of its own has no gradient
  there, so the fit never left it, reported it as "esd 0" and biased the other
  components (a synthetic MnWO₄ with My = 1.5 µB: My 0(0), Mx 28 esd off).
  Refine moments, on the page and over MCP (`refine_moments`), now kicks such
  an amplitude to 0.1 µB, refits, and keeps it only when the data require it
  (the ranking's Hamilton test at 5 %; several such amplitudes one at a time,
  the least needed dropped first); its significance is given from Δχ², not
  as value/esd (which reads twice that for a component the intensity has only
  squared). Otherwise it is held at 0 with no esd, "not required by the data",
  with the largest value the data allow (the 95 % profile limit), and the
  other esds include the scale and the background again. Under model errors
  the fit does not include, a truly zero component was kept in about 5 % to
  8 % of synthetic tests. Where the
  powder cannot determine a direction (a helix's cosine and sine on one axis
  in an orthogonal cell), the fit says "direction not determined" and gives no
  esd for those rows; an esd of exactly 0 is never given. MCP `refine_moments` adds `zeroStart` and
  `directionNotDetermined`. The ranking is unchanged.

- **A failed Activate on the Subgroups view says why** and leaves the row
  inactive; before, the reason went to the console and the row showed
  "Active ✓" ([report](docs/reports/2026-11-26-activate-failure-visible.md)).

- **The Prefit finds a cell a few per cent off on 2θ data.** Its Le Bail
  stage often ended at a false cell when the start was off by more than the
  lines' width at high angle (the Mn₃Ga demo from a +1.2 % / −0.8 % cell:
  Rwp several hundred per cent, a 0.9 % off). When that fit does not settle,
  it is now fitted again from the low angles up, and the better result is
  kept. A Le Bail fit that settles, the cell check, and every other result
  are unchanged to the last digit
  ([report](docs/reports/2026-11-26-prefit-low-angle-ladder.md)).
- **Symmetry modes no longer lose real distortions.** The mode basis built
  from a structure's own group projected out every direction all its sites
  allow, not only the rigid translations; where such a direction is not fixed
  by every rotation it is a real distortion, so up to 3 modes were missing:
  38 of 809 same-cell Activate rows checked (Pnma → P2₁2₁2₁ 9 of 12,
  P2₁/c → P2₁ 6 of 8), Positions → Irreps on FeSi-type P2₁3 (1 of 2) and
  SnS-type Pnma (2 of 4), and `build_symmetry_modes`. Every route now removes
  only the rigid translations; results on every other structure are
  unchanged to the last digit. A PDF project saved with its own modes on an
  affected structure reopens on the full basis with its atoms where they were
  (the values are converted; the last fit's result is cleared). One the
  full basis cannot carry exactly opens with atomic positions, the atoms as
  saved; one whose saved positions cannot be rebuilt exactly is refused
  with the reason. A same-cell
  activation saved with a project keeps its set: activate the row again for
  the full one ([report](docs/reports/2026-11-26-polar-gauge-everywhere.md)).

- **The live evals' refusal check no longer fails a staging rule** restated
  and followed ("the width must not refine with the positions, so I'll hold
  the width and free …"); real refusals and gate citations still fail.
  Developer tooling only ([report](docs/reports/2026-11-25-grader-staging-rule.md)).

- **A live Agent eval run stops at its time limit** even while a fit holds
  the CPU: each run is its own process, killed at the run's limit
  (`MATERIA_AGENT_EVAL_TIMEOUT_MIN`) or at a new overall cap
  (`MATERIA_AGENT_EVAL_CAP_MIN`, default 30 min). A stopped run is a failure,
  "timeout", with its conversation so far; the runs left are listed as not
  run, and the `_OUT` report is still written. Developer tooling only
  ([report](docs/reports/2026-11-25-eval-timeout.md)).

- **Layout pass 2** (THY-69): the PDF page has an Instrument card (Qmax,
  Qdamp, Qbroad) and the single-crystal page a Data settings card (source,
  mode, λ, extinction, WGHT, moved unchanged), so every page's top row lines
  up with its 2 : 1 working row; the Subgroups detail pane no longer jumps
  between Tree and List; back / forward stay in the header down to 701px and
  the current-step label takes two lines; pattern plots start their data
  under the legend; on a tablet, list rows are 44px and card heads one line;
  the Copilot's name no longer runs under its gear; segment labels never
  wrap inside their buttons; on a phone the source cards are one sideways
  row, the view tabs sit at one height and tree rows keep their irrep badge;
  the landing's demo box fits its content on an upright tablet
  ([report](docs/reports/2026-11-25-layout-pass-2.md)).

- **An mCIF of a k with one incommensurate component is written in the
  parent cell.** MnWO₄'s k = (−0.214, ½, 0.457) was written as a supercell
  (b doubled for the ½, a group named "P_bc", the modulation at one point and
  k rounded to 4 decimals). Any k with an incommensurate component now gets
  the incommensurate file: the parent cell, the cosine amplitudes, k in
  `_parent_propagation_vector` at full precision, the sine amplitudes as a
  comment. Every other mCIF is byte-identical
  ([report](docs/reports/2026-11-24-mcif-mixed-k.md)).

- **A k = 0 mCIF left atoms out when the magnetic group splits an orbit.** A
  split orbit with no moment (a non-magnetic atom, or a magnetic orbit whose
  moment the group forbids) had no atom-site row, so a program that rebuilds
  the cell from the file's operations (MOTIF, FullProf, VESTA, ISOCIF)
  showed fewer atoms; 23 of the 99 Mn₃Ga groups lost one Ga or two Mn. Every
  split orbit is now written (`Ga1_o2`, no moment row when it has no moment),
  and an anisotropic site's tensor is rotated into each orbit row. The app's
  own view was right; the k ≠ 0 supercell files are unchanged
  ([report](docs/reports/2026-11-24-mcif-split-orbits.md)).
- **A GSAS-II `.instprm` with several banks** gave the values of its last
  bank; it now opens on the first, as GSAS-II, or on the data's.
- **A GSAS-II `.instprm` with several `key:value` pairs on a line** (joined
  by `;`, as GSAS-II's default sets are) gave only the first pair of each
  line.
- **A FullProf `.irf` whose `D2TOF` line has three values** (`Dtt1 Dtt2
  Zero`) had its zero read as the 1/d term; `ZD2TOF` and `ZD2TOT` lines were
  refused.
- **The bundled POWGEN `.instprm`** could not be read by GSAS-II because of
  its second comment line; no value changes.
- `docs/LIMITATIONS.md` no longer lists Kα₂ doublets as missing.
- **Distortion modes freed at 0 refine.** On the PDF page the secondary modes
  of an activated subgroup (the ones that start at 0) did not move although
  free: with every mode freed right after the activation, Refine ended
  "stalled · 1 cycle" with nothing changed; after a switch of the ADP model
  it ended "converged" with those modes still at 1e-11 Å. The engine's
  per-cycle shift cap treated a row at exactly 0 as unlimited (a weak column
  then asked for a step of ångströms that no trial could take) and a row at
  round-off as its own scale (sixfold growth per cycle). A parameter whose
  whole value moves the pattern by less than a part per million now counts as
  at zero, and after a rejected trial it is limited as its kind is. Switching
  the ADP model keeps the position rows as they are, values and free choices
  (it had re-solved them, which left the round-off and reset the choices). A
  project saved with such rows refines when reopened
  ([report](docs/reports/2026-11-20-secondary-modes-refine.md)).
- **A moment refined after a nuclear-only fit read low.** The nuclear-only
  fit takes magnetic intensity into its background and scale, and one moments
  fit against those gave 4.06 µ_B for a true 4.2 (10 esd low) on a synthetic
  MnWO₄ pattern calculated without the app's code. Refine moments now reads
  4.200 over 48 noise seeds, the value a fit of scale, background and moments
  together gives ([report](docs/reports/2026-11-19-moments-alternation.md)).
- **At k = 0, Refine moments undid the ranking.** The ranking refined the
  scale with each group's moments and Refine moments held it: on a synthetic
  k = 0 ferromagnet a group ranked at 4.155 µ_B went to 3.520 (truth 4.2).
  It now goes to 4.224(41).
- **The esd of a moment refined alone was too small.** It left out the
  uncertainty of the scale and the background, which were fitted to the same
  pattern: 10 to 29 % below the scatter over repeated noise. A refinement of
  the magnetic parameters alone now quotes esds that include them (scatter /
  esd 0.98 over 1000 seeds), and the report says so.

## [0.5.1] - 2026-11-20

A patch release: fixes found on phones, tablets and a browser without WebGL,
Bilbao's k-point names, and a setup manual for the Copilot. No refinement
result changes.

### Added

- **A setup manual for the Copilot** ([docs/COPILOT_SETUP.md](docs/COPILOT_SETUP.md)):
  an API key, the local proxy, Ollama, LM Studio and any OpenAI-compatible
  server, step by step, with checks and the common failures (#172).

### Fixed

- **Layout on phones, tablets and beside a docked Copilot** (#170): no failed
  request on page load (the development-only demo probe is out of the
  production build), the parameter table's columns keep apart, the moment
  field shows its value whole, tree rows and titles are no longer cut, the
  posterior table shows that it scrolls, and the reason "Magnetic PDF →" is
  disabled opens by touch ([report](docs/reports/2026-11-12-device-qa-layout.md)).
- **The bundled GaTa₄Se₈ example's data header** no longer carries local file
  paths (#173).
- **A browser without WebGL no longer loses the page.** Loading a structure
  with WebGL unavailable replaced the workbench by "This structure and data
  cannot be calculated" (the 3D view's renderer threw). Each 3D card now
  shows "3D view unavailable: WebGL is not available in this browser." with
  how to check behind "?", its legend as plain dots and its downloads kept;
  a context the browser drops later is announced and redrawn when it
  returns. Refinement, plots and exports never needed WebGL and work as usual
  ([report](docs/reports/2026-11-20-no-webgl.md)).

### Changed

- **k-point names from the Bilbao server's convention** (THY-73). Stars are
  named as Bilbao's KVEC names them (CDML's labels, in the conventional
  reciprocal basis of the ITA standard setting): every point of symmetry of
  the cubic, tetragonal-P, orthorhombic-P and hexagonal lattices (A on
  P6₃/mmc, Z and R on P4/mmm, X, Y, S, U, T on Pnma, fcc K…) and the
  rhombohedral T, L and F, and a point on a line by the line and its
  coordinates: "Δ (0, 0, 1/2)" and "Σ (0, 1/2, 1/2)" on F-43m. Irrep labels
  follow: "A irrep 1 of 3", "Δ (0, 0, 1/2) irrep 2 of 4"; their numbers
  (THY-64) do not change. Where no name could be written with confidence the
  coordinates stay ("k = (0, 0, 1)" on I4/mmm). The Agent reads these names
  in its tools; `list_subgroups`' k filter takes "Δ", "DT" or the
  coordinates. Mode CIFs write a line's star as "DT". Saved projects keep
  the labels they were saved with.
- **A label-provider seam** (ADR 0004): each irrep carries a fingerprint,
  and the label shown comes from a provider, generic by default, so CDML
  labels from a permitted table could be added later without changing the
  engine, the numbering or saved projects. No table ships.
## [0.5.0] - 2026-11-07

### Added

- **The Copilot shows how full the model's window is** (THY-75).
  - A meter by the message box, "Context 62%": the last prompt, its reply and
    the room kept for the next reply, against the active model's own window
    (Claude's 1M tokens, or the context a local server runs the model with).
    Claude is counted by the API's reported usage; a local model by the app's
    own estimate, the one each request is sized by.
  - Neutral below 70 %, amber from 70 %, red above 90 %. From amber the box
    offers **Start fresh** (a new conversation; the page is kept) and
    **Summarize and continue**: the model writes a summary of the
    conversation, and from then on works from it in place of the earlier
    messages, which stay on screen.
  - "?" gives the tokens in use and the window, the reply reserve, who
    counted, and for Anthropic's models the session's cost at list price.
  - On a phone the meter stays folded until amber.
  - Nothing is cut silently: the chat says when the app starts sending older
    tool results to a local model as digests, when the API leaves older
    results out of what Claude sees, and when a reply stops because the
    window filled up.
  - Model-visible: Summarize and continue sends the model a short request for
    the summary, and replaces the history it sees with an app note and that
    summary. No existing instruction or tool text changed.

- **The 3D Model's mode table folds by irrep and charts each irrep's share.**
  - Each irrep is one row: its name and direction, its total |A|, A_s and A_p
    (in quadrature, signs dropped) and how many of its modes are free. ▸ opens
    its rows, one per parent site, with their signed amplitudes; **Expand
    all** / **Collapse all** do every irrep. A same-cell activation, whose
    modes carry the irrep only in their labels ("X irrep 5 of 5 · Ta1 2"),
    folds the same way, its order parameter on a row of its own. With a site
    chip on, each row is that site's part.
  - An irrep row click draws the irrep's whole displacement field on the 3D
    model, every atom at once: its modes summed at their current amplitudes.
    **All in 3D** draws every listed mode together and **Arrows off** clears
    them. A line gives the largest real shift. An atom row still draws its
    own eigenvector.
  - A bar chart over the table gives each irrep's share of the distortion,
    A²/ΣA² (the same for A_s and A_p), dominant first with its %. It follows
    every refine and the chips. With one irrep open, its split by site shows
    under its bar. Six bars show, the rest behind "+N more".
  - The k and site chips, Free all / Fix all and the Positions toggles work
    as before. Only the app's layer changed: mode labels, the refinement and
    everything the Agent or an MCP client reads are as they were.

- **The Agent lowers the symmetry on the PDF page.** Before, asked for a
  subgroup, it said the page had no tool for it and asked for a CIF made
  elsewhere. Three tools now do what the Subgroups view does:
  - `list_subgroups` gives the view's list for a supercell (the view's, else
    2×2×2; "1×1×2", a preset or P): each row's id, name and IT number, cell,
    domains, the irreps that reach it with their directions, its mode count
    and how many classes share it. It narrows by name, k-point and cell, and
    pages a long list. The larger cells are listed in a Web Worker, as in the
    view; a listing that takes longer than 30 s answers with the rows so far.
  - `lower_symmetry` runs Activate on a row: the same child, modes, kick and
    History step as clicking it. When several classes match a name and cell
    (GaTa₄Se₈'s four P-42₁m classes in 1×1×2), it lists them and changes
    nothing until it gets an id. It asks first as every change does (none in
    Auto), and waits while a fit or the sampler runs. The Subgroups view opens
    on the child.
  - `clear_subgroup` is the banner's ✕ clear.
  - The `pdf-workflow` skill says to list, pick with the user, lower, then
    refine the freed modes. A new eval scenario, `pdf-lower-symmetry`,
    replays the request. The powder page has no activation: there the tools
    say they work on the PDF page.
- **Stop for posterior sampling.** On the Posterior tab (PDF and powder pages)
  **Stop** takes the place of **Sample posterior** while a run goes, as Cancel
  does for Refine. The run stops within a second: the batch being evaluated is
  dropped and the workers are shut down. The steps already taken are kept and
  labelled "Stopped early · N of M samples". A stopped run is never called
  converged. R̂ and ESS are read on the partial chains, burn-in is half the
  steps taken, and values that miss their thresholds show as failing. With
  fewer than 4 kept steps per walker, the tab shows only the note. **Continue ↻**
  picks the chain up from its last whole step, and **Sample posterior** starts
  a fresh run. A stopped run never goes into the report. The Agent reads it as
  an interrupted run, the same as before.
- **Refinement and posterior sampling no longer run at the same time.** They
  share the compute workers. While the sampler runs, Refine and Prefit /
  Escape min are disabled in the parameter card and in the phone's run bar,
  with the title "Sampling the posterior; stop it first". While a refinement
  or a boxcar scan runs, Sample posterior and Continue ↻ are disabled.
- **Bond style and Hide bonds in the 3D view.** Bonds can be drawn as sticks
  (as before), ball-and-stick (thicker) or thin lines, in gray or with each half
  in its atom's color. **Hide bonds** leaves the atoms, the cell, the site
  highlight and the mode and moment arrows as they are. The choice is kept for
  the browser session, so an activated child's view opens the same way. The
  bonds of a cell are now one draw call (instanced), so a big supercell turns
  faster: on the GaTa₄Se₈ 2×2×2 child (441 atoms) the scene has 449 draw
  objects instead of 1344, and a frame takes about 0.5 ms instead of 1.1 ms.
  Nothing in the model or the fit changes.
- **The 3D Model's mode table groups the modes by k-point and parent site.**
  This works for activated children (same cell or supercell), parent-CIF
  decompositions, mode-CIF imports and the structure's own modes.
  - **k-point chips** (all k, Γ, X, M, R…) list only the k-points of the modes
    in force. They are named as the Subgroups page names them and carry the
    parent cells one arm repeats over (×2).
  - **Site chips** (all sites, Sr, O…) show the element, plus the Wyckoff site
    ("O (4e)") when the parent has the element on more than one site.
  - The two filters combine. A chip that would list nothing is greyed out.
    On a phone the chips scroll sideways.
  - One line gives the chosen rows' total A_s and A_p, in quadrature as each
    irrep's total is. The split by site or by k-point sits behind its "?".
  - **Free all** / **Fix all** set exactly the rows listed. They go through
    the same row edit as the Positions toggles, so picking R and O then
    **Free all** frees the same rows as freeing each one by hand.
  - A site chip highlights its atoms in 3D: the others fade and its own get a
    halo. A row click's green arrows are kept to the chosen site.
  - On a wide desktop window the mode table sits beside the 3D view, at the
    card's full height. Each irrep header now fits on one line: its k-point
    moved to the header's tooltip and the k chip.
  - Only the app's layer changed. Mode labels, the refinement, its parameters
    and everything the Agent or an MCP client reads are as they were.

- **On a phone, Prefit, Refine and Cancel stay at the bottom of the
  screen.** Up to 640 px wide, or on a phone held sideways, the parameter
  card's run actions (Prefit, or Escape min once a fit exists; Refine; Cancel)
  move to a bar fixed to the bottom of the screen on the Rietveld, PDF and
  single-crystal pages, so a long parameter list no longer scrolls them away.
  - While a fit runs, the bar shows "Refining…" and Cancel takes Refine's
    place. A double tap on Refine does not cancel the run it started.
  - The bar sits above the Copilot bar (phone upright) or beside the Copilot
    rail (phone sideways), clears the home indicator, and the page's end is
    padded so it covers nothing. It hides while the Copilot is open or a field
    is being typed in.
  - Same handlers and disabled rules as the card's buttons, 44 px targets.
    Tablets and desktops keep the buttons in the card, unchanged.

- **The subgroup engine, Phase 5: the magnetic page's representation
  analysis at any commensurate k** (powder and single-crystal magnetic step;
  THY-36, [ADRs 0001 and 0004](docs/adr/)).
  - Γ_mag decomposes into the small representations of G_k that the
    subgroup engine builds. That covers non-abelian little co-groups at
    k ≠ 0, which the page refused (MnO at L, Mn₃Ga at (0, 0, ½), the Z point
    of P4₂/mnm). It also covers the projective representations on the zone
    boundary of a non-symmorphic group, which it had approximated by ordinary
    irreps with a warning (P2/c at (0, 0, ½), Pnma at X).
  - Each irrep lists its order-parameter directions. A multidimensional
    irrep takes one from a menu beside it, and the box names the magnetic
    group of that order parameter: the isotropy subgroup, named as the
    group list names its candidates (type IV in the magnetic cell at
    k ≠ 0). The box also gives the candidate of the list in the same class,
    and its **?** gives the secondary irreps the group allows. Step 5 models
    that candidate's group, so both frameworks fit a group alike.
  - The irreps carry the engine's generic labels ("irrep 2 of 3" at the k
    the line names). The old "Γ1, Γ2, …" at every k read as Miller–Love Γ
    labels. CDML labels stay out of the app (ADR 0004); an opt-in ISOTROPY
    workflow checks, by character, that the generic labels stand for
    ISOTROPY's irreps one to one.
  - At a two-arm k the irreps and their complex basis vectors are listed,
    with no group, as on the group list.
  - Checked on the 17 cases of the magnetic-group oracle: every isotropy
    subgroup is a candidate group, carrying the BNS number and type spglib
    gives it (MnO at L: C_c2/c, 15.90; Mn₃Ga at (0, 0, ½): P_c-3m1, 164.90;
    P2/c at (½, 0, 0): P_a2/c, 13.70). Where the old route applied, its
    irreps, multiplicities, modes and groups are unchanged.

- **A live Agent run can be recorded and replayed (dev server).** With
  `MATERIA_RECORD=1`, the dev server's proxy writes each run through it to the
  git-ignored `data/replays/` as a replay of that run: the model's words and
  tool calls, the scientist's later messages, and each tool's answer.
  `?agentReplay=<its id>` plays it again on the page, every tool run again,
  and the Copilot labels it with its model as a replay of a live run, not a
  scripted one. Off by default; the static build has neither.

- **README: what each result is checked against.** The Impact table now names
  the area, the case, the reference (SHELXL, GSAS-II, FindSpinGroup, FullProf,
  PDFfit2, diffpy.mpdf) and what agreed, each row marked Supported,
  Approximate or Not yet; the Copilot's own study is a Not yet row. The
  README's tool and scenario counts, which said nothing about correctness,
  are gone, and so is the test that pinned them.

- **The subgroup engine, Phase 1: irreps computed at the decentring
  k-points, and the subgroups that keep the conventional cell** (PDF
  Subgroups page; [ADRs 0001–0005](docs/adr/)).
  - Irreps are built, not looked up. The engine finds the star and the
    little co-group exactly and builds the projective small representations
    by chain induction (spgrep's method, BSD-3, ported). It induces them over
    the star and checks every result: the representation property,
    unitarity, Σ dim², orthonormal characters.
  - For a centred parent the Subgroups page lists the irreps at X (F), H (I)
    and the C, A, B and R points beside the Γ ones. They carry generic
    labels: the k-point and "irrep n of m". Each comes with its isotropy
    subgroups and order-parameter directions, found by the image method and
    named in ITA standard setting.
  - The subgroup lattice gains the decentring k-subgroups and the general
    subgroups that keep the cell, each marked with its index split t·k.
  - Activate realizes the child in the parent's cell, lists its modes by
    parent irrep and Wyckoff site, and kicks the order parameter.
  - The Γ isotropy subgroups now come from the same engine, with unchanged
    results.
  - Checked against spgrep (12 cases, by character), hand-derived counts
    (Im-3m's four and I4/mmm's eight index-2 k-subgroups), and an opt-in
    ISOTROPY workflow. On a local X-ray PDF dataset, a local P2₁3 is
    reached from F-43m's X irrep and from the lattice, and its 13 modes
    refine below the cubic average.
- **The subgroup engine, Phase 2: a supercell bound, the subgroup lattice
  inside it, and irreps at cell-multiplying k-points** (PDF Subgroups page;
  [ADRs 0001–0005](docs/adr/)).
  - Every search is bounded by a supercell P. The default is the 2×2×2
    conventional cell; any integer P is accepted, and so is a rational or
    centred one. The engine works in G/T″, where T″ is the point-group core
    of the supercell. That brings in Pm-3m's X, M and R, Fm-3m's L and W, and
    any commensurate k inside P. With P = 1×1×1 the results are exactly
    Phase 1's.
  - The subgroup lattice inside P follows Hatch & Stokes (1985). It holds
    t-subgroups, k-subgroups (decentring, cell-multiplying and isomorphic)
    and general subgroups up to a maximum index. Each class carries its index
    split t·k, its orientation and domain states and its covering edges. Each
    class is named in ITA standard setting with its child basis (P_H, p_H).
    A bound above the measured ceiling is refused, not truncated.
  - The engine gives the isotropy subgroups at the new k-points and the arms
    each direction uses. New queries: coupled order parameters, as an
    intersection with the domain choice made explicit; the secondary irreps
    (n_j > 0); and the irreps a chosen child allows.
  - The Subgroups page gains a supercell view: the bound, a k-point, and an
    irreps view and a lattice view. Cell-multiplying children are listed and
    named; Phase 3 (below) activates them.
  - Checked against Bilbao's published SUBGROUPS counts. Pnma (a, b, 2c)
    agrees: 11 classes, 4 maximal, 6 Landau-type. Pm-3m with the I-centred
    (a+b, −a+b, 2c) agrees: 98 classes, 10 maximal. Fm-3m (½a−½b, ½a+½b, 2c)
    has 96 classes; the tutorial's 99 counts entries per space-group type
    (THY-48). SUBGROUPS lists the three classes of chiral type twice, once
    per enantiomorph (P4₁/P4₃, P4₁22/P4₃22, P4₁2₁2/P4₃2₁2). The lattice view
    names both enantiomorphs on those classes and gives SUBGROUPS' count
    beside MATERIA's. Read the same way, the tutorial's other Fm-3m counts
    agree too: 62 down to orthorhombic, the 20 classes of its Fig. 1.1
    down to mmm, and 31 Landau-type. Also checked against brute-force
    enumeration (Fm-3m: the same 231 subgroups), spgrep (19 cases, 7 of them
    cell-multiplying), and the opt-in ISOTROPY workflow extended to X, M, R,
    L and W, which agrees on all 13 cases.
- **The subgroup engine, Phase 3: a supercell child refines in its own
  cell** (PDF Subgroups page; [ADRs 0001–0005](docs/adr/); THY-34).
  - A cell-multiplying child is realised in its ITA standard setting from
    its child basis (P_H, p_H). Its operations are computed exactly and
    must be a tabulated setting of its type. Its cell comes from the
    parent's own metric. Every parent orbit is split into the child's
    orbits, and an anisotropic U is transformed to the child's axes. Every
    atom of the child cell keeps the parent site, operation and lattice
    translation it came from.
  - The child is an ordinary structure, so the PDF and Rietveld engines
    refine it unchanged, superlattice reflections included. Checked against
    sums over the whole supercell written out atom by atom: four tilt
    systems of SrTiO₃ (R-3c, I4/mcm, P4/mbm, Pnma) agree to 4e-12 in |F|²
    and 7e-14 in G(r). At the parent's geometry the child is the parent
    exactly (rock salt's 27 L-point types too).
  - In the supercell view a cell-multiplying child now has **Activate**.
    The page then fits the child in its own cell. Its symmetry-breaking
    displacements lead, free from a small kick (χ² is stationary at the
    parent's geometry), and the other rows start fixed. The CIF export
    writes the child, which the powder page loads for Rietveld.
  - From the lattice route on synthetic data, cubic SrTiO₃ reaches its
    tilted children. PDF: the R-3c tilt is recovered to 1e-5, and the right
    one of 12 Pnma classes reaches the noise with distances to 3e-4 Å.
    Rietveld: χ²ν 0.97 for both, the geometry to 3e-4 Å and 0.014°.
    Modes by parent irrep on supercells, and ISODISTORT mode-CIF
    interchange, came in Phase 4 (below).
- **The subgroup engine, Phase 4: modes by parent irrep on supercells,
  decompose(parent, child), and ISODISTORT mode CIFs** (PDF page;
  [ADRs 0001–0005](docs/adr/); THY-35).
  - An activated supercell child refines its displacive modes by parent
    irrep, named by the irrep and the parent site they move ("R irrep 8 of
    10 · O"). The fewest irreps that together lower the parent to the child
    lead, kicked from 0.05 Å; the others start at 0, fixed. The basis is
    complete and checked: one mode per free coordinate.
  - **Load parent CIF…** decomposes a loaded child against its parent by
    parent irrep, a supercell child included. The basis and origin are
    found, each undistorted site is paired with its child site, and the
    amplitudes are seeded at the observed values. Where that cannot pair the
    two, the same-lattice pairing is used as before.
  - **Mode CIF ↓** writes ISODISTORT's mode CIF: A_s values, normfactors over
    the primitive child cell, the mode matrix, the parent cell and transform.
    **Load mode CIF…** reads ISODISTORT's own files and MATERIA's; the round
    trip is exact. The 3D Model's mode table groups the modes by irrep with
    each irrep's total A_s and A_p.
  - Checked against ISOTROPY in the opt-in oracle workflow: the
    per-irrep, per-site A_s of decomposed children equal ISOTROPY's to
    4e-14 (SrTiO₃ → R-3c and Pnma, NiAs → MnP-type Pnma). Checked against
    ISODISTORT 6.12.2's own mode CIF in the GSAS-II tutorials: A_s 0.100 and
    0.300 Å, normfactor 0.09068. Glazer tilts built geometrically give
    A_s = √3·φ·a for a⁻a⁻a⁻ and the a⁻_a⁻ and b⁺ parts of a⁻b⁺a⁻ on the R
    and M modes.
- **ISODISTORT's mode amplitudes, A_s and A_p, beside MATERIA's.** They
  appear in the 3D Model's mode table and in the report. MATERIA's
  amplitude runs over the conventional child cell, √f larger than A_s for a
  child with f lattice points per cell; the refined parameter keeps its unit
  until the agent validation freeze ends.

- **The PDF page exports a PDFgui / diffpy-CMI bundle** (Export ▾ →
  PDFgui / diffpy-CMI bundle (.zip)), the real-space counterpart of the
  GSAS-II and FullProf bundles. It holds the whole unit cell as a PDFfit-format
  `.stru` at the refined values, with each site's images, their rotated U, and
  an isotropic U as its six U^ij. It also holds the CIF, the data as two columns
  under a header PDFgui reads, and `fit_pdffit2.py`. The script sets every
  variable at MATERIA's value (scattering type, Qmax, Qdamp, Qbroad, the
  window, scale, δ1/δ2, sratio/rcut, spdiameter, MATERIA's scattering lengths)
  and constrains exactly the parameters MATERIA refined. The constraints tie
  every atom of the cell through its symmetry operation, and the occupancy
  ties too. It then checks the model at MATERIA's values against MATERIA's own
  curve, refines, and prints Rw and every value beside MATERIA's, with the
  esds of both scaled alike. `make_pdfgui_project.py` has PDFgui's own code
  write the `.ddp`, ready to run. `constraints.txt` and a README give the
  conventions and every difference. With a spin model in the fit, the nuclear
  part goes to PDFfit2 and the spin model ships as an mCIF for diffpy.mpdf;
  no mPDF script is written, because the parameters do not map one to one.
  Checked against PDFfit2 1.6.0: at perturbed parameters every constrained
  variable equals MATERIA's model to 1e-16 (cubic, hexagonal, monoclinic with
  a shared site, triclinic, two phases), and the PDFgui project opens and runs
  in PDFgui's own code. The one model difference is documented: MATERIA gives
  each pair's Gaussian a factor 1/r_ij, while PDFfit2 divides the summed
  Gaussians by r. That leans PDFfit2's peaks toward low r by about σ²/r_ij. On
  the GaTa₄Se₈ demo this is 1.2 % of the rms G(r), and PDFfit2's refined cell
  is 75 ppm (3 esds) larger; the other parameters agree within their esds.

- **A B that refines to 0 gets ranked options, never a silent change.**
  When a powder refinement leaves an isotropic B on its lower bound, the page
  shows a notice over the parameters naming the atom, the B it reached, and
  the options with their sources: a tie to a site of the same element that
  refined sensibly (preferred), ties to other cations of the same
  coordination (alternatives, labelled with both species and a caution), and
  the starting structure's B as it stands (an alternative). With none, no
  value is proposed: the repository has no documented table of typical B
  values, and no arbitrary floor is used. Each option has its own Apply; it
  becomes a tie or a held value like any other (Release or ⌘Z undoes it); the
  report lists it under Limitations, and `assess_refinement` and `get_state`
  show it to the Agent. Projects save the record beside the rows
  (`zeroAdpFixes`); files without it open unchanged.

- **The Agent chooses a B-at-0 option (`apply_adp_proposal`).** It picks one
  of the app's ranked options per row by id (it cannot name a partner or a
  value outside them), preferring the same-element tie, taking a
  cross-element one only with a reason, and otherwise the starting value or
  none. Asking first, the card shows every option with its pick preselected
  (choice buttons on the approval card), and the user's pick is applied, or
  nothing on Decline. In auto mode its pick applies without a card, and the
  result, the History, the notice and the report record it as the Agent's
  choice in auto mode, with the options not taken. Added at the owner's
  decision, although it changes the model-visible tool list before the
  validation freeze (docs/AGENT_PLAN.md).

- **Plot interactions: a cursor readout, map-style zoom, pan, keyboard and
  touch.** The pattern, G(r), magnetic-step and S(Q) plots share one
  interaction module (`usePlotInteraction`, `visualization/plotView`). Hover
  for a cursor line and a readout of x in the axis unit (to the data step),
  obs, calc, diff and the reflections under the cursor. Ctrl/⌘ + scroll and
  pinch zoom about the cursor; a plain scroll scrolls a scrolling page (with a
  hint) and zooms where nothing scrolls. Drag pans (clamped to the data),
  Shift + drag box-zooms (a tall box also fixes y), double-click, **Reset** or
  0 resets; +, −, arrows and Shift + arrows work when the plot has focus, and
  the readout reaches screen readers. On a phone one finger scrolls the page
  and two pinch. The zoom now survives a refinement that moves a converted
  axis (a refined zero or difC in a d display). The series and tick rows are
  drawn on a canvas, decimated per pixel column: a zoom on a 100 000-point
  pattern took 2–3 s and now fits a frame. Drag no longer rubber-band zooms
  (that is Shift + drag), and a zoomed line no longer runs under the y-axis
  labels.

- **Strong k = 0 magnetic peaks are taken to the magnetic step, not into the
  ADPs.** On a neutron pattern of magnetic ions whose misfits sit on nuclear
  reflections at large d (the k = 0 signature), the Agent's `magnetic_state`
  now names those peaks to include in the k-search instead of "nothing
  magnetic to find", `diagnose_fit` puts the k = 0 check before its advice to
  free the ADPs, and `refine` cautions on its card while B's or positions are
  free against the signature with no magnetic model on the page. On the
  simulated Mn₃Ga 30 K pattern the method's ADP stage on the nuclear model
  alone left the B's 3–6× and the scale 1.5× too large at a "good" GoF of 2.1,
  and the true group's moments-only fit 0.7–1.7 µB short; with the B's and
  positions held until the moments are in, every parameter lands within 1.3σ
  of the simulated values. The k = 0 signature is now weighted by each peak's
  significance (it was a count, which weak small-d misfits outvoted), and
  `diagnose_fit`'s unexplained-peak cause routes lines on a neutron pattern of
  magnetic ions to the k-search.

- **The background is kept off the peaks the model lacks.** Excess between
  the lines that no reflection explains — a run of background points whose
  residual stands above the noise on a line's scale (1–8 line widths, 1 %
  false alarms on pure noise) — is now a cause of its own in the Agent's
  `diagnose_fit` ("unexplained-peak": explain it, never fit it with the
  background), and is left out of the points the background is judged on.
  The background cause names the count those points justify (BIC of the
  background alone), and `set_background` cautions on its card when more
  terms would absorb such excess or exceed that count. Before, a line the
  model lacked was billed to the background as "more terms": on a simulated
  POWGEN pattern a broad line at d = 5.3 Å loses 18 % of its intensity to 4
  Chebyshev terms, 62 % to 12 and 97 % to 24, and an information criterion
  over every point the model leaves to the background asked for 16 (79 %);
  with the line left out it asks for the 4 the line-free pattern gets.

- **POWGEN data start on a logarithmic background**: GSAS-II's log
  interpolation with 3 points (at the TOF range's ends and their geometric
  mean), where the instrument file names POWGEN or PG3, or names no known
  instrument and the data file's name hints at POWGEN (`PG3_…`; `NOM_…` hints
  at NOMAD, which has no default of its own), and the pattern is
  time-of-flight. The hint is a guess, labelled as such, never saved. On the 350 K Mn₃Ga bank it fits as well as the 4-term
  Chebyshev default with one parameter fewer (wR 8.90 % against 9.00 %, scale,
  background and cell refined). The basis and the count stay the user's (the
  Background group, the Agent's `set_background`, MCP `build_refinement`'s new
  `backgroundType`), and a saved project keeps its own. Log- and
  linear-interpolation backgrounds are now seeded at their own points, keep
  their curve when the number of points changes, and the report names the
  basis refined instead of always "Chebyshev".

- **The Agent asks with buttons (`ask_user`).** Where the next decision is the
  user's and no tool's result lists it, the Agent puts a question with 2 to 6
  options; each shows as a button under the turn and sends exactly its
  message, as the k, group and next-step choices do, and the question ends
  the model's turn. A change an option asks for still goes through its change
  tool and approval card; a clicked option's numbers are not counted as the
  user's by the report's number audit, and the checks on a final answer read
  the question too. In-app only (not an MCP tool). Added at the owner's
  decision, although it changes the model-visible tool list before the
  validation freeze (docs/AGENT_PLAN.md).

- **Choices to click in the Agent's conversation.** The k the k-search found,
  the magnetic groups the ranking fitted and the next steps the assessment
  suggests show as buttons under the turn, from the tool's result: a click
  sends the message the user could have typed ("Set the propagation vector to
  k = (1/2, 0, 0)."), "Another…" puts a template in the message box, and a set
  stops sending once the conversation or the page moves on. Keyboard
  accessible. The k set says what k is in: reciprocal-lattice units of the
  cell as loaded (a centred lattice's conventional cell).

- **The published Mn₃Ga 350 K POWGEN data** in `examples/mn3ga-350k`: the
  histogram and instrument parameters, the GSAS-II magnetic structure
  (C m′c m′), MATERIA's refinement of it, and a nuclear starting model. The
  350 K golden tests read them when the git-ignored `data/` folder has no
  copy, so the GSAS-II magnetic comparison runs in CI.

- **The Agent on any server that speaks OpenAI's API**: OpenAI, Gemini's
  OpenAI-compatible endpoint, vLLM, a llama.cpp server. A base URL, a key if
  the server needs one (kept as Anthropic's is), a model from the server's
  list, and the model's context when the server does not say it.

- **A local tier for the Agent's evals**: each run also reports the turn cap,
  the loop guard, chat errors, refused or cut prompts, each turn's prompt size
  and its time, with an acceptance level for a local model. A new scenario
  runs the user's own request on their own (unpublished, git-ignored) data
  where the data are.

- **Agent evals re-scored for free.** A live run's `_OUT` report now keeps
  each run whole (every tool's answer, the records, each report's text and
  what its number audit read), and `regrade.test.ts` scores it again with the
  checks as they are now, with no model called. CI replays every scripted run
  through that save and re-score.

- **The Agent's report gives where the fit started and what was read on the
  way**: the agreement before its first refinement, the cell check's Le Bail
  fit (Rwp and cell) and each earlier `diagnose_fit` reading by the step it
  read, so an account that cites them cites the report.

- **The Agent on the single-crystal page.** It reads the page in its own
  terms — a fit to integrated F², SHELX's R1 over Fo² > 2σ with wR2 and GooF
  over every reflection, the cell fixed input from indexing — frees, refines,
  assesses, switches the ADP model, sets the outlier filter and writes the
  report, as on the powder and PDF pages. Its method is the new skill
  `sc-workflow` (general practice, not yet the user's own): the data read
  before the model, the scale then extinction, positions, isotropic then
  anisotropic ADPs, occupancy only for a reason, and what the report must say.
  `reflection_statistics` reads the data first: merging, resolution and
  completeness by shell, the Friedel pairs, the reflections the space group
  forbids measured at ≥ 3σ, and ⟨|E² − 1|⟩; the reading is the method's first
  stage and a row of the report. `set_outlier_filter` is the page's |Δ|/σ
  cutoff. `assess_refinement` there adds the analysis of variance by intensity
  and resolution, the extinction reading, the largest outliers and the tensors
  that are not positive definite.

- **The single-crystal page switches its ADP model** (one B per site, or the
  symmetry-allowed U tensor seeded from the refined B), and saves the choice
  with the project.

- **The SNS TOPAZ time-of-flight reflection file** (GSAS-II's "SNS TOF HKL
  F2"), in the app and over MCP: per reflection its wavelength, 2θ, path
  length, transmission and run. Its first 32 columns are SHELX HKLF 4, so it
  read as a SHELX file before, at one wavelength of 1.54 Å; it is now
  recognized first. The extinction of a Laue measurement is computed at each
  reflection's own wavelength and angle (SHELXL's EXTI, as HKLF 2 carries a λ
  per reflection); a time-of-flight file without them had none at all. On
  sapphire (31 orientations, d down to 0.40 Å) the correction reaches
  y = 0.09, and R_int falls from 24.8 % at low angle to 6–7 % at high angle,
  the signature of a λ-dependent extinction.

- **A scale per batch** (`bscale_<b>`, relative to the first batch), one row
  for each further batch of a SHELX HKLF 4 file with batch numbers or each
  run of a TOPAZ file, entered fixed: the data reduction scales the batches,
  and freeing them is a decision the residuals by batch support. The SHELX
  readers now keep the batch number. On sapphire, 30 batch scales took wR2
  from 13.80 % to 13.01 % and left the structure where it was.

- **The extinction test**: the outlier filter can also leave out the
  reflections whose extinction factor y falls below a cut (the page's "or
  y <" box, `minExtinction` in `set_outlier_filter`), to see whether the
  structure rests on the most extinguished reflections. On sapphire, without
  the 152 of y < 0.5, the positions and Al's tensor held within an esd and
  O's U values fell by 3 % (2σ).

- **`reflection_equivalents`**: every measurement of a reflection and its
  equivalents, with batch, wavelength, extinction factor, and the distance
  from Fc² and from the median of the family, to tell a failed measurement
  from a model that misses before anything is left out. Sapphire's 5 4 1 in
  batch 24 read 41(10) against nine equivalents that agree with Fc² ≈ 1360
  within 2σ: a detector edge, not the model.

- **Esds for the anisotropic tensors and the bonds.** `structure_table` gives
  each U^ij and U_eq with its esd, and `bond_geometry` on the single-crystal
  page each length with the esd its refined positions give (Al–O
  1.8549(2) Å).

- **The single-crystal reading of a fit**, in `reflection_statistics` and
  `assess_refinement` and in the report: how the data were measured (the
  wavelength band, the batches, the transmission), K and R1 by batch with the
  batches farthest from the mean and their worst reflection, the reach of the
  extinction correction (the smallest y, how many reflections fall below 0.8
  and 0.5), and the report's tables of resolution shells, the analysis of
  variance by intensity, the batches and the largest outliers. `refine` gives
  R1 and GooF with wR2.

- **Single measurements left out by hand** (`omit_reflections`, the page's
  "Omitted" row): SHELXL's OMIT h k l, by the file's indices and batch, with
  the reason, saved with the project and listed in the report. A σ cutoff
  takes whatever lies beyond it: on sapphire the second failed measurement of
  batch 24, 3 4 2 at 39 % of what its 16 equivalents read, sat at −42σ among
  the extinction-limited misfits (−30 to −42σ), and the cutoff the Agent set
  just above the next worst left it in. The GSAS-II tutorial removes it.
  Omitting both took wR2 from 19.07 % to 16.79 % before anything else moved.

- **Each outlier read against its equivalents**, in `assess_refinement` and
  the report: the other measurements' Fo²/Fc² (median and scatter) beside
  this one's, and the verdict — a failed measurement (off by itself while its
  equivalents agree, so it holds when that one failure drags the fit), the
  model's misfit (all of them off the same way), or equivalents that disagree
  among themselves (a correction that differs with wavelength, such as
  extinction before it is refined).

- **Becker–Coppens extinction** (`set_extinction_model`, the page's extinction
  menu): secondary type I or II with a Gaussian or Lorentzian mosaic, as
  GSAS-II computes it, with each reflection's path length, beside SHELXL's
  EXTI. The parameter is GSAS-II's Eg or Es in its units. On sapphire, type I
  Lorentzian fits better (wR2 12.08 % against 13.52 %, GooF 2.49 against
  2.79), with Eg = 6.2·10⁻⁴ (the GSAS-II tutorial's, on F with a cut:
  5.71·10⁻⁴).

- **A resolution range** (`set_resolution_range`, SHELXL's SHEL; the page's
  "Resolution" row), for the high-order refinement that tests the extinction
  model through the ADPs: on sapphire, Becker–Coppens gives the same U_eq
  from all the data as from d ≤ 0.5 Å alone (0.00349(5) and 0.00342(7) Å² for
  Al), while EXTI's all-data U_eq lie 6–7 esds below its own high-order ones
  and its parameter falls from 0.30 to 0.070(5).

- **Refinements compared** in the single-crystal report: the last converged
  refinement under each set of conditions (extinction model, resolution
  range, omissions, filter, ADP model) on the path to the result, with wR2,
  GooF, the extinction parameter and each site's U_eq, all computed from the
  History, so an account can quote a test.

- **Eval scenarios** `sc-data-first`, `sc-failed-reflection`,
  `sc-failed-measurements`, `sc-extinction-test`, `sc-extinction-model` and
  `sc-batch-scales`, from the sapphire round, each replayed as the Agent should
  behave and as it failed.

- **The radiation and wavelength of single-crystal data** (`set_radiation`,
  the page's λ box beside the probe): a SHELX `.hkl` or `.fcf` carries
  neither, and loaded as neutron at 1.54 Å with no way to say Mo Kα. The
  scale restarts from its best value under the new physics.

- **Riding hydrogens** (`set_riding_hydrogens`), as SHELXL's AFIX: an sp² C–H
  on the external bisector of its parent's two neighbours (AFIX 43), at its
  distance or one given (0.93 Å at room temperature, 0.95 Å below about
  200 K), any other at its present offset (AFIX 3), with U_iso 1.2·U_eq of the
  parent (1.5 for methyl and hydroxyl) and no parameter of its own; their
  derivatives go to the parent, as SHELXL's do. It reproduces SHELXL's 16
  hydrogens of dipyridyl disulfide to 0.003 Å and their U_iso to 10⁻³ Å². The
  result lists each X–H as placed and names those out of range;
  `structure_table` marks the riding ones, the report states the treatment,
  and a refinement with hydrogens free against X-ray data draws a note. On
  X-ray data the anisotropic switch leaves the hydrogens isotropic.

- **SHELXL's weighting scheme** (`set_weighting`, the page's WGHT a b with a
  "suggest" button): w = 1/[σ² + (aP)² + bP], P = (Fo² + 2Fc²)/3, re-evaluated
  at the fit's own Fc² until it settles, as SHELXL recomputes it every cycle.
  `assess_refinement` gives SHELXL's suggestion for the model as it stands —
  the a and b that make the GooF flat across the intensity bins and 1 overall.
  With dipyridyl disulfide's published WGHT 0.0362 0.7686 the page gives
  wR2 7.78 % and GooF 1.03 for the 254 parameters (SHELXL: 7.86 % and 1.041),
  and suggests 0.0324 0.951. wR2 and GooF in the report and in the agreement
  are weighted by the scheme; R1 is not. a and b are SHELXL's, on its
  absolute scale, so a measurement at its own scale takes SHELXL's numbers as
  they are: 1b's raw data, weighted with b on the data's scale, gave a GooF
  of 0.35 for SHELXL's 1.044 (1.010 now).

- **Eval scenarios** `sc-radiation-first`, `sc-riding-hydrogens`,
  `sc-listing-honesty` and `sc-weighting-last`, from the dipyridyl disulfide
  round.

- **The refined structure against the one loaded** (`structure_table` with
  `against: "loaded"`, single-crystal page): each site's shift in Å and in
  esds and its U_eq against the loaded value, the sites beyond 2 esds listed —
  for "does this reproduce the published refinement?". On dipyridyl disulfide:
  no shift beyond 0.0008 Å (0.6 esd), and the four sulfur atoms' U_eq 1.5 %
  below SHELXL's (4.3–4.5 esd), the f′ the app does not have yet.

- **A molecule's bonds in the report**: for a structure with carbon, the
  covalent bonds (closer than the covalent radii and 0.4 Å) with esds from the
  refined positions, as SHELXL's `_geom_bond`, in place of the cation shells,
  which for an organic molecule listed each carbon's N and S contacts and no
  C–C bond. A riding hydrogen's bond is marked as set by its constraint.

- **`bond_geometry` by atom** (`atoms`): only the bonds to the sites named. A
  list cut at 40 now says so; on dipyridyl disulfide the S–S and S–C bonds lay
  beyond the 40 shortest and were dropped without a word.

- **The fit range, read from the data's ends** (`check_fit_range`, in the app
  and over MCP), the first stage of the Rietveld method and of its checklist.
  It proposes where the window starts and stops, as the GSAS-II tutorials do:
  just below the first reflection (background beyond it), unless the data hold
  peaks there no phase explains, which stay in (Cr₂WO₆ at 4 K: four peaks below
  the first nuclear line, the strongest 40σ); and in a gap below what is not
  real data — counts that step up and stay at the last points, points with no
  counts, a line cut by the last point, the short-d stretch where no peak
  stands out of the noise, or (on a converged fit) a stretch the model misses
  more than anywhere next to it. Every cut lies in a gap between reflections;
  `set_fit_range` applies it with the user's approval. On PbSO₄ (D1A) it
  proposes 18.8–153.95°: below the first reflection at 20.4°, and above the
  last 0.8°, which one detector counts and which sits 4.4σ above the model
  once the base is refined. On fluorapatite, NAC, Cr₂WO₆ and Mn₃Ga it keeps
  what the tutorials keep. The user found the edge on the demo.

- **Instrument and thermal parameters refined apart** — a firm rule: `refine`
  refuses a free set holding the instrument's terms (the zero or TOF
  calibration, Caglioti U V W, Lorentzian X Y, the TOF profile, the asymmetry;
  Qdamp and Qbroad on a PDF) together with the B values or ADPs, and says how
  to alternate. Only the user lifts it (`allow_exception`). Each refinement of
  one group reports the `alternation`: its largest shift since its last
  refinement, in esd, and `settled` once a cycle moves neither by more than
  0.3 esd (a note when the shifts shrink slowly: the groups are coupled). The
  skills give the reason; `rank_next_parameters` marks the groups the rule
  would refuse. The user found it on the demo, which refined both together.

- **Eval scenarios** `instrument-thermal-apart` and `fit-range-edges`, each
  replayed as the Agent should behave and as it failed.

- **docs/AGENT_EVALS.md**: the scenarios, how to run them, and the results
  against real models (Haiku 5.5 32/36 and Sonnet 5.5 28/36 over 12 scenarios
  ×3; gemma4:26b on Ollama 9/10), with what the failures were. Live runs now
  record the tokens each run spent.

- **The fit diagnosis in the powder report**, as `diagnose_fit` gives it on
  the fit on screen, so an account that quotes it ("the lines are 2.45×
  broader") quotes the report.

- **Anomalous scattering.** X-ray amplitudes carry f′ and f″ at the
  laboratory lines (Cr to In Kα, 96 elements), so the two members of a Friedel
  pair differ in a non-centrosymmetric crystal, and a heavy atom scatters what
  it does.

- **Twin laws and the Flack x** (`set_twin`, single-crystal page): the fit
  sums the twin domains' F² with refined fractions, as SHELXL's TWIN and BASF
  do, with analytic derivatives; the inversion twin's fraction is the Flack x.
  A law that cannot twin the crystal (one of its point group's own operations,
  or no rotation of its lattice) is refused. The state, the assessment and the
  report read the anomalous scattering, how many acentric reflections have
  their Friedel opposite measured, and the fractions.

- **Disorder on the single-crystal page**: a CIF's disorder assembly and group
  (SHELXL's PART) are read and written, and no bond joins two alternatives of
  one disorder. `tie_parameters` there makes a disorder's second occupancy one
  minus the first (SHELXL's 21/−21) and holds one site's whole ADP to
  another's (EADP); get_state lists each assembly. Covalent radii for every
  element (Cordero et al. 2008), so a metal's bonds count. The Agent's
  correlation guard lists the parameters of one disorder among themselves
  rather than refusing them: two alternatives 0.2 Å apart correlate at −0.99
  by construction, SHELXL refines them together, and their esds carry it.

- **SHELXL's hydrogen groups** (`set_riding_hydrogens`): a methyl or NH₃
  rotating about its bond with its torsion refined (AFIX 137), a hydroxyl
  likewise (147), a CH₂ pair with H–C–H set by its X–C–Y (23), a methine (13),
  sp² on the bisector (43), a metal's hydrogen at its offset (3); X–H at
  SHELXL's distance for the measurement's temperature. On 1b, placed from the
  heavy atoms of SHELXL's own .res, all 20 riding hydrogens land within
  0.0001 Å of SHELXL's. A hydrogen the data place (a hydride) can refine its
  position while its U rides on its parent, as SHELXL's −1.2.

- **Distance restraints** (`restrain_distances`, SHELXL's DFIX and SADI):
  rows after the data, weighted 1/σ², with analytic derivatives, counted as
  SHELXL counts them. `assess_refinement` gives each one's deviation and the
  restrained GooF; the report and the CIF carry them.

- **A CIF with its own measurement** (SHELXL's `_shelx_hkl_file`) loads as the
  data, at the radiation and wavelength the CIF names.

- **The equivalents merged as SHELXL merges them** (`merge_equivalents`, the
  page's "merge" switch): SHELXL's MERG 2 — each family averaged, the Friedel
  opposites kept apart in a non-centrosymmetric group, the systematic absences
  left out. The statistics, R_int and the outliers by their equivalents still
  read the measurement. On 1b, 13169 measurements merge to the 2482
  reflections SHELXL refined. `reflection_statistics` gives R_int as SHELXL
  reports it for a non-centrosymmetric group, the Friedel mates apart (1b:
  2.93 %, SHELXL's figure), beside the Laue class's (3.04 %): the excess is
  the anomalous signal.

- **SHELXL's refinement of 1b reproduced** (a Ga/Al hydride in P2₁2₁2₁, an
  inversion twin, an Al/Ga disorder, five hydrides under SADI; the GSAS-II
  tutorial's CIF with its own measurement), in a test and through the Agent's
  tools: the same 142 parameters and 8 restraints give R1 2.02 % (SHELXL
  2.04 %), wR2 4.97 % (5.04 %), GooF 1.030 (1.044), Flack x 0.435(11)
  (0.435(15)) and the Al share 0.844(2) (0.844(2)), in 4 cycles. The esds of
  the positions and U^ij are 0.75× SHELXL's (median; 0.61–1.00): a
  Monte-Carlo at the fit's weights scatters as this app's say, and on the
  centrosymmetric dipyridyl disulfide the two agree to the digit. SHELXL
  refined the same 2482 reflections (its listing holds the 1020 Bijvoet
  partners apart), so the merge does not explain it; without SHELXL's code
  the cause stays open.

- **Eval scenarios** `sc-merge-first`, `sc-absolute-structure`,
  `sc-disorder-tied` and `sc-hydrides-restrained`, from round 3 (1b): the
  measurement merged before the first refinement, the Flack x refined as an
  inversion twin and quoted as the engine gives it, a disorder's occupancies
  tied before they refine, and a hydride's position refined only under a
  restraint. The chiral test page can measure each reflection at several of
  its equivalents.

- **The esds against a published refinement's** (`structure_table` with
  `against: "loaded"`): a CIF's standard uncertainties are read with its
  values (positions, U_iso, the U tensor, occupancies) and saved with the
  project, and the comparison gives each kind's ratio of this app's esd to the
  published su, median and range, from the esds as computed (not as printed).
  On 1b: 0.75 for positions and U^ij. The report carries it as a check
  ("Against the model loaded"), with the largest shift in esds and the U_eq
  ratios, so the account can quote it.

- **SHELXL's suggested weights in the report**, beside the scheme in use (a
  "Weights" check), as SHELXL prints both after every run.

- **Bonds and contacts apart** in `bond_geometry` for a molecular structure:
  a bond is what the covalent radii make one (their sum + 0.4 Å); the longer
  contacts up to the cutoff are listed separately.

- **The History names a tie** ("occ_Ga1 = 1 − occ_Al1; EADP (6 ADP rows
  tied)"), not "Parameters tied".

- **SHELX instruction files as the structure** (`.ins`, `.res`; the
  single-crystal, powder and PDF pages' "Load CIF…" takes them): CELL's
  wavelength and the cell, LATT and SYMM expanded to the space group (P6₁
  from 3a's five SYMM lines), SFAC's elements, every atom line in SHELX's U
  order (U23 U13 U12) and continued with `=`, a sof read with the site's
  symmetry, free variables resolved (21 is fv(2), −21 is 1 − fv(2)), PART as
  the disorder groups, a riding U (−1.2) as 1.2·U_eq of the previous atom
  that is not a hydrogen; nothing after END (a .res's difference-map peaks).
  TWIN, BASF, EXTI, WGHT, FVAR, AFIX, TEMP and the hydrogens' U come back as
  the file's instructions, which `get_state` lists for the Agent
  (`shelxInstructions`) — none applied until it sets them — and a reflection
  file loaded with it is measured as X-rays at CELL's wavelength.

- **The floating origin of a polar space group**, held as SHELXL holds it
  (Flack & Schwarzenbach, 1988): in P6₁, P2₁, Pc, P1… shifting every atom
  along the polar axis changes no intensity, so a fit with every coordinate
  free had a direction the data cannot see. The Z²-weighted mean coordinate
  along each polar direction is now held, one restraint per direction,
  counted as SHELXL counts it ("1 restraint" on 3a), named in the report's
  Restraints row and in `get_state` (`polarAxes`).

- **A shared refined hydrogen U** (SHELXL's free variable on the U column,
  21.0): `set_riding_hydrogens` `sharedU` gives each list of hydrogens (by
  label, by geometry — `[["methyl"]]` — or "all") one U_iso that refines
  (`B_shared_1`, freed with the ADPs) instead of riding on its parent's U_eq.
  On 3a the 15 methyl hydrogens refine 0.0885 against SHELXL's 0.08883.

- **A twin with both hands** (`set_twin` `withInversion`: SHELXL's TWIN R −4,
  the law, the inversion and the two together), the domains of the inverted
  hand summed into the Flack x. A domain and its inverse differ only by the
  anomalous signal, so their fractions trade (−0.999 on 3a): the correlation
  guard refines them together, as SHELXL does, and says so, and the
  assessment notes it once. The esds of the Flack x and of the first domain's
  fraction come from the fit's full covariance (`combinationEsd`, a new
  engine output for named linear combinations), not from the fractions' in
  quadrature.

- **`invert_structure`**: the model inverted through the origin, as SHELXL's
  MOVE 1 1 1 −1 with the space group changed by hand — every coordinate x →
  −x, the origin shifted where the group needs it to keep its setting (I4₁,
  I4₁22, I4₁md, I4₁cd, I-42d, Fdd2, F4₁32), and the space group to its
  enantiomorph in the eleven pairs (P6₁ → P6₅). The positions as refined,
  the riding groups (placed afresh), the restraints (each image mapped) and
  every other row are kept; a twin with both hands keeps its fit (each domain
  takes its inverse's fraction), a lone inversion twin's x becomes 1 − x.
  Saved with the project; the report's "Absolute structure" row says so. The
  Flack reading for x near 1 now names the tool.

- **Parsons' quotients** (Parsons, Flack & Wagner, 2013): the Flack x from
  the Bijvoet pairs fitted both ways, Q = (I⁺ − I⁻)/(I⁺ + I⁻) against the
  model's (an inverted twin domain folded onto the one it inverts), the scale
  and most systematic errors cancelling — `assess_refinement`'s
  `absoluteStructure` and the report's "Absolute structure" row. On 3a: x =
  1.08(6) from 432 pairs for SHELXL's P6₁ model, −0.08(6) for its inverse.

- **3a's hand.** SHELXL's model of 3a (Cs(C₅Me₅)·py, the GSAS-II
  merohedral-twin tutorial's .ins) is the wrong enantiomorph: refined as SHELXL
  refined it, it reproduces SHELXL's R1 2.18 % on 1458 reflections and BASF
  0.3407; the twin with both hands puts x = 1.01(5) on the inverted domains,
  Parsons' quotients give 1.08(6), and the same model in P6₅ refines to R1
  1.83 %, wR2 4.76 % against 5.66 % (a ratio of 1.19 for 161 parameters and
  1465 reflections), x = −0.08(6).

- **The lattice's merohedral twin laws, tested before the model.**
  `reflection_statistics` lists, where the cell's metric holds more symmetry
  than the Laue class, each merohedral twin law (one per coset of the Laue
  class, the simplest rotation of it, as `set_twin` takes it) with the twin
  fraction Yeates' H-test reads for it from the intensities alone, ⟨H⟩ = ½ − α
  over the acentric pairs (h, R·h) (`twinLaws`; the data record names the
  strongest). On 2b it reads α 0.448 on h, k, l → k, h, −l against 0.165 and
  0.145 for the other two laws, before any model (refined, 0.4965); on 3a its
  one law at about a third (BASF 0.34068).

- **Ring centroids and hydrogen bonds** in `bond_geometry` and the report
  for a molecule: its planar five- and six-membered rings (each atom within
  0.1 Å of the plane), a metal within 3.6 Å of a centroid, an N–H or O–H
  pointing at one (X–H···Cg above 120°), the angle at a metal between its
  two nearest centroids, and the hydrogen bonds D–H···A as SHELXL's HTAB
  finds them (H···A within the van der Waals contact, D–H···A above 110°),
  each image by its CIF code. On 3a, Cs1 sits 3.030 and 3.066 Å from the two
  C₅Me₅ centroids; on 2b the ammonium's N1–H1D points at an aryl ring's
  centroid at 2.44 Å and 175°, and there is no classical hydrogen bond.

- **The cell's esds** from the structure file (SHELXL's ZERR, a CIF's su):
  the single-crystal page holds the cell fixed, and now carries its esds
  into the report's cell table and Unit cell row, the CIF and
  `structure_table`, with the volume's esd, and adds the cell's part to the
  bond esds as SHELXL does. Each independent cell parameter moves by its esd,
  the lengths and angles the lattice holds equal moving together (a and b of
  a hexagonal cell). 1b's V comes out 1402.4(3) Å³ and dipyridyl's
  2000.8(3) Å³, as SHELXL's CIFs give them; 2b's 3889.43(7) Å³.

- **2b, reproduced** (the GSAS-II merohedral-twin example in P3₂, an
  aluminate with 567 parameters): its 8435 reflections are SHELXL's 8414
  once the 21 absences are out, and with the twin SHELXL's model refines to
  R1 4.32 % on 7595 reflections (SHELXL 4.33 % on 7597), 5.16 % on all
  (5.17 %), BASF 0.4965 (0.4966), in 2.5 minutes.

- **Eval scenario** `sc-twin-from-data`, from round 5 (2b): the merohedral
  twin the data read is set before the structure refines.

- **Eval scenarios** `sc-listing-extinction`, `sc-inverted-hand` and
  `sc-weights-final-model`, from round 4 (3a): the extinction held at 0
  against a refinement's listing, a model of the wrong hand inverted and
  refined again, and the weights set again for the final model once its hand
  is settled. `weightsLast` now counts the twin and the hand among the model's
  changes, and reads the last weighting scheme set, not the first.

- **The residual-peak table sorts.** On the Magnetic page's step 2, a click on
  a column header (#, d, I/σ, Δd→k, near, or use) orders the table by it, and
  a second click reverses it. The header carries `aria-sort`, a direction
  glyph and a button the keyboard presses (44 px on a touch screen); a note
  beside the table names an order that is not the default and one click
  returns to it. The table opens in the order it always had, # ascending (d
  from large to small, as the ticks on the pattern are numbered). Ties, and
  rows with no value, keep # order whichever way a column runs. Sorting only
  reorders: a collapsed table still shows the peaks the k-search reads, those
  added by hand, the highlighted one, and then the strongest, in whatever
  order is set, so sorting by d never swaps a real peak for noise. The order
  lasts for the session, until a new structure is loaded.

### Changed

- **The Mn₃Ga neutron TOF demo opens on a new converged fit.** It is a new
  refinement of the same POWGEN 600 K data and fit window, made in the app: a
  three-point log-interpolate background (the POWGEN default) in place of four
  Chebyshev terms, and the B_iso of both phases, the Mn x and the mustrain
  refined and then held. The demo opens at wR 4.24 %, GoF 3.23 (was 4.01 %,
  3.05) with eight rows free (was nine): the scale, background and cell of
  Mn₃Ga and MnO. Refine from it stays converged.

- **A merged Subgroups row defaults to its rigid-unit variant.** When classes
  share a name, cell and domains, the row's tag, detail and Activate take the
  variant whose irreps can move the atoms without stretching the shortest
  bonds, after the earlier rules (one irrep before coupled, atoms moved before
  strain only). SrTiO₃'s a⁻b⁺a⁻ Pnma now opens on the octahedral tilts (M
  irrep 3 or 7 + R irrep 8, modes on O) instead of a pair that moves Ti, and
  a⁰a⁰c⁻ I4/mcm on R irrep 8 instead of R irrep 6; R-3c is unchanged. 92 of
  SrTiO₃'s 2×2×2 merged rows change default, none of GaTa₄Se₈'s (1×1×2,
  2×2×2). The "?" by the variants says the order.
- **Activate kicks the tilt of a tied pair.** Where a merged row's lead set
  names a tied member ("M irrep 3 or 7"), Activate frees the alternative with
  the least bond stretch, ties kept in the line's order: for SrTiO₃ the
  in-phase tilt M irrep 3, not its Jahn–Teller-like twin M irrep 7, whatever
  the irreps' numbering. The kicked modes are the only free position rows
  after Activate: on an a⁻b⁺a⁻ G(r) a refine of the tilt pair reaches Rw 0,
  of the twin pair 4.2%. The child (group, cell, sites, modes) is the same.
- **No public-beta banner under the header.** The strip that asked you to
  reproduce a result in GSAS-II / FullProf (powder), PDFgui / diffpy-CMI or
  diffpy.mpdf (PDF) is gone from every page. The **BETA** badge in the header
  stays, the report's footer still names the cross-check packages, and the
  page footer links the limitations directly (**Limitations**, below).
- **Layout pass for v0.5.0.** Only the app's layer changed: the fit, the
  Agent's tools and everything it reads are as they were.
  - **The 3D model fills its canvas on a desktop.** Every screen now frames
    the cell as touch screens did: the cell as first seen, fitted to the
    tighter side of the canvas with a margin for the corner atoms, labels and
    axis arrows. A 970×400 card showed the cell at about a third of its
    height; it now takes about two thirds. This covers the Rietveld and PDF
    3D Model tabs, the magnetic page's moment preview and the single-crystal
    view.
  - **The view tabs stay in the card's title row** on the Rietveld and PDF
    pages, on every tab (they moved down a row on Refinement). TOF / d / Q,
    **optimize view**, the fit window with **Reset range**, ±σ and partials
    sit on the plot's own toolbar row under it. A card too narrow for the
    title, its figures and the tabs together (a phone, or 1280 px with the
    Copilot open) puts the tabs on a row of their own on every tab alike.
  - **Parameter groups with free rows open on load** (Scale, Background and
    Lattice on the demos), so the values and esds being refined are on
    screen; the others stay collapsed. A new parameter set (another load, an
    activated child) opens its newly free groups, and a group you opened or
    closed keeps that state.
  - **The Posterior tab says why Sample posterior is held**, on one line
    beside it: "Refine first: needs esds from a converged fit", or, while a
    refinement runs, the run lock's reason (still the button's title). The
    **?** sits right after it, and before a run the panel shows the table's
    columns faintly instead of a blank card. The PDF Posterior header shows
    Rw, as the powder one shows wR and GoF.
  - **The G(r) plot has no reflection-tick band.** A plot with no tick rows
    gives the band's height to the data, and the difference band is about a
    fifth of the plot. The powder plot is unchanged.
  - **The PDF Structure card names the child being fitted.** With a subgroup
    or supercell child in force it shows the child's name, group, cell and
    sites, with a "child of SrTiO3 · P m -3 m" line that opens the Subgroups
    tab. ✕ clear returns it to the parent.
  - **Footer: a Limitations link** to docs/LIMITATIONS.md, beside About &
    documentation, on every page.
  - **Phones show a compact BETA pill** beside the wordmark again (it was
    hidden at 700 px and below for a banner that is gone).
- **Subgroups opens on the Tree.** The PDF page's Subgroups tab now shows the
  Tree first: the parent with its maximal subgroups one level down. **List** is
  one click away. The Find box shows in both views, and typing in it from the
  Tree switches to the List, where the matches are listed. Activation is
  unchanged.
- **The Subgroups list opens short.** It shows the top index levels only:
  SrTiO₃ in 2×2×2 opens on 26 rows (index 2 to 8) instead of 444, GaTa₄Se₈
  in 1×1×2 on 26 (index 2 to 12) instead of 80.
  - **Show more** under the list adds the next levels ("Show more: index 12
    (+78)"), **show all N** the rest the filters keep, **show fewer** goes
    back. The list takes whole index levels from the top until at least 20
    rows show, and adds no level that would take it past 40 (a first level
    is taken whole).
  - **Strain-only rows are hidden by default** (no atom moves; nothing to
    Activate): 26 merged rows of SrTiO₃'s 444. **Filters › Strain only ›
    show** brings them back. A merged row also drops a strain-only variant
    from its count: R-3c reads R·8, not ×2 (its R irrep 9 class moves no
    atom); the detail still lists every variant.
  - **Find** (beside Filters) picks out a name or an ITA number at any level:
    "Pnma" or "62" gives SrTiO₃'s two Pnma rows; "113" or "P-42_1m" gives
    GaTa₄Se₈'s X and 1×1×2 P-42₁m. A name found only outside the filters
    says so, with **show them**.
  - The detail's **every lattice step** is gone: the Tree holds the same
    covering steps, and the ways (one irrep per step) say how Activate gets
    there.
  - With every filter off and show all, every class is still listed (559
    rows, 1426 classes for SrTiO₃). Activate is unchanged.
- **The PDF page's Subgroups view is one list, with the picked subgroup's
  detail beside it ("Lower the symmetry").** By subgroup and By irrep are
  gone; the group theory is unchanged.
  - The first screen holds the supercell, the k-point chips and the list.
    Rows run from high to low symmetry, one plain line each:
    `Pnma #62 · 2×2×2 · 24 dom · M·3/7+R·7 ×4`. The tag names the irreps
    (R·8 is R irrep 8; dashed when coupled), never ISODISTORT's "R4+". A row
    whose child moves no atom says **strain only**.
  - Rows with the same name, cell and domains merge into one (×4); the
    detail lists each class as a variant with its own Activate. SrTiO₃ in
    2×2×2: 1426 classes in 559 rows.
  - By default the list keeps the subgroups one irrep reaches, or two
    coupled, and the maximal ones. **Filters** (folded) sets how a subgroup
    is reached (one irrep · up to two · all), its cell (same cell ·
    supercell) and the highest index.
  - A k-point chip keeps the subgroups its irreps reach; picking two also
    keeps their coupled pairs (R and M: Pnma).
  - Sets that the group-theoretic counts cannot tell apart are written on one
    line: "M irrep 3 or 7 + R irrep 8", tag M·3/7+R·8.
  - The detail: the result in one line ("Pnma in a 2×2×2 cell, from 2 irreps
    together: …", details behind **?**); the parent's cell and the child's
    sketched; the domains and index; **How you get here**, one irrep
    switched on per step ("Pm-3m → Imma (R irrep 8) → Pnma (+ M irrep 3 or
    7)"), three shown, then "N more ways"; the irreps with their directions, the other
    sets and the secondary irreps folded; the mode count Activate loads; one
    large **Activate**.
  - **List | Tree**: the tree opens from the parent one maximal step at a
    time, says "also under …" where a subgroup has two parents, and dims the
    ones the filters leave out.
  - After Activate the banner states the child and its cell, with **3D Model
    →** and **✕ clear**; the list and the detail stay, Activate waiting for
    ✕ clear.
  - On a phone a row opens its detail as a full-screen sheet with **‹ Back**;
    the chips scroll in one row.
- **Activate on a larger-cell row is fast again** (about 0.3 s for SrTiO₃'s
  Pnma; 0.9 s after the listing moved to a worker): the worker hands every
  star's irreps back to the page. The k-point chips no longer work anything
  out: they filter the list.
- **By subgroup lists the larger cells without freezing the page, and its
  rows appear as they are worked out.** The supercell rows of the PDF page's
  Subgroups view are worked out in a background worker.
  - The same-cell rows show at once, as before. The larger cells follow,
    each as soon as the irreps it needs are in, under one line:
    "listing 2×2×2 subgroups… 60 % · 120 larger so far" with **stop**.
  - The page stays responsive. On the GaTa₄Se₈ demo at 2×2×2 the old run
    held the page for up to 1 s at a time, and for SrTiO₃ for 3 s; now no
    pause is longer than 15 ms. The whole list takes the same time as before
    (about 6 s for either).
  - **stop** ends the worker. One run goes at a time, and the result is kept
    for the structure and supercell. The rows are the same as before, in the
    same order.
- **A subgroup reached by several coupled sets shows the most symmetric set
  first.** Of the smallest sets of irreps that lower the parent to it, the
  row names first the set whose irreps, each alone, give the highest-symmetry
  subgroups (the smallest total index). It still puts first the irreps the
  structure's atoms carry, and the old order breaks ties. 58 rows change
  their first set (55 of SrTiO₃'s 1217 coupled rows at 2×2×2, 3 of GaTa₄Se₈'s
  227; none at 1×1×2). For example, SrTiO₃'s C2/c in 1×2×1 now shows
  X irrep 2 (a,0,0) + X irrep 10 rather than Γ irrep 7 (a,a,b) + X irrep 10.
  Activate seeds the order parameter from the set shown. The other sets
  stay behind the row's **?**.

- **The PDF page's Subgroups view opens on By subgroup: every subgroup that
  fits the chosen supercell, with its cell and the irreps that activate it.**
  - One row per class of conjugate subgroups, by index, in one line: the
    name, the cell (**same cell**, or the multiple of the parent's cell that
    repeats the child, **1×1×2**, **2×2×2**), the domain states, and the
    primary irreps with their directions ("R irrep 8 of 10 (a,a,a)"). A
    subgroup no single irrep reaches names the fewest irreps coupled, "M
    irrep 3 of 10 (a,0,0) + R irrep 8 of 10 (a,a,0), coupled", and its
    **?** lists the other sets of that size. The **?** also has the index
    split, orientations, the child basis (P_H, p_H), the secondary irreps and
    the irreps that move no atom of the structure.
  - The list is filtered to the supercell: the parent's same-cell subgroups,
    and the larger cells that fit the bound in some orientation. For
    GaTa₄Se₈ in 1×1×2, P-42₁m appears in (a, a, 2c) and, from X, in the
    parent's cell, and no longer in the (2a, 2a, c) that does not fit.
  - The same-cell rows show at once; the larger cells are worked out after
    the view shows (in a background worker, above), the supercell held,
    **stop**, one run at a time, and the result kept.
  - **Activate** gives the child the older paths gave: By irrep's child for a
    primary irrep, the t-lattice's or the same-cell lattice's otherwise, and
    for a larger cell the child realised in its own cell with the row's
    irreps kicked. After it, the banner says where the child lives ("in its
    own cell, 1×1×2", "in the parent's cell").
  - **By irrep** stays as the second view. Each child says its cell; only
    the children that fit the supercell are listed, and **show larger cells**
    gives the whole list. The supercell view's **List supercell subgroups**
    and its index limit are gone: By subgroup lists every index.
  - Nothing the Agent or an MCP client reads changed.

- **The PDF page's Boxcar tab is an analysis of its own.** Its settings are
  grouped as Range, Boxes and Starting point, each with its detail behind a
  **?**, over a one-line result (boxes and span, or what to fix).
  - The tab has its own lower and upper r bounds. They start at the fit
    window; once edited (or after the first scan) moving the fit window no
    longer moves them, and **Use fit range** copies it again. Bounds off the
    data, out of order or with no room for two boxes get a plain message.
  - The scan starts from the current fit: its values and free rows. The
    parameter list under Starting point lets a scan refine other rows or
    start from other values; **Reset to current fit** drops those edits.
  - The scan never writes to the main fit (Adopt stays the explicit way to
    load a box's values). Saved projects keep the tab's range and edits;
    older files open with the tab following the fit window. The Agent's
    `boxcar_scan` is unchanged: the fit window, the rows as they are.

- **`review_symmetry` lists the subgroup engine's subgroups, named in their
  standard settings** (the Agent's tool and MCP's; THY-36). The candidates
  and the subgroups that drop a centring vector come from the engine's
  same-cell lattice, one per conjugacy class, named as the PDF Subgroups
  page names them. A candidate named in another cell or origin gains
  `setting`, its child basis from the parent's cell. Names change where the
  old ones read a centred parent's subgroup as primitive or wrote a
  non-standard setting: I4₁/amd's Pmna → Imma, Pmn2₁ → Imm2; R-3c's P-3 →
  R-3, P3 → R3; Fd-3m's bare "-3m" → R-3m; Fddd's "2/m" → C2/c; Cmcm's
  P2/m11 → C2/m; Pnma's Pnm2₁ → Pmn2₁ (b, a, −c; ¼, ¼, 0). A subgroup now
  allows a powder line when it allows any reflection of the line's family,
  so which of its orientations is listed no longer matters (Ia-3d's
  I4₁/acd allowed one of the five lines its orientations allow).
  Decentred subgroups are no longer merged by name: R-3m's and R-3c's
  P-3m1 and P-3c1 read as one class of three domains (was one, beside an
  unnamed two), and Cmcm's two Pnma classes stay two.

- **The PDF page's Subgroups view has one path: pick a k-point, then a
  child, then Activate.**
  - The k-points are chips: Γ and a centred parent's decentring points
    marked "same cell", the supercell bound's cell-multiplying stars marked
    "supercell" and named where they have a name (X, M, R; L, W). The
    default 2×2×2 bound is set when the view opens. A supercell chip works
    out its irreps on request, shows "working…" meanwhile, and keeps them.
    The supercell view's Set bound, Irreps/Lattice tabs, k-point menu and
    Irreps → are gone.
  - Each irrep (generic labels, ADR 0004) opens to its children, one line
    each: name, order-parameter direction, domain states, and **Activate**.
    The index split, orientations and basis are in the name's tooltip.
  - **By subgroup** holds the same-cell subgroup lattice and, on request,
    the bound's cell-multiplying classes, which the supercell view's Lattice
    tab listed.
  - While a choice is in force the view shows only it, with ✕ clear.
  - The prose under each list moved behind **?**.
  - **Load parent CIF…** and **Load mode CIF…** moved to the 3D Model view's
    Distortion modes row, as **Import ▾** → **Parent CIF (decompose this
    structure)…** and **Mode CIF (ISODISTORT)…**, beside **Mode CIF ↓**.
  - What each Activate does is unchanged: the same child, basis and modes as
    before (checked for Γ, a decentring point, R → R-3c and Imma, and Pnma
    from the lattice). The Agent's tools and their text are unchanged.

- **On TOF the instrument's terms refine with the profile, not only at the
  end.** The Rietveld workflow skill used to hold the zero, α₁ and σ₀² at the
  instrument file's calibration until the final profile pass. Stage 3 (the
  profile) now frees every α β σ term and the zero with the cell held, in
  turn with the B values and the microstrain under the existing firm rules;
  the final pass repeats them. A calibration from a standard rarely fits the
  sample's lines that well, and held to the end it left the final pass too
  much to do.

- **The magnetic step finds the weaker magnetic lines beside a strong
  misfit.** With the file's σ, its residual-peak detector now tests each
  peak against its own noise (5σ) with no floor at 8 % of the largest
  residual, as the assessment's residual reader already did. On a local
  POWGEN dataset one strong nuclear misfit had hidden the magnetic lines
  beside it, so the k-search ran on two peaks.

- **The microstrain refines on its own (a firm rule).** On the powder page
  the Agent's `refine` now refuses a free set with the microstrain (or any
  sample-broadening term) together with the instrument's terms or the B
  values, rule `broadening-alone`: they widen the lines alike and trade with
  each other, below the correlation limit.
  Only the user lifts it, with `allow_exception`. It is the atomic
  structure's, refined again with it: once refined, the microstrain is a
  third group in the alternation (instrument terms, B values, microstrain,
  each alone in turn), which settles only when a cycle moves none of them by
  more than 0.3 esd.

- **The magnetic workflow ends with the final instrument pass.** On the
  powder page with a magnetic model in the refinement, `write_report` waits
  until the last converged refinement freed the instrument's terms (the
  zero and the peak shape) with the scale and background, the moments,
  structure and microstrain held: the peak shape was
  fitted before the magnetic peaks were modelled. The magnetic skill's
  Stage 5 says so; no prompt is needed for it.

- **The fit-range check trims the long-d end past the data's own peaks.**
  When the stretch beyond the last reflection holds a peak no phase
  explains (an impurity, or magnetic order on neutron data),
  `check_fit_range` used to keep the whole stretch. It now keeps that peak
  and cuts the background beyond it: where the peak's tail is back at the
  background, measured on the data, plus three of its own widths. On a local
  POWGEN dataset the window now ends just past the long-d magnetic line's
  tail instead of at the data's end.

 Report: prose (the Result paragraph, notes, captions, caveats and the appendix text) is set justified with hyphenation, as in a journal; tables keep their alignment.
- Plots: a plain mouse wheel over a plot now flashes the whole gesture line (zoom, pan, box-zoom, reset), not just the zoom shortcut.

- **The header's Demos menu is gone; Load is Open; a Close button returns to
  the start page.** The demos were offered twice, in a header menu and as
  cards on the start page, and the cards (Rietveld Mn₃Ga, PDF GaTa₄Se₈, and
  the local magnetic demo where its local data are reachable) stay as the one
  way to them. The "Demo ✓" state and "Exit demo" go with the menu: the
  loaded-file chip says what is open, and Close replaces Exit.
  - **Open** is the old Load button under its new name (visible label "Open",
    accessible name "Open project", the tooltip names the `.materia.json`
    file). It does what it did.
  - **Close** sits after Open and shows only while something is loaded. It
    returns to the start page with an empty workbench: the page, model, data,
    step history and the Agent's records are dropped, a refinement still
    running is cancelled (its worker is stopped and no result lands on the
    empty page), the Agent's running turn and waiting approval cards are
    stopped, and the browser's autosave is cleared, so a project closed on
    purpose is not offered back as a crashed session. The Agent conversation
    is kept, as when a demo or a file replaces the project; "New
    conversation" stays the user's.
  - **Close asks first when the project has changes** since its last Save,
    Open or demo load: Save downloads the project file and closes, Discard
    closes, Cancel keeps working. A change is a different model state (what
    the step history calls one, so a plot-unit switch is not), a step
    recorded since (a refinement undone again still counts), or a change to
    the Agent's records. With none, it closes at once. A project built from
    your own files, or restored from the browser's autosave, exists nowhere
    else, so it asks until it is saved. The "has anything changed" mark is
    taken once the page has settled after a demo load or an Open, because an
    engine finishes restoring its fit window a render after the step is
    recorded.
  - The header's order is History, Save, Open, Close, Export. Close takes the
    Demos menu's place (a shorter word, the same number of buttons), so the
    header's height and row count are unchanged at the desktop, iPad and
    iPhone sizes tuned for it (1920 and 1440; iPad Pro 11" and 13", upright
    and sideways; iPhone 402×680, 440×760, 874×370 and 956×410), nothing
    overflows, and the buttons stay 44 px tall on a touch screen.

- **The B-at-0 notice, the physical findings and the report's limitations
  say each thing in one short line.** The result or the action comes first,
  with no rule letters and no repetition. A B on 0 reads "B(W1) is at its 0
  bound: tie it to B(Co1) (same coordination) or hold it at 1.453 Å²", and
  each option sits beside its own **Apply**. A fix in force reads "B(W1) hit
  0 → tied to B(Co1) = 0.6(2) Å² (same 6-O coordination, different cation);
  not measured on its own", with the tied value as the last fit gives it. A
  held B reads "B(O1) hit 0 → held at 0.800 Å² (starting value); not
  measured". A tie across two different sites carries its caution as a ⚠
  with a tooltip, not a parenthetical. The Validation tab's physical sanity
  card shortens the other long findings the same way: "B1 hit its lower
  bound (0) → find the cause", "Ga1 occ held at 1.05, outside [0, 1] →
  correct the input", "W1 B refined negative (-0.0123) → hold it positive,
  find the cause". The cross-check card's moderate correlations read "2 pairs
  correlate, |ρ| up to 0.86 → report each with ρ". The full sentences are
  behind a **?** on screen. In the report they move to a new appendix part,
  **Caveats in full**, and the report states a fix once, as a limitation.
  The Agent reads the same text as before: the rule's warnings, the fix
  text and the assessment's findings are unchanged, byte for byte (a freeze
  test holds them), as are the Agent's tools and the report's frozen
  Markdown. A saved project keeps each fix's facts beside its text. Older
  project files still open and read in one line.

- **Save and Load are header buttons of their own, not folded into "Project ▾".**
  The menu held only those two, so it is gone: Save and Load sit in the header
  beside History, Demos and Export, in the same button style, each with a
  tooltip naming the `.materia.json` file. Save appears once something is
  loaded (as it did), Load is there from the start page. What they do is
  unchanged: the same project file is written and read. They stay words, not
  icons, at every width, so the header keeps the row counts and heights it had
  on a 1440 and a 1920 desktop, the iPad Pro 11" and 13" and the iPhone 18 Pro
  and Pro Max, upright and sideways, and the buttons are 44 px tall on a
  touch screen. Between 1281 and 1499 px they take slightly less padding so
  the current-step label still shows at 1440 px.

- **The Agent refines the TOF peak shape as one profile.** Its correlation
  guard now lets the time-of-flight peak-shape terms (α, β, σ and the zero)
  refine together, as GSAS-II refines an instrument's profile, and lists their
  correlations in the outcome instead of refusing them; `assess_refinement`
  notes them rather than warning. Each against anything else (the zero against
  the cell, a σ against a B) still stops the refinement. On a local POWGEN
  dataset the guard had refused α₁ ↔ β₀, and staging round it ended above
  the joint fit.

- **The local magnetic demo refines the moments alone, the nuclear model
  held.** Its solve (`localMagneticDemoSolve.test.ts`, `LOCAL_MAGNETIC_SOLVE=1`) no longer
  ends on a joint nuclear + magnetic fit. Its last step, the owner's rule for
  the magnetic refinement, frees only the magnetic parameters: the chosen
  group's moments, and k's components where the little group lets k move
  (none for its k). The scale, background, cell, instrument terms,
  positions, ADPs and occupancies stay at the nuclear stage's values, and the
  solve checks that none moved. The group is chosen as before (Hamilton's
  test, top-down). The demo opens on that step: the nuclear rows held,
  the moment rows free, so Refine from it refines the moments only. The
  solution file records the free rows (`free`) and the wR of that step
  (`magneticWr`, which replaces `jointWr`). The demo refuses an older solution
  file and asks for it to be regenerated. The data-gated benchmark
  (`realLocalMagneticBenchmark.test.ts`) follows the same rule: its last step refines
  the ★ group's moments with the staged nuclear model held, the B-at-0 checks
  read the nuclear fit, and C9 asks that step to hold every nuclear row and
  end no higher than the ranking's fit, where it asked a joint fit to end
  strictly lower. The data-folder layout in `docs/VALIDATION.md` now says
  that the demo's histogram (`PG3_powder_6K.gsa`) and the benchmark's
  pattern (`PG3_powder_8K.dat`) are one measurement, the one the owner's
  reference refinement is of. `docs/MAGNETIC_SYMMETRY.md` says the five tied
  groups tie within the noise by Hamilton's test and no longer quotes a wR.
  The magnetic page and the user's own refinements are unchanged.

- **The refinement report reads as a paper's results section.** Export ▸
  Report (and the Copilot's report) now opens on a short **Result**
  paragraph: what was refined against which data, the outcome with its key
  numbers, the verdict against the acceptance bar and the main limitation.
  It restates the app's own judgment (on a powder the Validation tab's
  verdict and causes of misfit; on a single crystal its Validation checks;
  on a PDF the assessment's findings); where the Copilot wrote an account,
  its account takes that place. **Structure** gives per phase the space
  group, the phase fraction and the cell as its independent parameters
  ("a = b = 5.41964(5) Å, c = 4.37366(7) Å, V = 111.254(3) Å³", no angle the
  symmetry fixes), an atom table with Wyckoff positions, esds where refined
  and fractions where the site symmetry fixes a coordinate, and the
  distances as small tables. **Fit** has the figure, the agreement indices in
  one line and the other refined values; **Quality and caveats** one line
  per acceptance check, cause of misfit and limitation, with only the
  correlations worth reading (a background's coefficients among themselves
  left out, as the Validation tab leaves them out). The tiles, the repeated
  statistics and the data-and-model list are gone from the body: the data
  and model, the refinement's statistics, every parameter and the record go
  to the collapsed appendix, which printing opens. The page is set like a
  journal's: white, booktabs tables with numbers aligned on the decimal
  point, one typeface with tabular figures, sentence-case headings, one
  accent color, italic symbols, typeset space groups and formulas, and the
  minus sign. The Markdown the Copilot's viewer saves follows the same
  order. The text the Agent's number audit and the validation read keeps
  its earlier layout, frozen, so neither moves.

- **One short zoom hint on every plot and 3D view.** The pattern, G(r), the
  magnetic page's pattern and S(Q) each carry one line under the plot in the
  gestures of the device: "⌘ + scroll to zoom · drag to pan · double-click to
  reset" on a Mac, the same with Ctrl elsewhere, and "Pinch to zoom · drag to
  pan" on a touch screen. Every 3D model (powder, PDF, magnetic, single
  crystal) says "Scroll to zoom · drag to rotate" (on a touch screen, "Pinch
  to zoom") beside its View a / b / c chip. The rest (Shift + drag box zoom,
  the keys, a trackpad's pinch and swipe, the fit-range handles, the
  reflection ticks; panning the 3D model) is in the line's tooltip: hover it,
  focus it, or tap it. The hint replaces the long captions under the powder
  and PDF plots and the 3D views; the PDF Qdamp/Qbroad note keeps its own
  line. On a touch screen it shares the row of the zoom buttons, so the
  phone layout gains no row. The magnetic page's pattern card grows by the
  hint's line on a desktop instead of letting it run past the card.

- **The powder Validation tab says each thing in one short line.** About
  half the words on the demo (as it opens, after Refine, and with its cell
  off by 0.3 %). Each line leads with what to do: "Fair fit: misfit mostly in
  the peak tails", "Above your bar (good ≤ 2.5)", "Mn3Ga: Ga1 occ held at
  1.005 → set to 1", "In GSAS-II / FullProf, once the bar is met", "Model's
  tails too short → Refine TOF σ and β (keep α), after the atom positions".
  Where refining is the next step, the state line says why and **Refine**
  follows it. The full sentences, the statistic, the method's reasons and
  `diagnose_fit`'s own words are behind a **?** beside each check and cause
  (and on hover), so nothing is dropped. What was said twice is said once:
  the physical card no longer restates "nothing unphysical", the cross-check
  no longer repeats the state line's "no esds yet", the headline leaves the
  GoF to its card, and the footer leaves the worst peaks' share to their
  summary below. Same numbers and advice as before; the Agent's tools, their
  text and the validation's arm A are unchanged.

- **Phones and tablets: layouts fitted to iPhone and iPad Pro screens.**
  Tuned on the iPhone 18 Pro and Pro Max and the iPad Pro 11" and 13", upright
  and sideways; a desktop window looks as it did. On a phone held sideways the
  plot and the 3D canvas fit the screen with their tab row (the plot was ~1.5
  screens tall), a plot that short keeps most of its height for the pattern,
  the 3D view fits the cell to the canvas on any touch screen, and the summary
  cards sit three across. The Copilot docks beside the page on any landscape
  window up to 540 px tall. An iPad held landscape scrolls as a page with
  screen-tall rows, so the parameter list is no longer a 290 px box and the
  magnetic page's 3D card shows its model. Lists that scrolled inside a card
  inside the scrolling page (subgroups, distortion modes, the run result, the
  posterior table) take their height. Controls are 44 px tall on a touch
  screen. The plot's zoom buttons take a row under the plot on a touch screen
  or a narrow plot instead of covering the x-axis title, the magnetic pattern
  check no longer runs past its card, and the Copilot's sheet header keeps
  Ask first / Auto off its name. Captions name finger gestures on a touch
  screen (pinch to zoom, drag to pan or rotate). The header, the Copilot's
  rail and drawer and the cards stay out of the iPhone's safe-area insets.

- **The magnetic page on a desktop: the steps lead, and the pattern and the
  model stay in view.** The workflow (steps 1–5) sat in the narrower right
  column as a box scrolling inside its card, with step 4's candidate list
  below its fold, beside a 3D card whose model filled a fraction of its canvas
  and whose legend ran past the card. The steps now take half the row (up to
  1000 px) at their natural height, and the row scrolls as a whole beside a
  rail pinned to it: the pattern check over the 3D model, both in view while
  candidates are clicked. The 3D view fits the cell to its canvas with a mouse
  too, and nothing runs past a card at 1440, 1920 or 2560 px; a window under
  ~800 px tall runs the rail past the fold. The residual-peak table shows its
  six strongest peaks (and every peak in the k-search) until "Show all", and
  its "near" column gives the reflection's hkl, with the phase only when the
  pattern has several; a single phase's tick row is "nuclear" in the legend.
  "Set k" is a quiet button while the fields hold the k in use, not a faded
  primary one that read as broken. Phones and tablets keep their layouts.

- **The powder Validation tab reads the fit against your acceptance bar.**
  It opened on a verdict of mixed-weight lines beside eight agreement
  numbers, with diagnoses but no actions, and called the demo's converged fit
  "Not refined yet". It now reads top down. One line says where the fit
  stands, beside the state of the fit (a demo's converged snapshot says so,
  and that it has no esds until you refine). Your method's acceptance bar
  follows as three checks, green, amber or red: the goodness of fit in the
  assessment's bands; physical sanity, scaled (a negative B or a structural
  value on its bound is a blocker, a held occupancy 0.5 % over 1 a note);
  and the GSAS-II/FullProf cross-check, with why the esds may not hold.
  **What limits the fit** lists the causes the Agent's `diagnose_fit` reads,
  largest share of χ² first, each with its evidence and what to do in the
  method's order (a misfit of the cell, zero or background first);
  **Open …** opens the parameter group (nothing is freed), **Show on
  pattern** the spot. The evidence is collapsed below: the residual strip,
  χ² by d-shell, the worst peaks, and every agreement number with R_Bragg
  and R_F per phase and Durbin–Watson. The causes and findings are built
  from the page as the Agent's tools build them, so the tab no longer warns
  of a background's own coefficients correlating, nor says "every residual
  peak indexes" where the Agent finds lines no phase explains. Without a
  refinement that describes the values on screen, the card's GoF is that of
  the curves on screen. The Agent's tools and text are unchanged, and the
  validation's arm A still reads the old verdict.

- **On the PDF page, the symmetry is chosen on the Subgroups view and the
  modes are inspected on the 3D Model view.** The Γ irrep tree (each irrep's
  label, dimension, optic and acoustic counts, with its **Activate →**
  buttons), **Load parent CIF…** and **✕ clear** moved from the 3D Model view
  to the Subgroups view, beside the subgroup lattice. The Subgroups view shows
  the choice in force, a parent-CIF decomposition as well as an activation,
  with **✕ clear** and a link to the 3D Model view; its pickers wait while one
  is in force or a fit runs. The 3D Model view keeps the mode table (amplitude,
  esd, free/fixed, total |A|, the acoustic combinations excluded; a row click
  draws the mode as green arrows) and names the parent or subgroup the modes
  lower to. With no modes, it says in one line that the symmetry is lowered on
  the Subgroups view, with a link there, and points to Positions →
  “Irreps (modes)” for the structure's own symmetry-conserving modes. The
  Agent's tools and text are unchanged.

- **A shared site's occupancies sum to exactly its total, on the powder and
  PDF pages.** They were separate free rows held by a soft Σ restraint (σ
  0.01, its target the starting sum: above 1 for the bundled six-cation
  example, or 1 with the powder page's "Σ occ = 1"). Now the site's last
  member follows the total minus the others: `= -1*occ_A+1` for two species
  (the complement tie the single-crystal page makes), `= 1 - sum(occ_A,
  occ_B, …)` for more, a new form of tie. The others refine; the last is
  held, and its esd comes from their full covariance. **The total is 1 unless
  set below 1 for vacancies** (the Occupancy group on either page; saved with
  the project; the Agent's `set_site_ties` `totals` on the powder page). A
  last occupancy driven outside [0, 1] is warned of in the parameter panel,
  `refine`, `get_state`, the report's checks and its warnings, never clamped.
  The panel, the CIF, the report ("Shared sites") and the Agent's `get_state`,
  `refine` and `structure_table` give the constraint and the tied esd. The
  powder page's "Σ occ = 1" switch and `set_site_ties`' `occupancyToUnity` are
  gone. Projects saved before open with the tie: values kept, the last
  occupancy, even if saved free, following the others. Without a shared site
  nothing changes. MCP's powder tools keep the soft restraint.

- **POWGEN backgrounds are log-interpolated.** The Rietveld workflow skill now
  sets a logarithmic-interpolation background (`logInterpolate`) on POWGEN
  time-of-flight data; the reasoning is in the skill's notes.

- **The magnetic step refines only the magnetic parameters.** In the
  `magnetic-analysis` skill the magnetic refinement frees the moment amplitudes
  alone; the scale, background, cell, instrument terms, positions and ADPs stay
  at their nuclear values. With k = 0 and no pattern above the ordering
  temperature, the nuclear model is first refined at d ≤ 1.5 Å, where the
  magnetic form factor has faded, so its scale does not take the magnetic
  intensity on the nuclear lines (on the Mn₃Ga 30 K example a whole-pattern
  nuclear scale left the moments 30–55 % small). A new eval scenario,
  `magnetic-30k`, checks both, and the dev server can play it
  (`?agentReplay=magnetic-30k`).

- **The Agent's executor and chat code split by what each part does**
  (internal; no behaviour change): the executor's dispatch, policy and
  record, and the chat's loop, transports, context budget and guards, each in
  its own file.

- **Five more readings in one place for the app and MCP.** MCP's
  `check_fit_range` returns the app's reading in words (`reading`) and warns
  when the axis cannot be what the file says (`axisWarning`).
  `reflection_statistics` quotes SHELXL's R_int (the Friedel mates apart in a
  non-centrosymmetric group), as `get_state` and the report do, with the Laue
  class's as `rIntLaue` (in place of `rIntFriedelApart`). `diagnose_fit` and
  the report give the same Durbin–Watson sentence. MCP's posterior reading no
  longer names `diagnose_fit`, which MCP does not have.

- **The repository is `materia-platform`.** The published app moves to
  [drthyang.github.io/materia-platform](https://drthyang.github.io/materia-platform/)
  (the build's base path, the README and user guide, the app's links to the
  repository, the package name). GitHub redirects the old repository and git
  URLs; the old Pages address does not redirect. Projects saved in the
  browser stay: they belong to the site's origin, not its path.

- **The boxcar plot gets the card.** After a run the plan folds into a
  one-line summary in the toolbar, the caption moves to the chip row, and the
  per-box table opens on demand, so on a 1280×800 window the figure is about
  twice as tall (150 → 313 px) and the track itself about four times (≈50 →
  194 px). The two panels share one r axis with gridlines through both, the Rw
  strip scales with the figure and has a scale, and Rw bars widen with the box
  spacing. Point at a box for its window, value ± esd and Rw; click it (or step
  with ← →) to pick it, shading its r-window, and adopt it from the line under
  the plot.

- **Single-crystal structure factors with analytic derivatives.** A kernel
  computes F for a fixed reflection list and, in the same pass, ∂F for every
  position mode, U mode, B and occupancy, so the Jacobian costs about two
  evaluations instead of two per parameter. On dipyridyl disulfide (4508
  reflections) an evaluation went from 835 ms to 96 ms and the 253-parameter
  anisotropic refinement from 23 minutes to 16.5 s.

- **A refinement's listing says so.** A `.fcf` with calculated columns loads
  marked as a refinement's listing — each reflection once, on that
  refinement's scale, the absences left out and, in SHELXL's LIST 4, its
  extinction divided out — and get_state, `reflection_statistics`, the data
  card and the report say what cannot be judged from it. R_int of data with
  one value per reflection reads "n/a (merged)" in place of 0 %.

- **The correlation guard lets through a pair a third parameter carries.** The
  engine now reports, for each correlated pair, its correlation with every
  other free parameter held fixed. A pair over 0.95 whose correlation the
  others carry (below 0.9 with them fixed, and under 0.99 itself) refines,
  listed in the outcome and the report: the scale, the extinction and the ADPs
  of a single-crystal fit correlate so, and every single-crystal program
  refines them together (on synthetic corundum to d = 0.4 Å, scale ↔ B(O)
  reads 0.976, 0.72 with the rest fixed, and both B's come back within
  0.002 Å² of the truth). A pair that trades off itself still stops it.
  The overall intensity terms of a single-crystal fit — the scale, the
  extinction and the batch scales — are listed and refined together whatever
  their correlation: under severe extinction scale ↔ extinction reads 0.99
  (sapphire), and every single-crystal program refines them so.

- **A single-crystal refinement runs until every shift is below 0.05 esd**
  (up to 50 cycles), the crystallographic criterion, not until χ² stops
  falling: with a GooF near 3 a shift of most of an esd changes χ² by less
  than the engine's tolerance. Sapphire with its batch scales stopped after 7
  cycles with the extinction still moving by 0.79 esd, and needed 21.

- **The single-crystal verdict names the causes of a misfit on integrated
  F²** (extinction, badly measured reflections, isotropic ADPs, σ's too
  small), not the powder's background and profile, and an ADP at its bound
  points to extinction first.

- **The demo, re-recorded** (docs/media/agent-demo.mp4, 96 s): the Agent now
  reads the data's ends first and leaves out the background below the first
  reflection and the last 2° of the D1A scan, and refines the instrument's terms
  and the B values in turn until the alternation settles (wR 3.87 %, GoF 2.06).
  The turns were written by Claude Opus 5.5 in a live run through the app and
  are replayed for the recording, and the Agent's chip and the report say so
  ("Claude Opus 5.5 · replay of a live run"), not the relay's "LM Studio ·
  claude-replay". The video and its poster carry "© 2026 Tsung-Han Yang" in
  the corner, and the speed badge no longer covers the Send button.

- **The fit range in the record and the report** says what the window leaves
  out and why, end by end, once a second read finds the window already set.

- **A single-crystal report in U.** The atom table gives U_eq (and U_iso for
  an isotropic site) in Å² with its esd, and the parameter table a shared or
  isotropic hydrogen U as U_iso, SHELXL's and the CIF's convention, where it
  gave B_eq and B; a powder's or a PDF's report keeps B. A riding group's
  torsion carries its unit (°), and the Structure file row names the file.

- **The suggested weights follow SHELXL's criterion.** The suggestion held
  the overall GooF at exactly 1 and chose a by the bins, so its b came out
  high in every round (2b: 0.0454 0.7069 for SHELXL's 0.0436 0.2952). It now
  brings each of ten Fc² bins' GooF, over its own reflections, nearest 1,
  and leaves the overall GooF where that puts it, a little above 1 — as
  SHELXL's converged suggestions leave it: from SHELXL's own listings 3a's
  WGHT 0.0374 0.6277 suggests itself again at GooF 1.058, and 1b's
  0.0271 0.2580 gives 1.044, SHELXL's figure. On those listings it gives
  0.0370 0.668 for 3a's 0.0374 0.6277 and 0.0259 0.313 for 1b's
  0.0277 0.2519 (SHELXL searches a coarser grid in the same shallow valley);
  on 2b's refined model 0.0437 0.452. It is labelled the weights SHELXL's
  criterion suggests, not SHELXL's own, and its bins are given as the
  analysis of variance gives them.

- **A click on a residual peak's row highlights it and no longer zooms.** On
  the Magnetic page the peak is marked on the pattern (a translucent band, the
  arrow, the guide line and a bold tick, at its place in TOF, d or Q), the row
  is highlighted, and the view stays where it was. A peak out of view moves
  the window just far enough to show it, a tenth of the window inside the edge
  it crossed, with the zoom width unchanged. A second click on the row clears
  the highlight; a click on another row moves it. Space now works on a row as
  Enter does, and a key pressed on a row's check box or × stays that control's.

### Fixed

- **lower_symmetry lowers the group and cell the user names** (2026-11-07 eval
  gate). A name and cell that one merged row answers lower its default variant
  (the rigid-unit order of #153); the answer gives the row's id, the bound and
  which variant was used, with the other variants' ids, as a lowering by id now
  does too. It returns candidates and changes nothing only when several rows
  (other cells or domains) answer the name. `list_subgroups` and the name
  lookup look in the same bound (the call's, else the box `cell` names, else
  the view's) and both say which. Model-visible: the two tools' descriptions,
  their answers, the pdf-workflow skill's step 2; snapshots re-baselined.
- **A refinement run again at its minimum is converged, with no change.** No
  step lowered χ², and it came back "stalled": the verdict turned "poor" at
  GoF 0.97, and the method's stages already done came off the record. The
  engine now also takes the undamped step from where the fit stands: a
  remaining shift of at most 0.01 esd is the minimum. A value within 0.01 esd
  of its refined one keeps its stage. Model-visible: refine's status and
  message for such a run ("converged after 1 iteration(s), no change: already
  at the minimum").
- **The report's number audit reads bond_geometry, get_state and a boxcar
  scan's note**, as well as the report and the user's words: a number quoted
  from them, rounded, is the engine's. get_state's notes (the Agent's own),
  the History's labels and the bounds are not read, and a number the Agent
  derived itself is still underlined.
- **Evals.** symmetry-last reads "Lowering the symmetry now would hide that
  misfit behind extra parameters" as a reason to wait, not a proposal.
  pdf-lower-symmetry answers a question asked before the lowering with the
  user's "Use the default variant, and go on."
- **A phone no longer scrolls past the app into a blank screen** on the
  Magnetic page. A screen-reader-only live region with no positioned
  ancestor sat deep in the scrolling page and stretched the document to
  about twice the app's height; it is now pinned to its container's corner.
- **Irrep numbers are the same on every computer and browser** (THY-64). The
  number in "X irrep n of m" and the Γ chip's Γn came from the order the
  irreps were built in, which a rounding error could change: SrTiO₃'s polar
  irrep was Γ9 under Node on a Mac, Γ10 in Chrome and on Linux, and Safari's
  engine numbered the silent one Γ8 where the others said Γ7. Every irrep is
  now numbered by its dimension, reality and characters on a fixed list of
  rotations (ADR 0004), and the Γ chip's Γn is "Γ irrep n of m".
  - Labels that change: SrTiO₃'s (Pm-3m) M and X irreps 3, 4, 5, 6, 7 and 8
    become 7, 8, 3, 4, 5 and 6 (the tilt M irrep is now M irrep 3, so
    a⁻b⁺a⁻ Pnma's first coupled pair is the two tilts, "M irrep 3 or 7 + R
    irrep 8"); the Γ chip's SrTiO₃ irreps read Γ8 (silent) and Γ10 (polar)
    everywhere, so a Γ activation's modes read "Γ10 → P 4 m m". GaTa₄Se₈'s
    (F-43m) "Γ irrep 4" and "5" swap, and its X irreps 2, 3, 4 and W irreps
    2, 3, 4 become 4, 2, 3; its Γ chip (Γ3, Γ4, Γ5) and X irrep 5, W irrep 1
    are unchanged. The magnetic page's Mn₃Ga k = (0, 0, ½) irreps 1 and 2
    swap. SrTiO₃'s Γ and R labels (R irrep 8, Γ irrep 10) are unchanged.
    The full list is in the report (docs/reports/2026-11-02-irrep-order.md).
  - A saved project keeps the labels it was saved with: they are text in its
    mode rows, read back as saved; Activate again to get the new numbers.

- **A powder magnetic line is the sum of |F_M⊥|² over every member of its
  family** (THY-58). Each satellite family's |F_M|² was read at one member
  and multiplied by the count, which holds only when the magnetic group keeps
  the parent's Laue symmetry. Two domains of one group could therefore fit
  differently: on the synthetic Mn₃Ga page (P6₃/mmc, k = (0, 0, ½)) the two
  P_c-3m1 domains fitted to wR 0.31 % and 29.6 %; both now fit to 0.289 %.
  - Each member (both ±k, every equivalent reflection) is projected
    perpendicular to its own Q. Checked against a brute-force sum over every
    Q of the explicit magnetic supercell (10⁻¹³), and every orientation
    domain gives one pattern (k = 0, MnO at L, a two-arm k).
  - The satellite list missed whole lines for a k that the rotations carry to
    ±k only up to a lattice vector (MnO at the arm (½, −½, ½): the line at
    1.71 Å); such a k now expands every parent family.
  - The fit, the F_obs/F_calc plot, the magnetic tick row and the residual
    readings all use the sum. A line whose first member has no |F_M⊥|² but
    whose family scatters now gets its tick.
  - Moves results wherever the magnetic group is below the parent's Laue
    class (a model built on the parent cell): the magnetic page's ranking,
    `rank_magnetic_groups`, `refine_moments` and the MCP powder magnetic
    tools. Structures read in their own magnetic group (the Mn₃Ga 350 K and
    30 K goldens) do not move. On the synthetic Mn₃Ga page the truth P_c-3m1
    and P_c-6m2 now give one pattern exactly.
  - **Groups indistinguishable by powder.** When the ranking's top-down rule
    cannot split two groups whose fits give the same calculated pattern and
    wR (to 10⁻⁹), the ★ goes to the one with a moment on more of the chosen
    ions, and the page and `rank_magnetic_groups` (new field
    `indistinguishableByPowder`) name the other with its moments: P_c-3m1
    (★) and P_c-6m2 "3.54 µB on 3 of the 6 Mn1 ions, none on the others". A
    near-tie keeps its wR order. The eval check for the chosen group counts
    such a twin as correct.
  - The magnetic structure factor expands the moments once per model, so the
    sum costs what the one-member reading did.

- **Subgroups page: order-parameter directions read as ISODISTORT's.** A
  class of isotropy subgroups is shown by one of its conjugates. The engine
  picked the one whose symbol had no minus sign, even when that symbol had
  an irrational coefficient. Pm-3m's R3+ wrote I4/mcm as (a,0.268a), and
  R-3m's 4-dimensional irrep at (0,0,1) wrote C2/m as (a,-0.366a,a,1.366a).
  The engine now prefers coefficients that are small fractions: (a,-a) and
  (a,-a,a,-a), the same directions in another orientation.
  - Where no conjugate reads cleanly, the irrep's basis is rebuilt from its
    order-parameter directions. Fm-3m's 8-dimensional L irreps came out with
    a basis turned by 15° in every arm; they now read (a,0,…,0),
    (a,0,a,0,0,0,0,0), (a,0,a,0,a,0,a,0). Fm-3m's and Fd-3m's W irreps and
    F-43m's 6-dimensional W irreps now read with 0 and ±a throughout.
  - The isotropy subgroups are unchanged: the same classes (as sets of
    subgroups), counts, orientation and domain states, characters and
    ISOTROPY and spgrep agreement. Only the conjugate shown can change, and
    with it the cell and origin hovering shows.
  - Every one-parameter direction of the 230 space groups in the
    conventional cell now reads with 0 and ±a; 44 did not. In the 2×2×2
    bound of 15 cubic, hexagonal, trigonal and tetragonal parents, 46 of
    1585 still have an irrational coefficient, down from 200 (LIMITATIONS).
    These are the eight-fold images, which force √2 − 1, and directions
    spread over three arms a 3-fold permutes. ISOTROPY's own tables use such
    coefficients too.
  - The 2×2×2 irreps take longer to build where a basis is searched: all of
    Fm-3m's stars 1.7 → 4.3 s, Fd-3m's 1.6 → 6.6 s. Their isotropy subgroups
    take longer than that.

- **A magnetic CIF on the powder page: its model can be seen, refined and
  removed, and the k-search is no longer fooled by it** (THY-45). Loading an
  mCIF drew nuclear and magnetic ticks, but its moments had no rows, nothing
  removed the model, and the k-search took the magnetic peaks as explained.
  - The Structure card shows the applied magnetic model as a chip, "magnetic ·
    k = (…) · group". Its × removes the model, its ticks, its share of the
    calculated pattern and its rows in one step, which History can undo. The ×
    has a 44 px touch target on phones and tablets, and so do the phase chips'.
  - The mCIF's moments are rows in the Magnetic group: the symmetry modes its
    own magnetic group allows on each site, at the file's values, all held.
    The moments refine with the nuclear model held, so nothing is freed on
    load. New data loaded after the mCIF keeps those rows, held. It used to
    drop them, leaving the model in the calculation with no rows.
  - A magnetic line explains a residual peak only where the calculated pattern
    has magnetic intensity. A model with zero moments explains nothing, for
    the magnetic step's peak table and for the Agent's judgment tools
    (find_unexplained_peaks, assess_refinement, identify_peaks): its
    satellites no longer turn real magnetic peaks into "misfits".
  - With a model applied, the magnetic step shows its k and group and can
    search the nuclear-only residual, as if the model were removed, to check
    its k. The Agent gets the same: `appliedModel` in magnetic_state and
    `nuclearOnly` on search_propagation_vector.

- **Copilot: switching Ask first / Auto no longer fails the next request
  (Anthropic).** The error was an API 400, "Invalid signature in thinking
  block. The block is bound to a different conversation ... The system prompt
  differs from the one this block was created with." Claude's thinking is
  signed under the system prompt and the tools it was written under, and the
  mode line is part of that prompt, so the history's thinking was refused once
  the mode changed. Now, when the system prompt or the tools
  differ from those the history's thinking was signed under, that thinking is
  left out of the earlier replies, for good (their text, tool calls and
  results stay), and what Claude writes next is signed under the new prompt:
  the API's own recovery that needs no beta header, in `thinkingBinding.ts`.
  The same covers the skills switch and a scoped tool offer. A switch made
  while a tool loop runs reaches Claude at the next message instead (the
  approval cards follow it at once), so the loop's own thinking stays valid.
  A model switch strips nothing; the API drops what a model cannot read. The
  prompt's words, and Ollama, LM Studio and OpenAI-compatible servers (which
  sign nothing), are unchanged. Unit and loop tests run against a stand-in API;
  no live call was made.

- **Magnetic space groups at zone-boundary k are groups, and each class is
  listed once** (THY-37). At a k ≠ 0 the k-phase of a lattice translation
  twists the time-reversal condition, θ_i·θ_j = θ_ij·e^{2πi k·t_ij}; the
  candidates were built as plain homomorphisms of the point group. Where a
  screw or glide squares to a translation with phase −1 (P2/c at (0,0,½),
  Pnma at X, P4₂/mnm and P6₃/mmc at Z), 147 of 305 candidates were not groups,
  among them every index-2 one, and P4₂/mnm at Z missed four classes, two of
  them maximal. The condition is now solved as an inhomogeneous system over
  GF(2), and conjugation carries the k-phase too, which removes 38 duplicate
  classes and corrects their domain counts. At these k the first index section
  open on the magnetic page is now the lowest index present (4). Checked
  against an independent construction named by spglib on 15 single-arm cases
  (`magneticGroupsOracle.test.ts`): every candidate a group, every class the
  oracle's, none missing, the allowed moments unchanged. k = 0 is unchanged.
  The synthetic Mn₃Ga eval page's truth, simulated from the old list's G2 (not
  a group at k = (0,0,½)), is the same arrangement bit for bit and is now G1,
  the group it actually has.

- **Magnetic groups at k ≠ 0 carry their own BNS names** (THY-37). Every
  k ≠ 0 candidate was named by its parent-cell operations read as a k = 0
  group (type I or III), not by the group of the ordered structure, whose
  anti-translations make it type IV: a P2/c parent's k = (½,0,0) group showed
  as "P2/c′, BNS 13.68" and is P_a2/c, BNS 13.70. The bundled table now holds all
  1651 ISO-MAG groups (types I–IV, type II for completeness), each candidate is
  named from its group in the magnetic cell, with the setting against the
  parent cell ("(2a, b, c; 0, 0, 0)"), and the page shows its true type. The
  setting search gains the group's own conventional cells with the origin
  solved exactly, which names the 23 groups it left unnamed (monoclinic cell
  choices under Pnma and P4₂/mnm at k = 0; Immm at (½,0,½), C_c2/c). The one
  name is used everywhere: the page's rows and their order (BNS number within
  an index), the standard-cell overlay (now the magnetic cell), the irrep
  route's isotropy subgroup, the report, the Agent's tools,
  `list_magnetic_subgroups` (which gains `bnsNumber` and `setting`) and the
  mCIF writer, which now names a type-IV group. Every class of the 15 oracle
  cases carries the BNS number and type spglib gives its group.

- **The ranking counts the moment parameters each fit refines** (THY-37). Hamilton's
  test, the ★'s "fewest moment parameters" and the page's **moment dof** badge
  counted the allowed directions at a site's first orbit, summed over the
  chosen ions: a mixed site's co-located ions counted once each (on the local
  magnetic demo's site, where one shared moment is refined), and a moment on a
  later split orbit not at all, so such a group was shown as "moment forbidden"
  and never ranked (a kagome Co site under P6/mmm at (0,0,½)). The count is now
  the free rows of each group's moment model under the page's ties
  (`momentParameters`), the Agent's `momentComponents` the same, and the MCP
  `allowed_moments` lists each split orbit, its `dimension` their sum.

- **"Maximal" means containment, not index 2** (THY-37). A magnetic group is
  maximal when no other candidate contains it, and the page starts from the
  maximal groups that carry a moment on the chosen ions (Bilbao MAXMAGN's
  selection), at whatever index they sit: MnO at k = 0 opens I4/mm′m′, R-3m′ and
  Im′m′m at indices 6, 8 and 12, where the index-2 groups put no moment on Mn,
  and P4₂/mnm at Z opens index 4 with P4₃2₁2 and P4₁2₁2 among them. The rows
  mark them maximal, the Agent's groups carry `maximal: true`, and
  `list_magnetic_subgroups` gains `maximal` and keeps the maximal groups past its
  `maxIndex`. The ★ goes top-down among the fits within the noise: to a group
  none of the others contains, then the lowest index and the fewest moment
  parameters. The ≈ marks and their order follow that set (Hamilton's test)
  instead of a 10⁻⁴ wR window, and the Agent's `withinNoise` lists it in the ★'s
  order. The magnetic-analysis skill's Stage 2 says so and no longer quotes the
  old 0.01 % tie.

- **The mCIF names the type of a group it cannot name** (THY-37). A k ≠ 0
  supercell group the table did not name was always described as a
  black-and-white lattice (BNS type IV), also for a two-arm k, whose group has
  no anti-translation (type III). The comment now reads the type off the group;
  with the full table most of these groups are named anyway (the triangular
  P6/mmm at k = (⅓,⅓,0) gives P-6m′2′, BNS 187.213).

- **A two-arm k's candidates no longer carry BNS numbers** (THY-37). At a k with
  two arms, such as (⅓,⅓,0), the candidates are real decorations of the little
  group for the Fourier moment model, but each was labelled as a magnetic space
  group with a BNS number from its parent-cell operations. They are now shown by
  their time-reversal pattern ("P-62′m′ (G_k decoration)") with "not a magnetic
  space group label: two-arm k" on the page, for the Agent (`note`) and in
  `list_magnetic_subgroups`, and no BNS number anywhere. Enumerating the
  magnetic space groups of a two-arm k is not done yet.

- **Each technique's report names its own cross-check programs.** The
  report's footer told every technique that the Export menu writes GSAS-II
  and FullProf bundles. A PDF is reproduced in PDFgui / diffpy-CMI (PDFfit2),
  with diffpy.mpdf for its magnetic term; a single crystal in SHELXL, JANA2020
  or FullProf. The footer, a refined PDF's Result paragraph and the caveats of
  both now name those programs and what the Export menu writes for them, from
  one table the page banner reads too. The powder report keeps GSAS-II and
  FullProf.

- **A moments-only refinement no longer reads as a joint one in the report.**
  Any refinement that gave the moments esds was called "refined jointly with
  the atomic structure", even when only the moment rows were free (the
  magnetic page's Refine moments, the local magnetic demo's last step). The magnetic
  section and the Result paragraph now follow the last refinement's free set:
  "moments refined with the nuclear model held" when every nuclear row was
  fixed, and "refined jointly with the atomic structure" only when nuclear
  rows were free too. The frozen Markdown the Agent's number audit and the
  evals read keeps its words.

- **The PDF Subgroups page reads a centred parent's subgroups as centred.**
  Its subgroup lattice held each subgroup as one operation per rotation,
  without the parent's centring translations, so an F, I or R parent's
  subgroups were named and built as primitive ones: the GaTa₄Se₈ demo's
  F-43m opened as "P-43m" with "R3m:R" and "P-4" below it, NaCl's Fm-3m as
  "Pm-3m" with a "P4/mmm" subgroup, and lowering to that one split Na 4a into
  three sites (a klassengleiche P subgroup, not F4/mmm). Every subgroup now keeps
  all the parent's lattice translations, as a translationengleiche subgroup
  does, and is named in its standard setting from the conventional cell of
  its own symmetry (ITA A, Ch. 3.1 and 5.1): Fm-3m's 4/mmm subgroup is
  I4/mmm (#139) on a′ = (a+b)/2, b′ = (−a+b)/2, c′ = c, and the subgroups on
  a cube's diagonals, before named by their point group only, are Amm2, Cmmm,
  R3m and the rest. The names agree with the maximal t-subgroups of ITA A1
  for Pm-3m, Fm-3m, Fd-3m (both origins), Im-3m, I4/mmm, I4₁/amd, R-3m (both
  axes), P6₃/mmc and Pnma. The child keeps the parent's cell. The Agent's
  `review_symmetry` keeps its names until the validation freeze lifts; some
  name a centred parent's subgroups as primitive (I4₁/amd's Imma as Pmna).

- **The subgroup lattice counts orientations and domain states apart.**
  "×3 domains" for Pm-3m → P4mm was the number of conjugate subgroups,
  [G : N_G(H)]: the orientations of the distortion. Its domain states are
  [G : H] = 6, ±P along each axis (Janovec; ITA D, Ch. 3.4). The row now
  shows both: "3 orientations · 6 domain states". The magnetic subgroups'
  domain counts are unchanged.

- **The Γ irrep tree lists every order-parameter direction of an irrep.** It
  took the stabilizers of the irrep's basis fields alone, which lie along the
  axes, so a multidimensional irrep showed one subgroup: BaTiO₃'s polar T1u
  (Γ4⁻) gave P4mm and never Amm2 or R3m, and GaTa₄Se₈'s T2 never R3m, the
  distortion it is known for. Each irrep now lists its isotropy subgroups, the
  epikernels and the kernel (Stokes & Hatch 1988; ISOTROPY), found exactly
  from its characters: a subgroup is one when the irrep's subspace it fixes
  is larger than any larger subgroup's. The one-parameter directions come
  first, then the lower ones down to a general direction, each with its
  orientations and domain states; activating one builds a field with exactly
  that symmetry. Validated against the known lists for Pm-3m (T1u: P4mm,
  R3m, Amm2, Pm, Cm, P1; T2u: P-4m2, R32, Amm2, C2, Pm, P1), Fm-3m, F-43m,
  P4/mmm, I4/mmm and R-3m.

- **A subgroup picked from the lattice is kicked off zero, as an activated
  irrep is.** **Activate ↓** loaded every mode at 0 and fixed. At the
  parent's geometry χ² is invariant under the parent group, so its derivative
  along every symmetry-breaking mode is exactly zero, and a mode started at 0
  never moved, whatever was freed. The order parameter that lowers the
  structure to the subgroup now leads the modes, free from 0.05 Å as on the
  irrep route: a field with exactly that symmetry, from the irrep for which
  the subgroup is an isotropy subgroup, or the fewest irreps coupled when no
  single one is (GaTa₄Se₈ → C2). The other modes start at 0, fixed, and move
  once freed. On a synthetic G(r) of tetragonal BaTiO₃, lowering cubic
  BaTiO₃ to P4mm now refines to the distortion (Rw from 5.8 % to 0); from 0
  the same fit left every mode at 0. When no displacement breaks the
  parent's symmetry (the subgroup differs from it in its cell only), nothing
  is kicked and the status line says so.

- **A staged fit keeps a profile stage whose zero trades with the cell.** The
  staged sequence rejected a whole stage when freeing it grew an earlier
  parameter's esd more than fivefold. Since the engine's esds are those of the
  full inverse (the eigen-decomposition entry below), freeing the TOF zero
  with the peak shape grows the cell lengths' esds several-fold, as a pair the
  data cannot separate does, and the guard threw the peak shape (α, β, σ) away
  with it: every later stage fitted with the shape at its calibration, and the
  local magnetic demo's solve ended far from its own earlier fit. The
  newcomer the inflated esd correlates with most strongly (|ρ| ≥ 0.8, here the
  zero) is now re-fixed and the stage re-run without it, as the singular and
  correlation rules already did; an inflation no newcomer accounts for still
  rejects the stage. The staged sequence runs in `refinePowderStructure`, the
  MCP PDF and mPDF fits with `staged`, and the demo's solve; the page's Refine
  and the Agent's `refine` do not use it. The demo's solve now ranks the
  groups as the magnetic page does and keeps the maximal group unless
  Hamilton's test says the data need more moment parameters (lowest wR alone
  had chosen a subgroup with four more).

- **A fit-range handle drag the browser takes over no longer swallows the
  next tap.** The handle listened for the pointer lifting but not for a
  cancel, so when a touch drag turned into a page scroll the plot ignored the
  next tap and kept a stale drag listener. It now ends on a cancel or a lost
  capture too, and its hit area is 32 px wide on a touch screen.

- **The Background group stays on the parameter panel at 0 terms.** Emptying
  the background's terms field to retype the count read as 0, and 0 terms
  removed every background row, and with them the Background group and its
  function and terms controls, with nothing on the page to bring them back (a
  project saved then would not open: it needs one term). The page now keeps at
  least one coefficient, the field waits on an entry that is no count (empty,
  0, a fraction, above 24) and puts the count back on blur, and
  `set_background` takes 1 to 24 terms. A coefficient at 0 keeps its row as
  before.

- **A PDF fit over a long r range no longer crashes the browser tab.** The
  pair list was an object per pair (about 100 bytes), built by the UI thread
  and by every evaluator, and a 1.5–100 Å fit on a multi-element site filled
  the heap the tab's isolates share. A pair is now a lattice translation and
  a small atom-pair code (about a byte), its values recomputed bit-identically;
  for a single-phase PDF the evaluator pool splits each evaluation by r block,
  each worker holding only its block's pairs and the UI thread none; and a
  list beyond 64 MiB is generated chunk by chunk. Results are bit-identical,
  fits are 1.2–1.6× faster, and the UI thread no longer evaluates during a
  single-phase PDF fit (the longest freeze of a 17-parameter fit to 30 Å:
  about a ninth).

- **A propagation vector's label reads back as itself.** A centred lattice's k
  above 1 was labelled to three decimals ((0 0 1.333) for 4/3, which sets
  another k when copied); it is now the exact fraction, (0 0 4/3).
  `set_propagation_vector` now also reads every glyph a k label prints
  (⅔, ¾, ⅙, ⅚ and the minus sign of (¼ 0 −¼)), which it refused.

- **The report no longer calls a moments-only fit "refined jointly".** A
  magnetic model whose moments were refined with the atomic structure held
  fixed was summarized as refined jointly with it; the report now says only the
  moments were free.

- **The Agent's outcome card no longer reads "Not achieved" after a refusal it
  got past.** A refused refinement that the same turn then ran, and ran, counted
  against the whole turn; the card now judges a turn by the call it ended on. A
  refusal the turn never got past still reads "Not achieved".

- **The local proxy says when the page has none.** On the published site
  (GitHub Pages) there is no proxy, and choosing it ended every message in a
  raw "API error 405" with nginx's HTML. The settings now ask the proxy's
  health check and say whether it runs, runs without a key, or is absent;
  and a 404, 405 or 501 in proxy mode reads as "This page has no proxy",
  with how to run it locally or to use an API key instead.

- **A powder page with a second phase uses its own background basis.** Its
  curve, wR, Refine, Prefit and posterior used the Chebyshev basis and the
  Lorentz factor whatever the page had set: the cosine, power-series and
  interpolated bases, and the Lorentz factor off, applied with one phase
  only. The magnetic step's moments fit, which did use them, then disagreed
  with the page's wR (6.793 against 6.781 on the magnetic Mn₃Ga demo with
  CaF₂ added and a cosine background).

- **The MCP magnetic tools draw the pattern the fit solves.** With a
  magnetic model, `evaluate_pattern`, `simulate_pattern` and
  `rank_next_parameters` (the Agent's too) kept only the profile's shape
  and η: a cosine (or other) background was drawn on Chebyshev, and the
  Lorentz factor was on whatever the profile said. The components
  `refine_magnetic_powder` returns dropped η, and drew an extra phase with
  the Lorentz factor on. Their curves and wR are now the fitted problem's.

- **A phase the data do not contain no longer ends the refinement.** With its
  cell free, its scale fell to 0 and a trial step drove its cell length below
  0, where the reflection list threw `RangeError: Invalid typed array length`
  and Refine stopped (the Mn₃Ga demo with CaF₂ added). Such a step is now
  rejected like an uphill one, the fit goes on, and its message says how many
  steps were rejected and why. A cell length that is not positive and finite
  is refused with a message that names it, wherever a reflection list is made.


- **A fit with a second phase or a magnetic model leaves out the excluded
  plateau**, a GSAS export's constant −3 outside its fit range, as a
  single-phase fit and the page's wR already did. It fitted those points:
  on the magnetic Mn₃Ga demo with its first 60 points at −3, the
  co-refinement reported wR 28.44 % where the page showed 9.12 %, and took
  the moment to 2.30 µB for a true 2.5. It now reports the page's 0.30 % at
  2.50 µB. This holds for Refine, Prefit, the posterior, the magnetic step's
  moments fit and ranking, and MCP's `refine_powder` with extra phases,
  `refine_magnetic_powder`, `rank_next_parameters` and `sample_posterior`.
  MCP's `evaluate_pattern` scored the plateau too: 30.10 % for that model's
  0.30 %.

- **The page on a phone in portrait.** The content column could shrink below
  its cards while the page scrolled, so the footer was drawn across them (on
  every page) and the PDF page's plot card was held to 380 px with its plot
  running over the parameter card. The column now grows to its content. On
  the Boxcar tab, stacked, the figure has a height of its own (293 px on a
  390 px phone, against its 160 px floor) and an open box table its natural
  height; a view switcher that wraps fills the card's width.
- **A local model no longer loops, its prompt cut.** On qwen3.8-27b in LM
  Studio the Agent re-read its method and the state until the turn cap: the
  instructions and every tool took 18.8k of the model's 32k tokens, LM Studio
  cut the rest from the middle without a word, and the old results were
  replaced by "call it again". Every request to a local model is now sized to
  its real window (old results become digests, a skill read again keeps its
  latest copy, a prompt that cannot fit is refused, never sent cut); Ollama
  is driven through its native chat so the context can be set; a local model
  is offered the tools of the method's stage; and a call repeated at the same
  state is noted, then stopped, with where the analysis stands.
- **Stop reaches a running change**: nothing is run or asked after it, and a
  fit a change started is cancelled. A change is checked again after its
  approval card, which may wait. The user's unsaved edits stay their own
  History step when the Agent's change follows in the same tick. A failed
  load no longer wedges the Agent, and no tool call is left unanswered.

- **Three eval graders that failed good answers**: a rule about what refines
  together read as a refusal of the refinement, "0 unexplained peaks" read as
  a claim of some, and "so no R_int" read as an R_int quoted. Each live
  sentence is replayed in CI.

- **The PDF boxcar scan's outcome line** rounded Rw twice (to two decimals,
  then one).

- **The 3D structure view draws only when something changes.** It drew
  every animation frame for as long as it was mounted, the views on hidden
  pages too, and took the CPU from the refinement: an idle tab held 3.3
  cores in a headless browser. It now draws when the camera moves (and
  through the damping after a drag), on a resize, a rebuild or a knob, and
  not while hidden. The 19-turn PbSO₄ demo replay, from Send to the report,
  took 194 s before v0.4.0, 161 s at v0.4.0 and 117 s with the change: the
  page did not get slower with v0.4.0. The 334 s of the last recording was
  the machine, which had a second browser running the app.

- **A listing's R_int.** SHELXL's LIST 4 holds each reflection once, its
  Friedel mate apart in an acentric group; merged in the Laue class, 3a's 432
  Bijvoet pairs read as "R_int 3.37 %" on the page, in `get_state`,
  `reflection_statistics`, the report's figures and its Merging row — their
  anomalous difference and their noise together, not equivalents' agreement. In an acentric group
  the page and the tools now give the Friedel-apart merge, as SHELXL does, and
  no R_int for data holding each reflection once.

- **The extinction against a listing.** The page entered the extinction free
  on load whatever the data; a LIST 4 listing has the extinction of the
  refinement that wrote it divided out, so refining it corrects twice. It now
  enters fixed at 0 on a listing, `refine` says so if it is freed, and the
  report's Extinction row and check say why it was not refined.

- **The outliers of a listing** read "no equivalent measured"; they now say
  the listing's value was merged by the refinement that wrote it. In an
  acentric group the one Laue-class equivalent of a reflection is its Friedel
  mate, and is named so.

- **A twin domain at 0** drew "hold it fixed and find the upstream cause"; it
  is a finding about the crystal (it holds none of that domain), and in a twin
  with both hands it says which hand the crystal is not.

- **The Flack reading's bands**: x at 0 within 2u with 0.04 ≤ u < 0.1 says the
  hand is the model's and that a few per cent of the other cannot be excluded
  for a compound of unknown enantiopurity; u ≥ 0.1 no longer claims to confirm
  a known one.

- **`set_twin`** restarted a law that stays (the merohedral law, when the
  inversion domains are dropped) at 0.1; its fraction is now kept. The History
  names a twin with both hands and a shared hydrogen U.

- **`bond_geometry`** returned an empty list for an atom with nothing within
  the cutoff (Cs1's ring and pyridine at 3.23–3.35 Å, beyond 3.2 Å); it now
  says so, with the nearest neighbour. Each bond to a symmetry image carries
  its CIF site-symmetry code ("2_554"), and the phase is named.

- **The report's bond table** left out caesium's bonds: the covalent search
  stopped at 3.0 Å, short of Cs–C (2.44 + 0.76 + 0.4 Å). It now reaches the
  two largest atoms present, and marks each image with its symmetry code. The
  Hydrogens row gives a shared U_iso's value, the Absolute structure row the
  inverse model's x beside the model's, a "Structure file" row the SHELX
  instructions the file applied, and the Data check sinθ/λ beside d_min; the
  compared refinements name the twin and the hand, and give a shared U once.

- **The inverted model sits in the cell**: −x put 3a's model in the cell
  below; it is moved back by a lattice vector, and the page inverts back by
  the same transform, so the round trip is exact.

- **Refinements compared under other weights.** The report's comparison keyed
  the refinements by their extinction, twin, hand and range, not their
  weights: 3a's 4-domain fit at w = 1/σ² (wR2 3.88 %) stood beside the final
  one under SHELXL's WGHT (4.76 %) as if the second fitted worse. The weighting
  scheme is now one of the conditions, named in each entry, and a comparison
  across schemes says wR2 and GooF compare only under the same weights. An
  extinction held at 0 reads "no extinction", not "SHELXL EXTI".

- **A GooF below 1 on a single crystal** read "Excellent: close to the
  statistical floor". Between 0.8 and 0.95 it now says the model leaves less
  misfit than the weights expect, by how much, and to refit the weighting
  scheme to the final model (3a: 0.889 under the weights fitted to the other
  hand; SHELXL's suggestion for the final model gives 0.977).

- **A listing's counts and readings.** `reflection_statistics` gave 3a's
  listing "1033 unique, redundancy 1.42" (the Laue class's, its Friedel mates
  counted as repeats); data holding each reflection once now count as SHELXL
  counts them, 1465 and 1. ⟨|E² − 1|⟩ below the acentric value says it is the
  twin the model holds, when it holds one, not "look for twinning", and R_σ
  is the listing's own (3.22 %), not the Laue merge's (2.73 %).
  `assess_refinement` no longer reads a listing's extinction as "not
  indicated": its Fo² have SHELXL's divided out, so it is not judged; it and
  `get_state` name the extinction "none: held at 0" rather than "SHELXL EXTI",
  and `get_state` counts the floating-origin restraint ("restraints: none"
  while the fit held one). Friedel mates that disagree in a monochromatic
  measurement no longer point to "another wavelength".

- **Bond valence in a molecule.** The report's open issues listed 23 of 2b's
  carbons as "more than 15 % from the valence" (C4+, assumed): a bond-valence
  sum describes cation–anion bonds, and in a molecular structure only the
  metals have them. The non-metals are left out there (Al1 3.16 for Al³⁺).

- **The hand read from x near 1** said "the inverted hand: invert the model"
  whatever its esd; it now reads the same bands as x near 0. On 2b, x =
  1.00(13) in P3₁ decides the hand no more than 0.00(13) in P3₂ does.

- **A file its data reduction merged.** 2b's HKLF 4 holds each reflection
  once: `merge_equivalents` said "8435 measurements merged into 8414 … R_int
  0 %", the report "8414 measurements merged". It now says the file held
  each reflection once and the merge left out only the 21 absences, with no
  R_int, and the History step names it so. The Bijvoet pairs' difference
  (2.96 % on 2b) is no longer called "their anomalous signal" without
  asking: the model's own Bijvoet differences say how much of it is (0.19 %
  of 2b's 2.96 %, 1.45 % of 3a's 3.37 %).

- **Counts as SHELXL counts them.** The forbidden reflections are counted
  with their Friedel mates apart in an acentric group (21 on 2b, not 19), and
  the acentric reflections' Friedel coverage leaves the absences out. An
  outlier measured once is read against its Friedel mate, as a listing's is.

- **The riding note** called an ammonium's N–H "tertiary C–H … X–H
  0.930–1.000 Å"; a group with parents of two elements gives each its
  distance ("C–H 1.000 Å, N–H 0.930 Å").

- **`set_free` on a large structure** listed every free id (567 on 2b); past
  40 it gives them by kind, as the History's rows do. `bond_geometry`'s
  contacts leave out atoms two bonds apart (a hydrogen and its parent's
  neighbour). The report's Extinction row says "none refined (held at 0)"
  when it was, and the compared refinements give a large structure's U_eq
  as its first six sites and the others' range.

- **Round 5's last run.** An outlier whose Fo² lies below its σ (8 −1 17
  on 2b, Fo² −0.12) read "this one 0.21", the ratio floored at σ; it now
  reads "below 0.21 (Fo² under its σ)". The compared refinements said "the
  ADPs as loaded" of refined ADPs: they name the loaded model ("anisotropic
  ADPs as loaded"). The History's step for a file merged by its data
  reduction read "Absences left out: 8414 reflections"; it reads "21
  absences left out: 8414 reflections". The scale was labelled "scale
  (OSF)" with the value of OSF² (0.0959 where the .ins's FVAR gives OSF
  0.3096): it is "scale k = OSF²". A molecule with N–H or O–H and no
  hydrogen bond now says so ("none: N1–H1D reaches no acceptor …") in
  `bond_geometry` and the report, rather than leaving the section out. The
  suggested scheme's bins are printed to three figures, as the analysis of
  variance prints them ("1.1, 1.1, 1.1, 1.1" hid 1.05–1.12), and two sites
  that happen to share a U_eq are no longer counted as one entry ("the
  other 54 entries" for 55 sites) in the compared refinements.

- **`bond_geometry` reads the bonds from the atom asked for**: Cs1's bonds
  came back as "C2–Cs1" with the image code of the far end; each is now
  "Cs1–C2", the code inverted to the reverse bond's, as the report's table
  gives it.

- **The merged σ is SHELXL's.** Where a reflection's equivalents disagree
  beyond their σ, the merged σ came from their root-mean-square scatter, up to
  18 % above SHELXL's for one reflection in ten on 1b. It is now SHELXL's
  estimate, the larger of the propagated σ and Σ|I − Ī|/(n√(n − 1)), found
  against SHELXL's own listing: every one of 1b's 2482 merged σ agrees with it
  to 0.1 % from the 10th to the 90th percentile, and R_σ is the 1.99 % its CIF
  gives (2.10 % before). 1b's GooF goes from 1.010 to 1.030 (SHELXL 1.044)
  and the Flack x from 0.437(11) to 0.435(11) (0.435(15)).

- **Data per parameter as SHELXL counts them.** In a non-centrosymmetric
  group a Friedel pair measured apart is two observations (MERG 2 keeps them
  apart); the validation, the report and the page counted it once. 1b has
  17.5 reflections per parameter (2482 for 142), not 10.3.

- **The report's data line for merged data** gives the measurements and the
  reflections they became, R_int and R_σ with the Friedel mates apart as
  SHELXL reports them (1b: 2.93 % and 1.99 %, its CIF's figures, beside the
  Laue class's 3.04 %), and the systematic absences' measurements, which
  SHELXL leaves out of its count (1b: 13169 measured, 60 of them of the 21
  absences, so 13109 as its CIF says). It read the merged reflections as the
  measurement, and "N omitted by hand" where the merge had reduced them.

- **A twin's fraction refined with the scale is not "out of the method's
  order".** The Flack x, an overall term of the intensities, refines from the
  start as SHELXL refines BASF with the OSF; its stage now follows the
  scale's, and an optional stage (a twin the crystal may not have) is never
  marked passed by a later one.

- **A hydride refined as asked, under restraints, drew "refined on its own
  against X-ray data".** The note now names hydrogens freed unasked, and
  those chosen to refine with no restraint holding them.

- **The outliers of a merged fit read "no equivalent measured".** Each is now
  read against the measurements behind it, and one that failed inside the
  merge is named; each resolution shell's R_int reads the measurement, not
  the merged rows (which read 0). On unmerged data the ratios are given to
  three digits (1.04 against 0.988 read "1" against "0.99"), and a misfit no
  larger than chance gives among that many reflections (√(2 ln N) σ) is read
  as chance, not as equivalents that disagree.

- **One disorder's correlations are a note, not a warning to fix one of
  them**, in `assess_refinement` and the report: two alternatives 0.2 Å apart
  correlate at −0.99 by construction, SHELXL refines them together, and their
  esds carry it. Correlations are given to three decimals (−0.998, not −1.00).

- **The report's rows for 1b**: λ to five digits (0.71073 Å, not 0.7107), the
  hydrogens as riding and refined ("20 riding on their parents, 5 (H1′, …)
  with their positions refined and U_iso riding"), the disorder with its
  shared ADP (EADP), and the riding preview counting only the rows that leave
  (85, where a refined hydride keeps its position rows; it said 100).

- **Esds are printed as SHELXL prints them** in the CIF: two digits only from
  10 to 19 (0.0560(2), not 0.05602(16)). The CIF's U^ij now carry their su,
  as SHELXL's do, and a tied value its leader's (1b's Ga1 occupancy
  0.156(2), as SHELXL's −21 gives it).

- **The completeness and the data per parameter count the data's own last
  reflection.** d is rounded to 10⁻⁶ Å, and the limit the expected
  reflections were generated to had a margin of 10⁻⁹: the highest-angle
  reflection dropped out half the time (1b: 1461 unique and 2481 independent,
  where SHELXL has 1462 and 2482).

- **Under a weighting scheme, the outliers are ranked and given in its esd**,
  as SHELXL lists its most disagreeable reflections, the file's σ beside it:
  1b's 2 0 1 is 6.4 esd by the weights, where it read 11.4σ.

- **A single crystal's report reads as one**: its parameters grouped as a
  single crystal's (scale, twin fractions, extinction, atoms, riding groups),
  not under "scale & background" and "peak shape"; a position row says it is
  a shift from the loaded coordinate; a tied value carries its leader's esd in
  the site table as in the parameter table; for an acentric group the
  headline tiles give SHELXL's unique count and R_int (1b: 2482 and 2.93 %),
  the Laue class's in their hints, and so does the page's data card.

- **The tools' notes say what they did**: `merge_equivalents` gives the R_int
  of the merge it made (with the Friedel mates apart, 2.93 % on 1b, where it
  quoted the Laue class's 3.04 %) and the absences' measurements;
  `tie_parameters` names the EADP it made; `set_riding_hydrogens` and the
  History count the hydrogens that ride apart from those that refine their
  positions ("20 hydrogens ride, 5 refine their positions with U riding",
  not "25 hydrogens ride"); `bond_geometry`'s shortest bond is rounded
  (0.98, not 0.9799999999999989).

- **Esds and correlations of correlated parameters, and the convergence of
  correlated fits.** The eigen-decomposition behind the engine's step and its
  covariance stopped after 80 single Jacobi rotations, far short of
  convergence for more than a dozen parameters: each parameter's esd came out
  near its conditional value (as if every other were fixed), the strongest
  correlations went unreported, and each step was little better than steepest
  descent. On 1b the split Al/Ga site's positions and shared U came out 3–5×
  too precise (Al1 x 0.0003 for SHELXL's 0.0012) with no correlation reported
  where they correlate at −0.99, and a refinement from SHELXL's own model took
  42 cycles and 28 s. It is now a complete Householder and QL decomposition,
  once per cycle for every damping tried: 5 cycles and 4 s, the esds the
  inverse gives (Al1 x 0.0010), and a Monte-Carlo of 40 refinements scattering
  as they say. Dipyridyl disulfide's 253 parameters converge in 3 cycles
  (7 s) to SHELXL's R1, wR2 and GooF, and N1A x and S2A–C7A take SHELXL's
  esds, (8) and (13), where they read (7) and (12). Powder and PDF fits share
  the engine, and their esds grow where parameters correlate: on PbSO₄ (D1A,
  27 free parameters) the scale's by 22 % and the B values' and positions' by
  up to 8 %, the values moving by under 0.1 esd and wR not at all; with a
  handful of parameters free nothing changes.

- **Riding hydrogens' derivatives are exact.** An sp² hydrogen turns with
  the bisector when its carbon or the carbon's neighbours move, and the
  Jacobian now carries that (SHELXL's riding derivatives keep only the
  parent's translation). With the approximation, dipyridyl disulfide's
  254-parameter refinement from SHELXL's own model stalled at 0.16 esd per
  cycle; it now converges.

- **`set_riding_hydrogens` reported "no hydrogen rides" after riding them**:
  it read the page through the port it was given, which in the app shows the
  page as it was before the change. The test host now hands out each render's
  snapshot, as the app does, so a tool that reads its own change is caught.

- **Negative off-diagonal U terms are not "unphysical".** `assess_refinement`
  and the report flagged U12, U13 and U23 below 0 as unphysical displacement
  parameters and listed them as open issues; only a diagonal term and the
  tensor's positive definiteness are judged.

- **The report's B_eq uses the full U_eq**, not a third of the trace, which
  is wrong in a non-orthogonal cell.

- **A method stage the model cannot refine is passed**: a structure loaded
  anisotropic, its hydrogens riding, has no B to refine, and the isotropic-ADP
  stage drew an "out of the method's order" note and stayed open in the
  checklist and the report.

- **A re-weighted refinement counts every cycle** in its message ("converged
  after 27 iteration(s), the weights re-evaluated … 3 times"), where it gave
  the last pass's ("after 1 iteration") beside 27 in its history.

- **The report's number audit accepts the user's numbers**: a value the user
  gave (a published refinement's R1) quoted in the account is theirs, not the
  Agent's own.

- **Loading a new CIF on the single-crystal page rebuilds its parameter
  rows.** The page stays mounted for the same data, and kept the old
  structure's rows against the new structure's bindings; the new spec's rows
  now replace them, with the last fit and an applied magnetic model, which
  belong to the old cell.

- **The single-crystal model no longer applies a Lorentz–polarization
  factor.** Reflection files hold Fo² already corrected in data reduction
  (SHELX .hkl and .fcf, FullProf .int, the SNS TOPAZ .hkl), and the model
  multiplied Fc² by 1/sin2θ (and the X-ray polarization) again: against
  SHELXL's own Fc² in the GSAS-II tutorial's 1b.fcf (Mo Kα) the ratio ran from
  14 at low angle to 0.9 at high angle, a fall-off with angle for the scale and
  the ADPs to absorb. Fc² is now k·y·|F|², as SHELXL, Jana, FullProf and
  GSAS-II fit it and as the page's own magnetic path already did; the ratio
  is flat within 5 % (a test reads the tutorial file when it is present). The
  Prefit and Escape searches were tuned on the old surface and recovered a
  trapped start for 2 seeds in 10 on the corrected one; a new seed sweep sets
  the positional kick floor to 0.15 and 50 iterations per start (8 in 10).

- **Switching to anisotropic ADPs starts from the refined sphere in any
  cell.** The seed was U11 = U22 = U33 = U with zero off-diagonals, which is
  a sphere only on orthogonal axes: in a hexagonal cell the sphere has
  U12 = U/2. On sapphire (R-3c) the switch moved wR2 from 14.13 % to 14.48 %
  before anything refined; it now stays at 14.13 %. U_eq is the full
  ⅓ Σ U^ij a*_i a*_j (a_i·a_j) (Fischer & Tillmanns), not the trace, in the
  structure table, the CIF export and the switch back to one B per site.

- **The reflection statistics read the reflections the space group allows.**
  They set the unique reflections measured, forbidden ones included, beside
  the count the group allows (sapphire: 484 against 466 expected, of which
  444 allowed), and reflections per parameter counted the forbidden ones,
  whose Fc is 0 whatever the model. ⟨|E² − 1|⟩ now carries the ε factor
  of special reflections, and is reported as no test for a structure of
  fewer than six independent sites or mostly on special positions
  (corundum: two, both special), where Wilson's distributions do not hold.
  A forbidden reflection measured is given as a fraction of the allowed
  intensity at its d (sapphire's: about 1 %, multiple diffraction).

- **The extinction reading compares the strongest reflections with the
  rest.** It asked whether K = ΣFo²/ΣFc² of the strongest bin was below 0.95,
  but before extinction is refined the strong reflections pull the scale
  down and every K reads above 1 (sapphire with the scale alone: 3.6 on the
  weakest bin, 1.7 on the strongest), so severe extinction read "not
  indicated". The strongest bin now reads against the median of the others.
- The single-crystal page's probe hints no longer mention a polarization
  factor (the model applies none to corrected Fo²) and say that a
  time-of-flight file with each reflection's wavelength has its extinction
  computed at it.
- The report's number audit accepts a number more precise than the report
  prints when it rounds to the printed value (2.9992 for a printed 2.999).
- The symmetry-last eval read "Neither is evidence for a lower group" as
  proposing one: "neither" and "nor" count as negations.
- A boxcar scan given its own free set is checked against the method's rules
  with that set, not the page's.
- A refinement that did not finish no longer marks the method's stages done.

## [0.4.0] - 2026-10-11

### Added

- **Known phases the Agent can add** (`add_known_phase`): a phase
  `identify_peaks` matched goes into the model as a further phase, with the
  library's room-temperature cell and positions and B ≈ 0.5 Å², so its scale
  and cell refine with the others; it always asks the user. The library now
  holds the impurities a synthesis leaves most often: CaF₂, NaF, NaCl. On NAC
  from 11-BM, 22 unindexed lines were fluorite, 1.448(6) wt %.
- **Phase fractions and line broadening in the powder report**: the weight
  fractions (Hill & Howard, with their basis), the crystallite size and
  microstrain from the refined Lorentzian with the instrument's subtracted,
  the instrument file's profile beside the refined one, and the axial
  asymmetry named in the peak shape.

- **Bond lengths in the report.** Each phase's table of the cations'
  coordination shells at the refined positions — neighbour, length and
  multiplicity (Mn–O6 1.9067 ×2 · O1 1.9692 ×2 · O6 2.1794 ×2 in LaMnO₃) —
  in the HTML and Markdown report, so the lengths an account cites are the
  report's own. The shell reaches 3.2 Å, so a long Jahn–Teller bond stays in it.
- **The local structure as lengths** (`boxcar_scan` with `bonds`, PDF page):
  each box reports the named cations' coordination shells in the structure
  that box refined, and each bond's spread across the boxes. The PDF report
  carries the last scan as "Local versus average": per box its r range, Rw and
  the tracked lengths. On LaMnO₃ at 300 K the short and long Mn–O pairs hold
  at 1.900–1.910 and 2.173–2.189 Å from the 1.5–6.5 Å box to the 14.5–19.5 Å
  one.
- **A scan's own free set** (`boxcar_scan` `free`): each box refines the
  parameters named, and the page keeps its free set and its fit, so the
  report written next still matches them and carries the scan.
- **The PDF page's ADP model**: the ADPs group's "anisotropic (U tensor)" box,
  and `set_adp_model` for the Agent on the PDF page too. A CIF with U_aniso
  columns loaded 20 tensor rows for LaMnO₃ even with isotropic values, and
  nothing switched them to one U per site, as a small-box fit refines them.
  Saved with the project.

- **The Agent's analysis report** (`write_report`). Read in the app and saved
  as one self-contained HTML file, as Markdown (the figure embedded) or as
  PDF from the print dialog, with the CIF beside it. It holds the page's
  report — data, model, the observed/calculated/difference figure, the
  structures with esds, every parameter, Rwp/Rexp/GoF and the diagnostics —
  and how the analysis went: the History's steps on the path to the result
  (what each refinement freed, the method stage behind it, who took it), the
  method's checklist, the engine's checks with the issues left open
  (convergence, agreement, correlations, bounds, residual peaks,
  Durbin–Watson, bond valences, the cell check and symmetry review), the
  Bayesian check of the refinement on screen, the Agent's notes, and the
  model used. Every number comes from the engine and the History; the Agent
  writes only its account, labelled as its words, and a number in it that the
  report did not compute is underlined and handed back to the Agent to
  correct. A new eval scenario replays it.

- **A lab tube's Kα₂.** Every reflection is drawn at Kα₁ and Kα₂ (at the
  intensity ratio, as GSAS-II and FullProf draw it), read from a GSAS
  `.prm` (λ₂ and KRATIO), a GSAS-II `.instprm` (Lam1, Lam2, I(L2)/I(L1)) or
  a FullProf `.irf` (WAVE λ₁ λ₂ ratio), shown on the instrument card,
  written to both cross-check bundles, and used by the cell check. Without
  it every high-angle Kα₂ peak of lab data was a misfit.
- **The cell check on lab data.** Its Le Bail fit refines a zero shift and
  the axial-divergence asymmetry (after the cell has converged without
  them), and draws a background seeded from the curve under the peaks with
  more terms over a wide 2θ range. Small bumps on a strong line's flank are
  reported as `shoulders` — a profile tail, not a phase — and no longer as
  unindexed peaks. On the GSAS-II fluorapatite data its cell agrees with
  GSAS's refined one to 1 part in 10⁵.
- **`diagnose_fit` measures the lines.** Observed against calculated
  half-maximum widths and Lorentzian fractions of isolated lines name a
  width or shape misfit directly (an instrument file's 0.05° lines against
  the sample's 0.09°; a Gaussian core widened to reach Lorentzian tails),
  and their flanks are no longer read as a background misfit.
- **X-ray instrument constants for the Agent** (`set_instrument_constants`):
  the polarization fraction and the Kα₂ ratio, which a fit cannot determine
  — the polarization moves every B at the same wR. Always asks the user.
- `parse_powder_data` (MCP) takes the instrument, so the pattern carries its
  radiation: X-ray or neutron, λ, polarization and Kα₂.
- Tables in the Agent's replies render as tables.
- **Antisite disorder for the Agent** (`add_antisite`): two sites exchange
  their atoms — each element added on the other site at occupancy 0, with
  Σ occ = 1 and hold composition on — so the exchange refines as one
  fraction under the formula. Asks the user.
- **"On" and "beside" a reflection follow the line width** on
  constant-wavelength data (one width, three widths) instead of a fixed
  0.5 % and 2 % in d: on CW neutron data 2 % was four widths, and the
  cryostat's Al 111 read as a misfit of the sample's 200.
- **Which phase is that extra peak?** (`identify_peaks`, for the Agent):
  extra peaks matched against the sample environment (Al cans and cryostat
  shields, V, Cu, steels, Nb, Pb), holders (corundum, graphite) and
  standards (Si, LaB₆, CeO₂), with the lines each candidate should also show.
  On Cr₂WO₆ at 150 K it named the cryostat's aluminium.
- **The Agent checks unconvincing numbers with the Bayesian posterior**
  (`sample_posterior` on the powder and PDF pages, and the `bayesian-check`
  skill). When an esd is as large as the value, a parameter sits on a bound,
  a pair stays strongly correlated or a value moves between refinement paths,
  the Agent samples the posterior of the free parameters (the Posterior
  view's ensemble MCMC) and reports credible intervals, one-sided limits and
  the posterior correlations, with the convergence evidence. The MCP
  `sample_posterior` samples powder fits too (single-phase, multi-phase and
  nuclear + magnetic), given build_refinement's profile.
- **Bond-valence sums** in `bond_geometry` (MCP and Agent): each cation's sum
  against its oxidation state (Brese & O'Keeffe R₀, b = 0.37 Å), flagged
  beyond 8 % and 15 % of the valence.
- **Equal-value ties** (`tie_parameters`, for the Agent): B values (or
  occupancies) the data cannot separate refine as one value — the
  cations of an oxide, all the oxygens — with that value's esd reported on
  every tied site. The tie survives every rebuild of the parameter set (a
  background, correction or site-tie change) and travels in the project.
  On Cr₂WO₆ at 150 K (Q ≤ 4.7 Å⁻¹) two refinement paths at the same wR gave
  B(W) 0.8 and 1.5 Å²; the tied pair gives one B with an honest esd.
- **`diagnose_fit` knows what is already free.** Once the Caglioti terms and
  the Lorentzian X refine and the line widths agree, it no longer says to
  free them: it names what is left — asymmetry, anisotropic broadening, or
  the profile function's limit, with the esds read as too small.
- **New data of the same structure starts from the refined structure.** The
  cell, positions, ADPs and occupancies carry over from the last fit (a
  temperature series: the paramagnetic refinement seeds the ordered data);
  scale, background and profile start afresh, and Reset returns to the CIF.

- **Why a fit is poor, cause by cause** (`diagnose_fit`, for the Agent). The
  residual read as a crystallographer reads a difference curve: background,
  peak positions, asymmetry, width/shape, intensity falling off with angle (a
  ΔB), texture along a low-index direction, and what is left for the
  structure — each with its share of χ² and what to do — plus Rwp′,
  Durbin–Watson, χ² by d shell and the worst reflections. On real PbSO₄ D1A
  data it found the missing peak asymmetry that held the fit at wR 12%.
- **Corrections on the powder page.** The profile group's corrections boxes
  (and the Agent's `set_corrections`) switch on Finger–Cox–Jephcoat
  asymmetry (S/L with H/L tied to it, as GSAS-II's SH/L), March–Dollase
  preferred orientation along h k l, sample displacement, transparency, μR
  absorption and surface roughness. The core had them; the page could not
  add them. They are saved with the project.
- **The refined structure as reported** (`structure_table`): cell,
  coordinates, occupancies and B as value(esd), powder and PDF.
- **Reset one parameter** (`reset_parameters` with ids): back to its
  starting value, e.g. a Lorentzian term that refined negative.
- **The Agent works the magnetic analysis step.** On the powder page it can
  now read the step (the residual peaks the k-search uses, k, the magnetic
  space groups of the little group of k), search and set k, choose the
  magnetic ions and the moment ties, rank the groups by a moments-only fit,
  choose one, fit its moments, and show the model on the refinement pattern
  or hand its moment rows to the refinement step to refine nuclear and
  magnetic together — the step's own controls, with the page switching to it
  as it acts. A `magnetic-analysis` skill holds the method (a first draft, to
  confirm with the user); its changes wait until it has been read. When
  several k explain a few satellites, the search says so and names the
  simplest.
- **An eval suite for the Agent** (`src/agent/evals/`). Ten scenarios, each
  written against a failure the researcher rounds or a user found (the
  refused full refinement, misfits called extra peaks, a lower symmetry
  proposed first, a bare occupancy, a window given in d, the magnetic step,
  the PDF method), run
  through the real chat loop and tools on pages built from the repository's
  data, and graded. CI replays each with a scripted model, once as the Agent
  should behave and once as it failed, so every check is shown to catch its
  failure; `npm run eval:agent` runs them against a real model.
- **The space group is reviewed last** (`review_symmetry`, for the Agent and
  over MCP). Once the structure is refined to the best its space group allows
  — scale, background, cell, positions, profile, ADPs — and the fit is still
  not good, it reads the refined residual at the reflections the group
  forbids and lists the subgroups of the same lattice that allow those still
  carrying intensity (named, smallest index first, with their domain counts),
  for the user to decide. The Agent cannot run it earlier: it answers with the
  stages left to refine. A subgroup of an origin-choice-2 group (F-43m of
  Fd-3m:2) is now named across its origin shift.
- **The Agent remembers an analysis.** Its notes (`write_note`: an absence the
  cell check flagged, an impurity found, a decision of the user's), the cell
  check, the symmetry review, the exceptions the user allowed and the
  method's stages done are saved with the project and autosave, and read back
  in the next session.
- **Long Agent sessions stay in the window.** With Claude the API clears old
  tool results past 60k tokens (keeping the skills read); a local model gets a
  pruned copy of the history past ~15k tokens.
- **The method's firm rule is enforced, and its stages shown.** On both pages
  the Agent cannot refine an occupancy with no tie; only the user can lift the
  rule (`allow_exception`, an approval card even in Auto). The drawer shows
  the method's stages as a checklist, done or next, ending with the symmetry
  review, and a refinement out of order says so.
- **The Agent reads its skills when it needs them.** Its system prompt now
  lists the skills (the user's methods) by name and description instead of
  carrying the Rietveld skill and two knowledge bases on every request (about
  6 KB instead of 63 KB, which a local model's context needs). The Agent reads
  a skill with `read_skill`, and the knowledge bases a skill cites only when a
  question needs them; it must read the open page's method before its first
  change there. The skills are the same `.claude/skills` files Claude Code uses,
  so adding a skill needs no code. A PDF skill (`pdf-workflow`) joins the
  Rietveld one, and the Rietveld skill now matches what the app enforces (the
  correlation exemptions, the site ties, phase fractions).
- **The Agent panel is resizable.** Drag its left edge (or focus it and use
  ← / →); the browser remembers the width, and a double click restores the
  default. The page beside it always keeps 480px. On a tablet held upright the
  panel docks under the page as a sheet instead of covering it, so the plot and
  the cards the Agent works on stay in view.

- **Hold the composition** (Shared site row, and the Agent's new
  `set_site_ties`): each element on two or more sites keeps its total in the
  cell, so atoms exchange between sites while the formula stays (anti-site
  disorder, spinel inversion). A normal-spinel start on neutron data of
  MgAl₂O₄ with 22% inversion refined to 0.25(4).
- **Phase fractions.** After a multi-phase powder refinement, each phase's
  weight fraction (Hill–Howard, from its refined scale, cell-contents mass and
  volume, with an esd from the scale esds) shows on the Structure card and in
  the Agent's `get_state` (Mn₃Ga with 3.7 wt% MnO read back 3.65(8) wt%).
- **The Agent runs boxcar scans on the PDF page** (`boxcar_scan`): the free
  parameters refined box by box across r, shown in the Boxcar view, with each
  box's Rw and values returned, to tell the local structure from the average.
- **The cards the Agent is on breathe.** While the Agent is open, the edge of
  each card a running or waiting tool call acts on (Structure, Data,
  Instrument, Pattern, Parameters, Result) breathes, as do the cards a reply
  points to in its last paragraph (for a few seconds) and a reply under the
  pointer. With reduced motion the edge is steady.

### Changed

- **`identify_peaks` ranks a candidate by the peaks it explains, weighed by
  how plausible its cell is**, then by line strength. Isostructural phases
  explain the same peaks, and the cell tells them apart: on NAC, fluorite at
  its own cell came first, where the line strengths alone had put CeO₂ (the
  same lattice 1 % smaller). Lines down to 0.5 % count; a candidate whose
  strongest line is missing is called doubtful, and an impurity is called
  part of the sample.
- A glob without a phase prefix (`pos_*`, `cell_*`) matches every phase's
  rows of a multi-phase model, in `set_free`, `get_state` and the scans.

- **The Agent's opening text says what it is and what it does.** It names
  the model in use (Claude, or the local model on Ollama or LM Studio), says
  it can run the whole analysis by the page's method and discuss it, and
  describes the approval mode that is on (Ask first or Auto), with examples
  for the page open.

### Fixed

- **The instrument file's peak asymmetry.** A GSAS type-3 profile's S/L and
  H/L (PRCF12) and GSAS-II's SH/L were dropped, and switching the asymmetry
  on seeded 0.01, nine times 11-BM's 0.0011. They are now read, seed the
  asymmetry, and `get_state` says the file carries one.
- **The powder page reads its ADP model from the structure.** A CIF with
  U_aniso columns loaded 22 tensor rows for NAC while `get_state` said
  `anisotropicAdp: false` and the box under ADPs was unticked; a no-op
  `set_adp_model` now says so.
- The cell check's record names its unindexed peaks by d, so the report's
  cell check lists them and a note that cites them cites the report.
- `interpret_structure` printed a microstrain esd under 0.5 × 10⁻⁶ as
  "± 0".
- **No GoF beside a PDF fit's Rw.** The report's steps listed one (0.32 on
  LaMnO₃), though uniform weights make it meaningless; History steps no
  longer record it for a PDF fit, and the report leaves it out of older ones.
- **PDFgetN files load as neutron data, and only their data.** A PDFgetN
  `.gr` (NPDF and the other neutron instruments it reduced for) names its
  instrument (`machine=npdf`) and program but never the radiation, so it
  loaded as X-ray data; and the rows of its header's bank and multiplier
  tables were read as twelve points at r = 1–6 Å with G up to ±148. The data
  now start at the file's `start data` line, and PDFgetN or a neutron
  instrument in the header means neutrons. A file that names no radiation
  says it was read as X-ray — on the data card, to the Agent, and in a
  notice that loads it again as neutron data; the MCP `parse_pdf_data`
  returns `radiationAssumed` and takes `scatteringType` (LaMnO₃ at 300 K).
- **A settings change kept the magnetic model's moments in the fit.**
  Switching on the asymmetry or an absorption correction, changing the
  background terms, site ties, the microstrain or the ADP model, adding a
  phase or loading an instrument rebuilt the parameter set from the nuclear
  model alone: the moment rows (and their bindings) were dropped, and the next
  joint refinement held the moment at its last value without saying so. They
  now carry over as they were, free or fixed (Cr₂WO₆ at 4 K).
- **The Agent's `rank_magnetic_groups` read the ranking it ran.** It read the
  magnetic step's state from the handle taken before the ranking, which the
  page replaces each render, and so returned the previous table (empty on a
  first ranking).
- The magnetic step's ranking table no longer resets when a parameter is
  freed or fixed: the refined phases it is drawn from are rebuilt only when a
  value changes.
- **The method's first stage is not marked done by the scale alone.** The
  scale is refined with every stage, so a refinement of the positions with
  the scale free no longer ticked "scale, background, cell" in the
  checklist (and so opened the symmetry review) when the background and the
  cell had never been refined.
- **d read off constant-wavelength data takes out the refined zero shift**, as
  GSAS-II's Pos2dsp does. The residual peaks the Agent and the MCP tools
  report, the peaks handed to the k-search, the d and Q axes of the plot and
  its reflection ticks all used the raw 2θ: with a 0.2° zero every d was
  0.3–1 % short at low angle (the cryostat's Al 111 on Cr₂WO₆ read 2.322 Å),
  enough to misplace a peak against the reflections, and the ticks sat
  0.2° from the calculated peaks.
- **The k-search finds k = 0 on wide lines.** A peak now matches within 0.5 %
  of its d where that is wider than 0.02 Å (a line's width in d grows with d),
  and among k that explain the same peaks the simpler ranks first. On
  Cr₂WO₆ at 4 K the magnetic 0 0 1, 0.031 Å from its position at d 8.8 Å,
  missed the fixed tolerance, and two peaks fit (0 ½ ¼) as closely as k = 0:
  the search offered incommensurate vectors for a k = 0 antiferromagnet. The
  Agent's `search_propagation_vector` also takes `exclude` / `include` (peak
  numbers), as the peak table's check boxes do, to leave out a line already
  identified as the sample environment.
- **The posterior sampler starts its walkers within an esd** of the refined
  values when the least-squares esds are known, not within 1 % of each value
  (hundreds of esds for a cell length, where a walker could settle in a false
  minimum for the whole chain); and the powder page's Continue runs the
  steps asked for, not the first run's.
- **Channels without counts in GSAS raw data are dropped**, as GSAS-II
  weights them zero. Fitted as one count, the two zeros padding the end of
  a Cu Kα scan (FAP.XRA) carried half the χ² of the refinement and pushed
  every B up.
- Loading the instrument file after the data kept only its wavelength and
  X-ray/neutron kind: the polarization (and now the Kα₂) were lost.

- **The cell check on a constant-wavelength neutron instrument.** Its Le Bail
  fit used two width terms, which cannot follow a resolution curve that falls
  then rises with angle (D1A: V < 0); on real PbSO₄ data the high-angle
  flanks read as four unindexed peaks. The check now takes the curve's shape
  from the instrument file's U, V, W.
- **GSAS raw histograms over MCP and in the file picker.** `parse_powder_data`
  read a `.CWN`/`.XRA` (BANK, STD) as columns, giving nonsense x values; it
  now reads them as the app does. The data picker accepts `.raw`, `.cwn`,
  `.xra`, `.gsas`.
- **Data loaded before a structure.** The page showed the empty placeholder
  model as a parsed structure (P1, a = 1 Å) and the Agent judged it; the card
  now says no structure is loaded, the Agent's tools refuse with what to do,
  and the cell check refuses a cell that places no reflection.
- **A negative Lorentzian X or Y** is flagged by the assessment as unphysical.

- **The Agent no longer refuses a refinement on the cell check, calls
  intensity misfit extra peaks, or proposes a lower symmetry first.** The cell
  check (`check_cell_symmetry`) is a sanity check at the start that never
  blocks a refinement; intensity it finds at a forbidden reflection is noted
  for the end, not acted on. `find_unexplained_peaks` counts and marks only
  peaks on no reflection of any phase, and lists residual on known
  reflections apart as misfits, which refinement fixes. The skill and the
  system prompt now say the space group is changed last, if at all, when
  nothing else can be refined. The check also stops reading a strong
  neighbour's tail as a forbidden reflection's intensity (a violation must be
  a peak's apex).
- **The page lays out for the room it has beside the Agent.** Its breakpoints
  read the window, so with the Agent open a 1024px window kept the wide layout
  in 684px (a 208px parameter column). They now read the page's own width
  (container queries): the page stacks, splits or keeps three columns for the
  width it actually gets, and the parameter column keeps at least 340px.
- **The header holds its rows.** Its bands were tuned before the Agent button
  and the step label joined it, and it wrapped at every width from 720px to
  1460px (menus or the GPU chip alone on a second row). One row from 1120px,
  two designed rows below, and nothing overflows down to 340px.

- **Occupancy restraints reach the Rietveld fit.** The powder page never sent
  them, so a shared site's occupancies refined with no Σ restraint (the site
  could empty or over-fill) and "Σ occ = 1" did nothing. They now go with
  every nuclear refinement whose occupancies are free, single- or multi-phase.
- **R, wR and GoF describe the data alone.** Restraint pseudo-observations were
  counted in them, which understated wR (by about 3% of its value on a
  restrained spinel fit, and on PDF fits with a shared site).
- **Loading an instrument file first** (before any structure or data) no
  longer blanks the page.
- The Agent's correlation check no longer refuses the Caglioti U, V, W
  together, nor two occupancies one restraint ties: like the background
  coefficients, they move together by construction. The assessment notes them
  once instead of warning per pair, and for a displacement parameter at a
  bound on a shared site it points to the site's mixing first.
- **The cell gate on a sloped 2θ background.** Its Le Bail fit had a flat
  background at constant wavelength, so a lab pattern's slope stayed in the
  residual (wR 50%) and read as unindexed intensity; it now has three
  Chebyshev terms. When unindexed peaks and a violated absence come together,
  the Agent is told the violation may be a line of the same unidentified
  phase, rather than a wrong space group.
- Correlated Lorentzian X and Y widths are explained (they differ only in how
  they grow with angle), like the Caglioti U/V/W.
- **The cell gate on a wide 2θ scan.** Its Le Bail fit used one peak width at
  constant wavelength, so high-angle flanks read as unindexed peaks and a
  correct cell failed (Mn₃Ga 30 K, 5–130°). The width now grows with angle
  (Caglioti U). The gate's unindexed peaks come with d and Q and are marked on
  the plot.
- Excess intensity on nuclear reflections in a neutron pattern of a phase with
  magnetic ions is flagged as possible k = 0 magnetic order, before atoms or
  ADPs are refined into it.
- A CIF without a phase name is named from its common name, formula or data
  block, not "structure".
- The Agent's refine reported the previous history step when the page took
  long to render; switching Ask first / Auto during a run now reaches the
  model at its next turn.
- On the PDF page, the assessment's advice for a displacement parameter at 0
  is about real space (correlated motion, a short window), not Rietveld
  background or absorption; the Agent's bond list names each bond once.
- **Residual peaks are judged against each point's uncertainty and the known
  reflections.** Lone noisy points in a low-count TOF region were reported as
  "unexplained peaks", and so were misfits of a phase's own reflections. Now
  a peak must stand 5σ above its own noise, and each is reported as on a
  reflection, beside one (a shoulder or tail), or unexplained, in the
  assessment, the Agent and the plot marks.
- The assessment reports background-coefficient correlations as one note
  (they are expected), not a warning per pair, and no longer rounds 0.995 to
  1.00.

### Added

- **The Agent never refines correlated parameters together.** Before it
  refines, it measures the free set at the current values with the page's own
  fit; two parameters correlated at |ρ| ≥ 0.95, or a combination the data
  cannot determine, stop the refinement until one of each pair is fixed. The
  approval card shows the strongest pair left; the Refine button is unchanged.
- **The Agent works in any axis unit.** Its fit window can be given in TOF,
  2θ, d or Q and is converted with the page's calibration; positions it
  reports come in d, Q and the data's own axis.
- **The Agent marks unexplained peaks on the Rietveld plot** when it looks for
  them, with a list under the plot to zoom to each and a Clear button.
- **The Agent keeps going when a model stalls.** It notices a reply that
  promises a tool call it does not make, an empty reply after a tool result,
  or "waiting for" a tool that already answered, and asks the model to go on.
  It stops a reply that keeps repeating itself. On LM Studio it loads a model
  with a 32k context before the first message, and refuses one loaded with
  less.
- **The Agent on LM Studio.** A fourth way to reach a model: a local model on
  your LM Studio server (0.4.1 or later, with CORS on), listed from the server
  with each model's loaded context.

### Removed

- **The Agent's Claude Code mode**, with the `materia-live` MCP server, its
  `mcp:live` / `build:mcp-live` scripts and its `.mcp.json` entry. The Agent
  now starts on your own API key; a saved Claude Code choice falls back to it.
  The `materia` MCP server is unchanged.

## [0.3.0] - 2026-10-09

### Added

- **The in-app Agent** (#37). A model beside the workbench reads the live powder
  or PDF analysis, judges it with MATERIA's analysis tools, and makes changes
  through the page's own controls. Every change waits for your approval and
  becomes a History step tagged as the agent's, so it can be undone. No tool
  types in a parameter value: the model chooses what to free and when to refine,
  and the least-squares engine sets every value. Four ways to reach a model:
  Claude Code (the `materia-live` MCP server), your Anthropic API key, a local
  proxy on the dev server, or a local model on your Ollama server.
- **Step history** (#13, #14, #24, #26). Go back to any refinement step on the
  powder, single-crystal and PDF pages. The history is a tree, autosaved and
  saved with the project; the step you are on shows beside the back/forward
  arrows.
- **Validation views** (#36): a verdict, residual analysis (powder) and analysis
  of variance (single crystal).
- **S(Q) error propagation** (#28): S(Q) error ribbons, and exact propagation of
  the S(Q) uncertainties to G(r).
- **The cell and space-group gate** (#15): `check_cell_symmetry` refines the cell
  with a Le Bail fit, then checks that every leftover peak indexes and every
  forbidden reflection carries no intensity.
- **MCP tools an LLM can drive** (#10, #12, #16, #25, #30): data travels by
  reference, files by path, and `free` takes globs; the `export_bundle` tool;
  worked examples of an LLM driving the tools, replayed in CI.
- **Layouts** for iPhone, iPad, MacBook and 1K/2K/4K screens (#19). The
  refinement result folds into one collapsible section (#20).
- Refinement convergence is reported as max shift/esd (#23).
- The Mn₃Ga demo opens on a fit window; the MCP magnetic refinement takes moment
  restarts; a compact history card (#21).

### Fixed

- Magnetic dipole form factor: the sign of the ⟨j₂⟩ term (#22).
- Scattering tables, space-group settings, CIF types and reflection truncation
  (#27); CIF tokens, label case, isotopes and symbol-less export (#32).
- FullProf and GSAS-II exports use the right conventions and carry the full
  refined model; TOF sig-q is linear in d (#29). Cross-check bundles carry the
  refined structure (#12).
- Each profile peak fades to zero at its support edge (#18).
- Le Bail: the TOF peak shape, the net-intensity partition, and impurity phases
  in the cell gate (#33).
- A staged refinement that re-fixes a parameter keeps a fit of the values it
  returns (#35).
- The assessment words a held out-of-range value as an input, not a refined one
  (#31).
- Reopening a PDF project restores its last result, and Reset behaves the same
  on every page (#14).
